import { describe, expect, it } from 'vitest';
import type { Station } from '../../src/contract';
import {
  ELEVATION_WEIGHT,
  FALLBACK_OPTIONS,
  GRADE,
  HIDDEN_STOP_MS,
  LOW_ACCURACY_WATCH_OPTIONS,
  MESSAGE_MAX,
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

type GeoError = { code: number; message?: string };

/**
 * `fallback` says what the one-shot request (`getCurrentPosition`) does when the controller makes it: `echo` (the default)
 * fails at once with the error the watch just gave, so a test of a refusal sees the refusal; `manual` leaves it pending
 * for the test to answer with `currentFix` or `currentFail`.
 */
function harness(opts: { api?: GeoApi | null; permissions?: PermissionsApi; fallback?: 'echo' | 'manual' } = {}) {
  let t = 1_000_000;
  const log: string[] = [];
  const states: LocationState[] = [];
  let ok: ((p: unknown) => void) | null = null;
  let err: ((e: GeoError) => void) | null = null;
  let lastWatchError: GeoError = { code: 0 };
  const current: { options: object; ok: (p: unknown) => void; err: (e: GeoError) => void }[] = [];
  let nextId = 7;
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const api: GeoApi = {
    watchPosition(success, error, options) {
      ok = success;
      err = (e) => {
        lastWatchError = e;
        error(e);
      };
      log.push(`watch ${JSON.stringify(options)}`);
      return nextId++;
    },
    clearWatch(id) {
      log.push(`clear ${id}`);
    },
    getCurrentPosition(success, error, options) {
      log.push(`current ${JSON.stringify(options)}`);
      current.push({ options, ok: success, err: error });
      if ((opts.fallback ?? 'echo') === 'echo') error(lastWatchError);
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
    fail: (code: number, message?: string) => err?.(message === undefined ? { code } : { code, message }),
    current,
    currentFix: (lat: number, lon: number, accuracy = 10) => current.at(-1)?.ok({ coords: { latitude: lat, longitude: lon, accuracy } }),
    currentFail: (code: number, message?: string) => current.at(-1)?.err(message === undefined ? { code } : { code, message }),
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
    expect(h.last()).toEqual({ status: 'denied', afterMs: 0, code: 1 });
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
    expect(QUICK_REFUSAL_MS).toBe(1500);
    expect(refusalKind(0)).toBe('not-asked');
    expect(refusalKind(1499)).toBe('not-asked');
    expect(refusalKind(1500)).toBe('declined');
    expect(refusalKind(5000)).toBe('declined');
  });

  it('counts a cold first refusal (762 ms measured in iOS Safari) as refused without asking', () => {
    expect(refusalKind(762)).toBe('not-asked');
    const h = harness({ fallback: 'manual' });
    h.locator.start();
    h.advance(762);
    h.fail(1, 'User denied Geolocation');
    expect(h.log.filter((l) => l.startsWith('current')).length).toBe(1); // the fallback is made: the refusal was instant
    h.currentFail(1, 'User denied Geolocation');
    expect(h.last()).toEqual({ status: 'denied', afterMs: 762, code: 1, message: 'User denied Geolocation' });
  });
});

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('createLocator: how long a refusal took', () => {
  it('puts the wait on "denied": none for an instant refusal, 4 s for a slow one', () => {
    const quick = harness();
    quick.locator.start();
    quick.fail(1);
    expect(quick.last()).toEqual({ status: 'denied', afterMs: 0, code: 1 });
    const slow = harness();
    slow.locator.start();
    slow.advance(4000);
    slow.fail(1);
    expect(slow.last()).toEqual({ status: 'denied', afterMs: 4000, code: 1 });
  });

  it("measures each try from that try's own start", () => {
    const h = harness();
    h.locator.start();
    h.advance(9000);
    h.locator.stop();
    h.locator.start();
    h.advance(120);
    h.fail(1);
    expect(h.last()).toEqual({ status: 'denied', afterMs: 120, code: 1 });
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
    // Each locator asks twice: once when it is created (before any request), once after the request is made.
    expect(seen).toEqual(Array(6).fill({ name: 'geolocation' }));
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
    expect(log).toEqual(['query']); // the early query, made when the locator was created
    h.locator.start();
    expect(h.log.length).toBe(1);
    expect(h.log[0]?.startsWith('watch')).toBe(true);
    expect(log).toEqual(['query', 'query']); // the query after the request
    expect(h.locator.state()).toEqual({ status: 'asking' });
  });

  it('puts a late answer on a refusal that already arrived', async () => {
    const h = harness({ permissions: answering('denied') });
    h.locator.start();
    h.advance(50);
    h.fail(1);
    expect(h.last()).toEqual({ status: 'denied', afterMs: 50, code: 1 });
    await flush();
    expect(h.last()).toEqual({ status: 'denied', afterMs: 50, code: 1, permission: 'denied' });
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

describe('createLocator: the permission read before the request', () => {
  /** A permissions API whose status object can change state and fire `change`, as a browser's does. */
  const watched = (...answers: string[]) => {
    const listeners: (() => void)[] = [];
    let queries = 0;
    const status = {
      state: answers[0] ?? 'prompt',
      addEventListener: (_type: 'change', fn: () => void) => {
        listeners.push(fn);
      },
    };
    const api: PermissionsApi = {
      query: () => {
        status.state = answers[Math.min(queries, answers.length - 1)] ?? 'prompt';
        queries += 1;
        return Promise.resolve(status);
      },
    };
    return {
      api,
      listeners,
      set: (state: string) => {
        status.state = state;
        for (const fn of listeners) fn();
      },
      queries: () => queries,
    };
  };

  it('asks once when the locator is created, before any tap and before any request', async () => {
    const p = watched('granted');
    const h = harness({ permissions: p.api });
    expect(p.queries()).toBe(1);
    expect(h.log).toEqual([]);
    await flush();
    expect(p.queries()).toBe(1);
  });

  it('puts the answer read before the request on a refusal, next to the answer read after it', async () => {
    const p = watched('granted', 'denied'); // allowed on the page, then "denied" once the request was refused
    const h = harness({ permissions: p.api });
    await flush();
    h.locator.start();
    h.advance(5);
    h.fail(1, 'User denied Geolocation');
    expect(h.last()).toEqual({ status: 'denied', afterMs: 5, permissionBefore: 'granted', code: 1, message: 'User denied Geolocation' });
    await flush();
    expect(h.last()).toEqual({ status: 'denied', afterMs: 5, permissionBefore: 'granted', permission: 'denied', code: 1, message: 'User denied Geolocation' });
  });

  it('still makes the request in the tap itself, with the early answer in hand or not', async () => {
    const pending = harness({ permissions: { query: () => new Promise(() => undefined) } });
    pending.locator.start();
    expect(pending.log.length).toBe(1);
    expect(pending.log[0]?.startsWith('watch')).toBe(true);
    const answered = harness({ permissions: watched('granted').api });
    await flush();
    answered.locator.start();
    expect(answered.log.length).toBe(1);
    expect(answered.log[0]?.startsWith('watch')).toBe(true);
  });

  it('leaves the early answer off when it had not arrived by the tap, and falls back to the answer after the request', async () => {
    const p = watched('granted', 'denied');
    const h = harness({ permissions: p.api });
    h.locator.start(); // same tick as creation: the early answer has not arrived
    h.fail(1);
    expect(h.last()).toEqual({ status: 'denied', afterMs: 0, code: 1 });
    await flush();
    expect(h.last()).toEqual({ status: 'denied', afterMs: 0, permission: 'denied', code: 1 });
  });

  it('does not keep an early answer of "unknown", for a failed query or a word it does not know', async () => {
    const odd = harness({ permissions: watched('something-new').api });
    const rejects = harness({ permissions: { query: () => Promise.reject(new Error('no')) } });
    await flush();
    for (const h of [odd, rejects]) {
      h.locator.start();
      h.fail(1);
      expect(h.last()).toEqual({ status: 'denied', afterMs: 0, code: 1 });
    }
  });

  it('takes a later change of the permission for the next tap', async () => {
    const p = watched('prompt', 'prompt', 'granted');
    const h = harness({ permissions: p.api });
    await flush();
    p.set('granted'); // for example the person allowed the site in the page menu
    h.locator.start();
    h.fail(1);
    expect(h.last()).toEqual({ status: 'denied', afterMs: 0, permissionBefore: 'granted', code: 1 });
  });

  it('ignores the "denied" that the refusal itself causes, so the next tap still reads the answer from before it', async () => {
    const p = watched('granted', 'denied', 'denied');
    const h = harness({ permissions: p.api });
    await flush();
    h.locator.start();
    h.fail(1); // the browser now reports "denied" and fires change
    p.set('denied');
    await flush();
    h.locator.toggle();
    h.fail(1);
    const s = h.last();
    expect(s?.status === 'denied' ? s.permissionBefore : null).toBe('granted');
  });

  it('works when the status object has no change event', async () => {
    const h = harness({ permissions: { query: () => Promise.resolve({ state: 'granted' }) } });
    await flush();
    h.locator.start();
    h.fail(1);
    expect(h.last()).toEqual({ status: 'denied', afterMs: 0, permissionBefore: 'granted', code: 1 });
  });

  it('carries the early answer into a refusal that follows a failed fallback, with the first timing', async () => {
    const h = harness({ fallback: 'manual', permissions: watched('granted', 'denied').api });
    await flush();
    h.locator.start();
    h.advance(762);
    h.fail(1, 'User denied Geolocation');
    h.advance(300);
    h.currentFail(1, 'User denied Geolocation');
    expect(h.last()).toEqual({ status: 'denied', afterMs: 762, permissionBefore: 'granted', code: 1, message: 'User denied Geolocation' });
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

// ---- the browser's own error -----------------------------------------------------------------------------------

describe('createLocator: the error the browser gave', () => {
  it('keeps the numeric code and the message on a refusal', () => {
    const h = harness();
    h.locator.start();
    h.advance(4000);
    h.fail(1, 'User denied Geolocation');
    expect(h.last()).toEqual({ status: 'denied', afterMs: 4000, code: 1, message: 'User denied Geolocation' });
  });

  it('keeps the code and message on a failure to find a position', () => {
    const timeout = harness();
    timeout.locator.start();
    timeout.fail(3, 'Timeout expired');
    expect(timeout.last()).toEqual({ status: 'unavailable', reason: 'timeout', code: 3, message: 'Timeout expired' });
    const lost = harness();
    lost.locator.start();
    lost.fail(2, 'Position update is unavailable');
    expect(lost.last()).toEqual({ status: 'unavailable', reason: 'position-unavailable', code: 2, message: 'Position update is unavailable' });
  });

  it('trims the message, caps it at 120 characters, and leaves markup as plain text', () => {
    expect(MESSAGE_MAX).toBe(120);
    const long = harness();
    long.locator.start();
    long.advance(4000);
    long.fail(1, `  ${'x'.repeat(200)}  `);
    const state = long.last();
    expect(state?.status === 'denied' ? state.message : null).toBe('x'.repeat(120));
    const markup = harness();
    markup.locator.start();
    markup.advance(4000);
    markup.fail(1, ' <b>"hi"</b> & <img src=x onerror=alert(1)> ');
    const kept = markup.last();
    expect(kept?.status === 'denied' ? kept.message : null).toBe('<b>"hi"</b> & <img src=x onerror=alert(1)>');
  });

  it('leaves out a message that is empty, blank or not a string, and a code that is not a whole number', () => {
    const odd: unknown[] = ['', '   ', 42, null, { text: 'no' }];
    let withMessage = 0;
    for (const message of odd) {
      const h = harness();
      h.locator.start();
      h.advance(4000);
      // The harness passes the value straight through, as a browser object would.
      h.fail(1, message as string);
      const s = h.last();
      if (s?.status === 'denied' && 'message' in s) withMessage += 1;
    }
    expect(withMessage).toBe(0);
    const bad = harness();
    bad.locator.start();
    bad.advance(4000);
    bad.fail(Number.NaN, 'x');
    const s = bad.last();
    expect(s?.status === 'unavailable' && 'code' in s).toBe(false);
  });

  it('puts a message with control characters on the card as one clean line', () => {
    const h = harness();
    h.locator.start();
    h.advance(4000);
    h.fail(1, 'line one\nline two\u0000end');
    const s = h.last();
    expect(s?.status === 'denied' ? s.message : null).toBe('line one line two end');
  });

  it('never writes the error message to the console', () => {
    const seen: unknown[][] = [];
    const orig = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
    for (const k of Object.keys(orig) as (keyof typeof orig)[]) console[k] = (...a: unknown[]) => void seen.push(a);
    try {
      const h = harness();
      h.locator.start();
      h.fail(1, 'User denied Geolocation');
      const slow = harness();
      slow.locator.start();
      slow.advance(5000);
      slow.fail(1, 'User denied Geolocation');
    } finally {
      Object.assign(console, orig);
    }
    expect(seen).toEqual([]);
  });
});

// ---- the one fallback request ----------------------------------------------------------------------------------

describe('createLocator: one fallback request after an instant refusal', () => {
  const currentCalls = (h: ReturnType<typeof harness>) => h.log.filter((l) => l.startsWith('current'));

  it('asks for a low-accuracy, old-enough position once, and keeps asking meanwhile', () => {
    expect(FALLBACK_OPTIONS).toEqual({ enableHighAccuracy: false, maximumAge: 600_000, timeout: 10_000 });
    const h = harness({ fallback: 'manual' });
    h.locator.start();
    h.advance(5);
    h.fail(1, 'User denied Geolocation');
    expect(currentCalls(h)).toEqual([`current ${JSON.stringify(FALLBACK_OPTIONS)}`]);
    expect(h.last()).toEqual({ status: 'asking' });
    expect(h.log).toContain('clear 7');
  });

  it('turns a fix from the fallback into a normal fix and watches again with the low-accuracy options', () => {
    expect(LOW_ACCURACY_WATCH_OPTIONS).toEqual({ enableHighAccuracy: false, maximumAge: 30_000, timeout: 20_000 });
    const h = harness({ fallback: 'manual' });
    h.locator.start();
    h.advance(5);
    h.fail(1, 'User denied Geolocation');
    h.advance(20);
    h.currentFix(46.82, -92.06, 40);
    expect(h.last()).toEqual({ status: 'tracking', lon: -92.06, lat: 46.82, accuracyM: 40, at: 1_000_025 });
    expect(h.log.filter((l) => l.startsWith('watch'))).toEqual([`watch ${JSON.stringify(WATCH_OPTIONS)}`, `watch ${JSON.stringify(LOW_ACCURACY_WATCH_OPTIONS)}`]);
    h.advance(1000);
    h.fix(46.821, -92.061, 12);
    expect(h.last()).toEqual({ status: 'tracking', lon: -92.061, lat: 46.821, accuracyM: 12, at: 1_001_025 });
    h.locator.stop();
    expect(h.log).toContain('clear 8');
  });

  it('calls a fallback fix outside the inner map "outside"', () => {
    const h = harness({ fallback: 'manual' });
    h.locator.start();
    h.fail(1);
    h.currentFix(44.98, -93.26, 30);
    expect(h.last()?.status).toBe('outside');
  });

  it('shows the refusal when the fallback fails: the first error timing, the latest error code and message', () => {
    const h = harness({ fallback: 'manual' });
    h.locator.start();
    h.advance(5);
    h.fail(1, 'User denied Geolocation');
    h.advance(900);
    h.currentFail(1, 'Origin does not have permission to use Geolocation service');
    expect(h.last()).toEqual({ status: 'denied', afterMs: 5, code: 1, message: 'Origin does not have permission to use Geolocation service' });
    expect(refusalKind(5)).toBe('not-asked');
  });

  it('shows the refusal with the later error even when the fallback fails for another reason', () => {
    const h = harness({ fallback: 'manual' });
    h.locator.start();
    h.advance(5);
    h.fail(1, 'User denied Geolocation');
    h.currentFail(3, 'Timeout expired');
    expect(h.last()).toEqual({ status: 'denied', afterMs: 5, code: 3, message: 'Timeout expired' });
  });

  it('keeps the browser permission answer on the refusal that follows a failed fallback', async () => {
    const h = harness({ fallback: 'manual', permissions: { query: () => Promise.resolve({ state: 'granted' }) } });
    h.locator.start();
    await flush();
    h.fail(1, 'User denied Geolocation');
    expect(h.last()).toEqual({ status: 'asking', permission: 'granted' });
    h.currentFail(1, 'User denied Geolocation');
    expect(h.last()).toEqual({ status: 'denied', afterMs: 0, permission: 'granted', code: 1, message: 'User denied Geolocation' });
  });

  it('makes no fallback request after a slow refusal, a timeout, a lost signal or a fix', () => {
    const slow = harness({ fallback: 'manual' });
    slow.locator.start();
    slow.advance(QUICK_REFUSAL_MS);
    slow.fail(1);
    const timeout = harness({ fallback: 'manual' });
    timeout.locator.start();
    timeout.fail(3);
    const lost = harness({ fallback: 'manual' });
    lost.locator.start();
    lost.fail(2);
    const fixed = harness({ fallback: 'manual' });
    fixed.locator.start();
    fixed.fix(46.8, -92.1);
    expect([slow, timeout, lost, fixed].map((h) => currentCalls(h).length)).toEqual([0, 0, 0, 0]);
    expect(slow.last()?.status).toBe('denied');
  });

  it('makes the request exactly once, however many more errors the old watch or the fallback sends', () => {
    const h = harness({ fallback: 'manual' });
    h.locator.start();
    h.fail(1);
    h.fail(1);
    h.currentFail(1);
    h.currentFail(1);
    h.fail(1);
    expect(currentCalls(h).length).toBe(1);
    expect(h.states.filter((s) => s.status === 'denied').length).toBe(1);
  });

  it('does not loop: an instant refusal from the second watch shows the refusal and asks nothing more', () => {
    const h = harness({ fallback: 'manual' });
    h.locator.start();
    h.fail(1);
    h.currentFix(46.8, -92.1);
    h.fail(1, 'User denied Geolocation');
    expect(currentCalls(h).length).toBe(1);
    expect(h.last()?.status).toBe('denied');
  });

  it('starts a fresh fallback allowance on the next tap', () => {
    const h = harness();
    h.locator.toggle();
    h.fail(1);
    expect(h.last()?.status).toBe('denied');
    h.locator.toggle();
    h.fail(1);
    expect(currentCalls(h).length).toBe(2);
  });

  it('ignores the fallback answer after a stop', () => {
    const h = harness({ fallback: 'manual' });
    h.locator.start();
    h.fail(1);
    h.locator.stop();
    const before = h.states.length;
    h.currentFix(46.8, -92.1);
    h.currentFail(1);
    expect(h.states.length).toBe(before);
    expect(h.locator.state()).toEqual({ status: 'idle' });
    expect(h.log.filter((l) => l.startsWith('watch')).length).toBe(1);
  });

  it('lets a tap while the fallback is pending cancel the try', () => {
    const h = harness({ fallback: 'manual' });
    h.locator.toggle();
    h.fail(1);
    h.locator.toggle();
    expect(h.last()).toEqual({ status: 'idle' });
  });

  it('puts a bad fallback position down as unavailable, with no second watch', () => {
    const h = harness({ fallback: 'manual' });
    h.locator.start();
    h.fail(1);
    h.currentFix(Number.NaN, -92.1);
    expect(h.last()).toEqual({ status: 'unavailable', reason: 'position-unavailable' });
    expect(h.log.filter((l) => l.startsWith('watch')).length).toBe(1);
  });
});

describe('WATCH_OPTIONS', () => {
  it('asks for a precise fix, accepts one up to 30 s old, and waits up to 20 s', () => {
    expect(WATCH_OPTIONS).toEqual({ enableHighAccuracy: true, maximumAge: 30_000, timeout: 20_000 });
  });
});
