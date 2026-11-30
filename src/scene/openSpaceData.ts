/**
 * The parks and the paper lanes, as baked by `scripts/build-openspace.mjs` into `public/property/parks.json` and
 * `public/property/paper-lanes.json`. Everything here is pure except the two loaders.
 *
 * Coordinates are integers in 1/`quantum` of a pixel of the inner elevation grid: x east, y south, from the crop's north-west corner (the parks use
 * a coarser quantum than the lanes, which are only 6 to 20 m wide, so each file says its own). A ring is a flat `[x0, y0, x1, y1, ...]` array of at
 * least three points, closed implicitly (the first point is not repeated).
 */

import { z } from 'zod';
import { GridSchema, type GridIdentity } from './gridSchema';
import { gridMismatch } from './neighborhoodData';
import { assetUrl } from './terrain';

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/, { error: 'expected a sha256 in lower-case hex' });

/** A flat `[x0, y0, x1, y1, ...]` ring of integer quanta: an even count, at least three points. */
const FlatRingSchema = z
  .array(z.int({ error: 'ring coordinates are integers' }))
  .min(6, { error: 'a ring needs at least three points' })
  .refine((a) => a.length % 2 === 0, { error: 'a ring holds x,y pairs, so its length is even' });

const SourceSchema = z.object({
  file: z.string().min(1),
  sha256: Hex64,
  capturedOn: z.iso.date(),
  credit: z.string().min(1),
  licence: z.string().min(1),
});

/** The kinds of lane the layer draws: a street (or highway) right-of-way, an alley, a walk or path. */
export const LANE_CLASSES = ['street', 'alley', 'pedestrian'] as const;
export type LaneClass = (typeof LANE_CLASSES)[number];

const ParkSchema = z.object({
  /** Position in the City's layer (the order of the pinned capture), from 1. */
  id: z.int().positive(),
  name: z.string().min(1),
  /** The City's own park type ("Neighborhood Park", "Natural Area", ...); null when it has none. */
  type: z.string().min(1).nullable(),
  district: z.string().min(1).nullable(),
  /** The City's own acreage; null when it has none. */
  acres: z.number().nonnegative().nullable(),
  /** Polygons: each is the outer ring first, then holes. */
  polygons: z.array(z.array(FlatRingSchema).min(1)).min(1),
});

/**
 * The baked City of Duluth parks file.
 *
 * @displayName Parks layer file
 * @strategicPurpose Draws the City's park boundaries on the ground so a person can see where public parkland lies; the file is the only thing the page reads for it.
 * @tacticalObjective Declares the strict shape of public/property/parks.json: the grid it was cut for, its quantum, its sources with hashes, and one record per park (name, type, district, acres, polygons in grid quanta).
 */
export const ParksJsonSchema = z
  .object({
    format: z.literal('duluth-parks', { error: 'this is not a duluth-parks file' }),
    version: z.literal(1, { error: 'unsupported duluth-parks version' }),
    grid: GridSchema,
    quantum: z.int().positive(),
    sources: z.array(SourceSchema).min(1),
    code: z.record(z.string(), Hex64),
    counts: z.object({ parks: z.int(), polygons: z.int(), rings: z.int(), points: z.int() }),
    parks: z.array(ParkSchema).min(1, { error: 'the file holds no park' }),
  })
  .refine((f) => f.counts.parks === f.parks.length, { error: 'counts.parks does not match the list' })
  .refine((f) => new Set(f.parks.map((p) => p.id)).size === f.parks.length, { error: 'two parks share an id' });

const LaneSchema = z.object({
  /** The right-of-way part this lane was found in (a running number over the pinned capture); unique. */
  id: z.int().positive(),
  class: z.enum(LANE_CLASSES),
  /** The county's own file number for the right-of-way, when it has one. */
  fileNum: z.string().min(1).nullable(),
  /** The outline (the outer ring). */
  ring: FlatRingSchema,
  /** The two ends of the centre line along the lane's long axis, `[x0, y0, x1, y1]`. */
  axis: z.tuple([z.int(), z.int(), z.int(), z.int()]),
  lengthM: z.number().positive(),
  /** Mean width, area over length. */
  widthM: z.number().positive(),
});

/**
 * The baked paper-lane file.
 *
 * @displayName Paper lanes layer file
 * @strategicPurpose Shows public right-of-way that the county records as active but where no built road centreline runs: platted alleys and street stubs that exist on paper, which a person may be able to walk.
 * @tacticalObjective Declares the strict shape of public/property/paper-lanes.json: the grid, the quantum, the rule it was derived with and its plain-words limits, the sources with hashes, the counts of every verdict, and one record per lane (class, county file number, outline, centre line, length, width).
 */
export const PaperLanesJsonSchema = z
  .object({
    format: z.literal('duluth-paper-lanes', { error: 'this is not a duluth-paper-lanes file' }),
    version: z.literal(1, { error: 'unsupported duluth-paper-lanes version' }),
    grid: GridSchema,
    quantum: z.int().positive(),
    /** The rule and its numbers, as the bake applied them. */
    rule: z.object({
      tolM: z.number(),
      minAreaM2: z.number(),
      minWidthM: z.number(),
      vacatedShare: z.number(),
      builtShare: z.number(),
      edgeReachM: z.number(),
      edgeReachStreetM: z.number(),
      edgeShare: z.number(),
      includeUnspecified: z.boolean(),
    }),
    /** What the layer is and is not, in plain words; the legend shows it. */
    note: z.string().min(1),
    sources: z.array(SourceSchema).min(1),
    code: z.record(z.string(), Hex64),
    counts: z.object({
      lanes: z.int(),
      byClass: z.record(z.string(), z.int()),
      points: z.int(),
      activeParts: z.int(),
      excluded: z.int(),
      sliver: z.int(),
      vacated: z.int(),
      built: z.int(),
      partlyBuilt: z.int(),
      strip: z.int(),
      touching: z.int(),
    }),
    lanes: z.array(LaneSchema),
  })
  .refine((f) => f.counts.lanes === f.lanes.length, { error: 'counts.lanes does not match the list' })
  .refine((f) => new Set(f.lanes.map((l) => l.id)).size === f.lanes.length, { error: 'two lanes share an id' });

export type ParksJson = z.infer<typeof ParksJsonSchema>;
export type Park = ParksJson['parks'][number];
export type PaperLanesJson = z.infer<typeof PaperLanesJsonSchema>;
export type PaperLane = PaperLanesJson['lanes'][number];

/** World km (x east, z south, origin at the grid centre) of a flat ring or line in 1/`quantum` pixels. */
export function quantaToWorldKm(points: readonly number[], quantum: number, width: number, height: number, kmPerPx: number): { x: number[]; z: number[] } {
  const x: number[] = [];
  const z: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    x.push(((points[i] as number) / quantum - width / 2) * kmPerPx);
    z.push(((points[i + 1] as number) / quantum - height / 2) * kmPerPx);
  }
  return { x, z };
}

async function loadFile<T extends { grid: GridIdentity }>(file: string, what: string, schema: z.ZodType<T>, innerGrid: GridIdentity): Promise<T> {
  const res = await fetch(assetUrl(`property/${file}`), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${what}: HTTP ${res.status}`);
  const parsed = schema.safeParse(await res.json());
  if (!parsed.success) throw new Error(`${what} file ${file} is not valid: ${z.prettifyError(parsed.error)}`);
  const mismatch = gridMismatch(parsed.data.grid, innerGrid);
  if (mismatch) throw new Error(`the ${what} file does not fit the terrain: ${mismatch}`);
  return parsed.data;
}

/** Fetch and check the baked parks file. Throws with a plain reason on any failure; the caller shows a note and switches the layer off. */
export const loadParks = (innerGrid: GridIdentity): Promise<ParksJson> => loadFile('parks.json', 'parks', ParksJsonSchema, innerGrid);

/** Fetch and check the baked paper-lane file. Throws with a plain reason on any failure; the caller shows a note and switches the layer off. */
export const loadPaperLanes = (innerGrid: GridIdentity): Promise<PaperLanesJson> => loadFile('paper-lanes.json', 'paper lanes', PaperLanesJsonSchema, innerGrid);
