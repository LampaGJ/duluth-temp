// The unofficial districts: the authored definition (data/authored/areas-v3.json), the OpenStreetMap street capture it is resolved against
// (data/raw/areas-streets-osm.json), and the pure geometry that turns a ring of street intersections into an outline.
// scripts/capture-areas.mjs and scripts/build-neighborhoods.mjs use it; the bake records it by hash.
//
// Parse: every file is checked against a strict Zod 4 schema, so an unknown field or an OpenStreetMap edit attribute (user, uid,
// changeset, timestamp) fails the parse instead of being carried along.
// Geometry: pure, no clock, no Math.random, no I/O.
import { z } from 'zod';

// ---- parse ---------------------------------------------------------------------------------------------------------------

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

const LonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const StreetName = z.string().min(1);
const CrossVertex = z.strictObject({
  /** Two OpenStreetMap way names; the vertex is where they meet. */
  cross: z.tuple([StreetName, StreetName]),
  /** Where to look when the pair meets more than once (lon, lat); without it, the district's first node. */
  near: LonLat.optional(),
});
const AtVertex = z.strictObject({
  at: LonLat,
  why: z.string().min(3, { error: 'an explicit point says why no crossing serves' }),
});
const Vertex = z.union([CrossVertex, AtVertex]);
const District = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9-]*$/, { error: 'a key is lower-case words joined by hyphens' }),
  label: z.string().min(1),
  prep: z.enum(['in', 'in the', 'on', 'at the']),
  /** The OpenStreetMap place nodes the district is built around (none for Miller Hill, two for Fremont and Indian Point). */
  nodes: z.array(z.strictObject({ name: z.string().min(1), lat: z.number(), lon: z.number() })),
  basis: z.string().min(20, { error: 'say in plain words what bounds the district' }),
  ring: z.array(Vertex).min(3),
});
/**
 * An authored district definition: per district its key, label, preposition, place nodes, the plain-words basis and a ring of street crossings.
 *
 * @displayName Authored districts file
 * @strategicPurpose OpenStreetMap holds each unofficial district only as a `place=neighbourhood` node with no outline, so a person or a model writes each outline once as a ring of street crossings, and the file must name its author, its date and its method and say in plain words what bounds each district.
 * @tacticalObjective Reads `data/authored/areas-v2.json` and `areas-v3.json`: the `duluth-authored-districts` format, the version, author, date and method, and one or more districts each with a key, label, preposition, nodes, basis and a ring of at least three vertices (a crossing of two street names, or an explicit point with its reason); `parseDistrictDefinition` also refuses a repeated key or label.
 */
const DistrictFile = z.strictObject({
  format: z.literal('duluth-authored-districts'),
  version: z.int().positive(),
  author: z.string().min(1, { error: 'an authored file names its author' }),
  date: z.iso.date(),
  method: z.string().min(20),
  districts: z.array(District).min(1),
});

/** The authored district definition: per district its label, preposition, nodes, basis and ring of vertices. Keys and labels are unique. */
export function parseDistrictDefinition(text) {
  const data = check(DistrictFile, readJson(text, 'district definition'), 'the district definition');
  const keys = new Set();
  const labels = new Set();
  for (const d of data.districts) {
    if (keys.has(d.key)) throw new Error(`district definition: duplicate key ${JSON.stringify(d.key)}`);
    if (labels.has(d.label)) throw new Error(`district definition: duplicate label ${JSON.stringify(d.label)}`);
    keys.add(d.key);
    labels.add(d.label);
  }
  return data;
}

/** Every street name the definition's `cross` vertices use, sorted by code unit (not locale), each once. */
export function definitionStreetNames(definition) {
  const names = new Set();
  for (const d of definition.districts) for (const v of d.ring) if ('cross' in v) for (const n of v.cross) names.add(n);
  return [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * The Overpass query for exactly the named highway ways in a box: tags and geometry (`out tags geom`), never `out meta`, so no editor
 * name, uid, changeset or timestamp is asked for. Names are sorted by code unit and regex characters escaped, so the query text is stable.
 */
export function streetQuery(names, box) {
  return `[out:json][timeout:120];\nway["highway"]["name"~"^(${streetPattern(names)})$"](${box.south},${box.west},${box.north},${box.east});\nout tags geom;\n`;
}

/** The alternatives of a street query's name pattern: the names sorted by code unit, each escaped for the regex, then for the Overpass string (a backslash is written twice), joined by `|`. */
export function streetPattern(names) {
  const sorted = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sorted
    .map((n) =>
      n
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"'),
    )
    .join('|');
}

/** The names among `names` that no element of the answer carries, in the order given. */
export function missingStreetNames(names, elements) {
  const have = new Set(elements.map((e) => e.tags.name));
  return names.filter((n) => !have.has(n));
}

const Geometry = z.array(z.strictObject({ lat: z.number(), lon: z.number() })).min(2, { error: 'a street way needs at least two nodes' });
// The answer as it arrives: other tags of the way come along with `out tags`, and are dropped before writing.
const OverpassWay = z.strictObject({
  type: z.literal('way'),
  id: z.int(),
  bounds: z.strictObject({ minlat: z.number(), minlon: z.number(), maxlat: z.number(), maxlon: z.number() }).optional(),
  geometry: Geometry,
  tags: z.object({ name: StreetName, highway: z.string().min(1) }).catchall(z.string()),
});
/**
 * The Overpass answer for the named streets that bound the districts, with the server header.
 *
 * @displayName Overpass street answer
 * @strategicPurpose A district ring is resolved against real street geometry, and the answer arrives with every tag of each way, so the capture must check the shape and then keep only the name and highway tags before anything is written to the public repository.
 * @tacticalObjective Reads the answer header (`version`, `generator`, `osm3s` snapshot time) and at least one way with a name, a highway tag and at least two lat/lon nodes; `parseOverpassStreets` returns the elements and the database snapshot time.
 */
const OverpassStreetBody = z.object({
  version: z.number(),
  generator: z.string(),
  osm3s: z.strictObject({ timestamp_osm_base: z.string(), copyright: z.string() }),
  elements: z.array(OverpassWay).min(1, { error: 'the street query found no ways' }),
});
// The committed file: name and highway tags only, nothing else.
const StreetWay = z.strictObject({
  type: z.literal('way'),
  id: z.int(),
  tags: z.strictObject({ name: StreetName, highway: z.string().min(1) }),
  geometry: Geometry,
});
/**
 * The committed street capture: per way its id, its name and highway tags and its geometry, no header.
 *
 * @displayName Pinned street capture
 * @strategicPurpose The district ring is resolved against a pinned copy of the streets, not the live server, and the copy holds only the name and highway tags, so no other tag of a way can reach the public repository.
 * @tacticalObjective Reads `data/raw/areas-streets-osm.json`: strict ways with a type, an id, exactly a `name` and a `highway` tag and at least two nodes; the capture and the bake parse it on the way back in.
 */
const StreetFile = z.strictObject({ elements: z.array(StreetWay).min(1) });

/** An Overpass answer (`out tags geom`) of named highway ways. Returns its elements and the database snapshot time of the header. */
export function parseOverpassStreets(text) {
  const raw = readJson(text, 'Overpass');
  if (raw && typeof raw === 'object' && typeof raw.remark === 'string') throw new Error(`Overpass: partial answer, the server remark reads: ${raw.remark}`);
  const body = check(OverpassStreetBody, raw, 'the Overpass street answer');
  return { elements: body.elements, databaseSnapshot: body.osm3s.timestamp_osm_base };
}

/** The committed form of the street capture: per way its id, name and highway tags and geometry, sorted by id, no header. */
export function reducedStreetElements(elements) {
  const out = [...elements]
    .sort((a, b) => a.id - b.id)
    .map((e) => ({ type: 'way', id: e.id, tags: { name: e.tags.name, highway: e.tags.highway }, geometry: e.geometry.map((g) => ({ lat: g.lat, lon: g.lon })) }));
  return `${JSON.stringify({ elements: out })}\n`;
}

/** The committed street file read back. */
export function parseStreetFile(text) {
  return check(StreetFile, readJson(text, 'street file'), 'the street file');
}

// ---- geometry ------------------------------------------------------------------------------------------------------------

const M_PER_DEG_LAT = 111_320;

/** A local plane in metres around a point: x east, y north. Equirectangular, which is exact enough over a district. */
function localPlane(origin) {
  const kx = M_PER_DEG_LAT * Math.cos((origin.lat * Math.PI) / 180);
  return {
    to: (lon, lat) => [(lon - origin.lon) * kx, (lat - origin.lat) * M_PER_DEG_LAT],
    from: (x, y) => [origin.lon + x / kx, origin.lat + y / M_PER_DEG_LAT],
  };
}

function segmentCrossing(p, q, r, s) {
  const d = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]);
  if (d === 0) return null;
  const t = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / d;
  const u = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / d;
  const eps = 1e-12;
  if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return null;
  return [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
}

function closestOnSegment(pt, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / len2));
  return [a[0] + t * dx, a[1] + t * dy];
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Where the ways named `a` and the ways named `b` meet: the crossing nearest `near` (a {lat, lon}). When no segment pair crosses near
 * there, a near miss counts if the two ways come within `snapM` metres (a way that stops a few metres short, or ends on the other's node);
 * the point is then halfway between their closest points. A pair that never comes within `snapM` throws, naming both streets.
 * Returns {lon, lat}. Deterministic: ties keep the first found in the order of `ways`.
 */
export function resolveCross(ways, [a, b], near, snapM) {
  const plane = localPlane(near);
  const lines = (name) => {
    const found = ways.filter((w) => w.tags.name === name).map((w) => w.geometry.map((g) => plane.to(g.lon, g.lat)));
    if (found.length === 0) throw new Error(`no street named ${JSON.stringify(name)} in the street capture`);
    return found;
  };
  const la = lines(a);
  const lb = lines(b);
  let best = null;
  const consider = (pt, gap) => {
    const d = dist(pt, [0, 0]);
    if (!best || d < best.d) best = { pt, d, gap };
  };
  for (const pa of la)
    for (const pb of lb)
      for (let i = 0; i + 1 < pa.length; i++)
        for (let k = 0; k + 1 < pb.length; k++) {
          const c = segmentCrossing(pa[i], pa[i + 1], pb[k], pb[k + 1]);
          if (c) consider(c, 0);
        }
  // Near misses: every vertex of one way against every segment of the other, both ways round.
  const snaps = [];
  const nearMiss = (A, B) => {
    for (const pa of A)
      for (const v of pa)
        for (const pb of B)
          for (let k = 0; k + 1 < pb.length; k++) {
            const c = closestOnSegment(v, pb[k], pb[k + 1]);
            const gap = dist(v, c);
            if (gap <= snapM) snaps.push({ pt: [(v[0] + c[0]) / 2, (v[1] + c[1]) / 2], gap });
          }
  };
  nearMiss(la, lb);
  nearMiss(lb, la);
  for (const s of snaps) consider(s.pt, s.gap);
  if (!best) throw new Error(`${a} and ${b} do not meet within ${snapM} m anywhere in the street capture`);
  const [lon, lat] = plane.from(best.pt[0], best.pt[1]);
  return { lon, lat, distanceM: best.d, gapM: best.gap };
}

/**
 * A district's ring as [lon, lat] vertices, in order. A `cross` vertex is resolved by `resolveCross` near its `near` hint, else near the
 * district's first node, else near the previous resolved vertex (a district with no node must start with an `at` vertex or give `near`).
 * `maxFromHintM` bounds how far the chosen crossing may lie from where it was looked for. Errors name the district and the pair.
 */
export function resolveRing(district, ways, snapM, maxFromHintM = 2500) {
  const out = [];
  for (const v of district.ring) {
    if ('at' in v) {
      out.push([v.at[0], v.at[1]]);
      continue;
    }
    const hint = v.near
      ? { lon: v.near[0], lat: v.near[1] }
      : district.nodes?.[0]
        ? { lon: district.nodes[0].lon, lat: district.nodes[0].lat }
        : out.length > 0
          ? { lon: out[out.length - 1][0], lat: out[out.length - 1][1] }
          : null;
    if (!hint) throw new Error(`district ${district.key}: the first vertex ${v.cross.join(' x ')} has nowhere to look (give it a near hint)`);
    let p;
    try {
      p = resolveCross(ways, v.cross, hint, snapM);
    } catch (err) {
      throw new Error(`district ${district.key}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (p.distanceM > maxFromHintM)
      throw new Error(`district ${district.key}: ${v.cross.join(' x ')} meet ${Math.round(p.distanceM)} m from where they were looked for (limit ${maxFromHintM} m); give a near hint`);
    out.push([p.lon, p.lat]);
  }
  return out;
}

/** Whether a closed ring (open form, [x, y] points) crosses itself: two edges that are not neighbours meet. Repeated points count as a crossing. */
export function ringSelfIntersects(ring) {
  const n = ring.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (ring[i][0] === ring[j][0] && ring[i][1] === ring[j][1]) return true;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // neighbours through the closing edge
      if (segmentCrossing(a, b, ring[j], ring[(j + 1) % n])) return true;
    }
  }
  return false;
}

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * The area two rings share, measured by sampling cell centres `step` apart over the overlap of their boxes, each cell worth
 * `kmPerUnit` squared per unit squared. Rings that only share an edge give 0 (cell centres never lie on both sides).
 */
export function overlapAreaKm2(a, b, kmPerUnit, step) {
  const box = (r) => r.reduce((m, [x, y]) => [Math.min(m[0], x), Math.min(m[1], y), Math.max(m[2], x), Math.max(m[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);
  const ba = box(a);
  const bb = box(b);
  const x0 = Math.max(ba[0], bb[0]);
  const y0 = Math.max(ba[1], bb[1]);
  const x1 = Math.min(ba[2], bb[2]);
  const y1 = Math.min(ba[3], bb[3]);
  if (x0 >= x1 || y0 >= y1) return 0;
  let cells = 0;
  for (let y = y0 + step / 2; y < y1; y += step) for (let x = x0 + step / 2; x < x1; x += step) if (inRing(x, y, a) && inRing(x, y, b)) cells++;
  return cells * step * step * kmPerUnit * kmPerUnit;
}
