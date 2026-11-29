import { describe, expect, it } from 'vitest';
import { MAP_BOUNDS, OUTER_BOUNDS, OUTER_DISC } from '../../src/contract';
import { inOuterDisc } from '../../src/data/util';
import {
  OUTER_GRID_COLS,
  OUTER_GRID_POINTS,
  OUTER_GRID_ROWS,
  OUTER_URL_LIMIT,
  outerFieldUrl,
  outerGrid,
  parseOuterField,
} from '../../src/data/outerModel';

describe('OUTER_BOUNDS', () => {
  it('contains the inner map', () => {
    expect(OUTER_BOUNDS.west).toBeLessThan(MAP_BOUNDS.west);
    expect(OUTER_BOUNDS.east).toBeGreaterThan(MAP_BOUNDS.east);
    expect(OUTER_BOUNDS.south).toBeLessThan(MAP_BOUNDS.south);
    expect(OUTER_BOUNDS.north).toBeGreaterThan(MAP_BOUNDS.north);
  });
});

describe('OUTER_DISC', () => {
  it('is centred on the inner map and stays inside the opaque part of the 68.7 km disc', () => {
    expect(OUTER_DISC.lat).toBeCloseTo((MAP_BOUNDS.south + MAP_BOUNDS.north) / 2, 3);
    expect(OUTER_DISC.lon).toBeCloseTo((MAP_BOUNDS.west + MAP_BOUNDS.east) / 2, 3);
    expect(OUTER_DISC.radiusKm).toBeLessThanOrEqual(0.9 * 68.7);
  });

  it('keeps a station by its distance from the centre and the outer box', () => {
    expect(inOuterDisc(47.2, -92.6)).toBe(true); // about 58 km north-west
    expect(inOuterDisc(47.39, -93.05)).toBe(false); // the box corner, about 96 km away
  });
});

describe('outer model grid request', () => {
  it('asks for about 300 points with edges on the outer box', () => {
    const g = outerGrid();
    expect(OUTER_GRID_POINTS).toBe(OUTER_GRID_COLS * OUTER_GRID_ROWS);
    expect(OUTER_GRID_POINTS).toBeGreaterThanOrEqual(250);
    expect(OUTER_GRID_POINTS).toBeLessThanOrEqual(320);
    expect(g.requestLats).toHaveLength(OUTER_GRID_POINTS);
    expect(g.lons[0]).toBe(OUTER_BOUNDS.west);
    expect(g.lons[OUTER_GRID_COLS - 1]).toBe(OUTER_BOUNDS.east);
    expect(g.lats[0]).toBe(OUTER_BOUNDS.south);
    expect(g.lats[OUTER_GRID_ROWS - 1]).toBe(OUTER_BOUNDS.north);
  });

  it('sends every coordinate with at most 2 decimals', () => {
    const url = new URL(outerFieldUrl());
    const coords = [...(url.searchParams.get('latitude') ?? '').split(','), ...(url.searchParams.get('longitude') ?? '').split(',')];
    expect(coords).toHaveLength(2 * OUTER_GRID_POINTS);
    const bad = coords.filter((c) => !/^-?\d+(\.\d{1,2})?$/.test(c)).length;
    expect(bad).toBe(0);
  });

  it('stays under the URL length limit', () => {
    expect(OUTER_URL_LIMIT).toBeLessThanOrEqual(7500);
    expect(outerFieldUrl().length).toBeLessThan(OUTER_URL_LIMIT);
  });

  it('asks only for the temperature', () => {
    expect(new URL(outerFieldUrl()).searchParams.get('current')).toBe('temperature_2m');
  });
});

describe('parseOuterField', () => {
  const g = outerGrid();
  const response = g.requestLats.map((lat, i) => ({
    latitude: lat,
    longitude: g.requestLons[i],
    elevation: 300 + i,
    current: { time: '2026-11-29T21:15', temperature_2m: i / 100 },
  }));

  it('reads temperatures and model heights in grid order', () => {
    const f = parseOuterField(response, new Date('2026-11-29T21:20:00Z'));
    expect(f.cols).toBe(OUTER_GRID_COLS);
    expect(f.rows).toBe(OUTER_GRID_ROWS);
    expect(f.tempC[5]).toBeCloseTo(0.05);
    expect(f.elevM[5]).toBe(305);
    expect(f.validAt).toBe('2026-11-29T21:15:00.000Z');
  });

  it('refuses a response with the wrong number of points', () => {
    expect(() => parseOuterField(response.slice(1), new Date())).toThrow();
  });
});
