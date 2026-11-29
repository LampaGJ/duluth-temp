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
