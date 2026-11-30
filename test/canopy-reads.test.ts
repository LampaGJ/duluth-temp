import { describe, expect, it } from 'vitest';
import { parseFootprintIndex, parsePointCount } from '../scripts/lib/canopy-reads.mjs';

// The two reads of scripts/build-canopy.mjs that had no schema (the seams manifest listed them as open): the lidar footprint index, read with a bare
// JSON.parse, and the point-cloud tool's statistics, read with `?? 0`. Each is now parsed at the boundary with a strict Zod schema and fails with a plain
// message naming what is wrong. No PDAL, no network.

const square = (x: number) => [
  [
    [x, 46],
    [x + 1, 46],
    [x + 1, 47],
    [x, 47],
    [x, 46],
  ],
];
const feature = (name: string, geometry: unknown, extra: Record<string, unknown> = {}) => ({
  type: 'Feature',
  properties: { name, url: `https://example.test/${name}`, count: 12, ...extra },
  geometry,
});
const index = (features: unknown[]) => JSON.stringify({ type: 'FeatureCollection', features });

describe('the lidar footprint index', () => {
  const good = index([
    feature('MN_FullState', { type: 'Polygon', coordinates: square(-93) }),
    feature('WI_Two', { type: 'MultiPolygon', coordinates: [square(-91), square(-90)] }),
    feature('Not_Wanted', { type: 'Point', coordinates: [0, 0] }),
  ]);

  it('returns, for each wanted resource in the order asked, its name and the outer ring of every polygon', () => {
    const out = parseFootprintIndex(good, ['WI_Two', 'MN_FullState']);
    expect(out.map((r) => r.name)).toEqual(['WI_Two', 'MN_FullState']);
    expect(out[0]?.rings).toEqual([square(-91)[0], square(-90)[0]]);
    expect(out[1]?.rings).toEqual([square(-93)[0]]);
  });

  it('reads no feature it was not asked for: an odd shape elsewhere in the index does not stop it', () => {
    expect(() => parseFootprintIndex(good, ['MN_FullState'])).not.toThrow();
  });

  it('names a resource the index does not hold', () => {
    expect(() => parseFootprintIndex(good, ['MN_FullState', 'Gone'])).toThrow(/the footprint index has no resource named Gone/);
  });

  it('refuses text that is not JSON, naming what it is', () => {
    expect(() => parseFootprintIndex('<html>rate limited</html>', ['MN_FullState'])).toThrow(/footprint index is not JSON.*<html>rate limited/);
  });

  it('refuses an index without a features list instead of reading it as an index with no resources', () => {
    expect(() => parseFootprintIndex(JSON.stringify({ type: 'FeatureCollection' }), ['MN_FullState'])).toThrow(/footprint index does not fit.*features/s);
    expect(() => parseFootprintIndex(JSON.stringify([]), ['MN_FullState'])).toThrow(/footprint index does not fit/);
  });

  it('refuses a wanted resource whose footprint is not a polygon, a ring that is too short and an attribute nobody asked for', () => {
    expect(() => parseFootprintIndex(index([feature('A', { type: 'Point', coordinates: [0, 0] })]), ['A'])).toThrow(/footprint of A does not fit/);
    expect(() =>
      parseFootprintIndex(
        index([
          feature('A', {
            type: 'Polygon',
            coordinates: [
              [
                [0, 0],
                [1, 1],
              ],
            ],
          }),
        ]),
        ['A'],
      ),
    ).toThrow(/footprint of A does not fit/);
    expect(() => parseFootprintIndex(index([feature('A', { type: 'Polygon', coordinates: square(0), crs: 'x' })]), ['A'])).toThrow(/footprint of A does not fit.*crs/s);
    expect(() => parseFootprintIndex(index([feature('A', null)]), ['A'])).toThrow(/footprint of A does not fit/);
  });
});

describe('the point count in the point-cloud tool statistics', () => {
  const metadata = (statistic: unknown) => ({ stages: { 'filters.stats': { statistic } }, other: 1 });

  it('reads the count of the first statistic', () => {
    expect(parsePointCount(metadata([{ name: 'Z', count: 1234, average: 3, minimum: 1 }]))).toBe(1234);
    expect(parsePointCount(metadata([{ name: 'Z', count: 0 }]))).toBe(0);
  });

  it('refuses an answer without the statistic, so a broken answer never reads as zero points', () => {
    expect(() => parsePointCount({ stages: {} })).toThrow(/statistics.*filters\.stats/s);
    expect(() => parsePointCount(metadata([]))).toThrow(/statistics/);
    expect(() => parsePointCount(metadata(undefined))).toThrow(/statistics/);
    expect(() => parsePointCount(null)).toThrow(/statistics/);
  });

  it('refuses a count that is not a whole number of zero or more, naming the field', () => {
    expect(() => parsePointCount(metadata([{ name: 'Z', count: '12' }]))).toThrow(/count/);
    expect(() => parsePointCount(metadata([{ name: 'Z', count: -1 }]))).toThrow(/count/);
    expect(() => parsePointCount(metadata([{ name: 'Z' }]))).toThrow(/count/);
  });
});
