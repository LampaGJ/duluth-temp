// The schema of the data/raw/*-inputs.json hash manifests: what a capture script pins (the file, its bytes and sha256, where it came from) and
// what a bake reads back before it trusts the pinned file. The writer validates before it writes (`serialiseInputsManifest`), the reader parses
// what it reads (`parseInputsManifest`), and a test parses every committed manifest, so a renamed or extra field fails at the script that made it.
//
// Five manifests carry a `format` and share nothing else but the pin fields, so they are one discriminated union; the canopy manifest has no
// `format` (build-canopy writes a lidar processing record, not a capture) and has its own schema. Every object is strict: a field nobody reads is
// never pinned. Nothing here reads the clock or the network.
import { z } from 'zod';

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/, { error: 'a sha256 is 64 lowercase hex digits' });
const Text = z.string().min(1);
const Count = z.int().nonnegative();
const Size = z.int().positive();
const Day = z.iso.date({ error: 'a date is YYYY-MM-DD' });
const Box = z.strictObject({ west: z.number(), east: z.number(), south: z.number(), north: z.number() });
const RawPath = z.string().regex(/^data\/(raw|cache)\/[^/]+$/, { error: 'a pinned file lives directly under data/raw or data/cache' });

/** One pinned response in a multi-file manifest (lines, areas): a TIGERweb or other URL, or an Overpass server and query. */
const FileEntry = z
  .strictObject({
    file: RawPath,
    description: Text,
    url: z.url().optional(),
    server: z.url().optional(),
    query: Text.optional(),
    box: Box.optional(),
    databaseSnapshot: z.iso.datetime({ error: 'a database snapshot is an ISO instant' }).optional(),
    capturedOn: Day.optional(),
    bytes: Size,
    sha256: Sha256,
    features: Count,
    credit: Text,
    licence: Text,
  })
  .refine((e) => (e.url !== undefined) !== (e.server !== undefined && e.query !== undefined), {
    error: 'a file entry names either a url, or a server and the query that was sent to it, and not both',
  });

const FilesManifest = (format) =>
  z.strictObject({
    format: z.literal(format),
    version: z.literal(1),
    capturedOn: Day,
    box: Box,
    userAgent: Text,
    files: z.array(FileEntry).min(1, { error: 'a manifest pins at least one file' }),
  });

const NeighborhoodsManifest = z.strictObject({
  format: z.literal('duluth-neighborhoods-inputs'),
  version: z.literal(1),
  url: z.url(),
  capturedOn: Day,
  file: RawPath,
  bytes: Size,
  sha256: Sha256,
  features: Count,
  credit: Text,
  licence: Text,
  userAgent: Text,
});

const BuildingsManifest = z.strictObject({
  format: z.literal('duluth-buildings-inputs'),
  version: z.literal(1),
  source: Text,
  release: Text,
  box: Box,
  sql: Text,
  duckdbVersion: Text,
  capturedOn: Day,
  file: RawPath,
  /** False: the pinned file is a local cache, not a committed one. */
  committed: z.boolean(),
  rows: Count,
  bytes: Size,
  sha256: Sha256,
  credit: Text,
  licence: Text,
});

/** The county parcel capture (property proof of concept, issue #55): one paged ArcGIS query, kept as a local cache. */
const ParcelsManifest = z.strictObject({
  format: z.literal('duluth-parcels-inputs'),
  version: z.literal(1),
  source: Text,
  url: z.url(),
  box: Box,
  /** The query as sent, without the paging parameters: the exact parameters, one `name=value` per entry. */
  query: z.array(Text).min(1),
  outFields: z.array(Text).min(1),
  pageSize: Size,
  userAgent: Text,
  capturedOn: Day,
  file: RawPath,
  committed: z.boolean(),
  rows: Count,
  bytes: Size,
  sha256: Sha256,
  credit: Text,
  licence: Text,
});

/** The City of Duluth rental licence roster (property proof of concept): the licence portal's search answers, kept as a local cache. */
const RentalLicencesManifest = z.strictObject({
  format: z.literal('duluth-rental-licences-inputs'),
  version: z.literal(1),
  source: Text,
  baseUrl: z.url(),
  /** `capture`: this script paged the portal. `pinned-existing`: the file was already in the cache and the script only checked and pinned it. */
  provenance: z.enum(['capture', 'pinned-existing']),
  request: Text,
  userAgent: Text,
  capturedOn: Day,
  file: RawPath,
  committed: z.boolean(),
  /** The portal's own `TotalFound` for the search, when this run paged the portal. */
  totalFound: Count.optional(),
  rows: Count,
  uniqueCaseIds: Count,
  bytes: Size,
  sha256: Sha256,
  credit: Text,
  licence: Text,
});

/** The city portal's inspection and demolition permit searches (property status, issue #55): the keyword reads, kept as a local cache. `types`: records per CaseType. */
const CityRecordsManifest = (format) =>
  z.strictObject({
    format: z.literal(format),
    version: z.literal(1),
    source: Text,
    baseUrl: z.url(),
    provenance: z.enum(['capture', 'pinned-existing']),
    request: Text,
    keywords: z.array(Text).min(1),
    userAgent: Text,
    capturedOn: Day,
    file: RawPath,
    committed: z.boolean(),
    rows: Count,
    uniqueCaseIds: Count,
    types: z.record(z.string(), Count),
    bytes: Size,
    sha256: Sha256,
    credit: Text,
    licence: Text,
  });

/** The county's tax records (property status): two small paged queries of the parcels layer, kept as a local cache. */
const TaxForfeitManifest = z.strictObject({
  format: z.literal('duluth-tax-forfeit-inputs'),
  version: z.literal(1),
  source: Text,
  url: z.url(),
  /** The queries as sent, without the paging parameters: one entry per query, its parameters one `name=value` each, joined by ` & `. */
  queries: z.array(Text).min(1),
  outFields: z.array(Text).min(1),
  pageSize: Size,
  userAgent: Text,
  capturedOn: Day,
  file: RawPath,
  committed: z.boolean(),
  /** Lots the county lists as tax forfeit, and lots it marks delinquent or projected to forfeit. */
  forfeited: Count,
  taxMarked: Count,
  bytes: Size,
  sha256: Sha256,
  credit: Text,
  licence: Text,
});

/**
 * The council's yearly liquor licence renewal list (issue #57): the Legistar renewal resolution and its attached workbook, parsed and kept as a local cache.
 * The manifest names the matter by file number and day and holds counts and hashes; no licensee, trade name or address.
 */
const LiquorLicencesManifest = z.strictObject({
  format: z.literal('duluth-liquor-licences-inputs'),
  version: z.literal(1),
  source: Text,
  baseUrl: z.url(),
  userAgent: Text,
  capturedOn: Day,
  file: RawPath,
  committed: z.boolean(),
  matter: z.strictObject({ id: Size, file: Text, date: Day }),
  workbook: z.strictObject({ url: z.url(), bytes: Size, sha256: Sha256 }),
  /** Licence rows read from the workbook, and liquor-titled council matters since `mattersSince`. */
  licences: Count,
  matters: Count,
  mattersSince: Day,
  bytes: Size,
  sha256: Sha256,
  credit: Text,
  licence: Text,
});

/** The OpenStreetMap named places (issue #57): one Overpass request, reduced to the tags the match reads, kept as a local cache. */
const PlacesManifest = z.strictObject({
  format: z.literal('duluth-places-inputs'),
  version: z.literal(1),
  source: Text,
  server: z.url(),
  /** The Overpass query as sent. */
  query: Text,
  box: Box,
  databaseSnapshot: z.iso.datetime({ error: 'a database snapshot is an ISO instant' }).optional(),
  userAgent: Text,
  capturedOn: Day,
  file: RawPath,
  committed: z.boolean(),
  /** Named places kept (nodes and ways), and how many of them are ways. */
  places: Count,
  ways: Count,
  bytes: Size,
  sha256: Sha256,
  credit: Text,
  licence: Text,
});

const AirportsManifest = z.strictObject({
  format: z.literal('duluth-airports-inputs'),
  version: z.literal(1),
  capturedOn: Day,
  box: Box,
  buildingsBox: Box,
  userAgent: Text,
  server: z.url(),
  query: Text,
  keptTags: z.array(Text).min(1),
  answer: z.strictObject({ bytes: Size, sha256: Sha256, committed: z.boolean() }),
  file: RawPath,
  bytes: Size,
  sha256: Sha256,
  ways: Count,
  /** Ways kept, by the `aeroway` value (or `building`). */
  counts: z.record(z.string(), Count),
  credit: Text,
  licence: Text,
});

/** The pin the data updater writes for a source its fetch engine fetched (scripts/lib/update/assemble.mjs). No source writes it yet: a migration does. */
const UpdaterManifest = z.strictObject({
  format: z.literal('duluth-updater-inputs'),
  version: z.literal(1),
  /** The registry key of the source. */
  source: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  /** sha256 of the source's request declaration, and of the request identities the run asked, in order. */
  planSha256: Sha256,
  requestsSha256: Sha256,
  capturedOn: Day,
  file: RawPath,
  batches: Size,
  records: Count,
  bytes: Size,
  sha256: Sha256,
  /** sha256 of the planner, of the file that declares the record schema (null for a source without one) and of the assembler. */
  code: z.strictObject({ planner: Sha256, schema: Sha256.nullable(), assembler: Sha256 }),
  credit: Text,
});

/**
 * The pin the data updater writes for a source that is a store of many files, not one file (the terrain tiles, scripts/lib/update/assemble.mjs, shape
 * `store`): every tile's z/x/y, byte count and sha256, committed, while the tile files themselves are a git-ignored cache that can be fetched again.
 * `sha256` is the hash of the listing (`storeSha256` in scripts/lib/terrain-tiles.mjs) and `bytes` the sum of the tile sizes.
 */
const TileStoreManifest = z.strictObject({
  format: z.literal('duluth-tile-store-inputs'),
  version: z.literal(1),
  source: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  planSha256: Sha256,
  requestsSha256: Sha256,
  capturedOn: Day,
  /** The folder of the tile files, `<store>/<z>/<x>/<y>.png`. */
  store: z.string().regex(/^data\/cache\/[^/]+$/, { error: 'a tile store is a folder directly under data/cache' }),
  urlTemplate: Text,
  tileSize: Size,
  tiles: z.array(z.strictObject({ z: z.int().min(0).max(24), x: Count, y: Count, bytes: Size, sha256: Sha256 })).min(1, { error: 'a tile store pins at least one tile' }),
  bytes: Size,
  sha256: Sha256,
  code: z.strictObject({ planner: Sha256, schema: Sha256.nullable(), assembler: Sha256 }),
  credit: Text,
});

/**
 * Every data/raw manifest that carries a `format`: the pins of the captures.
 *
 * @displayName Raw capture hash manifest
 * @strategicPurpose A bake trusts a pinned raw file only after the manifest that pins it says what it is; a manifest that lost or renamed a field must stop the script that wrote it, not the bake that reads it a week later.
 * @tacticalObjective Declares, per `format`, the strict shape of data/raw/{airports,areas,buildings,lines,neighborhoods}-inputs.json (file, bytes, sha256, source, credit, licence); every committed manifest parses unchanged.
 */
export const InputsManifestSchema = z.discriminatedUnion('format', [
  NeighborhoodsManifest,
  BuildingsManifest,
  AirportsManifest,
  FilesManifest('duluth-lines-inputs'),
  FilesManifest('duluth-areas-inputs'),
  FilesManifest('duluth-ways-inputs'),
  ParcelsManifest,
  RentalLicencesManifest,
  CityRecordsManifest('duluth-inspections-inputs'),
  CityRecordsManifest('duluth-demolition-permits-inputs'),
  TaxForfeitManifest,
  LiquorLicencesManifest,
  PlacesManifest,
  UpdaterManifest,
  TileStoreManifest,
]);

// ---- the canopy manifest (no `format`) -----------------------------------------------------------------------------------------

/** One stage of a PDAL pipeline as recorded: PDAL's own option names, free-form by PDAL's design, with values that are text, numbers or lists of text. */
const PdalStage = z.record(z.string(), z.union([z.string(), z.number(), z.array(z.string())]));
const PdalPipeline = z.strictObject({ pipeline: z.array(PdalStage).min(1) });
const ChunkBox = z.strictObject({ x0: z.int(), y0: z.int(), w: Size, h: Size });
const ChunkRecord = z.strictObject({ grid: Text, chunk: ChunkBox, resource: Text });
const ElevationGrid = z.strictObject({ zoom: z.int().min(1).max(22), originPx: z.strictObject({ x: z.int(), y: z.int() }), width: Size, height: Size });

const CanopyGrid = z.strictObject({
  name: z.enum(['canopy-inner', 'canopy-outer']),
  /** Relative to data/raw. */
  file: z.enum(['canopy-inner.png', 'canopy-outer.png']),
  elevationGrid: ElevationGrid,
  elevationSha256: Sha256,
  bboxSR: z.literal(3857),
  bbox: z.strictObject({ xmin: z.number(), ymin: z.number(), xmax: z.number(), ymax: z.number() }),
  cellMercatorM: z.number().positive(),
  eptResolutionM: z.number().positive(),
  chunkCells: Size,
  chunks: z.strictObject({ planned: Count, read: Count, withLidar: Count }),
  scope: Text,
  landCells: Count,
  answeredLandCells: Count,
  lidarAnswerShareOfLand: z.number().min(0).max(1),
  meanLandCover: z.number().min(0).max(1),
  meanCanopyHeightM: z.number().min(0),
  bytes: Size,
  sha256: Sha256,
});

/**
 * The record of the lidar canopy bake: which lidar resources were read, the pipeline, the rules and the two rasters pinned by hash.
 *
 * @displayName Canopy lidar processing manifest
 * @strategicPurpose The canopy rasters are not downloaded as they are; they are a reduction of a lidar read, and the map is only reproducible if this record of what was read, how and with which result survives byte for byte.
 * @tacticalObjective Declares the strict shape of data/raw/canopy-inputs.json (resources, footprint index, PDAL stages, rules, the two grids with their hashes, point and chunk counts, chunks without ground or failed).
 */
export const CanopyInputsSchema = z.strictObject({
  source: Text,
  licence: Text,
  capturedOn: Day,
  note: Text,
  pdal: Text,
  eptResources: z.array(z.strictObject({ name: Text, url: z.url() })).min(1),
  footprintIndex: z.strictObject({ url: z.url(), sha256: Sha256, bytes: Size, note: Text }),
  pipeline: z.strictObject({
    stepA: PdalPipeline,
    stepB: z.array(z.strictObject({ name: Text, pipeline: PdalPipeline })).min(1),
    note: Text,
  }),
  rules: z.strictObject({
    cover: Text,
    canopyHeightAboveGroundM: z.tuple([z.number(), z.number()]),
    answer: Text,
    water: Text,
    pixel: Text,
    noiseClassesDropped: z.array(z.int()),
  }),
  grids: z.array(CanopyGrid).length(2, { error: 'the canopy manifest holds the inner and the outer grid' }),
  totalPointsRead: Count,
  chunkCount: Count,
  noGroundChunks: z.array(ChunkRecord),
  failedChunks: z.array(ChunkRecord.extend({ error: Text })),
});

// ---- read and write -------------------------------------------------------------------------------------------------------------

function readJson(text, what) {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${what}: the manifest is not JSON (${err instanceof Error ? err.message : String(err)})`);
  }
}

const observedKeys = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? `[${Object.keys(value).join(', ')}]` : typeof value);

function check(schema, value, what) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`${what} is not a valid inputs manifest (observed top-level keys: ${observedKeys(value)}):\n${z.prettifyError(parsed.error)}`);
  }
}

/**
 * Parse manifest text. `expectedFormat` is the `format` the reading script needs, so a reader handed another source's manifest stops. The
 * validated value is returned as it was read (the schemas are strict, so nothing is stripped), which keeps its key order for a rewrite.
 */
export function parseInputsManifest(text, what, expectedFormat) {
  const value = readJson(text, what);
  check(InputsManifestSchema, value, what);
  if (value.format !== expectedFormat) {
    throw new Error(`${what} is a ${value.format} manifest, and this script reads a ${expectedFormat} manifest`);
  }
  return value;
}

/** Validate a manifest a capture is about to write and return the text to write. Throws, returning nothing, when it does not fit. */
export function serialiseInputsManifest(value, what) {
  check(InputsManifestSchema, value, what);
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Parse the text of data/raw/canopy-inputs.json. */
export function parseCanopyInputs(text, what) {
  const value = readJson(text, what);
  check(CanopyInputsSchema, value, what);
  return value;
}

/** Validate the canopy manifest the canopy bake is about to write and return the text to write. */
export function serialiseCanopyInputs(value, what) {
  check(CanopyInputsSchema, value, what);
  return `${JSON.stringify(value, null, 2)}\n`;
}
