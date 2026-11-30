/**
 * The map's areas, as baked by `scripts/build-neighborhoods.mjs` into `public/terrain/duluth-neighborhoods.json`: the City of Duluth's
 * 31 official neighborhoods, a few unofficial areas drawn over them (the airport, Miller Hill, Canal Park) and the towns and
 * townships round Duluth. The code and the file keep the name "neighborhood" for all of them. Everything here is pure except
 * `loadNeighborhoods`.
 *
 * PRECEDENCE. Every area carries a `rank`, written by the bake from its `KIND_PRECEDENCE` (the one place the order is defined); a
 * point belongs to the area with the lowest rank that holds it, so a more specific area wins over the area it sits in. See `neighborhoodAt`.
 *
 * Coordinates are integers in eighths of a pixel of the inner elevation grid: x east, y south, from the crop's north-west
 * corner (`NEIGHBORHOOD_QUANTUM` per pixel). A polygon is an array of rings, the outer ring first and then any holes; a ring is
 * a flat `[x0, y0, x1, y1, ...]` array of at least three points and is closed implicitly (the first point is not repeated).
 */

import { z } from 'zod';
import { lonLatToGlobalPx } from '../geo';
import { GridSchema, type GridIdentity } from './gridSchema';
import { assetUrl } from './terrain';

/** Stored coordinates are integers of 1/8 pixel. */
export const NEIGHBORHOOD_QUANTUM = 8;

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/, { error: 'expected a sha256 in lower-case hex' });

/** A flat `[x0, y0, x1, y1, ...]` ring of integer quanta: an even count, at least three points. */
const FlatRingSchema = z
  .array(z.int({ error: 'ring coordinates are integers' }))
  .min(6, { error: 'a ring needs at least three points' })
  .refine((a) => a.length % 2 === 0, { error: 'a ring holds x,y pairs, so its length is even' });

const PolygonSchema = z.array(FlatRingSchema).min(1, { error: 'a polygon needs an outer ring' });

/**
 * The kinds of area. `official`: the City's 31 neighborhoods. `unofficial`: inside Duluth, drawn over the official one under it.
 * `town-neighborhood`: a neighborhood of a town outside Duluth (the 9 of Superior, Wisconsin), which stands in for that town's own area.
 * `town`: outside Duluth (a place or a township). A new kind is added here, in `AREA_KIND_TITLES` (hoods.ts) and in the bake's
 * `KIND_PRECEDENCE`.
 */
export const AREA_KINDS = ['official', 'unofficial', 'town-neighborhood', 'town'] as const;
export type AreaKind = (typeof AREA_KINDS)[number];
/** The prepositions an area may ask for (the bake writes one per area; the authored districts choose theirs in data/authored/areas-v3.json). */
export const AREA_PREPS = ['in', 'at the', 'in the', 'on'] as const;
export type AreaPrep = (typeof AREA_PREPS)[number];
/** The rank of an area baked without one (data from before the kinds existed): the rank the bake gives an official neighborhood. */
export const OFFICIAL_RANK = 1;

const NeighborhoodSchema = z.object({
  /** The City's ID (1 to 31) for an official neighborhood; 1001 and up for an unofficial area; the Census GEOID (7 to 10 digits) for a town. */
  id: z.int(),
  /** The name in the source data. */
  name: z.string().min(1),
  /** The name to print on the map. */
  label: z.string().min(1),
  kind: z.enum(AREA_KINDS),
  /** Precedence: the lowest rank holding a point owns it. Written by the bake from its `KIND_PRECEDENCE`. */
  rank: z.int().min(0),
  /** The words before the label in a sentence about a place: "in Hermantown", "at the Airport", "in the Craft District", "on Rice's Point". */
  prep: z.enum(AREA_PREPS),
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

/**
 * The baked areas file, parsed at the boundary: the official neighborhoods, the unofficial districts and the towns, as polygons in pixels of the inner grid.
 *
 * @displayName Baked neighborhoods file
 * @strategicPurpose The map names every place under the pointer and prints the area labels from one baked file, and a file whose ranks disagree with its precedence list or that was cut for another grid would give a point to the wrong area without any error.
 * @tacticalObjective Reads `public/terrain/duluth-neighborhoods.json`: the grid identity, the 1/8-pixel quantum, the kind precedence, the sources with their input hashes, and each area's id, name, label, kind, rank, polygons, anchor and label axis; refuses duplicate ids and a rank that does not match its kind.
 */
export const NeighborhoodsJsonSchema = z
  .object({
    format: z.literal('duluth-neighborhoods', { error: 'this is not a duluth-neighborhoods file' }),
    version: z.literal(2, { error: 'unsupported duluth-neighborhoods version' }),
    grid: GridSchema,
    quantum: z.literal(NEIGHBORHOOD_QUANTUM),
    /** The kinds in the order they win a point (first wins); each area's `rank` is the index of its kind. */
    precedence: z.array(z.enum(AREA_KINDS)).min(1),
    /** Where each kind of area came from: the pinned inputs with their hashes, the credit and the licence. */
    sources: z
      .array(
        z.object({
          name: z.string().min(1),
          kind: z.enum(AREA_KINDS),
          inputs: z.array(z.object({ file: z.string().min(1), sha256: Hex64 })).min(1),
          capturedOn: z.iso.date(),
          credit: z.string().min(1),
          licence: z.string().min(1),
          /** Who drew an authored input (a dated model id); absent for a captured one. */
          author: z.string().min(1).optional(),
        }),
      )
      .min(1),
    code: z.record(z.string(), Hex64),
    counts: z.object({ neighborhoods: z.int(), polygons: z.int(), rings: z.int(), points: z.int(), byKind: z.record(z.string(), z.int()) }),
    neighborhoods: z.array(NeighborhoodSchema).min(1, { error: 'the file holds no neighborhood' }),
  })
  .refine((f) => new Set(f.neighborhoods.map((n) => n.id)).size === f.neighborhoods.length, { error: 'two neighborhoods share an id' })
  .refine((f) => f.counts.neighborhoods === f.neighborhoods.length, { error: 'counts.neighborhoods does not match the list' })
  .refine((f) => f.neighborhoods.every((n) => f.precedence[n.rank] === n.kind), { error: 'an area has a rank that does not match its kind in the precedence list' });

export type NeighborhoodsJson = z.infer<typeof NeighborhoodsJsonSchema>;
/**
 * One area. `kind`, `rank` and `prep` may be left out by code that builds an area by hand (older tests, helpers): the area then
 * counts as an official neighborhood. The baked file always carries all three.
 */
export type Neighborhood = Omit<z.infer<typeof NeighborhoodSchema>, 'kind' | 'rank' | 'prep'> & { kind?: AreaKind; rank?: number; prep?: AreaPrep };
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

export const rankOf = (n: Pick<Neighborhood, 'rank'>): number => n.rank ?? OFFICIAL_RANK;

/** The lists already sorted by rank, so each lookup stops at its first hit. */
const byRank = new WeakMap<readonly Neighborhood[], readonly Neighborhood[]>();
function inRankOrder(neighborhoods: readonly Neighborhood[]): readonly Neighborhood[] {
  let sorted = byRank.get(neighborhoods);
  if (!sorted) {
    // Array.prototype.sort is stable, so areas of one rank keep their list order.
    sorted = [...neighborhoods].sort((a, b) => rankOf(a) - rankOf(b));
    byRank.set(neighborhoods, sorted);
  }
  return sorted;
}

/**
 * The area that owns the point (in quanta), or null: of the areas whose polygons hold it, the one with the lowest `rank` (a more
 * specific area wins over the one it sits in: the airport over Duluth Heights). Areas of one rank do not overlap in the baked
 * file (a township has its place cut out of it), so list order never decides between baked areas. Every consumer that asks
 * which area a point is in goes through here.
 */
export function neighborhoodAt(neighborhoods: readonly Neighborhood[], xQ: number, yQ: number): Neighborhood | null {
  for (const n of inRankOrder(neighborhoods)) if (pointInPolygons(xQ, yQ, n.polygons)) return n;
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
  /**
   * The mean of the readings inside, or null when none fell inside (never 0 or NaN). An estimate (`source` 'estimate') also sets
   * this, to the value made from nearby stations; `count` is then 0, because no station is inside.
   */
  meanC: number | null;
  /** Absent: `meanC` is the mean of the stations inside (or null). 'estimate': `meanC` is made from the nearest stations (`hoodEstimate.ts`). */
  source?: 'estimate';
  /** For an estimate: how many stations it was made from. */
  estimateCount?: number;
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
