/** Types for scripts/lib/areas-capture.mjs: the `finish` functions of the areas sources. */
import type { FinishFunction } from './update/assemble.mjs';

export const AREAS_BOX: Readonly<{ west: number; east: number; south: number; north: number }>;
export const DISTRICT_FILE: string;
export const STREET_BOX: Readonly<{ west: number; east: number; south: number; north: number }>;
export function tigerAreaUrl(layer: number): string;
export const SUPERIOR_URL: string;
export const AERODROME_QUERY: string;
export const PLACES_CENSUS_FILES: readonly ['data/raw/areas-towns-places.geojson', 'data/raw/areas-towns-cdp.geojson', 'data/raw/areas-towns-cousub.geojson'];
export const finishPlacesCensus: FinishFunction;
export const finishSuperiorNeighborhoods: FinishFunction;
export const finishAerodrome: FinishFunction;
export const finishDistrictStreets: FinishFunction;
/** The street names a street query asks for, in the query's order; throws when they cannot be read back exactly. */
export function streetNamesOfQuery(query: string): string[];
