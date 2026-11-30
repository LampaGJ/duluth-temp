import { describe, expect, it } from 'vitest';
import { structureExaggeration } from '../src/scene/structures';
import {
  COARSEST_PATCH_KM,
  FINEST_PATCH_KM,
  MAX_SELECTED_TILES,
  OccupancyMask,
  REFERENCE_PATCH_KM,
  TILE_CAPACITY,
  TILE_PATCHES,
  TREE_BLOCKS,
  TREE_BUDGET,
  TREE_LEVELS,
  CoverIndex,
  buildExclusionMask,
  generateTile,
  hash4,
  patchKm,
  planTileUpdate,
  selectTiles,
  tileId,
  tileKm,
  treeCrownKm,
  treeSizeKm,
  type TileKey,
  type TreeSource,
  type TreeView,
} from '../src/scene/treePlacement';

const everywhere = { radiusKm: 60, hasCover: () => true };

const view = (over: Partial<TreeView> = {}): TreeView => ({
  x: 0,
  y: 3,
  z: 6,
  groundY: 1,
  pxPerRad: 1236,
  exaggeration: 5,
  fadeCull: true,
  visible: () => true,
  ...over,
});

/** A source with full cover everywhere inside `radiusKm`, flat ground and level-ground shade. */
const fullSource = (over: Partial<TreeSource> = {}): TreeSource => ({
  radiusKm: 60,
  boxHalfKm: 80,
  canopy: (_x, _z, out) => {
    out[0] = 1;
    out[1] = 15;
  },
  groundM: () => 300,
  shade: () => 0.7,
  excluded: () => false,
  ...over,
});

const differences = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let d = Math.abs(a.length - b.length);
  for (let k = 0; k < Math.min(a.length, b.length); k++) if (a[k] !== b[k]) d++;
  return d;
};

const slots = () => ({ pos: new Uint16Array(TILE_CAPACITY * 4 * 2), info: new Uint8Array(TILE_CAPACITY * 4 * 2) });

describe('patch levels', () => {
  it('halve from the coarsest patch down to 13 m, with 104, 52, 26 and 13 m among them', () => {
    const sizes = Array.from({ length: TREE_LEVELS }, (_, l) => Math.round(patchKm(l) * 1000));
    expect(sizes).toEqual([832, 416, 208, 104, 52, 26, 13]);
    expect(patchKm(TREE_LEVELS - 1)).toBeCloseTo(FINEST_PATCH_KM, 9);
    expect(patchKm(0)).toBe(COARSEST_PATCH_KM);
    expect(REFERENCE_PATCH_KM).toBeCloseTo(0.104, 9);
    expect(tileKm(3)).toBeCloseTo(0.104 * TILE_PATCHES, 9);
    expect(TILE_CAPACITY).toBe(TILE_PATCHES * TILE_PATCHES);
  });
});

describe('the sprite budget', () => {
  it('is one constant of about 300,000 slots, a whole number of tile blocks', () => {
    expect(TREE_BUDGET).toBe(TREE_BLOCKS * TILE_CAPACITY);
    expect(TREE_BUDGET).toBeGreaterThan(250_000);
    expect(TREE_BUDGET).toBeLessThanOrEqual(310_000);
    expect(MAX_SELECTED_TILES).toBeLessThan(TREE_BLOCKS);
  });

  it('holds for every view: the selected tiles never need more slots than the budget', () => {
    let over = 0;
    let most = 0;
    for (let k = 0; k < 400; k++) {
      const a = hash4(k, 1, 2, 3) * Math.PI * 2;
      const r = hash4(k, 4, 5, 6) * 50;
      const h = 0.05 + hash4(k, 7, 8, 9) ** 3 * 60;
      const tiles = selectTiles(view({ x: Math.cos(a) * r, z: Math.sin(a) * r, y: 0.3 + h, groundY: 0.3, fadeCull: k % 2 === 0 }), everywhere);
      most = Math.max(most, tiles.length);
      if (tiles.length > MAX_SELECTED_TILES) over++;
    }
    expect(over).toBe(0);
    expect(most * TILE_CAPACITY).toBeLessThanOrEqual(TREE_BUDGET);
  });

  it('a smaller tile limit is obeyed too', () => {
    const tiles = selectTiles(view({ y: 1.05 }), everywhere, 20);
    expect(tiles.length).toBeLessThanOrEqual(20);
    expect(tiles.length).toBeGreaterThan(4);
  });
});

describe('level of detail', () => {
  it('uses the 13 m patch right under a low camera and coarser patches farther out', () => {
    const tiles = selectTiles(view({ x: 0, z: 0, y: 1.4, groundY: 1 }), everywhere);
    const near = tiles.filter((t) => {
      const s = tileKm(t.level);
      return t.i * s <= 0 && (t.i + 1) * s > 0 && t.j * s <= 0 && (t.j + 1) * s > 0;
    });
    expect(near.map((t) => t.level)).toEqual([TREE_LEVELS - 1]);
    const levels = new Set(tiles.map((t) => t.level));
    expect(levels.size).toBeGreaterThan(2);
  });

  it('a high camera gets no 13 m patches', () => {
    const tiles = selectTiles(view({ y: 40, groundY: 0.3 }), everywhere);
    expect(tiles.some((t) => t.level === TREE_LEVELS - 1)).toBe(false);
  });

  it('with the fade on, ground so far that a tall tree is under the fade size gets no tiles', () => {
    const tiles = selectTiles(view({ x: 0, z: 0, y: 1.3, groundY: 1, fadeCull: true }), everywhere);
    let far = 0;
    for (const t of tiles) {
      const s = tileKm(t.level);
      const dx = Math.max(t.i * s - 0, 0, 0 - (t.i + 1) * s);
      const dz = Math.max(t.j * s - 0, 0, 0 - (t.j + 1) * s);
      if (Math.hypot(dx, dz) > 45) far++;
    }
    expect(far).toBe(0);
  });

  it('skips tiles that the view does not see, that have no cover, or that lie outside the disc', () => {
    const none = selectTiles(view({ visible: () => false }), everywhere);
    expect(none).toEqual([]);
    const bare = selectTiles(view(), { radiusKm: 60, hasCover: () => false });
    expect(bare).toEqual([]);
    const tiles = selectTiles(view({ y: 30, fadeCull: false }), { radiusKm: 10, hasCover: () => true });
    let outside = 0;
    for (const t of tiles) {
      const s = tileKm(t.level);
      const dx = Math.max(t.i * s, 0, -(t.i + 1) * s);
      const dz = Math.max(t.j * s, 0, -(t.j + 1) * s);
      if (Math.hypot(dx, dz) > 10) outside++;
    }
    expect(outside).toBe(0);
  });

  it('never returns two tiles that overlap', () => {
    const tiles = selectTiles(view({ y: 1.3 }), everywhere);
    let overlaps = 0;
    const ids = new Set(tiles.map(tileId));
    for (const t of tiles) {
      for (let l = t.level - 1; l >= 0; l--) {
        const k = 2 ** (t.level - l);
        if (ids.has(tileId({ level: l, i: Math.floor(t.i / k), j: Math.floor(t.j / k) }))) overlaps++;
      }
    }
    expect(overlaps).toBe(0);
  });
});

describe('placement', () => {
  const tile: TileKey = { level: 6, i: 3, j: -2 };

  it('is the same every time for the same patch, and differs for another tile', () => {
    const a = slots();
    const b = slots();
    const na = generateTile(tile, fullSource(), a, 0);
    const nb = generateTile(tile, fullSource(), b, 1);
    expect(na).toBe(nb);
    expect(differences(a.pos.subarray(0, TILE_CAPACITY * 4), b.pos.subarray(TILE_CAPACITY * 4))).toBe(0);
    const c = slots();
    generateTile({ level: 6, i: 4, j: -2 }, fullSource(), c, 0);
    expect(differences(a.pos.subarray(0, TILE_CAPACITY * 4), c.pos.subarray(0, TILE_CAPACITY * 4))).toBeGreaterThan(0);
  });

  it('puts one tree in every patch where cover is full, each inside its own patch', () => {
    const s = slots();
    const n = generateTile(tile, fullSource(), s, 0);
    expect(n).toBe(TILE_CAPACITY);
    const p = patchKm(tile.level);
    let outside = 0;
    for (let k = 0; k < TILE_CAPACITY; k++) {
      const x = ((s.pos[k * 4] as number) / 65535) * 160 - 80;
      const z = ((s.pos[k * 4 + 1] as number) / 65535) * 160 - 80;
      const pi = tile.i * TILE_PATCHES + (k % TILE_PATCHES);
      const pj = tile.j * TILE_PATCHES + Math.floor(k / TILE_PATCHES);
      const tol = 0.003; // the 16-bit position step over the 160 km box is 2.4 m
      if (x < pi * p - tol || x > (pi + 1) * p + tol || z < pj * p - tol || z > (pj + 1) * p + tol) outside++;
    }
    expect(outside).toBe(0);
  });

  it('keeps about the cover share of patches, and none where cover is 0', () => {
    const half = slots();
    const n = generateTile(tile, fullSource({ canopy: (_x, _z, o) => ((o[0] = 0.5), (o[1] = 12)) }), half, 0);
    expect(n).toBeGreaterThan(TILE_CAPACITY * 0.42);
    expect(n).toBeLessThan(TILE_CAPACITY * 0.58);
    expect(generateTile(tile, fullSource({ canopy: (_x, _z, o) => ((o[0] = 0), (o[1] = 0)) }), slots(), 0)).toBe(0);
  });

  it('places no tree where the exclusion mask is set or outside the disc, and leaves the unused slots empty', () => {
    const s = slots();
    s.pos.fill(7);
    const n = generateTile(tile, fullSource({ excluded: (x) => x < tile.i * tileKm(6) + tileKm(6) / 2 }), s, 0);
    expect(n).toBeGreaterThan(TILE_CAPACITY * 0.4);
    expect(n).toBeLessThan(TILE_CAPACITY * 0.6);
    let dirty = 0;
    for (let k = n; k < TILE_CAPACITY; k++) if ((s.pos[k * 4 + 3] as number) !== 0) dirty++;
    expect(dirty).toBe(0);
    expect(generateTile(tile, fullSource({ radiusKm: 0.01 }), slots(), 0)).toBe(0);
  });

  it('stores the ground height, the tree height and type, the shade and the level', () => {
    const s = slots();
    generateTile(tile, fullSource({ shade: () => 0.4 }), s, 0);
    expect((s.pos[2] as number) / 32 - 100).toBeCloseTo(300, 1);
    const hm = (s.pos[3] as number) % 256;
    const type = Math.floor((s.pos[3] as number) / 256);
    expect(hm).toBe(15);
    expect(type).toBeGreaterThanOrEqual(0);
    expect(type).toBeLessThan(5);
    expect(s.info[0]).toBe(Math.round(0.4 * 255));
    expect(s.info[1]).toBe(6);
  });

  it('hash4 is in [0, 1) and spreads', () => {
    let bad = 0;
    let sum = 0;
    for (let k = 0; k < 10000; k++) {
      const h = hash4(k, -k, 3, 9);
      if (!(h >= 0 && h < 1)) bad++;
      sum += h;
    }
    expect(bad).toBe(0);
    expect(sum / 10000).toBeGreaterThan(0.48);
    expect(sum / 10000).toBeLessThan(0.52);
  });
});

describe('the size rule', () => {
  it('at the 13 m patch a tree is its real size times the structure exaggeration', () => {
    for (const exag of [1, 5, 10]) {
      expect(treeSizeKm(15, exag, FINEST_PATCH_KM, 0.8)).toBeCloseTo((15 / 1000) * structureExaggeration(exag), 9);
    }
  });

  it('at the 104 m patch it is the larger-than-life patch rule (heightM x 2.1 x exaggeration x patch / 0.2 km)', () => {
    expect(treeSizeKm(13, 5, 0.104, 0.8)).toBeCloseTo(0.013 * 2.1 * 5 * (0.104 / 0.2), 9);
  });

  it('never shrinks as the patch grows, and has no jump between levels', () => {
    let shrink = 0;
    let jump = 0;
    let prev = treeSizeKm(13, 5, FINEST_PATCH_KM, 0.8);
    for (let p = FINEST_PATCH_KM; p <= COARSEST_PATCH_KM; p *= 1.01) {
      const s = treeSizeKm(13, 5, p, 0.8);
      if (s < prev - 1e-12) shrink++;
      if (s > prev * 1.05) jump++;
      prev = s;
    }
    expect(shrink).toBe(0);
    expect(jump).toBe(0);
  });

  it('a close tree is far smaller than an office block (60 m at 5x becomes 180 m; a 15 m tree stays under 50 m)', () => {
    expect(treeSizeKm(15, 5, FINEST_PATCH_KM, 0.8)).toBeLessThan(0.05);
  });

  it('a close crown is the real crown times the square root of the structure exaggeration, so it fits about its patch', () => {
    expect(treeCrownKm(15, 5, FINEST_PATCH_KM, 0.8)).toBeCloseTo(0.015 * 0.8 * Math.sqrt(3), 9);
    expect(treeCrownKm(15, 1, FINEST_PATCH_KM, 0.8)).toBeCloseTo(0.012, 9);
    expect(treeCrownKm(13, 5, FINEST_PATCH_KM, 0.8)).toBeLessThan(2 * FINEST_PATCH_KM);
  });

  it('from the coarse rule up the crown is ratio times the height, and the crown never shrinks as the patch grows', () => {
    expect(treeCrownKm(13, 5, 0.104, 0.8)).toBeCloseTo(treeSizeKm(13, 5, 0.104, 0.8) * 0.8, 9);
    let shrink = 0;
    let prev = 0;
    for (let p = FINEST_PATCH_KM; p <= COARSEST_PATCH_KM; p *= 1.01) {
      const c = treeCrownKm(13, 5, p, 0.8);
      if (c < prev - 1e-12) shrink++;
      prev = c;
    }
    expect(shrink).toBe(0);
  });

  it('a coarse canopy never passes its patch width, unless the real tree alone is wider', () => {
    expect(treeSizeKm(35, 5, 0.208, 1.1) * 1.1).toBeCloseTo(0.208, 9);
    expect(treeSizeKm(35, 10, 0.208, 1.1)).toBeCloseTo((35 / 1000) * structureExaggeration(10), 9);
  });
});

describe('the exclusion mask', () => {
  it('marks a rotated rectangle and leaves the ground around it', () => {
    const m = new OccupancyMask(-1, -1, 2, 2, 0.004);
    m.fillRect(0, 0, 0.1, 0.02, 30, 0);
    expect(m.has(0, 0)).toBe(true);
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    expect(m.has(0.045 * c, 0.045 * s)).toBe(true); // along the long axis, clockwise from east (z is south)
    expect(m.has(0.045 * c, -0.045 * s)).toBe(false);
    expect(m.has(0, 0.05)).toBe(false);
    expect(m.has(5, 5)).toBe(false);
  });

  it('fills a polygon and a thick line', () => {
    const m = new OccupancyMask(-1, -1, 2, 2, 0.004);
    m.fillPolygon([0, 0, 0.2, 0, 0.2, 0.1, 0, 0.1]);
    expect(m.has(0.1, 0.05)).toBe(true);
    expect(m.has(0.25, 0.05)).toBe(false);
    m.fillLine([-0.5, -0.5, -0.3, -0.5], 0.05);
    expect(m.has(-0.4, -0.48)).toBe(true);
    expect(m.has(-0.4, -0.44)).toBe(false);
    expect(m.has(-0.2, -0.5)).toBe(false);
  });

  it('is built from building rectangles and airport rings and lines given in inner-grid pixels', () => {
    // a 100 x 80 px grid of 50 m pixels; the world origin is pixel (50, 40)
    const m = buildExclusionMask({
      kmPerPx: 0.05,
      width: 100,
      height: 80,
      buildings: { count: 1, x: Float32Array.of(50), y: Float32Array.of(40), widthM: Float32Array.of(40), depthM: Float32Array.of(20), angleDeg: Float32Array.of(0) },
      airports: { quantum: 64, rings: [[60 * 64, 40 * 64, 62 * 64, 40 * 64, 62 * 64, 42 * 64, 60 * 64, 42 * 64]], lines: [{ points: [0, 10 * 64, 100 * 64, 10 * 64], widthM: 45 }] },
    });
    expect(m.has(0, 0)).toBe(true);
    expect(m.has(0.018, 0)).toBe(true);
    expect(m.has(0, 0.03)).toBe(false);
    expect(m.has(0.55, 0.05)).toBe(true); // inside the ring (pixels 60..62, 40..42)
    expect(m.has(0.65, 0.05)).toBe(false);
    expect(m.has(1, -1.5)).toBe(true); // on the runway (pixel row 10 is 1.5 km north)
    expect(m.has(1, -1.6)).toBe(false);
  });

  it('stores one bit per cell', () => {
    const m = new OccupancyMask(0, 0, 8, 8, 0.008);
    expect(m.bytes).toBe(Math.ceil((1000 * 1000) / 8));
  });
});

describe('the cover index', () => {
  it('answers whether any cover is in a rectangle', () => {
    const idx = new CoverIndex(-10, 10, 0.416);
    idx.mark(2, 3);
    expect(idx.any(1.9, 2.9, 2.1, 3.1)).toBe(true);
    expect(idx.any(-5, -5, 1, 1)).toBe(false);
    expect(idx.any(-20, -20, 20, 20)).toBe(true);
    idx.finish();
    expect(idx.any(1.9, 2.9, 2.1, 3.1)).toBe(true);
    expect(idx.any(-5, -5, 1, 1)).toBe(false);
  });
});

describe('planTileUpdate', () => {
  const a: TileKey = { level: 2, i: 0, j: 0 };
  const kids: TileKey[] = [
    { level: 3, i: 0, j: 0 },
    { level: 3, i: 1, j: 0 },
    { level: 3, i: 0, j: 1 },
    { level: 3, i: 1, j: 1 },
  ];

  it('adds at most the per-update number of new tiles, nearest first (in the order given)', () => {
    const want = Array.from({ length: 20 }, (_, i) => ({ level: 3, i, j: 40 }));
    const plan = planTileUpdate(want, new Set(), 100, 6);
    expect(plan.add.map(tileId)).toEqual(want.slice(0, 6).map(tileId));
    expect(plan.drop).toEqual([]);
  });

  it('keeps a parent until all of its children are shown, then drops it', () => {
    const shown = new Set([tileId(a), tileId(kids[0] as TileKey)]);
    expect(planTileUpdate(kids, shown, 100, 8).drop).toEqual([]);
    const all = new Set([tileId(a), ...kids.map(tileId)]);
    expect(planTileUpdate(kids, all, 100, 8).drop).toEqual([tileId(a)]);
  });

  it('keeps children until their parent is shown', () => {
    const shown = new Set(kids.map(tileId));
    expect(planTileUpdate([a], shown, 100, 8).drop).toEqual([]);
    shown.add(tileId(a));
    expect(planTileUpdate([a], shown, 100, 8).drop.sort()).toEqual(kids.map(tileId).sort());
  });

  it('drops a tile no wanted tile overlaps at once', () => {
    const plan = planTileUpdate([a], new Set(['3/50/50']), 100, 8);
    expect(plan.drop).toEqual(['3/50/50']);
  });

  it('with no free block, frees blocks from unwanted tiles before adding', () => {
    const shown = new Set(kids.map(tileId));
    const plan = planTileUpdate([a], shown, 0, 8);
    expect(plan.add.map(tileId)).toEqual([tileId(a)]);
    expect(plan.drop.length).toBe(1);
  });
});
