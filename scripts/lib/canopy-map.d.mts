export interface CanopyCell {
  cover: number;
  heightM: number;
  covered: boolean;
}
export const COVER_LEVELS: number;
export const HEIGHT_STEP_M: number;
export const HEIGHT_MAX_M: number;
export const WATER_MARGIN_M: number;
export function encodeCanopyMapPixel(cell: CanopyCell, water: boolean): [number, number, number];
export function decodeCanopyMapTexel(r: number, g: number): { cover: number; heightM: number };
export function smoothCanopy(cells: readonly CanopyCell[], water: readonly boolean[], width: number, height: number): CanopyCell[];

export interface SeamParams {
  nearKm: number;
  farKm: number;
  alongKm: number;
  fullKm: number;
  fadeKm: number;
  minInner: number;
  minOuter: number;
}
export interface GridIdentity {
  zoom: number;
  originPx: { x: number; y: number };
  width: number;
  height: number;
}
export const SEAM: Readonly<SeamParams>;
export function blendSeam(
  outer: readonly CanopyCell[],
  outerWater: readonly boolean[],
  outerGrid: GridIdentity,
  inner: readonly CanopyCell[],
  innerWater: readonly boolean[],
  innerGrid: GridIdentity,
  params?: SeamParams,
): CanopyCell[];
