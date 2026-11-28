/** Types for scripts/lib/canopy.mjs, so the unit tests and the bake scripts can import it. */

export const MIN_FIRST_RETURNS: 3;
export const CANOPY_MIN_HEIGHT_M: 3;
export const CANOPY_MAX_HEIGHT_M: 60;
export const HEIGHT_PNG_SCALE: 4;

export interface CanopyCell {
  /** Canopy first returns / all first returns, 0..1. */
  cover: number;
  /** Mean canopy height above ground, metres, 0..60. */
  heightM: number;
  /** False when the cell has fewer than three first returns: no lidar answer. */
  covered: boolean;
}

export function cellFromCounts(counts: { firstCount: number; canopyCount: number; heightSumM: number }, minReturns?: number): CanopyCell;
export function encodeCanopyPixel(cell: CanopyCell): [number, number, number];
export function decodeCanopyPixel(r: number, g: number, b: number): CanopyCell;

export interface BlockCanopy {
  cells: number;
  answered: number;
  hasAnswer: boolean;
  cover: number;
  heightM: number;
}
export function blockCanopy(cells: readonly CanopyCell[]): BlockCanopy;

export interface MercatorBox {
  res: number;
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
}
export function mercatorBox(grid: { zoom: number; originPx: { x: number; y: number }; width: number; height: number }): MercatorBox;

export interface Chunk {
  x0: number;
  y0: number;
  w: number;
  h: number;
}
export function planChunks(width: number, height: number, size: number): Chunk[];

export interface MercatorRect {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
}
export function chunkBox(grid: MercatorBox, chunk: Chunk): MercatorRect;
export function mercatorToLonLat(x: number, y: number): { lon: number; lat: number };
export function rectIntersectsRing(rect: MercatorRect, ring: readonly (readonly [number, number])[]): boolean;
