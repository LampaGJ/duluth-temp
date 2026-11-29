import { describe, expect, it } from 'vitest';
import type { Station } from '../../src/contract';
import {
  ELEVATION_WEIGHT,
  GRADE,
  HIDDEN_STOP_MS,
  QUICK_REFUSAL_MS,
  SLOW_ASK_MS,
  WATCH_OPTIONS,
  createLocator,
  locateCost,
  nearestByCost,
  parseFix,
  refusalKind,
  type GeoApi,
  type LocationState,
  type PermissionsApi,
} from '../../src/ui/locate';

// ---- the nearest rule ----------------------------------------------------------------------------------------

const KM_LAT = 1 / 111.195; // degrees of latitude per kilometre

/** A station at `km` kilometres north of the origin, standing `elev` metres up (the elevation lives in `heightOf`). */
const station = (key: string, km: number, extra: Partial<Station> = {}): Station =>
  ({
    key,
    name: key,
    lat: 46.8 + km * KM_LAT,
    lon: -92.1,
    stationElevM: null,
    operator: 'government',
    readings: [],
    headline: { kind: 'air', tempC: 5 },
    stale: false,
    suspect: false,
    ...extra,
  }) as unknown as Station;

const person = { lon: -92.1, lat: 46.8 };

/** Terrain for a test: the person stands at 200 m; each station's height is looked up by its latitude. */
const terrain = (heights: Record<string, number>, stations: Station[], personM = 200) => {
  const byLat = new Map(stations.map((s) => [s.lat, heights[s.key] ?? personM]));
  return (lon: number, lat: number): number | null => (lat === person.lat ? personM : (byLat.get(lat) ?? null));
};

describe('locateCost', () => {
  it('counts 100 m of height like 2 km of ground', () => {
    expect(ELEVATION_WEIGHT).toBe(2);
    expect(GRADE).toBe(10);
    expect(locateCost(0, 100)).toBeCloseTo(2000, 6);
    expect(locateCost(2000, 0)).toBeCloseTo(2000, 6);
  });

  it('combines the two as the root of the sum of squares', () => {
    expect(locateCost(1500, 100)).toBeCloseTo(2500, 6); // 1500 and 2000: a 3-4-5 triangle
  });
});

describe('nearestByCost', () => {
  it('prefers a station 2.5 km away at the same height over one 1 km away and 150 m higher', () => {
    const steep = station('steep', 1);
    const flat = station('flat', 2.5);
    const list = [steep, flat];
    const heightOf = terrain({ steep: 350, flat: 200 }, list);
    const best = nearestByCost(person, list, heightOf);
    expect(best?.station.key).toBe('flat');
    expect(best?.runnerUp?.station.key).toBe('steep');
    expect(best?.runnerUp?.elevDiffM).toBeCloseTo(150, 6);
  });

  it('reduces to the plainly nearest station when every height is the same', () => {
    const list = [station('far', 4), station('near', 0.7), station('mid', 2)];
    const best = nearestByCost(person, list, terrain({}, list));
    expect(best?.station.key).toBe('near');
    expect(best?.horizontalM).toBeCloseTo(700, -1);
    expect(best?.elevDiffM).toBe(0);
    expect(best?.compass).toBe('N');
    expect(best?.runnerUp?.station.key).toBe('mid');
  });

  it('gives null without candidates, and for a person with no terrain height', () => {
    expect(nearestByCost(person, [], () => 200)).toBeNull();
    const list = [station('a', 1)];
    expect(nearestByCost(person, list, () => null)).toBeNull();
  });

  it('never picks a station with no set position, and leaves out stale, suspect and non-air ones', () => {
    const list = [
      station('guess', 0.1, { positionNotSet: true }),
      station('stale', 0.2, { stale: true }),
      station('suspect', 0.3, { suspect: true }),
      station('water', 0.4, { headline: { kind: 'water', tempC: 3 } as Station['headline'] }),
      station('ok', 9),
    ];
    const best = nearestByCost(person, list, terrain({}, list));
    expect(best?.station.key).toBe('ok');
    expect(best?.runnerUp).toBeNull();
  });

  it('skips a station whose terrain height is unknown', () => {
    const list = [station('lost', 0.5), station('known', 3)];
    const heightOf = (lon: number, lat: number) => (lat === person.lat ? 200 : lat === list[1]?.lat ? 200 : null);
    expect(nearestByCost(person, list, heightOf)?.station.key).toBe('known');
  });

  it('is symmetric in the sign of the height difference', () => {
    const list = [station('a', 1.2), station('b', 2.4)];
    const up = nearestByCost(person, list, terrain({ a: 260, b: 200 }, list));
    const down = nearestByCost(person, list, terrain({ a: 140, b: 200 }, list));
    expect(up?.station.key).toBe(down?.station.key);
    expect(up?.cost).toBeCloseTo(down?.cost ?? Number.NaN, 9);
    expect(up?.elevDiffM).toBeCloseTo(60, 6); // station minus person
    expect(down?.elevDiffM).toBeCloseTo(-60, 6);
  });

  it('breaks an exact tie on the station key', () => {
    const list = [station('b', 1), station('a', 1)];
    expect(nearestByCost(person, list, terrain({}, list))?.station.key).toBe('a');
  });
});

// ---- parsing the browser's position --------------------------------------------------------------------------

describe('parseFix', () => {
  const good = { coords: { latitude: 46.82, longitude: -92.06, accuracy: 12.4 } };

  it('reads a good position', () => {
    expect(parseFix(good)).toEqual({ lat: 46.82, lon: -92.06, accuracyM: 12.4 });
  });

  it('rejects anything that is not a plausible position', () => {
    const bad: unknown[] = [
      null,
      undefined,
      'here',
      {},
      { coords: null },
      { coords: { latitude: Number.NaN, longitude: -92, accuracy: 5 } },
      { coords: { latitude: 46, longitude: Number.POSITIVE_INFINITY, accuracy: 5 } },
      { coords: { latitude: 91, longitude: -92, accuracy: 5 } },
      { coords: { latitude: 46, longitude: -181, accuracy: 5 } },
      { coords: { latitude: 46, longitude: -92, accuracy: -1 } },
      { coords: { latitude: 46, longitude: -92, accuracy: Number.NaN } },
      { coords: { latitude: '46', longitude: '-92', accuracy: '5' } },
    ];
    expect(bad.filter((b) => parseFix(b) !== null)).toEqual([]);
  });

  it('reads the getters of a real position object, not only plain fields', () => {
    class Coords {
      get latitude() {
        return 46.8;
      }
      get longitude() {
        return -92.1;
      }
      get accuracy() {
        return 3;
      }
    }
    expect(parseFix({ coords: new Coords() })).toEqual({ lat: 46.8, lon: -92.1, accuracyM: 3 });
  });
});

// ---- the controller --------------------------------------------------------------------------------------------

const INSIDE = (lon: number, lat: number) => lat > 46.5 && lat < 47.1 && lon > -92.4 && lon < -91.8;

function harness(opts: { api?: GeoApi | null; permissions?: PermissionsApi } = {}) {
  let t = 1_000_000;
  const log: string[] = [];
  const states: LocationState[] = [];
  let ok: ((p: unknown) => void) | null = null;
  let err: ((e: { code: number }) => void) | null = null;
  let nextId = 7;
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const api: GeoApi = {
    watchPosition(success, error, options) {
      ok = success;
      err = error;
      log.push(`watch ${JSON.stringify(options)}`);
      return nextId++;
    },
    clearWatch(id) {
      log.push(`clear ${id}`);
    },
  };
  const locator = createLocator({
    api: opts.api === undefined ? api : opts.api,
    ...(opts.permissions ? { permissions: opts.permissions } : {}),
    contains: INSIDE,
    now: () => t,
    onChange: (s) => states.push(s),
    schedule: (fn, ms) => {
      const timer = { fn, ms, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
  });
  return {
    locator,
    log,
    states,
    timers,
    fix: (lat: number, lon: number, accuracy = 10) => ok?.({ coords: { latitude: lat, longitude: lon, accuracy } }),
    fail: (code: number) => err?.({ code }),
    advance: (ms: number) => {
      t += ms;
    },
    last: () => states[states.length - 1],
  };
}

describe('createLocator', () => {
  it('starts idle and watches with the chosen options on the first start', () => {
    const h = harness();
    expect(h.locator.state()).toEqual({ status: 'idle' });
    h.locator.start();
    expect(h.locator.state()).toEqual({ status: 'asking' });
    expect(h.log).toEqual([`watch ${JSON.stringify({ enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 })}`]);
    expect(WATCH_OPTIONS).toEqual({ enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 });
  });

  it('goes asking, then tracking with the fix and its time', () => {
    const h = harness();
    h.locator.start();
    h.advance(2500);
    h.fix(46.82, -92.06, 15);
    expect(h.last()).toEqual({ status: 'tracking', lon: -92.06, lat: 46.82, accuracyM: 15, at: 1_002_500 });
    h.advance(1000);
    h.fix(46.821, -92.061, 9);
    expect(h.last()).toEqual({ status: 'tracking', lon: -92.061, lat: 46.821, accuracyM: 9, at: 1_003_500 });
  });

  it('calls a fix outside the inner map "outside" and keeps its position', () => {
    const h = harness();
    h.locator.start();
    h.fix(44.98, -93.26, 30);
    expect(h.last()).toEqual({ status: 'outside', lon: -93.26, lat: 44.98, accuracyM: 30, at: 1_000_000 });
  });

  it('moves between outside and tracking as the person moves', () => {
    const h = harness();
    h.locator.start();
    h.fix(44.98, -93.26);
    h.fix(46.8, -92.1);
    expect(h.last()?.status).toBe('tracking');
    h.fix(44.98, -93.26);
    expect(h.last()?.status).toBe('outside');
  });

  it('turns "denied" into a final state and stops watching', () => {
    const h = harness();
    h.locator.start();
    h.fail(1);
    expect(h.last()).toEqual({ status: 'denied', afterMs: 0 });
    expect(h.log).toContain('clear 7');
  });

  it('says why a first fix did not come: timeout, position unavailable, anything else', () => {
    const reasons: Record<number, string> = {};
    for (const code of [3, 2, 0, 99]) {
      const h = harness();
      h.locator.start();
      h.fail(code);
      const s = h.last();
      reasons[code] = s?.status === 'unavailable' ? s.reason : String(s?.status);
      expect(h.log).toContain('clear 7');
    }
    expect(reasons).toEqual({ 3: 'timeout', 2: 'position-unavailable', 0: 'position-unavailable', 99: 'position-unavailable' });
  });

  it('reports "no GPS support" without watching when the browser has no geolocation', () => {
    const h = harness({ api: null });
    h.locator.start();
    expect(h.last()).toEqual({ status: 'unavailable', reason: 'no-support' });
    expect(h.log).toEqual([]);
  });

  it('treats a first position with bad numbers as unavailable', () => {
    const h = harness();
    h.locator.start();
    h.fix(Number.NaN, -92.1);
    expect(h.last()).toEqual({ status: 'unavailable', reason: 'position-unavailable' });
    expect(h.log).toContain('clear 7');
  });

  it('ignores a bad position or a later timeout once it has a good fix, so the last fix stays', () => {
    const h = harness();
    h.locator.start();
    h.fix(46.8, -92.1);
    const before = h.states.length;
    h.fix(500, -92.1);
    h.fail(3);
    h.fail(2);
    expect(h.states.length).toBe(before);
    expect(h.locator.state().status).toBe('tracking');
  });

  it('still honours a later "denied" after a good fix', () => {
    const h = harness();
    h.locator.start();
    h.fix(46.8, -92.1);
    h.fail(1);
    expect(h.last()?.status).toBe('denied');
  });

  it('toggles: a tap while tracking stops, and the next tap starts again', () => {
    const h = harness();
    h.locator.toggle();
    h.fix(46.8, -92.1);
    h.locator.toggle();
    expect(h.last()).toEqual({ status: 'idle' });
    expect(h.log).toContain('clear 7');
    h.locator.toggle();
    expect(h.last()).toEqual({ status: 'asking' });
    expect(h.log.filter((l) => l.startsWith('watch')).length).toBe(2);
  });

  it('stops on a tap while asking, and while outside', () => {
    const asking = harness();
    asking.locator.toggle();
    asking.locator.toggle();
    expect(asking.last()).toEqual({ status: 'idle' });
    const outside = harness();
    outside.locator.toggle();
    outside.fix(44.98, -93.26);
    outside.locator.toggle();
    expect(outside.last()).toEqual({ status: 'idle' });
  });

  it('retries from denied and unavailable on the next tap', () => {
    const h = harness();
    h.locator.toggle();
    h.fail(1);
    h.locator.toggle();
    expect(h.last()).toEqual({ status: 'asking' });
    h.fail(3);
    h.locator.toggle();
    expect(h.last()).toEqual({ status: 'asking' });
  });

  it('does not start a second watch while one runs', () => {
    const h = harness();
    h.locator.start();
    h.locator.start();
    expect(h.log.filter((l) => l.startsWith('watch')).length).toBe(1);
  });

  it('ignores a late callback after a stop', () => {
    const h = harness();
    h.locator.start();
    h.locator.stop();
    const before = h.states.length;
    h.fix(46.8, -92.1);
    h.fail(1);
    expect(h.states.length).toBe(before);
    expect(h.locator.state()).toEqual({ status: 'idle' });
  });

  it('stops when the page stays hidden for a minute, not when it comes back sooner', () => {
    const h = harness();
    h.locator.start();
    h.fix(46.8, -92.1);
    h.locator.setHidden(true);
    const hide = () => h.timers.filter((t) => t.ms === HIDDEN_STOP_MS);
    expect(hide().length).toBe(1);
    expect(hide()[0]?.live).toBe(true);
    h.locator.setHidden(false);
    expect(hide()[0]?.live).toBe(false);
    expect(h.locator.state().status).toBe('tracking');
    h.locator.setHidden(true);
    expect(hide()[1]?.live).toBe(true);
    hide()[1]?.fn();
    expect(h.last()).toEqual({ status: 'idle' });
    expect(h.log).toContain('clear 7');
  });

  it('does nothing about hiding while idle', () => {
    const h = harness();
    h.locator.setHidden(true);
    expect(h.timers).toEqual([]);
  });

  it('never writes the position to the console', () => {
    const seen: unknown[][] = [];
    const orig = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
    for (const k of Object.keys(orig) as (keyof typeof orig)[]) console[k] = (...a: unknown[]) => void seen.push(a);
    try {
      const h = harness();
      h.locator.start();
      h.fix(46.82, -92.06);
      h.fix(500, 0);
      h.fail(3);
      h.locator.stop();
    } finally {
      Object.assign(console, orig);
    }
    expect(seen).toEqual([]);
  });
});

// ---- telling the two refusals apart --------------------------------------------------------------------------

describe('refusalKind', () => {
  it('calls a refusal under the quick limit "not-asked" and a slower one "declined"', () => {
    expect(QUICK_REFUSAL_MS).toBe(600);
    expect(refusalKind(0)).toBe('not-asked');
    expect(refusalKind(599)).toBe('not-asked');
    expect(refusalKind(600)).toBe('declined');
    expect(refusalKind(5000)).toBe('declined');
  });
});

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('createLocator: how long a refusal took', () => {
  it('puts the wait on "denied": none for an instant refusal, 4 s for a slow one', () => {
    const quick = harness();
    quick.locator.start();
    quick.fail(1);
    expect(quick.last()).toEqual({ status: 'denied', afterMs: 0 });
    const slow = harness();
    slow.locator.start();
    slow.advance(4000);
    slow.fail(1);
    expect(slow.last()).toEqual({ status: 'denied', afterMs: 4000 });
  });

  it("measures each try from that try's own start", () => {
    const h = harness();
    h.locator.start();
    h.advance(9000);
    h.locator.stop();
    h.locator.start();
    h.advance(120);
    h.fail(1);
    expect(h.last()).toEqual({ status: 'denied', afterMs: 120 });
  });
});

describe('createLocator: the permission the browser reports', () => {
  const answering = (state: string): PermissionsApi => ({ query: () => Promise.resolve({ state }) });

  it('asks for the geolocation permission and keeps the answer on the state', async () => {
    const seen: unknown[] = [];
    for (const state of ['granted', 'prompt', 'denied'] as const) {
      const h = harness({
        permissions: {
          query: (d) => {
            seen.push(d);
            return Promise.resolve({ state });
          },
        },
      });
      h.locator.start();
      await flush();
      expect(h.locator.state()).toEqual({ status: 'asking', permission: state });
    }
    expect(seen).toEqual(Array(3).fill({ name: 'geolocation' }));
  });

  it('reports "unknown" for an answer it does not know and for a query that throws or rejects', async () => {
    const odd = harness({ permissions: answering('something-new') });
    odd.locator.start();
    await flush();
    expect(odd.locator.state()).toEqual({ status: 'asking', permission: 'unknown' });
    const throws = harness({
      permissions: {
        query: () => {
          throw new TypeError('not supported');
        },
      },
    });
    throws.locator.start();
    await flush();
    expect(throws.locator.state()).toEqual({ status: 'asking', permission: 'unknown' });
    const rejects = harness({ permissions: { query: () => Promise.reject(new Error('no')) } });
    rejects.locator.start();
    await flush();
    expect(rejects.locator.state()).toEqual({ status: 'asking', permission: 'unknown' });
  });

  it('leaves the state as it was when the browser has no permissions API', async () => {
    const h = harness();
    h.locator.start();
    await flush();
    expect(h.locator.state()).toEqual({ status: 'asking' });
  });

  it('starts the watch in the same tick as start(), before the query, even if the query never answers', () => {
    const log: string[] = [];
    const h = harness({
      permissions: {
        query: () => {
          log.push('query');
          return new Promise(() => undefined);
        },
      },
    });
    h.locator.start();
    expect(h.log.length).toBe(1);
    expect(h.log[0]?.startsWith('watch')).toBe(true);
    expect(log).toEqual(['query']);
    expect(h.locator.state()).toEqual({ status: 'asking' });
  });

  it('puts a late answer on a refusal that already arrived', async () => {
    const h = harness({ permissions: answering('denied') });
    h.locator.start();
    h.advance(50);
    h.fail(1);
    expect(h.last()).toEqual({ status: 'denied', afterMs: 50 });
    await flush();
    expect(h.last()).toEqual({ status: 'denied', afterMs: 50, permission: 'denied' });
  });

  it('ignores an answer that arrives after a stop or after the next try began', async () => {
    const late: { resolve?: (v: { state: string }) => void } = {};
    const h = harness({ permissions: { query: () => new Promise((r) => (late.resolve = r)) } });
    h.locator.start();
    h.locator.stop();
    const before = h.states.length;
    late.resolve?.({ state: 'granted' });
    await flush();
    expect(h.states.length).toBe(before);
    expect(h.locator.state()).toEqual({ status: 'idle' });
  });

  it('forgets the old answer when a new try starts', async () => {
    const h = harness({ permissions: answering('denied') });
    h.locator.start();
    h.fail(1);
    await flush();
    h.locator.start();
    expect(h.last()).toEqual({ status: 'asking' });
  });
});

describe('createLocator: a long wait for an answer', () => {
  const slowTimers = (h: ReturnType<typeof harness>) => h.timers.filter((t) => t.ms === SLOW_ASK_MS);

  it('marks the ask as slow once SLOW_ASK_MS has passed with no answer, not before', () => {
    expect(SLOW_ASK_MS).toBe(6000);
    const h = harness();
    h.locator.start();
    expect(slowTimers(h).length).toBe(1);
    expect(h.last()).toEqual({ status: 'asking' });
    slowTimers(h)[0]?.fn();
    expect(h.last()).toEqual({ status: 'asking', slow: true });
  });

  it('keeps the permission answer when the ask turns slow', async () => {
    const h = harness({ permissions: { query: () => Promise.resolve({ state: 'prompt' }) } });
    h.locator.start();
    await flush();
    slowTimers(h)[0]?.fn();
    expect(h.last()).toEqual({ status: 'asking', permission: 'prompt', slow: true });
  });

  it('cancels the slow mark on a fix, a refusal and a stop', () => {
    const fixed = harness();
    fixed.locator.start();
    fixed.fix(46.8, -92.1);
    expect(slowTimers(fixed)[0]?.live).toBe(false);
    const refused = harness();
    refused.locator.start();
    refused.fail(1);
    expect(slowTimers(refused)[0]?.live).toBe(false);
    const stopped = harness();
    stopped.locator.start();
    stopped.locator.stop();
    expect(slowTimers(stopped)[0]?.live).toBe(false);
  });

  it('does not mark a late slow timer after the state moved on', () => {
    const h = harness();
    h.locator.start();
    h.fix(46.8, -92.1);
    slowTimers(h)[0]?.fn();
    expect(h.last()?.status).toBe('tracking');
  });
});
