/**
 * The field texture: the continuous temperature field (tempField.ts) sampled on a square of texels over the outer disc,
 * coloured by the map's colour scale, with the rim fade in alpha. Sampled in world x/z by the neighborhood ground stage
 * (hoodOverlay.ts) on both the inner ground and the outer disc, so the two meshes read one texture and meet without a seam.
 * Pure: the caller makes the three.js texture.
 */

import type { OuterModelField, Station } from '../contract';
import type { LonLat } from '../geo';
import { airHeadlineStations } from '../ui/summary';
import { buildField, fieldFade, type FieldPoint, type FieldStation } from './tempField';

/** Texels per side: 128 over the disc's 138 km square, about 1.1 km each, smoothed further by linear filtering. */
export const FIELD_TEXELS = 128;

/** The stations the field may use: fresh, not suspect, air, position set (the area averages' rule). */
export function fieldStations<T extends Pick<Station, 'stale' | 'suspect' | 'headline' | 'positionNotSet'>>(stations: readonly T[]): T[] {
  return airHeadlineStations(stations).filter((s) => !s.positionNotSet);
}

export interface FieldTexelInput {
  model: OuterModelField;
  stations: readonly Station[];
  /** Disc radius, world km; the texture covers the square from -R to R in x and z. */
  radiusKm: number;
  /** Texels per side. */
  n?: number;
  worldToLonLat: (x: number, z: number) => LonLat;
  /** Ground height in metres at a point (the terrain the field lies on), or null. */
  groundM: (lon: number, lat: number) => number | null;
  /** sRGB bytes of a temperature (the colour scale). */
  colour: (c: number) => readonly [number, number, number];
}

export interface FieldTexels {
  n: number;
  /** RGBA bytes, row r is world z = -R + (r + 0.5) * 2R / n (north first), column c is x likewise. */
  rgba: Uint8Array;
  /** The field, degrees C, per texel. */
  tempC: Float32Array;
  /** How many stations corrected the field. */
  stationCount: number;
}

export function fieldTexels(input: FieldTexelInput): FieldTexels {
  const n = input.n ?? FIELD_TEXELS;
  const R = input.radiusKm;
  const points: FieldPoint[] = [];
  const fade: number[] = [];
  for (let r = 0; r < n; r++) {
    const z = -R + ((r + 0.5) * 2 * R) / n;
    for (let c = 0; c < n; c++) {
      const x = -R + ((c + 0.5) * 2 * R) / n;
      const ll = input.worldToLonLat(x, z);
      points.push({ lat: ll.lat, lon: ll.lon, elevM: input.groundM(ll.lon, ll.lat) });
      fade.push(fieldFade(Math.hypot(x, z), R));
    }
  }
  const used = fieldStations(input.stations);
  const stations: FieldStation[] = used.map((s) => ({
    lat: s.lat,
    lon: s.lon,
    tempC: s.headline.tempC,
    elevM: input.groundM(s.lon, s.lat) ?? s.stationElevM,
  }));
  const model = { lats: input.model.lats, lons: input.model.lons, tempC: input.model.tempC, elevM: input.model.elevM };
  const tempC = buildField(model, stations, points);
  const rgba = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k++) {
    // Every texel carries its colour, even at alpha 0, so linear filtering at the fade never pulls toward black.
    const a = fade[k] as number;
    const rgb = input.colour(tempC[k] as number);
    rgba[k * 4] = rgb[0];
    rgba[k * 4 + 1] = rgb[1];
    rgba[k * 4 + 2] = rgb[2];
    rgba[k * 4 + 3] = Math.round(a * 255);
  }
  return { n, rgba, tempC, stationCount: stations.length };
}
