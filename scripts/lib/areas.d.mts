/** Types for scripts/lib/areas.mjs, so the unit tests can import it. */
import type { Pt } from './vector.mjs';

export type Position = number[];
type Geometry = { type: 'Polygon'; coordinates: Position[][] } | { type: 'MultiPolygon'; coordinates: Position[][][] };

export interface TigerAreaFeature {
  type: 'Feature';
  properties: { NAME: string; GEOID: string };
  geometry: Geometry;
}
export function parseTigerAreas(text: string): { type: 'FeatureCollection'; features: TigerAreaFeature[] };

export interface SuperiorNeighborhoodFeature {
  type: 'Feature';
  id: number;
  properties: { OBJECTID: number; NBRHOOD: string };
  geometry: Geometry;
}
export function parseSuperiorNeighborhoods(text: string): { type: 'FeatureCollection'; features: SuperiorNeighborhoodFeature[] };
export const SUPERIOR_NEIGHBORHOOD_LABELS: ReadonlyMap<string, string>;
export function superiorNeighborhoodLabel(raw: string): string;

export interface AirportWay {
  type: 'way';
  id: number;
  bounds: { minlat: number; minlon: number; maxlat: number; maxlon: number };
  geometry: { lat: number; lon: number }[];
  tags: { aeroway: 'aerodrome'; iata?: string; icao?: string; name: string; wikidata?: string };
}
export function parseOverpassAirport(text: string): { elements: AirportWay[]; databaseSnapshot: string };
export function reducedAirportText(elements: AirportWay[]): string;
export function parseAirportFile(text: string): { elements: AirportWay[] };

export interface AuthoredFeature {
  type: 'Feature';
  properties: { key: string; name: string; note: string };
  geometry: { type: 'Polygon'; coordinates: Position[][] };
}
export interface AuthoredAreas {
  type: 'FeatureCollection';
  format: 'duluth-authored-areas';
  version: number;
  author: string;
  date: string;
  features: AuthoredFeature[];
}
export function parseAuthoredAreas(text: string): AuthoredAreas;

export function landRemainder(
  town: Pt[][][],
  cutters: Pt[][][],
  isLand: (x: number, y: number) => boolean,
  opts: { step: number; kmPerPx: number },
): { remainderKm2: number; landKm2: number; waterKm2: number; largestLandPieceKm2: number };

export function clipRingToRect(ring: Pt[], w: number, h: number): Pt[];
export function ringWithinRing(inner: Pt[], outer: Pt[], tol?: number): boolean;
export function poleExcluding(rings: Pt[][], exclusions: Pt[][], precision?: number): { x: number; y: number; distance: number };
