import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Snapshot, SourceId, SourceReport } from '../../src/contract';
import { loadSnapshot } from '../../src/data';
import { buildStations, summarise } from '../../src/data/merge';
import { withPositionCounts } from '../../src/data/position';
import { combineAmbient } from '../../src/data/snapshot';
import { fetchAmbient, parseAmbientOuter } from '../../src/data/sources/ambient';
import { fetchCoops } from '../../src/data/sources/coops';
import { fetchIem } from '../../src/data/sources/iem';
import { fetchNws } from '../../src/data/sources/nws';
import { fetchUsgs } from '../../src/data/sources/usgs';
import ambient from '../fixtures/ambient-devices.json';
import coopsAir from '../fixtures/coops-air.json';
import coopsWater from '../fixtures/coops-water.json';
import iem from '../fixtures/iem-currents.json';
import nwsObs from '../fixtures/nws-observations.json';
import usgs from '../fixtures/usgs-iv.json';

const NOW = new Date('2026-11-28T17:00:00Z');
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ORDER: SourceId[] = ['nws', 'iem', 'ambient', 'coops', 'usgs'];
const HOST_OF: Record<string, SourceId> = {
  'api.weather.gov': 'nws',
  'mesonet.agron.iastate.edu': 'iem',
  'lightning.ambientweather.net': 'ambient',
  'api.tidesandcurrents.noaa.gov': 'coops',
  'waterservices.usgs.gov': 'usgs',
};

/** A fake network. `delays` holds a wait in ms per host; `broken` hosts throw like a blocked request. */
function network(delays: Partial<Record<SourceId, number>> = {}, broken: SourceId[] = []) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request): Promise<Response> => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const id = HOST_OF[url.host];
      if (!id) throw new Error(`unexpected host ${url.host}`);
      await sleep(delays[id] ?? 0);
      if (broken.includes(id)) throw new TypeError('Failed to fetch');
      switch (id) {
        case 'nws':
          return json(nwsObs.observations.KDLH);
        case 'iem':
          return json(iem);
        case 'ambient':
          return json(ambient);
        case 'coops':
          return json(url.searchParams.get('product') === 'air_temperature' ? coopsAir : coopsWater);
        default:
          return json(usgs);
      }
    }),
  );
}

/** The rule loadSnapshot applied before it reported progress: wait for all five, merge once. */
async function allAtOnce(outer: SourceReport | null = null): Promise<Snapshot> {
  const settled = await Promise.all([fetchNws(NOW), fetchIem(NOW), fetchAmbient(NOW), fetchCoops(NOW), fetchUsgs(NOW)]);
  const reports = [...settled];
  reports[2] = combineAmbient(reports[2]!, outer);
  const stations = buildStations(reports, NOW);
  return { generatedAt: NOW.toISOString(), sources: withPositionCounts(reports, stations), stations, summary: summarise(stations) };
}

const outerReport = (): SourceReport =>
  parseAmbientOuter(
    { data: [{ _id: 'far', info: { name: 'Far', coords: { coords: { lat: 47.2, lon: -92.6 }, elevation: 300 } }, lastData: { tempf: 30, dateutc: NOW.getTime() - 60_000 } }] },
    NOW,
  );

const pendingOf = (s: Snapshot): SourceId[] => s.sources.filter((x) => x.status === 'pending').map((x) => x.source);

describe('loadSnapshot progress', () => {
  it('ends with exactly the all-at-once result, whatever order the feeds answer in', async () => {
    network();
    const expected = await allAtOnce();
    const plans: Partial<Record<SourceId, number>>[] = [
      { nws: 0, iem: 10, ambient: 20, coops: 30, usgs: 40 },
      { nws: 25, iem: 20, ambient: 15, coops: 10, usgs: 0 },
      { nws: 10, iem: 40, ambient: 0, coops: 25, usgs: 5 },
    ];
    for (const delays of plans) {
      network(delays);
      const final = await loadSnapshot(NOW, null, () => {});
      expect(final).toEqual(expected);
    }
  });

  it('keeps the all-at-once result when the outer Ambient report answers last', async () => {
    network();
    const expected = await allAtOnce(outerReport());
    network({ nws: 5 });
    const late = sleep(60).then(() => outerReport());
    const final = await loadSnapshot(NOW, late, () => {});
    expect(final).toEqual(expected);
  });

  it('reports a partial snapshot each time a feed answers, with the feeds still waited for marked pending', async () => {
    network({ nws: 0, iem: 15, ambient: 30, coops: 45, usgs: 60 });
    const seen: Snapshot[] = [];
    const final = await loadSnapshot(NOW, null, (s) => seen.push(s));
    expect(seen.length).toBeGreaterThanOrEqual(4);
    // A partial always lists all five feeds, in the fixed order.
    expect(seen.every((s) => s.sources.map((x) => x.source).join() === ORDER.join())).toBe(true);
    // The number of pending feeds only goes down, and every partial has at least one.
    const counts = seen.map((s) => pendingOf(s).length);
    expect(counts.every((n, i) => n >= 1 && (i === 0 || n <= counts[i - 1]!))).toBe(true);
    // Each pending report is explicit: no readings, no error, and it is not mistaken for a failure.
    const first = seen[0]!;
    const pend = first.sources.filter((x) => x.status === 'pending');
    expect(pend.every((x) => x.error === null && x.readings.length === 0 && x.counts.stationsInArea === 0)).toBe(true);
    expect(first.sources.filter((x) => x.status === 'error')).toEqual([]);
    // The stations of a partial come only from the feeds that have answered.
    const answered = new Set(first.sources.filter((x) => x.status === 'ok').map((x) => x.source));
    expect(first.stations.every((st) => st.readings.every((r) => answered.has(r.source)))).toBe(true);
    expect(first.stations.length).toBeGreaterThan(0);
    expect(first.stations.length).toBeLessThan(final.stations.length);
    // The final snapshot has no pending feed.
    expect(pendingOf(final)).toEqual([]);
  });

  it('shows a fast feed before a slow feed has answered, and does not wait for it', async () => {
    network({ usgs: 150 });
    const arrivals: { at: number; pending: SourceId[] }[] = [];
    const t0 = Date.now();
    const final = await loadSnapshot(NOW, null, (s) => arrivals.push({ at: Date.now() - t0, pending: pendingOf(s) }));
    const withUsgsPending = arrivals.filter((a) => a.pending.includes('usgs'));
    expect(withUsgsPending.length).toBeGreaterThan(0);
    expect(withUsgsPending.every((a) => a.at < 140)).toBe(true);
    expect(final.sources.find((s) => s.source === 'usgs')?.status).toBe('ok');
  });

  it('turns a failed feed into an error report in the partials too, never into pending', async () => {
    network({ usgs: 30 }, ['iem']);
    const seen: Snapshot[] = [];
    const final = await loadSnapshot(NOW, null, (s) => seen.push(s));
    const last = seen[seen.length - 1]!;
    expect(last.sources.find((s) => s.source === 'iem')?.status).toBe('error');
    expect(final.sources.find((s) => s.source === 'iem')?.status).toBe('error');
    expect(seen.every((s) => s.sources.find((x) => x.source === 'iem')?.status !== 'ok')).toBe(true);
  });

  it('does not make a partial snapshot wait for the outer Ambient report, and joins it once it is in', async () => {
    network({ nws: 5, iem: 5, coops: 5, usgs: 5 });
    const late = sleep(120).then(() => outerReport());
    const seen: Snapshot[] = [];
    const t0 = Date.now();
    const times: number[] = [];
    const final = await loadSnapshot(NOW, late, (s) => {
      seen.push(s);
      times.push(Date.now() - t0);
    });
    // Everything inner has answered long before the outer report: those partials carry the inner Ambient report alone.
    const inner = seen.find((s) => s.sources.find((x) => x.source === 'ambient')?.status === 'ok');
    expect(inner).toBeDefined();
    expect(inner!.stations.some((st) => st.readings.some((r) => r.stationId === 'far'))).toBe(false);
    expect(times[seen.indexOf(inner!)]!).toBeLessThan(100);
    // The last partial before the end does not hold the outer devices either; the final one does.
    expect(final.stations.some((st) => st.readings.some((r) => r.stationId === 'far'))).toBe(true);
  });

  it('never rejects, even when every feed fails or the callback throws', async () => {
    network({}, ORDER);
    const fn = vi.fn(() => {
      throw new Error('panel bug');
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const final = await loadSnapshot(NOW, null, fn);
    log.mockRestore();
    expect(final.sources.map((s) => s.status)).toEqual(['error', 'error', 'error', 'error', 'error']);
    expect(fn).toHaveBeenCalled();
    expect(final.stations).toEqual([]);
  });

  it('gives the same final snapshot when the callback throws as when there is none', async () => {
    network({ iem: 10, usgs: 20 });
    const quiet = await loadSnapshot(NOW);
    network({ iem: 10, usgs: 20 });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const noisy = await loadSnapshot(NOW, null, () => {
      throw new Error('panel bug');
    });
    log.mockRestore();
    expect(noisy).toEqual(quiet);
  });
});
