/**
 * Runways, taxiways, aprons and the modelled Duluth International buildings, as baked by `scripts/build-airports.mjs` into
 * `public/terrain/duluth-airports.json` (OpenStreetMap contributors, ODbL). Everything here is pure except `loadAirports`.
 *
 * Coordinates are integers in 1/64 of a pixel of the inner elevation grid (`quantum`): x east, y south, from the crop's north-west
 * corner, in flat `[x0, y0, x1, y1, ...]` arrays. A runway's `points` are its two ends, and `ends` the painted number at each (0 when
 * the ref could not be read). A ring has no repeated closing point.
 */

import { z } from 'zod';
import { GridSchema, type GridIdentity } from './gridSchema';
import { gridMismatch } from './neighborhoodData';
import { assetUrl } from './terrain';

export const AIRPORT_QUANTUM = 64;
export const AIRPORT_KEYS = ['KDLH', 'KDYT', 'KSUW'] as const;
export const MODEL_KINDS = ['terminal', 'garage', 'tower', 'maintenance-hangar', 'ang-hangar', 'plant'] as const;
export type ModelKind = (typeof MODEL_KINDS)[number];

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/, { error: 'expected a sha256 in lower-case hex' });
const Flat = (minPoints: number) =>
  z
    .array(z.int({ error: 'airport coordinates are integers' }))
    .min(minPoints * 2, { error: `needs at least ${minPoints} points` })
    .refine((a) => a.length % 2 === 0, { error: 'coordinates come in x,y pairs' });
const Airport = z.enum(AIRPORT_KEYS);
const Way = z.int().positive();

const RunwaySchema = z.object({
  airport: Airport,
  way: Way,
  ref: z.string().nullable(),
  surface: z.string().nullable(),
  widthM: z.number().positive().max(100),
  ends: z.tuple([z.int().min(0).max(36), z.int().min(0).max(36)]),
  points: Flat(2).refine((a) => a.length === 4, { error: 'a runway is its two ends' }),
});
const TaxiwaySchema = z.object({ airport: Airport, way: Way, widthM: z.number().positive().max(60), points: Flat(2) });
const ApronSchema = z.object({ airport: Airport, way: Way, ring: Flat(3) });
const ModelSchema = z.object({ kind: z.enum(MODEL_KINDS), way: Way, name: z.string().nullable(), heightM: z.number().positive().max(120), ring: Flat(3) });

const pointCount = (lists: readonly (readonly number[])[]) => lists.reduce((s, l) => s + l.length / 2, 0);

/**
 * The baked airport file, parsed at the boundary. Unknown header keys (the bake's parameters, drop counts) are dropped.
 *
 * @displayName Baked airports file
 * @strategicPurpose The map draws runways, taxiways, aprons and the modelled Duluth International buildings from one baked file, and a file cut for another grid or with counts that disagree with its lists would draw them in the wrong place without any error.
 * @tacticalObjective Reads `public/terrain/duluth-airports.json`: the grid identity, the 1/64-pixel quantum, the sources, and the runway, taxiway, apron and model lists; refuses a file whose counts do not match its lists or its geometry.
 */
export const AirportsJsonSchema = z
  .object({
    format: z.literal('duluth-airports', { error: 'this is not a duluth-airports file' }),
    version: z.literal(1, { error: 'unsupported duluth-airports version' }),
    grid: GridSchema,
    quantum: z.literal(AIRPORT_QUANTUM),
    sources: z.array(z.object({ id: z.string(), capturedOn: z.iso.date(), rawSha256: Hex64, credit: z.string().min(1), licence: z.string().min(1) })).min(1),
    code: z.record(z.string(), Hex64),
    counts: z.object({ runways: z.int(), taxiways: z.int(), aprons: z.int(), models: z.int(), points: z.int() }),
    runways: z.array(RunwaySchema),
    taxiways: z.array(TaxiwaySchema),
    aprons: z.array(ApronSchema),
    models: z.array(ModelSchema),
  })
  .refine(
    (f) => f.counts.runways === f.runways.length && f.counts.taxiways === f.taxiways.length && f.counts.aprons === f.aprons.length && f.counts.models === f.models.length,
    { error: 'counts do not match the lists' },
  )
  .refine(
    (f) =>
      f.counts.points ===
      pointCount(f.runways.map((r) => r.points)) + pointCount(f.taxiways.map((t) => t.points)) + pointCount(f.aprons.map((a) => a.ring)) + pointCount(f.models.map((m) => m.ring)),
    { error: 'counts.points does not match the geometry' },
  );

export type AirportsJson = z.infer<typeof AirportsJsonSchema>;
export type Runway = AirportsJson['runways'][number];
export type Taxiway = AirportsJson['taxiways'][number];
export type Apron = AirportsJson['aprons'][number];
export type AirportModel = AirportsJson['models'][number];

/**
 * Fetch and check the baked airport file. Throws with a plain reason on any failure; the caller warns once and the map stays without
 * the airports. Revalidated on every load.
 */
export async function loadAirports(innerGrid: GridIdentity): Promise<AirportsJson> {
  const res = await fetch(assetUrl('terrain/duluth-airports.json'), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`airports: HTTP ${res.status}`);
  const parsed = AirportsJsonSchema.safeParse(await res.json());
  if (!parsed.success) throw new Error(`airport file duluth-airports.json is not valid: ${z.prettifyError(parsed.error)}`);
  const mismatch = gridMismatch(parsed.data.grid, innerGrid);
  if (mismatch) throw new Error(`the airport file does not fit the terrain: ${mismatch}`);
  return parsed.data;
}
