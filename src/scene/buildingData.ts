/**
 * Building footprints, as baked by `scripts/build-buildings.mjs` into `public/terrain/duluth-buildings.bin` (one 8-byte record per
 * building) and `duluth-buildings.json` (its sidecar). Source: Overture Maps buildings (OpenStreetMap contributors and Microsoft ML
 * footprints, ODbL). The heights are modelled, not surveyed. Everything here is pure except `loadBuildings` and `fetchBuildingRecords`.
 *
 * A record is a rectangle, not an outline: its centre, two side lengths (the same area as the real footprint), the direction of the
 * long side and a height. The records are ordered by visual importance, largest first (height x the side of a square of the
 * footprint), so a prefix of the file is a level of detail: the sidecar's `prefix` table says how many records the top 2,000, 10,000
 * and 30,000 are and the smallest footprint and height in each.
 *
 * Record layout, little-endian: u16 x, u16 y (pixels of the inner elevation grid x 8; x east, y south from the crop's north-west
 * corner), u8 widthQ, u8 depthQ (`round(sqrt(metres) x 12)`, the longer side is the width), u8 angleQ (the width axis, clockwise from
 * east, in steps of 180 / 256 degrees) and u8 heightQ (`round(metres x 2)`).
 */

import { z } from 'zod';
import { GridSchema, type GridIdentity } from './gridSchema';
import { gridMismatch } from './neighborhoodData';
import { assetUrl } from './terrain';

/** Bytes per record. */
export const BUILDING_RECORD_BYTES = 8;
/** The layout version of the sidecar. */
export const BUILDINGS_LAYOUT_VERSION = 1;
/** Positions are integers of 1/8 pixel. */
export const BUILDING_POSITION_QUANTUM = 8;
/** A side is stored as `round(sqrt(metres) x 12)`. */
export const BUILDING_SIZE_SCALE = 12;
/** The angle is stored in steps of 180 / 256 degrees. */
export const BUILDING_ANGLE_STEPS = 256;
/** The height is stored as `round(metres x 2)`. */
export const BUILDING_HEIGHT_SCALE = 2;

// ---- the baked file ----------------------------------------------------------------------------

const count = () => z.int().min(0);

/**
 * The sidecar of the baked building file, parsed at the boundary. Unknown keys (the bake's parameters, the percentiles, the code
 * hashes) are dropped: the page needs the layout, the counts, the grid the positions refer to, the prefix table and the credit.
 * The encoding constants are literals, so a file baked with other constants fails here rather than drawing wrong sizes.
 *
 * @displayName Baked buildings sidecar
 * @strategicPurpose The building boxes are decoded from an 8-byte record file whose meaning lives in this sidecar, and a sidecar baked with other encoding constants would draw every box at the wrong size or place without any error.
 * @tacticalObjective Reads `public/terrain/duluth-buildings.json`: the record layout and encoding constants (as literals), the grid the positions refer to, the counts, the level-of-detail prefix table and the credit; drops the percentiles, parameters and code hashes.
 */
export const BuildingsJsonSchema = z
  .object({
    format: z.literal('duluth-buildings'),
    version: z.literal(BUILDINGS_LAYOUT_VERSION, { error: `the building file layout version must be ${BUILDINGS_LAYOUT_VERSION}` }),
    record: z.object({ bytes: z.literal(BUILDING_RECORD_BYTES) }),
    encoding: z.object({
      positionQuantum: z.literal(BUILDING_POSITION_QUANTUM),
      sizeScale: z.literal(BUILDING_SIZE_SCALE),
      angleSteps: z.literal(BUILDING_ANGLE_STEPS),
      heightScale: z.literal(BUILDING_HEIGHT_SCALE),
    }),
    /** The inner elevation grid the positions were cut for. */
    grid: GridSchema,
    quantum: z.literal(BUILDING_POSITION_QUANTUM),
    counts: z.object({
      /** Footprints read from the capture. */
      input: count(),
      /** Records in the file. */
      total: count(),
      byHeightPath: z.object({ height: count(), floors: count(), default: count() }),
      /** `underAirportModel`: boxes left out because a modelled airport building stands there (`airport.ts` draws it). */
      dropped: z.object({ tooSmall: count(), outsideGrid: count(), onWater: count(), underAirportModel: count().default(0) }),
      /** Of the records, those whose centre is on water but within one cell of land (piers). */
      keptOnPier: count(),
    }),
    /** For the top N records (N increasing, the last N is the total): the smallest footprint, m2, and height, m, among them. */
    prefix: z.array(z.object({ count: z.int().min(1), minAreaM2: z.number().min(0), minHeightM: z.number().min(0) })).min(1),
    source: z.object({ release: z.string().min(1), capturedOn: z.iso.date(), credit: z.string().min(1), licence: z.string().min(1) }),
    bin: z.object({ file: z.string().regex(/^[a-z0-9-]+\.bin$/), bytes: count(), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  })
  .refine((h) => h.counts.total === h.counts.byHeightPath.height + h.counts.byHeightPath.floors + h.counts.byHeightPath.default, {
    error: 'the building height paths do not add up to the total',
  })
  .refine((h) => h.counts.input === h.counts.total + h.counts.dropped.tooSmall + h.counts.dropped.outsideGrid + h.counts.dropped.onWater + h.counts.dropped.underAirportModel, {
    error: 'the building counts (input, kept and dropped) do not add up',
  })
  .refine((h) => h.counts.keptOnPier <= h.counts.total && h.bin.bytes === h.counts.total * BUILDING_RECORD_BYTES, {
    error: 'the building file size and the record count do not agree',
  })
  .refine(
    (h) => {
      let prev = 0;
      for (const p of h.prefix) {
        if (!(p.count > prev)) return false;
        prev = p.count;
      }
      return prev === h.counts.total;
    },
    { error: 'the building prefix table must increase and end at the total' },
  );

export type BuildingsJson = z.infer<typeof BuildingsJsonSchema>;

export interface BuildingRecords {
  count: number;
  /** Centre across the inner grid, in pixels (east), from the crop's north-west corner. */
  x: Float32Array;
  /** Centre down the inner grid, in pixels (south). */
  y: Float32Array;
  /** The longer side, metres, along `angleDeg`. */
  widthM: Float32Array;
  /** The shorter side, metres. */
  depthM: Float32Array;
  /** Direction of the width axis in degrees, 0 up to (not including) 180, clockwise from east on a north-up map. */
  angleDeg: Float32Array;
  heightM: Float32Array;
}

export interface BuildingData {
  header: BuildingsJson;
  records: BuildingRecords;
}

/** Decode `count` records. Throws when the buffer is not exactly that long or `count` is not a whole number. */
export function decodeBuildings(buffer: ArrayBuffer, count: number): BuildingRecords {
  if (!Number.isInteger(count) || count < 0) throw new Error(`the building count must be a whole number, got ${count}`);
  if (buffer.byteLength !== count * BUILDING_RECORD_BYTES) {
    throw new Error(`the building file is ${buffer.byteLength} bytes, ${count} buildings need ${count * BUILDING_RECORD_BYTES} bytes`);
  }
  const view = new DataView(buffer);
  const out: BuildingRecords = {
    count,
    x: new Float32Array(count),
    y: new Float32Array(count),
    widthM: new Float32Array(count),
    depthM: new Float32Array(count),
    angleDeg: new Float32Array(count),
    heightM: new Float32Array(count),
  };
  for (let i = 0; i < count; i++) {
    const o = i * BUILDING_RECORD_BYTES;
    out.x[i] = view.getUint16(o, true) / BUILDING_POSITION_QUANTUM;
    out.y[i] = view.getUint16(o + 2, true) / BUILDING_POSITION_QUANTUM;
    out.widthM[i] = (view.getUint8(o + 4) / BUILDING_SIZE_SCALE) ** 2;
    out.depthM[i] = (view.getUint8(o + 5) / BUILDING_SIZE_SCALE) ** 2;
    out.angleDeg[i] = (view.getUint8(o + 6) * 180) / BUILDING_ANGLE_STEPS;
    out.heightM[i] = view.getUint8(o + 7) / BUILDING_HEIGHT_SCALE;
  }
  return out;
}

/** The URL of the record file: its name plus the first 16 hex digits of its hash, so a new file is a new URL and a cached old one is never paired with a new sidecar. */
export function buildingBinUrl(header: { bin: { file: string; sha256: string } }): string {
  return `${assetUrl(`terrain/${header.bin.file}`)}?v=${header.bin.sha256.slice(0, 16)}`;
}

/**
 * Fetch the record file and check its length. A wrong length (a stale half of the file pair in some cache) is retried
 * once with `cache: 'reload'`; if it is still wrong, the error names both byte counts.
 */
export async function fetchBuildingRecords(
  url: string,
  expectedBytes: number,
  fetchFn: (url: string, init?: RequestInit) => Promise<Response> = (u, i) => fetch(u, i),
): Promise<ArrayBuffer> {
  let got = 0;
  for (const init of [undefined, { cache: 'reload' } as RequestInit]) {
    const res = await fetchFn(url, init);
    if (!res.ok) throw new Error(`building records: HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength === expectedBytes) return buf;
    got = buf.byteLength;
  }
  throw new Error(`the building record file is ${got} bytes, but its metadata says ${expectedBytes} bytes (a stale copy of one of the two files)`);
}

/**
 * Fetch and check the baked building file. Throws with a plain reason on any failure; the caller warns once and the map stays
 * without buildings. The sidecar is revalidated on every load; the records' URL carries their hash.
 */
export async function loadBuildings(innerGrid: GridIdentity): Promise<BuildingData> {
  const metaRes = await fetch(assetUrl('terrain/duluth-buildings.json'), { cache: 'no-cache' });
  if (!metaRes.ok) throw new Error(`building metadata: HTTP ${metaRes.status}`);
  const parsed = BuildingsJsonSchema.safeParse(await metaRes.json());
  if (!parsed.success) throw new Error(`building metadata duluth-buildings.json is not valid: ${z.prettifyError(parsed.error)}`);
  const header = parsed.data;
  const mismatch = gridMismatch(header.grid, innerGrid);
  if (mismatch) throw new Error(`the building file does not fit the terrain: ${mismatch}`);
  const buf = await fetchBuildingRecords(buildingBinUrl(header), header.counts.total * BUILDING_RECORD_BYTES);
  return { header, records: decodeBuildings(buf, header.counts.total) };
}
