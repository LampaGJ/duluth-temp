import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAP_BOUNDS } from '../../src/contract';
import {
  GRID_COLS,
  GRID_ROWS,
  loadModelField,
  loadPointEstimate,
  modelGrid,
  modelFieldUrl,
  parseModelField,
  parsePointEstimate,
  pointEstimateUrl,
} from '../../src/data/openMeteo';
import grid from '../fixtures/openmeteo-grid.json';
import point from '../fixtures/openmeteo-point.json';

const NOW = new Date('2026-11-28T17:00:00Z');
afterEach(() => vi.unstubAllGlobals());

describe('modelGrid', () => {
  const g = modelGrid();

  it('is 13 columns by 11 rows with its edges on the map bounds', () => {
    expect(GRID_COLS).toBe(13);
    expect(GRID_ROWS).toBe(11);
    expect(g.lons).toHaveLength(13);
    expect(g.lats).toHaveLength(11);
    expect(g.lons[0]).toBe(MAP_BOUNDS.west);
    expect(g.lons[12]).toBe(MAP_BOUNDS.east);
    expect(g.lats[0]).toBe(MAP_BOUNDS.south);
    expect(g.lats[10]).toBe(MAP_BOUNDS.north);
  });

  it('runs west to east and south to north', () => {
    expect([...g.lons]).toEqual([...g.lons].sort((a, b) => a - b));
    expect([...g.lats]).toEqual([...g.lats].sort((a, b) => a - b));
  });

  it('lists 143 request points in row-major order, row 0 first', () => {
    expect(g.requestLats).toHaveLength(143);
    expect(g.requestLons).toHaveLength(143);
    expect(g.requestLats[0]).toBe(g.lats[0]);
    expect(g.requestLons[0]).toBe(g.lons[0]);
    expect(g.requestLons[1]).toBe(g.lons[1]);
    expect(g.requestLats[13]).toBe(g.lats[1]);
    expect(g.requestLons[13]).toBe(g.lons[0]);
    expect(g.requestLats[142]).toBe(g.lats[10]);
    expect(g.requestLons[142]).toBe(g.lons[12]);
  });

  it('matches the order of the captured response', () => {
    // Open-Meteo snaps each point to its own model grid, so a point may land a few hundredths of a degree
    // from its request. Neighbouring points can share a model cell, so check the snapped points never run backwards: west to east along a row, south to north by row.
    grid.forEach((p, i) => {
      expect(Math.abs(p.latitude - g.requestLats[i]!)).toBeLessThan(0.1);
      expect(Math.abs(p.longitude - g.requestLons[i]!)).toBeLessThan(0.1);
      if (i % GRID_COLS > 0) expect(p.longitude).toBeGreaterThanOrEqual(grid[i - 1]!.longitude);
      if (i >= GRID_COLS) expect(p.latitude).toBeGreaterThanOrEqual(grid[i - GRID_COLS]!.latitude);
    });
  });
});

describe('request URLs', () => {
  it('asks for current 2 m temperature and 10 m wind at all 143 points in one request', () => {
    const url = new URL(modelFieldUrl());
    expect(url.origin + url.pathname).toBe('https://api.open-meteo.com/v1/forecast');
    // Wind was added to this one request (see openMeteoWind.test.ts); temperature stays first.
    expect(url.searchParams.get('current')).toBe('temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m');
    expect(url.searchParams.get('latitude')!.split(',')).toHaveLength(143);
    expect(url.searchParams.get('longitude')!.split(',')).toHaveLength(143);
  });

  it('asks for one point', () => {
    const url = new URL(pointEstimateUrl(46.7867, -92.1005));
    expect(url.searchParams.get('latitude')).toBe('46.7867');
    expect(url.searchParams.get('longitude')).toBe('-92.1005');
    expect(url.searchParams.get('current')).toBe('temperature_2m');
  });
});

describe('parseModelField', () => {
  it('builds the contract shape from the captured grid', () => {
    const f = parseModelField(grid, NOW);
    expect(f.provider).toBe('Open-Meteo');
    expect(f.homepage).toBe('https://open-meteo.com/');
    expect(f.fetchedAt).toBe('2026-11-28T17:00:00.000Z');
    expect(f.validAt).toBe('2026-11-28T16:15:00.000Z');
    expect(f.cols).toBe(13);
    expect(f.rows).toBe(11);
    expect(f.lats).toHaveLength(11);
    expect(f.lons).toHaveLength(13);
    expect(f.tempC).toHaveLength(143);
    expect(f.tempC[0]).toBe(grid[0]!.current.temperature_2m);
    expect(f.tempC[13]).toBe(grid[13]!.current.temperature_2m);
    expect(f.tempC[142]).toBe(grid[142]!.current.temperature_2m);
  });

  it('rejects a response that is not 143 points', () => {
    expect(() => parseModelField(grid.slice(0, 142), NOW)).toThrow();
    expect(() => parseModelField({ latitude: 1 }, NOW)).toThrow();
  });

  it('rejects a grid whose points are valid for different times', () => {
    const bad = structuredClone(grid);
    bad[5]!.current.time = '2026-11-28T15:15';
    expect(() => parseModelField(bad, NOW)).toThrow(/same time/);
  });
});

describe('parsePointEstimate', () => {
  it('reads one point and reports the elevation the model used', () => {
    expect(parsePointEstimate(point, 46.7867, -92.1005)).toEqual({
      provider: 'Open-Meteo',
      homepage: 'https://open-meteo.com/',
      lat: 46.7867,
      lon: -92.1005,
      tempC: 6.6,
      validAt: '2026-11-28T16:15:00.000Z',
      modelElevM: 210,
    });
  });

  it('rejects a grid-shaped response', () => {
    expect(() => parsePointEstimate(grid, 46.7867, -92.1005)).toThrow();
  });
});

describe('loaders', () => {
  const stubFetch = (impl: (url: string, init?: RequestInit) => Promise<Response>) =>
    vi.stubGlobal('fetch', vi.fn(impl));
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('loadModelField makes one request and returns the field', async () => {
    const fetchMock = vi.fn(async () => json(grid));
    vi.stubGlobal('fetch', fetchMock);
    const f = await loadModelField();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(f.tempC).toHaveLength(143);
  });

  it('loadPointEstimate returns the estimate for the asked point', async () => {
    stubFetch(async () => json(point));
    const e = await loadPointEstimate(46.7867, -92.1005);
    expect(e.tempC).toBe(6.6);
    expect(e.lat).toBe(46.7867);
  });

  it('rejects with an Error when the service answers 500', async () => {
    stubFetch(async () => json({ reason: 'down' }, 500));
    await expect(loadModelField()).rejects.toThrow(/HTTP 500/);
    await expect(loadPointEstimate(46.7, -92.1)).rejects.toThrow(/HTTP 500/);
  });

  it('rejects with an Error when the network fails', async () => {
    stubFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(loadModelField()).rejects.toBeInstanceOf(Error);
  });

  it('sends no User-Agent header and a timeout signal', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => json(point));
    vi.stubGlobal('fetch', fetchMock);
    await loadPointEstimate(46.7, -92.1);
    const init = fetchMock.mock.calls[0]![1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.stringify(init?.headers ?? {}).toLowerCase()).not.toContain('user-agent');
  });
});
