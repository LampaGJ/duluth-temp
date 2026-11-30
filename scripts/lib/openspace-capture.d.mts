/** Types for scripts/lib/openspace-capture.mjs, so the unit tests and the typed callers can import it. */

export type OpenSpaceKey = 'parks' | 'rowActive' | 'rowVacated' | 'centrelines';

export interface OpenSpaceLayerSpec {
  file: string;
  label: string;
  base: string;
  where: string;
  fields: readonly string[];
  geometry: 'polygon' | 'line';
  page: number;
  credit: string;
}

export interface OpenSpaceFeature {
  type: 'Feature';
  properties: Record<string, string | number | null>;
  geometry:
    | { type: 'Polygon'; coordinates: number[][][] }
    | { type: 'MultiPolygon'; coordinates: number[][][][] }
    | { type: 'LineString'; coordinates: number[][] }
    | { type: 'MultiLineString'; coordinates: number[][][] };
}

export const BOX: Readonly<{ west: number; east: number; south: number; north: number }>;
export const OPEN_SPACE_LAYERS: Readonly<Record<OpenSpaceKey, OpenSpaceLayerSpec>>;
export function openSpaceBaseUrl(key: OpenSpaceKey): string;
export function openSpacePageUrl(key: OpenSpaceKey, offset: number): string;
export function openSpaceCountUrl(key: OpenSpaceKey): string;
export function parseOpenSpacePage(text: string, key: OpenSpaceKey): { features: OpenSpaceFeature[]; more: boolean };
export function serialiseOpenSpace(features: readonly OpenSpaceFeature[]): Buffer;
export function parseOpenSpaceFile(text: string, key: OpenSpaceKey): OpenSpaceFeature[];
export function parseOpenSpaceCount(text: string, key: OpenSpaceKey): number;
/** A pinned file over this many bytes is refused by `finishOpenSpace` (the old capture moved it to data/cache). */
export const COMMIT_LIMIT_BYTES: number;
/** The registry source key of each layer. */
export const SOURCE_OF_LAYER: Readonly<Record<OpenSpaceKey, string>>;
/** The `finish` function of the four open-space sources: the count answer and the pages' texts in plan order to the pinned FeatureCollection the capture wrote. */
export function finishOpenSpace(answers: readonly string[], context: { source: { key: string } }): { text: string; records: number };
