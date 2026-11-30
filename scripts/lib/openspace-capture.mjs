// The capture side of the open-space layers (parks and paper lanes), shared by scripts/capture-openspace.mjs and its test: the four ArcGIS layers
// that are read, the ONE list of fields asked for from each (it drives both the request and the strict response schema, so the two cannot drift),
// and the parse step: a body is checked against a Zod 4 schema before anything is written, and an unexpected attribute fails the capture.
// Nothing here reads the clock or the network.
import { z } from 'zod';

/** The map box the page draws (the same one the lines and areas captures use). */
export const BOX = Object.freeze({ west: -92.45, east: -91.85, south: 46.6, north: 46.95 });

const COUNTY = 'https://gis.stlouiscountymn.gov/server2/rest/services/GeneralUse';

/**
 * The four layers. `fields` is `outFields` AND the only properties a response may carry: a layer also holds editor accounts and edit dates
 * (the parks layer has `created_user` and `last_edited_user`), which this public repository never requests. `where` narrows the request to what
 * the bake reads. `page` is the server's page size (`maxRecordCount`).
 */
export const OPEN_SPACE_LAYERS = Object.freeze({
  parks: Object.freeze({
    file: 'openspace-parks.geojson',
    label: 'City of Duluth park boundaries (ParkBoundaryService layer 0)',
    base: 'https://utility.arcgis.com/usrsvcs/servers/b132d6d3b1864dc8a8c8493c46bb71f9/rest/services/Parks/ParkBoundaryService/MapServer/0',
    where: '1=1',
    fields: Object.freeze(['PARK_NAME', 'PARK_TYPE', 'DISTRICT', 'ACRES']),
    geometry: 'polygon',
    page: 1000,
    credit: 'City of Duluth, Parks and Recreation (ParkBoundaryService)',
  }),
  rowActive: Object.freeze({
    file: 'openspace-row-active.geojson',
    label: 'St. Louis County right-of-way, Active (Cadastral layer 11, Road)',
    base: `${COUNTY}/Cadastral/MapServer/11`,
    where: "ROW_STATUS='Active'",
    fields: Object.freeze(['ROAD_JURIS', 'ROW_STATUS', 'ROW_TYPE', 'FILE_NUM']),
    geometry: 'polygon',
    page: 2000,
    credit: 'St. Louis County, Minnesota (Cadastral service, Road right-of-way)',
  }),
  rowVacated: Object.freeze({
    file: 'openspace-row-vacated.geojson',
    label: 'St. Louis County right-of-way, Vacated (Cadastral layer 17, Vacated Road ROW)',
    base: `${COUNTY}/Cadastral/MapServer/17`,
    where: '1=1',
    fields: Object.freeze(['ROW_STATUS', 'ROW_TYPE', 'FILE_NUM']),
    geometry: 'polygon',
    page: 2000,
    credit: 'St. Louis County, Minnesota (Cadastral service, Vacated Road ROW)',
  }),
  centrelines: Object.freeze({
    file: 'openspace-centrelines.geojson',
    label: 'St. Louis County road centerlines (Open_Data layer 18)',
    base: `${COUNTY}/Open_Data/MapServer/18`,
    where: '1=1',
    fields: Object.freeze(['FeatureType', 'SURF_TYPE']),
    geometry: 'line',
    page: 2000,
    credit: 'St. Louis County Sheriff Office 9-1-1 Communications (Open_Data service, Road Centerlines)',
  }),
});

const SPATIAL = `geometry=${BOX.west},${BOX.south},${BOX.east},${BOX.north}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects`;

function layer(key) {
  const spec = OPEN_SPACE_LAYERS[key];
  if (!spec) throw new Error(`open-space layer ${JSON.stringify(key)} is not one the capture knows (${Object.keys(OPEN_SPACE_LAYERS).join(', ')})`);
  return spec;
}

/** The query without a page: what the manifest records as the entry's `url`. Explicit `outFields`, WGS84, six decimals (about 0.1 m). */
export function openSpaceBaseUrl(key) {
  const { base, where, fields } = layer(key);
  return `${base}/query?where=${encodeURIComponent(where)}&${SPATIAL}&outFields=${fields.join(',')}&outSR=4326&geometryPrecision=6&orderByFields=OBJECTID&f=geojson`;
}

/** One page of the query: the base query plus the offset and the page size. */
export function openSpacePageUrl(key, offset) {
  return `${openSpaceBaseUrl(key)}&resultOffset=${offset}&resultRecordCount=${layer(key).page}`;
}

/** The count-only query used to check that the pages add up to everything the layer holds in the box. */
export function openSpaceCountUrl(key) {
  const { base, where } = layer(key);
  return `${base}/query?where=${encodeURIComponent(where)}&${SPATIAL}&returnCountOnly=true&f=json`;
}

const Position = z.array(z.number()).min(2, { error: 'a position needs a longitude and a latitude' });
// A ring may be degenerate in the source (the county's right-of-way layer holds a few with fewer than four positions): the capture keeps what the
// service says, and the bake drops and counts each one.
const LinearRing = z.array(Position).min(1, { error: 'a polygon ring needs at least one position' });
const Polygon = z.object({ type: z.literal('Polygon'), coordinates: z.array(LinearRing).min(1) });
const MultiPolygon = z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(z.array(LinearRing).min(1)).min(1) });
const LineString = z.object({ type: z.literal('LineString'), coordinates: z.array(Position).min(2) });
const MultiLineString = z.object({ type: z.literal('MultiLineString'), coordinates: z.array(z.array(Position).min(2)).min(1) });

const FIELD_SCHEMAS = {
  PARK_NAME: z.string().min(1, { error: 'a park needs a name' }),
  PARK_TYPE: z.string().nullable(),
  DISTRICT: z.string().nullable(),
  ACRES: z.number().nullable(),
  ROAD_JURIS: z.string().nullable(),
  ROW_STATUS: z.string({ error: 'a right-of-way needs a status' }),
  ROW_TYPE: z.string().nullable(),
  FILE_NUM: z.string().nullable(),
  FeatureType: z.string().nullable(),
  SURF_TYPE: z.string().nullable(),
};

/**
 * The strict schema of one county open-space layer's GeoJSON answer, built from that layer's spec.
 *
 * @displayName County open-space layer answer
 * @strategicPurpose The request names exactly the fields the bake reads, so an attribute nobody asked for (an editor account, an edit date) must fail the capture instead of reaching a committed file.
 * @tacticalObjective Takes a layer spec and returns a strict FeatureCollection schema: a polygon or line geometry as the spec says, and properties holding exactly `spec.fields` with their field schemas.
 */
function collectionSchema(spec) {
  const geometry = spec.geometry === 'polygon' ? z.discriminatedUnion('type', [Polygon, MultiPolygon]) : z.discriminatedUnion('type', [LineString, MultiLineString]);
  const feature = z.strictObject({
    type: z.literal('Feature'),
    // Strict on purpose: the request names exactly `spec.fields`, so any other attribute (an editor account, an edit date) fails the capture.
    properties: z.strictObject(Object.fromEntries(spec.fields.map((f) => [f, FIELD_SCHEMAS[f]]))),
    geometry,
  });
  return z.strictObject({
    type: z.literal('FeatureCollection'),
    exceededTransferLimit: z.boolean().optional(),
    // ArcGIS repeats the flag in a top-level `properties` object.
    properties: z.strictObject({ exceededTransferLimit: z.boolean().optional() }).optional(),
    features: z.array(feature),
  });
}

const pathText = (path) =>
  path
    .map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`))
    .join('')
    .replace(/^\./, '');

/** One line per distinct issue message, with a count: a whole layer with the same extra attribute is one line, not thousands. */
function summarise(issues) {
  const groups = new Map();
  for (const issue of issues) {
    const g = groups.get(issue.message) ?? { count: 0, first: pathText(issue.path) };
    g.count++;
    groups.set(issue.message, g);
  }
  return [...groups].map(([m, { count, first }]) => `x ${m}${count > 1 ? ` (${count} times, first at ${first})` : first ? ` (at ${first})` : ''}`).join('\n');
}

/**
 * One page of a layer: a FeatureCollection whose features carry exactly the layer's fields. Returns `{ features, more }`, `more` being the server's
 * "there is another page" flag. An error answer (ArcGIS answers HTTP 200 with an `error` object), an extra attribute and a bad shape all throw.
 */
export function parseOpenSpacePage(text, key) {
  const spec = layer(key);
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`${spec.label}: the body is not JSON (${err instanceof Error ? err.message : String(err)})`);
  }
  if (raw && typeof raw === 'object' && raw.error) throw new Error(`${spec.label}: the server answered with an error: ${JSON.stringify(raw.error).slice(0, 200)}`);
  const parsed = collectionSchema(spec).safeParse(raw);
  if (!parsed.success) {
    const keys = raw && typeof raw === 'object' && !Array.isArray(raw) ? `[${Object.keys(raw).join(', ')}]` : typeof raw;
    throw new Error(`${spec.label}: the answer is not what the capture expects (top-level keys ${keys}):\n${summarise(parsed.error.issues)}`);
  }
  return { features: parsed.data.features, more: parsed.data.exceededTransferLimit === true || parsed.data.properties?.exceededTransferLimit === true };
}

/** The pinned file: the pages' features in the order the server gave them, as one FeatureCollection. The same features always give the same bytes. */
export function serialiseOpenSpace(features) {
  return Buffer.from(`${JSON.stringify({ type: 'FeatureCollection', features })}\n`);
}

/** The pinned file read back (the bake's input): checked against the same schema, with no paging flag. */
export function parseOpenSpaceFile(text, key) {
  const { features, more } = parseOpenSpacePage(text, key);
  if (more) throw new Error(`${layer(key).label}: the pinned file says it is truncated`);
  return features;
}

/** The count answer of `openSpaceCountUrl`. */
export function parseOpenSpaceCount(text, key) {
  const spec = layer(key);
  const parsed = z.strictObject({ count: z.int().nonnegative() }).safeParse(JSON.parse(text));
  if (!parsed.success) throw new Error(`${spec.label}: the count answer is not { count }: ${text.slice(0, 120)}`);
  return parsed.data.count;
}

/** A pinned file over this many bytes is not committed (the old capture moved it to the git-ignored data/cache); the updater refuses it instead. */
export const COMMIT_LIMIT_BYTES = 5_000_000;

/** The registry source of each layer: the key its updater manifest, its pin and its fetch plan are named by. */
export const SOURCE_OF_LAYER = Object.freeze({ parks: 'parks-city', rowActive: 'row-active-county', rowVacated: 'row-vacated-county', centrelines: 'road-centrelines-county' });
const LAYER_OF_SOURCE = Object.freeze(Object.fromEntries(Object.entries(SOURCE_OF_LAYER).map(([layerKey, sourceKey]) => [sourceKey, layerKey])));

/**
 * The pinned file of a layer, from the answers of its updater plan (`assembly.finish` of the registry entry, scripts/lib/update/assemble.mjs): the
 * count answer, then the pages in order. The same parse, the same checks and the same bytes as scripts/capture-openspace.mjs wrote: every page is
 * parsed with the strict schema, the pages must add up to the count, the file is `serialiseOpenSpace` of the features in the order the server gave them.
 * A file over `COMMIT_LIMIT_BYTES` is refused (the registry declares the output committed).
 */
export function finishOpenSpace(answers, { source }) {
  const key = LAYER_OF_SOURCE[source.key];
  if (key === undefined) throw new Error(`${source.key} is not one of the open-space layers (${Object.keys(LAYER_OF_SOURCE).join(', ')})`);
  const spec = layer(key);
  const expected = parseOpenSpaceCount(answers[0] ?? '', key);
  const features = answers.slice(1).flatMap((text) => parseOpenSpacePage(text, key).features);
  if (features.length !== expected) throw new Error(`${spec.label}: the server counts ${expected} features in the box and the pages hold ${features.length}`);
  const bytes = serialiseOpenSpace(features);
  if (bytes.length > COMMIT_LIMIT_BYTES)
    throw new Error(`${spec.label}: the file is ${bytes.length} bytes, over the ${COMMIT_LIMIT_BYTES} a committed file may be; declare it a cache output in the registry`);
  return { text: bytes.toString('utf8'), records: features.length };
}
