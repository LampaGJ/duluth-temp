/** Types for scripts/lib/ways.mjs, so the unit tests and the typed callers can import it. */
export const TRAILS_BASE: string;
export const STREAMS_BASE: string;
export const PAGE_SIZE: number;
export const TRAIL_FIELDS: readonly ['Name', 'Hiking', 'MountainBiking', 'XCountrySkiing'];
export const STREAM_FIELDS: readonly ['STRM_NAME', 'TROUT_FLAG'];
export function trailsUrl(): string;
export function streamsUrl(offset: number): string;
/** The Overpass query of the ways capture: highway ways and stream or river ways in the map box, `out tags geom;`. */
export function waysQuery(): string;
/** The pinned text and record count an updater `finish` function returns (scripts/lib/update/assemble.mjs). */
export interface FinishedText {
  text: string;
  records: number;
}
/** The `finish` functions of the ways sources: the staged answers' texts in plan order to the pinned file the capture wrote. */
export function finishWaysOsm(answers: readonly string[]): FinishedText;
export function finishTrails(answers: readonly string[]): FinishedText;
export function finishStreams(answers: readonly string[]): FinishedText;

export type WayTagKey = 'access' | 'bicycle' | 'bridge' | 'foot' | 'footway' | 'highway' | 'name' | 'service' | 'surface' | 'tunnel' | 'waterway';
export const WAY_TAG_KEYS: readonly WayTagKey[];
export interface PinnedWay {
  id: number;
  tags: Partial<Record<WayTagKey, string>>;
  /** `[lon, lat]` per node. */
  geometry: [number, number][];
}
export interface WaysPinned {
  format: 'duluth-ways-osm';
  version: 1;
  elements: PinnedWay[];
}
export function pinOverpassWays(text: string): WaysPinned;
export function serialisePinnedWays(pinned: WaysPinned): string;
export function parseWaysPinned(text: string): WaysPinned;

export interface PinnedFeature<P> {
  properties: P;
  /** The line parts, each a list of `[lon, lat]`. */
  parts: [number, number][][];
}
export interface TrailProperties {
  Name: string | null;
  Hiking: string | null;
  MountainBiking: string | null;
  XCountrySkiing: string | null;
}
export interface StreamProperties {
  STRM_NAME: string | null;
  TROUT_FLAG: number | null;
}
export interface TrailsPinned {
  format: 'duluth-ways-trails';
  version: 1;
  features: PinnedFeature<TrailProperties>[];
}
export interface StreamsPinned {
  format: 'duluth-ways-streams';
  version: 1;
  features: PinnedFeature<StreamProperties>[];
}
export function pinTrails(text: string): TrailsPinned;
export function pinStreams(pageTexts: readonly string[]): StreamsPinned;
export function serialisePinnedFeatures(pinned: TrailsPinned | StreamsPinned): string;
export function parseTrailsPinned(text: string): TrailsPinned;
export function parseStreamsPinned(text: string): StreamsPinned;

export const DROPPED_AS_DRAWN: ReadonlySet<string>;
export type WayClassVerdict = { keep: true; class: string } | { keep: false; reason: 'drawn-as-road' | 'other-class' | 'tunnel' | 'sidewalk-or-crossing' | 'parking-or-driveway' };
export function classifyWay(tags: Record<string, string | undefined>): WayClassVerdict;
export const STREET_CLASSES: readonly ['residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'trunk'];
export const OVERLAP_CLASSES: ReadonlySet<string>;
export type StreetVerdict = { keep: true; class: (typeof STREET_CLASSES)[number] } | { keep: false; reason: 'motorway' | 'not-a-street' | 'tunnel' };
export function classifyStreet(tags: Record<string, string | undefined>): StreetVerdict;
export const OVERLAP_RADIUS_M: number;
export const OVERLAP_STEP_M: number;
export const OVERLAP_SHARE: number;
/** A uniform grid over the segments of the baked routes (grid pixels); see `makeRouteIndex` in ways.mjs. */
export interface RouteIndex {
  radius: number;
  cell: number;
  mPerPx: number;
  cells: Map<string, [number[], number[]][]>;
}
export function makeRouteIndex(routes: readonly (readonly number[][])[], mPerPx: number, radiusM?: number): RouteIndex;
export function shareAlongRoutes(line: readonly number[][], index: RouteIndex, stepM?: number): number;
export function isAlreadyDrawn(line: readonly number[][], index: RouteIndex, opts?: { stepM?: number; share?: number }): boolean;
export const OVERLAP_CUT_SHARE: number;
export function partsAwayFromRoutes(line: readonly number[][], index: RouteIndex, stepM?: number): number[][][];
export type WaterwayVerdict = { keep: true; class: 'stream' } | { keep: false; reason: 'other-class' | 'tunnel' };
export function classifyWaterway(tags: Record<string, string | undefined>): WaterwayVerdict;
export function trailClass(p: { Hiking: string | null; MountainBiking: string | null; XCountrySkiing: string | null }): 'hike' | 'bike' | 'multi' | 'ski' | 'other';
export function streamClass(p: { TROUT_FLAG: number | null; STRM_NAME?: string | null }): 'stream' | 'trout';

export function runsWhere(points: readonly number[][], keep: (p: number[]) => boolean): number[][][];
export function cutAndFinish(lines: readonly number[][][], grid: { width: number; height: number }, tolPx: number): number[][];
