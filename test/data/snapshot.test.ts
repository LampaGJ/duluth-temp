import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataApi } from '../../src/contract';
import { loadSnapshot } from '../../src/data';
import ambient from '../fixtures/ambient-devices.json';
import coopsAir from '../fixtures/coops-air.json';
import coopsWater from '../fixtures/coops-water.json';
import iem from '../fixtures/iem-currents.json';
import nwsObs from '../fixtures/nws-observations.json';
import usgs from '../fixtures/usgs-iv.json';

const NOW = new Date('2026-11-28T17:00:00Z');
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Handler = (url: URL) => Promise<Response> | Response;

/** A fake network: every NWS station answers with the KDLH fixture. `broken` hosts throw like a blocked request. */
function network(broken: string[] = [], overrides: Record<string, Handler> = {}) {
  const calls: { url: URL; init: RequestInit | undefined }[] = [];
  let running = 0;
  let peakNws = 0;
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    calls.push({ url, init });
    if (broken.includes(url.host)) throw new TypeError('Failed to fetch');
    const override = overrides[url.host];
    if (override) return override(url);
    switch (url.host) {
      case 'api.weather.gov': {
        running += 1;
        peakNws = Math.max(peakNws, running);
        await new Promise((r) => setTimeout(r, 2));
        running -= 1;
        return json(nwsObs.observations.KDLH);
      }
      case 'mesonet.agron.iastate.edu':
        return json(iem);
      case 'lightning.ambientweather.net':
        return json(ambient);
      case 'api.tidesandcurrents.noaa.gov':
        return json(url.searchParams.get('product') === 'air_temperature' ? coopsAir : coopsWater);
      case 'waterservices.usgs.gov':
        return json(usgs);
      default:
        throw new Error(`unexpected host ${url.host}`);
    }
  };
  const fetchMock = vi.fn(impl);
  vi.stubGlobal('fetch', fetchMock);
  return { calls, peakNws: () => peakNws };
}

describe('public surface', () => {
  it('exports exactly the three DataApi functions, and they satisfy the contract', async () => {
    const mod = await import('../../src/data');
    expect(Object.keys(mod).sort()).toEqual(['loadModelField', 'loadPointEstimate', 'loadSnapshot']);
    const api: DataApi = { loadSnapshot: mod.loadSnapshot, loadModelField: mod.loadModelField, loadPointEstimate: mod.loadPointEstimate };
    expect(typeof api.loadSnapshot).toBe('function');
  });
});

describe('loadSnapshot', () => {
  it('returns five reports in the fixed order, all ok, and a merged station list', async () => {
    network();
    const snap = await loadSnapshot(NOW);
    expect(snap.generatedAt).toBe('2026-11-28T17:00:00.000Z');
    expect(snap.sources.map((s) => s.source)).toEqual(['nws', 'iem', 'ambient', 'coops', 'usgs']);
    expect(snap.sources.map((s) => s.status)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    expect(snap.sources.every((s) => s.fetchedAt === snap.generatedAt)).toBe(true);
    expect(snap.stations.length).toBeGreaterThan(0);
    expect(snap.summary.freshAirStations).toBeGreaterThan(0);
  });

  it('merges the airport reported by NWS (KDLH) and by IEM (DLH) into one station', async () => {
    network();
    const snap = await loadSnapshot(NOW);
    const dlh = snap.stations.filter((s) => s.key === 'DLH');
    expect(dlh).toHaveLength(1);
    const sources = new Set(dlh[0]!.readings.map((r) => r.source));
    expect(sources).toEqual(new Set(['nws', 'iem']));
  });

  it('merges the harbor gauge from CO-OPS and NWS and keeps its water reading', async () => {
    network();
    const snap = await loadSnapshot(NOW);
    const dulm5 = snap.stations.find((s) => s.key === 'DULM5');
    expect(dulm5?.readings.some((r) => r.source === 'coops' && r.kind === 'water')).toBe(true);
    expect(dulm5?.readings.some((r) => r.source === 'coops' && r.kind === 'air')).toBe(true);
  });

  it('reports exactly one error when one source throws, and still returns the others', async () => {
    network(['lightning.ambientweather.net']);
    const snap = await loadSnapshot(NOW);
    expect(snap.sources).toHaveLength(5);
    const errors = snap.sources.filter((s) => s.status === 'error');
    expect(errors).toHaveLength(1);
    const bad = errors[0]!;
    expect(bad.source).toBe('ambient');
    expect(bad.error).toMatch(/\.$/);
    expect(bad.readings).toEqual([]);
    expect(snap.sources.filter((s) => s.status === 'ok')).toHaveLength(4);
    expect(snap.stations.length).toBeGreaterThan(0);
    expect(snap.stations.some((s) => s.readings.some((r) => r.source === 'ambient'))).toBe(false);
  });

  it('never rejects, even when every source fails', async () => {
    network(['api.weather.gov', 'mesonet.agron.iastate.edu', 'lightning.ambientweather.net', 'api.tidesandcurrents.noaa.gov', 'waterservices.usgs.gov']);
    const snap = await loadSnapshot(NOW);
    expect(snap.sources.map((s) => s.status)).toEqual(['error', 'error', 'error', 'error', 'error']);
    expect(snap.stations).toEqual([]);
    expect(snap.summary).toEqual({
      freshAirStations: 0,
      minAirC: null,
      maxAirC: null,
      minAirStationKey: null,
      maxAirStationKey: null,
    });
  });

  it('turns a source that answers with the wrong shape into an error, not an empty source', async () => {
    network([], { 'waterservices.usgs.gov': () => json({ message: 'maintenance' }) });
    const snap = await loadSnapshot(NOW);
    const usgsReport = snap.sources.find((s) => s.source === 'usgs')!;
    expect(usgsReport.status).toBe('error');
    expect(usgsReport.error).toMatch(/unexpected shape/);
  });

  it('turns an HTTP 500 into an error', async () => {
    network([], { 'mesonet.agron.iastate.edu': () => json({}, 500) });
    const snap = await loadSnapshot(NOW);
    const r = snap.sources.find((s) => s.source === 'iem')!;
    expect(r.status).toBe('error');
    expect(r.error).toBe('The server answered HTTP 500.');
  });

  it('counts an NWS station with no recent observation as unreachable and keeps the source ok', async () => {
    let n = 0;
    network([], {
      'api.weather.gov': async () => (n++ % 2 === 0 ? json(nwsObs.observations.KDLH) : json({}, 404)),
    });
    const snap = await loadSnapshot(NOW);
    const nws = snap.sources.find((s) => s.source === 'nws')!;
    expect(nws.status).toBe('ok');
    expect(nws.counts.unreachable).toBe(Math.floor(nws.counts.stationsInArea / 2));
  });

  it('asks NWS for at most six stations at once', async () => {
    const net = network();
    await loadSnapshot(NOW);
    expect(net.peakNws()).toBe(6);
  });

  it('asks IEM once, for every inventory station', async () => {
    const net = network();
    await loadSnapshot(NOW);
    const iemCalls = net.calls.filter((c) => c.url.host === 'mesonet.agron.iastate.edu');
    expect(iemCalls).toHaveLength(1);
    expect(iemCalls[0]!.url.searchParams.getAll('station').length).toBeGreaterThan(10);
  });

  it('asks Ambient once with the map bounds', async () => {
    const net = network();
    await loadSnapshot(NOW);
    const calls = net.calls.filter((c) => c.url.host === 'lightning.ambientweather.net');
    expect(calls).toHaveLength(1);
    const q = calls[0]!.url.searchParams;
    expect(q.get('$publicBox[0][0]')).toBe('-92.45');
    expect(q.get('$publicBox[0][1]')).toBe('46.6');
    expect(q.get('$publicBox[1][0]')).toBe('-91.85');
    expect(q.get('$publicBox[1][1]')).toBe('46.95');
    expect(q.get('$limit')).toBe('500');
  });

  it('asks USGS for the bounds and the two temperature parameters', async () => {
    const net = network();
    await loadSnapshot(NOW);
    const c = net.calls.find((x) => x.url.host === 'waterservices.usgs.gov')!;
    expect(c.url.searchParams.get('bBox')).toBe('-92.45,46.6,-91.85,46.95');
    expect(c.url.searchParams.get('parameterCd')).toBe('00010,00020');
  });

  it('asks CO-OPS for air, water and (the gauge has an anemometer) wind', async () => {
    const net = network();
    await loadSnapshot(NOW);
    const products = net.calls
      .filter((x) => x.url.host === 'api.tidesandcurrents.noaa.gov')
      .map((x) => x.url.searchParams.get('product'))
      .sort();
    expect(products).toEqual(['air_temperature', 'water_temperature', 'wind']);
  });

  it('sends every request with a timeout signal and no custom headers', async () => {
    const net = network();
    await loadSnapshot(NOW);
    expect(net.calls.length).toBeGreaterThan(30);
    for (const c of net.calls) {
      expect(c.init?.signal).toBeInstanceOf(AbortSignal);
      expect(JSON.stringify(c.init?.headers ?? {}).toLowerCase()).not.toContain('user-agent');
    }
  });

  it('uses the now it is given: a clock a day later expires every reading', async () => {
    network();
    const snap = await loadSnapshot(new Date('2026-11-30T17:00:00Z'));
    expect(snap.stations).toEqual([]);
    expect(snap.sources.every((s) => s.status === 'ok')).toBe(true);
    expect(snap.sources.reduce((n, s) => n + s.counts.expired, 0)).toBeGreaterThan(0);
  });
});
