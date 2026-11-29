/** Types for scripts/lib/buildings.mjs, so the unit tests and the bake script can import it. */
import type { z } from 'zod';

export type Pt = [number, number];

export const BUILDING_RECORD_BYTES: 8;
export const BUILDINGS_LAYOUT_VERSION: 1;
export const POSITION_QUANTUM: 8;
export const SIZE_SCALE: 12;
export const ANGLE_STEPS: 256;
export const HEIGHT_SCALE: 2;
export const FLOOR_HEIGHT_M: number;
export const MIN_HEIGHT_M: number;
export const MAX_HEIGHT_M: number;
export const DEFAULT_HEIGHT_SMALL_M: number;
export const DEFAULT_HEIGHT_MEDIUM_M: number;
export const DEFAULT_HEIGHT_LARGE_M: number;
export const SMALL_AREA_M2: number;
export const LARGE_AREA_M2: number;
export const MIN_FOOTPRINT_M2: number;
export const MAX_MIN_FOOTPRINT_M2: number;
export const MAX_RECORDS: number;
export const MAX_BIN_BYTES: number;

export type Geometry =
  | { type: 'Polygon'; coordinates: number[][][] }
  | { type: 'MultiPolygon'; coordinates: number[][][][] };

export interface BuildingRow {
  id: string;
  height: number | null;
  num_floors: number | null;
  subtype: string | null;
  class: string | null;
  primary_source: string | null;
  geometry: Geometry;
}
export const BuildingRowSchema: z.ZodType<BuildingRow>;

export function convexHull(points: ArrayLike<number>[]): Pt[];
export function foldAxisDeg(deg: number): number;
export interface MinAreaRect {
  cx: number;
  cy: number;
  long: number;
  short: number;
  angleDeg: number;
}
export function minAreaRect(points: ArrayLike<number>[]): MinAreaRect;
export function scaleToArea(long: number, short: number, areaM2: number): { long: number; short: number };
export function polygonAreaM2(rings: ArrayLike<number>[][]): number;
export function largestPartRings(geometry: Geometry): number[][][];
export interface Footprint {
  areaM2: number;
  cxPx: number;
  cyPx: number;
  widthM: number;
  depthM: number;
  angleDeg: number;
}
export function footprintOf(geometry: Geometry, project: (lon: number, lat: number) => Pt, mPerPx: number): Footprint;

export type HeightPath = 'height' | 'floors' | 'default';
export function clampMetres(m: number): number;
export function heightFor(b: { height: number | null; numFloors: number | null; areaM2: number }): { metres: number; path: HeightPath };

export interface RecordFields {
  xQ: number;
  yQ: number;
  widthM: number;
  depthM: number;
  angleDeg: number;
  heightM: number;
}
export function encodeSideQ(metres: number): number;
export function decodeSideQ(q: number): number;
export function encodeAngleQ(deg: number): number;
export function decodeAngleQ(q: number): number;
export function encodeHeightQ(metres: number): number;
export function decodeHeightQ(q: number): number;
export function encodeRecord(view: DataView, offset: number, rec: RecordFields): void;
export function decodeRecord(view: DataView, offset: number): RecordFields;
export function packBuildings(records: RecordFields[]): Uint8Array;
export function unpackBuildings(bytes: Uint8Array): RecordFields[];

export function importanceOf(heightM: number, areaM2: number): number;
export function orderByImportance<T extends { id: string; heightM: number; areaM2: number }>(buildings: T[]): T[];
export type DropRule = 'tooSmall' | 'outsideGrid' | 'onWater';
export function dropReason(
  b: { areaM2: number; cx: number; cy: number },
  ctx: { width: number; height: number; minAreaM2: number; isWater: (x: number, y: number) => boolean },
): { reason: DropRule | null; pier: boolean };
export function underModel(cx: number, cy: number, rings: readonly (readonly (readonly number[])[])[], marginPx: number): boolean;
export function percentile(sortedAscending: number[], p: number): number;
export function prefixTable(
  ordered: { areaM2: number; heightM: number }[],
  thresholds: number[],
): { count: number; minAreaM2: number; minHeightM: number }[];
