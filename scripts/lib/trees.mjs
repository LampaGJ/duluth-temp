// Pure pieces of the tree-cover bake (scripts/build-trees.mjs): seeded random numbers, greenness, the forest test,
// thinning, one block's tree (from lidar canopy where there is any, from photo greenness where there is none), the 8-byte
// record with its RGB565 tint, and the small map maths. No file, network or clock access here.
//
// Ported, in small pure form, from the far-field "context trees" of the maintainer's spiritmountain project
// (scripts/ingest/context-trees.ts: mulberry32, blockSeed, keepProbability, ringIndex, blockColour, and the draw
// order of placeContextTrees). Its lidar path is re-done here on the cover and height rasters of scripts/build-canopy.mjs.
// Not ported: wall culling, fade shader and local-metre frame.

const TILE_SIZE = 256;
const EQUATOR_KM = 40075.016686;

/**
 * Bytes per tree record: u16 x, u16 y, u8 heightM, u8 (type in the low 3 bits, scaleQ in the high 5), u16 RGB565 tint.
 * Little-endian. Layout version 3 (2 had the whole byte for the type; 1 was a 10-byte record).
 */
export const TREE_RECORD_BYTES = 8;
export const TREES_LAYOUT_VERSION = 3;
/** The patch scale is stored in 5 bits: 0 is scale 1 (an inner tree), 31 is the maximum scale. */
export const SCALE_Q_MAX = 31;
const TYPE_BITS = 3;
/** Types 0 to 2 are broadleaf, 3 and 4 conifer. */
export const TREE_TYPE_COUNT = 5;
const BROADLEAF_TYPES = 3;
const CONIFER_TYPES = 2;

/** Placement parameters shared by both areas (block sizes, threshold overrides and the seed are set by the caller). */
export const DEFAULT_PARAMS = Object.freeze({
  seed: 12,
  /**
   * Block mean greenness at or above this is forest. spiritmountain uses 0.055 on a 1.7 m photo; on this map's 150 to 310 m
   * pixels, 0.055 wooded 68% of the land (farm fields and town edges included), 0.065 wooded 49% and left the fields and cities clear.
   */
  greenMin: 0.065,
  /** At or above this greenness a tree takes the full height. */
  greenFull: 0.11,
  heightMinM: 8,
  heightMaxM: 22,
  /** Where lidar answers: a block with less canopy cover than this gets no tree, and a tree takes the lidar height within these bounds. */
  coverMin: 0.08,
  lidarHeightMinM: 4,
  lidarHeightMaxM: 35,
  heightJitter: 0.1,
  broadleafShare: 0.7,
  /** The block colour is multiplied by this to give the tree tint. */
  darken: 0.85,
  /** Jitter is uniform within plus or minus this share of a block, on both axes. */
  jitterBlocks: 0.5,
});

/** Keep probability in the first ring, and the share kept by each further ring. */
export const BASE_DENSITY = 0.85;
export const RING_DECAY = 0.9;

/** Deterministic 32-bit PRNG (the mulberry32 of spiritmountain's context-trees.ts). Stream in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The per-block seed: the block index mixed with the run seed (spiritmountain's blockSeed). */
export function blockSeed(blockIndex, seed) {
  return (Math.imul(blockIndex + 1, 0x9e3779b1) ^ Math.imul(seed + 1, 0x85ebca6b)) >>> 0;
}

/** Greenness of one pixel, bytes 0..255 in: (g - max(r, b)) / 255. */
export function greenness(r, g, b) {
  return (g - Math.max(r, b)) / 255;
}

/** A block is forest when its mean greenness reaches the threshold. */
export function isForest(blockGreenness, threshold) {
  return blockGreenness >= threshold;
}

/** Ring number of a block `distanceKm` outside the inner rectangle: 0 in the first `ringKm`, 1 in the next, and so on. */
export function ringIndex(distanceKm, ringKm = 5) {
  return Math.max(0, Math.floor(distanceKm / ringKm));
}

/**
 * Patch scale of a block `distanceKm` outside the inner rectangle: each tree there stands for a patch `g` blocks wide,
 * growing from 1 at the rectangle's edge to `maxScale` at `blendKm` and beyond, along a smoothstep (t^2 (3 - 2t), t = distance /
 * blendKm). A straight line would cut the keep probability (1 / g^2) by a fifth already in the first kilometre; the smoothstep has no
 * slope at the edge, so density and tree size both leave the inner map's values smoothly. Pure; refuses nonsense input.
 */
export function patchScale(distanceKm, { maxScale, blendKm }) {
  if (!(maxScale >= 1)) throw new Error(`maxScale ${maxScale} is under 1`);
  if (!(blendKm > 0)) throw new Error(`blendKm ${blendKm} is not positive`);
  if (Number.isNaN(distanceKm)) throw new Error('the distance is not a number');
  const t = Math.min(Math.max(distanceKm / blendKm, 0), 1);
  return 1 + (maxScale - 1) * (t * t * (3 - 2 * t));
}

/** The 5-bit step (0..31) that stores a patch scale between 1 and `maxScale`, rounded to the nearest step. */
export function scaleToQ(scale, maxScale) {
  const t = maxScale > 1 ? (scale - 1) / (maxScale - 1) : 0;
  return Math.min(SCALE_Q_MAX, Math.max(0, Math.round(t * SCALE_Q_MAX)));
}

/** The patch scale a stored step stands for: 1 + q / 31 x (maxScale - 1). The page shader does the same sum. */
export function qToScale(q, maxScale) {
  return 1 + (q / SCALE_Q_MAX) * (maxScale - 1);
}

/** Probability that a forest block in ring `ring` keeps its tree: base * decay^ring. */
export function keepProbability(ring, base = BASE_DENSITY, decay = RING_DECAY) {
  return base * decay ** ring;
}

/** A pixel is black no-data when all three channels are below this. */
export const NODATA_MAX = 8;

/**
 * Mean colour and greenness under the box [u0, u1) x [v0, v1) of an RGBA image, in pixel units (fractional): each
 * pixel counts by the area of it that the box covers. Black no-data pixels are left out of the means and reported as
 * `nodataShare`. Returns null when the box covers none of the image.
 */
export function blockMean(img, u0, v0, u1, v1, nodataMax = NODATA_MAX) {
  const i0 = Math.max(0, Math.floor(u0));
  const i1 = Math.min(img.width, Math.ceil(u1));
  const j0 = Math.max(0, Math.floor(v0));
  const j1 = Math.min(img.height, Math.ceil(v1));
  let total = 0;
  let valid = 0;
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let sgreen = 0;
  for (let j = j0; j < j1; j++) {
    const wy = Math.min(j + 1, v1) - Math.max(j, v0);
    if (wy <= 0) continue;
    for (let i = i0; i < i1; i++) {
      const wx = Math.min(i + 1, u1) - Math.max(i, u0);
      if (wx <= 0) continue;
      const w = wx * wy;
      total += w;
      const p = (j * img.width + i) * 4;
      const r = img.data[p];
      const g = img.data[p + 1];
      const b = img.data[p + 2];
      if (r < nodataMax && g < nodataMax && b < nodataMax) continue;
      valid += w;
      sr += r * w;
      sg += g * w;
      sb += b * w;
      sgreen += greenness(r, g, b) * w;
    }
  }
  if (!(total > 0)) return null;
  const nodataShare = (total - valid) / total;
  if (!(valid > 0)) return { r: 0, g: 0, b: 0, greenness: 0, nodataShare };
  return { r: sr / valid, g: sg / valid, b: sb / valid, greenness: sgreen / valid, nodataShare };
}

/**
 * The tree of one block, or null. Every random draw is taken before any branch, so changing the keep
 * probability, the threshold or the density never shifts the stream of another block.
 *
 * `mean` is the block's mean colour (bytes) and greenness; `cx`, `cz` the block centre and `blockKm` its side, all in
 * world km. Returns the world position (km), a height in whole metres, a type 0..4, the tint in bytes and `source`.
 *
 * Where `canopy` (the block's lidar summary, `blockCanopy` in canopy.mjs) has an answer, the lidar decides: the block gets
 * no tree when its cover is under `params.coverMin`, otherwise a tree with probability `cover x ringScale`, and the tree
 * takes the block's mean canopy height clamped to `lidarHeightMinM..lidarHeightMaxM`, with the height jitter. Where it has
 * none (or none is given), the old photo rule applies: forest by greenness, kept with probability `keepP`, height from
 * greenness; `source` says which ('lidar' or 'fallback').
 *
 * `patchScale` (default 1) is how many blocks wide the patch is that this tree stands for. Both keep probabilities are
 * divided by its square, so the canopy share of the ground stays the same while trees per square km fall as the patch grows.
 * `blockKm` is still the block the tree is jittered within; `mean` is the colour over the whole patch.
 */
export function treeForBlock({ blockIndex, seed, cx, cz, blockKm, mean, keepP, params, canopy, ringScale = 1, patchScale: g = 1 }) {
  const rng = mulberry32(blockSeed(blockIndex, seed));
  const jx = rng();
  const jz = rng();
  const keep = rng();
  const heightJitter = rng();
  const classDraw = rng();
  const pick = rng();
  const lidar = canopy !== undefined && canopy.hasAnswer === true;
  const jitterFactor = 1 + (heightJitter * 2 - 1) * params.heightJitter;
  let heightM;
  if (lidar) {
    if (canopy.cover < params.coverMin) return null;
    if (keep >= (canopy.cover * ringScale) / (g * g)) return null;
    const base = Math.min(Math.max(canopy.heightM, params.lidarHeightMinM), params.lidarHeightMaxM);
    heightM = Math.round(Math.min(Math.max(base * jitterFactor, params.lidarHeightMinM), params.lidarHeightMaxM));
  } else {
    if (!isForest(mean.greenness, params.greenMin)) return null;
    if (keep >= keepP / (g * g)) return null;
    const t = Math.min(Math.max((mean.greenness - params.greenMin) / (params.greenFull - params.greenMin), 0), 1);
    const rawHeight = (params.heightMinM + t * (params.heightMaxM - params.heightMinM)) * jitterFactor;
    heightM = Math.round(Math.min(Math.max(rawHeight, params.heightMinM), params.heightMaxM));
  }
  const type = classDraw < params.broadleafShare ? Math.floor(pick * BROADLEAF_TYPES) : BROADLEAF_TYPES + Math.floor(pick * CONIFER_TYPES);
  return {
    x: cx + (jx * 2 - 1) * params.jitterBlocks * blockKm,
    z: cz + (jz * 2 - 1) * params.jitterBlocks * blockKm,
    heightM,
    type,
    r: Math.round(mean.r * params.darken),
    g: Math.round(mean.g * params.darken),
    b: Math.round(mean.b * params.darken),
    source: lidar ? 'lidar' : 'fallback',
  };
}

const isByte = (v) => Number.isInteger(v) && v >= 0 && v <= 255;

/** Pack 8-bit sRGB into 5-6-5 bits (red in the high bits), rounding each channel to the nearest step. Throws on a non-byte. */
export function packRgb565(r, g, b) {
  if (!isByte(r) || !isByte(g) || !isByte(b)) throw new Error(`colour ${r},${g},${b} does not fit three bytes`);
  return (Math.round((r * 31) / 255) << 11) | (Math.round((g * 63) / 255) << 5) | Math.round((b * 31) / 255);
}

/** Widen an RGB565 value to three bytes by bit replication (so 0 stays 0 and 31 / 63 become 255). Same arithmetic as the page decoder. */
export function unpackRgb565(v) {
  const r5 = (v >> 11) & 31;
  const g6 = (v >> 5) & 63;
  const b5 = v & 31;
  return [(r5 << 3) | (r5 >> 2), (g6 << 2) | (g6 >> 4), (b5 << 3) | (b5 >> 2)];
}

/**
 * Pack trees into 8-byte little-endian records (u16 x, u16 y, u8 height, u8 type | scaleQ << 3, u16 RGB565). `scaleQ`
 * (0..31, default 0) is the stored patch scale. Throws on a value that does not fit its field.
 */
export function packTrees(trees) {
  const out = new Uint8Array(trees.length * TREE_RECORD_BYTES);
  const view = new DataView(out.buffer);
  trees.forEach((t, i) => {
    if (!(t.fx >= 0 && t.fx <= 1) || !(t.fy >= 0 && t.fy <= 1)) throw new Error(`tree ${i}: position ${t.fx}, ${t.fy} is outside the box`);
    if (!Number.isInteger(t.type) || t.type < 0 || t.type >= TREE_TYPE_COUNT) throw new Error(`tree ${i}: type ${t.type} is not 0 to ${TREE_TYPE_COUNT - 1}`);
    if (!isByte(t.heightM)) throw new Error(`tree ${i}: height ${t.heightM} does not fit a byte`);
    const scaleQ = t.scaleQ ?? 0;
    if (!Number.isInteger(scaleQ) || scaleQ < 0 || scaleQ > SCALE_Q_MAX) throw new Error(`tree ${i}: scaleQ ${scaleQ} is not 0 to ${SCALE_Q_MAX}`);
    const o = i * TREE_RECORD_BYTES;
    view.setUint16(o, Math.round(t.fx * 65535), true);
    view.setUint16(o + 2, Math.round(t.fy * 65535), true);
    view.setUint8(o + 4, t.heightM);
    view.setUint8(o + 5, t.type | (scaleQ << TYPE_BITS));
    view.setUint16(o + 6, packRgb565(t.r, t.g, t.b), true);
  });
  return out;
}

/**
 * Bilinear height at (u, v), in grid pixels from the north-west corner of the crop (sample (i, j) sits at i + 0.5, j + 0.5),
 * clamped to the edge samples. The same arithmetic as `elevationAt` in src/geo.ts, without the lon/lat step.
 */
export function bilinearHeight(heights, width, height, u, v) {
  const fi = Math.min(Math.max(u - 0.5, 0), width - 1);
  const fj = Math.min(Math.max(v - 0.5, 0), height - 1);
  const i0 = Math.floor(fi);
  const j0 = Math.floor(fj);
  const i1 = Math.min(i0 + 1, width - 1);
  const j1 = Math.min(j0 + 1, height - 1);
  const tx = fi - i0;
  const ty = fj - j0;
  const h = (i, j) => heights[j * width + i] ?? 0;
  const top = h(i0, j0) * (1 - tx) + h(i1, j0) * tx;
  const bottom = h(i0, j1) * (1 - tx) + h(i1, j1) * tx;
  return top * (1 - ty) + bottom * ty;
}

/**
 * The world frame of the inner crop (the same numbers as `createTerrainFrame` in src/geo.ts): world km from global pixels
 * at the crop's zoom, x east, z south, origin at the crop centre.
 */
export function worldFrame(meta) {
  const n = TILE_SIZE * 2 ** meta.zoom;
  const cx = meta.originPx.x + meta.width / 2;
  const cy = meta.originPx.y + meta.height / 2;
  const centreLat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * cy) / n))) * 180) / Math.PI;
  const kmPerPx = (EQUATOR_KM * Math.cos((centreLat * Math.PI) / 180)) / n;
  return {
    kmPerPx,
    cx,
    cy,
    widthKm: meta.width * kmPerPx,
    depthKm: meta.height * kmPerPx,
    pxToWorld: (px, py) => ({ x: (px - cx) * kmPerPx, z: (py - cy) * kmPerPx }),
    worldToPx: (x, z) => ({ x: cx + x / kmPerPx, y: cy + z / kmPerPx }),
  };
}
