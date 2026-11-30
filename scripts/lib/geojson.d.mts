/** Types for scripts/lib/geojson.mjs, so the unit tests can import it. */
export type Position = number[];

export interface NeighborhoodFeature {
  type: 'Feature';
  properties: { ID: number; NAME: string };
  geometry: { type: 'Polygon'; coordinates: Position[][] } | { type: 'MultiPolygon'; coordinates: Position[][][] };
}
export function parseNeighborhoodsGeoJson(text: string): { type: 'FeatureCollection'; features: NeighborhoodFeature[] };

export interface TigerFeature {
  type: 'Feature';
  id?: number;
  /** `RTTYP` is there for the road layers (2 and 6) and absent for the railroad layer (9). */
  properties: { NAME: string | null; RTTYP?: string | null; MTFCC: string };
  geometry: { type: 'LineString'; coordinates: Position[] } | { type: 'MultiLineString'; coordinates: Position[][] };
}
export type TigerLineLayer = 2 | 6 | 9;
export const TIGER_LINE_LAYERS: Readonly<Record<TigerLineLayer, { readonly label: string; readonly fields: readonly string[] }>>;
export function tigerLinesUrl(layer: TigerLineLayer, box: { west: number; east: number; south: number; north: number }): string;
export function parseTigerLines(text: string, layer: TigerLineLayer): { type: 'FeatureCollection'; features: TigerFeature[] };

export interface OverpassWay {
  type: 'way';
  id: number;
  geometry: { lat: number; lon: number }[];
  tags: Record<string, string>;
}
export function parseOverpassBridges(text: string): { elements: OverpassWay[] };
