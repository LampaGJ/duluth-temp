// The pure steps of scripts/capture-airports.mjs and scripts/build-airports.mjs: the Overpass answer pinned to the tags the bake
// reads, the runway, taxiway and apron geometry in grid pixels, and the footprints of the modelled Duluth International buildings.
// No clock, no Math.random, no I/O: the same input always gives the same output, so the bake is replayable byte for byte.
import { z } from 'zod';

// ---- the capture ----------------------------------------------------------------------------------------------------------

/**
 * The only tags kept from OpenStreetMap, in code-unit order. Everything else (addresses, websites, notes, `fixme`, source and
 * editor tags) is dropped by the capture before anything is written, and the pinned schema is strict, so a stray key fails.
 */
export const AIRPORT_TAG_KEYS = Object.freeze(['aeroway', 'building', 'building:levels', 'height', 'military', 'name', 'ref', 'roof:shape', 'surface', 'width']);

const OverpassWay = z.object({
  type: z.literal('way', { error: 'the airport query asks for ways only' }),
  id: z.int().positive(),
  geometry: z.array(z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) })).min(2, { error: 'a way needs at least two nodes' }),
  tags: z
    .record(z.string(), z.string())
    .optional()
    .transform((v) => v ?? {}),
});
/**
 * The Overpass answer to the airport query, as it arrives: ways with their node positions and free-form tags.
 *
 * @displayName Overpass airport answer
 * @strategicPurpose The airport capture pins OpenStreetMap data once, so an answer with no way, a node where a way was asked for or a position outside the globe must stop the capture before anything is written.
 * @tacticalObjective Reads the `elements` of an Overpass `out tags geom` answer: ways only, each with a positive `id`, at least two latitude and longitude nodes and a string-to-string `tags` record; `pinAirportAnswer` then keeps only the tags in `AIRPORT_TAG_KEYS`.
 */
const OverpassAnswer = z.object({ elements: z.array(OverpassWay).min(1, { error: 'the answer holds no way' }) });

const TagsSchema = z.strictObject(Object.fromEntries(AIRPORT_TAG_KEYS.map((k) => [k, z.string().min(1).optional()])));
const PinnedElement = z.strictObject({
  id: z.int().positive(),
  tags: TagsSchema,
  geometry: z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(2),
});
/**
 * The committed raw file `data/raw/airports-osm.json`. Strict at every level: no key the bake does not read can be in it.
 *
 * @displayName Pinned airport capture
 * @strategicPurpose The airport bake and the buildings bake read the pinned OpenStreetMap file, not the live server, and the file sits in a public repository, so it may hold only the tags the bakes read and never an editor's name or a contact tag.
 * @tacticalObjective Reads `data/raw/airports-osm.json`: the format and version literals and, per way, a positive `id`, the kept tags (strict, so any other key fails) and the `[lon, lat]` node positions; the airport and buildings bakes parse it before anything is computed.
 */
export const AirportsPinnedSchema = z.strictObject({
  format: z.literal('duluth-airports-osm'),
  version: z.literal(1),
  elements: z.array(PinnedElement).min(1),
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

/**
 * An Overpass `out tags geom` answer (ways) as the pinned file: per way only `id`, the kept tags (keys in code-unit order) and the
 * node positions as `[lon, lat]`; ways sorted by id; a way left with no kept tag is dropped. The answer's header (its database
 * timestamp) and any meta are never copied, so the same map data always pins to the same bytes. A `remark` (a timeout or memory
 * error with partial content) is refused.
 */
export function pinAirportAnswer(text) {
  const raw = readJson(text, 'Overpass');
  if (raw && typeof raw === 'object' && typeof raw.remark === 'string') throw new Error(`Overpass: partial answer, the server remark reads: ${raw.remark}`);
  const answer = check(OverpassAnswer, raw, 'the Overpass answer');
  const byId = new Map();
  for (const w of answer.elements) {
    const tags = {};
    for (const k of AIRPORT_TAG_KEYS) if (typeof w.tags[k] === 'string' && w.tags[k].length > 0) tags[k] = w.tags[k];
    if (Object.keys(tags).length === 0) continue;
    byId.set(w.id, { id: w.id, tags, geometry: w.geometry.map((g) => [g.lon, g.lat]) });
  }
  const elements = [...byId.keys()].sort((a, b) => a - b).map((id) => byId.get(id));
  return check(AirportsPinnedSchema, { format: 'duluth-airports-osm', version: 1, elements }, 'the pinned airport file');
}

/** The pinned file's bytes: a header line, then one way per line, so a re-capture diffs by way. */
export function serialisePinned(pinned) {
  const head = JSON.stringify({ format: pinned.format, version: pinned.version });
  return `${head.slice(0, -1)},"elements":[\n${pinned.elements.map((e) => JSON.stringify(e)).join(',\n')}\n]}\n`;
}

export function parseAirportsPinned(text) {
  return check(AirportsPinnedSchema, readJson(text, 'data/raw/airports-osm.json'), 'data/raw/airports-osm.json');
}

// ---- the bake -------------------------------------------------------------------------------------------------------------

/**
 * The three airports the map draws, with their FAA field reference points (AirNav, https://www.airnav.com/airport/KDLH, /KDYT,
 * /KSUW) and the taxiway width used when a taxiway carries no `width` tag: 23 m (75 ft, the FAA design group IV width) at Duluth
 * International, 10.5 m (35 ft, group II) at the two small fields. A feature belongs to the nearest airport within `AIRPORT_REACH_KM`;
 * anything farther (private grass strips) is left out.
 */
export const AIRPORTS = Object.freeze([
  { key: 'KDLH', name: 'Duluth International Airport', lon: -92.1932372, lat: 46.8420698, taxiwayWidthM: 23 },
  { key: 'KDYT', name: 'Sky Harbor Airport', lon: -92.0444, lat: 46.7221, taxiwayWidthM: 10.5 },
  { key: 'KSUW', name: 'Richard I. Bong Airport', lon: -92.0946, lat: 46.6897, taxiwayWidthM: 10.5 },
]);
export const AIRPORT_REACH_KM = 3;
/** Runway width when the way has no usable `width` tag, m. */
export const DEFAULT_RUNWAY_WIDTH_M = 23;
/** Stored coordinates are integers of 1/64 pixel of the inner grid (about 0.8 m): a runway end or a hangar corner keeps its place. */
export const AIRPORT_QUANTUM = 64;

/**
 * The Duluth International buildings drawn as models (OpenStreetMap way ids; the bake stops when one is missing). Heights in metres:
 * the terminal's 12.2 m (40 ft) glass front and a roof crest above it (aviationpros.com, "Airport terminal construction", 2013); the
 * control tower's 13.7 m (45 ft) (aviationpros.com, "FAA eyes locations for Duluth airport tower"), standing on the east end of the
 * low building whose shadow shows it on the aerial photo; the former Northwest Airlines maintenance hangar, now the Cirrus Innovation
 * Center (avweb.com, "Duluth gives Cirrus massive hangar", 189,000 sq ft), at a long-span hangar's 20 m; the 148th Fighter Wing's
 * hangars on the Air National Guard apron east of runway 3/21 (en.wikipedia.org, "Duluth Air National Guard Base"); the three Cirrus
 * Aircraft plant buildings (tagged with two levels). Heights other than the terminal front and the tower are estimates.
 */
export const MODELS = Object.freeze([
  { way: 382011653, kind: 'terminal', heightM: 13 },
  { way: 382011665, kind: 'garage', heightM: 10 },
  { way: 636711954, kind: 'tower', heightM: 13.7 },
  { way: 393040847, kind: 'maintenance-hangar', heightM: 20 },
  { way: 393040810, kind: 'ang-hangar', heightM: 15 },
  { way: 393040850, kind: 'ang-hangar', heightM: 12 },
  { way: 393040869, kind: 'ang-hangar', heightM: 10 },
  { way: 393040835, kind: 'ang-hangar', heightM: 9 },
  { way: 168944967, kind: 'ang-hangar', heightM: 8 },
  { way: 293494096, kind: 'plant', heightM: 10 },
  { way: 293494212, kind: 'plant', heightM: 10 },
  { way: 293494218, kind: 'plant', heightM: 9 },
]);

const EARTH_RADIUS_KM = 6371.0088;
const toRad = (d) => (d * Math.PI) / 180;
function distanceKm(lon1, lat1, lon2, lat2) {
  const a = Math.sin(toRad(lat2 - lat1) / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lon2 - lon1) / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The key of the nearest airport within `AIRPORT_REACH_KM` of (lon, lat), or null. */
export function assignAirport(lon, lat) {
  let best = null;
  let bestKm = AIRPORT_REACH_KM;
  for (const a of AIRPORTS) {
    const d = distanceKm(lon, lat, a.lon, a.lat);
    if (d <= bestKm) {
      bestKm = d;
      best = a.key;
    }
  }
  return best;
}

const UNPAVED = new Set(['grass', 'turf', 'dirt', 'earth', 'ground', 'gravel', 'sand', 'unpaved', 'water']);
/** A runway with no `surface` tag counts as paved (the big fields tag theirs; the grass strips say grass). */
export const isPaved = (surface) => surface === undefined || !UNPAVED.has(surface);

/** A `width` tag in metres (a bare positive number), else the fallback. */
export function parseWidthM(tag, fallback) {
  if (typeof tag !== 'string' || !/^\d+(\.\d+)?$/.test(tag.trim())) return fallback;
  const v = Number(tag);
  return v > 0 ? v : fallback;
}

/**
 * The painted number at each end of a runway drawn from its first node to its last at true bearing `bearingDeg`: `[first, last]`.
 * The first end carries the number of the heading flown when landing from it, which is the bearing of the way. The ref's two
 * numbers are matched to the ends by which lies nearer that heading (magnetic and true differ by about 1 degree here, far less
 * than the 180 between the two). A side letter (L, C, R) is dropped. Null when the ref is not two numbers.
 */
export function runwayNumbers(ref, bearingDeg) {
  if (typeof ref !== 'string') return null;
  const m = /^\s*0?(\d{1,2})[LCR]?\s*\/\s*0?(\d{1,2})[LCR]?\s*$/.exec(ref);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const off = (n) => {
    const d = Math.abs(((n * 10 - bearingDeg) % 360) + 360) % 360;
    return Math.min(d, 360 - d);
  };
  return off(a) <= off(b) ? [a, b] : [b, a];
}

/** Initial true bearing from (lon1, lat1) to (lon2, lat2), degrees clockwise from north. */
export function bearingDeg(lon1, lat1, lon2, lat2) {
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return ((((Math.atan2(y, x) * 180) / Math.PI) % 360) + 360) % 360;
}

// `+ 0` turns a rounded -0 into 0.
const q = (v) => Math.round(v * AIRPORT_QUANTUM) + 0;

/** Pixel points as a flat array of quanta, consecutive repeats dropped. */
export function quantiseLine(points) {
  const out = [];
  for (const [x, y] of points) {
    const qx = q(x);
    const qy = q(y);
    const n = out.length;
    if (n >= 2 && out[n - 2] === qx && out[n - 1] === qy) continue;
    out.push(qx, qy);
  }
  return out;
}

/** A closed ring of pixel points as flat quanta, without the repeated closing point. */
export function quantiseRing(points) {
  const flat = quantiseLine(points);
  const n = flat.length;
  if (n >= 4 && flat[0] === flat[n - 2] && flat[1] === flat[n - 1]) return flat.slice(0, n - 2);
  return flat;
}

/**
 * The footprint of each modelled building as `{ model, ring }` (ring: `[lon, lat]` points without the closing repeat), in the order of
 * `MODELS`. Stops with a plain message when a model's way is missing from the pinned data or is not a closed ring.
 */
export function modelRings(pinned) {
  const byId = new Map(pinned.elements.map((e) => [e.id, e]));
  return MODELS.map((model) => {
    const e = byId.get(model.way);
    if (!e) throw new Error(`modelled building way ${model.way} (${model.kind}) is missing from data/raw/airports-osm.json; re-capture or update MODELS`);
    const g = e.geometry;
    const first = g[0];
    const last = g[g.length - 1];
    if (g.length < 4 || first[0] !== last[0] || first[1] !== last[1]) throw new Error(`modelled building way ${model.way} is not a closed ring`);
    return { model, name: e.tags.name ?? null, ring: g.slice(0, -1) };
  });
}
