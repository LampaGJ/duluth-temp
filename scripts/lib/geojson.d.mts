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
  properties: { NAME: string | null; RTTYP: string | null; MTFCC: string };
  geometry: { type: 'LineString'; coordinates: Position[] } | { type: 'MultiLineString'; coordinates: Position[][] };
}
export function parseTigerLines(text: string): { type: 'FeatureCollection'; features: TigerFeature[] };

export interface OverpassWay {
  type: 'way';
  id: number;
  geometry: { lat: number; lon: number }[];
  tags: Record<string, string>;
}
export function parseOverpassBridges(text: string): { elements: OverpassWay[] };
