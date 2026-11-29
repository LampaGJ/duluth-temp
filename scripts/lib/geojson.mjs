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

function check(schema, value, what) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(`${what} is not what the script expects:\n${z.prettifyError(parsed.error)}`);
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

const TigerFeature = z.object({
  type: z.literal('Feature'),
  properties: z.object({
    NAME: z.string().nullable().optional().transform((v) => v ?? null),
    RTTYP: z.string().nullable().optional().transform((v) => v ?? null),
    MTFCC: z.string({ error: 'a TIGER line needs an MTFCC code' }),
  }),
  geometry: z.discriminatedUnion('type', [LineString, MultiLineString]),
});

const TigerCollection = z.object({
  type: z.literal('FeatureCollection'),
  exceededTransferLimit: z.boolean().optional(),
  features: z.array(TigerFeature).min(1, { error: 'the answer holds no line' }),
});

/** US Census TIGERweb roads or railroads: LineString features with `NAME`, `RTTYP` (roads) and `MTFCC`. A truncated answer is refused. */
export function parseTigerLines(text) {
  const raw = readJson(text, 'TIGERweb');
  if (raw && typeof raw === 'object' && raw.exceededTransferLimit === true) {
    throw new Error('TIGERweb: the answer hit the server transfer limit, so it is truncated; split the query');
  }
  return check(TigerCollection, raw, 'the TIGERweb answer');
}

const OverpassWay = z.object({
  type: z.literal('way'),
  id: z.int(),
  geometry: z.array(z.object({ lat: z.number(), lon: z.number() })).min(2, { error: 'a way needs at least two nodes' }),
  tags: z.record(z.string(), z.string()).optional().transform((v) => v ?? {}),
});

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
