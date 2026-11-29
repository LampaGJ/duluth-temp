/** Types for scripts/lib/trees.mjs, so the unit tests and the bake script can import it. */

export const TREE_RECORD_BYTES: 8;
export const TREES_LAYOUT_VERSION: 3;
export const SCALE_Q_MAX: 31;
export const TREE_TYPE_COUNT: 5;
export const BASE_DENSITY: number;
export const RING_DECAY: number;
export const NODATA_MAX: number;

export interface TreeParams {
  seed: number;
  greenMin: number;
  greenFull: number;
  heightMinM: number;
  heightMaxM: number;
  coverMin: number;
  lidarHeightMinM: number;
  lidarHeightMaxM: number;
  heightJitter: number;
  broadleafShare: number;
  darken: number;
  jitterBlocks: number;
}
export const DEFAULT_PARAMS: Readonly<TreeParams>;

export function mulberry32(seed: number): () => number;
export function blockSeed(blockIndex: number, seed: number): number;
export function greenness(r: number, g: number, b: number): number;
export function isForest(blockGreenness: number, threshold: number): boolean;
export function ringIndex(distanceKm: number, ringKm?: number): number;
export function patchScale(distanceKm: number, opts: { maxScale: number; blendKm: number }): number;
export function scaleToQ(scale: number, maxScale: number): number;
export function qToScale(q: number, maxScale: number): number;
export function keepProbability(ring: number, base?: number, decay?: number): number;

export interface RgbaImage {
  width: number;
  height: number;
  data: ArrayLike<number>;
}
export interface BlockMean {
  r: number;
  g: number;
  b: number;
  greenness: number;
  /** Share (0..1) of the block's covered area that is black no-data. */
  nodataShare: number;
}
export function blockMean(img: RgbaImage, u0: number, v0: number, u1: number, v1: number, nodataMax?: number): BlockMean | null;

export interface PlacedTree {
  x: number;
  z: number;
  heightM: number;
  type: number;
  r: number;
  g: number;
  b: number;
  source: 'lidar' | 'fallback';
}
export function treeForBlock(args: {
  blockIndex: number;
  seed: number;
  cx: number;
  cz: number;
  blockKm: number;
  mean: Pick<BlockMean, 'r' | 'g' | 'b' | 'greenness'>;
  keepP: number;
  params: TreeParams;
  /** The block's lidar summary (`blockCanopy` in canopy.mjs); with an answer it decides the tree, without one the photo rule applies. */
  canopy?: { hasAnswer: boolean; cover: number; heightM: number };
  /** Share of the lidar cover kept in this block's ring (1 on the inner map, 0.9 per 5 km ring outside it). Default 1. */
  ringScale?: number;
  /** How many blocks wide the patch is that the tree stands for (1 on the inner map). Both keep probabilities are divided by its square. Default 1. */
  patchScale?: number;
}): PlacedTree | null;

export interface PackableTree {
  fx: number;
  fy: number;
  heightM: number;
  type: number;
  r: number;
  g: number;
  b: number;
  /** Stored patch scale, 0..31 (see `scaleToQ`). Default 0, an inner tree. */
  scaleQ?: number;
}
export function packRgb565(r: number, g: number, b: number): number;
export function unpackRgb565(v: number): [number, number, number];
export function packTrees(trees: readonly PackableTree[]): Uint8Array;

export function bilinearHeight(heights: ArrayLike<number>, width: number, height: number, u: number, v: number): number;

export interface WorldFrame {
  kmPerPx: number;
  cx: number;
  cy: number;
  widthKm: number;
  depthKm: number;
  pxToWorld(px: number, py: number): { x: number; z: number };
  worldToPx(x: number, z: number): { x: number; y: number };
}
export function worldFrame(meta: { zoom: number; originPx: { x: number; y: number }; width: number; height: number }): WorldFrame;
