import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { byChunk, chunkKey, compareCodeUnits } from '../scripts/lib/order.mjs';

// scripts/build-canopy.mjs writes two sorted lists and the resource names into data/raw/canopy-inputs.json. Their order must be the same on
// every machine, so it is by code units (never `localeCompare`, which depends on the locale).

const manifest = JSON.parse(readFileSync(join(__dirname, '..', 'data', 'raw', 'canopy-inputs.json'), 'utf8')) as {
  noGroundChunks: { grid: string; chunk: { x0: number; y0: number; w: number; h: number }; resource: string }[];
  failedChunks: { grid: string; chunk: { x0: number; y0: number; w: number; h: number }; resource: string }[];
  eptResources: { name: string }[];
};

describe('compareCodeUnits', () => {
  it('orders by UTF-16 code units: upper case before lower case, digits before letters', () => {
    expect(compareCodeUnits('B', 'a')).toBe(-1);
    expect(compareCodeUnits('a', 'B')).toBe(1);
    expect(compareCodeUnits('10', '9')).toBe(-1);
    expect(compareCodeUnits('abc', 'abc')).toBe(0);
    expect(compareCodeUnits('ab', 'abc')).toBe(-1);
  });
  it('gives an order localeCompare does not, which is the point: the answer no longer depends on a locale', () => {
    expect(['b', 'A', 'a', 'B'].sort(compareCodeUnits)).toEqual(['A', 'B', 'a', 'b']);
    expect('a'.localeCompare('B', 'en')).toBe(-1);
    expect(compareCodeUnits('a', 'B')).toBe(1);
  });
  it('breaks no tie by chance: sorting any permutation of distinct strings gives one result', () => {
    const items = ['inner', 'outer', 'MN_FullState', 'WI_12County_10_B22', 'USGS_LPC_WI_Bayfield_2016', 'wi'];
    const reversed = [...items].reverse();
    expect(items.sort(compareCodeUnits)).toEqual(reversed.sort(compareCodeUnits));
  });
});

describe('byChunk', () => {
  it('sorts lidar chunk records by grid, then y0, then x0, then resource, as text', () => {
    const a = { grid: 'outer', chunk: { x0: 448, y0: 256 }, resource: 'MN_FullState' };
    const b = { grid: 'inner', chunk: { x0: 0, y0: 0 }, resource: 'WI_12County_10_B22' };
    const c = { grid: 'inner', chunk: { x0: 0, y0: 0 }, resource: 'MN_FullState' };
    expect([a, b, c].sort(byChunk)).toEqual([c, b, a]);
    expect(chunkKey(a)).toBe('outer256448MN_FullState');
  });
  it('leaves the committed lists of data/raw/canopy-inputs.json in the order they are in', () => {
    const resorted = (list: typeof manifest.noGroundChunks) => [...list].sort(byChunk);
    expect(resorted(manifest.noGroundChunks)).toEqual(manifest.noGroundChunks);
    expect(resorted(manifest.failedChunks)).toEqual(manifest.failedChunks);
    const names = manifest.eptResources.map((r) => r.name);
    expect([...names].sort(compareCodeUnits)).toEqual(names);
  });
});
