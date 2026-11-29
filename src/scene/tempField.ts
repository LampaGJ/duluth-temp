/**
 * The continuous temperature field under the area fills: the forecast model grid, interpolated smoothly and brought to the
 * ground's height, then pulled toward the stations near each point. Pure: no clock, no randomness, no three.js.
 *
 * Height: Open-Meteo reports the height it used for each point (its `elevation`). Each grid value is moved to sea level with
 * the standard lapse rate, the sea-level values are interpolated, and the result is moved back up to the height of the point
 * asked for. A ridge and a valley between two grid points then differ the way the atmosphere usually does, and nothing else
 * is invented: with no model heights the plain interpolation is used.
 *
 * Stations: each station's residual (its reading minus the model at the station) spreads with a Gaussian kernel, and the
 * residuals of several stations are averaged by weight (`sum(w r) / max(1, sum(w))`). At a lone station the field equals
 * the reading; far from every station the weights vanish and the field is the model. A Gaussian has no edge, so a station
 * paints neither a dot nor a ring.
 */

/** Standard atmosphere lapse rate, degrees C per km of height. */
export const LAPSE_C_PER_KM = 6.5;
/** Spread of a station's residual, km (one standard deviation of the kernel). */
export const KERNEL_SIGMA_KM = 6;
/** A station is ignored beyond this distance, km (the kernel is under 0.02 there). */
export const KERNEL_CUTOFF_KM = 3 * KERNEL_SIGMA_KM;
/** The field is full strength out to this fraction of the disc radius, then fades smoothly to nothing at `FIELD_FADE_END`. */
export const FIELD_FADE_START = 0.7;
export const FIELD_FADE_END = 0.92;

/** The model grid: `tempC[row * lons.length + col]`, row 0 south, col 0 west; `elevM` in the same order (null: unknown). */
export interface FieldModel {
  lats: readonly number[];
  lons: readonly number[];
  tempC: readonly number[];
  elevM: readonly (number | null)[];
}

export interface FieldStation {
  lat: number;
  lon: number;
  tempC: number;
  /** Ground height at the station, metres; null: unknown (no height correction for this station). */
  elevM: number | null;
}

export interface FieldPoint {
  lat: number;
  lon: number;
  /** Ground height, metres; null: unknown. */
  elevM: number | null;
}

const KM_PER_DEG_LAT = 111.2;

/** Index of the cell left of `v` in an ascending axis, and the fraction across it; clamped to the axis. */
function cellOf(axis: readonly number[], v: number): { i: number; t: number } {
  const n = axis.length;
  if (n < 2 || v <= (axis[0] as number)) return { i: 0, t: 0 };
  if (v >= (axis[n - 1] as number)) return { i: n - 2, t: 1 };
  let i = 0;
  while (i < n - 2 && v > (axis[i + 1] as number)) i++;
  const a = axis[i] as number;
  const b = axis[i + 1] as number;
  return { i, t: (v - a) / (b - a) };
}

/** Catmull-Rom weights for the four samples around fraction `t`: smooth (C1) and exact on straight lines. */
function crWeights(t: number): [number, number, number, number] {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (-t3 + 2 * t2 - t),
    0.5 * (3 * t3 - 5 * t2 + 2),
    0.5 * (-3 * t3 + 4 * t2 + t),
    0.5 * (t3 - t2),
  ];
}

/** True when every model point has a height, so the lapse correction can be used. */
function hasHeights(model: FieldModel): boolean {
  return model.elevM.length === model.tempC.length && model.elevM.every((e) => e !== null);
}

/** Smooth interpolation of `values` (grid order) at (lat, lon), edges clamped. */
function interpolate(model: FieldModel, values: readonly number[], lat: number, lon: number): number {
  const nc = model.lons.length;
  const nr = model.lats.length;
  const cx = cellOf(model.lons, lon);
  const cy = cellOf(model.lats, lat);
  const wx = crWeights(cx.t);
  const wy = crWeights(cy.t);
  let sum = 0;
  for (let a = 0; a < 4; a++) {
    const r = Math.min(nr - 1, Math.max(0, cy.i - 1 + a));
    let row = 0;
    for (let b = 0; b < 4; b++) {
      const c = Math.min(nc - 1, Math.max(0, cx.i - 1 + b));
      row += (wx[b] as number) * (values[r * nc + c] as number);
    }
    sum += (wy[a] as number) * row;
  }
  return sum;
}

/** Model values moved to sea level, or null when the model has no heights. */
function seaLevel(model: FieldModel): number[] | null {
  if (!hasHeights(model)) return null;
  return model.tempC.map((t, i) => t + (LAPSE_C_PER_KM * (model.elevM[i] as number)) / 1000);
}

function modelAtWith(model: FieldModel, sea: number[] | null, lat: number, lon: number, elevM: number | null): number {
  if (sea === null || elevM === null) return interpolate(model, model.tempC, lat, lon);
  return interpolate(model, sea, lat, lon) - (LAPSE_C_PER_KM * elevM) / 1000;
}

/** The model temperature at (lat, lon) and a ground height in metres (null: no height correction). */
export function modelAt(model: FieldModel, lat: number, lon: number, elevM: number | null): number {
  return modelAtWith(model, seaLevel(model), lat, lon, elevM);
}

/** The field, degrees C, at each point, in the order given. */
export function buildField(model: FieldModel, stations: readonly FieldStation[], points: readonly FieldPoint[]): Float32Array {
  const sea = seaLevel(model);
  const lat0 = model.lats.length > 0 ? ((model.lats[0] as number) + (model.lats[model.lats.length - 1] as number)) / 2 : 46.8;
  const kmPerDegLon = KM_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180);
  const st = stations.map((s) => ({
    x: s.lon * kmPerDegLon,
    y: s.lat * KM_PER_DEG_LAT,
    r: s.tempC - modelAtWith(model, sea, s.lat, s.lon, s.elevM),
  }));
  const inv2s2 = 1 / (2 * KERNEL_SIGMA_KM * KERNEL_SIGMA_KM);
  const cut2 = KERNEL_CUTOFF_KM * KERNEL_CUTOFF_KM;
  const out = new Float32Array(points.length);
  points.forEach((p, k) => {
    const base = modelAtWith(model, sea, p.lat, p.lon, p.elevM);
    const px = p.lon * kmPerDegLon;
    const py = p.lat * KM_PER_DEG_LAT;
    let sw = 0;
    let swr = 0;
    for (const s of st) {
      const dx = s.x - px;
      const dy = s.y - py;
      const d2 = dx * dx + dy * dy;
      if (d2 > cut2) continue;
      const w = Math.exp(-d2 * inv2s2);
      sw += w;
      swr += w * s.r;
    }
    out[k] = base + (sw > 0 ? swr / Math.max(1, sw) : 0);
  });
  return out;
}

/** Strength 0..1 of the field at `distanceKm` from the disc centre: 1, then a smoothstep down to 0 between the fade fractions. */
export function fieldFade(distanceKm: number, radiusKm: number): number {
  if (!(radiusKm > 0)) return 0;
  const a = FIELD_FADE_START * radiusKm;
  const b = FIELD_FADE_END * radiusKm;
  if (distanceKm <= a) return 1;
  if (distanceKm >= b) return 0;
  const t = (b - distanceKm) / (b - a);
  return t * t * (3 - 2 * t);
}
