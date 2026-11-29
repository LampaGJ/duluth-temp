import { CustomBlending, OneFactor, ZeroFactor } from 'three';
import { describe, expect, it } from 'vitest';
import { createTerrainFrame } from '../../src/geo';
import { LIGHT_ALTITUDE_DEG, LIGHT_AZIMUTH_DEG } from '../../src/scene/shade';
import {
  SCALE_Q_MAX,
  TREES_LAYOUT_VERSION,
  TREE_RECORD_BYTES,
  TREE_WIDTHS,
  TREE_SIZE_BOOST,
  TYPICAL_TREE_HEIGHT_M,
  TreeLayer,
  TreesJsonSchema,
  broadleafField,
  canopyFraction,
  coniferField,
  decodeGround,
  decodeTrees,
  encodeGround,
  fetchTreeRecords,
  gridMismatch,
  lightDirection,
  oldLayoutMessage,
  packTrees,
  patchScaleOf,
  sampleHeights,
  spriteExtent,
  treeAffine,
  treeBinUrl,
  treeScale,
  treeWorldXZ,
  unpackRgb565,
  vertexBrightness,
  type TreeData,
} from '../../src/scene/trees';

describe('decodeTrees', () => {
  /** Two hand-built 8-byte records: little-endian u16 x, u16 y, u8 height, u8 (type | scaleQ << 3), u16 RGB565. */
  const bytes = new Uint8Array([
    0x01, 0x00, 0x02, 0x00, 12, 3, 0x00, 0xf8, // type 3, scaleQ 0, red 0xf800
    0xff, 0xff, 0x00, 0x80, 22, 4 | (31 << 3), 0x41, 0x08, // type 4, scaleQ 31, 0x0841: r5 1, g6 2, b5 1
  ]);

  it('reads positions, height, type and the RGB565 tint widened to bytes', () => {
    const t = decodeTrees(bytes.buffer, 2);
    expect(t.count).toBe(2);
    expect(Array.from(t.x)).toEqual([1, 65535]);
    expect(Array.from(t.y)).toEqual([2, 0x8000]);
    expect(Array.from(t.heightM)).toEqual([12, 22]);
    expect(Array.from(t.type)).toEqual([3, 4]);
    expect(Array.from(t.scaleQ)).toEqual([0, 31]);
    expect(Array.from(t.rgb)).toEqual([255, 0, 0, 8, 8, 8]);
  });

  it('splits byte 5 into the type (low 3 bits) and scaleQ (high 5 bits) for every combination of the five types and four steps', () => {
    let wrong = 0;
    for (let type = 0; type < 5; type++) {
      for (const q of [0, 1, 15, 31]) {
        const rec = new Uint8Array([0, 0, 0, 0, 10, type | (q << 3), 0, 0]);
        const t = decodeTrees(rec.buffer, 1);
        if (t.type[0] !== type || t.scaleQ[0] !== q) wrong++;
      }
    }
    expect(wrong).toBe(0);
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
    bad[5] = 7 | (31 << 3);
    expect(() => decodeTrees(bad.buffer, 2)).toThrow(/type 7/);
  });

  it('works on a buffer that does not start at offset zero', () => {
    const padded = new Uint8Array(19);
    padded.set(bytes, 3);
    const t = decodeTrees(padded.buffer.slice(3, 19), 2);
    expect(Array.from(t.heightM)).toEqual([12, 22]);
  });

  it('record size is 8 bytes, layout version 3, scaleQ has 31 steps', () => {
    expect(TREE_RECORD_BYTES).toBe(8);
    expect(TREES_LAYOUT_VERSION).toBe(3);
    expect(SCALE_Q_MAX).toBe(31);
  });

  it('the patch scale of a step is 1 + q / 31 x (maxScale - 1)', () => {
    expect(patchScaleOf(0, 4)).toBe(1);
    expect(patchScaleOf(31, 4)).toBe(4);
    expect(patchScaleOf(15, 4)).toBeCloseTo(1 + (15 / 31) * 3, 12);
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
  const widths = [...TREE_WIDTHS];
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
    version: 3,
    record: { bytes: 8 },
    counts: { total: 3, inner: 2, outer: 1, byType: [1, 1, 0, 1, 0] },
    blocks: { baseM: 104, maxScale: 4, blendKm: 10 },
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
    expect(TreesJsonSchema.safeParse({ ...good, version: 4 }).success).toBe(false);
    expect(TreesJsonSchema.safeParse({ ...good, record: { bytes: 12 } }).success).toBe(false);
    expect(TreesJsonSchema.safeParse({ ...good, bin: { ...good.bin, bytes: 31 } }).success).toBe(false);
  });

  it('rejects block sizes that are missing, not positive, or the old inner/outer pair', () => {
    const withBlocks = (blocks: unknown) => TreesJsonSchema.safeParse({ ...good, blocks }).success;
    expect(withBlocks({ baseM: 0, maxScale: 4, blendKm: 10 })).toBe(false);
    expect(withBlocks({ baseM: 104, maxScale: 0.5, blendKm: 10 })).toBe(false);
    expect(withBlocks({ baseM: 104, maxScale: 4, blendKm: 0 })).toBe(false);
    expect(withBlocks({ baseM: 104, maxScale: 4 })).toBe(false);
    expect(withBlocks({ innerM: 104, outerM: 420 })).toBe(false);
  });

  it('rejects the old layouts (version 1 and version 2) and the plain message says what to do', () => {
    const v1 = TreesJsonSchema.safeParse({ ...good, version: 1, record: { bytes: 10 }, bin: { ...good.bin, bytes: 30 } });
    expect(v1.success).toBe(false);
    const v2 = TreesJsonSchema.safeParse({ ...good, version: 2 });
    expect(v2.success).toBe(false);
    for (const version of [1, 2]) {
      expect(oldLayoutMessage({ version })).toMatch(new RegExp(`old layout \\(version ${version}\\).*layout version 3.*Rebuild.*build:trees`, 's'));
    }
    expect(oldLayoutMessage({ version: 3 })).toBeNull();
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

  const mk = (fx: number, fy: number, type: number, scaleQ = 0, heightM = 15) => ({ fx, fy, heightM, type, scaleQ, r: 60, g: 90, b: 40 });
  // Two inner trees (near the middle of the box), one outer tree (a corner of the box, far from the inner map) with the largest patch.
  const trees = [mk(0.5, 0.5, 0), mk(0.52, 0.5, 3), mk(0.05, 0.05, 1, 31)];
  const data = (): TreeData => {
    const u16 = (v: number) => Math.round(v * 65535);
    const rec = {
      count: 3,
      x: Uint16Array.from(trees.map((t) => u16(t.fx))),
      y: Uint16Array.from(trees.map((t) => u16(t.fy))),
      heightM: Uint8Array.from(trees.map((t) => t.heightM)),
      type: Uint8Array.from(trees.map((t) => t.type)),
      scaleQ: Uint8Array.from(trees.map((t) => t.scaleQ)),
      rgb: Uint8Array.from(trees.flatMap((t) => [t.r, t.g, t.b])),
    };
    const header = TreesJsonSchema.parse({
      format: 'duluth-trees',
      version: 3,
      record: { bytes: 8 },
      counts: { total: 3, inner: 2, outer: 1, byType: [1, 1, 0, 1, 0] },
      blocks: { baseM: 200, maxScale: 3, blendKm: 10 },
      box: { bboxSR: 3857, bbox: { xmin: 0, ymin: 0, xmax: 1, ymax: 1 }, grid: outerGrid },
      innerGrid: { zoom: 11, originPx: innerMeta.originPx, width: 40, height: 30 },
      bin: { file: 'duluth-trees.bin', bytes: 24, sha256: 'a'.repeat(64) },
    });
    return { header, records: rec };
  };

  it('shows only the inner trees until the outer grid is set, as one draw call of two triangles per tree', () => {
    const layer = new TreeLayer(frame, innerHeights, data(), 5, true);
    expect(layer.stats).toEqual({ shown: 2, triangles: 4, drawCalls: 1, bytesPerTree: 12 });
    expect(layer.group.children).toHaveLength(1);
    expect(layer.mesh.frustumCulled).toBe(false);
    expect(layer.mesh.geometry.instanceCount).toBe(2);
    expect(layer.canopyRatios).toEqual([...TREE_WIDTHS]);
  });

  it('hands the shader one base block and the maximum scale, in place of an inner/outer pair, and the shader builds each tree block from scaleQ', () => {
    const layer = new TreeLayer(frame, innerHeights, data(), 5, true);
    expect(layer.uniforms.uBaseBlockKm.value).toBeCloseTo(0.2, 12);
    expect(layer.uniforms.uMaxScale.value).toBe(3);
    expect('uInnerBlockKm' in layer.uniforms).toBe(false);
    expect('uOuterBlockKm' in layer.uniforms).toBe(false);
    const vs = layer.material.vertexShader;
    expect(vs).toMatch(/uniform float uBaseBlockKm;/);
    expect(vs).toMatch(/uniform float uMaxScale;/);
    expect(vs).toMatch(/aTint\.a \* 255\.0 \/ 31\.0/);
    expect(vs).toMatch(/uBaseBlockKm \* \(1\.0 \+ q \* \(uMaxScale - 1\.0\)\)/);
    expect(vs).not.toMatch(/uInnerBlockKm|uOuterBlockKm/);
  });

  it('adds the outer tree when the outer grid arrives, and says why when it does not fit', () => {
    const layer = new TreeLayer(frame, innerHeights, data(), 5, true);
    expect(layer.setOuter({ meta: { ...outer.meta, width: 23 }, heights: outer.heights })).toMatch(/22x22/);
    expect(layer.stats.shown).toBe(2);
    expect(layer.setOuter(outer)).toBeNull();
    expect(layer.stats.shown).toBe(3);
    expect(layer.stats.triangles).toBe(6);
    expect(layer.mesh.geometry.instanceCount).toBe(3);
  });

  it('grounds each tree on its grid, and the exaggeration is only a uniform', () => {
    const layer = new TreeLayer(frame, innerHeights, data(), 5, true);
    layer.setOuter(outer);
    expect(layer.groundM(0)).toBeCloseTo(250, 1); // inner grid
    expect(layer.groundM(2)).toBeCloseTo(300, 1); // outer grid
    const before = Array.from(layer.packed.pos);
    layer.setExaggeration(2);
    expect(layer.uniforms.uExag.value).toBe(2);
    expect(Array.from(layer.packed.pos)).toEqual(before);
  });

  it('turns on alpha to coverage only when the drawing buffer is multisampled, and cuts at 0.5 otherwise', () => {
    const ms = new TreeLayer(frame, innerHeights, data(), 5, true);
    expect(ms.material.alphaToCoverage).toBe(true);
    expect(ms.material.transparent).toBe(false);
    expect(ms.material.defines?.TREE_HARD_EDGE).toBeUndefined();
    const plain = new TreeLayer(frame, innerHeights, data(), 5, false);
    expect(plain.material.alphaToCoverage).toBe(false);
    expect(plain.material.defines?.TREE_HARD_EDGE).toBe(1);
    expect(plain.material.fragmentShader).toMatch(/alpha < 0\.5/);
  });

  it('replaces the colour but keeps the alpha already in the drawing buffer (the canvas is composited over the page)', () => {
    const m = new TreeLayer(frame, innerHeights, data(), 5, true).material;
    expect(m.blending).toBe(CustomBlending);
    expect([m.blendSrc, m.blendDst, m.blendSrcAlpha, m.blendDstAlpha]).toEqual([OneFactor, ZeroFactor, ZeroFactor, OneFactor]);
  });

  it('hides and shows the whole layer', () => {
    const layer = new TreeLayer(frame, innerHeights, data(), 5, true);
    expect(layer.group.visible).toBe(true);
    layer.setVisible(false);
    expect(layer.group.visible).toBe(false);
    layer.setVisible(true);
    expect(layer.group.visible).toBe(true);
  });
});

describe('packed instance data', () => {
  it('stores the ground in 1/32 m steps from -100 m, and clamps', () => {
    for (const m of [-100, -3.2, 0, 183.5, 250.03, 601.9, 1900]) {
      expect(Math.abs(decodeGround(encodeGround(m)) - m)).toBeLessThanOrEqual(1 / 64 + 1e-9);
    }
    expect(encodeGround(-500)).toBe(0);
    expect(encodeGround(5000)).toBe(65535);
    expect(encodeGround(Number.NaN)).toBe(0);
    expect(decodeGround(0)).toBe(-100);
  });

  it('packs 12 bytes per tree: x16, y16, ground, height + 256 type; tint bytes and scaleQ', () => {
    const records = {
      count: 2,
      x: Uint16Array.from([7, 65535]),
      y: Uint16Array.from([9, 1]),
      heightM: Uint8Array.from([12, 35]),
      type: Uint8Array.from([0, 4]),
      scaleQ: Uint8Array.from([0, 31]),
      rgb: Uint8Array.from([10, 20, 30, 40, 50, 60]),
    };
    const p = packTrees(records, Float32Array.from([250, Number.NaN]));
    expect(p.pos).toBeInstanceOf(Uint16Array);
    expect(p.tint).toBeInstanceOf(Uint8Array);
    expect(p.pos.byteLength + p.tint.byteLength).toBe(2 * 12);
    expect(Array.from(p.pos)).toEqual([7, 9, encodeGround(250), 12, 65535, 1, 0, 35 + 256 * 4]);
    expect(Array.from(p.tint)).toEqual([10, 20, 30, 0, 40, 50, 60, 31]);
  });
});

describe('treeAffine', () => {
  const inner = { zoom: 11, originPx: { x: 1000, y: 2000 }, width: 100, height: 80, bounds: { west: 0, east: 0, south: 0, north: 0 }, waterLevelM: null };
  const frame = createTerrainFrame(inner);
  const box = { zoom: 9, originPx: { x: 240, y: 495 }, width: 30, height: 30 };

  it('equals treeWorldXZ at any fraction', () => {
    const { origin, span } = treeAffine(frame, box);
    for (const [fx, fy] of [[0, 0], [1, 1], [0.25, 0.8], [0.5, 0.5], [0.913, 0.07]] as const) {
      const w = treeWorldXZ(frame, box, fx, fy);
      expect(origin[0] + span[0] * fx).toBeCloseTo(w.x, 9);
      expect(origin[1] + span[1] * fy).toBeCloseTo(w.z, 9);
    }
  });
});

describe('sprite silhouettes', () => {
  const pitches = Array.from({ length: 19 }, (_, k) => (k * 5 * Math.PI) / 180); // 0 to 90 degrees

  it('a conifer seen from the side is a triangle: inside low in the middle, outside beside the apex', () => {
    const ratio = 0.45;
    const H = 2 / ratio;
    expect(coniferField(0, 0.2, ratio, 0)).toBeLessThan(0);
    expect(coniferField(0.9, 0.05, ratio, 0)).toBeLessThan(0);
    expect(coniferField(0.5, H * 0.9, ratio, 0)).toBeGreaterThan(0);
    expect(coniferField(0, H * 0.98, ratio, 0)).toBeLessThan(0);
    expect(coniferField(0, H * 1.02, ratio, 0)).toBeGreaterThan(0);
    expect(coniferField(1.05, 0.05, ratio, 0)).toBeGreaterThan(0);
  });

  it('both shapes are the unit circle from straight above', () => {
    for (const ratio of TREE_WIDTHS) {
      for (const field of [coniferField, broadleafField]) {
        for (let k = 0; k < 16; k++) {
          const a = (k * Math.PI) / 8;
          expect(field(0.97 * Math.cos(a), 0.97 * Math.sin(a), ratio, 1)).toBeLessThan(0);
          expect(field(1.03 * Math.cos(a), 1.03 * Math.sin(a), ratio, 1)).toBeGreaterThan(0);
        }
      }
    }
  });

  it('the apex of a conifer is inside at every pitch below straight down', () => {
    for (const ratio of TREE_WIDTHS.slice(3)) {
      for (const p of pitches.slice(0, -1)) {
        const H = (2 / ratio) * Math.cos(p);
        expect(coniferField(0, H * 0.99, ratio, Math.sin(p))).toBeLessThan(0);
      }
    }
  });

  it('a broadleaf crown seen from the side is an ellipse of half-height 1/ratio standing on the base', () => {
    const ratio = 0.8;
    const hh = 1 / ratio;
    expect(broadleafField(0, hh, ratio, 0)).toBeCloseTo(-1, 9);
    expect(broadleafField(0, 2 * hh - 0.01, ratio, 0)).toBeLessThan(0);
    expect(broadleafField(0, 2 * hh + 0.01, ratio, 0)).toBeGreaterThan(0);
    expect(broadleafField(0.99, hh, ratio, 0)).toBeLessThan(0);
    expect(broadleafField(1.01, hh, ratio, 0)).toBeGreaterThan(0);
  });

  it('the one quad contains both silhouettes at every pitch and for every width', () => {
    // Offenders are counted and checked once per case: one `expect` per grid point (over a million) runs past the
    // build server's 5 s test limit.
    let checked = 0;
    for (const ratio of TREE_WIDTHS) {
      for (const p of pitches) {
        const sinP = Math.sin(p);
        const q = spriteExtent(ratio, sinP);
        expect(q.across).toBe(1);
        // every point of a fine grid around the quad that is outside it is outside both shapes
        const pad = 0.5;
        const n = 120;
        let coniferInside = 0;
        let broadleafInside = 0;
        for (let i = 0; i <= n; i++) {
          for (let j = 0; j <= n; j++) {
            const x = -1 - pad + ((2 + 2 * pad) * i) / n;
            const y = q.low - pad + ((q.high - q.low + 2 * pad) * j) / n;
            const inQuad = Math.abs(x) <= 1 && y >= q.low && y <= q.high;
            if (inQuad) continue;
            checked++;
            // `!(f > 0)` also counts a NaN as an offender
            if (!(coniferField(x, y, ratio, sinP) > 0)) coniferInside++;
            if (!(broadleafField(x, y, ratio, sinP) > 0)) broadleafInside++;
          }
        }
        expect({ ratio, pitchDeg: Math.round((p * 180) / Math.PI), coniferInside, broadleafInside }).toEqual({
          ratio,
          pitchDeg: Math.round((p * 180) / Math.PI),
          coniferInside: 0,
          broadleafInside: 0,
        });
      }
    }
    expect(checked).toBeGreaterThan(100_000);
  });
});

describe('loading the record file', () => {
  const header = { bin: { file: 'duluth-trees.bin', bytes: 16, sha256: '0123456789abcdef'.repeat(4) }, counts: { total: 2 } } as const;

  it('puts the first 16 hex digits of the hash in the URL, so a new file is a new URL', () => {
    expect(treeBinUrl(header)).toMatch(/terrain\/duluth-trees\.bin\?v=0123456789abcdef$/);
  });

  const respond = (bytes: number, ok = true, status = 200) =>
    ({ ok, status, arrayBuffer: async () => new ArrayBuffer(bytes) }) as unknown as Response;

  it('returns the body when its length is right, with one request', async () => {
    const calls: (RequestInit | undefined)[] = [];
    const buf = await fetchTreeRecords('u', 16, async (_u, init) => (calls.push(init), respond(16)));
    expect(buf.byteLength).toBe(16);
    expect(calls).toHaveLength(1);
  });

  it('retries once with cache reload when the length is wrong, and succeeds if the reload is right', async () => {
    const calls: (RequestInit | undefined)[] = [];
    const sizes = [24, 16];
    const buf = await fetchTreeRecords('u', 16, async (_u, init) => (calls.push(init), respond(sizes.shift() as number)));
    expect(buf.byteLength).toBe(16);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.cache).toBe('reload');
  });

  it('fails with both byte counts when the reload is still wrong', async () => {
    await expect(fetchTreeRecords('u', 16, async () => respond(24))).rejects.toThrow(/24 bytes.*16 bytes/);
  });

  it('fails with the HTTP status', async () => {
    await expect(fetchTreeRecords('u', 16, async () => respond(0, false, 404))).rejects.toThrow(/HTTP 404/);
  });
});
