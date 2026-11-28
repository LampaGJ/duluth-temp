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

/** An aerial photo laid over the terrain: RGBA bytes at its own (finer) resolution. */
export interface PhotoPixels {
  width: number;
  height: number;
  /** `width * height * 4` bytes, row 0 is the north edge, as in the elevation grid. */
  data: Uint8ClampedArray;
}

export interface PaintArgs {
  /** Size of the elevation grid: `heights`, `hillshade` and `model.tempC` all have this size. */
  width: number;
  height: number;
  /** Metres, already clamped to the water level. */
  heights: Float32Array;
  /** 0..1 per pixel. */
  hillshade: Float32Array;
  waterLevelM: number | null;
  /** The model layer: per-pixel Celsius and a colour function. Omit for the plain map. */
  model?: { tempC: Float32Array; rgbAtC: (c: number) => RGB };
  /**
   * An aerial photo covering exactly the same ground as the grid. When given, the output has the
   * PHOTO's size and the grid values are sampled bilinearly. Omit for the plain map.
   */
  photo?: PhotoPixels;
}

const LAND_MIX = 0.65;
const WATER_MIX = 0.45;

/** The photo is multiplied by this before it is laid on the land, to take the edge off its brightness. */
export const PHOTO_DIM = 0.9;
/** Share of the plain land colour blended into the dimmed photo, so the land does not turn harsh green. */
export const PHOTO_LAND_BLEND = 0.15;
/** A land photo pixel whose r, g and b are all below this is no-data (black) and takes the plain land colour. */
export const PHOTO_NODATA_MAX = 8;

/** RGBA bytes for the terrain texture. With `photo`, the output has the photo's size (see `PaintArgs`). */
export function paintTerrain(args: PaintArgs): Uint8ClampedArray {
  if (args.photo) return paintPhoto(args, args.photo);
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

/** Grid position of each output pixel centre along one axis: lower index and the fraction toward the next. */
function axisSamples(outN: number, gridN: number): { i0: Int32Array; i1: Int32Array; t: Float32Array } {
  const i0 = new Int32Array(outN);
  const i1 = new Int32Array(outN);
  const t = new Float32Array(outN);
  const scale = gridN / outN;
  for (let k = 0; k < outN; k++) {
    // Pixel centres: output centre (k + 0.5) in grid units, minus the grid's own half-pixel offset.
    const g = Math.min(gridN - 1, Math.max(0, (k + 0.5) * scale - 0.5));
    const lo = Math.min(gridN - 1, Math.floor(g));
    i0[k] = lo;
    i1[k] = Math.min(gridN - 1, lo + 1);
    t[k] = g - lo;
  }
  return { i0, i1, t };
}

/**
 * The photo path of `paintTerrain`. Water (by the bilinearly sampled elevation) is painted as on the
 * plain map; land is the photo, dimmed and eased toward the plain land colour, then mixed with the model
 * layer (its colour sampled bilinearly from the grid) and shaded. A typed-array loop: nothing is allocated per pixel.
 */
function paintPhoto(args: PaintArgs, photo: PhotoPixels): Uint8ClampedArray {
  const { width: gw, height: gh, heights, hillshade: hs, waterLevelM, model } = args;
  const { width: pw, height: ph, data } = photo;
  const out = new Uint8ClampedArray(pw * ph * 4);
  const cols = axisSamples(pw, gw);
  const rows = axisSamples(ph, gh);
  const waterLimit = waterLevelM === null ? -Infinity : waterLevelM + WATER_MARGIN_M;
  const keep = 1 - PHOTO_LAND_BLEND;
  const photoR = PHOTO_DIM * keep;
  // The model colour is looked up once per grid cell (not per photo pixel) and then sampled bilinearly like the rest.
  let modelRgb: Float32Array | null = null;
  if (model) {
    modelRgb = new Float32Array(gw * gh * 3);
    for (let p = 0; p < gw * gh; p++) {
      const t = model.rgbAtC(model.tempC[p] as number);
      modelRgb[p * 3] = t[0];
      modelRgb[p * 3 + 1] = t[1];
      modelRgb[p * 3 + 2] = t[2];
    }
  }
  const waterR = WATER_RGB[0];
  const waterG = WATER_RGB[1];
  const waterB = WATER_RGB[2];

  for (let j = 0; j < ph; j++) {
    const ra = (rows.i0[j] as number) * gw;
    const rb = (rows.i1[j] as number) * gw;
    const ty = rows.t[j] as number;
    for (let i = 0; i < pw; i++) {
      const ca = cols.i0[i] as number;
      const cb = cols.i1[i] as number;
      const tx = cols.t[i] as number;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const a = ra + ca;
      const b = ra + cb;
      const c = rb + ca;
      const d = rb + cb;
      const elev = (heights[a] as number) * w00 + (heights[b] as number) * w10 + (heights[c] as number) * w01 + (heights[d] as number) * w11;
      const water = elev <= waterLimit;
      let r: number;
      let g: number;
      let bl: number;
      let shade = 1;
      if (water) {
        r = waterR;
        g = waterG;
        bl = waterB;
      } else {
        shade = shadeFactor((hs[a] as number) * w00 + (hs[b] as number) * w10 + (hs[c] as number) * w01 + (hs[d] as number) * w11);
        const land = landColor(elev);
        const o = (j * pw + i) * 4;
        const pr = data[o] as number;
        const pg = data[o + 1] as number;
        const pb = data[o + 2] as number;
        if (pr < PHOTO_NODATA_MAX && pg < PHOTO_NODATA_MAX && pb < PHOTO_NODATA_MAX) {
          r = land[0];
          g = land[1];
          bl = land[2];
        } else {
          r = pr * photoR + land[0] * PHOTO_LAND_BLEND;
          g = pg * photoR + land[1] * PHOTO_LAND_BLEND;
          bl = pb * photoR + land[2] * PHOTO_LAND_BLEND;
        }
      }
      if (modelRgb) {
        const mr = (modelRgb[a * 3] as number) * w00 + (modelRgb[b * 3] as number) * w10 + (modelRgb[c * 3] as number) * w01 + (modelRgb[d * 3] as number) * w11;
        const mg = (modelRgb[a * 3 + 1] as number) * w00 + (modelRgb[b * 3 + 1] as number) * w10 + (modelRgb[c * 3 + 1] as number) * w01 + (modelRgb[d * 3 + 1] as number) * w11;
        const mb = (modelRgb[a * 3 + 2] as number) * w00 + (modelRgb[b * 3 + 2] as number) * w10 + (modelRgb[c * 3 + 2] as number) * w01 + (modelRgb[d * 3 + 2] as number) * w11;
        const mix = water ? WATER_MIX : LAND_MIX;
        r = r * (1 - mix) + mr * mix;
        g = g * (1 - mix) + mg * mix;
        bl = bl * (1 - mix) + mb * mix;
      }
      const o = (j * pw + i) * 4;
      out[o] = Math.round(r * shade);
      out[o + 1] = Math.round(g * shade);
      out[o + 2] = Math.round(bl * shade);
      out[o + 3] = 255;
    }
  }
  return out;
}
