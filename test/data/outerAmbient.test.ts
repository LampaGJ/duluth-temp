import { afterEach, describe, expect, it, vi } from 'vitest';
import { OUTER_BOUNDS, type SourceReport } from '../../src/contract';
import { loadSnapshot } from '../../src/data';
import { combineAmbient } from '../../src/data/snapshot';
import { ambientUrl, fetchAmbientOuter, parseAmbientOuter } from '../../src/data/sources/ambient';
import ambient from '../fixtures/ambient-devices.json';

const NOW = new Date('2026-11-28T17:00:00Z');
afterEach(() => vi.unstubAllGlobals());

/** One device at (lat, lon) with a fresh temperature, in the response shape. */
function device(id: string, lat: number, lon: number, tempf = 32) {
  return {
    _id: id,
    info: { name: `Station ${id}`, coords: { coords: { lat, lon }, elevation: 300 } },
    lastData: { tempf, dateutc: NOW.getTime() - 60_000 },
  };
}

describe('the outer Ambient box', () => {
  it('asks for the outer box', () => {
    const q = new URL(ambientUrl(OUTER_BOUNDS)).searchParams;
    expect(q.get('$publicBox[0][0]')).toBe('-93.05');
    expect(q.get('$publicBox[0][1]')).toBe('46.15');
    expect(q.get('$publicBox[1][0]')).toBe('-91.25');
    expect(q.get('$publicBox[1][1]')).toBe('47.39');
  });

  it('keeps only devices outside the inner map and inside the outer box', () => {
    const body = { data: [device('in', 46.8, -92.1), device('out', 47.2, -92.6), device('beyond', 48, -92.6)] };
    const report = parseAmbientOuter(body, NOW);
    expect(report.readings.map((r) => r.stationId)).toEqual(['out']);
    expect(report.counts.stationsInArea).toBe(1);
  });

  it('never carries a MAC address or a street address', async () => {
    const raw = { ...device('out', 47.2, -92.6), macAddress: 'AA:BB:CC:DD:EE:FF', info: { ...device('out', 47.2, -92.6).info, address: '1 Main St' } };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [raw] }), { status: 200 })));
    const text = JSON.stringify(await fetchAmbientOuter(NOW));
    expect(text).not.toMatch(/AA:BB|macAddress|Main St/);
  });
});

describe('combineAmbient', () => {
  const inner = parseAmbientOuter({ data: [] }, NOW);
  const outer = parseAmbientOuter({ data: [device('out', 47.2, -92.6)] }, NOW);

  it('adds the outer readings and counts to the inner report', () => {
    const innerWith: SourceReport = { ...inner, counts: { ...inner.counts, stationsInArea: 3 } };
    const c = combineAmbient(innerWith, outer);
    expect(c.readings).toHaveLength(1);
    expect(c.counts.stationsInArea).toBe(4);
    expect(c.status).toBe('ok');
  });

  it('keeps the inner report as it is when the outer one failed or is missing', () => {
    const failed: SourceReport = { ...outer, status: 'error', error: 'Failed.', readings: [] };
    expect(combineAmbient(inner, failed)).toBe(inner);
    expect(combineAmbient(inner, null)).toBe(inner);
  });
});

describe('loadSnapshot with an outer Ambient report', () => {
  it('merges the outer stations into the snapshot without a second Ambient request', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
        calls.push(url.host);
        if (url.host === 'lightning.ambientweather.net') return new Response(JSON.stringify(ambient), { status: 200 });
        throw new TypeError('Failed to fetch');
      }),
    );
    const outer = parseAmbientOuter({ data: [device('out', 47.2, -92.6)] }, NOW);
    const snap = await loadSnapshot(NOW, Promise.resolve(outer));
    expect(calls.filter((h) => h === 'lightning.ambientweather.net')).toHaveLength(1);
    expect(snap.stations.some((s) => s.readings.some((r) => r.stationId === 'out'))).toBe(true);
  });
});
