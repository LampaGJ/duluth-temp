/**
 * Duluth's neighborhood outlines, as baked by `scripts/build-neighborhoods.mjs` into `public/terrain/duluth-neighborhoods.json`
 * (City of Duluth Planning Division, 31 polygons). Everything here is pure except `loadNeighborhoods`.
 *
 * Coordinates are integers in eighths of a pixel of the inner elevation grid: x east, y south, from the crop's north-west
 * corner (`NEIGHBORHOOD_QUANTUM` per pixel). A polygon is an array of rings, the outer ring first and then any holes; a ring is
 * a flat `[x0, y0, x1, y1, ...]` array of at least three points and is closed implicitly (the first point is not repeated).
 */

import { z } from 'zod';
import { lonLatToGlobalPx } from '../geo';
import type { GridIdentity } from './photo';
import { assetUrl } from './terrain';

/** Stored coordinates are integers of 1/8 pixel. */
export const NEIGHBORHOOD_QUANTUM = 8;

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/, { error: 'expected a sha256 in lower-case hex' });

const GridSchema = z.object({
  zoom: z.int().min(1).max(22),
  originPx: z.object({ x: z.number(), y: z.number() }),
  width: z.int().positive(),
  height: z.int().positive(),
});

/** A flat `[x0, y0, x1, y1, ...]` ring of integer quanta: an even count, at least three points. */
const FlatRingSchema = z
  .array(z.int({ error: 'ring coordinates are integers' }))
  .min(6, { error: 'a ring needs at least three points' })
  .refine((a) => a.length % 2 === 0, { error: 'a ring holds x,y pairs, so its length is even' });

const PolygonSchema = z.array(FlatRingSchema).min(1, { error: 'a polygon needs an outer ring' });

const NeighborhoodSchema = z.object({
  id: z.int(),
  /** The name in the City's data. */
  name: z.string().min(1),
  /** The name to print on the map. */
  label: z.string().min(1),
  polygons: z.array(PolygonSchema).min(1, { error: 'a neighborhood needs a polygon' }),
  areaKm2: z.number().positive(),
  /** The pole of inaccessibility of the largest polygon (the interior point farthest from the outline), in quanta. */
  anchor: z.object({ x: z.int(), y: z.int() }),
  /** The long axis, degrees clockwise from east on a north-up map, in (-90, 90]; text along it reads left to right. */
  angleDeg: z.number().gt(-90).lte(90),
  /** The room through the anchor along the long axis, km. */
  lengthKm: z.number().positive(),
  /** The room through the anchor across the long axis, km. */
  widthKm: z.number().positive(),
});

export const NeighborhoodsJsonSchema = z
  .object({
    format: z.literal('duluth-neighborhoods', { error: 'this is not a duluth-neighborhoods file' }),
    version: z.literal(1, { error: 'unsupported duluth-neighborhoods version' }),
    grid: GridSchema,
    quantum: z.literal(NEIGHBORHOOD_QUANTUM),
    source: z.object({
      url: z.url(),
      capturedOn: z.iso.date(),
      rawSha256: Hex64,
      credit: z.string().min(1),
      licence: z.string().min(1),
    }),
    code: z.record(z.string(), Hex64),
    counts: z.object({ neighborhoods: z.int(), polygons: z.int(), rings: z.int(), points: z.int() }),
    neighborhoods: z.array(NeighborhoodSchema).min(1, { error: 'the file holds no neighborhood' }),
  })
  .refine((f) => new Set(f.neighborhoods.map((n) => n.id)).size === f.neighborhoods.length, { error: 'two neighborhoods share an id' })
  .refine((f) => f.counts.neighborhoods === f.neighborhoods.length, { error: 'counts.neighborhoods does not match the list' });

export type NeighborhoodsJson = z.infer<typeof NeighborhoodsJsonSchema>;
export type Neighborhood = z.infer<typeof NeighborhoodSchema>;
/** One polygon: the outer ring first, then holes; each ring flat `[x0, y0, x1, ...]` in quanta. */
export type FlatPolygon = number[][];

/** Null when the file was cut for exactly this elevation grid; otherwise the first difference found. */
export function gridMismatch(file: GridIdentity, grid: GridIdentity): string | null {
  if (file.zoom !== grid.zoom) return `the file is for zoom ${file.zoom}, terrain is zoom ${grid.zoom}`;
  if (file.originPx.x !== grid.originPx.x || file.originPx.y !== grid.originPx.y) {
    return `the file is for originPx ${file.originPx.x},${file.originPx.y}, terrain is ${grid.originPx.x},${grid.originPx.y}`;
  }
  if (file.width !== grid.width || file.height !== grid.height) {
    return `the file is for a ${file.width}x${file.height} grid, terrain size is ${grid.width}x${grid.height}`;
  }
  return null;
}

/** A longitude and latitude as quanta of the inner grid (the same units as the baked polygons). */
export function toQuantisedPx(grid: GridIdentity, lon: number, lat: number): { xQ: number; yQ: number } {
  const p = lonLatToGlobalPx(lon, lat, grid.zoom);
  return { xQ: Math.round((p.x - grid.originPx.x) * NEIGHBORHOOD_QUANTUM), yQ: Math.round((p.y - grid.originPx.y) * NEIGHBORHOOD_QUANTUM) };
}

/**
 * Fetch and check the baked neighborhood file. Throws with a plain reason on any failure; the caller warns once and the map
 * stays without neighborhoods. Revalidated on every load.
 */
export async function loadNeighborhoods(innerGrid: GridIdentity): Promise<NeighborhoodsJson> {
  const res = await fetch(assetUrl('terrain/duluth-neighborhoods.json'), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`neighborhoods: HTTP ${res.status}`);
  const parsed = NeighborhoodsJsonSchema.safeParse(await res.json());
  if (!parsed.success) throw new Error(`neighborhood file duluth-neighborhoods.json is not valid: ${z.prettifyError(parsed.error)}`);
  const mismatch = gridMismatch(parsed.data.grid, innerGrid);
  if (mismatch) throw new Error(`the neighborhood file does not fit the terrain: ${mismatch}`);
  return parsed.data;
}

function inRing(xQ: number, yQ: number, ring: readonly number[]): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[2 * i] as number;
    const yi = ring[2 * i + 1] as number;
    const xj = ring[2 * j] as number;
    const yj = ring[2 * j + 1] as number;
    if (yi > yQ !== yj > yQ && xQ < ((xj - xi) * (yQ - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether a point (in quanta) lies inside any of the polygons: even-odd over each polygon's rings, so a hole is outside. */
export function pointInPolygons(xQ: number, yQ: number, polygons: readonly FlatPolygon[]): boolean {
  for (const polygon of polygons) {
    let inside = false;
    for (const ring of polygon) if (inRing(xQ, yQ, ring)) inside = !inside;
    if (inside) return true;
  }
  return false;
}

/** The first neighborhood whose polygons hold the point (in quanta), or null. The 31 outlines do not overlap. */
export function neighborhoodAt(neighborhoods: readonly Neighborhood[], xQ: number, yQ: number): Neighborhood | null {
  for (const n of neighborhoods) if (pointInPolygons(xQ, yQ, n.polygons)) return n;
  return null;
}

export interface NeighborhoodReading {
  xQ: number;
  yQ: number;
  tempC: number;
}

export interface NeighborhoodMean {
  id: number;
  count: number;
  /** The mean of the readings inside, or null when none fell inside (never 0 or NaN). */
  meanC: number | null;
}

/**
 * The mean temperature of the readings inside each neighborhood, in the order the neighborhoods are given. A reading whose
 * temperature is not a finite number is left out; a reading outside every neighborhood counts for none.
 */
export function meanByNeighborhood(neighborhoods: readonly Neighborhood[], readings: readonly NeighborhoodReading[]): NeighborhoodMean[] {
  const sums = new Map<number, { sum: number; count: number }>();
  for (const r of readings) {
    if (!Number.isFinite(r.tempC)) continue;
    const n = neighborhoodAt(neighborhoods, r.xQ, r.yQ);
    if (!n) continue;
    const s = sums.get(n.id) ?? { sum: 0, count: 0 };
    s.sum += r.tempC;
    s.count += 1;
    sums.set(n.id, s);
  }
  return neighborhoods.map((n) => {
    const s = sums.get(n.id);
    return { id: n.id, count: s?.count ?? 0, meanC: s && s.count > 0 ? s.sum / s.count : null };
  });
}
