/** Types for scripts/lib/lines.mjs, so the unit tests can import it. */
import type { Pt } from './vector.mjs';

export function parseRoute(name: string | null, rttyp: string | null): { ref: string; cls: 'interstate' | 'us' | 'state' } | null;
export function railOperator(name: string | null): 'BNSF' | 'CN' | 'CPKC' | 'UP' | 'North Shore Scenic' | 'other';
export function makeIsWater(heights: ArrayLike<number>, width: number, height: number, waterLevelM: number, marginM?: number): (x: number, y: number) => boolean;
export function waterSpans(points: Pt[], isWater: (x: number, y: number) => boolean, step?: number): [number, number][];
export function simplifyPinned(points: Pt[], tol: number, pins: Set<number>): { points: Pt[]; index: number[] };
export const MIN_SPAN_PX: number;
export function finishLine(dense: Pt[], tolPx: number, isWater: ((x: number, y: number) => boolean) | null, minSpanPx?: number): { points: number[]; water: number[] };

export interface OsmWayInput {
  type: 'way';
  id: number;
  geometry: { lat: number; lon: number }[];
  tags: Record<string, string>;
}
export interface BridgeChain {
  kind: 'road' | 'rail';
  name: string | null;
  movable: boolean;
  wayIds: number[];
  points: Pt[];
}
export function chainBridges(ways: OsmWayInput[], project: (lon: number, lat: number) => Pt): BridgeChain[];

export const AERIAL_LIFT_WAY: number;
export const GRASSY_POINT_WAYS: number[];
export function pickLandmarks(bridges: { kind: 'road' | 'rail'; name: string | null; movable: boolean; overWater: boolean; wayIds: number[] }[]): Map<string, number[]>;

export const OLIVER_RAIL_WAY: number;
export const STREET_NAMES: string[];
export const STREET_REF: string;
export function parseTigerStreets(text: string): {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    properties: { NAME: string; MTFCC: string };
    geometry: { type: 'LineString'; coordinates: [number, number][] } | { type: 'MultiLineString'; coordinates: [number, number][][] };
  }[];
};
