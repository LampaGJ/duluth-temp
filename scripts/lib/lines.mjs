// The pure steps of scripts/build-lines.mjs: route labels, rail operators, water spans, bridge chains and landmarks.
// No clock, no Math.random, no I/O: the same input gives the same output.
import { z } from 'zod';
import { mergeTouchingWithMembers, quantise, simplifyPolyline } from './vector.mjs';

// ---- road routes --------------------------------------------------------------------------------------------------------

/**
 * Which state a state route number belongs to inside the map box. TIGER gives "State Hwy 61" with no state, so the number says it.
 * The numbers were checked against where each TIGER segment runs (Minnesota north and west of the St. Louis River and bay,
 * Wisconsin south and east of it): MN 23, 33, 39, 45, 61, 194 and 210; WI 13, 35 and 105. A number not listed stops the bake,
 * because guessing would put a route on the wrong side of the state line.
 */
const STATE_OF_ROUTE = new Map([
  [13, 'WI'],
  [23, 'MN'],
  [33, 'MN'],
  [35, 'WI'],
  [39, 'MN'],
  [45, 'MN'],
  [61, 'MN'],
  [105, 'WI'],
  [194, 'MN'],
  [210, 'MN'],
]);

function routeNumber(name, what) {
  const m = /(\d+)\s*$/.exec(name ?? '');
  if (!m) throw new Error(`${what} route ${JSON.stringify(name)} has no route number`);
  return Number(m[1]);
}

/**
 * The route a TIGER road belongs to, or null when it is not one the map keeps.
 * `rttyp`: I interstate, U US highway, S state highway; county (C) and municipal (M) roads and roads without a type are dropped.
 * Returns `{ ref, cls }`: "I-35" / "US 53" / "MN 61", and "interstate" | "us" | "state".
 */
export function parseRoute(name, rttyp) {
  if (rttyp === 'I') return { ref: `I-${routeNumber(name, 'interstate')}`, cls: 'interstate' };
  if (rttyp === 'U') return { ref: `US ${routeNumber(name, 'US')}`, cls: 'us' };
  if (rttyp === 'S') {
    const n = routeNumber(name, 'state');
    const state = STATE_OF_ROUTE.get(n);
    if (!state) throw new Error(`state route ${n} (${JSON.stringify(name)}) is not in the state table of scripts/lib/lines.mjs; add its state after checking where it runs`);
    return { ref: `${state} ${n}`, cls: 'state' };
  }
  return null;
}

// ---- rail operators -----------------------------------------------------------------------------------------------------

/**
 * A clean operator name from the TIGER railroad name: "BNSF", "CN", "CPKC", "UP", "North Shore Scenic" or "other".
 * The Duluth, Winnipeg and Pacific is a CN subsidiary and the Chicago and North Western is part of Union Pacific, so they take those names.
 */
export function railOperator(name) {
  const n = (name ?? '').toLowerCase();
  if (n.includes('bnsf') || n.includes('burlington northern')) return 'BNSF';
  if (n.includes('canadian national') || n.includes('duluth winnipeg') || /\bcn\b/.test(n)) return 'CN';
  if (n.includes('cpkc') || n.includes('canadian pacific') || n.includes('kansas city southern')) return 'CPKC';
  if (n.includes('union pacific') || n.includes('chicago northwestern') || n.includes('chicago and north western')) return 'UP';
  if (n.includes('north shore scenic')) return 'North Shore Scenic';
  return 'other';
}

// ---- water ----------------------------------------------------------------------------------------------------------------

/** `(x, y) => boolean` in grid pixels: true when the cell holding the point is at or below the water level plus `marginM` metres. False outside the grid. */
export function makeIsWater(heights, width, height, waterLevelM, marginM = 1) {
  const limit = waterLevelM + marginM;
  return (x, y) => {
    const col = Math.floor(x);
    const row = Math.floor(y);
    if (col < 0 || row < 0 || col >= width || row >= height) return false;
    return heights[row * width + col] <= limit;
  };
}

/**
 * The stretches of a polyline that lie over water, as `[a, b]` vertex index pairs (the line runs over water from vertex a to
 * vertex b). A segment counts as over water when at least half of the points sampled along it (every `step` pixels, ends
 * included) are. Neighbouring wet segments make one span.
 */
export function waterSpans(points, isWater, step = 0.25) {
  const spans = [];
  let start = -1;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(3, Math.ceil(len / step) + 1);
    let wet = 0;
    for (let k = 0; k < n; k++) {
      const t = k / (n - 1);
      if (isWater(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) wet++;
    }
    if (wet * 2 >= n) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      spans.push([start, i]);
      start = -1;
    }
  }
  if (start >= 0) spans.push([start, points.length - 1]);
  return spans;
}

// ---- simplifying ------------------------------------------------------------------------------------------------------------

/**
 * Douglas-Peucker that never drops a pinned vertex (the ends are always kept). Returns the kept points and, for each, its index in the input.
 */
export function simplifyPinned(points, tol, pins) {
  const n = points.length;
  const cuts = [0];
  for (let i = 1; i < n - 1; i++) if (pins.has(i)) cuts.push(i);
  if (n > 1) cuts.push(n - 1);
  const outPoints = [];
  const index = [];
  for (let c = 0; c + 1 < cuts.length; c++) {
    const a = cuts[c];
    const b = cuts[c + 1];
    const piece = simplifyPolyline(points.slice(a, b + 1), tol);
    // `simplifyPolyline` keeps a subset in order, so each kept point is found by walking forward from the last match.
    let at = a;
    piece.forEach((p, k) => {
      if (c > 0 && k === 0) return; // the cut vertex was the last point of the previous piece
      while (points[at][0] !== p[0] || points[at][1] !== p[1]) at++;
      outPoints.push([p[0], p[1]]);
      index.push(at);
      at++;
    });
  }
  if (n === 1) return { points: [[points[0][0], points[0][1]]], index: [0] };
  return { points: outPoints, index };
}

/** A wet stretch shorter than this (one grid cell, about 52 m) is noise at the height grid's resolution and is dropped. */
export const MIN_SPAN_PX = 1;

function pathLength(points, a, b) {
  let s = 0;
  for (let i = a; i < b; i++) s += Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
  return s;
}

/**
 * The last step for a road or rail polyline in grid pixels: find its water spans on the full-detail line, simplify (keeping the span
 * ends), round to eighths of a pixel and drop a point that rounds onto the one before it. A wet stretch under `minSpanPx` is dropped. Returns the flat stored points and the
 * flat `[a0, b0, a1, b1, ...]` span indices into them.
 */
export function finishLine(dense, tolPx, isWater, minSpanPx = MIN_SPAN_PX) {
  const spans = isWater ? waterSpans(dense, isWater).filter(([a, b]) => pathLength(dense, a, b) >= minSpanPx) : [];
  const pins = new Set();
  for (const [a, b] of spans) {
    pins.add(a);
    pins.add(b);
  }
  const { points: kept, index } = simplifyPinned(dense, tolPx, pins);
  const flat = [];
  const stored = [];
  let last = null;
  kept.forEach(([x, y], k) => {
    const qx = quantise(x);
    const qy = quantise(y);
    if (!last || last[0] !== qx || last[1] !== qy) {
      flat.push(qx, qy);
      last = [qx, qy];
    }
    stored[k] = flat.length / 2 - 1;
  });
  const keptAt = new Map(index.map((d, k) => [d, k]));
  const water = [];
  for (const [a, b] of spans) {
    const s = stored[keptAt.get(a)];
    const e = stored[keptAt.get(b)];
    if (e <= s) continue;
    const prev = water[water.length - 1];
    if (prev && prev[1] >= s) prev[1] = Math.max(prev[1], e);
    else water.push([s, e]);
  }
  return { points: flat, water: water.flat() };
}

// ---- bridges --------------------------------------------------------------------------------------------------------------------

const JOIN_SNAP_PX = 0.02;

/**
 * Chains of OSM bridge ways. Ways of one kind ("road" or "rail") with the same name that touch end to end become one chain; a way
 * without a name stands alone. The name is the `bridge:name` tag when there is one (the Aerial Lift Bridge deck is tagged with the
 * street name "South Lake Avenue"), else `name`. `project(lon, lat)` gives grid pixels. Sorted by first point, then lowest way id.
 */
export function chainBridges(ways, project) {
  const items = [...ways]
    .sort((a, b) => a.id - b.id)
    .map((w) => ({
      id: w.id,
      kind: w.tags.highway ? 'road' : 'rail',
      name: w.tags['bridge:name'] ?? w.tags.name ?? null,
      movable: w.tags.bridge === 'movable',
      points: w.geometry.map((g) => project(g.lon, g.lat)),
    }));
  const groups = new Map();
  for (const it of items) {
    const key = it.name === null ? `${it.kind}|#${it.id}` : `${it.kind}|${it.name}`;
    const g = groups.get(key);
    if (g) g.push(it);
    else groups.set(key, [it]);
  }
  const chains = [];
  for (const group of groups.values()) {
    for (const { points, members } of mergeTouchingWithMembers(
      group.map((g) => g.points),
      JOIN_SNAP_PX,
    )) {
      const used = members.map((i) => group[i]);
      chains.push({
        kind: used[0].kind,
        name: used[0].name,
        movable: used.some((u) => u.movable),
        wayIds: used.map((u) => u.id).sort((a, b) => a - b),
        points,
      });
    }
  }
  chains.sort((a, b) => a.points[0][0] - b.points[0][0] || a.points[0][1] - b.points[0][1] || a.wayIds[0] - b.wayIds[0]);
  return chains;
}

/** The OSM way of the Aerial Lift Bridge deck (tags: bridge=movable, bridge:movable=lift, wikidata Q381123). */
export const AERIAL_LIFT_WAY = 39240757;
/** The OSM way of the Oliver Bridge's rail deck (CN Superior Subdivision, railway=rail, over the St. Louis River beside the road deck). */
export const OLIVER_RAIL_WAY = 18248562;
/** The research's guess for the BNSF swing bridge across the bay (both are bridge=movable, bridge:movable=swing, railway=rail). */
export const GRASSY_POINT_WAYS = [144602122, 144602127];

/**
 * Which bridges carry a landmark key. Returns a Map from key to the bridge indices that carry it (a deck per direction is a bridge
 * of its own). Keys: "aerial-lift" (the chain holding OSM way 39240757), "blatnik", "bong", "oliver" (road bridges over water whose
 * name contains the word; the Oliver rail deck by `OLIVER_RAIL_WAY`), "grassy-point" (a movable rail bridge over water: the chain holding one of the researched ways, or, when
 * none holds them, the only movable rail bridge over water; with several and no match nothing is marked).
 */
export function pickLandmarks(bridges) {
  const out = new Map();
  const indices = (test) => bridges.flatMap((b, i) => (test(b) ? [i] : []));
  const set = (key, list) => {
    if (list.length > 0) out.set(key, list);
  };
  set(
    'aerial-lift',
    indices((b) => b.wayIds.includes(AERIAL_LIFT_WAY)),
  );
  for (const [key, word] of [
    ['blatnik', 'blatnik'],
    ['bong', 'bong'],
  ]) {
    set(
      key,
      indices((b) => b.kind === 'road' && b.overWater && (b.name ?? '').toLowerCase().includes(word)),
    );
  }
  // The Oliver Bridge: its road deck by name, and the CN rail deck above it by its OSM way, so the page never pairs them by distance.
  set(
    'oliver',
    indices((b) => (b.kind === 'road' && b.overWater && (b.name ?? '').toLowerCase().includes('oliver')) || (b.kind === 'rail' && b.wayIds.includes(OLIVER_RAIL_WAY))),
  );
  const movableRail = indices((b) => b.kind === 'rail' && b.movable && b.overWater);
  const guessed = movableRail.filter((i) => bridges[i].wayIds.some((id) => GRASSY_POINT_WAYS.includes(id)));
  set('grassy-point', guessed.length > 0 ? guessed : movableRail.length === 1 ? movableRail : []);
  return out;
}

// ---- local streets --------------------------------------------------------------------------------------------------------------

/** The TIGER local-road names the map keeps: Lake Avenue from downtown through Canal Park, over the Aerial Lift Bridge onto Park Point. */
export const STREET_NAMES = ['Lake Ave S', 'S Lake Ave'];
/** The one label the page shows for them. */
export const STREET_REF = 'Lake Ave';

const StreetPosition = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const StreetFeature = z.strictObject({
  type: z.literal('Feature'),
  id: z.int().optional(),
  // Exactly the requested fields (`outFields=NAME,MTFCC`): an answer with any other field is refused, so nothing else is ever pinned.
  properties: z.strictObject({ NAME: z.enum(STREET_NAMES), MTFCC: z.string().regex(/^S\d{4}$/) }),
  geometry: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('LineString'), coordinates: z.array(StreetPosition).min(2) }),
    z.strictObject({ type: z.literal('MultiLineString'), coordinates: z.array(z.array(StreetPosition).min(2)).min(1) }),
  ]),
});
/**
 * The TIGERweb local-roads answer for Lake Avenue.
 *
 * @displayName TIGERweb Lake Avenue answer
 * @strategicPurpose Lake Avenue meets the Aerial Lift Bridge deck, so the lines bake needs this one local road from the Census Bureau, and the capture asks for two fields only, so an answer with any other attribute, another street or a truncated page must fail it.
 * @tacticalObjective Reads a FeatureCollection of at least one LineString or MultiLineString feature whose properties are exactly a `NAME` from `STREET_NAMES` and an `MTFCC` of the form S followed by four digits; `parseTigerStreets` refuses anything else.
 */
const StreetCollection = z.object({
  type: z.literal('FeatureCollection'),
  exceededTransferLimit: z.literal(false).optional(),
  features: z.array(StreetFeature).min(1, { error: 'the answer holds no street' }),
});

/** The TIGERweb local-roads answer for Lake Avenue. Throws with a plain reason when it does not fit. */
export function parseTigerStreets(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('TIGERweb streets: the answer is not JSON');
  }
  const r = StreetCollection.safeParse(raw);
  if (!r.success) throw new Error(`TIGERweb streets: the answer does not fit: ${z.prettifyError(r.error)}`);
  return r.data;
}
