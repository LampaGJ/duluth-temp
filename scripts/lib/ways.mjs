// The pure steps of scripts/capture-ways.mjs and scripts/build-ways.mjs: the three answers pinned to the fields the bake reads, the rules that
// say which way, trail and stream is drawn and as what, and the cut, join and simplify of a set of lines in grid pixels.
// No clock, no Math.random, no I/O: the same input always gives the same output, so the bake is replayable byte for byte.
import { z } from 'zod';
import { finishLine } from './lines.mjs';
import { clipPolyline, mergeTouching } from './vector.mjs';

// ---- sources ------------------------------------------------------------------------------------------------------------------

/** The City of Duluth trails layer (Parks / TrailsDuluthService, layer 14): 800 line features, one page at the service's limit of 1000. */
export const TRAILS_BASE = 'https://utility.arcgis.com/usrsvcs/servers/085f4309eec943a8998e801f7849b1b8/rest/services/Parks/TrailsDuluthService/MapServer/14';
/** The City of Duluth stream segments (TrakIT, layer 1): 2,387 line features, three pages of at most 1000. */
export const STREAMS_BASE = 'https://maps.duluthmn.gov/prodags/rest/services/TrakIT/TrakIT/MapServer/1';
export const PAGE_SIZE = 1000;

/**
 * The ONLY fields asked of each city layer: what the bake reads. One list drives the request and the strict schema, so a field the bake does not
 * read is never requested, and an answer that carries one anyway (an editor account, an edit date) fails the capture.
 */
export const TRAIL_FIELDS = Object.freeze(['Name', 'Hiking', 'MountainBiking', 'XCountrySkiing']);
export const STREAM_FIELDS = Object.freeze(['STRM_NAME', 'TROUT_FLAG']);

const query = (base, fields, extra) => `${base}/query?where=1%3D1&outFields=${fields.join(',')}&outSR=4326&f=geojson${extra}`;
/** The query URL of the trails (one page). */
export const trailsUrl = () => query(TRAILS_BASE, TRAIL_FIELDS, '&orderByFields=OBJECTID');
/** The query URL of one page of the streams, a fixed order so the pages never overlap. */
export const streamsUrl = (offset) => query(STREAMS_BASE, STREAM_FIELDS, `&orderByFields=OBJECTID&resultOffset=${offset}&resultRecordCount=${PAGE_SIZE}`);

function readJson(text, what) {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${what}: the body is not JSON (${err instanceof Error ? err.message : String(err)})`);
  }
}

const pathText = (path) =>
  path
    .map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`))
    .join('')
    .replace(/^\./, '');

/** One line per distinct message: a whole layer with the same extra attribute is one line with a count, not hundreds. */
function summariseIssues(issues) {
  const groups = new Map();
  for (const issue of issues) {
    const group = groups.get(issue.message) ?? { count: 0, first: pathText(issue.path) };
    group.count++;
    groups.set(issue.message, group);
  }
  return [...groups].map(([message, { count, first }]) => `x ${message}${count > 1 ? ` (${count} times, first at ${first})` : first ? ` (at ${first})` : ''}`).join('\n');
}

function check(schema, value, what) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const keys = value && typeof value === 'object' && !Array.isArray(value) ? `[${Object.keys(value).join(', ')}]` : typeof value;
    throw new Error(`${what} is not what the script expects (observed top-level keys: ${keys}):\n${summariseIssues(parsed.error.issues)}`);
  }
  return parsed.data;
}

// ---- the OpenStreetMap ways ------------------------------------------------------------------------------------------------------

/**
 * The only tags kept from OpenStreetMap, in code-unit order: what the rules below read, plus `name` for a stream. Everything else (addresses,
 * websites, notes, `fixme`, source and editor tags) is dropped before anything is written, and the pinned schema is strict, so a stray key fails.
 */
export const WAY_TAG_KEYS = Object.freeze(['access', 'bicycle', 'bridge', 'foot', 'footway', 'highway', 'name', 'service', 'surface', 'tunnel', 'waterway']);

const OverpassWay = z.object({
  type: z.literal('way', { error: 'the ways query asks for ways only' }),
  id: z.int().positive(),
  geometry: z.array(z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) })).min(2, { error: 'a way needs at least two nodes' }),
  tags: z
    .record(z.string(), z.string())
    .optional()
    .transform((v) => v ?? {}),
});
/**
 * The Overpass answer of the ways query: a list of ways with their geometry and tags.
 *
 * @displayName Overpass ways answer
 * @strategicPurpose A query that returns no way, or a node where a way was asked for, means the capture was wrong, and nothing may be pinned from it.
 * @tacticalObjective Requires at least one element; each is a way with a positive id, at least two nodes (latitude and longitude inside the globe) and its tags, which default to none.
 */
const OverpassAnswer = z.object({ elements: z.array(OverpassWay).min(1, { error: 'the answer holds no way' }) });

const Position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const WayTags = z.strictObject(Object.fromEntries(WAY_TAG_KEYS.map((k) => [k, z.string().min(1).optional()])));
/**
 * The pinned ways file: the OpenStreetMap ways the bake reads, with only the tags in `WAY_TAG_KEYS`.
 *
 * @displayName Pinned OpenStreetMap ways
 * @strategicPurpose The bake reads only this pinned file, and the strict tag list keeps addresses, notes and editor tags out of a committed file.
 * @tacticalObjective Format `duluth-ways-osm` version 1: a non-empty list of ways, each with a positive id, the kept tags and at least two positions in longitude and latitude.
 */
const PinnedWays = z.strictObject({
  format: z.literal('duluth-ways-osm'),
  version: z.literal(1),
  elements: z.array(z.strictObject({ id: z.int().positive(), tags: WayTags, geometry: z.array(Position).min(2) })).min(1),
});

/**
 * An Overpass `out tags geom` answer as the pinned file: per way only `id`, the kept tags (keys in code-unit order) and the node positions as
 * `[lon, lat]`; ways sorted by id; a way with neither a `highway` nor a `waterway` tag is dropped. The answer's header (its database timestamp)
 * and any meta are never copied, so the same map data always pins to the same bytes. A `remark` (a timeout or a memory error with partial
 * content) is refused.
 */
export function pinOverpassWays(text) {
  const raw = readJson(text, 'Overpass');
  if (raw && typeof raw === 'object' && typeof raw.remark === 'string') throw new Error(`Overpass: partial answer, the server remark reads: ${raw.remark}`);
  const answer = check(OverpassAnswer, raw, 'the Overpass answer');
  const byId = new Map();
  for (const w of answer.elements) {
    const tags = {};
    for (const k of WAY_TAG_KEYS) if (typeof w.tags[k] === 'string' && w.tags[k].length > 0) tags[k] = w.tags[k];
    if (tags.highway === undefined && tags.waterway === undefined) continue;
    byId.set(w.id, { id: w.id, tags, geometry: w.geometry.map((g) => [g.lon, g.lat]) });
  }
  const elements = [...byId.keys()].sort((a, b) => a - b).map((id) => byId.get(id));
  return check(PinnedWays, { format: 'duluth-ways-osm', version: 1, elements }, 'the pinned ways file');
}

/** The pinned file's bytes: a header, then one way per line, so a re-capture diffs by way. */
export function serialisePinnedWays(pinned) {
  const head = JSON.stringify({ format: pinned.format, version: pinned.version });
  return `${head.slice(0, -1)},"elements":[\n${pinned.elements.map((e) => JSON.stringify(e)).join(',\n')}\n]}\n`;
}

/** The map box of the ways query (the box every capture of the map uses). */
const WAYS_BOX = Object.freeze({ west: -92.45, east: -91.85, south: 46.6, north: 46.95 });

/**
 * The Overpass query of the ways capture: every highway way and every stream or river way in the map box, tags and geometry only (`out tags geom;`,
 * never `out meta`). The one request whose answer carries the ways, the city's streams' OpenStreetMap partner and the paths.
 */
export function waysQuery() {
  const bbox = `${WAYS_BOX.south},${WAYS_BOX.west},${WAYS_BOX.north},${WAYS_BOX.east}`;
  return `[out:json][timeout:180];
(
  way["highway"](${bbox});
  way["waterway"~"^(stream|river)$"](${bbox});
);
out tags geom;
`;
}

/**
 * The three `finish` functions of the ways sources (`assembly.finish` of their registry entries, scripts/lib/update/assemble.mjs): the answers of the
 * updater's plan in, the pinned file's text and its record count out, by the same pin and serialise functions scripts/capture-ways.mjs used, so the
 * bytes are the capture's.
 */
export function finishWaysOsm(answers) {
  const pinned = pinOverpassWays(answers[0] ?? '');
  return { text: serialisePinnedWays(pinned), records: pinned.elements.length };
}

export function parseWaysPinned(text) {
  return check(PinnedWays, readJson(text, 'data/cache/ways-osm.json'), 'data/cache/ways-osm.json');
}

// ---- the city layers ----------------------------------------------------------------------------------------------------------------

const TRAIL_FIELD_SCHEMAS = {
  Name: z.string().nullable(),
  Hiking: z.string().nullable(),
  MountainBiking: z.string().nullable(),
  XCountrySkiing: z.string().nullable(),
};
const STREAM_FIELD_SCHEMAS = {
  STRM_NAME: z.string().nullable(),
  TROUT_FLAG: z.int().nullable(),
};
const LineGeometry = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('LineString'), coordinates: z.array(Position).min(2) }),
  z.strictObject({ type: z.literal('MultiLineString'), coordinates: z.array(z.array(Position).min(2)).min(1) }),
]);
const page = (fieldSchemas) =>
  z.strictObject({
    type: z.literal('FeatureCollection'),
    exceededTransferLimit: z.boolean().optional(),
    // A paged ArcGIS answer repeats the flag in a collection-level `properties`; nothing else is allowed there.
    properties: z.strictObject({ exceededTransferLimit: z.boolean() }).optional(),
    features: z
      .array(
        z.strictObject({
          type: z.literal('Feature'),
          id: z.int().optional(),
          // Strict on purpose: the request names its fields, so any other attribute (an account, an email, an edit date) fails the capture.
          properties: z.strictObject(fieldSchemas),
          geometry: LineGeometry,
        }),
      )
      .min(1, { error: 'the answer holds no line' }),
  });
const TrailPage = page(TRAIL_FIELD_SCHEMAS);
const StreamPage = page(STREAM_FIELD_SCHEMAS);

/** Positions to six decimals of a degree (about 0.1 m): the services answer with fifteen, which is noise and bytes. */
const r6 = (v) => Math.round(v * 1e6) / 1e6;
const partsOf = (geometry) => (geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates).map((part) => part.map(([lon, lat]) => [r6(lon), r6(lat)]));
const toFeatures = (data) => data.features.map((f) => ({ properties: f.properties, parts: partsOf(f.geometry) }));

/**
 * The pinned trails file: the trail features of the city's trails service with the fields the bake reads, and their parts as positions.
 *
 * @displayName Pinned city trails
 * @strategicPurpose The bake reads only this pinned file, and the strict field list keeps any attribute nobody asked for out of a committed file.
 * @tacticalObjective Format `duluth-ways-trails` version 1: a non-empty list of features, each with the trail properties and one or more parts of at least two positions.
 */
const PinnedTrails = z.strictObject({
  format: z.literal('duluth-ways-trails'),
  version: z.literal(1),
  features: z.array(z.strictObject({ properties: z.strictObject(TRAIL_FIELD_SCHEMAS), parts: z.array(z.array(Position).min(2)).min(1) })).min(1),
});
/**
 * The pinned streams file: the stream features of the city's map service with the fields the bake reads, and their parts as positions.
 *
 * @displayName Pinned city streams
 * @strategicPurpose The bake reads only this pinned file, and the strict field list keeps any attribute nobody asked for out of a committed file.
 * @tacticalObjective Format `duluth-ways-streams` version 1: a non-empty list of features, each with the stream properties and one or more parts of at least two positions.
 */
const PinnedStreams = z.strictObject({
  format: z.literal('duluth-ways-streams'),
  version: z.literal(1),
  features: z.array(z.strictObject({ properties: z.strictObject(STREAM_FIELD_SCHEMAS), parts: z.array(z.array(Position).min(2)).min(1) })).min(1),
});

/** The trails answer (one page) as the pinned file. A truncated answer is refused. */
export function pinTrails(text) {
  const raw = readJson(text, 'the trails layer');
  if (raw && typeof raw === 'object' && raw.exceededTransferLimit === true) throw new Error('the trails layer: the answer hit the server transfer limit, so it is truncated; page the query');
  const data = check(TrailPage, raw, 'the trails answer');
  return check(PinnedTrails, { format: 'duluth-ways-trails', version: 1, features: toFeatures(data) }, 'the pinned trails file');
}

/** The pages of the streams answer, in order, as the pinned file. Every page but the last may say there is more; the last may not. */
export function pinStreams(pageTexts) {
  const features = [];
  pageTexts.forEach((text, i) => {
    const raw = readJson(text, `the streams layer, page ${i + 1}`);
    if (i === pageTexts.length - 1 && raw && typeof raw === 'object' && raw.exceededTransferLimit === true) {
      throw new Error(`the streams layer: page ${i + 1} still says there is more; fetch the next page`);
    }
    features.push(...toFeatures(check(StreamPage, raw, `the streams answer, page ${i + 1}`)));
  });
  return check(PinnedStreams, { format: 'duluth-ways-streams', version: 1, features }, 'the pinned streams file');
}

/** A pinned city file's bytes: a header, then one feature per line. */
export function serialisePinnedFeatures(pinned) {
  const head = JSON.stringify({ format: pinned.format, version: pinned.version });
  return `${head.slice(0, -1)},"features":[\n${pinned.features.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`;
}

export function finishTrails(answers) {
  const pinned = pinTrails(answers[0] ?? '');
  return { text: serialisePinnedFeatures(pinned), records: pinned.features.length };
}

export function finishStreams(answers) {
  const pinned = pinStreams([...answers]);
  return { text: serialisePinnedFeatures(pinned), records: pinned.features.length };
}

export const parseTrailsPinned = (text) => check(PinnedTrails, readJson(text, 'data/raw/ways-trails.json'), 'data/raw/ways-trails.json');
export const parseStreamsPinned = (text) => check(PinnedStreams, readJson(text, 'data/raw/ways-streams.json'), 'data/raw/ways-streams.json');

// ---- the rules ------------------------------------------------------------------------------------------------------------------

/**
 * The road classes the "Alleys and paths" layer leaves out because another layer draws them: motorway down to residential. The lines layer
 * draws the interstate, US and state routes and Lake Avenue (scripts/build-lines.mjs, `parseRoute`); every other class from trunk down to
 * residential is the "Streets" layer's (`classifyStreet` below), and a motorway is the lines layer's.
 */
export const DROPPED_AS_DRAWN = Object.freeze(
  new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link', 'unclassified', 'residential']),
);
/** Highway values drawn as a class of their own (a service road is split into alley and service). */
const KEPT_HIGHWAYS = new Set(['service', 'track', 'footway', 'path', 'steps', 'cycleway', 'pedestrian', 'living_street']);
/** A `footway` tag that only traces a street or a lot: the sidewalk beside a road, a crossing, a refuge island, an access aisle, an indoor way. */
const STREET_TRACING_FOOTWAYS = new Set(['sidewalk', 'crossing', 'traffic_island', 'access_aisle', 'indoor']);
/** A service road inside a lot or to a door. */
const LOT_SERVICES = new Set(['parking_aisle', 'drive-through', 'driveway', 'slipway']);

const isUnderground = (tags) => typeof tags.tunnel === 'string' && tags.tunnel !== 'no';

/**
 * What the "Alleys and paths" layer does with one OpenStreetMap highway way: `{ keep: true, class }` or `{ keep: false, reason }`. The reasons:
 * `drawn-as-road`, `other-class`, `tunnel`, `sidewalk-or-crossing`, `parking-or-driveway`.
 */
export function classifyWay(tags) {
  const hw = tags.highway;
  if (typeof hw !== 'string') throw new Error('a way for the paths layer has no highway tag');
  if (DROPPED_AS_DRAWN.has(hw)) return { keep: false, reason: 'drawn-as-road' };
  if (!KEPT_HIGHWAYS.has(hw)) return { keep: false, reason: 'other-class' };
  if (isUnderground(tags)) return { keep: false, reason: 'tunnel' };
  if (STREET_TRACING_FOOTWAYS.has(tags.footway ?? '')) return { keep: false, reason: 'sidewalk-or-crossing' };
  if (hw === 'service') {
    if (LOT_SERVICES.has(tags.service ?? '')) return { keep: false, reason: 'parking-or-driveway' };
    return { keep: true, class: tags.service === 'alley' ? 'alley' : 'service' };
  }
  return { keep: true, class: hw };
}

/** The classes of the "Streets" layer, from the quietest to the busiest: the order they are written in and drawn in. */
export const STREET_CLASSES = Object.freeze(['residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'trunk']);
const STREET_HIGHWAYS = new Set(STREET_CLASSES);
const STREET_LINKS = new Set(['trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']);
/** The classes the overlap rule applies to: the ones a numbered highway route can also be. Tertiary and below are never dropped by it. */
export const OVERLAP_CLASSES = Object.freeze(new Set(['trunk', 'primary', 'secondary']));

/**
 * What the "Streets" layer does with one OpenStreetMap highway way: `{ keep: true, class }` or `{ keep: false, reason }`, the reason being
 * `motorway` (the lines layer draws the interstates), `not-a-street` (another layer's class, or none) or `tunnel`. A link road folds into its
 * base class. `living_street` stays with the paths (`classifyWay`). The overlap rule (`isAlreadyDrawn`) is a separate step: it needs the line.
 */
export function classifyStreet(tags) {
  const hw = tags.highway;
  if (typeof hw !== 'string') throw new Error('a way for the streets layer has no highway tag');
  if (hw === 'motorway' || hw === 'motorway_link') return { keep: false, reason: 'motorway' };
  const cls = STREET_LINKS.has(hw) ? hw.slice(0, -'_link'.length) : hw;
  if (!STREET_HIGHWAYS.has(cls)) return { keep: false, reason: 'not-a-street' };
  if (isUnderground(tags)) return { keep: false, reason: 'tunnel' };
  return { keep: true, class: cls };
}

// ---- the overlap rule: a way the highway routes already draw ----------------------------------------------------------------------

/** A way is "already drawn" when at least `OVERLAP_SHARE` of the points sampled along it lie within `OVERLAP_RADIUS_M` of a baked highway route. */
export const OVERLAP_RADIUS_M = 20;
export const OVERLAP_STEP_M = 30;
export const OVERLAP_SHARE = 0.7;

function distanceToSegment(px, py, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

/**
 * A uniform grid over the segments of the routes (polylines in grid pixels, each `[[x, y], ...]`). A segment is filed in every cell its bounding
 * box, widened by the radius, touches, so a point finds every segment within the radius by looking in its own cell alone. A cell is twice the
 * radius wide (a quarter pixel at the least). `mPerPx` is the metres one pixel is.
 */
export function makeRouteIndex(routes, mPerPx, radiusM = OVERLAP_RADIUS_M) {
  const radius = radiusM / mPerPx;
  const cell = Math.max(radius * 2, 0.25);
  const cells = new Map();
  const file = (cx, cy, seg) => {
    const key = `${cx},${cy}`;
    const bucket = cells.get(key);
    if (bucket) bucket.push(seg);
    else cells.set(key, [seg]);
  };
  for (const route of routes) {
    for (let i = 0; i + 1 < route.length; i++) {
      const a = route[i];
      const b = route[i + 1];
      const x0 = Math.floor((Math.min(a[0], b[0]) - radius) / cell);
      const x1 = Math.floor((Math.max(a[0], b[0]) + radius) / cell);
      const y0 = Math.floor((Math.min(a[1], b[1]) - radius) / cell);
      const y1 = Math.floor((Math.max(a[1], b[1]) + radius) / cell);
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) file(cx, cy, [a, b]);
    }
  }
  return { radius, cell, mPerPx, cells };
}

/** Whether the point (x, y), in pixels, lies within the index's radius of a route segment. */
function nearRoute(index, x, y) {
  const bucket = index.cells.get(`${Math.floor(x / index.cell)},${Math.floor(y / index.cell)}`);
  if (!bucket) return false;
  for (const [a, b] of bucket) if (distanceToSegment(x, y, a, b) <= index.radius) return true;
  return false;
}

/**
 * The share (0 to 1) of points near a route, sampled evenly along the line: a point every `stepM` metres, the two ends always among them, so a
 * line shorter than the step is judged on its ends. The line is a list of `[x, y]` in grid pixels.
 */
export function shareAlongRoutes(line, index, stepM = OVERLAP_STEP_M) {
  let total = 0;
  const cum = [0];
  for (let i = 0; i + 1 < line.length; i++) {
    total += Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
    cum.push(total);
  }
  const n = Math.max(2, Math.ceil((total * index.mPerPx) / stepM) + 1);
  let near = 0;
  let seg = 0;
  for (let k = 0; k < n; k++) {
    const d = (total * k) / (n - 1);
    while (seg + 2 < cum.length && cum[seg + 1] < d) seg++;
    const a = line[seg];
    const b = line[Math.min(seg + 1, line.length - 1)];
    const span = cum[seg + 1] - cum[seg];
    const t = span === 0 ? 0 : Math.min(1, Math.max(0, (d - cum[seg]) / span));
    if (nearRoute(index, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) near++;
  }
  return near / n;
}

/** True when `share` of the line or more lies along a baked route: the line is drawn already and the "Streets" layer leaves it out. */
export function isAlreadyDrawn(line, index, { stepM = OVERLAP_STEP_M, share = OVERLAP_SHARE } = {}) {
  return shareAlongRoutes(line, index, stepM) >= share;
}

/**
 * A kept way that is along a route for this share or more (but under `OVERLAP_SHARE`) loses that stretch, so the road is not drawn twice for
 * half its length. Under this share a way only touches or crosses a route, and is kept whole.
 */
export const OVERLAP_CUT_SHARE = 0.3;

/**
 * The parts of a line that are not along a route: the line is walked at its own vertices and at least every `stepM` metres between them, and
 * cut where a point lies within the index's radius of a route. A part of a single point is dropped. A line with no point near a route comes back
 * whole (the same vertices); a line that is all along one gives `[]`. The cut falls within one step of where the line meets or leaves the route.
 */
export function partsAwayFromRoutes(line, index, stepM = OVERLAP_STEP_M) {
  const stepPx = stepM / index.mPerPx;
  const dense = [];
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i];
    const b = line[i + 1];
    const parts = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / stepPx));
    for (let k = 0; k < parts; k++) dense.push([a[0] + ((b[0] - a[0]) * k) / parts, a[1] + ((b[1] - a[1]) * k) / parts]);
  }
  dense.push(line[line.length - 1]);
  const near = dense.map((p) => nearRoute(index, p[0], p[1]));
  if (!near.includes(true)) return [line.map((p) => [p[0], p[1]])];
  return runsWhere(
    dense.map((p, i) => ({ p, i })),
    ({ i }) => !near[i],
  ).map((run) => run.map(({ p }) => [p[0], p[1]]));
}

/** What the streams layer does with one OpenStreetMap waterway way (used outside the city, where the city has no data). */
export function classifyWaterway(tags) {
  if (tags.waterway !== 'stream' && tags.waterway !== 'river') return { keep: false, reason: 'other-class' };
  if (isUnderground(tags)) return { keep: false, reason: 'tunnel' };
  return { keep: true, class: 'stream' };
}

/**
 * The main use of a city trail, from the layer's Y/N use flags: `hike`, `bike` (mountain biking), `multi` (hiking and biking), `ski`
 * (cross-country skiing only) or `other` (snowmobile, road or none of the three). A summer use wins over skiing.
 */
export function trailClass(p) {
  const hike = p.Hiking === 'Y';
  const bike = p.MountainBiking === 'Y';
  if (hike && bike) return 'multi';
  if (bike) return 'bike';
  if (hike) return 'hike';
  if (p.XCountrySkiing === 'Y') return 'ski';
  return 'other';
}

/** A stream segment flagged as a trout stream by the city (`TROUT_FLAG` 1) is `trout`; any other is `stream`. */
export const streamClass = (p) => (p.TROUT_FLAG === 1 ? 'trout' : 'stream');

// ---- geometry ----------------------------------------------------------------------------------------------------------------------

/** The runs of consecutive points that pass `keep`, each of at least two points: a line cut where a point fails (over water, inside the city). */
export function runsWhere(points, keep) {
  const out = [];
  let run = [];
  for (const p of points) {
    if (keep(p)) run.push(p);
    else {
      if (run.length >= 2) out.push(run);
      run = [];
    }
  }
  if (run.length >= 2) out.push(run);
  return out;
}

const JOIN_SNAP_PX = 0.02;

/**
 * Lines in grid pixels (`[[x, y], ...]` each) to stored lines: cut to the grid `{ width, height }`, joined where exactly two meet end to end,
 * simplified at `tolPx`, and rounded to eighths of a pixel (`finishLine`, the helper of the road bake). Returns flat `[x0, y0, ...]` arrays,
 * in an order that does not depend on the order the lines came in. A line that ends up with fewer than two distinct points is dropped.
 */
export function cutAndFinish(lines, grid, tolPx) {
  const pieces = lines.flatMap((l) => clipPolyline(l, grid.width, grid.height));
  const out = [];
  for (const dense of mergeTouching(pieces, JOIN_SNAP_PX)) {
    const { points } = finishLine(dense, tolPx, null);
    if (points.length >= 4) out.push(points);
  }
  return out;
}
