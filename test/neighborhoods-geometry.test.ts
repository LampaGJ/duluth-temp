import { describe, expect, it } from 'vitest';
import {
  QUANTUM,
  clipPolyline,
  dequantise,
  distanceToSegment,
  extentThrough,
  gridProjector,
  mergeTouching,
  metresPerPixel,
  normaliseAxisDeg,
  pointInRings,
  polylabel,
  principalAxisDeg,
  quantise,
  simplifyPolyline,
  simplifyRing,
  sphericalRingAreaKm2,
  type Pt,
} from '../scripts/lib/vector.mjs';

// The pure geometry shared by scripts/build-neighborhoods.mjs and scripts/build-lines.mjs.

const GRID = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 };

/** Rectangle of width w and height h centred on (cx, cy), turned `deg` degrees clockwise on the map (y points south). */
function rect(w: number, h: number, cx = 0, cy = 0, deg = 0): Pt[] {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return (
    [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ] as Pt[]
  ).map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
}

describe('quantisation', () => {
  it('uses eighths of a pixel', () => {
    expect(QUANTUM).toBe(8);
  });
  it('round-trips integers exactly and floats to within half a quantum', () => {
    let badInt = 0;
    for (let q = -50; q <= 7200; q++) if (quantise(dequantise(q)) !== q) badInt++;
    expect(badInt).toBe(0);
    let badFloat = 0;
    for (let i = 0; i < 2000; i++) {
      const v = i * 0.0937 - 40;
      if (!(Math.abs(dequantise(quantise(v)) - v) <= 1 / 16 + 1e-12)) badFloat++;
    }
    expect(badFloat).toBe(0);
  });
});

describe('projection into the grid', () => {
  it('puts the north-west corner of the crop at pixel 0,0 and the south-east at width,height', () => {
    // The crop's own corners, from public/terrain/duluth.json bounds.
    const project = gridProjector(GRID);
    const nw = project(-92.45063781738281, 46.950262242185616);
    const se = project(-91.84982299804688, 46.59992125316104);
    expect(nw[0]).toBeCloseTo(0, 3);
    expect(nw[1]).toBeCloseTo(0, 3);
    expect(se[0]).toBeCloseTo(875, 2);
    expect(se[1]).toBeCloseTo(745, 2);
  });
  it('is about 52 m per pixel at Duluth', () => {
    expect(metresPerPixel(GRID)).toBeGreaterThan(52);
    expect(metresPerPixel(GRID)).toBeLessThan(53);
  });
});

describe('Douglas-Peucker', () => {
  const zig: Pt[] = [
    [0, 0],
    [1, 0.05],
    [2, -0.04],
    [3, 0.03],
    [4, 0],
    [5, 3],
    [6, 6],
    [7, 3],
    [8, 0],
  ];

  it('keeps both endpoints', () => {
    const out = simplifyPolyline(zig, 0.2);
    expect(out[0]).toEqual([0, 0]);
    expect(out[out.length - 1]).toEqual([8, 0]);
  });
  it('drops collinear points', () => {
    const line: Pt[] = Array.from({ length: 50 }, (_, i) => [i, 2 * i + 1] as Pt);
    expect(simplifyPolyline(line, 0.001)).toEqual([
      [0, 1],
      [49, 99],
    ]);
  });
  it('never leaves a dropped point farther than the tolerance from the result', () => {
    const tol = 0.5;
    const pts: Pt[] = Array.from({ length: 400 }, (_, i) => [i * 0.37, 6 * Math.sin(i * 0.13) + 2 * Math.sin(i * 0.9)] as Pt);
    const out = simplifyPolyline(pts, tol);
    expect(out.length).toBeLessThan(pts.length);
    let offenders = 0;
    for (const p of pts) {
      let best = Infinity;
      for (let i = 0; i + 1 < out.length; i++) best = Math.min(best, distanceToSegment(p, out[i] as Pt, out[i + 1] as Pt));
      if (!(best <= tol + 1e-9)) offenders++;
    }
    expect(offenders).toBe(0);
  });
  it('is deterministic', () => {
    expect(simplifyPolyline(zig, 0.2)).toEqual(simplifyPolyline(zig, 0.2));
  });
  it('simplifies a ring without losing its corners, and keeps at least a triangle for a triangle', () => {
    const square = rect(10, 10);
    // A square with extra points along every side.
    const dense: Pt[] = [];
    for (let i = 0; i < square.length; i++) {
      const a = square[i] as Pt;
      const b = square[(i + 1) % square.length] as Pt;
      for (let k = 0; k < 10; k++) dense.push([a[0] + ((b[0] - a[0]) * k) / 10, a[1] + ((b[1] - a[1]) * k) / 10]);
    }
    const out = simplifyRing(dense, 0.01);
    expect(out).toHaveLength(4);
    const tri: Pt[] = [
      [0, 0],
      [5, 0],
      [0, 5],
    ];
    expect(simplifyRing(tri, 1)).toHaveLength(3);
  });
});

describe('point in rings', () => {
  const outer = rect(10, 10);
  const hole = rect(4, 4);
  it('is even-odd and respects holes', () => {
    expect(pointInRings(0, 0, [outer])).toBe(true);
    expect(pointInRings(0, 0, [outer, hole])).toBe(false);
    expect(pointInRings(3, 0, [outer, hole])).toBe(true);
    expect(pointInRings(6, 0, [outer, hole])).toBe(false);
  });
});

describe('polylabel (pole of inaccessibility)', () => {
  it('finds the centre of a rectangle at half its width', () => {
    const r = polylabel([rect(10, 4)], 0.01);
    expect(r.distance).toBeCloseTo(2, 1);
    expect(Math.abs(r.y)).toBeLessThan(0.05);
  });
  it('sits in the fat part of an L shape, not on the bounding-box centre', () => {
    const ell: Pt[] = [
      [0, 0],
      [10, 0],
      [10, 2],
      [2, 2],
      [2, 10],
      [0, 10],
    ];
    const r = polylabel([ell], 0.01);
    expect(pointInRings(r.x, r.y, [ell])).toBe(true);
    expect(r.distance).toBeGreaterThan(0.9);
  });
  it('stays out of holes', () => {
    const r = polylabel([rect(20, 20), rect(8, 8, -3, 0)], 0.01);
    expect(pointInRings(r.x, r.y, [rect(20, 20), rect(8, 8, -3, 0)])).toBe(true);
    expect(r.x).toBeGreaterThan(1);
  });
  it('is deterministic', () => {
    const shape: Pt[] = [
      [0, 0],
      [10, 1],
      [12, 8],
      [7, 5],
      [3, 11],
      [-2, 6],
    ];
    expect(polylabel([shape], 0.01)).toEqual(polylabel([shape], 0.01));
  });
});

describe('long axis', () => {
  it('reads 0 for a wide rectangle and 90 for a tall one', () => {
    expect(principalAxisDeg(rect(10, 2))).toBeCloseTo(0, 3);
    expect(principalAxisDeg(rect(2, 10))).toBeCloseTo(90, 3);
  });
  it('measures clockwise from east on a map with y pointing south', () => {
    expect(principalAxisDeg(rect(12, 2, 5, 5, 30))).toBeCloseTo(30, 1);
    expect(principalAxisDeg(rect(12, 2, 5, 5, -40))).toBeCloseTo(-40, 1);
  });
  it('normalises into the half-open range (-90, 90]', () => {
    expect(normaliseAxisDeg(-90)).toBe(90);
    expect(normaliseAxisDeg(90)).toBe(90);
    expect(normaliseAxisDeg(100)).toBeCloseTo(-80, 9);
    expect(normaliseAxisDeg(-170)).toBeCloseTo(10, 9);
    expect(normaliseAxisDeg(180)).toBe(0);
  });
  it('gives the room along and across the axis through an anchor', () => {
    const box = rect(10, 4);
    const e = extentThrough([box], [0, 0], 0);
    expect(e.along).toBeCloseTo(10, 6);
    expect(e.across).toBeCloseTo(4, 6);
    const off = extentThrough([box], [3, 0], 0);
    expect(off.along).toBeCloseTo(10, 6);
  });
  it('stops at a hole', () => {
    const e = extentThrough([rect(20, 6), rect(4, 2, 6, 0)], [0, 0], 0);
    // 10 to the west edge, 4 to the hole's near side (x = 4).
    expect(e.along).toBeCloseTo(14, 6);
  });
});

describe('area on the sphere', () => {
  it('measures a 0.01 by 0.01 degree box at Duluth to within 0.5% of the flat answer', () => {
    const ring: Pt[] = [
      [-92.1, 46.78],
      [-92.09, 46.78],
      [-92.09, 46.79],
      [-92.1, 46.79],
    ];
    const flatKm2 = 0.01 * 111.195 * 0.01 * 111.195 * Math.cos((46.785 * Math.PI) / 180);
    expect(Math.abs(sphericalRingAreaKm2(ring) / flatKm2 - 1)).toBeLessThan(0.005);
  });
  it('does not depend on the direction the ring runs', () => {
    const ring: Pt[] = [
      [-92.1, 46.78],
      [-92.09, 46.78],
      [-92.09, 46.79],
      [-92.1, 46.79],
    ];
    expect(sphericalRingAreaKm2([...ring].reverse())).toBeCloseTo(sphericalRingAreaKm2(ring), 12);
  });
});

describe('clipping a polyline to the grid', () => {
  it('keeps a line that is inside', () => {
    expect(
      clipPolyline(
        [
          [1, 1],
          [5, 5],
        ],
        10,
        10,
      ),
    ).toEqual([
      [
        [1, 1],
        [5, 5],
      ],
    ]);
  });
  it('cuts a line at the edge', () => {
    expect(
      clipPolyline(
        [
          [-5, 5],
          [5, 5],
        ],
        10,
        10,
      ),
    ).toEqual([
      [
        [0, 5],
        [5, 5],
      ],
    ]);
  });
  it('returns two pieces for a line that leaves and comes back', () => {
    const out = clipPolyline(
      [
        [2, 5],
        [12, 5],
        [12, 8],
        [3, 8],
      ],
      10,
      10,
    );
    expect(out).toEqual([
      [
        [2, 5],
        [10, 5],
      ],
      [
        [10, 8],
        [3, 8],
      ],
    ]);
  });
  it('returns nothing for a line that is outside', () => {
    expect(
      clipPolyline(
        [
          [-5, -5],
          [-1, -9],
        ],
        10,
        10,
      ),
    ).toEqual([]);
  });
});

describe('merging touching lines', () => {
  it('joins two lines that meet end to end, in either direction', () => {
    const out = mergeTouching(
      [
        [
          [0, 0],
          [1, 0],
        ],
        [
          [3, 0],
          [2, 0],
          [1, 0],
        ],
      ],
      0.01,
    );
    expect(out).toHaveLength(1);
    const line = out[0] as Pt[];
    expect(line.length).toBe(4);
    const xs = line.map((p) => p[0]);
    expect(xs).toEqual(xs[0] === 0 ? [0, 1, 2, 3] : [3, 2, 1, 0]);
  });
  it('does not join where three lines meet', () => {
    const out = mergeTouching(
      [
        [
          [0, 0],
          [1, 0],
        ],
        [
          [1, 0],
          [2, 0],
        ],
        [
          [1, 0],
          [1, 1],
        ],
      ],
      0.01,
    );
    expect(out).toHaveLength(3);
  });
  it('joins a chain of many pieces and never loops forever on a closed ring', () => {
    const pieces: Pt[][] = Array.from(
      { length: 20 },
      (_, i) =>
        [
          [i, 0],
          [i + 1, 0],
        ] as Pt[],
    );
    expect(mergeTouching(pieces, 0.01)).toHaveLength(1);
    const ring: Pt[][] = [
      [
        [0, 0],
        [1, 0],
      ],
      [
        [1, 0],
        [1, 1],
      ],
      [
        [1, 1],
        [0, 0],
      ],
    ];
    expect(mergeTouching(ring, 0.01).length).toBeGreaterThanOrEqual(1);
  });
  it('gives the same answer whatever order the pieces arrive in', () => {
    const pieces: Pt[][] = Array.from(
      { length: 12 },
      (_, i) =>
        [
          [i, i % 3],
          [i + 1, (i + 1) % 3],
        ] as Pt[],
    );
    const a = mergeTouching(pieces, 0.01);
    const b = mergeTouching([...pieces].reverse(), 0.01);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
  it('snaps ends that are a hair apart', () => {
    expect(
      mergeTouching(
        [
          [
            [0, 0],
            [1, 0],
          ],
          [
            [1.004, 0],
            [2, 0],
          ],
        ],
        0.02,
      ),
    ).toHaveLength(1);
    expect(
      mergeTouching(
        [
          [
            [0, 0],
            [1, 0],
          ],
          [
            [1.5, 0],
            [2, 0],
          ],
        ],
        0.02,
      ),
    ).toHaveLength(2);
  });
});
