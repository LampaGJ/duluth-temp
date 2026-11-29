/**
 * Neighborhood averages, ground-label text and size, the label strip's geometry, the overlay's per-neighborhood styles, the
 * table rows, and the place phrase of the summary's low and high. Everything here is pure.
 */

import { bearingDeg, haversineKm } from '../geo';
import type { Station } from '../contract';
import { formatTemp, type Unit } from '../ui/format';
import { airHeadlineStations } from '../ui/summary';
import { meanByNeighborhood, neighborhoodAt, toQuantisedPx, type Neighborhood, type NeighborhoodMean } from './neighborhoodData';
import type { GridIdentity } from './photo';
import { PLACES } from './places';

// ---- averages ------------------------------------------------------------------------------------------

/**
 * The mean of the colour scale's readings (fresh, non-suspect air headlines: `airHeadlineStations`) inside each neighborhood,
 * in the order given. A neighborhood with no reading has `meanC` null.
 */
export function hoodAverages(neighborhoods: readonly Neighborhood[], stations: readonly Station[], grid: GridIdentity): NeighborhoodMean[] {
  const readings = airHeadlineStations(stations).map((s) => ({ ...toQuantisedPx(grid, s.lon, s.lat), tempC: s.headline.tempC }));
  return meanByNeighborhood(neighborhoods, readings);
}

// ---- label text and size -------------------------------------------------------------------------------

export interface HoodLabelText {
  /** The name in capitals, one or two lines. */
  nameLines: string[];
  /** `AVG 41°`, or null when the neighborhood has no reading. */
  avgLine: string | null;
}

/** The name split at the space nearest its middle, or null when it has no space. */
export function splitName(name: string): [string, string] | null {
  const mid = name.length / 2;
  let best = -1;
  for (let i = 0; i < name.length; i++) if (name[i] === ' ' && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
  return best < 0 ? null : [name.slice(0, best), name.slice(best + 1)];
}

/** The longest line, characters. */
const longest = (lines: readonly string[]): number => Math.max(1, ...lines.map((l) => l.length));

/** Letter height / width of a bold capital with the label's letter-spacing (a mean over the alphabet). */
export const CHAR_ASPECT = 0.82;
/** The average line's letters, relative to the name's. */
export const AVG_SCALE = 0.62;
/** Letter height limits, km: the cap keeps big areas from shouting, the floor keeps small ones readable. */
export const LETTER_MAX_KM = 0.25;
export const LETTER_MIN_KM = 0.11;
/** Share of the room the text block may take along and across the axis. */
export const ROOM_ALONG = 0.72;
export const ROOM_ACROSS = 0.58;
/** Line height / letter height. */
export const LINE_GAP = 1.2;

export interface HoodLabelSize {
  nameLines: string[];
  /** Height of a capital of the name, km. */
  letterKm: number;
  /** The block (all lines, the average line always reserved so a new value never changes the size), km. */
  widthKm: number;
  heightKm: number;
}

function sizeFor(lines: string[], lengthKm: number, widthKm: number): HoodLabelSize {
  const rows = lines.length * LINE_GAP + AVG_SCALE * LINE_GAP;
  const byLength = (ROOM_ALONG * lengthKm) / (longest(lines) * CHAR_ASPECT);
  const byWidth = (ROOM_ACROSS * widthKm) / rows;
  const letterKm = Math.min(LETTER_MAX_KM, Math.max(LETTER_MIN_KM, Math.min(byLength, byWidth)));
  const avgChars = 'AVG -00°'.length * AVG_SCALE;
  return { nameLines: lines, letterKm, widthKm: Math.max(longest(lines), avgChars) * CHAR_ASPECT * letterKm, heightKm: rows * letterKm };
}

/**
 * The name's lines and the label's size for the room through its anchor (`lengthKm` along the axis, `widthKm` across). A name
 * with a space goes on two lines when that gives taller letters.
 */
export function hoodLabelSize(label: string, lengthKm: number, widthKm: number): HoodLabelSize {
  const name = label.toUpperCase();
  const one = sizeFor([name], lengthKm, widthKm);
  const halves = splitName(name);
  if (!halves) return one;
  const two = sizeFor(halves, lengthKm, widthKm);
  return two.letterKm > one.letterKm * 1.08 ? two : one;
}

/** The label's text: the name lines from `hoodLabelSize` and the average in the current unit. */
export function hoodLabelText(nameLines: readonly string[], meanC: number | null, unit: Unit): HoodLabelText {
  return { nameLines: [...nameLines], avgLine: meanC === null ? null : `AVG ${formatTemp(meanC, unit)}` };
}

// ---- the strip -------------------------------------------------------------------------------------------

export interface StripSpec {
  /** Centre, world km (x east, z south). */
  cx: number;
  cz: number;
  /** Long axis, degrees clockwise from east on a north-up map. */
  angleDeg: number;
  widthKm: number;
  heightKm: number;
  cols: number;
  rows: number;
  /** Ground height in km (unexaggerated) at a world point. */
  groundKm(x: number, z: number): number;
  liftKm: number;
}

export interface Strip {
  positions: Float32Array;
  uvs: Float32Array;
  index: Uint32Array;
}

/** The text's reading direction and its "up" (toward the top of the letters), world (x, z). */
export function stripAxes(angleDeg: number): { along: [number, number]; up: [number, number] } {
  const a = (angleDeg * Math.PI) / 180;
  // Clockwise from east on a north-up map turns toward the south, which is +z.
  return { along: [Math.cos(a), Math.sin(a)], up: [Math.sin(a), -Math.cos(a)] };
}

/**
 * A flat grid of (cols + 1) x (rows + 1) vertices lying on the ground: centred on (cx, cz), turned to `angleDeg`, each vertex
 * at the ground under it plus `liftKm`. u runs along the text, v = 1 at the top of the letters (a canvas texture's default).
 */
export function buildLabelStrip(s: StripSpec): Strip {
  const { along, up } = stripAxes(s.angleDeg);
  const nx = s.cols + 1;
  const ny = s.rows + 1;
  const positions = new Float32Array(nx * ny * 3);
  const uvs = new Float32Array(nx * ny * 2);
  for (let j = 0; j < ny; j++) {
    const t = j / s.rows;
    for (let i = 0; i < nx; i++) {
      const u = i / s.cols;
      const a = (u - 0.5) * s.widthKm;
      const b = (0.5 - t) * s.heightKm;
      const x = s.cx + along[0] * a + up[0] * b;
      const z = s.cz + along[1] * a + up[1] * b;
      const k = j * nx + i;
      positions[k * 3] = x;
      positions[k * 3 + 1] = s.groundKm(x, z) + s.liftKm;
      positions[k * 3 + 2] = z;
      uvs[k * 2] = u;
      uvs[k * 2 + 1] = 1 - t;
    }
  }
  const index = new Uint32Array(s.cols * s.rows * 6);
  let p = 0;
  for (let j = 0; j < s.rows; j++) {
    for (let i = 0; i < s.cols; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      index.set([a, c, b, b, c, d], p);
      p += 6;
    }
  }
  return { positions, uvs, index };
}

/** Segments along a strip: about one per ground cell, at least 4; across: at least 2. */
export function stripSegments(widthKm: number, heightKm: number, cellKm: number): { cols: number; rows: number } {
  return { cols: Math.max(4, Math.ceil(widthKm / cellKm)), rows: Math.max(2, Math.ceil(heightKm / cellKm)) };
}

/**
 * The height of the drawn terrain mesh (km of metres / 1000 not applied: metres) at grid position (u, v) in pixels from the
 * north-west corner: bilinear between the mesh's own vertices, which sit every `step` samples (the last row and column at the
 * edge), so a strip follows the surface that is drawn, not the finer grid under it.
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
  /** The scale colour of the average (0..255), or null for the no-data look (outline and hatch). */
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

export interface HoodRow {
  name: string;
  count: number;
  average: string;
}

/** One row per neighborhood, sorted by name: its readings and its average in the unit ("no readings" when none). */
export function hoodTableRows(neighborhoods: readonly Neighborhood[], means: readonly NeighborhoodMean[], unit: Unit): HoodRow[] {
  const byId = new Map(means.map((m) => [m.id, m]));
  return neighborhoods
    .map((n) => {
      const m = byId.get(n.id);
      const meanC = m?.meanC ?? null;
      return { name: n.label, count: m?.count ?? 0, average: meanC === null ? 'no readings' : formatTemp(meanC, unit, 1) };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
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
 * Where a point is, for the summary's low and high, never a station name: "in Piedmont Heights" inside a neighborhood, else
 * "near Hermantown" within `NEAR_PLACE_KM` of a listed place, else "14 km north-west of downtown".
 */
export function placePhrase(point: { lat: number; lon: number }, hoods: HoodLookup): string {
  if (hoods) {
    const q = toQuantisedPx(hoods.grid, point.lon, point.lat);
    const n = neighborhoodAt(hoods.neighborhoods, q.xQ, q.yQ);
    if (n) return `in ${n.label}`;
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

/** A strip's (u, v) (v = 1 at the top of the letters) mapped into its rectangle of an atlas drawn with v = 1 at the canvas top. */
export function atlasUv(r: AtlasRect, atlasW: number, atlasH: number, u: number, v: number): [number, number] {
  return [(r.x + u * r.w) / atlasW, 1 - (r.y + (1 - v) * r.h) / atlasH];
}
