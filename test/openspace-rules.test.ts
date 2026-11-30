import { describe, expect, it } from 'vitest';
import { distanceToRings, pointInRings } from '../scripts/lib/vector.mjs';
import { PAPER_LANE_DEFAULTS, builtLengthWithin, classifyRowType, findPaperLanes, makeSegmentIndex, polygonMetrics, roadAlongShare, type RowPart } from '../scripts/lib/openspace.mjs';

// The paper-lane rule on small made-up polygons and lines. Units are metres on a flat plane (x east, y south); the bake converts the
// inner-grid pixels to metres before it calls the rule. A "lane" below is 6 m wide and 100 m long unless said otherwise.

const rect = (x0: number, y0: number, w: number, h: number): [number, number][] => [
  [x0, y0],
  [x0 + w, y0],
  [x0 + w, y0 + h],
  [x0, y0 + h],
  [x0, y0],
];
const part = (id: number, rings: [number, number][][], cls: RowPart['class'] = 'alley', fileNum: string | null = null): RowPart => ({ id, class: cls, fileNum, rings });
const lane = (id = 1, cls: RowPart['class'] = 'alley') => part(id, [rect(0, 0, 100, 6)], cls);
const line = (...pts: [number, number][]) => pts;
const verdictOf = (rows: RowPart[], centrelines: [number, number][][], vacated: [number, number][][][] = []) => {
  const r = findPaperLanes(rows, centrelines, vacated);
  return { verdict: r.verdicts.get(rows[0]!.id), result: r };
};

describe('the paper-lane rule', () => {
  it('a platted alley with no centreline near it is a paper lane, in whole', () => {
    const { verdict, result } = verdictOf([lane()], []);
    expect(verdict).toBe('paper');
    expect(result.lanes).toHaveLength(1);
    expect(result.lanes[0]?.class).toBe('alley');
    expect(Math.round(result.lanes[0]?.lengthM ?? 0)).toBe(100);
    expect(Math.round(result.lanes[0]?.widthM ?? 0)).toBe(6);
  });

  it('a centreline running along it makes it built, and no lane', () => {
    const { verdict, result } = verdictOf([lane()], [line([-10, 3], [110, 3])]);
    expect(verdict).toBe('built');
    expect(result.lanes).toHaveLength(0);
  });

  it('forgives misregistration: a centreline 5 m outside the polygon counts as in it, one 7 m outside does not', () => {
    expect(verdictOf([lane()], [line([-10, 11], [110, 11])]).verdict).toBe('built'); // 5 m below the lane (its edge is at y = 6)
    // 7 m below: not built (a road beside the lane, so it is left out as a strip, which the test below covers)
    expect(verdictOf([lane()], [line([-10, 13], [110, 13])]).verdict).not.toBe('built');
    // the tolerance itself, without the strip rule: 5 m of reach finds the road, 7 m does not
    const along = (y: number) => builtLengthWithin([rect(0, 0, 100, 6)], makeSegmentIndex([line([-10, y], [110, y])], PAPER_LANE_DEFAULTS.cellM), PAPER_LANE_DEFAULTS.tolM, PAPER_LANE_DEFAULTS.stepM);
    expect(along(11)).toBeGreaterThan(90);
    expect(along(13)).toBe(0);
  });

  it('a polygon mostly covered by a vacated polygon is vacated, not a lane; a corner covered is still a lane', () => {
    expect(verdictOf([lane()], [], [[rect(-5, -5, 120, 20)]]).verdict).toBe('vacated');
    expect(verdictOf([lane()], [], [[rect(0, 0, 30, 6)]]).verdict).toBe('paper'); // 30 percent covered
  });

  it('drops slivers: under 150 square metres, or narrower than 3 m by area over perimeter', () => {
    expect(verdictOf([part(1, [rect(0, 0, 100, 1)])], []).verdict).toBe('sliver'); // 100 m2
    expect(verdictOf([part(1, [rect(0, 0, 12, 12)])], []).verdict).toBe('sliver'); // 144 m2, though it is a fat square
    expect(verdictOf([part(1, [rect(0, 0, 100, 2.9)])], []).verdict).toBe('sliver'); // 290 m2, but 2 A / P is 2.8 m
  });

  it('keeps a 3.2 m strip that is long enough', () => {
    expect(verdictOf([part(1, [rect(0, 0, 100, 3.2)])], []).verdict).toBe('paper');
  });

  it('a long polygon with a road for part of its length is partly built, and left out', () => {
    const long = part(1, [rect(0, 0, 400, 12)], 'street');
    const { verdict, result } = verdictOf([long], [line([-20, 6], [100, 6])]);
    expect(verdict).toBe('partly-built');
    expect(result.lanes).toHaveLength(0);
    expect(result.counts.partlyBuilt).toBe(1);
  });

  it('a road only crossing its end is not a road along it: still a paper lane (counted as touching)', () => {
    const { verdict, result } = verdictOf([lane()], [line([100, -60], [100, 60])]);
    expect(verdict).toBe('paper');
    expect(result.counts.touching).toBe(1);
  });

  it('leaves out a strip that lies beside a road along most of its length (the other half of a street), but keeps a lane with a road only near its end', () => {
    const strip = part(1, [rect(0, 0, 100, 5)], 'street');
    // a road 8 m off the strip's edge, running the whole length: 10.5 m from the strip's centre line
    const beside = verdictOf([strip], [line([-20, -8], [120, -8])]);
    expect(beside.verdict).toBe('strip');
    expect(beside.result.lanes).toHaveLength(0);
    expect(beside.result.counts.strip).toBe(1);
    // a road 40 m away is not beside it
    expect(verdictOf([strip], [line([-20, -40], [120, -40])]).verdict).toBe('paper');
    // a road across its end, within reach for about a quarter of its length, is not beside it
    expect(verdictOf([strip], [line([112, -60], [112, 60])]).verdict).toBe('paper');
  });

  it('reaches further for a street than for an alley: a street strip 20 m off a road is a strip, an alley 20 m off a road is a lane', () => {
    const road = [line([-20, -17.5], [120, -17.5])]; // 20 m from the centre line (y = 2.5) of a 5 m polygon
    expect(verdictOf([part(1, [rect(0, 0, 100, 5)], 'street')], road).verdict).toBe('strip');
    expect(verdictOf([part(1, [rect(0, 0, 100, 5)], 'alley')], road).verdict).toBe('paper');
  });

  it('measures the share of a centre line that lies within reach of a road', () => {
    const index = makeSegmentIndex([line([0, -10], [50, -10])], PAPER_LANE_DEFAULTS.cellM);
    // a 100 m axis along y = 0: the road, 10 m beside it, runs along its first half, and 16 m of reach carries on to x = 62.5
    expect(
      roadAlongShare(
        [
          [0, 0],
          [100, 0],
        ],
        index,
        16,
        2,
      ),
    ).toBeCloseTo(0.62, 1);
    expect(
      roadAlongShare(
        [
          [0, 40],
          [100, 40],
        ],
        index,
        16,
        2,
      ),
    ).toBe(0);
  });

  it('leaves out a class that is not a street right-of-way', () => {
    const { verdict, result } = verdictOf([lane(1, 'easement')], []);
    expect(verdict).toBe('excluded');
    expect(result.lanes).toHaveLength(0);
    expect(verdictOf([lane(1, 'other')], []).verdict).toBe('excluded');
  });

  it('leaves out a state or federal highway right-of-way and a private road, whose remnants are not lanes a person can use', () => {
    for (const juris of ['State', 'Federal', 'Private']) {
      const r = findPaperLanes([{ ...lane(1, 'street'), juris }], [], []);
      expect(r.verdicts.get(1)).toBe('excluded');
      expect(r.counts.excludedByClass).toEqual({ [juris === 'Private' ? 'private' : 'highway']: 1 });
    }
    // a city, county or township right-of-way is a candidate, and so is one with no jurisdiction recorded
    for (const juris of ['City', 'County', 'Township', null]) expect(findPaperLanes([{ ...lane(1, 'street'), juris }], [], []).verdicts.get(1)).toBe('paper');
  });

  it('leaves out an unspecified right-of-way unless asked to include it', () => {
    expect(verdictOf([lane(1, 'unspecified')], []).verdict).toBe('excluded');
    const r = findPaperLanes([lane(1, 'unspecified')], [], [], { includeUnspecified: true });
    expect(r.verdicts.get(1)).toBe('paper');
    expect(r.lanes[0]?.class).toBe('street');
  });

  it('a hole is not ground: a centreline inside a hole far from the ring does not make the polygon built', () => {
    const donut = [rect(0, 0, 100, 60), rect(20, 20, 60, 20)];
    // the hole spans y 20..40; a road through its middle (y = 30) is 10 m from either ring edge
    const index = makeSegmentIndex([line([30, 30], [70, 30])], PAPER_LANE_DEFAULTS.cellM);
    expect(builtLengthWithin(donut, index, PAPER_LANE_DEFAULTS.tolM, PAPER_LANE_DEFAULTS.stepM)).toBe(0);
    // the same road through the same polygon without the hole is inside it
    expect(builtLengthWithin([rect(0, 0, 100, 60)], index, PAPER_LANE_DEFAULTS.tolM, PAPER_LANE_DEFAULTS.stepM)).toBeGreaterThan(35);
  });

  it('counts every row once, and the counts add up', () => {
    const rows = [lane(1), part(2, [rect(0, 200, 100, 6)]), part(3, [rect(0, 400, 100, 1)]), part(4, [rect(0, 600, 100, 6)], 'easement'), part(5, [rect(0, 800, 100, 6)], 'street')];
    const r = findPaperLanes(rows, [line([-10, 203], [110, 203])], [[rect(-5, 795, 120, 20)]]);
    expect(r.counts.rows).toBe(5);
    expect(r.counts.paper + r.counts.built + r.counts.partlyBuilt + r.counts.strip + r.counts.vacated + r.counts.sliver + r.counts.excluded).toBe(5);
    expect(r.counts).toMatchObject({ paper: 1, built: 1, sliver: 1, excluded: 1, vacated: 1 });
    expect(r.counts.paperByClass).toEqual({ alley: 1 });
  });

  it('gives the same answer when the input order changes', () => {
    const rows = [lane(1), part(2, [rect(0, 200, 100, 6)]), part(3, [rect(0, 400, 100, 6)], 'street')];
    const roads = [line([-10, 203], [110, 203])];
    const a = findPaperLanes(rows, roads, []);
    const b = findPaperLanes([...rows].reverse(), [...roads].reverse(), []);
    expect(JSON.stringify(a.lanes.map((l) => l.id).sort())).toBe(JSON.stringify(b.lanes.map((l) => l.id).sort()));
    expect(a.counts).toEqual(b.counts);
  });
});

describe('polygon metrics', () => {
  it('measures a rectangle: area, mean width, length along the long side and the centre axis', () => {
    const m = polygonMetrics([rect(0, 0, 100, 6)]);
    expect(Math.round(m.areaM2)).toBe(600);
    expect(Math.round(m.lengthM)).toBe(100);
    expect(Math.round(m.widthM * 10) / 10).toBe(6);
    const [a, b] = m.axis;
    expect(Math.abs(a[1] - 3) < 0.5 && Math.abs(b[1] - 3) < 0.5).toBe(true);
    expect(Math.round(Math.abs(b[0] - a[0]))).toBe(100);
  });

  it('keeps the centre line inside a sheared polygon, where the middle of an end would lie outside it', () => {
    const parallelogram: [number, number][] = [
      [0, 0],
      [100, 0],
      [130, 12],
      [30, 12],
      [0, 0],
    ];
    const m = polygonMetrics([parallelogram]);
    // the ends lie on the outline (the line along the axis meets it there), so inside or on it within a hair
    const open = [parallelogram.slice(0, -1)];
    const inside = (p: [number, number]) => pointInRings(p[0], p[1], open) || distanceToRings(p[0], p[1], open) < 1e-6;
    expect(m.axis.every(inside)).toBe(true);
    expect(m.lengthM).toBeGreaterThan(100);
  });

  it('subtracts a hole from the area', () => {
    expect(Math.round(polygonMetrics([rect(0, 0, 100, 60), rect(20, 20, 60, 20)]).areaM2)).toBe(6000 - 1200);
  });
});

describe('the segment index', () => {
  it('finds the segments near a box and none far from it', () => {
    const index = makeSegmentIndex([line([0, 0], [100, 0]), line([1000, 1000], [1100, 1000])], PAPER_LANE_DEFAULTS.cellM);
    expect(index.near(-5, -5, 105, 5).sort()).toEqual([0]);
    expect(index.near(900, 900, 1200, 1100)).toEqual([1]);
    expect(index.near(400, 400, 500, 500)).toEqual([]);
  });
});

// The real ROW_TYPE spellings of the county's right-of-way layer (the 40 most frequent of the 134 in the box, 2026-11-30) and how they are classed.
describe('the ROW_TYPE normaliser', () => {
  const table: [string | null, string][] = [
    [null, 'unspecified'],
    ['platted alley', 'alley'],
    ['platted road', 'street'],
    ['row', 'unspecified'],
    ['Forest Road', 'street'],
    ['condemnation', 'street'],
    ['Road', 'street'],
    ['Alley', 'alley'],
    ['road easement', 'street'],
    ['dedicated', 'street'],
    ['condemned', 'street'],
    ['State Hwy', 'street'],
    ['alley easement', 'alley'],
    ['federal interstate i-35', 'street'],
    ['CSAH', 'street'],
    ['assumed road', 'street'],
    ['Hwy', 'street'],
    ['condemnation - central entrance corridor', 'street'],
    ['easement', 'easement'],
    ['csah 9', 'street'],
    ['platted boulevard', 'street'],
    ['opened', 'street'],
    ['Street and Utility', 'street'],
    ['deeded', 'street'],
    ['mndot road plat 69-91', 'street'],
    ['u.s. highway 61', 'street'],
    ['county hwy plat 5', 'street'],
    ['mndot road', 'street'],
    ['Municipal Road', 'street'],
    ['platted road easement', 'street'],
    ['condemnation - skyline blvd', 'street'],
    ['deeded to city', 'street'],
    ['Road and Utility', 'street'],
    ['s.a.p.118-190-01', 'street'],
    ['glenwood st', 'street'],
    ['public highway easement', 'street'],
    ['Road & Utility', 'street'],
    ['utility', 'easement'],
    ['highway purposes', 'street'],
    ['platted alley easement', 'alley'],
    ['row\r\nROW', 'unspecified'],
    ['ROW', 'unspecified'],
    ['row for airport loop rd', 'street'],
    ['15th st alley, found on tracing 31', 'alley'],
    ['airport tarmac and taxi-ways', 'other'],
    ['becks rd easement', 'street'],
    ['Bridge Easement', 'other'],
    ['Utility Easement', 'easement'],
    ['  Platted   Alley ', 'alley'],
  ];

  it('classes every one of the real spellings', () => {
    const wrong = table.filter(([text, want]) => classifyRowType(text) !== want).map(([text, want]) => `${JSON.stringify(text)} -> ${classifyRowType(text)}, wanted ${want}`);
    expect(wrong).toEqual([]);
  });

  it('classes a walkway or a path as pedestrian, before the street words', () => {
    expect(classifyRowType('pedestrian walkway')).toBe('pedestrian');
    expect(classifyRowType('platted footpath')).toBe('pedestrian');
    expect(classifyRowType('stairway')).toBe('pedestrian');
  });
});
