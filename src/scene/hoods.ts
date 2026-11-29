/**
 * Neighborhood averages, the ground height under a flag, the flag atlas packer, the wind per neighborhood, the overlay's
 * per-neighborhood styles, the table rows, and the place phrase of the summary's low and high. Everything here is pure.
 */

import { bearingDeg, haversineKm } from '../geo';
import type { ModelField, Station } from '../contract';
import { windToVector } from '../data/wind';
import { formatTemp, type Unit } from '../ui/format';
import { airHeadlineStations } from '../ui/summary';
import { AREA_KINDS, NEIGHBORHOOD_QUANTUM, meanByNeighborhood, neighborhoodAt, toQuantisedPx, type AreaKind, type Neighborhood, type NeighborhoodMean } from './neighborhoodData';
import type { GridIdentity } from './photo';
import { PLACES } from './places';

// ---- averages ------------------------------------------------------------------------------------------

/**
 * The mean of the colour scale's readings (fresh, non-suspect air headlines: `airHeadlineStations`) inside each neighborhood,
 * leaving out stations whose position is not set, in the order given. A neighborhood with no reading has `meanC` null.
 */
export function hoodAverages(neighborhoods: readonly Neighborhood[], stations: readonly Station[], grid: GridIdentity): NeighborhoodMean[] {
  const readings = airHeadlineStations(stations)
    .filter((s) => !s.positionNotSet) // a default position says nothing about this neighborhood
    .map((s) => ({ ...toQuantisedPx(grid, s.lon, s.lat), tempC: s.headline.tempC }));
  return meanByNeighborhood(neighborhoods, readings);
}

// ---- ground height ---------------------------------------------------------------------------------------

/**
 * The height of the drawn terrain mesh (km of metres / 1000 not applied: metres) at grid position (u, v) in pixels from the
 * north-west corner: bilinear between the mesh's own vertices, which sit every `step` samples (the last row and column at the
 * edge), so a flag stands on the surface that is drawn, not the finer grid under it.
 */
export function meshHeightM(heights: Float32Array, width: number, height: number, step: number, u: number, v: number): number {
  const axis = (f: number, n: number): [number, number, number] => {
    const c = Math.min(Math.max(f, 0), n - 1);
    let i0 = Math.floor(c / step) * step;
    if (i0 >= n - 1) i0 = Math.max(0, n - 1 - ((n - 1) % step || step));
    const i1 = Math.min(i0 + step, n - 1);
    return [i0, i1, i1 > i0 ? (c - i0) / (i1 - i0) : 0];
  };
  const [i0, i1, tx] = axis(u - 0.5, width);
  const [j0, j1, ty] = axis(v - 0.5, height);
  const h = (i: number, j: number) => heights[j * width + i] ?? 0;
  const top = h(i0, j0) * (1 - tx) + h(i1, j0) * tx;
  const bottom = h(i0, j1) * (1 - tx) + h(i1, j1) * tx;
  return top * (1 - ty) + bottom * ty;
}

// ---- overlay styles --------------------------------------------------------------------------------------

export interface HoodStyle {
  id: number;
  /** The scale colour of the average (0..255), or null for the faint no-data wash. */
  fill: readonly [number, number, number] | null;
}

export function overlayStyles(
  neighborhoods: readonly Neighborhood[],
  means: readonly NeighborhoodMean[],
  rgbAtC: (c: number) => readonly [number, number, number],
): HoodStyle[] {
  const byId = new Map(means.map((m) => [m.id, m.meanC]));
  return neighborhoods.map((n) => {
    const m = byId.get(n.id) ?? null;
    return { id: n.id, fill: m === null ? null : rgbAtC(m) };
  });
}

// ---- table -------------------------------------------------------------------------------------------------

/** The heading of each kind of area in the table, in the order the groups are listed (an official neighborhood first). */
export const AREA_KIND_TITLES: Readonly<Record<AreaKind, string>> = {
  official: 'Official neighborhoods',
  unofficial: 'Unofficial areas',
  'town-neighborhood': 'Superior neighborhoods',
  town: 'Towns and townships',
};

export interface HoodRow {
  id: number;
  name: string;
  kind: AreaKind;
  count: number;
  average: string;
}

/** One row per area: grouped by kind in the order of `AREA_KIND_TITLES`, then by name; its readings and its average in the unit ("no readings" when none). */
export function hoodTableRows(neighborhoods: readonly Neighborhood[], means: readonly NeighborhoodMean[], unit: Unit): HoodRow[] {
  const byId = new Map(means.map((m) => [m.id, m]));
  const groupOf = (kind: AreaKind) => AREA_KINDS.indexOf(kind);
  return neighborhoods
    .map((n) => {
      const m = byId.get(n.id);
      const meanC = m?.meanC ?? null;
      return { id: n.id, name: n.label, kind: n.kind ?? 'official', count: m?.count ?? 0, average: meanC === null ? 'no readings' : formatTemp(meanC, unit, 1) };
    })
    .sort((a, b) => groupOf(a.kind) - groupOf(b.kind) || a.name.localeCompare(b.name, 'en'));
}

// ---- place phrase ------------------------------------------------------------------------------------------

/** A town is named when the point is within this distance of it, km. */
export const NEAR_PLACE_KM = 8;
/** Downtown Duluth: the compass phrase is measured from here. */
export const DOWNTOWN = { lat: 46.7867, lon: -92.1005 } as const;

const EIGHT = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const;

/** The neighborhoods and the grid their outlines are in; null while the file is not loaded (or failed). */
export type HoodLookup = { neighborhoods: readonly Neighborhood[]; grid: GridIdentity } | null;

/**
 * Where a point is, for the summary's low and high, never a station name: "in Piedmont Heights" inside any area (an official
 * neighborhood, an unofficial area such as "at the Airport", a town), else "near Hermantown" within `NEAR_PLACE_KM` of a listed
 * place, else "14 km north-west of downtown".
 */
export function placePhrase(point: { lat: number; lon: number }, hoods: HoodLookup): string {
  if (hoods) {
    const q = toQuantisedPx(hoods.grid, point.lon, point.lat);
    const n = neighborhoodAt(hoods.neighborhoods, q.xQ, q.yQ);
    if (n) return `${n.prep ?? 'in'} ${n.label}`;
  }
  let best: { name: string; km: number } | null = null;
  for (const p of PLACES) {
    const km = haversineKm(point.lat, point.lon, p.lat, p.lon);
    if (km <= NEAR_PLACE_KM && (!best || km < best.km)) best = { name: p.name, km };
  }
  if (best) return `near ${best.name}`;
  const km = haversineKm(DOWNTOWN.lat, DOWNTOWN.lon, point.lat, point.lon);
  const dir = EIGHT[Math.round(bearingDeg(DOWNTOWN.lat, DOWNTOWN.lon, point.lat, point.lon) / 45) % 8] ?? 'north';
  return `${Math.round(km)} km ${dir} of downtown`;
}

// ---- label atlas -------------------------------------------------------------------------------------------

export interface AtlasRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Shelf-pack rectangles (integer pixels) into one atlas no wider than `maxSide`, tallest first (ties by input order), with
 * `pad` pixels around each. Returns the rectangles in input order and the atlas size, or null when they do not fit in
 * `maxSide` x `maxSide`. Deterministic.
 */
export function packAtlas(sizes: readonly { w: number; h: number }[], maxSide: number, pad = 2): { rects: AtlasRect[]; width: number; height: number } | null {
  const order = sizes.map((s, i) => i).sort((a, b) => (sizes[b] as { h: number }).h - (sizes[a] as { h: number }).h || a - b);
  const rects: AtlasRect[] = new Array<AtlasRect>(sizes.length);
  let x = 0;
  let y = 0;
  let shelf = 0;
  let width = 0;
  for (const i of order) {
    const s = sizes[i] as { w: number; h: number };
    const w = s.w + 2 * pad;
    const h = s.h + 2 * pad;
    if (w > maxSide) return null;
    if (x + w > maxSide) {
      y += shelf;
      x = 0;
      shelf = 0;
    }
    rects[i] = { x: x + pad, y: y + pad, w: s.w, h: s.h };
    x += w;
    shelf = Math.max(shelf, h);
    width = Math.max(width, x);
  }
  const height = y + shelf;
  return height > maxSide ? null : { rects, width, height };
}

/** A cloth's (u, v) (v = 1 at its top) mapped into its rectangle of an atlas drawn with v = 1 at the canvas top. */
export function atlasUv(r: AtlasRect, atlasW: number, atlasH: number, u: number, v: number): [number, number] {
  return [(r.x + u * r.w) / atlasW, 1 - (r.y + (1 - v) * r.h) / atlasH];
}

// ---- wind per neighborhood ---------------------------------------------------------------------------------

/** An area with no station inside averages the nearest stations that have a wind direction and lie within this distance of its anchor, km. */
export const WIND_NEARBY_KM = 15;
/** How many of the nearest stations the fallback averages. */
export const WIND_NEAREST_COUNT = 4;
/** The distance of a station from an anchor counts as at least this much in the weights, km, so one very close station cannot swamp the rest. */
export const WIND_MIN_KM = 0.5;

/** Where an area's wind came from: stations inside it, stations within `WIND_NEARBY_KM`, the model wind grid, or the nearest stations at any distance. */
export type HoodWindSource = 'inside' | 'nearby' | 'model' | 'distant';

export interface HoodWind {
  /** Mean sustained speed, m/s. */
  speedMs: number;
  /** Where the wind blows FROM, degrees (meteorological), from the vector mean; null when no source gave a direction. */
  fromDeg: number | null;
  /** Mean gust of the sources that report one; null when none does. */
  gustMs: number | null;
  /** Where this wind came from; anything but 'inside' is an estimate for the area. */
  source: HoodWindSource;
  /** How many stations it was made from (0 for the model grid). */
  count: number;
}

/** What the table says under an area's wind when it is an estimate: the word, and the longer reason for a tooltip. Null for stations inside. */
export function hoodWindNote(wind: Pick<HoodWind, 'source' | 'count'> | null | undefined): { label: string; title: string } | null {
  if (!wind || wind.source === 'inside') return null;
  const label = 'estimate';
  if (wind.source === 'model') return { label, title: `Estimate: the weather model, because no station is within ${WIND_NEARBY_KM} km` };
  const which = wind.count === 1 ? 'the nearest station' : `the average of the ${wind.count} nearest stations`;
  return { label, title: `Estimate: ${which}, ${wind.source === 'nearby' ? `within ${WIND_NEARBY_KM} km` : `all more than ${WIND_NEARBY_KM} km away`}` };
}

/** The parts of `ModelField` the wind fallback reads. */
export type ModelWindField = Pick<ModelField, 'cols' | 'rows' | 'lats' | 'lons' | 'wind'>;

/** Metres per global pixel of a Web Mercator grid at a latitude. */
const metresPerPx = (zoom: number, lat: number): number => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (256 * 2 ** zoom);

const mean = (xs: readonly number[]): number => {
  let sum = 0;
  for (const x of xs) sum += x;
  return sum / xs.length;
};

/**
 * The direction of a set of winds, averaged as vectors (never as degrees), each unit vector times its weight (1 when no weight is
 * given); null when none has a direction or they cancel.
 */
export function meanFromDeg(winds: readonly { speedMs: number; fromDeg: number | null }[], weights?: readonly number[]): number | null {
  let east = 0;
  let north = 0;
  let any = false;
  winds.forEach((w, i) => {
    if (w.fromDeg === null) return;
    // Unit vectors, so a strong and a weak station weigh alike on direction (only the weight differs).
    const v = windToVector(1, w.fromDeg);
    const k = weights?.[i] ?? 1;
    east += v.east * k;
    north += v.north * k;
    any = true;
  });
  if (!any || Math.hypot(east, north) < 1e-9) return null;
  // The vector points where the wind blows TO; FROM is the opposite.
  const deg = (Math.atan2(-east, -north) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

/** The weighted mean of stations' winds: weight 1 / distance squared (the distance at least `WIND_MIN_KM`); the direction as a weighted vector mean. */
function weightedWind(picks: readonly { w: { s: { wind: { speedMs: number; gustMs: number | null; fromDeg: number | null } } }; km: number }[]): Pick<HoodWind, 'speedMs' | 'fromDeg' | 'gustMs'> {
  const weights = picks.map((p) => 1 / Math.max(p.km, WIND_MIN_KM) ** 2);
  const total = weights.reduce((a, b) => a + b, 0);
  let speed = 0;
  let gust = 0;
  let gustWeight = 0;
  picks.forEach((p, i) => {
    const k = weights[i] as number;
    speed += p.w.s.wind.speedMs * k;
    if (p.w.s.wind.gustMs !== null) {
      gust += p.w.s.wind.gustMs * k;
      gustWeight += k;
    }
  });
  return { speedMs: speed / total, fromDeg: meanFromDeg(picks.map((p) => p.w.s.wind), weights), gustMs: gustWeight > 0 ? gust / gustWeight : null };
}

/**
 * The wind at each area, by id, with where it came from (`source`) and how many stations it used (`count`):
 *  1. 'inside': the stations with wind inside it (speeds and gusts by mean, direction by vector mean);
 *  2. 'nearby': none inside, so the mean of the `WIND_NEAREST_COUNT` nearest stations with a wind direction within `WIND_NEARBY_KM` of its
 *     anchor, weighted by 1 / distance squared (distance at least `WIND_MIN_KM`); speed and gust by weighted mean, direction by weighted vector mean;
 *  3. 'model': none within that distance, so the nearest cell of the model wind grid when one is given;
 *  4. 'distant': no model grid, so the same weighted mean of the nearest stations at any distance.
 * An area has no entry only when no station reports a wind direction (and there is no model grid). Stations whose position is not set are left out. Pure.
 */
export function windByNeighborhood(
  neighborhoods: readonly Neighborhood[],
  stations: readonly Station[],
  grid: GridIdentity,
  modelWind?: ModelWindField | null,
): Map<number, HoodWind> {
  const windy = stations
    .filter((s): s is Station & { wind: NonNullable<Station['wind']> } => !!s.wind && !s.positionNotSet)
    .map((s) => ({ s, q: toQuantisedPx(grid, s.lon, s.lat) }));
  const cells: { q: { xQ: number; yQ: number }; w: Pick<HoodWind, 'speedMs' | 'fromDeg' | 'gustMs'> }[] = [];
  const mw = modelWind?.wind;
  if (modelWind && mw) {
    for (let r = 0; r < modelWind.rows; r++) {
      for (let c = 0; c < modelWind.cols; c++) {
        const k = r * modelWind.cols + c;
        const speedMs = mw.speedMs[k];
        if (speedMs === undefined) continue;
        cells.push({ q: toQuantisedPx(grid, modelWind.lons[c] ?? 0, modelWind.lats[r] ?? 0), w: { speedMs, fromDeg: mw.fromDeg[k] ?? null, gustMs: mw.gustMs[k] ?? null } });
      }
    }
  }
  // Each station belongs to the one area that owns its point (`neighborhoodAt`), so the airport takes its stations from Duluth Heights.
  const stationsIn = new Map<number, typeof windy>();
  for (const w of windy) {
    const owner = neighborhoodAt(neighborhoods, w.q.xQ, w.q.yQ);
    if (owner) stationsIn.set(owner.id, [...(stationsIn.get(owner.id) ?? []), w]);
  }
  const out = new Map<number, HoodWind>();
  for (const n of neighborhoods) {
    const inside = stationsIn.get(n.id) ?? [];
    if (inside.length > 0) {
      const gusts = inside.map((w) => w.s.wind.gustMs).filter((g): g is number => g !== null);
      out.set(n.id, {
        speedMs: mean(inside.map((w) => w.s.wind.speedMs)),
        fromDeg: meanFromDeg(inside.map((w) => w.s.wind)),
        gustMs: gusts.length > 0 ? mean(gusts) : null,
        source: 'inside',
        count: inside.length,
      });
      continue;
    }
    // The stations with a direction, nearest first (a tie goes to the key, so the order never depends on the input order).
    const ranked = windy
      .filter((w) => w.s.wind.fromDeg !== null)
      .map((w) => {
        const dq = Math.hypot(w.q.xQ - n.anchor.x, w.q.yQ - n.anchor.y) / NEIGHBORHOOD_QUANTUM;
        return { w, km: (dq * metresPerPx(grid.zoom, w.s.lat)) / 1000 };
      })
      .sort((x, y) => x.km - y.km || (x.w.s.key < y.w.s.key ? -1 : x.w.s.key > y.w.s.key ? 1 : 0));
    const nearby = ranked.filter((r) => r.km <= WIND_NEARBY_KM).slice(0, WIND_NEAREST_COUNT);
    if (nearby.length > 0) {
      out.set(n.id, { ...weightedWind(nearby), source: 'nearby', count: nearby.length });
      continue;
    }
    let cell: { d: number; w: (typeof cells)[number]['w'] } | null = null;
    for (const c of cells) {
      const d = Math.hypot(c.q.xQ - n.anchor.x, c.q.yQ - n.anchor.y);
      if (!cell || d < cell.d) cell = { d, w: c.w };
    }
    if (cell) {
      out.set(n.id, { ...cell.w, source: 'model', count: 0 });
      continue;
    }
    const distant = ranked.slice(0, WIND_NEAREST_COUNT);
    if (distant.length > 0) out.set(n.id, { ...weightedWind(distant), source: 'distant', count: distant.length });
  }
  return out;
}
