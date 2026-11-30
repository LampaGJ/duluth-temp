/**
 * Highways, railroads and bridges, as baked by `scripts/build-lines.mjs` into `public/terrain/duluth-lines.json`
 * (US Census TIGER/Line roads and rail, public domain; bridges from OpenStreetMap contributors, ODbL). Everything here is pure
 * except `loadLines`.
 *
 * Coordinates are integers in eighths of a pixel of the inner elevation grid: x east, y south, from the crop's north-west
 * corner. A line's `points` are a flat `[x0, y0, x1, y1, ...]` array. A road or rail's `water` holds `[a0, b0, a1, b1, ...]`:
 * the line runs over water from vertex `a` to vertex `b` (vertex indices, not array indices), so the page can leave the ribbon out
 * there and let a bridge deck stand in. Not every wet stretch has a bridge in the OpenStreetMap data (a causeway across low
 * ground can read as water in the 52 m height grid), so a page that skips a ribbon should check that a bridge is there.
 */

import { z } from 'zod';
import { GridSchema, type GridIdentity } from './gridSchema';
import { gridMismatch } from './neighborhoodData';
import { assetUrl } from './terrain';

/** Stored coordinates are integers of 1/8 pixel. */
export const LINE_QUANTUM = 8;

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/, { error: 'expected a sha256 in lower-case hex' });

/**
 * A flat `[x0, y0, x1, y1, ...]` polyline of integer quanta: an even count, at least two points.
 *
 * @displayName Flat line points
 * @strategicPurpose Every baked line is stored as one flat list of integers to keep the files small, so a list with an odd count or fewer than two points must be refused on load.
 * @tacticalObjective Checks integers, at least four of them, and an even count (x, y pairs in 1/8 pixel of the inner grid).
 */
export const FlatPointsSchema = z
  .array(z.int({ error: 'line coordinates are integers' }))
  .min(4, { error: 'a line needs at least two points' })
  .refine((a) => a.length % 2 === 0, { error: 'a line holds x,y pairs, so its length is even' });

/** `[a0, b0, a1, b1, ...]` vertex indices: pairs, a < b, in order and apart. */
const WaterSchema = z.array(z.int().nonnegative()).refine((a) => a.length % 2 === 0, { error: 'water spans come in pairs' });

function spansFit(points: readonly number[], water: readonly number[]): boolean {
  const vertices = points.length / 2;
  let prevEnd = -1;
  for (let i = 0; i + 1 < water.length; i += 2) {
    const a = water[i] as number;
    const b = water[i + 1] as number;
    if (!(a < b && b <= vertices - 1 && a > prevEnd)) return false;
    prevEnd = b;
  }
  return true;
}

/** `street`: a local street the page draws to meet a landmark deck (Lake Avenue to the Aerial Lift Bridge), a modest ribbon. */
export const ROAD_CLASSES = ['interstate', 'us', 'state', 'street'] as const;
export const RAIL_OPERATORS = ['BNSF', 'CN', 'CPKC', 'UP', 'North Shore Scenic', 'other'] as const;
export const LANDMARKS = ['aerial-lift', 'blatnik', 'bong', 'oliver', 'grassy-point'] as const;

const RoadSchema = z
  .object({
    /** "I-35", "US 53", "MN 61", "WI 35", or a street's name ("Lake Ave"). */
    ref: z.string().min(1),
    class: z.enum(ROAD_CLASSES),
    points: FlatPointsSchema,
    water: WaterSchema,
  })
  .refine((r) => spansFit(r.points, r.water), { error: 'a water span lies outside the road or is out of order' });

const RailSchema = z
  .object({
    operator: z.enum(RAIL_OPERATORS),
    points: FlatPointsSchema,
    water: WaterSchema,
  })
  .refine((r) => spansFit(r.points, r.water), { error: 'a water span lies outside the rail line or is out of order' });

const BridgeSchema = z.object({
  kind: z.enum(['road', 'rail']),
  /** The bridge's own name when OpenStreetMap has one, else the street or line name; null when it has none. */
  name: z.string().nullable(),
  movable: z.boolean(),
  lengthKm: z.number().nonnegative(),
  /** True when any vertex of the full-detail line sits on a cell at or below the water level plus 1 m. */
  overWater: z.boolean(),
  /** One of the five named bridges. A bridge with a deck per direction has an entry per deck, each with the key. */
  landmark: z.enum(LANDMARKS).optional(),
  /** The OpenStreetMap way ids the bridge was chained from, ascending. */
  ways: z.array(z.int()).min(1),
  points: FlatPointsSchema,
});

/**
 * One source record of a baked line file.
 *
 * @displayName Line file source
 * @strategicPurpose A drawn line must say where its geometry came from and under what terms, so every baked line file lists its sources and the page can credit them.
 * @tacticalObjective Carries an id, the request (`url` or `query`, at least one), the capture date, the sha256 of the raw capture, the credit line and the licence.
 */
export const SourceSchema = z
  .object({
    id: z.string().min(1),
    url: z.url().optional(),
    query: z.string().min(1).optional(),
    capturedOn: z.iso.date(),
    rawSha256: Hex64,
    credit: z.string().min(1),
    licence: z.string().min(1),
  })
  .refine((s) => s.url !== undefined || s.query !== undefined, { error: 'a source needs a url or a query' });

const pointCount = (lines: readonly { points: readonly number[] }[]) => lines.reduce((s, l) => s + l.points.length / 2, 0);

/**
 * The baked line file, parsed at the boundary: interstates, highways, railroads and bridges in pixels of the inner elevation grid.
 *
 * @displayName Baked roads, rails and bridges file
 * @strategicPurpose The map draws its highways, railroads and bridge decks from one baked file, and a file for another grid, with water spans outside their line or counts that disagree with its lists, would draw ribbons in the wrong place without any error.
 * @tacticalObjective Reads `public/terrain/duluth-lines.json`: the grid identity, the 1/8-pixel quantum, the terrain it was tested against, the tolerances, the sources, and the road, rail and bridge lists with their water spans; refuses a file whose counts do not match its lists.
 */
export const LinesJsonSchema = z
  .object({
    format: z.literal('duluth-lines', { error: 'this is not a duluth-lines file' }),
    version: z.literal(1, { error: 'unsupported duluth-lines version' }),
    grid: GridSchema,
    quantum: z.literal(LINE_QUANTUM),
    terrain: z.object({ file: z.string(), sha256: Hex64, waterLevelM: z.number(), waterMarginM: z.number() }),
    tolerancesM: z.object({ road: z.number().positive(), rail: z.number().positive(), bridge: z.number().positive() }),
    sources: z.array(SourceSchema).min(1),
    code: z.record(z.string(), Hex64),
    counts: z.object({ roads: z.int(), rails: z.int(), bridges: z.int(), bridgesOverWater: z.int(), points: z.int() }),
    roads: z.array(RoadSchema),
    rails: z.array(RailSchema),
    bridges: z.array(BridgeSchema),
  })
  .refine((f) => f.counts.roads === f.roads.length && f.counts.rails === f.rails.length && f.counts.bridges === f.bridges.length, {
    error: 'counts do not match the lists',
  })
  .refine((f) => f.counts.bridgesOverWater === f.bridges.filter((b) => b.overWater).length, { error: 'counts.bridgesOverWater does not match the bridges' })
  .refine((f) => f.counts.points === pointCount(f.roads) + pointCount(f.rails) + pointCount(f.bridges), { error: 'counts.points does not match the lines' });

export type LinesJson = z.infer<typeof LinesJsonSchema>;
export type Road = LinesJson['roads'][number];
export type Rail = LinesJson['rails'][number];
export type Bridge = LinesJson['bridges'][number];

/** A flat water list as `[a, b]` vertex index pairs. */
export function waterRanges(water: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < water.length; i += 2) out.push([water[i] as number, water[i + 1] as number]);
  return out;
}

/**
 * Fetch and check the baked line file. Throws with a plain reason on any failure; the caller warns once and the map stays
 * without these layers. Revalidated on every load.
 */
export async function loadLines(innerGrid: GridIdentity): Promise<LinesJson> {
  const res = await fetch(assetUrl('terrain/duluth-lines.json'), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`lines: HTTP ${res.status}`);
  const parsed = LinesJsonSchema.safeParse(await res.json());
  if (!parsed.success) throw new Error(`line file duluth-lines.json is not valid: ${z.prettifyError(parsed.error)}`);
  const mismatch = gridMismatch(parsed.data.grid, innerGrid);
  if (mismatch) throw new Error(`the line file does not fit the terrain: ${mismatch}`);
  return parsed.data;
}
