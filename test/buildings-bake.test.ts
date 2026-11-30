import { describe, expect, it } from 'vitest';
import {
  BUILDING_RECORD_BYTES,
  BuildingRowSchema,
  clampMetres,
  convexHull,
  decodeRecord,
  decodeSideQ,
  dropReason,
  encodeRecord,
  encodeSideQ,
  footprintOf,
  heightFor,
  importanceOf,
  largestPartRings,
  minAreaRect,
  orderByImportance,
  percentile,
  polygonAreaM2,
  prefixTable,
  scaleToArea,
  unpackBuildings,
  packBuildings,
} from '../scripts/lib/buildings.mjs';

const rotate = (pts: [number, number][], deg: number, cx = 0, cy = 0): [number, number][] => {
  const a = (deg * Math.PI) / 180;
  return pts.map(([x, y]) => [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]);
};

/** Independent check: the smallest bounding-box area over a fine scan of angles. */
function scanMinArea(pts: [number, number][]): number {
  let best = Infinity;
  for (let d = 0; d < 180; d += 0.05) {
    const r = rotate(pts, -d);
    const xs = r.map((p) => p[0]);
    const ys = r.map((p) => p[1]);
    best = Math.min(best, (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)));
  }
  return best;
}

describe('convexHull', () => {
  it('drops interior and collinear points and is the same for any input order', () => {
    const pts: [number, number][] = [
      [0, 0],
      [2, 0],
      [4, 0],
      [4, 4],
      [2, 2],
      [0, 4],
      [1, 1],
    ];
    const a = convexHull(pts);
    const b = convexHull([...pts].reverse());
    expect(a).toEqual(b);
    expect(a).toHaveLength(4);
  });
});

describe('minAreaRect', () => {
  it('finds an axis-aligned rectangle, the long side first, angle 0', () => {
    const r = minAreaRect([
      [2, 1],
      [12, 1],
      [12, 5],
      [2, 5],
    ]);
    expect(r.long).toBeCloseTo(10, 9);
    expect(r.short).toBeCloseTo(4, 9);
    expect(r.cx).toBeCloseTo(7, 9);
    expect(r.cy).toBeCloseTo(3, 9);
    expect(r.angleDeg).toBeCloseTo(0, 6);
  });

  it('puts a tall rectangle on the 90 degree axis', () => {
    const r = minAreaRect([
      [0, 0],
      [4, 0],
      [4, 10],
      [0, 10],
    ]);
    expect(r.long).toBeCloseTo(10, 9);
    expect(r.short).toBeCloseTo(4, 9);
    expect(r.angleDeg).toBeCloseTo(90, 6);
  });

  it('recovers a rotated rectangle: sides, centre and direction (clockwise from east on a y-south plane)', () => {
    const r = minAreaRect(
      rotate(
        [
          [-5, -2],
          [5, -2],
          [5, 2],
          [-5, 2],
        ],
        30,
        100,
        50,
      ),
    );
    expect(r.long).toBeCloseTo(10, 6);
    expect(r.short).toBeCloseTo(4, 6);
    expect(r.cx).toBeCloseTo(100, 6);
    expect(r.cy).toBeCloseTo(50, 6);
    expect(r.angleDeg).toBeCloseTo(30, 5);
  });

  it('keeps the angle in [0, 180) for a rectangle turned past a half turn', () => {
    const r = minAreaRect(
      rotate(
        [
          [-5, -2],
          [5, -2],
          [5, 2],
          [-5, 2],
        ],
        150,
      ),
    );
    expect(r.angleDeg).toBeGreaterThanOrEqual(0);
    expect(r.angleDeg).toBeLessThan(180);
    expect(r.angleDeg).toBeCloseTo(150, 5);
  });

  it('matches a brute-force angle scan on an L-shape and covers the outline', () => {
    const L: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 4],
      [4, 4],
      [4, 10],
      [0, 10],
    ];
    const r = minAreaRect(L);
    expect(r.long * r.short).toBeLessThanOrEqual(scanMinArea(L) + 1e-6);
    expect(r.long * r.short).toBeGreaterThanOrEqual(64 - 1e-9); // never smaller than the L itself
  });

  it('matches the scan on a turned irregular polygon', () => {
    const P = rotate(
      [
        [0, 0],
        [9, 1],
        [12, 5],
        [8, 9],
        [2, 7],
        [-1, 3],
      ],
      17,
    );
    const r = minAreaRect(P);
    expect(r.long * r.short).toBeLessThanOrEqual(scanMinArea(P) + 1e-6);
  });

  it('is deterministic: the same ring in a different order and start gives the same rectangle', () => {
    const P: [number, number][] = [
      [0, 0],
      [9, 1],
      [12, 5],
      [8, 9],
      [2, 7],
      [-1, 3],
    ];
    const a = minAreaRect(P);
    const b = minAreaRect([...P.slice(3), ...P.slice(0, 3)]);
    expect(b).toEqual(a);
  });

  it('survives a degenerate sliver (collinear points): zero short side, no NaN', () => {
    const r = minAreaRect([
      [0, 0],
      [10, 0],
      [5, 0],
      [0, 0],
    ]);
    expect(r.long).toBeCloseTo(10, 9);
    expect(r.short).toBe(0);
    expect(Number.isFinite(r.angleDeg)).toBe(true);
    const dot = minAreaRect([
      [3, 3],
      [3, 3],
      [3, 3],
    ]);
    expect(dot.long).toBe(0);
    expect(dot.short).toBe(0);
    expect(dot.cx).toBe(3);
  });

  it('survives a hair-thin triangle', () => {
    const r = minAreaRect([
      [0, 0],
      [10, 0],
      [10, 1e-9],
    ]);
    expect(Number.isFinite(r.long) && Number.isFinite(r.short)).toBe(true);
    expect(r.long).toBeCloseTo(10, 6);
  });
});

describe('scaleToArea', () => {
  it('scales both sides by one factor so width x depth equals the footprint area', () => {
    const s = scaleToArea(10, 10, 64);
    expect(s.long * s.short).toBeCloseTo(64, 9);
    expect(s.long / s.short).toBeCloseTo(1, 9);
    const t = scaleToArea(10, 4, 20);
    expect(t.long * t.short).toBeCloseTo(20, 9);
    expect(t.long / t.short).toBeCloseTo(2.5, 9);
  });

  it('leaves a zero-area rectangle alone', () => {
    expect(scaleToArea(10, 0, 5)).toEqual({ long: 10, short: 0 });
  });
});

describe('polygonAreaM2 and largestPartRings', () => {
  it('subtracts holes', () => {
    const outer: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ];
    const hole: [number, number][] = [
      [2, 2],
      [2, 4],
      [4, 4],
      [4, 2],
      [2, 2],
    ];
    expect(polygonAreaM2([outer, hole])).toBeCloseTo(96, 9);
    expect(polygonAreaM2([outer])).toBeCloseTo(100, 9);
  });

  it('picks the largest part of a MultiPolygon, and the only part of a Polygon', () => {
    const small = [
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        [0, 0],
      ],
    ];
    const big = [
      [
        [0, 0],
        [5, 0],
        [5, 5],
        [0, 5],
        [0, 0],
      ],
    ];
    expect(largestPartRings({ type: 'MultiPolygon', coordinates: [small, big, small] })).toEqual(big);
    expect(largestPartRings({ type: 'Polygon', coordinates: big })).toEqual(big);
  });
});

describe('footprintOf', () => {
  it('projects, measures the area (holes out) and gives a rectangle of exactly that area', () => {
    // An L of 64 m2 drawn in "degrees" that the fake projector maps to metres at 1 : 1 (mPerPx = 1).
    const L = [
      [
        [0, 0],
        [10, 0],
        [10, 4],
        [4, 4],
        [4, 10],
        [0, 10],
        [0, 0],
      ],
    ];
    const f = footprintOf({ type: 'Polygon', coordinates: L }, (lon: number, lat: number) => [lon, lat], 1);
    expect(f.areaM2).toBeCloseTo(64, 9);
    expect(f.widthM * f.depthM).toBeCloseTo(64, 9);
    expect(f.widthM).toBeGreaterThanOrEqual(f.depthM);
  });

  it('puts the centre back in pixels, whatever the scale, and uses the largest part of a MultiPolygon', () => {
    const part = (x0: number, w: number) => [
      [
        [x0, 0],
        [x0 + w, 0],
        [x0 + w, 2],
        [x0, 2],
        [x0, 0],
      ],
    ];
    const f = footprintOf({ type: 'MultiPolygon', coordinates: [part(0, 1), part(100, 6)] }, (lon: number, lat: number) => [lon, lat], 2);
    expect(f.cxPx).toBeCloseTo(103, 9); // 100 + 6 / 2, in pixels
    expect(f.cyPx).toBeCloseTo(1, 9);
    expect(f.areaM2).toBeCloseTo(6 * 2 * 4, 9); // 2 m per pixel: 12 px2 x 4
    expect(f.angleDeg).toBeCloseTo(0, 6);
  });
});

describe('heightFor', () => {
  it('uses the Overture height when it is at least 2.5 m', () => {
    expect(heightFor({ height: 12.34, numFloors: 5, areaM2: 100 })).toEqual({ metres: 12.34, path: 'height' });
    expect(heightFor({ height: 2.5, numFloors: null, areaM2: 100 })).toEqual({ metres: 2.5, path: 'height' });
  });

  it('falls back to floors x 3.2 when the height is missing or under 2.5 m', () => {
    const five = heightFor({ height: null, numFloors: 5, areaM2: 100 });
    expect(five.path).toBe('floors');
    expect(five.metres).toBeCloseTo(16, 9);
    const noisy = heightFor({ height: 0.4, numFloors: 3, areaM2: 100 });
    expect(noisy.path).toBe('floors');
    expect(noisy.metres).toBeCloseTo(9.6, 9);
  });

  it('falls back to a default from the footprint area', () => {
    expect(heightFor({ height: null, numFloors: null, areaM2: 149.9 })).toEqual({ metres: 4, path: 'default' });
    expect(heightFor({ height: null, numFloors: null, areaM2: 150 })).toEqual({ metres: 6, path: 'default' });
    expect(heightFor({ height: null, numFloors: null, areaM2: 1000 })).toEqual({ metres: 6, path: 'default' });
    expect(heightFor({ height: null, numFloors: null, areaM2: 1000.1 })).toEqual({ metres: 9, path: 'default' });
    expect(heightFor({ height: 0.1, numFloors: 0, areaM2: 80 })).toEqual({ metres: 4, path: 'default' });
  });

  it('clamps to 2.5 .. 120 m', () => {
    expect(heightFor({ height: 300, numFloors: null, areaM2: 100 })).toEqual({ metres: 120, path: 'height' });
    expect(heightFor({ height: null, numFloors: 80, areaM2: 100 })).toEqual({ metres: 120, path: 'floors' });
    expect(clampMetres(1)).toBe(2.5);
    expect(clampMetres(500)).toBe(120);
  });
});

describe('record encoding', () => {
  it('is 8 bytes and round-trips within the quanta', () => {
    expect(BUILDING_RECORD_BYTES).toBe(8);
    const rec = { xQ: 3456, yQ: 2999, widthM: 20.4, depthM: 11.9, angleDeg: 33.3, heightM: 17.25 };
    const bytes = new Uint8Array(8);
    encodeRecord(new DataView(bytes.buffer), 0, rec);
    const back = decodeRecord(new DataView(bytes.buffer), 0);
    expect(back.xQ).toBe(3456);
    expect(back.yQ).toBe(2999);
    expect(back.widthM).toBeGreaterThan(19.5);
    expect(back.widthM).toBeLessThan(21.3);
    expect(back.depthM).toBeGreaterThan(11.3);
    expect(back.depthM).toBeLessThan(12.5);
    expect(Math.abs(back.angleDeg - 33.3)).toBeLessThanOrEqual(180 / 256 / 2 + 1e-9);
    expect(back.heightM).toBe(17.5); // round(17.25 x 2) = 35 -> 17.5
  });

  it('is little-endian and stores the longer side as width', () => {
    const bytes = new Uint8Array(8);
    encodeRecord(new DataView(bytes.buffer), 0, { xQ: 0x0102, yQ: 0x0304, widthM: 4, depthM: 9, angleDeg: 0, heightM: 10 });
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x02, 0x01, 0x04, 0x03]);
    expect(bytes[4]).toBe(encodeSideQ(9));
    expect(bytes[5]).toBe(encodeSideQ(4));
    expect(bytes[6]).toBe(128); // the sides swapped, so the width axis turned a quarter turn
    expect(bytes[7]).toBe(20);
  });

  it('clamps sides, angle and height into one byte and wraps an angle of 180', () => {
    expect(encodeSideQ(100000)).toBe(255);
    expect(encodeSideQ(-3)).toBe(0);
    expect(encodeSideQ(0)).toBe(0);
    expect(encodeSideQ(1)).toBe(12);
    expect(decodeSideQ(12)).toBeCloseTo(1, 9);
    const bytes = new Uint8Array(8);
    encodeRecord(new DataView(bytes.buffer), 0, { xQ: 70000, yQ: -5, widthM: 5000, depthM: 5000, angleDeg: 179.9, heightM: 400 });
    const back = decodeRecord(new DataView(bytes.buffer), 0);
    expect(back.xQ).toBe(65535);
    expect(back.yQ).toBe(0);
    expect(bytes[4]).toBe(255);
    expect(bytes[6]).toBe(0); // 179.9 degrees is 255.86 steps: rounds to 256 and wraps to 0
    expect(bytes[7]).toBe(255);
    expect(back.heightM).toBe(127.5);
  });

  it('packs and unpacks a list in file order', () => {
    const recs = [
      { xQ: 10, yQ: 20, widthM: 30, depthM: 12, angleDeg: 45, heightM: 8 },
      { xQ: 11, yQ: 21, widthM: 9, depthM: 9, angleDeg: 0, heightM: 4 },
    ];
    const bytes = packBuildings(recs);
    expect(bytes.length).toBe(16);
    const back = unpackBuildings(bytes);
    expect(back.map((r) => [r.xQ, r.yQ])).toEqual([
      [10, 20],
      [11, 21],
    ]);
    expect(() => unpackBuildings(bytes.subarray(0, 15))).toThrow(/multiple of 8/);
  });
});

describe('importance order', () => {
  const b = (id: string, heightM: number, areaM2: number) => ({ id, heightM, areaM2 });

  it('is height x sqrt(area)', () => {
    expect(importanceOf(10, 400)).toBe(200);
  });

  it('sorts largest first and breaks ties by id (plain code-unit order)', () => {
    const sorted = orderByImportance([b('b', 10, 100), b('z', 5, 400), b('a', 20, 100), b('c', 10, 100), b('A', 10, 100)]);
    expect(sorted.map((x) => x.id)).toEqual(['a', 'A', 'b', 'c', 'z']);
  });

  it('does not depend on the input order', () => {
    const list = [b('q', 3, 50), b('r', 3, 50), b('s', 9, 900), b('t', 3, 50), b('u', 2, 2000)];
    const one = orderByImportance(list).map((x) => x.id);
    const two = orderByImportance([...list].reverse()).map((x) => x.id);
    expect(two).toEqual(one);
  });
});

describe('dropReason', () => {
  const ctx = { width: 10, height: 10, minAreaM2: 40, isWater: (x: number, y: number) => x >= 5 && x < 10 && y >= 0 && y < 10 };

  it('keeps a plain building on land', () => {
    expect(dropReason({ areaM2: 100, cx: 2.5, cy: 3.5 }, ctx)).toEqual({ reason: null, pier: false });
  });

  it('drops a footprint under the minimum, checked first', () => {
    expect(dropReason({ areaM2: 39.9, cx: 2.5, cy: 3.5 }, ctx).reason).toBe('tooSmall');
    expect(dropReason({ areaM2: 40, cx: 2.5, cy: 3.5 }, ctx).reason).toBeNull();
    expect(dropReason({ areaM2: 0, cx: 99, cy: 99 }, ctx).reason).toBe('tooSmall');
  });

  it('drops a centre outside the grid, including NaN', () => {
    expect(dropReason({ areaM2: 100, cx: -0.1, cy: 3 }, ctx).reason).toBe('outsideGrid');
    expect(dropReason({ areaM2: 100, cx: 10, cy: 3 }, ctx).reason).toBe('outsideGrid');
    expect(dropReason({ areaM2: 100, cx: 3, cy: 10.5 }, ctx).reason).toBe('outsideGrid');
    expect(dropReason({ areaM2: 100, cx: Number.NaN, cy: 3 }, ctx).reason).toBe('outsideGrid');
  });

  it('drops a centre on open water but keeps one within one cell of land (a pier)', () => {
    expect(dropReason({ areaM2: 100, cx: 8.5, cy: 5.5 }, ctx)).toEqual({ reason: 'onWater', pier: false });
    expect(dropReason({ areaM2: 100, cx: 5.5, cy: 5.5 }, ctx)).toEqual({ reason: null, pier: true });
  });

  it('does not count the grid edge as land when looking for a pier', () => {
    const edge = { ...ctx, isWater: () => true };
    expect(dropReason({ areaM2: 100, cx: 0.5, cy: 0.5 }, edge).reason).toBe('onWater');
  });
});

describe('percentile and prefixTable', () => {
  it('uses the nearest rank on a sorted list', () => {
    const v = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(v, 50)).toBe(50);
    expect(percentile(v, 90)).toBe(90);
    expect(percentile(v, 99)).toBe(99);
    expect(percentile(v, 100)).toBe(100);
    expect(() => percentile([], 50)).toThrow();
  });

  it('lists record count, smallest area and smallest height for each prefix', () => {
    const recs = [
      { areaM2: 900, heightM: 30 },
      { areaM2: 400, heightM: 12 },
      { areaM2: 100, heightM: 6 },
      { areaM2: 60, heightM: 4 },
    ];
    expect(prefixTable(recs, [2, 3, 99])).toEqual([
      { count: 2, minAreaM2: 400, minHeightM: 12 },
      { count: 3, minAreaM2: 100, minHeightM: 6 },
      { count: 4, minAreaM2: 60, minHeightM: 4 },
    ]);
  });
});

describe('BuildingRowSchema', () => {
  const good = {
    id: 'abc',
    height: 12.5,
    num_floors: null,
    subtype: 'residential',
    class: null,
    primary_source: 'OpenStreetMap',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-92.1, 46.78],
          [-92.1, 46.781],
          [-92.099, 46.781],
          [-92.1, 46.78],
        ],
      ],
    },
  };

  it('accepts a good row and a MultiPolygon', () => {
    expect(BuildingRowSchema.safeParse(good).success).toBe(true);
    const multi = { ...good, geometry: { type: 'MultiPolygon', coordinates: [good.geometry.coordinates] } };
    expect(BuildingRowSchema.safeParse(multi).success).toBe(true);
  });

  it('refuses an extra column (a name, a source detail), a bad id, a bad number, and the wrong geometry', () => {
    const bad = (patch: Record<string, unknown>) => BuildingRowSchema.safeParse({ ...good, ...patch }).success;
    expect(bad({ names: { primary: 'x' } })).toBe(false);
    expect(bad({ id: '' })).toBe(false);
    expect(bad({ id: 7 })).toBe(false);
    expect(bad({ height: '12' })).toBe(false);
    expect(bad({ height: undefined })).toBe(false);
    expect(bad({ num_floors: 'x' })).toBe(false);
    expect(bad({ geometry: { type: 'Point', coordinates: [-92.1, 46.78] } })).toBe(false);
    expect(bad({ geometry: { type: 'Polygon', coordinates: [] } })).toBe(false);
    expect(
      bad({
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-92.1, 46.78],
              [-92.1, 46.781],
            ],
          ],
        },
      }),
    ).toBe(false);
    expect(bad({ geometry: null })).toBe(false);
  });
});
