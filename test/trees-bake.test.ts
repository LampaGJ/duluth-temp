import { describe, expect, it } from 'vitest';
import { createTerrainFrame } from '../src/geo';
import { decodeTrees } from '../src/scene/trees';
import { terrariumMetres } from '../scripts/lib/terrarium.mjs';
import {
  DEFAULT_PARAMS,
  TREE_RECORD_BYTES,
  TREES_LAYOUT_VERSION,
  blockMean,
  blockSeed,
  bilinearHeight,
  greenness,
  isForest,
  keepProbability,
  mulberry32,
  packRgb565,
  packTrees,
  patchScale,
  qToScale,
  ringIndex,
  scaleToQ,
  treeForBlock,
  unpackRgb565,
  worldFrame,
} from '../scripts/lib/trees.mjs';

describe('greenness', () => {
  it('is (g - max(r, b)) / 255', () => {
    expect(greenness(60, 90, 50)).toBeCloseTo(30 / 255, 12);
    expect(greenness(90, 90, 50)).toBe(0);
    expect(greenness(10, 20, 100)).toBeCloseTo(-80 / 255, 12);
    expect(greenness(0, 255, 0)).toBe(1);
  });
});

describe('isForest', () => {
  it('is true at and above the threshold, false below', () => {
    expect(isForest(0.055, 0.055)).toBe(true);
    expect(isForest(0.0549, 0.055)).toBe(false);
    expect(isForest(0.2, 0.055)).toBe(true);
    expect(isForest(-0.1, 0.055)).toBe(false);
  });
});

describe('keepProbability and ringIndex', () => {
  it('thins by 0.9 per ring from a base of 0.85', () => {
    expect(keepProbability(0)).toBeCloseTo(0.85, 12);
    expect(keepProbability(1)).toBeCloseTo(0.85 * 0.9, 12);
    expect(keepProbability(4)).toBeCloseTo(0.85 * 0.9 ** 4, 12);
    expect(keepProbability(2, 1, 0.5)).toBe(0.25);
  });

  it('counts 5 km rings outward, 0 inside the first', () => {
    expect(ringIndex(0)).toBe(0);
    expect(ringIndex(4.99)).toBe(0);
    expect(ringIndex(5)).toBe(1);
    expect(ringIndex(12.4)).toBe(2);
    expect(ringIndex(-3)).toBe(0);
    expect(ringIndex(7, 2)).toBe(3);
  });
});

describe('patchScale', () => {
  const opts = { maxScale: 4, blendKm: 10 };

  it('is 1 at the rectangle edge, the maximum at and beyond the blend distance, and halfway at half of it', () => {
    expect(patchScale(0, opts)).toBe(1);
    expect(patchScale(10, opts)).toBe(4);
    expect(patchScale(25, opts)).toBe(4);
    expect(patchScale(5, opts)).toBeCloseTo(2.5, 12);
    expect(patchScale(2, { maxScale: 3, blendKm: 4 })).toBeCloseTo(2, 12);
  });

  it('is a smoothstep: it leaves the edge with no slope, so the first kilometre keeps almost its inner density', () => {
    // smoothstep(t) = t^2 (3 - 2t), t = d / blendKm
    expect(patchScale(1, opts)).toBeCloseTo(1 + 3 * (0.1 * 0.1 * (3 - 0.2)), 12);
    expect(patchScale(1, opts)).toBeLessThan(1.1);
    expect(patchScale(0.01, opts) - 1).toBeLessThan(0.001 * 3);
    expect(patchScale(9, opts)).toBeCloseTo(4 - 3 * (0.1 * 0.1 * (3 - 0.2)), 12);
  });

  it('is 1 for a distance below zero, and never falls as the distance grows', () => {
    expect(patchScale(-3, opts)).toBe(1);
    let falls = 0;
    let outOfRange = 0;
    let last = patchScale(0, opts);
    for (let k = 1; k <= 400; k++) {
      const g = patchScale(k * 0.05, opts);
      if (!(g >= last)) falls++;
      if (!(g >= 1 && g <= 4)) outOfRange++;
      last = g;
    }
    expect({ falls, outOfRange }).toEqual({ falls: 0, outOfRange: 0 });
  });

  it('refuses a maximum under 1 or a blend distance that is not positive', () => {
    expect(() => patchScale(1, { maxScale: 0.5, blendKm: 10 })).toThrow();
    expect(() => patchScale(1, { maxScale: 4, blendKm: 0 })).toThrow();
    expect(() => patchScale(Number.NaN, opts)).toThrow();
  });
});

describe('scaleToQ and qToScale', () => {
  it('map 1 to 0 and the maximum to 31, rounding to the nearest step', () => {
    expect(scaleToQ(1, 4)).toBe(0);
    expect(scaleToQ(4, 4)).toBe(31);
    expect(scaleToQ(2.5, 4)).toBe(Math.round(0.5 * 31));
    expect(scaleToQ(1 + 3 / 31 / 2 - 1e-9, 4)).toBe(0);
    expect(scaleToQ(1 + 3 / 31 / 2 + 1e-9, 4)).toBe(1);
    expect(scaleToQ(9, 4)).toBe(31);
  });

  it('the stored scale is 1 + q / 31 x (maxScale - 1), and every step survives the round trip', () => {
    expect(qToScale(0, 4)).toBe(1);
    expect(qToScale(31, 4)).toBe(4);
    expect(qToScale(15, 4)).toBeCloseTo(1 + (15 / 31) * 3, 12);
    let bad = 0;
    for (let q = 0; q <= 31; q++) if (scaleToQ(qToScale(q, 4), 4) !== q) bad++;
    expect(bad).toBe(0);
  });
});

describe('seeded random numbers', () => {
  const take = (f: () => number, n: number) => Array.from({ length: n }, f);

  it('the same seed gives the same stream, a different seed a different one', () => {
    expect(take(mulberry32(12), 20)).toEqual(take(mulberry32(12), 20));
    expect(take(mulberry32(12), 5)).not.toEqual(take(mulberry32(13), 5));
  });

  it('stays in [0, 1)', () => {
    for (const v of take(mulberry32(7), 1000)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('matches the pinned stream of the spiritmountain algorithm (seed 42)', () => {
    // First draws of the mulberry32 ported from spiritmountain's scripts/ingest/context-trees.ts (the standard seed-42 vector); pinned so a change is noticed.
    const [a, b, c] = take(mulberry32(42), 3) as [number, number, number];
    expect(a).toBeCloseTo(0.6011037519, 9);
    expect(b).toBeCloseTo(0.4482905590, 9);
    expect(c).toBeCloseTo(0.8524657935, 9);
  });

  it('blockSeed differs by block and by run seed, and is an unsigned 32-bit integer', () => {
    const s = blockSeed(10, 12);
    expect(blockSeed(10, 12)).toBe(s);
    expect(blockSeed(11, 12)).not.toBe(s);
    expect(blockSeed(10, 13)).not.toBe(s);
    expect(Number.isInteger(s) && s >= 0 && s < 2 ** 32).toBe(true);
  });
});

describe('treeForBlock', () => {
  const mean = { r: 60, g: 90, b: 50, greenness: 30 / 255 };
  const args = { blockIndex: 77, seed: 12, cx: 3.1, cz: -4.2, blockKm: 0.2, mean, keepP: 1, params: DEFAULT_PARAMS };

  it('is deterministic', () => {
    expect(treeForBlock(args)).toEqual(treeForBlock(args));
  });

  it('keeps a forest block with probability one, and drops it with probability zero', () => {
    expect(treeForBlock(args)).not.toBeNull();
    expect(treeForBlock({ ...args, keepP: 0 })).toBeNull();
  });

  it('returns null for a block below the greenness threshold', () => {
    expect(treeForBlock({ ...args, mean: { ...mean, greenness: 0.04 } })).toBeNull();
  });

  it('takes every random draw before any branch: the keep probability does not change the tree that is kept', () => {
    const a = treeForBlock(args);
    const b = treeForBlock({ ...args, keepP: 0.999999999 });
    expect(b).toEqual(a);
  });

  it('jitters within half a block of the centre', () => {
    for (let i = 0; i < 200; i++) {
      const t = treeForBlock({ ...args, blockIndex: i });
      expect(t).not.toBeNull();
      if (!t) continue;
      expect(Math.abs(t.x - args.cx)).toBeLessThanOrEqual(0.1 + 1e-12);
      expect(Math.abs(t.z - args.cz)).toBeLessThanOrEqual(0.1 + 1e-12);
    }
  });

  it('gives a height of 8 to 22 m that rises with greenness, a type 0 to 4 and a tint of 0.85 x the block colour', () => {
    const low = treeForBlock({ ...args, mean: { ...mean, greenness: DEFAULT_PARAMS.greenMin + 0.001 }, params: { ...DEFAULT_PARAMS, heightJitter: 0 } });
    const high = treeForBlock({ ...args, mean: { ...mean, greenness: 0.5 }, params: { ...DEFAULT_PARAMS, heightJitter: 0 } });
    expect(low?.heightM).toBe(8);
    expect(high?.heightM).toBe(22);
    const t = treeForBlock(args);
    expect(t?.type).toBeGreaterThanOrEqual(0);
    expect(t?.type).toBeLessThanOrEqual(4);
    expect([t?.r, t?.g, t?.b]).toEqual([Math.round(60 * 0.85), Math.round(90 * 0.85), Math.round(50 * 0.85)]);
  });

  it('is about 70 percent broadleaf (types 0 to 2) and uses all five types', () => {
    const counts = [0, 0, 0, 0, 0];
    const n = 5000;
    for (let i = 0; i < n; i++) {
      const t = treeForBlock({ ...args, blockIndex: i });
      if (t) counts[t.type] = (counts[t.type] as number) + 1;
    }
    const broadleaf = (counts[0] as number) + (counts[1] as number) + (counts[2] as number);
    expect(broadleaf / n).toBeGreaterThan(0.67);
    expect(broadleaf / n).toBeLessThan(0.73);
    for (const c of counts) expect(c).toBeGreaterThan(0);
  });
});

describe('RGB565', () => {
  it('packs 5-6-5 bits, red in the high bits', () => {
    expect(packRgb565(255, 0, 0)).toBe(0xf800);
    expect(packRgb565(0, 255, 0)).toBe(0x07e0);
    expect(packRgb565(0, 0, 255)).toBe(0x001f);
    expect(packRgb565(255, 255, 255)).toBe(0xffff);
    expect(packRgb565(0, 0, 0)).toBe(0);
  });

  it('unpacks by bit replication, so black stays 0 and white stays 255', () => {
    expect(unpackRgb565(0)).toEqual([0, 0, 0]);
    expect(unpackRgb565(0xffff)).toEqual([255, 255, 255]);
    expect(unpackRgb565(0xf800)).toEqual([255, 0, 0]);
    expect(unpackRgb565(0x0841)).toEqual([8, 8, 8]); // r5 = 1 -> 1 << 3 | 1 >> 2, g6 = 2 -> 2 << 2 | 2 >> 4, b5 = 1
  });

  it('every 16-bit value survives unpack then pack', () => {
    for (let v = 0; v <= 0xffff; v++) {
      const [r, g, b] = unpackRgb565(v) as [number, number, number];
      expect(packRgb565(r, g, b)).toBe(v);
    }
  });

  it('a colour comes back within half a step of each channel', () => {
    for (const [r, g, b] of [[51, 76, 42], [10, 200, 99], [255, 128, 1]] as const) {
      const out = unpackRgb565(packRgb565(r, g, b)) as [number, number, number];
      expect(Math.abs(out[0] - r)).toBeLessThanOrEqual(4);
      expect(Math.abs(out[1] - g)).toBeLessThanOrEqual(2);
      expect(Math.abs(out[2] - b)).toBeLessThanOrEqual(4);
    }
  });

  it('refuses a channel that is not a byte', () => {
    expect(() => packRgb565(256, 0, 0)).toThrow();
    expect(() => packRgb565(0, -1, 0)).toThrow();
    expect(() => packRgb565(0, 0, 1.5)).toThrow();
  });
});

describe('record pack and unpack', () => {
  it('is 8 bytes per tree', () => {
    expect(TREE_RECORD_BYTES).toBe(8);
    expect(packTrees([]).byteLength).toBe(0);
    expect(packTrees([{ fx: 0, fy: 0, heightM: 8, type: 0, r: 0, g: 0, b: 0 }]).byteLength).toBe(8);
  });

  it('round-trips through the page decoder (the colour to RGB565 precision)', () => {
    const trees = [
      { fx: 0, fy: 1, heightM: 8, type: 0, r: 0, g: 0, b: 0 },
      { fx: 1, fy: 0, heightM: 22, type: 4, r: 255, g: 255, b: 255 },
      { fx: 0.123456, fy: 0.654321, heightM: 15, type: 3, r: 51, g: 76, b: 42 },
    ];
    const bytes = packTrees(trees);
    const out = decodeTrees(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, trees.length);
    expect(out.count).toBe(3);
    trees.forEach((t, i) => {
      expect(out.x[i]).toBe(Math.round(t.fx * 65535));
      expect(out.y[i]).toBe(Math.round(t.fy * 65535));
      expect(out.heightM[i]).toBe(t.heightM);
      expect(out.type[i]).toBe(t.type);
      expect([out.rgb[i * 3], out.rgb[i * 3 + 1], out.rgb[i * 3 + 2]]).toEqual(unpackRgb565(packRgb565(t.r, t.g, t.b)));
    });
  });

  it('writes little-endian u16 positions, then height, type and a little-endian RGB565 colour', () => {
    const bytes = packTrees([{ fx: 0x1234 / 65535, fy: 0xabcd / 65535, heightM: 9, type: 2, r: 255, g: 0, b: 0 }]);
    expect(Array.from(bytes)).toEqual([0x34, 0x12, 0xcd, 0xab, 9, 2, 0x00, 0xf8]);
  });

  it('refuses a value that does not fit its field', () => {
    expect(() => packTrees([{ fx: 1.2, fy: 0, heightM: 8, type: 0, r: 0, g: 0, b: 0 }])).toThrow();
    expect(() => packTrees([{ fx: 0, fy: 0, heightM: 300, type: 0, r: 0, g: 0, b: 0 }])).toThrow();
    expect(() => packTrees([{ fx: 0, fy: 0, heightM: 8, type: 5, r: 0, g: 0, b: 0 }])).toThrow();
    expect(() => packTrees([{ fx: 0, fy: 0, heightM: 8, type: 0, r: 256, g: 0, b: 0 }])).toThrow();
  });
});

describe('record layout version 3: type and scaleQ share byte 5', () => {
  const tree = (type: number, scaleQ?: number) => ({ fx: 0.25, fy: 0.75, heightM: 12, type, r: 51, g: 76, b: 42, ...(scaleQ === undefined ? {} : { scaleQ }) });

  it('is layout version 3 with 8-byte records', () => {
    expect(TREES_LAYOUT_VERSION).toBe(3);
    expect(TREE_RECORD_BYTES).toBe(8);
  });

  it('puts the type in the low 3 bits and scaleQ in the high 5 bits, and the page decoder reads both back (5 types x scaleQ 0, 1, 15, 31)', () => {
    let wrongByte = 0;
    let wrongType = 0;
    let wrongQ = 0;
    let cases = 0;
    for (let type = 0; type < 5; type++) {
      for (const q of [0, 1, 15, 31]) {
        const bytes = packTrees([tree(type, q)]);
        cases++;
        if (bytes[5] !== (type | (q << 3))) wrongByte++;
        const out = decodeTrees(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, 1);
        if (out.type[0] !== type) wrongType++;
        if (out.scaleQ[0] !== q) wrongQ++;
      }
    }
    expect({ cases, wrongByte, wrongType, wrongQ }).toEqual({ cases: 20, wrongByte: 0, wrongType: 0, wrongQ: 0 });
  });

  it('a tree without a scaleQ is an inner tree: scaleQ 0, byte 5 is the plain type', () => {
    expect(packTrees([tree(3)])[5]).toBe(3);
  });

  it('refuses a type of 5 or more and a scaleQ that is not an integer 0 to 31', () => {
    for (const type of [5, 6, 7, 8, -1, 1.5]) expect(() => packTrees([tree(type, 0)])).toThrow();
    for (const q of [32, -1, 0.5, Number.NaN]) expect(() => packTrees([tree(0, q)])).toThrow();
  });
});

describe('treeForBlock from lidar canopy', () => {
  const mean = { r: 60, g: 90, b: 50, greenness: 30 / 255 };
  const grey = { r: 90, g: 90, b: 90, greenness: 0 };
  const lidar = (cover: number, heightM = 18, hasAnswer = true) => ({ cells: 4, answered: hasAnswer ? 4 : 1, hasAnswer, cover, heightM });
  const base = { blockIndex: 5, seed: 12, cx: 1, cz: 2, blockKm: 0.104, mean, keepP: 0.85, params: DEFAULT_PARAMS };
  const share = (over: Record<string, unknown>, n = 6000) => {
    let kept = 0;
    for (let i = 0; i < n; i++) if (treeForBlock({ ...base, blockIndex: i, ...over } as never)) kept++;
    return kept / n;
  };

  it('keeps a block with probability equal to its cover', () => {
    expect(share({ canopy: lidar(0.5) })).toBeGreaterThan(0.47);
    expect(share({ canopy: lidar(0.5) })).toBeLessThan(0.53);
    expect(share({ canopy: lidar(0.9) })).toBeGreaterThan(0.87);
    expect(share({ canopy: lidar(1) })).toBe(1);
  });

  it('outside the inner map the cover is scaled by the ring share (0.9 per ring)', () => {
    const f = share({ canopy: lidar(1), ringScale: 0.9 ** 3 });
    expect(f).toBeGreaterThan(0.9 ** 3 - 0.03);
    expect(f).toBeLessThan(0.9 ** 3 + 0.03);
  });

  it('a patch of scale g divides the keep probability by g squared, on the lidar path and on the photo path', () => {
    for (const g of [1, 2, 4]) {
      const lidarShare = share({ canopy: lidar(1), patchScale: g });
      expect(lidarShare).toBeGreaterThan(1 / (g * g) - 0.03);
      expect(lidarShare).toBeLessThan(1 / (g * g) + 0.03);
      const photoShare = share({ keepP: 1, patchScale: g });
      expect(photoShare).toBeGreaterThan(1 / (g * g) - 0.03);
      expect(photoShare).toBeLessThan(1 / (g * g) + 0.03);
    }
    // cover x ring share / g^2
    const both = share({ canopy: lidar(0.8), ringScale: 0.9, patchScale: 2 });
    expect(both).toBeGreaterThan((0.8 * 0.9) / 4 - 0.025);
    expect(both).toBeLessThan((0.8 * 0.9) / 4 + 0.025);
  });

  it('without a patch scale the rule is unchanged (scale 1), and the draws stay the same at any scale', () => {
    expect(share({ canopy: lidar(0.5) })).toBe(share({ canopy: lidar(0.5), patchScale: 1 }));
    const a = treeForBlock({ ...base, canopy: lidar(1) } as never);
    const b = treeForBlock({ ...base, canopy: lidar(1), patchScale: 1.0000001 } as never);
    expect(b?.type).toBe(a?.type);
    expect(b?.x).toBe(a?.x);
    expect(b?.heightM).toBe(a?.heightM);
  });

  it('places no tree where the cover is under 0.08, however green the photo is', () => {
    expect(DEFAULT_PARAMS.coverMin).toBe(0.08);
    expect(share({ canopy: lidar(0.079) })).toBe(0);
    expect(share({ canopy: lidar(0.08) })).toBeGreaterThan(0);
  });

  it('lidar wins over the photo: grey photo with cover gets trees, green photo without cover does not', () => {
    expect(share({ canopy: lidar(1), mean: grey })).toBe(1);
    expect(share({ canopy: lidar(0.02), mean })).toBe(0);
  });

  it('takes the tree height from the lidar, clamped to 4..35 m, with the 10 percent jitter', () => {
    const noJitter = { ...DEFAULT_PARAMS, heightJitter: 0 };
    const h = (m: number) => treeForBlock({ ...base, params: noJitter, canopy: lidar(1, m) } as never)?.heightM;
    expect(h(21)).toBe(21);
    expect(h(2)).toBe(4);
    expect(h(80)).toBe(35);
    for (let i = 0; i < 300; i++) {
      const t = treeForBlock({ ...base, blockIndex: i, canopy: lidar(1, 20) } as never);
      expect(t?.heightM).toBeGreaterThanOrEqual(18);
      expect(t?.heightM).toBeLessThanOrEqual(22);
    }
  });

  it('falls back to the greenness rule when fewer than half the cells answer, and says so', () => {
    const fb = treeForBlock({ ...base, canopy: lidar(1, 30, false) } as never);
    expect(fb?.source).toBe('fallback');
    expect(fb?.heightM).toBeGreaterThanOrEqual(8);
    expect(fb?.heightM).toBeLessThanOrEqual(22);
    expect(treeForBlock({ ...base, mean: grey, canopy: lidar(1, 30, false) } as never)).toBeNull();
    expect(treeForBlock({ ...base, canopy: lidar(0.5) } as never)?.source ?? 'lidar').toBe('lidar');
  });

  it('is the old greenness rule, source fallback, when no canopy is given', () => {
    expect(treeForBlock(base)?.source).toBe('fallback');
  });

  it('takes every random draw before any branch: the same block keeps the same type and position at any cover', () => {
    const a = treeForBlock({ ...base, canopy: lidar(1) } as never);
    const b = treeForBlock({ ...base, canopy: lidar(0.999999) } as never);
    expect(b?.type).toBe(a?.type);
    expect(b?.x).toBe(a?.x);
    expect(b?.z).toBe(a?.z);
  });
});

describe('blockMean', () => {
  // A 4 x 2 image: left half forest green, right half grey, one black no-data pixel at (3, 1).
  const px = (r: number, g: number, b: number) => [r, g, b, 255];
  const data = new Uint8Array([
    ...px(40, 80, 40), ...px(40, 80, 40), ...px(90, 90, 90), ...px(90, 90, 90),
    ...px(40, 80, 40), ...px(40, 80, 40), ...px(90, 90, 90), ...px(0, 0, 0),
  ]);
  const img = { width: 4, height: 2, data };

  it('averages the pixels under the block and reports greenness', () => {
    const m = blockMean(img, 0, 0, 2, 2);
    expect(m).not.toBeNull();
    expect(m?.r).toBeCloseTo(40, 9);
    expect(m?.g).toBeCloseTo(80, 9);
    expect(m?.greenness).toBeCloseTo(40 / 255, 9);
    expect(m?.nodataShare).toBe(0);
  });

  it('weights partly covered pixels by the covered area', () => {
    const m = blockMean(img, 1.5, 0, 2.5, 1);
    // half of pixel 1 (green) and half of pixel 2 (grey)
    expect(m?.g).toBeCloseTo((80 + 90) / 2, 9);
  });

  it('leaves black no-data pixels out of the mean and reports their share', () => {
    const m = blockMean(img, 2, 0, 4, 2);
    expect(m?.nodataShare).toBeCloseTo(0.25, 9);
    expect(m?.r).toBeCloseTo(90, 9);
  });

  it('is null when the block lies outside the image', () => {
    expect(blockMean(img, 10, 10, 12, 12)).toBeNull();
  });
});

describe('terrain helpers shared with the page', () => {
  it('decodes Terrarium bytes as R*256 + G + B/256 - 32768', () => {
    expect(terrariumMetres(128, 0, 0)).toBe(0);
    expect(terrariumMetres(128, 183, 128)).toBeCloseTo(183.5, 9);
  });

  const meta = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 6, height: 5, bounds: { west: 0, east: 0, south: 0, north: 0 }, waterLevelM: null };
  const heights = Float32Array.from({ length: 30 }, (_, k) => 100 + (k % 6) * 7 + Math.floor(k / 6) * 13 + (k % 4));

  it('bilinearHeight agrees with the page frame elevationAt', () => {
    const frame = createTerrainFrame(meta, heights);
    for (const [x, z] of [[0.01, 0.02], [-0.07, 0.05], [0.1, -0.08]] as const) {
      const ll = frame.worldToLonLat(x, z);
      const want = frame.elevationAt(ll.lon, ll.lat) as number;
      const got = bilinearHeight(heights, meta.width, meta.height, x / frame.kmPerPx + meta.width / 2, z / frame.kmPerPx + meta.height / 2);
      expect(got).toBeCloseTo(want, 4);
    }
  });

  it('worldFrame matches createTerrainFrame for km per pixel and for world positions', () => {
    const frame = createTerrainFrame(meta, heights);
    const mine = worldFrame(meta);
    expect(mine.kmPerPx).toBeCloseTo(frame.kmPerPx, 12);
    const w = mine.pxToWorld(meta.originPx.x + 2.5, meta.originPx.y + 1.5);
    const f = frame.sampleToWorld(2, 1);
    expect(w.x).toBeCloseTo(f.x, 9);
    expect(w.z).toBeCloseTo(f.z, 9);
    const back = mine.worldToPx(w.x, w.z);
    expect(back.x).toBeCloseTo(meta.originPx.x + 2.5, 6);
    expect(back.y).toBeCloseTo(meta.originPx.y + 1.5, 6);
  });
});
