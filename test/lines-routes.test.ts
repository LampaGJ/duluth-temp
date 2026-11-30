import { describe, expect, it } from 'vitest';
import { chainBridges, finishLine, makeIsWater, parseRoute, OLIVER_RAIL_WAY, STREET_NAMES, parseTigerStreets, pickLandmarks, railOperator, simplifyPinned, waterSpans } from '../scripts/lib/lines.mjs';
import type { Pt } from '../scripts/lib/vector.mjs';

// The pure steps of scripts/build-lines.mjs.

describe('route labels', () => {
  it('writes interstates as I-n', () => {
    expect(parseRoute('I- 35', 'I')).toEqual({ ref: 'I-35', cls: 'interstate' });
    expect(parseRoute('I- 535', 'I')).toEqual({ ref: 'I-535', cls: 'interstate' });
    expect(parseRoute('I-35', 'I')).toEqual({ ref: 'I-35', cls: 'interstate' });
  });
  it('writes US highways as US n', () => {
    expect(parseRoute('US Hwy 53', 'U')).toEqual({ ref: 'US 53', cls: 'us' });
    expect(parseRoute('US Hwy 2', 'U')).toEqual({ ref: 'US 2', cls: 'us' });
  });
  it('tells Minnesota state routes from Wisconsin ones by route number (a committed table, checked against the segment positions)', () => {
    expect(parseRoute('State Hwy 61', 'S')).toEqual({ ref: 'MN 61', cls: 'state' });
    expect(parseRoute('State Hwy 23', 'S')).toEqual({ ref: 'MN 23', cls: 'state' });
    expect(parseRoute('State Hwy 194', 'S')).toEqual({ ref: 'MN 194', cls: 'state' });
    expect(parseRoute('State Hwy 35', 'S')).toEqual({ ref: 'WI 35', cls: 'state' });
    expect(parseRoute('E State Rd 13', 'S')).toEqual({ ref: 'WI 13', cls: 'state' });
  });
  it('stops on a state route number it has no state for, rather than guessing', () => {
    expect(() => parseRoute('State Hwy 999', 'S')).toThrow(/999/);
  });
  it('drops county and municipal roads and anything without a route type', () => {
    expect(parseRoute('Co Hwy 48', 'C')).toBeNull();
    expect(parseRoute('Grand Ave', 'M')).toBeNull();
    expect(parseRoute(null, null)).toBeNull();
    expect(parseRoute('Grand Ave', null)).toBeNull();
  });
  it('stops when a route type says interstate but the name has no number', () => {
    expect(() => parseRoute('Mystery Brg', 'I')).toThrow();
  });
});

describe('rail operators', () => {
  it('maps the names TIGER uses to clean operator names', () => {
    expect(railOperator('Bnsf')).toBe('BNSF');
    expect(railOperator('Canadian National Rlwy')).toBe('CN');
    expect(railOperator('Duluth Winnipeg and Pacific Rlwy')).toBe('CN');
    expect(railOperator('Cpkc')).toBe('CPKC');
    expect(railOperator('Chicago Northwestern')).toBe('UP');
    expect(railOperator('North Shore Scenic RR')).toBe('North Shore Scenic');
  });
  it('calls an empty or unknown name "other"', () => {
    expect(railOperator(null)).toBe('other');
    expect(railOperator('')).toBe('other');
    expect(railOperator('Some Shortline')).toBe('other');
  });
});

describe('water test', () => {
  it('is true at or below the water level plus one metre, in the cell that holds the point', () => {
    const heights = new Float32Array([183.5, 184.5, 184.6, 200]);
    const isWater = makeIsWater(heights, 2, 2, 183.5, 1);
    expect(isWater(0.5, 0.5)).toBe(true);
    expect(isWater(1.5, 0.5)).toBe(true);
    expect(isWater(0.5, 1.5)).toBe(false);
    expect(isWater(1.5, 1.5)).toBe(false);
  });
  it('is false outside the grid', () => {
    const isWater = makeIsWater(new Float32Array([0, 0, 0, 0]), 2, 2, 183.5, 1);
    expect(isWater(-1, 0.5)).toBe(false);
    expect(isWater(0.5, 2.5)).toBe(false);
  });
});

describe('water spans', () => {
  const wetBetween = (x0: number, x1: number) => (x: number, y: number) => y === 5 && x >= x0 && x <= x1;
  const line: Pt[] = [
    [0, 5],
    [4, 5],
    [8, 5],
    [12, 5],
  ];

  it('finds the run of segments that lie over water, as vertex index ranges', () => {
    expect(waterSpans(line, wetBetween(3.5, 8.5))).toEqual([[1, 2]]);
  });
  it('gives the whole line when all of it is wet, and nothing when it is dry', () => {
    expect(waterSpans(line, () => true)).toEqual([[0, 3]]);
    expect(waterSpans(line, () => false)).toEqual([]);
  });
  it('joins neighbouring wet segments into one span and keeps separate runs apart', () => {
    const l: Pt[] = [
      [0, 5],
      [4, 5],
      [8, 5],
      [12, 5],
      [16, 5],
      [20, 5],
    ];
    expect(waterSpans(l, (x) => (x >= 3.9 && x <= 12.1) || x >= 16)).toEqual([
      [1, 3],
      [4, 5],
    ]);
  });
  it('counts a segment as wet when most of it is, and dry when most of it is not', () => {
    expect(
      waterSpans(
        [
          [0, 5],
          [10, 5],
        ],
        (x) => x >= 4,
      ),
    ).toEqual([[0, 1]]);
    expect(
      waterSpans(
        [
          [0, 5],
          [10, 5],
        ],
        (x) => x >= 6,
      ),
    ).toEqual([]);
  });
  it('returns nothing for a line of one point', () => {
    expect(waterSpans([[1, 1]], () => true)).toEqual([]);
  });
});

describe('simplifying with pins', () => {
  it('keeps pinned vertices and reports which input vertices survived', () => {
    const pts: Pt[] = Array.from({ length: 11 }, (_, i) => [i, 0] as Pt);
    const { points, index } = simplifyPinned(pts, 0.01, new Set([4, 7]));
    expect(index).toEqual([0, 4, 7, 10]);
    expect(points).toEqual([
      [0, 0],
      [4, 0],
      [7, 0],
      [10, 0],
    ]);
  });
  it('is plain Douglas-Peucker without pins', () => {
    const pts: Pt[] = [
      [0, 0],
      [1, 0.01],
      [2, 0],
      [3, 5],
      [4, 0],
    ];
    expect(simplifyPinned(pts, 2, new Set()).index).toEqual([0, 3, 4]);
  });
});

describe('finishing a polyline', () => {
  it('simplifies, rounds to eighths and puts the water spans on the stored vertices', () => {
    // A straight road of 100 px with water between x = 40 and x = 60.
    const dense: Pt[] = Array.from({ length: 101 }, (_, i) => [i, 10] as Pt);
    const out = finishLine(dense, 0.25, (x) => x >= 40 && x < 60);
    expect(out.points).toEqual([0, 80, 40 * 8, 80, 60 * 8, 80, 100 * 8, 80]);
    expect(out.water).toEqual([1, 2]);
  });
  it("drops a wet stretch shorter than one cell, which is noise at the height grid's resolution", () => {
    const dense: Pt[] = Array.from({ length: 41 }, (_, i) => [i / 2, 10] as Pt); // 20 px in half-pixel steps
    expect(finishLine(dense, 0.25, (x) => x >= 5 && x < 5.75).water).toEqual([]);
    expect(finishLine(dense, 0.25, (x) => x >= 5 && x < 7).water).toEqual([1, 2]);
  });
  it('gives no spans for a dry line', () => {
    const dense: Pt[] = [
      [0, 0],
      [0.01, 0],
      [5, 0],
    ];
    const out = finishLine(dense, 0.05, () => false);
    expect(out.water).toEqual([]);
    expect(out.points).toEqual([0, 0, 40, 0]);
  });
  it('drops a stored point that rounds onto the one before it, and keeps the span indices right', () => {
    // Vertices 1 and 2 are 0.02 px apart (under one eighth), so they store as one point; the span runs from vertex 2 on.
    const dense: Pt[] = [
      [0, 0],
      [10, 0],
      [10.02, 0.02],
      [10.02, 8],
      [20, 8],
    ];
    const out = finishLine(dense, 0.001, (x, y) => y >= 7 || x >= 19);
    expect(out.points).toEqual([0, 0, 80, 0, 80, 64, 160, 64]);
    expect(out.water.length % 2).toBe(0);
    for (let i = 0; i < out.water.length; i++) expect(out.water[i]).toBeLessThan(out.points.length / 2);
  });
});

describe('bridge chains', () => {
  const way = (id: number, a: Pt, b: Pt, tags: Record<string, string>) => ({
    type: 'way' as const,
    id,
    geometry: [
      { lon: a[0], lat: a[1] },
      { lon: b[0], lat: b[1] },
    ],
    tags,
  });
  const project = (lon: number, lat: number): Pt => [lon, lat];

  it('joins touching ways with the same name and kind, and keeps the way ids', () => {
    const out = chainBridges(
      [
        way(1, [0, 0], [1, 0], { bridge: 'yes', highway: 'primary', name: 'Long Bridge' }),
        way(2, [1, 0], [2, 0], { bridge: 'yes', highway: 'primary', name: 'Long Bridge' }),
        way(3, [2, 0], [3, 0], { bridge: 'yes', highway: 'primary', name: 'Other Bridge' }),
      ],
      project,
    );
    expect(out).toHaveLength(2);
    const long = out.find((b) => b.name === 'Long Bridge');
    expect(long?.wayIds).toEqual([1, 2]);
    expect(long?.points).toHaveLength(3);
    expect(long?.kind).toBe('road');
  });
  it('keeps a road bridge and a rail bridge of one name apart', () => {
    const out = chainBridges([way(1, [0, 0], [1, 0], { bridge: 'yes', highway: 'primary', name: 'Twin' }), way(2, [1, 0], [2, 0], { bridge: 'yes', railway: 'rail', name: 'Twin' })], project);
    expect(out.map((b) => b.kind).sort()).toEqual(['rail', 'road']);
  });
  it('never merges unnamed bridges, and gives them a null name', () => {
    const out = chainBridges([way(1, [0, 0], [1, 0], { bridge: 'yes', highway: 'primary' }), way(2, [1, 0], [2, 0], { bridge: 'yes', highway: 'primary' })], project);
    expect(out).toHaveLength(2);
    expect(out.every((b) => b.name === null)).toBe(true);
  });
  it('marks a chain movable when any of its ways is bridge=movable', () => {
    const out = chainBridges([way(1, [0, 0], [1, 0], { bridge: 'movable', highway: 'tertiary', name: 'Lift' })], project);
    expect(out[0]?.movable).toBe(true);
    expect(chainBridges([way(2, [0, 0], [1, 0], { bridge: 'yes', highway: 'tertiary', name: 'Fixed' })], project)[0]?.movable).toBe(false);
  });
  it('is the same whatever order the ways arrive in', () => {
    const ws = [1, 2, 3, 4].map((i) => way(i, [i, 0], [i + 1, 0], { bridge: 'yes', highway: 'primary', name: 'Chain' }));
    expect(JSON.stringify(chainBridges(ws, project))).toBe(JSON.stringify(chainBridges([...ws].reverse(), project)));
  });
});

describe('bridge names', () => {
  it('prefers bridge:name over the street name the deck carries', () => {
    const out = chainBridges(
      [
        {
          type: 'way',
          id: 7,
          geometry: [
            { lon: 0, lat: 0 },
            { lon: 1, lat: 0 },
          ],
          tags: { bridge: 'movable', highway: 'tertiary', name: 'South Lake Avenue', 'bridge:name': 'Aerial Lift Bridge' },
        },
      ],
      (lon, lat) => [lon, lat],
    );
    expect(out[0]?.name).toBe('Aerial Lift Bridge');
  });
});

describe('landmarks', () => {
  const b = (over: Partial<Record<string, unknown>>) => ({
    kind: 'road',
    name: null as string | null,
    movable: false,
    overWater: true,
    lengthKm: 1,
    wayIds: [999],
    ...over,
  });

  it('names the Aerial Lift Bridge by its OSM way, whatever its name', () => {
    const out = pickLandmarks([b({ wayIds: [1] }), b({ wayIds: [39240757], name: 'Aerial Lift Bridge', movable: true })] as never);
    expect(out.get('aerial-lift')).toEqual([1]);
  });
  it('picks Blatnik, Bong and Oliver by name: every road bridge of that name that is over water (a bridge has one deck per direction)', () => {
    const bridges = [
      b({ name: 'John A. Blatnik Bridge', lengthKm: 2.1 }),
      b({ name: 'Blatnik Bridge', lengthKm: 0.4 }),
      b({ name: 'Richard I. Bong Memorial Bridge', lengthKm: 1.6 }),
      b({ name: 'Oliver Bridge', lengthKm: 0.5 }),
      b({ name: 'Blatnik Overpass', overWater: false, lengthKm: 5 }),
    ];
    const out = pickLandmarks(bridges as never);
    expect(out.get('blatnik')).toEqual([0, 1]);
    expect(out.get('bong')).toEqual([2]);
    expect(out.get('oliver')).toEqual([3]);
  });
  it('marks grassy-point only for a movable rail bridge over water, preferring the researched ways', () => {
    const guess = b({ kind: 'rail', movable: true, wayIds: [144602122, 144602127] });
    const other = b({ kind: 'rail', movable: true, wayIds: [5], lengthKm: 3 });
    expect(pickLandmarks([other, guess] as never).get('grassy-point')).toEqual([1]);
    expect(pickLandmarks([other] as never).get('grassy-point')).toEqual([0]);
    expect(pickLandmarks([other, b({ kind: 'rail', movable: true, wayIds: [6] })] as never).has('grassy-point')).toBe(false);
    expect(pickLandmarks([b({ kind: 'rail', movable: false, wayIds: [144602122] })] as never).has('grassy-point')).toBe(false);
  });
  it('leaves a landmark out when nothing matches', () => {
    expect(pickLandmarks([b({ name: 'Some Creek Bridge' })] as never).size).toBe(0);
  });
});

describe('the Oliver Bridge keys both of its decks', () => {
  it('marks the CN rail bridge (its OSM way) with the oliver key beside the road deck', () => {
    const b = (over: Record<string, unknown>) => ({ kind: 'road', name: null, movable: false, overWater: true, lengthKm: 1, wayIds: [999], ...over });
    const out = pickLandmarks([
      b({ name: 'Oliver Bridge' }),
      b({ kind: 'rail', name: 'CN Superior Subdivision', wayIds: [OLIVER_RAIL_WAY] }),
      b({ kind: 'rail', name: 'CN Superior Subdivision', wayIds: [5] }),
    ] as never);
    expect(out.get('oliver')).toEqual([0, 1]);
  });
});

describe('local streets (Lake Avenue to the Aerial Lift Bridge)', () => {
  const feature = (props: Record<string, unknown>) => ({
    type: 'Feature',
    properties: props,
    geometry: {
      type: 'LineString',
      coordinates: [
        [-92.09, 46.78],
        [-92.091, 46.779],
      ],
    },
  });
  const body = (features: unknown[]) => JSON.stringify({ type: 'FeatureCollection', features });
  it('accepts only the requested fields and the Lake Avenue names', () => {
    expect(STREET_NAMES).toContain('S Lake Ave');
    const ok = parseTigerStreets(body([feature({ NAME: 'S Lake Ave', MTFCC: 'S1400' }), feature({ NAME: 'Lake Ave S', MTFCC: 'S1400' })]));
    expect(ok.features.length).toBe(2);
  });
  it('refuses an extra field (an outFields=* answer), another street name, or an empty answer', () => {
    expect(() => parseTigerStreets(body([feature({ NAME: 'S Lake Ave', MTFCC: 'S1400', EDITOR: 'x' })]))).toThrow();
    expect(() => parseTigerStreets(body([feature({ NAME: 'Canal Park Dr', MTFCC: 'S1400' })]))).toThrow();
    expect(() => parseTigerStreets(body([]))).toThrow();
  });
});
