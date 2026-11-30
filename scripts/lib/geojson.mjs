// The parse step of the capture scripts: a downloaded body is checked against a Zod 4 schema before anything is written.
// Anything unexpected throws with a plain reason; nothing here returns an empty list for a body it did not understand.
import { z } from 'zod';

const Position = z.array(z.number()).min(2, { error: 'a position needs a longitude and a latitude' });
const LinearRing = z.array(Position).min(4, { error: 'a polygon ring needs at least four positions' });
const Polygon = z.object({ type: z.literal('Polygon'), coordinates: z.array(LinearRing).min(1) });
const MultiPolygon = z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(z.array(LinearRing).min(1)).min(1) });

const NeighborhoodFeature = z.object({
  type: z.literal('Feature'),
  // Strict on purpose: the capture asks for `outFields=NAME,ID` only. The layer's edit-tracking attributes (`created_user`,
  // `last_edited_user`, dates) hold account names and an email address, and must never reach this public repo, so any other
  // property fails the capture loudly.
  properties: z.strictObject({
    ID: z.int({ error: 'a neighborhood needs an integer ID' }),
    NAME: z.string({ error: 'a neighborhood needs a name' }).min(1, { error: 'a neighborhood name is empty' }),
  }),
  geometry: z.discriminatedUnion('type', [Polygon, MultiPolygon]),
});

/**
 * The City of Duluth neighborhoods layer, as ArcGIS `f=geojson` sends it.
 *
 * @displayName Duluth neighborhoods answer
 * @strategicPurpose The 31 official neighborhoods come from the City's GIS layer, whose edit-tracking attributes hold account names and an email address, so the capture asks for two fields and an answer that carries any other attribute must fail before it reaches this public repository.
 * @tacticalObjective Reads a FeatureCollection of at least one Polygon or MultiPolygon feature whose properties are exactly an integer `ID` and a non-empty `NAME`; `parseNeighborhoodsGeoJson` also refuses a repeated name or ID.
 */
const NeighborhoodCollection = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(NeighborhoodFeature).min(1, { error: 'the answer holds no neighborhood' }),
});

function readJson(text, what) {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${what}: the body is not JSON (${err instanceof Error ? err.message : String(err)})`);
  }
}

/** The top-level keys of a body, for a message that says what arrived. */
const observedKeys = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? `[${Object.keys(value).join(', ')}]` : typeof value);

const pathText = (path) =>
  path
    .map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`))
    .join('')
    .replace(/^\./, '');

/** The issues of a failed parse, one line per distinct message: a whole layer with the same extra attribute is one line with a count, not hundreds. */
function summariseIssues(issues) {
  const groups = new Map();
  for (const issue of issues) {
    const group = groups.get(issue.message) ?? { count: 0, first: pathText(issue.path) };
    group.count++;
    groups.set(issue.message, group);
  }
  return [...groups].map(([message, { count, first }]) => `✖ ${message}${count > 1 ? ` (${count} times, first at ${first})` : first ? ` (at ${first})` : ''}`).join('\n');
}

function check(schema, value, what) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`${what} is not what the script expects (observed top-level keys: ${observedKeys(value)}):\n${summariseIssues(parsed.error.issues)}`);
  }
  return parsed.data;
}

/** City of Duluth neighborhoods: a FeatureCollection of Polygon and MultiPolygon with an integer `ID` and a non-empty `NAME`. */
export function parseNeighborhoodsGeoJson(text) {
  const data = check(NeighborhoodCollection, readJson(text, 'neighborhoods'), 'the neighborhoods answer');
  const names = new Set();
  const ids = new Set();
  for (const f of data.features) {
    if (names.has(f.properties.NAME)) throw new Error(`neighborhoods: duplicate name ${JSON.stringify(f.properties.NAME)}`);
    if (ids.has(f.properties.ID)) throw new Error(`neighborhoods: duplicate ID ${f.properties.ID}`);
    names.add(f.properties.NAME);
    ids.add(f.properties.ID);
  }
  return data;
}

const LineString = z.object({ type: z.literal('LineString'), coordinates: z.array(Position).min(2) });
const MultiLineString = z.object({ type: z.literal('MultiLineString'), coordinates: z.array(z.array(Position).min(2)).min(1) });

/**
 * The TIGERweb Transportation layers the lines capture asks for, and for each the ONLY fields it asks for (`outFields`). One list drives both the
 * request (`tigerLinesUrl`) and the strict schema below, so the two cannot drift: a field the bake does not read is never requested, and an answer
 * that carries one anyway fails the capture. The bake reads `NAME` and `RTTYP` (to name a route) and `MTFCC`; the railroad layer has no `RTTYP`.
 */
export const TIGER_LINE_LAYERS = Object.freeze({
  2: Object.freeze({ label: 'primary roads', fields: Object.freeze(['NAME', 'RTTYP', 'MTFCC']) }),
  6: Object.freeze({ label: 'secondary roads', fields: Object.freeze(['NAME', 'RTTYP', 'MTFCC']) }),
  9: Object.freeze({ label: 'railroads', fields: Object.freeze(['NAME', 'MTFCC']) }),
});

const TIGER_LINES_BASE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer';

function tigerLayer(layer) {
  const spec = TIGER_LINE_LAYERS[layer];
  if (!spec) throw new Error(`TIGERweb layer ${JSON.stringify(layer)} is not one the lines capture knows (${Object.keys(TIGER_LINE_LAYERS).join(', ')})`);
  return spec;
}

/** The query URL of one layer for a box `{ west, east, south, north }`: the box, WGS84 GeoJSON, and `outFields` of exactly the fields the bake reads. */
export function tigerLinesUrl(layer, box) {
  const { fields } = tigerLayer(layer);
  return `${TIGER_LINES_BASE}/${layer}/query?geometry=${box.west},${box.south},${box.east},${box.north}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=${fields.join(',')}&outSR=4326&f=geojson`;
}

const TIGER_FIELD_SCHEMAS = {
  // A road or railroad can have no name or no route type: the field is always there (the request names it), its value may be null.
  NAME: z.string({ error: 'a TIGER line needs a NAME (a string, or null)' }).nullable(),
  RTTYP: z.string({ error: 'a TIGER road needs an RTTYP (a string, or null)' }).nullable(),
  MTFCC: z.string({ error: 'a TIGER line needs an MTFCC code' }),
};

/**
 * The schema of one TIGERweb Transportation layer answer, built from the field list the capture requested.
 *
 * @displayName TIGERweb road and rail answer
 * @strategicPurpose The highways and railroads come from the Census Bureau, and one field list drives both the request and this schema, so a field the bake does not read is never asked for and an answer that carries one anyway fails the capture.
 * @tacticalObjective Builds a strict FeatureCollection schema of at least one LineString or MultiLineString feature whose properties are exactly `fields` (`NAME`, `RTTYP`, `MTFCC` as they apply); `parseTigerLines` checks every layer answer with it.
 */
function tigerCollectionSchema(fields) {
  const feature = z.strictObject({
    type: z.literal('Feature'),
    id: z.int().optional(),
    // Strict on purpose: the capture asks for exactly `fields`, so any other attribute (a name, an account, an edit date) fails it loudly.
    properties: z.strictObject(Object.fromEntries(fields.map((f) => [f, TIGER_FIELD_SCHEMAS[f]]))),
    geometry: z.discriminatedUnion('type', [LineString, MultiLineString]),
  });
  return z.strictObject({
    type: z.literal('FeatureCollection'),
    exceededTransferLimit: z.boolean().optional(),
    features: z.array(feature).min(1, { error: 'the answer holds no line' }),
  });
}

/**
 * US Census TIGERweb roads (layers 2 and 6) or railroads (layer 9): LineString features with exactly the fields of `TIGER_LINE_LAYERS[layer]`.
 * A truncated answer, an empty one and any extra or missing attribute are refused; the message names the top-level keys that arrived.
 */
export function parseTigerLines(text, layer) {
  const { label, fields } = tigerLayer(layer);
  const raw = readJson(text, `TIGERweb layer ${layer} (${label})`);
  if (raw && typeof raw === 'object' && raw.exceededTransferLimit === true) {
    throw new Error(`TIGERweb layer ${layer} (${label}): the answer hit the server transfer limit, so it is truncated; split the query`);
  }
  return check(tigerCollectionSchema(fields), raw, `the TIGERweb layer ${layer} (${label}) answer`);
}

const OverpassWay = z.object({
  type: z.literal('way'),
  id: z.int(),
  geometry: z.array(z.object({ lat: z.number(), lon: z.number() })).min(2, { error: 'a way needs at least two nodes' }),
  tags: z
    .record(z.string(), z.string())
    .optional()
    .transform((v) => v ?? {}),
});

/**
 * The Overpass answer for the bridges: ways with their node positions and free-form tags.
 *
 * @displayName Overpass bridges answer
 * @strategicPurpose The bridge decks come from OpenStreetMap, and a timeout or a memory error arrives as a partial answer that still parses, so the answer must hold at least one way and `parseOverpassBridges` must refuse one with a `remark`.
 * @tacticalObjective Reads the `elements` of an Overpass `out geom tags` answer: ways only, each with an integer `id`, at least two lat/lon nodes and a string-to-string `tags` record (empty when absent).
 */
const OverpassAnswer = z.object({
  elements: z.array(OverpassWay).min(1, { error: 'the answer holds no way' }),
});

/** Overpass `out geom tags` for ways. A body with a `remark` is a timeout or a memory error with partial content, and is refused. */
export function parseOverpassBridges(text) {
  const raw = readJson(text, 'Overpass');
  if (raw && typeof raw === 'object' && typeof raw.remark === 'string') {
    throw new Error(`Overpass: partial answer, the server remark reads: ${raw.remark}`);
  }
  return check(OverpassAnswer, raw, 'the Overpass answer');
}
