/**
 * The rules of the generated tree cover, pure (typed arrays in, typed arrays out; no three.js, no DOM). `trees.ts` only draws.
 *
 * The page makes its tree sprites itself from the lidar canopy map it already loads for the ground's forest (red = cover, green =
 * canopy height). The ground is cut into square patches on a fixed world grid; at level `l` a patch is `patchKm(l)` wide, from
 * 832 m (level 0) halving down to 13 m (level 6). Each patch holds at most one tree: its position inside the patch, whether it
 * stands (kept when a hash is below the cover there), its type and its variety all come from a hash of the patch's level and grid
 * indices, so the same patch always has the same tree. No clock and no random source are read.
 *
 * Patches come in square tiles of `TILE_PATCHES` x `TILE_PATCHES`. A quadtree over the tiles picks, for the camera, the finest
 * level near it and coarser levels farther away (`selectTiles`): a tile is split while its patch is more than `SPLIT_PX` pixels
 * wide on screen, nearest first, until the tile limit is reached. Every tile owns one block of `TILE_CAPACITY` slots in one
 * fixed buffer of `TREE_BUDGET` slots, so the sprite budget holds at every zoom and view. `planTileUpdate` says which tiles to
 * build and which to drop on one update, a bounded number at a time, and keeps a tile on screen until the tiles that replace it
 * are built, so moving the camera leaves no hole.
 *
 * Trees never stand inside a building or an airport building, runway, taxiway or apron: `OccupancyMask` is a one-bit grid of
 * those footprints, built once.
 */

import { SPRITE_FADE_TO_PX } from './forest';
import { structureExaggeration } from './structures';

// ---- levels and tiles ---------------------------------------------------------------------------------

/** Number of patch levels: 832, 416, 208, 104, 52, 26 and 13 m. */
export const TREE_LEVELS = 7;
/** The patch side at level 0, km. */
export const COARSEST_PATCH_KM = 0.832;

/** The patch side at a level, km. */
export function patchKm(level: number): number {
  return COARSEST_PATCH_KM / 2 ** level;
}

/** The finest patch (level 6, 13 m): about one crown. */
export const FINEST_PATCH_KM = patchKm(TREE_LEVELS - 1);
/** The patch the screen-size fade is judged at (level 3, 104 m), the block of the old baked tree file. */
export const REFERENCE_PATCH_KM = patchKm(3);

/** Patches along one side of a tile. */
export const TILE_PATCHES = 32;
/** Slots per tile: one per patch. */
export const TILE_CAPACITY = TILE_PATCHES * TILE_PATCHES;

/** The tile side at a level, km. */
export function tileKm(level: number): number {
  return patchKm(level) * TILE_PATCHES;
}

/** Blocks in the sprite buffer, one tile each. */
export const TREE_BLOCKS = 288;
/** The sprite budget: the fixed number of sprite slots in the one buffer (294,912). No view ever draws more. */
export const TREE_BUDGET = TREE_BLOCKS * TILE_CAPACITY;
/** Blocks kept free for a change of view, so the tiles being replaced can stay until their replacements are built. */
export const TILE_RESERVE = 48;
/** The most tiles one view selects. */
export const MAX_SELECTED_TILES = TREE_BLOCKS - TILE_RESERVE;
/** A tile is split while its patch is wider than this on screen (CSS pixels at its nearest point). */
export const SPLIT_PX = 10;
/** Tiles built per update (one update per rendered frame while work is left). About 0.2 ms each. */
export const TILES_PER_UPDATE = 6;
/** The tree height used to cull ground too far for any tree to pass the fade: a tall lidar tree, m. */
export const TALL_TREE_M = 30;

export interface TileKey {
  level: number;
  /** Tile column: the tile covers world x from `i x tileKm(level)` to the next tile. */
  i: number;
  /** Tile row (z, south). */
  j: number;
}

export const tileId = (t: TileKey): string => `${t.level}/${t.i}/${t.j}`;

export function parseTileId(id: string): TileKey {
  const [l, i, j] = id.split('/').map(Number);
  return { level: l as number, i: i as number, j: j as number };
}

// ---- hashing --------------------------------------------------------------------------------------------

const mix = (x: number): number => {
  let h = x | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h;
};

/** A hash of four integers, in [0, 1). Deterministic: the same integers give the same number on every device. */
export function hash4(a: number, b: number, c: number, d: number): number {
  let h = mix(a ^ 0x9e3779b9);
  h = mix(h ^ b);
  h = mix(h ^ c);
  h = mix(h ^ d);
  return (h >>> 0) / 4294967296;
}

// ---- the size rule ---------------------------------------------------------------------------------------

/** Scale-up of the coarse patch rule: at a 104 m patch a typical 13 m tree at 5x has a canopy about 0.55 of its patch wide. */
export const TREE_SIZE_BOOST = 2.1;
/** The patch the coarse rule is written against, km. */
export const REFERENCE_BLOCK_KM = 0.2;

/**
 * Height (km) of a tree drawn for a patch `patchKm` wide (the sprite's uniform scale; its crown is `ratio` times this). The larger
 * of two rules: the real tree at the structure exaggeration (the buildings' own, `structureExaggeration`), and the coarse rule
 * `heightM x TREE_SIZE_BOOST x exaggeration x patch / 0.2 km` that makes a distant patch tree readable. The real size wins at the
 * 13 m to 52 m patches, the coarse rule from about 60 m up; the change is continuous. A coarse canopy is held to its patch width.
 * The vertex shader does the same sum.
 */
export function treeSizeKm(heightM: number, exaggeration: number, patchKmValue: number, ratio: number): number {
  const real = (heightM / 1000) * structureExaggeration(exaggeration);
  const coarse = (heightM / 1000) * TREE_SIZE_BOOST * exaggeration * (patchKmValue / REFERENCE_BLOCK_KM);
  return Math.min(Math.max(real, coarse), Math.max(patchKmValue / ratio, real));
}

/**
 * Crown width (km) of the same tree. A building keeps its real footprint and only its height is exaggerated; a crown as wide as
 * the exaggerated height would make every close tree a 36 m ball in a 13 m patch, so the close crown takes only the square root
 * of the structure exaggeration (`ratio x heightM x sqrt(structureExaggeration)`). From the coarse rule up the crown is `ratio`
 * times the height, as before, held to the patch. Continuous and never shrinking as the patch grows. The vertex shader does the same sum.
 */
export function treeCrownKm(heightM: number, exaggeration: number, patchKmValue: number, ratio: number): number {
  const real = (heightM / 1000) * ratio * Math.sqrt(structureExaggeration(exaggeration));
  const coarse = (heightM / 1000) * TREE_SIZE_BOOST * exaggeration * (patchKmValue / REFERENCE_BLOCK_KM) * ratio;
  return Math.min(Math.max(real, coarse), Math.max(patchKmValue, real));
}

// ---- level of detail --------------------------------------------------------------------------------------

export interface TreeView {
  /** The camera, world km. */
  x: number;
  y: number;
  z: number;
  /** The drawn height of the ground the camera looks at, km (the orbit target's y). */
  groundY: number;
  /** CSS pixels per radian of the vertical field of view. */
  pxPerRad: number;
  exaggeration: number;
  /** True while sprites shrink away below the fade size: ground too far for any tree to pass it gets no tile. */
  fadeCull: boolean;
  /** Whether the view's frustum may see a tile's ground rectangle. */
  visible(minX: number, minZ: number, maxX: number, maxZ: number): boolean;
}

export interface TreeExtent {
  /** Trees stand only within this distance of the world origin, km. */
  radiusKm: number;
  /** Whether any canopy cover is inside a world rectangle. */
  hasCover(minX: number, minZ: number, maxX: number, maxZ: number): boolean;
}

interface Candidate {
  key: TileKey;
  prio: number;
}

/** A max-heap of candidates by priority. */
class Heap {
  private readonly a: Candidate[] = [];
  get size(): number {
    return this.a.length;
  }
  push(c: Candidate): void {
    const a = this.a;
    a.push(c);
    let k = a.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if ((a[p] as Candidate).prio >= c.prio) break;
      a[k] = a[p] as Candidate;
      k = p;
    }
    a[k] = c;
  }
  pop(): Candidate | undefined {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length > 0 && last) {
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        if (l >= a.length) break;
        const r = l + 1;
        const m = r < a.length && (a[r] as Candidate).prio > (a[l] as Candidate).prio ? r : l;
        if ((a[m] as Candidate).prio <= last.prio) break;
        a[k] = a[m] as Candidate;
        k = m;
      }
      a[k] = last;
    }
    return top;
  }
}

/**
 * The tiles to draw for a view: the finest level near the camera, coarser farther out, none where the view does not look, where
 * there is no canopy, outside the disc, or (with the fade on) where even a tall tree would be below the fade size. At most
 * `maxTiles`, so at most `maxTiles x TILE_CAPACITY` sprites. Sorted nearest (largest on screen) first.
 */
export function selectTiles(v: TreeView, extent: TreeExtent, maxTiles = MAX_SELECTED_TILES): TileKey[] {
  const dy = Math.max(v.y - v.groundY, 0.02);
  const tallKm = treeSizeKm(TALL_TREE_M, v.exaggeration, REFERENCE_PATCH_KM, 0.45);
  const r2 = extent.radiusKm * extent.radiusKm;
  const candidate = (key: TileKey): Candidate | null => {
    const s = tileKm(key.level);
    const minX = key.i * s;
    const minZ = key.j * s;
    const maxX = minX + s;
    const maxZ = minZ + s;
    const ox = Math.max(minX, 0, -maxX);
    const oz = Math.max(minZ, 0, -maxZ);
    if (ox * ox + oz * oz > r2) return null;
    if (!extent.hasCover(minX, minZ, maxX, maxZ)) return null;
    if (!v.visible(minX, minZ, maxX, maxZ)) return null;
    const dx = Math.max(minX - v.x, 0, v.x - maxX);
    const dz = Math.max(minZ - v.z, 0, v.z - maxZ);
    const dist = Math.hypot(dx, dz, dy);
    if (v.fadeCull && (tallKm * v.pxPerRad) / dist < SPRITE_FADE_TO_PX) return null;
    return { key, prio: (patchKm(key.level) * v.pxPerRad) / dist };
  };
  const heap = new Heap();
  const t0 = tileKm(0);
  const n = Math.ceil(extent.radiusKm / t0);
  for (let j = -n; j < n; j++) {
    for (let i = -n; i < n; i++) {
      const c = candidate({ level: 0, i, j });
      if (c) heap.push(c);
    }
  }
  // Too many roots for the limit (only with a tiny limit): keep the largest on screen.
  while (heap.size > maxTiles) {
    const keep: Candidate[] = [];
    for (let k = 0; k < maxTiles; k++) keep.push(heap.pop() as Candidate);
    while (heap.size > 0) heap.pop();
    for (const c of keep) heap.push(c);
  }
  let count = heap.size;
  const leaves: Candidate[] = [];
  for (let c = heap.pop(); c; c = heap.pop()) {
    if (c.key.level < TREE_LEVELS - 1 && c.prio > SPLIT_PX) {
      const kids: Candidate[] = [];
      for (let b = 0; b < 4; b++) {
        const k = candidate({ level: c.key.level + 1, i: 2 * c.key.i + (b & 1), j: 2 * c.key.j + (b >> 1) });
        if (k) kids.push(k);
      }
      if (count - 1 + kids.length <= maxTiles) {
        count += kids.length - 1;
        for (const k of kids) heap.push(k);
        continue;
      }
    }
    leaves.push(c);
  }
  return leaves.map((c) => c.key);
}

// ---- the update plan ------------------------------------------------------------------------------------

/**
 * One update of the drawn tiles. `desired` is `selectTiles`' answer (nearest first), `shown` the ids drawn now, `freeBlocks` the
 * unused blocks. A shown tile that is no longer wanted is dropped once the area it covers is drawn by wanted tiles (its wanted
 * ancestor is shown, or every wanted tile inside it is), or at once when no wanted tile overlaps it. At most `maxNew` tiles are
 * added; when the free blocks run out, unwanted tiles are dropped early to make room.
 */
export function planTileUpdate(
  desired: readonly TileKey[],
  shown: ReadonlySet<string>,
  freeBlocks: number,
  maxNew = TILES_PER_UPDATE,
): { add: TileKey[]; drop: string[] } {
  const want = new Set(desired.map(tileId));
  // For every ancestor of a wanted tile: how many wanted tiles lie inside it, and how many of those are shown.
  const inside = new Map<string, { total: number; shown: number }>();
  for (const t of desired) {
    const isShown = shown.has(tileId(t));
    for (let l = t.level - 1; l >= 0; l--) {
      const k = 2 ** (t.level - l);
      const id = tileId({ level: l, i: Math.floor(t.i / k), j: Math.floor(t.j / k) });
      const e = inside.get(id) ?? { total: 0, shown: 0 };
      e.total++;
      if (isShown) e.shown++;
      inside.set(id, e);
    }
  }
  const drop: string[] = [];
  const held: string[] = [];
  for (const id of shown) {
    if (want.has(id)) continue;
    const s = parseTileId(id);
    let covered: boolean | null = null;
    for (let l = s.level - 1; l >= 0 && covered === null; l--) {
      const k = 2 ** (s.level - l);
      const a = tileId({ level: l, i: Math.floor(s.i / k), j: Math.floor(s.j / k) });
      if (want.has(a)) covered = shown.has(a);
    }
    if (covered === null) {
      const e = inside.get(id);
      covered = e ? e.shown === e.total : true;
    }
    (covered ? drop : held).push(id);
  }
  const missing = desired.filter((t) => !shown.has(tileId(t)));
  const need = Math.min(maxNew, missing.length);
  let free = freeBlocks + drop.length;
  while (free < need && held.length > 0) {
    drop.push(held.shift() as string);
    free++;
  }
  return { add: missing.slice(0, Math.min(need, free)), drop };
}

// ---- placement -------------------------------------------------------------------------------------------

/** Ground heights are stored as `(metres + 100) x 32` in 16 bits: 1/32 m steps from -100 m to about 1,948 m. */
export function encodeGround(m: number): number {
  if (!Number.isFinite(m)) return 0;
  return Math.min(65535, Math.max(0, Math.round((m + 100) * 32)));
}

export function decodeGround(q: number): number {
  return q / 32 - 100;
}

/** Number of tree shapes: types 0 to 2 broadleaf, 3 and 4 conifer. */
export const TREE_TYPE_COUNT = 5;
/** A tree under a canopy with no lidar height (or a very low one) is drawn this tall, m. */
export const MIN_TREE_M = 5;
/** The tallest tree stored, m (the height shares a 16-bit word with the type: height + 256 x type). */
export const MAX_TREE_M = 120;

/** Where the trees come from. Every function takes world km (x east, z south). */
export interface TreeSource {
  /** Trees stand only within this distance of the world origin, km. */
  radiusKm: number;
  /** Half the side of the square the 16-bit positions span, centred on the world origin, km. */
  boxHalfKm: number;
  /** Writes cover (0..1) to `out[0]` and canopy height (m) to `out[1]`. */
  canopy(x: number, z: number, out: number[]): void;
  /** Ground height, m. */
  groundM(x: number, z: number): number;
  /** The terrain hillshade, 0..1 (`hillshade` in shade.ts). */
  shade(x: number, z: number): number;
  /** True inside a building or an airport footprint. */
  excluded(x: number, z: number): boolean;
}

/** The sprite buffers: four u16 and four bytes per slot. */
export interface TreeSlots {
  /** x16, z16 (across the source's box), ground (`encodeGround`), heightM + 256 x type. heightM 0: an empty slot. */
  pos: Uint16Array;
  /** Hillshade x 255, level, variety, 0. */
  info: Uint8Array;
}

/**
 * Build one tile into block `block` of the buffers: one tree per patch at most, packed from the start of the block; the rest of
 * the block is cleared. Returns the number of trees.
 */
export function generateTile(tile: TileKey, src: TreeSource, slots: TreeSlots, block: number): number {
  const p = patchKm(tile.level);
  const base = block * TILE_CAPACITY;
  const r2 = src.radiusKm * src.radiusKm;
  const span = 2 * src.boxHalfKm;
  const c = [0, 0];
  const l = tile.level;
  let n = 0;
  for (let pj = 0; pj < TILE_PATCHES; pj++) {
    const gj = tile.j * TILE_PATCHES + pj;
    for (let pi = 0; pi < TILE_PATCHES; pi++) {
      const gi = tile.i * TILE_PATCHES + pi;
      const x = (gi + hash4(l, gi, gj, 1)) * p;
      const z = (gj + hash4(l, gi, gj, 2)) * p;
      if (x * x + z * z > r2) continue;
      src.canopy(x, z, c);
      if (hash4(l, gi, gj, 3) >= (c[0] as number)) continue;
      if (src.excluded(x, z)) continue;
      const hM = Math.min(MAX_TREE_M, Math.round(Math.max(c[1] as number, MIN_TREE_M)));
      const type = Math.min(TREE_TYPE_COUNT - 1, Math.floor(hash4(l, gi, gj, 4) * TREE_TYPE_COUNT));
      const o = (base + n) * 4;
      slots.pos[o] = Math.min(65535, Math.max(0, Math.round(((x + src.boxHalfKm) / span) * 65535)));
      slots.pos[o + 1] = Math.min(65535, Math.max(0, Math.round(((z + src.boxHalfKm) / span) * 65535)));
      slots.pos[o + 2] = encodeGround(src.groundM(x, z));
      slots.pos[o + 3] = hM + 256 * type;
      slots.info[o] = Math.round(Math.min(1, Math.max(0, src.shade(x, z))) * 255);
      slots.info[o + 1] = l;
      slots.info[o + 2] = Math.floor(hash4(l, gi, gj, 5) * 256);
      slots.info[o + 3] = 0;
      n++;
    }
  }
  slots.pos.fill(0, (base + n) * 4, (base + TILE_CAPACITY) * 4);
  slots.info.fill(0, (base + n) * 4, (base + TILE_CAPACITY) * 4);
  return n;
}

// ---- grids ----------------------------------------------------------------------------------------------

/**
 * Bilinear value at (u, v), in grid pixels from the grid's north-west corner (sample (i, j) sits at i + 0.5, j + 0.5), clamped
 * to the edge samples. `stride` and `offset` read one channel of interleaved data.
 */
export function sampleGrid(data: ArrayLike<number>, width: number, height: number, u: number, v: number, stride = 1, offset = 0): number {
  const fi = Math.min(Math.max(u - 0.5, 0), width - 1);
  const fj = Math.min(Math.max(v - 0.5, 0), height - 1);
  const i0 = Math.floor(fi);
  const j0 = Math.floor(fj);
  const i1 = Math.min(i0 + 1, width - 1);
  const j1 = Math.min(j0 + 1, height - 1);
  const tx = fi - i0;
  const ty = fj - j0;
  const h = (i: number, j: number) => data[(j * width + i) * stride + offset] ?? 0;
  const top = h(i0, j0) * (1 - tx) + h(i1, j0) * tx;
  const bottom = h(i0, j1) * (1 - tx) + h(i1, j1) * tx;
  return top * (1 - ty) + bottom * ty;
}

/** One elevation grid with its canopy map: where it is in the world and what it holds. */
export interface CanopyGrid {
  /** World position (km) of the grid's north-west corner, and its size in km. */
  origin: [number, number];
  span: [number, number];
  width: number;
  height: number;
  heights: Float32Array;
  /** Hillshade 0..1 per cell. */
  shade: Float32Array;
  /** The canopy map's RGBA bytes: red is cover, green is canopy height in `heightStepM` steps. */
  rgba: Uint8ClampedArray | Uint8Array;
  coverLevels: number;
  heightStepM: number;
}

/** Grid pixel coordinates of a world point, or null outside the grid. */
function gridUV(g: CanopyGrid, x: number, z: number): [number, number] | null {
  const u = ((x - g.origin[0]) / g.span[0]) * g.width;
  const v = ((z - g.origin[1]) / g.span[1]) * g.height;
  return u >= 0 && u <= g.width && v >= 0 && v <= g.height ? [u, v] : null;
}

/** A `TreeSource` over the inner grid and (once it is there) the outer grid, with an exclusion mask. */
export class GridTreeSource implements TreeSource {
  outer: CanopyGrid | null = null;
  mask: OccupancyMask | null = null;
  constructor(
    readonly inner: CanopyGrid,
    public radiusKm: number,
    readonly boxHalfKm: number,
  ) {}

  private at(x: number, z: number): { g: CanopyGrid; u: number; v: number } | null {
    const a = gridUV(this.inner, x, z);
    if (a) return { g: this.inner, u: a[0], v: a[1] };
    const o = this.outer;
    const b = o ? gridUV(o, x, z) : null;
    return o && b ? { g: o, u: b[0], v: b[1] } : null;
  }

  canopy(x: number, z: number, out: number[]): void {
    const p = this.at(x, z);
    if (!p) {
      out[0] = 0;
      out[1] = 0;
      return;
    }
    const { g, u, v } = p;
    out[0] = sampleGrid(g.rgba, g.width, g.height, u, v, 4, 0) / 255;
    out[1] = sampleGrid(g.rgba, g.width, g.height, u, v, 4, 1) * g.heightStepM;
  }

  groundM(x: number, z: number): number {
    const p = this.at(x, z);
    return p ? sampleGrid(p.g.heights, p.g.width, p.g.height, p.u, p.v) : 0;
  }

  shade(x: number, z: number): number {
    const p = this.at(x, z);
    return p ? sampleGrid(p.g.shade, p.g.width, p.g.height, p.u, p.v) : 0.707;
  }

  excluded(x: number, z: number): boolean {
    return this.mask ? this.mask.has(x, z) : false;
  }
}

/**
 * Which coarse cells of the world hold any canopy, as a summed-area table: `any` answers for a rectangle in constant time once
 * `finish` has run (before it, by scanning the cells). The square runs from `minKm` to `maxKm` on both axes.
 */
export class CoverIndex {
  readonly n: number;
  private readonly cells: Uint8Array;
  private sat: Int32Array | null = null;
  constructor(
    readonly minKm: number,
    maxKm: number,
    readonly cellKm: number,
  ) {
    this.n = Math.ceil((maxKm - minKm) / cellKm - 1e-9);
    this.cells = new Uint8Array(this.n * this.n);
  }

  private cell(v: number): number {
    return Math.floor((v - this.minKm) / this.cellKm);
  }

  mark(x: number, z: number): void {
    const i = this.cell(x);
    const j = this.cell(z);
    if (i < 0 || j < 0 || i >= this.n || j >= this.n) return;
    this.cells[j * this.n + i] = 1;
    this.sat = null;
  }

  /** Mark every cell a grid's canopy reaches (a cell with cover, widened by one cell of the grid for the bilinear sampling). */
  markGrid(g: CanopyGrid): void {
    const cw = g.span[0] / g.width;
    const ch = g.span[1] / g.height;
    for (let j = 0; j < g.height; j++) {
      for (let i = 0; i < g.width; i++) {
        if ((g.rgba[(j * g.width + i) * 4] as number) === 0) continue;
        const x = g.origin[0] + (i + 0.5) * cw;
        const z = g.origin[1] + (j + 0.5) * ch;
        for (let b = 0; b < 4; b++) this.mark(x + ((b & 1) * 2 - 1) * cw * 1.5, z + ((b >> 1) * 2 - 1) * ch * 1.5);
      }
    }
  }

  finish(): void {
    const n = this.n;
    const s = new Int32Array((n + 1) * (n + 1));
    for (let j = 0; j < n; j++) {
      let row = 0;
      for (let i = 0; i < n; i++) {
        row += this.cells[j * n + i] as number;
        s[(j + 1) * (n + 1) + i + 1] = (s[j * (n + 1) + i + 1] as number) + row;
      }
    }
    this.sat = s;
  }

  any(minX: number, minZ: number, maxX: number, maxZ: number): boolean {
    const n = this.n;
    const i0 = Math.max(0, this.cell(minX));
    const j0 = Math.max(0, this.cell(minZ));
    const i1 = Math.min(n - 1, this.cell(maxX));
    const j1 = Math.min(n - 1, this.cell(maxZ));
    if (i0 > i1 || j0 > j1) return false;
    const s = this.sat;
    if (s) {
      const w = n + 1;
      return (s[(j1 + 1) * w + i1 + 1] as number) - (s[j0 * w + i1 + 1] as number) - (s[(j1 + 1) * w + i0] as number) + (s[j0 * w + i0] as number) > 0;
    }
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (this.cells[j * n + i]) return true;
    return false;
  }
}

// ---- the exclusion mask -------------------------------------------------------------------------------------

/** The mask's cell, km: 8 m, so a small house still blocks a tree and the whole inner map fits in about 3.5 MB of bits. */
export const MASK_CELL_KM = 0.008;
/** Footprints grow by this much, km, so a crown does not stand right against a wall. */
export const MASK_MARGIN_KM = 0.003;

/** A one-bit grid over a world rectangle: set where a tree must not stand. Built once; `has` is one lookup. */
export class OccupancyMask {
  readonly width: number;
  readonly height: number;
  private readonly bits: Uint8Array;
  constructor(
    readonly minX: number,
    readonly minZ: number,
    sizeX: number,
    sizeZ: number,
    readonly cellKm: number,
  ) {
    this.width = Math.ceil(sizeX / cellKm - 1e-9);
    this.height = Math.ceil(sizeZ / cellKm - 1e-9);
    this.bits = new Uint8Array(Math.ceil((this.width * this.height) / 8));
  }

  get bytes(): number {
    return this.bits.length;
  }

  private set(i: number, j: number): void {
    if (i < 0 || j < 0 || i >= this.width || j >= this.height) return;
    const k = j * this.width + i;
    this.bits[k >> 3] = (this.bits[k >> 3] as number) | (1 << (k & 7));
  }

  has(x: number, z: number): boolean {
    const i = Math.floor((x - this.minX) / this.cellKm);
    const j = Math.floor((z - this.minZ) / this.cellKm);
    if (i < 0 || j < 0 || i >= this.width || j >= this.height) return false;
    const k = j * this.width + i;
    return (((this.bits[k >> 3] as number) >> (k & 7)) & 1) === 1;
  }

  /** Visit every cell whose centre is in a world box; `f` returns whether to set it. */
  private scan(x0: number, z0: number, x1: number, z1: number, f: (x: number, z: number) => boolean): void {
    const c = this.cellKm;
    const i0 = Math.max(0, Math.floor((x0 - this.minX) / c));
    const j0 = Math.max(0, Math.floor((z0 - this.minZ) / c));
    const i1 = Math.min(this.width - 1, Math.floor((x1 - this.minX) / c));
    const j1 = Math.min(this.height - 1, Math.floor((z1 - this.minZ) / c));
    for (let j = j0; j <= j1; j++) {
      const z = this.minZ + (j + 0.5) * c;
      for (let i = i0; i <= i1; i++) if (f(this.minX + (i + 0.5) * c, z)) this.set(i, j);
    }
  }

  private setAt(x: number, z: number): void {
    this.set(Math.floor((x - this.minX) / this.cellKm), Math.floor((z - this.minZ) / this.cellKm));
  }

  /** A rectangle `widthKm` along `angleDeg` (clockwise from east on a north-up map) and `depthKm` across, grown by `marginKm`. */
  fillRect(cx: number, cz: number, widthKm: number, depthKm: number, angleDeg: number, marginKm: number): void {
    const a = (angleDeg * Math.PI) / 180;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const hw = widthKm / 2 + marginKm;
    const hd = depthKm / 2 + marginKm;
    const r = Math.hypot(hw, hd);
    this.setAt(cx, cz);
    this.scan(cx - r, cz - r, cx + r, cz + r, (x, z) => {
      const dx = x - cx;
      const dz = z - cz;
      return Math.abs(dx * ca + dz * sa) <= hw && Math.abs(-dx * sa + dz * ca) <= hd;
    });
  }

  /** A closed ring (flat x, z pairs, km, no repeated closing point), filled by the even-odd rule. */
  fillPolygon(ring: readonly number[]): void {
    const n = ring.length / 2;
    if (n < 3) return;
    let x0 = Infinity;
    let z0 = Infinity;
    let x1 = -Infinity;
    let z1 = -Infinity;
    let sx = 0;
    let sz = 0;
    for (let k = 0; k < n; k++) {
      const x = ring[2 * k] as number;
      const z = ring[2 * k + 1] as number;
      x0 = Math.min(x0, x);
      z0 = Math.min(z0, z);
      x1 = Math.max(x1, x);
      z1 = Math.max(z1, z);
      sx += x;
      sz += z;
    }
    this.setAt(sx / n, sz / n);
    this.scan(x0, z0, x1, z1, (x, z) => {
      let inside = false;
      for (let a = 0, b = n - 1; a < n; b = a++) {
        const xa = ring[2 * a] as number;
        const za = ring[2 * a + 1] as number;
        const xb = ring[2 * b] as number;
        const zb = ring[2 * b + 1] as number;
        if (za > z !== zb > z && x < ((xb - xa) * (z - za)) / (zb - za) + xa) inside = !inside;
      }
      return inside;
    });
  }

  /** A polyline (flat x, z pairs, km) drawn `widthKm` wide. */
  fillLine(points: readonly number[], widthKm: number): void {
    const h = widthKm / 2;
    for (let k = 0; k + 3 < points.length; k += 2) {
      const ax = points[k] as number;
      const az = points[k + 1] as number;
      const bx = points[k + 2] as number;
      const bz = points[k + 3] as number;
      const ex = bx - ax;
      const ez = bz - az;
      const len2 = ex * ex + ez * ez;
      this.scan(Math.min(ax, bx) - h, Math.min(az, bz) - h, Math.max(ax, bx) + h, Math.max(az, bz) + h, (x, z) => {
        const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / len2)) : 0;
        return Math.hypot(x - ax - t * ex, z - az - t * ez) <= h;
      });
    }
  }
}

/** Footprints in inner-grid pixels (the buildings' and the airports' own coordinates). */
export interface Footprints {
  /** The inner grid: pixel size, km, and size in pixels; its centre is the world origin. */
  kmPerPx: number;
  width: number;
  height: number;
  buildings?: { count: number; x: Float32Array; y: Float32Array; widthM: Float32Array; depthM: Float32Array; angleDeg: Float32Array };
  /** Airport geometry in 1/`quantum` pixel: rings (aprons, buildings) and lines with a width in m (runways, taxiways). */
  airports?: { quantum: number; rings: readonly (readonly number[])[]; lines: readonly { points: readonly number[]; widthM: number }[] };
}

/** The exclusion mask over the inner grid: every building rectangle and airport footprint, grown by `MASK_MARGIN_KM`. */
export function buildExclusionMask(f: Footprints, cellKm = MASK_CELL_KM): OccupancyMask {
  const k = f.kmPerPx;
  const m = new OccupancyMask((-f.width / 2) * k, (-f.height / 2) * k, f.width * k, f.height * k, cellKm);
  const wx = (px: number) => (px - f.width / 2) * k;
  const wz = (py: number) => (py - f.height / 2) * k;
  const b = f.buildings;
  if (b) {
    for (let i = 0; i < b.count; i++) {
      m.fillRect(wx(b.x[i] as number), wz(b.y[i] as number), (b.widthM[i] as number) / 1000, (b.depthM[i] as number) / 1000, b.angleDeg[i] as number, MASK_MARGIN_KM);
    }
  }
  const a = f.airports;
  if (a) {
    const toWorld = (flat: readonly number[]) => flat.map((v, idx) => (idx % 2 === 0 ? wx(v / a.quantum) : wz(v / a.quantum)));
    for (const ring of a.rings) {
      const w = toWorld(ring);
      m.fillPolygon(w);
      m.fillLine([...w, w[0] as number, w[1] as number], 2 * MASK_MARGIN_KM);
    }
    for (const line of a.lines) m.fillLine(toWorld(line.points), line.widthM / 1000 + 2 * MASK_MARGIN_KM);
  }
  return m;
}
