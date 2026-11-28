import { describe, expect, it } from 'vitest';
import { mapPool } from '../../src/data/http';
import { cleanElevation, distanceKm, fToC, inBounds, round2, toIsoUtc } from '../../src/data/util';

describe('fToC', () => {
  it('converts and rounds to hundredths', () => {
    expect(fToC(32)).toBe(0);
    expect(fToC(212)).toBe(100);
    expect(fToC(38)).toBe(3.33);
    expect(fToC(-40)).toBe(-40);
    expect(fToC(35.96001)).toBe(2.2);
  });
});

describe('round2', () => {
  it('rounds to two places', () => {
    expect(round2(2.6000000000000014)).toBe(2.6);
    expect(round2(-0.004)).toBe(0); // never negative zero
  });
});

describe('cleanElevation', () => {
  it('keeps real elevations', () => {
    expect(cleanElevation(435)).toBe(435);
    expect(cleanElevation(-10)).toBe(-10);
  });
  it('turns nonsense into null', () => {
    expect(cleanElevation(1.037e38)).toBeNull();
    expect(cleanElevation(-500)).toBeNull();
    expect(cleanElevation(9001)).toBeNull();
    expect(cleanElevation('')).toBeNull();
    expect(cleanElevation('300')).toBeNull();
    expect(cleanElevation(null)).toBeNull();
    expect(cleanElevation(undefined)).toBeNull();
    expect(cleanElevation(Number.NaN)).toBeNull();
  });
});

describe('toIsoUtc', () => {
  it('writes an offset time as UTC', () => {
    expect(toIsoUtc('2026-11-28T09:00:00.000-06:00')).toBe('2026-11-28T15:00:00.000Z');
    expect(toIsoUtc('2026-11-28T15:45:00+00:00')).toBe('2026-11-28T15:45:00.000Z');
  });
  it('writes epoch milliseconds as UTC', () => {
    expect(toIsoUtc(1795882620000)).toBe('2026-11-28T16:17:00.000Z');
  });
});

describe('inBounds', () => {
  it('includes the edges and excludes outside points', () => {
    expect(inBounds(46.6, -92.45)).toBe(true);
    expect(inBounds(46.95, -91.85)).toBe(true);
    expect(inBounds(46.5, -92.1)).toBe(false);
    expect(inBounds(46.8, -91.7)).toBe(false);
  });
});

describe('distanceKm', () => {
  it('is zero for the same point', () => {
    expect(distanceKm({ lat: 46.8, lon: -92.1 }, { lat: 46.8, lon: -92.1 })).toBe(0);
  });
  it('is about 111 km per degree of latitude', () => {
    expect(distanceKm({ lat: 46, lon: -92 }, { lat: 47, lon: -92 })).toBeCloseTo(111.19, 1);
  });
  it('shrinks east-west with latitude', () => {
    const d = distanceKm({ lat: 46.8, lon: -92.2 }, { lat: 46.8, lon: -92.1 });
    expect(d).toBeGreaterThan(7.5);
    expect(d).toBeLessThan(7.7);
  });
});

describe('mapPool', () => {
  it('keeps result order and never exceeds the limit', async () => {
    let running = 0;
    let peak = 0;
    const out = await mapPool([5, 1, 4, 2, 3, 9, 8, 7, 6, 0], 3, async (n) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, n));
      running -= 1;
      return n * 2;
    });
    expect(out).toEqual([10, 2, 8, 4, 6, 18, 16, 14, 12, 0]);
    expect(peak).toBe(3);
  });

  it('handles an empty list', async () => {
    expect(await mapPool([], 6, async (x: number) => x)).toEqual([]);
  });
});
