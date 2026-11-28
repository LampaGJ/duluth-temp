import { describe, expect, it } from 'vitest';
import { createTerrainFrame } from '../../src/geo';
import { LIGHT_ALTITUDE_DEG, LIGHT_AZIMUTH_DEG } from '../../src/scene/shade';
import {
  ARCHETYPE_TRIANGLES,
  TREE_RECORD_BYTES,
  TREE_SIZE_BOOST,
  TYPICAL_TREE_HEIGHT_M,
  TreeLayer,
  TreesJsonSchema,
  buildArchetypes,
  canopyFraction,
  decodeTrees,
  gridMismatch,
  lightDirection,
  oldLayoutMessage,
  sampleHeights,
  treeScale,
  treeWorldXZ,
  unpackRgb565,
  vertexBrightness,
  type TreeData,
} from '../../src/scene/trees';

describe('decodeTrees', () => {
  /** Two hand-built 8-byte records: little-endian u16 x, u16 y, u8 height, u8 type, u16 RGB565. */
  const bytes = new Uint8Array([
    0x01, 0x00, 0x02, 0x00, 12, 3, 0x00, 0xf8, // red 0xf800
    0xff, 0xff, 0x00, 0x80, 22, 4, 0x41, 0x08, // 0x0841: r5 1, g6 2, b5 1
  ]);

  it('reads positions, height, type and the RGB565 tint widened to bytes', () => {
    const t = decodeTrees(bytes.buffer, 2);
    expect(t.count).toBe(2);
    expect(Array.from(t.x)).toEqual([1, 65535]);
    expect(Array.from(t.y)).toEqual([2, 0x8000]);
    expect(Array.from(t.heightM)).toEqual([12, 22]);
    expect(Array.from(t.type)).toEqual([3, 4]);
    expect(Array.from(t.rgb)).toEqual([255, 0, 0, 8, 8, 8]);
  });

  it('widens RGB565 by bit replication: white is 255, black is 0', () => {
    expect(unpackRgb565(0xffff)).toEqual([255, 255, 255]);
    expect(unpackRgb565(0)).toEqual([0, 0, 0]);
    expect(unpackRgb565(0x07e0)).toEqual([0, 255, 0]);
  });

  it('refuses a buffer whose length does not match the count', () => {
    expect(() => decodeTrees(bytes.buffer, 3)).toThrow(/16 bytes/);
    expect(() => decodeTrees(bytes.buffer.slice(0, 15), 2)).toThrow();
  });

  it('refuses a record with a type that does not exist', () => {
    const bad = bytes.slice();
    bad[5] = 5;
    expect(() => decodeTrees(bad.buffer, 2)).toThrow(/type 5/);
  });

  it('works on a buffer that does not start at offset zero', () => {
    const padded = new Uint8Array(19);
    padded.set(bytes, 3);
    const t = decodeTrees(padded.buffer.slice(3, 19), 2);
    expect(Array.from(t.heightM)).toEqual([12, 22]);
  });

  it('record size is 8 bytes', () => {
    expect(TREE_RECORD_BYTES).toBe(8);
  });
});

describe('archetypes', () => {
  const archetypes = buildArchetypes();

  it('has five: three icosahedra of 20 triangles and two cones of 6', () => {
    expect(archetypes).toHaveLength(5);
    expect(archetypes.map((a) => a.triangles)).toEqual([20, 20, 20, 6, 6]);
    expect(ARCHETYPE_TRIANGLES).toEqual([20, 20, 20, 6, 6]);
    expect(archetypes.map((a) => a.kind)).toEqual(['broadleaf', 'broadleaf', 'broadleaf', 'conifer', 'conifer']);
  });

  it('the triangle count is what the geometry holds', () => {
    for (const a of archetypes) {
      const pos = a.geometry.getAttribute('position');
      const tris = a.geometry.index ? a.geometry.index.count / 3 : pos.count / 3;
      expect(tris).toBe(a.triangles);
    }
  });

  it('is about one unit tall, sits on the ground, and has a baked colour per vertex', () => {
    for (const a of archetypes) {
      a.geometry.computeBoundingBox();
      const box = a.geometry.boundingBox;
      expect(box?.max.y).toBeCloseTo(1, 6);
      expect(box?.min.y).toBeLessThan(0);
      expect(box?.min.y).toBeGreaterThan(-0.2);
      const color = a.geometry.getAttribute('color');
      expect(color.itemSize).toBe(3);
      expect(color.count).toBe(a.geometry.getAttribute('position').count);
      for (let i = 0; i < color.array.length; i++) {
        expect(color.array[i]).toBeGreaterThan(0);
        expect(color.array[i]).toBeLessThanOrEqual(1);
      }
    }
  });

  it('records the measured canopy width, which the broadleaf shapes have more of than the conifers', () => {
    for (const a of archetypes) {
      a.geometry.computeBoundingBox();
      const box = a.geometry.boundingBox;
      const width = Math.max((box?.max.x ?? 0) - (box?.min.x ?? 0), (box?.max.z ?? 0) - (box?.min.z ?? 0));
      expect(a.canopyRatio).toBeCloseTo(width, 6);
    }
    expect(Math.min(...archetypes.slice(0, 3).map((a) => a.canopyRatio))).toBeGreaterThan(Math.max(...archetypes.slice(3).map((a) => a.canopyRatio)));
  });
});

describe('baked light', () => {
  it('points from the hillshade sun: north-west and 45 degrees up, in x east, y up, z south', () => {
    const [x, y, z] = lightDirection();
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 9);
    expect(LIGHT_AZIMUTH_DEG).toBe(315);
    expect(LIGHT_ALTITUDE_DEG).toBe(45);
    expect(x).toBeCloseTo(-0.5, 9);
    expect(y).toBeCloseTo(Math.SQRT1_2, 9);
    expect(z).toBeCloseTo(-0.5, 9);
  });

  it('brightness is 0.62 + 0.38 max(0, n.L), darker toward the bottom', () => {
    expect(vertexBrightness([0, 1, 0], 1)).toBeCloseTo(0.62 + 0.38 * Math.SQRT1_2, 9);
    expect(vertexBrightness([0, -1, 0], 1)).toBeCloseTo(0.62, 9); // facing away: ambient only
    expect(vertexBrightness([0, 1, 0], 0)).toBeLessThan(vertexBrightness([0, 1, 0], 1));
    expect(vertexBrightness([0, 1, 0], 0)).toBeGreaterThan(0.5);
  });
});

describe('tree size on screen', () => {
  const widths = buildArchetypes().map((a) => a.canopyRatio);
  const mean = widths[0]! * 0.7 / 3 + widths[1]! * 0.7 / 3 + widths[2]! * 0.7 / 3 + widths[3]! * 0.15 + widths[4]! * 0.15;

  it('a typical lidar tree (13 m) at 5x exaggeration has a canopy of about 0.55 of its block, for the inner and the outer block alike', () => {
    expect(TYPICAL_TREE_HEIGHT_M).toBe(13);
    for (const blockKm of [0.104, 0.42]) {
      const f = canopyFraction(TYPICAL_TREE_HEIGHT_M, 5, blockKm, mean);
      expect(f).toBeGreaterThan(0.52);
      expect(f).toBeLessThan(0.59);
    }
  });

  it('a 12 to 25 m lidar tree fills 0.5 to 1 of its block at 5x, and the tallest (35 m) is held to the block', () => {
    expect(canopyFraction(12, 5, 0.104, mean)).toBeGreaterThan(0.48);
    expect(canopyFraction(25, 5, 0.104, mean)).toBeLessThanOrEqual(1 + 1e-12);
    expect(canopyFraction(35, 5, 0.104, widths[2] as number)).toBeCloseTo(1, 9);
  });

  it('is heightM x TREE_SIZE_BOOST x exaggeration for an inner tree, in km', () => {
    expect(treeScale(15, 5, 0.2, 0.5)).toBeCloseTo(0.015 * TREE_SIZE_BOOST * 5, 12);
    expect(treeScale(8, 1, 0.2, 0.5)).toBeCloseTo(0.008 * TREE_SIZE_BOOST, 12);
  });

  it('keeps the same share of its block for an outer tree (its own block size scales the rule)', () => {
    expect(canopyFraction(15, 5, 0.6, mean)).toBeCloseTo(canopyFraction(15, 5, 0.2, mean), 9);
  });

  it('never lets a canopy pass its block width', () => {
    for (const ratio of widths) {
      for (const blockKm of [0.104, 0.2, 0.42, 0.6]) {
        for (const exaggeration of [1, 5, 10]) {
          for (const h of [4, 8, 15, 22, 35]) {
            const canopy = treeScale(h, exaggeration, blockKm, ratio) * ratio;
            expect(canopy).toBeLessThanOrEqual(blockKm + 1e-12);
          }
        }
      }
    }
    // the tallest tree at the top of the slider is clamped, and exactly to the block
    expect(treeScale(22, 10, 0.2, 0.9) * 0.9).toBeCloseTo(0.2, 12);
  });

  it('grows with exaggeration until the clamp', () => {
    expect(treeScale(12, 2, 0.2, 0.9)).toBeLessThan(treeScale(12, 4, 0.2, 0.9));
  });
});

describe('sampleHeights', () => {
  const meta = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 6, height: 5, bounds: { west: 0, east: 0, south: 0, north: 0 }, waterLevelM: null };
  const heights = Float32Array.from({ length: 30 }, (_, k) => 100 + (k % 6) * 7 + Math.floor(k / 6) * 13 + (k % 4));

  it('is the sample itself at a pixel centre and bilinear between', () => {
    expect(sampleHeights(heights, 6, 5, 2.5, 1.5)).toBe(heights[1 * 6 + 2]);
    const mid = sampleHeights(heights, 6, 5, 3, 1.5) as number;
    expect(mid).toBeCloseTo(((heights[8] as number) + (heights[9] as number)) / 2, 4);
  });

  it('agrees with the terrain frame', () => {
    const frame = createTerrainFrame(meta, heights);
    for (const [x, z] of [[0.012, 0.02], [-0.07, 0.05], [0.1, -0.08]] as const) {
      const ll = frame.worldToLonLat(x, z);
      const want = frame.elevationAt(ll.lon, ll.lat) as number;
      expect(sampleHeights(heights, 6, 5, x / frame.kmPerPx + 3, z / frame.kmPerPx + 2.5)).toBeCloseTo(want, 4);
    }
  });

  it('clamps to the edge pixels and does not read outside the array', () => {
    expect(sampleHeights(heights, 6, 5, -5, -5)).toBe(heights[0]);
    expect(sampleHeights(heights, 6, 5, 99, 99)).toBe(heights[29]);
  });
});

describe('treeWorldXZ', () => {
  const inner = { zoom: 11, originPx: { x: 1000, y: 2000 }, width: 100, height: 80, bounds: { west: 0, east: 0, south: 0, north: 0 }, waterLevelM: null };
  const frame = createTerrainFrame(inner);

  it('puts the centre of the box at the world origin when the box is centred on the inner map', () => {
    // a zoom 9 box whose centre is the inner centre: inner centre in zoom 9 px is (1050, 2040) / 4
    const box = { zoom: 9, originPx: { x: 1050 / 4 - 10, y: 2040 / 4 - 10 }, width: 20, height: 20 };
    const c = treeWorldXZ(frame, box, 0.5, 0.5);
    expect(c.x).toBeCloseTo(0, 9);
    expect(c.z).toBeCloseTo(0, 9);
  });

  it('x grows east and z grows south, by km per inner pixel', () => {
    const box = { zoom: 11, originPx: { x: 1000, y: 2000 }, width: 100, height: 80 };
    const a = treeWorldXZ(frame, box, 0, 0);
    const b = treeWorldXZ(frame, box, 1, 1);
    expect(a.x).toBeCloseTo(-50 * frame.kmPerPx, 9);
    expect(a.z).toBeCloseTo(-40 * frame.kmPerPx, 9);
    expect(b.x).toBeCloseTo(50 * frame.kmPerPx, 9);
    expect(b.z).toBeCloseTo(40 * frame.kmPerPx, 9);
  });
});

describe('gridMismatch', () => {
  const g = { zoom: 9, originPx: { x: 1, y: 2 }, width: 3, height: 4 };
  it('is null for the same grid and names the first difference otherwise', () => {
    expect(gridMismatch(g, { ...g })).toBeNull();
    expect(gridMismatch(g, { ...g, zoom: 10 })).toMatch(/zoom/);
    expect(gridMismatch(g, { ...g, originPx: { x: 9, y: 2 } })).toMatch(/originPx/);
    expect(gridMismatch(g, { ...g, width: 9 })).toMatch(/3x4/);
  });
});

describe('TreesJsonSchema', () => {
  const grid = { zoom: 9, originPx: { x: 1, y: 2 }, width: 3, height: 4 };
  const good = {
    format: 'duluth-trees',
    version: 2,
    record: { bytes: 8 },
    counts: { total: 3, inner: 2, outer: 1, byType: [1, 1, 0, 1, 0] },
    blocks: { innerM: 104, outerM: 420 },
    box: { bboxSR: 3857, bbox: { xmin: 0, ymin: 0, xmax: 1, ymax: 1 }, grid },
    innerGrid: { ...grid, zoom: 11 },
    bin: { file: 'duluth-trees.bin', bytes: 24, sha256: 'a'.repeat(64) },
  };

  it('accepts a good header', () => {
    expect(TreesJsonSchema.safeParse(good).success).toBe(true);
  });

  it('rejects counts that do not add up, a wrong version, or a wrong record size', () => {
    expect(TreesJsonSchema.safeParse({ ...good, counts: { ...good.counts, total: 4 } }).success).toBe(false);
    expect(TreesJsonSchema.safeParse({ ...good, counts: { ...good.counts, byType: [1, 1, 0, 1] } }).success).toBe(false);
    expect(TreesJsonSchema.safeParse({ ...good, version: 3 }).success).toBe(false);
    expect(TreesJsonSchema.safeParse({ ...good, record: { bytes: 12 } }).success).toBe(false);
    expect(TreesJsonSchema.safeParse({ ...good, bin: { ...good.bin, bytes: 31 } }).success).toBe(false);
  });

  it('rejects the old 10-byte layout (version 1) with a message that says what to do', () => {
    const old = TreesJsonSchema.safeParse({ ...good, version: 1, record: { bytes: 10 }, bin: { ...good.bin, bytes: 30 } });
    expect(old.success).toBe(false);
    expect(oldLayoutMessage({ version: 1 })).toMatch(/10-byte layout \(version 1\).*8-byte layout \(version 2\).*build:trees/s);
    expect(oldLayoutMessage({ version: 2 })).toBeNull();
    expect(oldLayoutMessage(null)).toBeNull();
  });
});

describe('TreeLayer', () => {
  // An inner map of 40 x 30 px at zoom 11, centred on the world origin, flat at 250 m, and an outer grid at zoom 9 that covers it, flat at 300 m.
  const innerMeta = { zoom: 11, originPx: { x: 4000, y: 8000 }, width: 40, height: 30, bounds: { west: 0, east: 0, south: 0, north: 0 }, waterLevelM: 183.5 };
  const frame = createTerrainFrame(innerMeta);
  const innerHeights = new Float32Array(40 * 30).fill(250);
  const outerGrid = { zoom: 9, originPx: { x: 1000 - 10, y: 2000 - 10 }, width: 22, height: 22 };
  const outer = { meta: { ...outerGrid, bounds: innerMeta.bounds, waterLevelM: 183.5 }, heights: new Float32Array(22 * 22).fill(300) };

  const mk = (fx: number, fy: number, type: number, heightM = 15) => ({ fx, fy, heightM, type, r: 60, g: 90, b: 40 });
  // Two inner trees (near the middle of the box), one outer tree (a corner of the box, far from the inner map).
  const trees = [mk(0.5, 0.5, 0), mk(0.52, 0.5, 3), mk(0.05, 0.05, 1)];
  const data = (): TreeData => {
    const u16 = (v: number) => Math.round(v * 65535);
    const rec = {
      count: 3,
      x: Uint16Array.from(trees.map((t) => u16(t.fx))),
      y: Uint16Array.from(trees.map((t) => u16(t.fy))),
      heightM: Uint8Array.from(trees.map((t) => t.heightM)),
      type: Uint8Array.from(trees.map((t) => t.type)),
      rgb: Uint8Array.from(trees.flatMap((t) => [t.r, t.g, t.b])),
    };
    const header = TreesJsonSchema.parse({
      format: 'duluth-trees',
      version: 2,
      record: { bytes: 8 },
      counts: { total: 3, inner: 2, outer: 1, byType: [1, 1, 0, 1, 0] },
      blocks: { innerM: 200, outerM: 600 },
      box: { bboxSR: 3857, bbox: { xmin: 0, ymin: 0, xmax: 1, ymax: 1 }, grid: outerGrid },
      innerGrid: { zoom: 11, originPx: innerMeta.originPx, width: 40, height: 30 },
      bin: { file: 'duluth-trees.bin', bytes: 24, sha256: 'a'.repeat(64) },
    });
    return { header, records: rec };
  };

  it('shows only the inner trees until the outer grid is set', () => {
    const layer = new TreeLayer(frame, innerHeights, data(), 5);
    expect(layer.stats.shown).toBe(2);
    expect(layer.stats.triangles).toBe(20 + 6);
    expect(layer.group.children).toHaveLength(5);
    for (const m of layer.group.children) expect(m.frustumCulled).toBe(false);
  });

  it('adds the outer tree when the outer grid arrives, and says why when it does not fit', () => {
    const layer = new TreeLayer(frame, innerHeights, data(), 5);
    expect(layer.setOuter({ meta: { ...outer.meta, width: 23 }, heights: outer.heights })).toMatch(/22x22/);
    expect(layer.stats.shown).toBe(2);
    expect(layer.setOuter(outer)).toBeNull();
    expect(layer.stats.shown).toBe(3);
    expect(layer.stats.triangles).toBe(20 + 6 + 20);
  });

  it('puts each tree on the ground times the exaggeration, and re-anchors when the exaggeration changes', () => {
    const layer = new TreeLayer(frame, innerHeights, data(), 5);
    layer.setOuter(outer);
    const yOf = (type: number) => {
      const mesh = layer.group.children[type] as import('three').InstancedMesh;
      return { y: mesh.instanceMatrix.array[13] as number, s: mesh.instanceMatrix.array[0] as number };
    };
    expect(yOf(0).y).toBeCloseTo(0.25 * 5, 6); // inner grid, 250 m
    expect(yOf(1).y).toBeCloseTo(0.3 * 5, 6); // outer grid, 300 m
    layer.setExaggeration(2);
    expect(yOf(0).y).toBeCloseTo(0.25 * 2, 6);
    expect(yOf(1).y).toBeCloseTo(0.3 * 2, 6);
    expect(yOf(0).s).toBeCloseTo(treeScale(15, 2, 0.2, layer.canopyRatios[0] as number), 6);
    expect(yOf(1).s).toBeCloseTo(treeScale(15, 2, 0.6, layer.canopyRatios[1] as number), 6);
  });

  it('hides and shows the whole layer', () => {
    const layer = new TreeLayer(frame, innerHeights, data(), 5);
    expect(layer.group.visible).toBe(true);
    layer.setVisible(false);
    expect(layer.group.visible).toBe(false);
    layer.setVisible(true);
    expect(layer.group.visible).toBe(true);
  });
});
