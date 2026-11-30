import { afterEach, describe, expect, it, vi } from 'vitest';
import { NeighborhoodsJsonSchema, gridMismatch, loadNeighborhoods, meanByNeighborhood, neighborhoodAt, pointInPolygons, toQuantisedPx, type Neighborhood } from '../src/scene/neighborhoodData';

// The page-side reader of public/terrain/duluth-neighborhoods.json: the schema, the loader, and the two pure helpers.

const GRID = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 };
const HEX = 'a'.repeat(64);

/** A square ring from (x0, y0) to (x1, y1) as a flat int array. */
const sq = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];

function hood(id: number, polygons: number[][][], over: Partial<Neighborhood> = {}): Neighborhood {
  return { id, name: `N${id}`, label: `Label ${id}`, kind: 'official', rank: 1, prep: 'in', polygons, areaKm2: 1, anchor: { x: 50, y: 50 }, angleDeg: 0, lengthKm: 1, widthKm: 1, ...over };
}

function file(neighborhoods: Neighborhood[]) {
  return {
    format: 'duluth-neighborhoods',
    version: 2,
    grid: GRID,
    quantum: 8,
    precedence: ['unofficial', 'official', 'town'],
    sources: [
      {
        name: 'official',
        kind: 'official',
        inputs: [{ file: 'data/raw/neighborhoods.geojson', sha256: HEX }],
        capturedOn: '2026-11-28',
        credit: 'City of Duluth Planning Division',
        licence: 'CC BY-NC-ND',
      },
    ],
    code: { 'scripts/build-neighborhoods.mjs': HEX },
    counts: { neighborhoods: neighborhoods.length, polygons: neighborhoods.length, rings: neighborhoods.length, points: neighborhoods.length * 4, byKind: { official: neighborhoods.length } },
    neighborhoods,
  };
}

describe('pointInPolygons', () => {
  const holed = [[sq(0, 0, 100, 100), sq(40, 40, 60, 60)]];
  it('is true inside a polygon and false outside', () => {
    expect(pointInPolygons(10, 10, holed)).toBe(true);
    expect(pointInPolygons(150, 10, holed)).toBe(false);
  });
  it('treats a hole as outside', () => {
    expect(pointInPolygons(50, 50, holed)).toBe(false);
    expect(pointInPolygons(45, 70, holed)).toBe(true);
  });
  it('is true when any one of several polygons holds the point', () => {
    const two = [[sq(0, 0, 10, 10)], [sq(100, 100, 120, 120)]];
    expect(pointInPolygons(110, 110, two)).toBe(true);
    expect(pointInPolygons(50, 50, two)).toBe(false);
  });
  it('is false for no polygons', () => {
    expect(pointInPolygons(1, 1, [])).toBe(false);
  });
});

describe('neighborhoodAt and meanByNeighborhood', () => {
  const a = hood(1, [[sq(0, 0, 100, 100)]]);
  const b = hood(2, [[sq(200, 0, 300, 100)]]);
  const empty = hood(3, [[sq(500, 500, 600, 600)]]);

  it('finds the neighborhood that holds a point, or null', () => {
    expect(neighborhoodAt([a, b], 250, 50)?.id).toBe(2);
    expect(neighborhoodAt([a, b], 150, 50)).toBeNull();
  });
  it('averages the readings inside each neighborhood', () => {
    const out = meanByNeighborhood(
      [a, b],
      [
        { xQ: 10, yQ: 10, tempC: 10 },
        { xQ: 20, yQ: 20, tempC: 14 },
        { xQ: 250, yQ: 50, tempC: -3 },
        { xQ: 900, yQ: 900, tempC: 99 },
      ],
    );
    expect(out).toEqual([
      { id: 1, count: 2, meanC: 12 },
      { id: 2, count: 1, meanC: -3 },
    ]);
  });
  it('gives count 0 and a null mean to a neighborhood with no reading, never 0 or NaN', () => {
    const out = meanByNeighborhood([a, empty], [{ xQ: 10, yQ: 10, tempC: 5 }]);
    expect(out[1]).toEqual({ id: 3, count: 0, meanC: null });
    expect(meanByNeighborhood([a], [])).toEqual([{ id: 1, count: 0, meanC: null }]);
  });
  it('leaves out a reading whose temperature is not a number', () => {
    const out = meanByNeighborhood(
      [a],
      [
        { xQ: 10, yQ: 10, tempC: Number.NaN },
        { xQ: 20, yQ: 20, tempC: 8 },
      ],
    );
    expect(out).toEqual([{ id: 1, count: 1, meanC: 8 }]);
  });
  it('keeps the neighborhoods in the order given', () => {
    expect(meanByNeighborhood([b, a], []).map((r) => r.id)).toEqual([2, 1]);
  });
});

describe('toQuantisedPx', () => {
  it('maps the crop corners to 0,0 and width,height in eighths of a pixel', () => {
    const nw = toQuantisedPx(GRID, -92.45063781738281, 46.950262242185616);
    expect(Math.abs(nw.xQ)).toBeLessThanOrEqual(1);
    expect(Math.abs(nw.yQ)).toBeLessThanOrEqual(1);
    const se = toQuantisedPx(GRID, -91.84982299804688, 46.59992125316104);
    expect(Math.abs(se.xQ - 875 * 8)).toBeLessThanOrEqual(2);
    expect(Math.abs(se.yQ - 745 * 8)).toBeLessThanOrEqual(2);
  });
});

describe('schema', () => {
  const good = file([hood(1, [[sq(0, 0, 100, 100)]])]);
  it('accepts a well-formed file', () => {
    expect(NeighborhoodsJsonSchema.safeParse(good).success).toBe(true);
  });
  it('refuses a wrong format name, version or quantum', () => {
    expect(NeighborhoodsJsonSchema.safeParse({ ...good, format: 'other' }).success).toBe(false);
    expect(NeighborhoodsJsonSchema.safeParse({ ...good, version: 1 }).success).toBe(false);
    expect(NeighborhoodsJsonSchema.safeParse({ ...good, version: 3 }).success).toBe(false);
    expect(NeighborhoodsJsonSchema.safeParse({ ...good, quantum: 4 }).success).toBe(false);
  });
  it('refuses a ring with an odd number of numbers, fewer than three points, or a fraction', () => {
    expect(NeighborhoodsJsonSchema.safeParse(file([hood(1, [[[0, 0, 1, 1, 2]]])])).success).toBe(false);
    expect(NeighborhoodsJsonSchema.safeParse(file([hood(1, [[[0, 0, 1, 1]]])])).success).toBe(false);
    expect(NeighborhoodsJsonSchema.safeParse(file([hood(1, [[[0, 0, 1.5, 1, 2, 2]]])])).success).toBe(false);
  });
  it('refuses an angle outside (-90, 90], an empty list and a missing label', () => {
    expect(NeighborhoodsJsonSchema.safeParse(file([hood(1, [[sq(0, 0, 9, 9)]], { angleDeg: -90 })])).success).toBe(false);
    expect(NeighborhoodsJsonSchema.safeParse(file([hood(1, [[sq(0, 0, 9, 9)]], { angleDeg: 90 })])).success).toBe(true);
    expect(NeighborhoodsJsonSchema.safeParse(file([])).success).toBe(false);
    expect(NeighborhoodsJsonSchema.safeParse(file([hood(1, [[sq(0, 0, 9, 9)]], { label: '' })])).success).toBe(false);
  });
  it('refuses a kind that is not known, a rank that does not match its kind, and a file without its precedence list', () => {
    expect(NeighborhoodsJsonSchema.safeParse(file([hood(1, [[sq(0, 0, 9, 9)]], { kind: 'district' as never })])).success).toBe(false);
    expect(NeighborhoodsJsonSchema.safeParse(file([hood(1, [[sq(0, 0, 9, 9)]], { kind: 'unofficial', rank: 1 })])).success).toBe(false);
    expect(NeighborhoodsJsonSchema.safeParse(file([hood(1, [[sq(0, 0, 9, 9)]], { kind: 'unofficial', rank: 0, prep: 'at the' })])).success).toBe(true);
    const { precedence: _p, ...without } = good;
    expect(NeighborhoodsJsonSchema.safeParse(without).success).toBe(false);
  });
  it('refuses two neighborhoods with one id', () => {
    expect(NeighborhoodsJsonSchema.safeParse(file([hood(1, [[sq(0, 0, 9, 9)]]), hood(1, [[sq(20, 20, 29, 29)]])])).success).toBe(false);
  });
});

describe('gridMismatch', () => {
  it('is null for the same grid and names the first difference otherwise', () => {
    expect(gridMismatch(GRID, { ...GRID })).toBeNull();
    expect(gridMismatch(GRID, { ...GRID, zoom: 12 })).toMatch(/zoom/);
    expect(gridMismatch(GRID, { ...GRID, originPx: { x: 1, y: 184512 } })).toMatch(/originPx/);
    expect(gridMismatch(GRID, { ...GRID, width: 874 })).toMatch(/874/);
  });
});

describe('loadNeighborhoods', () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

  it('fetches with cache: no-cache and returns the parsed file', async () => {
    const fetchMock = vi.fn(async () => reply(file([hood(1, [[sq(0, 0, 100, 100)]])])));
    vi.stubGlobal('fetch', fetchMock);
    const data = await loadNeighborhoods(GRID);
    expect(data.neighborhoods).toHaveLength(1);
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]?.[0]).toMatch(/terrain\/duluth-neighborhoods\.json$/);
    expect(calls[0]?.[1]).toMatchObject({ cache: 'no-cache' });
  });
  it('throws a plain reason on an HTTP error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply({}, 404)),
    );
    await expect(loadNeighborhoods(GRID)).rejects.toThrow(/HTTP 404/);
  });
  it('throws on a file that is not valid', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply({ format: 'nope' })),
    );
    await expect(loadNeighborhoods(GRID)).rejects.toThrow(/not valid/);
  });
  it('throws when the file was cut for another grid', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(file([hood(1, [[sq(0, 0, 100, 100)]])]))),
    );
    await expect(loadNeighborhoods({ ...GRID, originPx: { x: 5, y: 5 } })).rejects.toThrow(/does not fit the terrain/);
  });
});
