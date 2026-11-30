// The area bake's own parse step and geometry: scripts/capture-areas.mjs and scripts/build-neighborhoods.mjs use it. Kept apart from
// scripts/lib/geojson.mjs and scripts/lib/vector.mjs, which the lines bake also uses and records by hash.
//
// Parse: a downloaded body or an authored file is checked against a Zod 4 schema before anything is written; anything unexpected
// throws with a plain reason, and nothing here returns an empty list for a body it did not understand.
// Geometry: pure, no clock, no Math.random, no I/O, so the bake that uses it replays byte for byte.
import { z } from 'zod';
import { distanceToRings, pointInRings } from './vector.mjs';

// ---- parse ---------------------------------------------------------------------------------------------------------------

const Position = z.array(z.number()).min(2, { error: 'a position needs a longitude and a latitude' });
const LinearRing = z.array(Position).min(4, { error: 'a polygon ring needs at least four positions' });
const Polygon = z.object({ type: z.literal('Polygon'), coordinates: z.array(LinearRing).min(1) });
const MultiPolygon = z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(z.array(LinearRing).min(1)).min(1) });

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

const TigerAreaFeature = z.object({
  type: z.literal('Feature'),
  // Strict on purpose: the capture asks for `outFields=NAME,GEOID` only, so any other attribute fails it loudly.
  properties: z.strictObject({
    NAME: z.string({ error: 'a TIGER area needs a name' }).min(1, { error: 'a TIGER area name is empty' }),
    GEOID: z.string({ error: 'a TIGER area needs a GEOID' }).regex(/^\d{7,10}$/, { error: 'a GEOID is 7 to 10 digits' }),
  }),
  geometry: z.discriminatedUnion('type', [Polygon, MultiPolygon]),
});

/**
 * The TIGERweb answer for places, county subdivisions or census-designated places: Polygon and MultiPolygon features with a `NAME` and a `GEOID` only.
 *
 * @displayName TIGERweb town areas answer
 * @strategicPurpose The towns and townships round Duluth come from the Census Bureau, and the capture asks for two fields only, so an answer with another attribute, no area, or a truncated page must fail the capture instead of reaching this public repository or drawing a half map.
 * @tacticalObjective Reads a TIGERweb `f=geojson` answer: a FeatureCollection of at least one Polygon or MultiPolygon feature whose properties are exactly `NAME` and a 7 to 10 digit `GEOID`; `parseTigerAreas` also refuses an answer that hit the transfer limit.
 */
const TigerAreaCollection = z.object({
  type: z.literal('FeatureCollection'),
  exceededTransferLimit: z.boolean().optional(),
  features: z.array(TigerAreaFeature).min(1, { error: 'the answer holds no area' }),
});

/** US Census TIGERweb places or county subdivisions: Polygon and MultiPolygon features with a `NAME` and a `GEOID` only. A truncated answer is refused. */
export function parseTigerAreas(text) {
  const raw = readJson(text, 'TIGERweb areas');
  if (raw && typeof raw === 'object' && raw.exceededTransferLimit === true) {
    throw new Error('TIGERweb areas: the answer hit the server transfer limit, so it is truncated; split the query');
  }
  return check(TigerAreaCollection, raw, 'the TIGERweb areas answer');
}

const SuperiorNeighborhoodFeature = z.strictObject({
  type: z.literal('Feature'),
  /** The server repeats the OBJECTID here. */
  id: z.int(),
  // Strict on purpose: the capture asks for `outFields=OBJECTID,NBRHOOD` only, so any other attribute fails it loudly.
  properties: z.strictObject({
    OBJECTID: z.int({ error: 'a Superior neighborhood needs an OBJECTID' }),
    NBRHOOD: z.string({ error: 'a Superior neighborhood needs a name' }).min(1, { error: 'a Superior neighborhood name is empty' }),
  }),
  geometry: z.discriminatedUnion('type', [Polygon, MultiPolygon]),
});
/**
 * The City of Superior and Douglas County GIS layer of neighborhoods, as ArcGIS `f=geojson` sends it.
 *
 * @displayName Superior neighborhoods answer
 * @strategicPurpose The map names the 9 official neighborhoods of Superior, Wisconsin, and the capture asks for an id and a name only, so an answer with any other attribute, no area or a truncated page must fail the capture loudly.
 * @tacticalObjective Reads a FeatureCollection of at least one Polygon or MultiPolygon feature whose properties are exactly `OBJECTID` and a non-empty `NBRHOOD`; `parseSuperiorNeighborhoods` also refuses a truncated answer and a repeated OBJECTID.
 */
const SuperiorNeighborhoodCollection = z.object({
  type: z.literal('FeatureCollection'),
  exceededTransferLimit: z.boolean().optional(),
  features: z.array(SuperiorNeighborhoodFeature).min(1, { error: 'the answer holds no neighborhood' }),
});

/**
 * The City of Superior and Douglas County GIS layer of neighborhoods (ArcGIS `f=geojson`): Polygon features with an `OBJECTID` and an
 * `NBRHOOD` name only. A truncated answer and a repeated OBJECTID are refused.
 */
export function parseSuperiorNeighborhoods(text) {
  const raw = readJson(text, 'Superior neighborhoods');
  if (raw && typeof raw === 'object' && raw.exceededTransferLimit === true) {
    throw new Error('Superior neighborhoods: the answer hit the server transfer limit, so it is truncated; split the query');
  }
  const data = check(SuperiorNeighborhoodCollection, raw, 'the Superior neighborhoods answer');
  const ids = new Set();
  for (const f of data.features) {
    if (ids.has(f.properties.OBJECTID) || f.id !== f.properties.OBJECTID) throw new Error(`Superior neighborhoods: the OBJECTID ${f.properties.OBJECTID} is repeated or does not match the feature id`);
    ids.add(f.properties.OBJECTID);
  }
  return data;
}

/**
 * The label for each raw `NBRHOOD` value of the layer. Every one is listed; a value that is not here stops the bake, so a rename
 * upstream cannot slip through as a new, unchecked label. Three are cleaned: the layer writes `NorthEnd` and `SouthEnd` as one word
 * and gives `Allouez\Itasca` (two places in one polygon) with a backslash. `CBD` is "Downtown Superior" because "Downtown" is the
 * label of Duluth's own CBD, and two areas never share a label.
 */
export const SUPERIOR_NEIGHBORHOOD_LABELS = new Map([
  ['CBD', 'Downtown Superior'],
  ['Wade Bowl', 'Wade Bowl'],
  ['Central Park', 'Central Park'],
  ['East End', 'East End'],
  ['Pattison School', 'Pattison School'],
  ['NorthEnd', 'North End'],
  ['SouthEnd', 'South End'],
  ['Billings Park', 'Billings Park'],
  ['Allouez\\Itasca', 'Allouez-Itasca'],
]);

/** The label of one raw `NBRHOOD` value; throws on a value the map above does not list. */
export function superiorNeighborhoodLabel(raw) {
  const label = SUPERIOR_NEIGHBORHOOD_LABELS.get(raw);
  if (label === undefined) throw new Error(`Superior neighborhood ${JSON.stringify(raw)} has no label in SUPERIOR_NEIGHBORHOOD_LABELS`);
  return label;
}

// The airport: ONE way, its tags limited to the ones named here (a contact tag such as an email would fail the capture), no
// `user`, `uid`, `changeset` or `timestamp` (strict objects refuse them), and a closed ring.
const AirportTags = z.strictObject({
  aeroway: z.literal('aerodrome'),
  iata: z.string().optional(),
  icao: z.string().optional(),
  name: z.string().min(1),
  wikidata: z.string().optional(),
});
const AirportWay = z.strictObject({
  type: z.literal('way'),
  id: z.int(),
  bounds: z.strictObject({ minlat: z.number(), minlon: z.number(), maxlat: z.number(), maxlon: z.number() }),
  geometry: z
    .array(z.strictObject({ lat: z.number(), lon: z.number() }))
    .min(4, { error: 'an aerodrome ring needs at least four nodes' })
    .refine((g) => g[0]?.lat === g[g.length - 1]?.lat && g[0]?.lon === g[g.length - 1]?.lon, { error: 'the aerodrome ring is not closed' }),
  tags: AirportTags,
});
const AirportElements = z.array(AirportWay).length(1, { error: 'expected exactly one aerodrome way' });
/**
 * The Overpass answer for the Duluth International aerodrome way, with the server header.
 *
 * @displayName Overpass aerodrome answer
 * @strategicPurpose The unofficial Airport area is drawn from the one OpenStreetMap aerodrome way of Duluth International Airport, and the file sits in a public repository, so the answer must hold exactly one closed way with only the tags named here and no editor field (`user`, `uid`, `changeset`, `timestamp`).
 * @tacticalObjective Reads the answer header (`version`, `generator`, `osm3s` snapshot time) and `elements`, which must be exactly one aerodrome way with a closed ring of at least four nodes; `parseOverpassAirport` returns the elements and the database snapshot time.
 */
const AirportBody = z.object({
  version: z.number(),
  generator: z.string(),
  osm3s: z.strictObject({ timestamp_osm_base: z.string(), copyright: z.string() }),
  elements: AirportElements,
});
/**
 * The committed airport capture: the elements of the Overpass answer, without its header.
 *
 * @displayName Pinned aerodrome capture
 * @strategicPurpose The neighborhoods bake reads the aerodrome outline from a pinned file, and the header's database time is kept out of it (it goes in the manifest), so the same map data always pins to the same bytes.
 * @tacticalObjective Reads `data/raw/areas-airport-osm.json`: exactly one strict aerodrome way and nothing else; `parseAirportFile` parses it on the way back in.
 */
const AirportFile = z.strictObject({ elements: AirportElements });

/** An Overpass answer (`out tags geom`) holding the one aerodrome way. Returns its elements and the database snapshot time of the header. */
export function parseOverpassAirport(text) {
  const raw = readJson(text, 'Overpass');
  if (raw && typeof raw === 'object' && typeof raw.remark === 'string') {
    throw new Error(`Overpass: partial answer, the server remark reads: ${raw.remark}`);
  }
  const body = check(AirportBody, raw, 'the Overpass airport answer');
  return { elements: body.elements, databaseSnapshot: body.osm3s.timestamp_osm_base };
}

/** The committed form of the airport capture: the elements only, so the header's database time is not in the file (it goes in the manifest). */
export function reducedAirportText(elements) {
  return `${JSON.stringify({ elements }, null, 2)}\n`;
}

/** The committed airport file read back. */
export function parseAirportFile(text) {
  return check(AirportFile, readJson(text, 'airport file'), 'the airport file');
}

const AuthoredFeature = z.strictObject({
  type: z.literal('Feature'),
  properties: z.strictObject({
    key: z.string().regex(/^[a-z][a-z0-9-]*$/, { error: 'a key is lower-case words joined by hyphens' }),
    name: z.string().min(1),
    /** How each edge was chosen. */
    note: z.string().min(20, { error: 'say how the edges were chosen' }),
  }),
  geometry: Polygon,
});
/**
 * An authored-areas file: named polygons a model drew, each with the note on how its edges were chosen, the author and the date.
 *
 * @displayName Authored areas file
 * @strategicPurpose An unofficial area has no source feed, so a person or a model draws it once and the file records who drew it and why, and the bake must refuse a file with no author, no date, a repeated key or an edge note that says nothing.
 * @tacticalObjective Reads `data/authored/areas-v1.geojson`: the `duluth-authored-areas` format, a positive version, the author and date, and at least one Polygon feature with a lower-case hyphenated `key`, a `name` and a `note` of at least 20 characters; `parseAuthoredAreas` also refuses a repeated key.
 */
const AuthoredFile = z.strictObject({
  type: z.literal('FeatureCollection'),
  format: z.literal('duluth-authored-areas'),
  version: z.int().positive(),
  author: z.string().min(1, { error: 'an authored file names its author' }),
  date: z.iso.date(),
  features: z.array(AuthoredFeature).min(1),
});

/** An authored-areas file (a capture of a model's drawing): named polygons, each with the note on its edges, the author and the date. */
export function parseAuthoredAreas(text) {
  const data = check(AuthoredFile, readJson(text, 'authored areas'), 'the authored areas file');
  const keys = new Set();
  for (const f of data.features) {
    if (keys.has(f.properties.key)) throw new Error(`authored areas: duplicate key ${JSON.stringify(f.properties.key)}`);
    keys.add(f.properties.key);
  }
  return data;
}

// ---- geometry ------------------------------------------------------------------------------------------------------------

/**
 * Sutherland-Hodgman: a ring cut to the rectangle [0, w] x [0, h] (the frame). Returns the clipped ring, or [] when nothing of it is
 * inside. A concave ring that leaves and re-enters the frame comes back joined along the frame edge, which an even-odd fill draws
 * correctly (the joining edges have no width).
 */
export function clipRingToRect(ring, w, h) {
  const edges = [
    { inside: (p) => p[0] >= 0, cut: (a, b) => [0, a[1] + ((b[1] - a[1]) * (0 - a[0])) / (b[0] - a[0])] },
    { inside: (p) => p[0] <= w, cut: (a, b) => [w, a[1] + ((b[1] - a[1]) * (w - a[0])) / (b[0] - a[0])] },
    { inside: (p) => p[1] >= 0, cut: (a, b) => [a[0] + ((b[0] - a[0]) * (0 - a[1])) / (b[1] - a[1]), 0] },
    { inside: (p) => p[1] <= h, cut: (a, b) => [a[0] + ((b[0] - a[0]) * (h - a[1])) / (b[1] - a[1]), h] },
  ];
  let out = ring;
  for (const edge of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      if (edge.inside(cur)) {
        if (!edge.inside(prev)) out.push(edge.cut(prev, cur));
        out.push(cur);
      } else if (edge.inside(prev)) {
        out.push(edge.cut(prev, cur));
      }
    }
    if (out.length === 0) return [];
  }
  return out;
}

/** Whether every vertex of `inner` lies inside `outer` or on its edge (within `tol`), for a ring that is to become a hole. */
export function ringWithinRing(inner, outer, tol = 0.05) {
  for (const [x, y] of inner) {
    if (!pointInRings(x, y, [outer]) && distanceToRings(x, y, [outer]) > tol) return false;
  }
  return true;
}

/**
 * What is left of a town after other areas are cut out of it, measured by sampling, not by clipping polygons: a lattice of points
 * `step` apart (the same units as the rings, pixels) over the town's bounding box; a point counts when it is inside the town (even-odd over
 * each polygon's rings, a hole is outside) and inside none of the `cutters` polygons. `isLand(x, y)` says whether the ground there is
 * land. `kmPerPx` turns a lattice cell into km2. `town` and `cutters` are lists of polygons, a polygon being `[outer, ...holes]` of
 * `[x, y]` rings. Returns `{ remainderKm2, landKm2, waterKm2, largestLandPieceKm2 }`; a land piece is a run of land points that touch,
 * diagonals included. Pure and ordered, so the same inputs give the same numbers.
 */
export function landRemainder(town, cutters, isLand, { step, kmPerPx }) {
  const boxOf = (polygon) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of polygon[0]) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    return { minX, minY, maxX, maxY, polygon };
  };
  const townBoxes = town.map(boxOf);
  const cutBoxes = cutters.map(boxOf);
  const within = (boxes, x, y) => boxes.some((b) => x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY && pointInRings(x, y, b.polygon));
  const minX = Math.min(...townBoxes.map((b) => b.minX));
  const maxX = Math.max(...townBoxes.map((b) => b.maxX));
  const minY = Math.min(...townBoxes.map((b) => b.minY));
  const maxY = Math.max(...townBoxes.map((b) => b.maxY));
  const cols = Math.ceil((maxX - minX) / step);
  const rows = Math.ceil((maxY - minY) / step);
  const cellKm2 = step * step * kmPerPx * kmPerPx;
  const land = new Uint8Array(cols * rows);
  let remainder = 0;
  let landCount = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = minX + (c + 0.5) * step;
      const y = minY + (r + 0.5) * step;
      if (!within(townBoxes, x, y) || within(cutBoxes, x, y)) continue;
      remainder++;
      if (isLand(x, y)) {
        land[r * cols + c] = 1;
        landCount++;
      }
    }
  }
  // Connected land pieces, flood fill with an explicit stack (the order of the scan is fixed, so the result is too).
  let largest = 0;
  const stack = [];
  for (let start = 0; start < land.length; start++) {
    if (land[start] !== 1) continue;
    land[start] = 2;
    stack.push(start);
    let size = 0;
    while (stack.length > 0) {
      const at = stack.pop();
      size++;
      const r = Math.floor(at / cols);
      const c = at % cols;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          const next = nr * cols + nc;
          if (land[next] === 1) {
            land[next] = 2;
            stack.push(next);
          }
        }
      }
    }
    largest = Math.max(largest, size);
  }
  return { remainderKm2: remainder * cellKm2, landKm2: landCount * cellKm2, waterKm2: (remainder - landCount) * cellKm2, largestLandPieceKm2: largest * cellKm2 };
}

/**
 * The pole of inaccessibility of a polygon (outer ring first, then holes) with other areas' outlines laid over it: the point
 * inside the polygon and outside every `exclusions` ring that is farthest from all the outlines. The same grid-refinement search as
 * `polylabel` in scripts/lib/vector.mjs (which cannot take an outline that crosses this polygon's edge), on a total order of the
 * cells: the best bound first, ties to the smaller x, then the smaller y. `precision` is in the units of the input. Returns `{ x, y, distance }`.
 */
export function poleExcluding(rings, exclusions, precision = 1) {
  const all = [...rings, ...exclusions];
  const cellAt = (x, y, h) => {
    const inside = pointInRings(x, y, rings) && !exclusions.some((ring) => pointInRings(x, y, [ring]));
    const dist = distanceToRings(x, y, all);
    const d = inside ? dist : -dist;
    return { x, y, h, d, max: d + h * Math.SQRT2 };
  };
  const before = (a, b) => (a.max !== b.max ? a.max > b.max : a.x !== b.x ? a.x < b.x : a.y < b.y);
  const outer = rings[0];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of outer) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const size = Math.min(maxX - minX, maxY - minY);
  if (size === 0) return { x: minX, y: minY, distance: 0 };
  const heap = [];
  const push = (cell) => {
    heap.push(cell);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!before(heap[i], heap[parent])) break;
      [heap[i], heap[parent]] = [heap[parent], heap[i]];
      i = parent;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && before(heap[l], heap[m])) m = l;
        if (r < heap.length && before(heap[r], heap[m])) m = r;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m], heap[i]];
        i = m;
      }
    }
    return top;
  };
  let h = size / 2;
  for (let x = minX; x < maxX; x += size) for (let y = minY; y < maxY; y += size) push(cellAt(x + h, y + h, h));
  let best = cellAt(minX + (maxX - minX) / 2, minY + (maxY - minY) / 2, 0);
  while (heap.length > 0) {
    const cell = pop();
    if (cell.d > best.d) best = cell;
    if (cell.max - best.d <= precision) continue;
    h = cell.h / 2;
    push(cellAt(cell.x - h, cell.y - h, h));
    push(cellAt(cell.x + h, cell.y - h, h));
    push(cellAt(cell.x - h, cell.y + h, h));
    push(cellAt(cell.x + h, cell.y + h, h));
  }
  return { x: best.x, y: best.y, distance: best.d };
}
