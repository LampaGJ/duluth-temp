import { afterEach, describe, expect, it, vi } from 'vitest';
import { LinesJsonSchema, loadLines, waterRanges } from '../src/scene/lineData';

// The page-side reader of public/terrain/duluth-lines.json: the schema, the loader and the span helper.

const GRID = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 };
const HEX = 'b'.repeat(64);

const road = (over: Record<string, unknown> = {}) => ({ ref: 'I-35', class: 'interstate', points: [0, 0, 80, 0, 160, 0, 240, 0], water: [1, 2], ...over });
const rail = (over: Record<string, unknown> = {}) => ({ operator: 'BNSF', points: [0, 0, 80, 80], water: [], ...over });
const bridge = (over: Record<string, unknown> = {}) => ({
  kind: 'road',
  name: 'Aerial Lift Bridge',
  movable: true,
  lengthKm: 0.151,
  overWater: true,
  landmark: 'aerial-lift',
  ways: [39240757],
  points: [0, 0, 8, 8],
  ...over,
});

function file(over: Record<string, unknown> = {}) {
  const roads = [road()];
  const rails = [rail()];
  const bridges = [bridge()];
  return {
    format: 'duluth-lines',
    version: 1,
    grid: GRID,
    quantum: 8,
    terrain: { file: 'public/terrain/duluth.png', sha256: HEX, waterLevelM: 183.5, waterMarginM: 1 },
    tolerancesM: { road: 10, rail: 10, bridge: 10 },
    sources: [
      { id: 'tiger-roads-primary', url: 'https://example.invalid/a', capturedOn: '2026-11-28', rawSha256: HEX, credit: 'US Census Bureau TIGER/Line, public domain', licence: 'public domain' },
      { id: 'osm-bridges', query: 'way[bridge];out geom;', capturedOn: '2026-11-28', rawSha256: HEX, credit: 'OpenStreetMap contributors, ODbL', licence: 'ODbL' },
    ],
    code: { 'scripts/build-lines.mjs': HEX },
    counts: { roads: 1, rails: 1, bridges: 1, bridgesOverWater: 1, points: 4 + 2 + 2 },
    roads,
    rails,
    bridges,
    ...over,
  };
}

describe('schema', () => {
  it('accepts a well-formed file', () => {
    expect(LinesJsonSchema.safeParse(file()).success).toBe(true);
  });
  it('refuses a wrong format, version or quantum', () => {
    expect(LinesJsonSchema.safeParse(file({ format: 'x' })).success).toBe(false);
    expect(LinesJsonSchema.safeParse(file({ version: 2 })).success).toBe(false);
    expect(LinesJsonSchema.safeParse(file({ quantum: 16 })).success).toBe(false);
  });
  it('accepts a local street (Lake Ave to the lift bridge) as class street', () => {
    expect(LinesJsonSchema.safeParse(file({ roads: [road({ ref: 'Lake Ave', class: 'street' })] })).success).toBe(true);
  });
  it('refuses a road class or a rail operator it does not know', () => {
    expect(LinesJsonSchema.safeParse(file({ roads: [road({ class: 'county' })] })).success).toBe(false);
    expect(LinesJsonSchema.safeParse(file({ rails: [rail({ operator: 'Amtrak' })] })).success).toBe(false);
  });
  it('refuses points that are not integer pairs, or fewer than two points', () => {
    expect(LinesJsonSchema.safeParse(file({ roads: [road({ points: [0, 0, 1.5, 2] })] })).success).toBe(false);
    expect(LinesJsonSchema.safeParse(file({ roads: [road({ points: [0, 0, 1, 2, 3] })] })).success).toBe(false);
    expect(LinesJsonSchema.safeParse(file({ roads: [road({ points: [0, 0], water: [] })] })).success).toBe(false);
  });
  it('refuses a water span that runs backwards, past the last vertex or out of order', () => {
    expect(LinesJsonSchema.safeParse(file({ roads: [road({ water: [2, 1] })] })).success).toBe(false);
    expect(LinesJsonSchema.safeParse(file({ roads: [road({ water: [1, 4] })] })).success).toBe(false);
    expect(LinesJsonSchema.safeParse(file({ roads: [road({ water: [2, 3, 0, 1] })] })).success).toBe(false);
    expect(LinesJsonSchema.safeParse(file({ roads: [road({ water: [0, 1, 1] })] })).success).toBe(false);
    expect(LinesJsonSchema.safeParse(file({ roads: [road({ water: [0, 1, 2, 3] })] })).success).toBe(true);
  });
  it('refuses an unknown landmark and a bridge without a way id', () => {
    expect(LinesJsonSchema.safeParse(file({ bridges: [bridge({ landmark: 'eiffel' })] })).success).toBe(false);
    expect(LinesJsonSchema.safeParse(file({ bridges: [bridge({ ways: [] })] })).success).toBe(false);
    expect(LinesJsonSchema.safeParse(file({ bridges: [bridge({ landmark: undefined, name: null })] })).success).toBe(true);
  });
  it('refuses counts that do not match the lists', () => {
    expect(LinesJsonSchema.safeParse(file({ counts: { roads: 2, rails: 1, bridges: 1, bridgesOverWater: 1, points: 8 } })).success).toBe(false);
    expect(LinesJsonSchema.safeParse(file({ counts: { roads: 1, rails: 1, bridges: 1, bridgesOverWater: 0, points: 8 } })).success).toBe(false);
    expect(LinesJsonSchema.safeParse(file({ counts: { roads: 1, rails: 1, bridges: 1, bridgesOverWater: 1, points: 9 } })).success).toBe(false);
  });
  it('wants a url or a query on every source', () => {
    const noWhere = { id: 'x', capturedOn: '2026-11-28', rawSha256: HEX, credit: 'c', licence: 'l' };
    expect(LinesJsonSchema.safeParse(file({ sources: [noWhere] })).success).toBe(false);
  });
});

describe('waterRanges', () => {
  it('turns the flat span list into index pairs', () => {
    expect(waterRanges([1, 2, 5, 9])).toEqual([
      [1, 2],
      [5, 9],
    ]);
    expect(waterRanges([])).toEqual([]);
  });
});

describe('loadLines', () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

  it('fetches with cache: no-cache and returns the parsed file', async () => {
    const fetchMock = vi.fn(async () => reply(file()));
    vi.stubGlobal('fetch', fetchMock);
    const data = await loadLines(GRID);
    expect(data.roads).toHaveLength(1);
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]?.[0]).toMatch(/terrain\/duluth-lines\.json$/);
    expect(calls[0]?.[1]).toMatchObject({ cache: 'no-cache' });
  });
  it('throws a plain reason on an HTTP error, an invalid file or another grid', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply({}, 500)),
    );
    await expect(loadLines(GRID)).rejects.toThrow(/HTTP 500/);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply({ format: 'nope' })),
    );
    await expect(loadLines(GRID)).rejects.toThrow(/not valid/);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply(file())),
    );
    await expect(loadLines({ ...GRID, width: 100 })).rejects.toThrow(/does not fit the terrain/);
  });
});
