/** Types for scripts/lib/airports.mjs, so the unit tests and the bake scripts can import it. */
import type { z } from 'zod';

export type AirportTagKey = 'aeroway' | 'building' | 'building:levels' | 'height' | 'military' | 'name' | 'ref' | 'roof:shape' | 'surface' | 'width';
export const AIRPORT_TAG_KEYS: readonly AirportTagKey[];

export interface PinnedElement {
  id: number;
  tags: Partial<Record<AirportTagKey, string>>;
  /** `[lon, lat]` per node. */
  geometry: [number, number][];
}
export interface AirportsPinned {
  format: 'duluth-airports-osm';
  version: 1;
  elements: PinnedElement[];
}
export const AirportsPinnedSchema: z.ZodType<AirportsPinned>;
export function pinAirportAnswer(text: string): AirportsPinned;
export function serialisePinned(pinned: AirportsPinned): string;
export function parseAirportsPinned(text: string): AirportsPinned;

export type AirportKey = 'KDLH' | 'KDYT' | 'KSUW';
export const AIRPORTS: readonly { key: AirportKey; name: string; lon: number; lat: number; taxiwayWidthM: number }[];
export const AIRPORT_REACH_KM: number;
export const DEFAULT_RUNWAY_WIDTH_M: number;
export const AIRPORT_QUANTUM: 64;
export type ModelKind = 'terminal' | 'garage' | 'tower' | 'maintenance-hangar' | 'ang-hangar' | 'plant';
export interface ModelEntry {
  way: number;
  kind: ModelKind;
  heightM: number;
}
export const MODELS: readonly ModelEntry[];
export function assignAirport(lon: number, lat: number): AirportKey | null;
export function isPaved(surface: string | undefined): boolean;
export function parseWidthM(tag: string | undefined, fallback: number): number;
export function runwayNumbers(ref: string | undefined, bearingDeg: number): [number, number] | null;
export function bearingDeg(lon1: number, lat1: number, lon2: number, lat2: number): number;
export function quantiseLine(points: readonly (readonly [number, number] | number[])[]): number[];
export function quantiseRing(points: readonly (readonly [number, number] | number[])[]): number[];
export function modelRings(pinned: AirportsPinned): { model: ModelEntry; name: string | null; ring: [number, number][] }[];
