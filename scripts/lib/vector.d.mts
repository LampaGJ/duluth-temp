/** Types for scripts/lib/vector.mjs, so the unit tests can import it. */
export type Pt = [number, number];

export interface GridIdentity {
  zoom: number;
  originPx: { x: number; y: number };
  width: number;
  height: number;
}

export const QUANTUM: 8;
export function gridProjector(grid: GridIdentity): (lon: number, lat: number) => Pt;
export function metresPerPixel(grid: GridIdentity): number;
export function quantise(v: number): number;
export function dequantise(q: number): number;
export function distanceToSegment(p: Pt, a: Pt, b: Pt): number;
export function simplifyPolyline(points: Pt[], tol: number): Pt[];
export function openRing(ring: Pt[]): Pt[];
export function simplifyRing(ring: Pt[], tol: number): Pt[];
export function ringArea(ring: Pt[]): number;
export function pointInRings(x: number, y: number, rings: Pt[][]): boolean;
export function distanceToRings(x: number, y: number, rings: Pt[][]): number;
export function polylabel(rings: Pt[][], precision?: number): { x: number; y: number; distance: number };
export function normaliseAxisDeg(deg: number): number;
export function resampleRing(ring: Pt[], n: number): Pt[];
export function principalAxisDeg(ring: Pt[]): number;
export function extentThrough(rings: Pt[][], anchor: Pt, angleDeg: number): { along: number; across: number };
export function sphericalRingAreaKm2(ring: Pt[]): number;
export function clipPolyline(points: Pt[], w: number, h: number): Pt[][];
export function polylineLength(points: Pt[]): number;
export function mergeTouching(lines: Pt[][], snap: number): Pt[][];
export function mergeTouchingWithMembers(lines: Pt[][], snap: number): { points: Pt[]; members: number[] }[];
