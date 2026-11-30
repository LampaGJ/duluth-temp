/** Types for scripts/lib/districts.mjs, so the unit tests can import it. */

export type LonLat = [number, number];
export type CrossVertex = { cross: [string, string]; near?: LonLat };
export type AtVertex = { at: LonLat; why: string };
export type Vertex = CrossVertex | AtVertex;
export interface District {
  key: string;
  label: string;
  prep: 'in' | 'in the' | 'on' | 'at the';
  nodes: { name: string; lat: number; lon: number }[];
  basis: string;
  ring: Vertex[];
}
export interface DistrictDefinition {
  format: 'duluth-authored-districts';
  version: number;
  author: string;
  date: string;
  method: string;
  districts: District[];
}
export function parseDistrictDefinition(text: string): DistrictDefinition;
export function definitionStreetNames(definition: DistrictDefinition): string[];
export function streetQuery(names: readonly string[], box: { south: number; west: number; north: number; east: number }): string;
/** The name alternatives of a street query, as `streetQuery` writes them. */
export function streetPattern(names: readonly string[]): string;
export function missingStreetNames(names: readonly string[], elements: readonly { tags: { name: string } }[]): string[];

export interface StreetWay {
  type: 'way';
  id: number;
  tags: { name: string; highway: string };
  geometry: { lat: number; lon: number }[];
}
export function parseOverpassStreets(text: string): { elements: (StreetWay & { tags: Record<string, string> })[]; databaseSnapshot: string };
export function reducedStreetElements(elements: readonly StreetWay[]): string;
export function parseStreetFile(text: string): { elements: StreetWay[] };

export function resolveCross(
  ways: readonly StreetWay[],
  pair: readonly [string, string],
  near: { lat: number; lon: number },
  snapM: number,
): { lon: number; lat: number; distanceM: number; gapM: number };
type LooseVertex = { cross: readonly string[]; near?: readonly number[] } | { at: readonly number[]; why: string };
export function resolveRing(district: { key: string; ring: readonly LooseVertex[]; nodes?: District['nodes'] }, ways: readonly StreetWay[], snapM: number, maxFromHintM?: number): LonLat[];
export function ringSelfIntersects(ring: readonly (readonly number[])[]): boolean;
export function overlapAreaKm2(a: readonly (readonly number[])[], b: readonly (readonly number[])[], kmPerUnit: number, step: number): number;
