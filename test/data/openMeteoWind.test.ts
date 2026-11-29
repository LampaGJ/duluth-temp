// The model's 10 m wind on the grid, read from the real captured responses (test/fixtures/openmeteo-*-wind.json).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadModelField, modelFieldUrl, parseModelField, parsePointEstimate, pointEstimateUrl } from '../../src/data/openMeteo';
import gridTemp from '../fixtures/openmeteo-grid.json';
import gridWind from '../fixtures/openmeteo-grid-wind.json';
import pointWind from '../fixtures/openmeteo-point-wind.json';

const NOW = new Date('2026-11-29T02:45:00Z');
type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const copy = (x: unknown): Loose[] => structuredClone(x) as Loose[];
afterEach(() => vi.unstubAllGlobals());

describe('the grid request', () => {
  it('asks for temperature and 10 m wind at all 143 points in one request, with the wind unit set to m/s', () => {
    const url = new URL(modelFieldUrl());
    expect(url.searchParams.get('current')).toBe('temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m');
    expect(url.searchParams.get('wind_speed_unit')).toBe('ms');
    expect(url.searchParams.get('latitude')!.split(',')).toHaveLength(143);
  });

  it('leaves the clicked-point request alone: temperature only', () => {
    expect(new URL(pointEstimateUrl(46.7867, -92.1005)).searchParams.get('current')).toBe('temperature_2m');
  });
});

describe('parseModelField wind', () => {
  it('carries a wind grid in the same order as the temperatures, in m/s and degrees', () => {
    const f = parseModelField(gridWind, NOW);
    expect(f.wind).not.toBeNull();
    expect(f.wind!.speedMs).toHaveLength(143);
    expect(f.wind!.fromDeg).toHaveLength(143);
    expect(f.wind!.gustMs).toHaveLength(143);
    expect(f.wind!.speedMs[0]).toBe(4.85);
    expect(f.wind!.fromDeg[0]).toBe(287);
    expect(f.wind!.gustMs[0]).toBe(11.5);
    expect(f.tempC[0]).toBe(3.5);
  });

  it('keeps every value inside the validity rules', () => {
    const w = parseModelField(gridWind, NOW).wind!;
    const badSpeed = w.speedMs.filter((v) => !(v >= 0 && v <= 75)).length;
    const badDir = w.fromDeg.filter((v) => v !== null && !(v >= 0 && v < 360)).length;
    const badGust = w.gustMs.filter((g, i) => g !== null && g < w.speedMs[i]!).length;
    expect({ badSpeed, badDir, badGust }).toEqual({ badSpeed: 0, badDir: 0, badGust: 0 });
  });

  it('has no wind (null) for a response that carries only temperature, and the field still loads', () => {
    const f = parseModelField(gridTemp, NOW);
    expect(f.wind).toBeNull();
    expect(f.tempC).toHaveLength(143);
  });

  it('gives a null wind, and keeps the temperatures, when one point has a malformed wind', () => {
    const bad = copy(gridWind);
    bad[7]!.current.wind_speed_10m = 'fast';
    const f = parseModelField(bad, NOW);
    expect(f.wind).toBeNull();
    expect(f.tempC[7]).toBe(gridWind[7]!.current.temperature_2m);
  });

  it('gives a null wind when one speed is above 75 m/s', () => {
    const bad = copy(gridWind);
    bad[3]!.current.wind_speed_10m = 90;
    expect(parseModelField(bad, NOW).wind).toBeNull();
  });

  it('applies the cell rules: calm has no direction, a gust below the speed is dropped, 360 is 0', () => {
    const g = copy(gridWind);
    g[0]!.current.wind_speed_10m = 0.1;
    g[0]!.current.wind_direction_10m = 200;
    g[1]!.current.wind_speed_10m = 6;
    g[1]!.current.wind_gusts_10m = 2;
    g[2]!.current.wind_direction_10m = 360;
    const w = parseModelField(g, NOW).wind!;
    expect(w.fromDeg[0]).toBeNull();
    expect(w.gustMs[1]).toBeNull();
    expect(w.fromDeg[2]).toBe(0);
  });

  it('puts null in the direction and gust of a cell the model left out, and keeps the rest', () => {
    const g = copy(gridWind);
    g[4]!.current.wind_direction_10m = null;
    g[4]!.current.wind_gusts_10m = null;
    const w = parseModelField(g, NOW).wind!;
    expect(w.fromDeg[4]).toBeNull();
    expect(w.gustMs[4]).toBeNull();
    expect(w.speedMs[4]).toBe(gridWind[4]!.current.wind_speed_10m);
  });
});

describe('the clicked point', () => {
  it('still reads the temperature from a response that carries wind variables', () => {
    expect(parsePointEstimate(pointWind, 46.7867, -92.1005).tempC).toBe(pointWind.current.temperature_2m);
  });
});

describe('loadModelField', () => {
  it('makes one request and returns the wind grid', async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify(gridWind), { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const f = await loadModelField();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(f.wind?.speedMs).toHaveLength(143);
  });
});
