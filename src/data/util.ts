// Small pure helpers shared by the source normalisers and the merge. No clock, no network.
import { MAP_BOUNDS, OUTER_BOUNDS, OUTER_DISC } from '../contract';

/** Round to hundredths of a degree; never returns negative zero. */
export function round2(n: number): number {
  return Math.round(n * 100) / 100 + 0;
}

/** °F to °C, rounded to hundredths. */
export function fToC(f: number): number {
  return round2(((f - 32) * 5) / 9);
}

/**
 * One elevation in metres, or null. Anything that is not a number between -100 and 9000
 * (an empty string, a buoy's 1.037e+38) is nonsense and becomes null.
 */
export function cleanElevation(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= -100 && v <= 9000 ? v : null;
}

/** An ISO-8601 UTC string (`...Z`) from an offset time string or epoch milliseconds. */
export function toIsoUtc(t: string | number): string {
  return new Date(t).toISOString();
}

/** True when the point is inside the map area, edges included. */
export function inBounds(lat: number, lon: number): boolean {
  return (
    lon >= MAP_BOUNDS.west && lon <= MAP_BOUNDS.east && lat >= MAP_BOUNDS.south && lat <= MAP_BOUNDS.north
  );
}

/** True when the point is inside the outer box (OUTER_BOUNDS), edges included. */
export function inOuterBounds(lat: number, lon: number): boolean {
  return (
    lon >= OUTER_BOUNDS.west && lon <= OUTER_BOUNDS.east && lat >= OUTER_BOUNDS.south && lat <= OUTER_BOUNDS.north
  );
}

/** True when the point is inside the outer box and within OUTER_DISC.radiusKm of the map centre. */
export function inOuterDisc(lat: number, lon: number): boolean {
  return inOuterBounds(lat, lon) && distanceKm(OUTER_DISC, { lat, lon }) <= OUTER_DISC.radiusKm;
}

/** Great-circle distance in kilometres (haversine). */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371.0088;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
