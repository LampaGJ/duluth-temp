/**
 * Terrain texture maths: hillshade, land colour, model-field sampling and the
 * pixel painter. Pure (typed arrays in, typed arrays out); no DOM, no three.js.
 */

import { hexToRgb, type RGB } from './colorScale';

export const LIGHT_AZIMUTH_DEG = 315;
export const LIGHT_ALTITUDE_DEG = 45;
/** Slope multiplier used for shading only. Larger than the mesh exaggeration so Duluth's gentle grades still read as relief. */
export const VERTICAL_FACTOR = 6;

/**
 * Brightness multiplier for a hillshade value 0..1. Level ground (0.707 at a 45°
 * sun) stays near 1; slopes facing the light brighten, slopes facing away darken.
 */
export function shadeFactor(hillshadeValue: number): number {
  return Math.min(1.3, 0.3 + hillshadeValue);
}

export const WATER_RGB: [number, number, number] = hexToRgb('#12283a');
/** Pixels at or below `waterLevelM + WATER_MARGIN_M` count as water. */
export const WATER_MARGIN_M = 0.3;

const LAND_STOPS: { m: number; rgb: RGB }[] = [
  { m: 183, rgb: hexToRgb('#3a4640') },
  { m: 300, rgb: hexToRgb('#566152') },
  { m: 450, rgb: hexToRgb('#85836b') },
];

/** Muted land colour by elevation, interpolated and clamped to the end stops. */
export function landColor(elevM: number): [number, number, number] {
  const first = LAND_STOPS[0] as { m: number; rgb: RGB };
  const last = LAND_STOPS[LAND_STOPS.length - 1] as { m: number; rgb: RGB };
  if (elevM <= first.m) return [first.rgb[0], first.rgb[1], first.rgb[2]];
  if (elevM >= last.m) return [last.rgb[0], last.rgb[1], last.rgb[2]];
  for (let k = 0; k < LAND_STOPS.length - 1; k++) {
    const a = LAND_STOPS[k] as { m: number; rgb: RGB };
    const b = LAND_STOPS[k + 1] as { m: number; rgb: RGB };
    if (elevM <= b.m) {
      const t = (elevM - a.m) / (b.m - a.m);
      return [a.rgb[0] + (b.rgb[0] - a.rgb[0]) * t, a.rgb[1] + (b.rgb[1] - a.rgb[1]) * t, a.rgb[2] + (b.rgb[2] - a.rgb[2]) * t];
    }
  }
  return [last.rgb[0], last.rgb[1], last.rgb[2]];
}

/**
 * Horn's method hillshade, 0..1. `heights` in metres, row 0 is the north edge,
 * `cellM` the ground size of one pixel in metres. The edge pixels reuse their
 * nearest neighbour. Flat ground returns sin(altitude).
 */
export function hillshade(
  heights: Float32Array,
  width: number,
  height: number,
  cellM: number,
  azimuthDeg = LIGHT_AZIMUTH_DEG,
  altitudeDeg = LIGHT_ALTITUDE_DEG,
  zFactor = VERTICAL_FACTOR,
): Float32Array {
  const out = new Float32Array(width * height);
  const az = (azimuthDeg * Math.PI) / 180;
  const alt = (altitudeDeg * Math.PI) / 180;
  // Unit vector toward the light, in (east, north, up).
  const lx = Math.sin(az) * Math.cos(alt);
  const ly = Math.cos(az) * Math.cos(alt);
  const lz = Math.sin(alt);
  const at = (i: number, j: number) =>
    heights[Math.min(height - 1, Math.max(0, j)) * width + Math.min(width - 1, Math.max(0, i))] ?? 0;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const a = at(i - 1, j - 1);
      const b = at(i, j - 1);
      const c = at(i + 1, j - 1);
      const d = at(i - 1, j);
      const f = at(i + 1, j);
      const g = at(i - 1, j + 1);
      const h = at(i, j + 1);
      const k = at(i + 1, j + 1);
      const dzdEast = (c + 2 * f + k - (a + 2 * d + g)) / (8 * cellM);
      const dzdNorth = (a + 2 * b + c - (g + 2 * h + k)) / (8 * cellM);
      // Surface normal of z = f(east, north), vertical exaggeration applied to the slopes.
      const nx = -dzdEast * zFactor;
      const ny = -dzdNorth * zFactor;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const dot = (nx * lx + ny * ly + nz * lz) / len;
      out[j * width + i] = Math.min(1, Math.max(0, dot));
    }
  }
  return out;
}

/** The part of a ModelField the sampler reads. */
export interface FieldGrid {
  cols: number;
  rows: number;
  lats: readonly number[];
  lons: readonly number[];
  /** `tempC[row * cols + col]`; row 0 is the south edge. */
  tempC: readonly number[];
}

/** Index i and fraction t so that value = v[i] * (1 - t) + v[i + 1] * t; clamped at both ends. */
function bracket(axis: readonly number[], x: number): { i: number; t: number } {
  const n = axis.length;
  if (n < 2 || x <= (axis[0] as number)) return { i: 0, t: 0 };
  if (x >= (axis[n - 1] as number)) return { i: n - 2, t: 1 };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((axis[mid] as number) <= x) lo = mid;
    else hi = mid;
  }
  const a = axis[lo] as number;
  const b = axis[hi] as number;
  return { i: lo, t: b === a ? 0 : (x - a) / (b - a) };
}

/**
 * Model temperature at every texture pixel, bilinear in lon/lat. `colLon` gives
 * each pixel column's longitude and `rowLat` each pixel row's latitude (row 0
 * is the north edge, as in the texture). Points beyond the field's extent take
 * the nearest edge value.
 */
export function sampleField(field: FieldGrid, colLon: Float64Array, rowLat: Float64Array): Float32Array {
  const width = colLon.length;
  const height = rowLat.length;
  const out = new Float32Array(width * height);
  const cols = Array.from(colLon, (lon) => bracket(field.lons, lon));
  const colI = Int32Array.from(cols, (c) => c.i);
  const colT = Float64Array.from(cols, (c) => c.t);
  const v = (col: number, row: number) => field.tempC[row * field.cols + Math.min(col, field.cols - 1)] ?? 0;
  for (let j = 0; j < height; j++) {
    const { i: r, t: tr } = bracket(field.lats, rowLat[j] as number);
    const r1 = Math.min(r + 1, field.rows - 1);
    for (let i = 0; i < width; i++) {
      const c = colI[i] as number;
      const tc = colT[i] as number;
      const south = v(c, r) * (1 - tc) + v(c + 1, r) * tc;
      const north = v(c, r1) * (1 - tc) + v(c + 1, r1) * tc;
      out[j * width + i] = south * (1 - tr) + north * tr;
    }
  }
  return out;
}

export interface PaintArgs {
  width: number;
  height: number;
  /** Metres, already clamped to the water level. */
  heights: Float32Array;
  /** 0..1 per pixel. */
  hillshade: Float32Array;
  waterLevelM: number | null;
  /** The model layer: per-pixel Celsius and a colour function. Omit for the plain map. */
  model?: { tempC: Float32Array; rgbAtC: (c: number) => RGB };
}

const LAND_MIX = 0.65;
const WATER_MIX = 0.45;

/** RGBA bytes for the terrain texture. */
export function paintTerrain(args: PaintArgs): Uint8ClampedArray {
  const { width, height, heights, waterLevelM, model } = args;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    const elev = heights[p] as number;
    const water = waterLevelM !== null && elev <= waterLevelM + WATER_MARGIN_M;
    const base: RGB = water ? WATER_RGB : landColor(elev);
    const shade = water ? 1 : shadeFactor(args.hillshade[p] as number);
    let r = base[0];
    let g = base[1];
    let b = base[2];
    if (model) {
      const t = model.rgbAtC(model.tempC[p] as number);
      const mix = water ? WATER_MIX : LAND_MIX;
      r = r * (1 - mix) + t[0] * mix;
      g = g * (1 - mix) + t[1] * mix;
      b = b * (1 - mix) + t[2] * mix;
    }
    const o = p * 4;
    out[o] = Math.round(r * shade);
    out[o + 1] = Math.round(g * shade);
    out[o + 2] = Math.round(b * shade);
    out[o + 3] = 255;
  }
  return out;
}
