// The paper-lane rule and its helpers: pure geometry on flat metres (x east, y south), shared by scripts/build-openspace.mjs and its tests. No clock,
// no Math.random, no I/O, and no input order that matters: the same rows and lines always give the same lanes and counts, so a bake that uses them
// replays byte for byte.
//
// WHAT A PAPER LANE IS. No public layer marks a right-of-way as unbuilt, so it is derived. A paper lane is an ACTIVE public right-of-way polygon
// (one part of one feature) in which no built road centreline runs and which no VACATED polygon covers. In order, a part is:
//   `excluded`      its ROW_TYPE says it is not a street right-of-way (a utility easement, a railroad) or says nothing at all (`unspecified`, unless asked for),
//                   or its ROAD_JURIS is State or Federal (a highway's right-of-way) or Private;
//   `sliver`        under `minAreaM2`, or narrower than `minWidthM` by area over perimeter (2 A / P): a drafting leftover, not a lane;
//   `vacated`       at least `vacatedShare` of its ground lies inside a vacated polygon (a vacated right-of-way is no longer public);
//   `built`         a centreline runs along it: within `tolM` of it (to forgive misregistration) for at least `builtShare` of its length;
//   `partly-built`  a centreline runs along it for part of its length, under `builtShare`: left out whole (the polygon is not split);
//   `strip`         a road runs close beside it (within `edgeReachM`) along at least `edgeShare` of its length: the other half of that road's right-of-way;
//   `paper`         none of the above. A road that only crosses the polygon (within `tolM` for no more than the width of a crossing) does not make it built;
//                   such a lane is `touching` as well (a count inside `paper`).
// This is "no built road found here", from the county's right-of-way record and its road centrelines. It is not a survey and not legal advice on access.

import { distanceToSegment, openRing, pointInRings, resampleRing, ringArea } from './vector.mjs';

export const PAPER_LANE_DEFAULTS = Object.freeze({
  /** A centreline within this many metres of a polygon counts as in it. */
  tolM: 6,
  /** Under this area, in square metres, a part is a sliver. */
  minAreaM2: 150,
  /** Under this width by 2 A / P, in metres, a part is a sliver. */
  minWidthM: 3,
  /** This share of a part's ground inside vacated polygons makes it vacated. */
  vacatedShare: 0.5,
  /** A road within tolerance for this share of the polygon's length makes it built; for less, partly built. */
  builtShare: 0.5,
  /** The sampling step along a centreline, metres. */
  stepM: 2,
  /** The cell of the uniform grid index, metres. */
  cellM: 60,
  /**
   * A lane whose centre line lies within this many metres of a road for at least `edgeShare` of its length is a strip beside that road: the other half
   * of a street's right-of-way. A street's reach is longer than an alley's, because an alley lies mid-block, 20 to 30 m from the street beside it.
   */
  edgeReachM: 16,
  edgeReachStreetM: 28,
  edgeShare: 0.6,
  /** Whether a part with no usable ROW_TYPE is a candidate. */
  includeUnspecified: false,
});

// ---- ROW_TYPE ---------------------------------------------------------------------------------------------------------------------

const STREET_WORDS =
  /\b(road|roads|street|st|ave|avenue|rd|blvd|boulevard|highway|hwy|csah|interstate|mndot|state|county|municipal|condemn\w*|cond|dedicated|opened|assumed|deeded|platted|parkway|drive|lane)\b|s\.a\.p|\bi-\d|u\.s\.|\bus\b/;
const PEDESTRIAN_WORDS = /\b(walk|walks|walkway|walkways|path|paths|footpath|footpaths|trail|trails|stair|stairs|stairway|stairways|pedestrian|sidewalk|sidewalks)\b/;
const OTHER_WORDS = /\b(railroad|railway|rail|tarmac|taxi|taxiway|taxiways|drainage|sewer|pipeline|ditch|slope|parcel|torrens|slip|bridge)\b/;
const EASEMENT_WORDS = /\b(utility|utilities|easement|easements|drain|drains)\b/;

/**
 * The class of a right-of-way from its free-text ROW_TYPE (the county's layer has 134 spellings in the map box; the 40 most frequent are in
 * test/openspace-rules.test.ts):
 *   `alley`        any mention of an alley (an alley easement is an alley);
 *   `pedestrian`   a walk, path, trail or stair;
 *   `other`        not a street right-of-way at all (railroad, airport apron, drainage, a bridge easement, a parcel);
 *   `street`       a road, street, highway, county or state road, a platted road, a condemnation, a dedication ("road and utility" is a street);
 *   `easement`     a utility or other easement with no road word;
 *   `unspecified`  empty, or only "row": the record says a right-of-way exists, and nothing about what for.
 * @param {string | null | undefined} text
 * @returns {'street' | 'alley' | 'pedestrian' | 'easement' | 'other' | 'unspecified'}
 */
export function classifyRowType(text) {
  const t = (text ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (t === '') return 'unspecified';
  if (/\balleys?\b/.test(t)) return 'alley';
  if (PEDESTRIAN_WORDS.test(t)) return 'pedestrian';
  if (OTHER_WORDS.test(t)) return 'other';
  if (STREET_WORDS.test(t)) return 'street';
  if (EASEMENT_WORDS.test(t)) return 'easement';
  if (/^(row\s*)+$/.test(t)) return 'unspecified';
  return 'other';
}

// ---- polygon metrics --------------------------------------------------------------------------------------------------------------

const perimeterOf = (ring) => {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    s += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return s;
};

/**
 * Area (outer ring less holes), perimeter, and the long axis of a polygon: `lengthM` is its extent along the principal axis of its outline, `widthM` is
 * area over length (the mean width of a strip), `axis` the two ends of the centre line along that axis (the one with the smaller x first), and `sliverWidthM`
 * is 2 A / P, the width the sliver rule reads. Rings may repeat their first point at the end.
 * @param {[number, number][][]} rings the outer ring first, then holes
 */
export function polygonMetrics(rings) {
  const open = rings.map(openRing);
  const outer = open[0];
  const areaM2 = Math.abs(ringArea(outer)) - open.slice(1).reduce((s, r) => s + Math.abs(ringArea(r)), 0);
  const perimeterM = open.reduce((s, r) => s + perimeterOf(r), 0);
  const samples = [...outer, ...resampleRing(outer, 128)];
  let mx = 0;
  let my = 0;
  for (const p of samples) {
    mx += p[0];
    my += p[1];
  }
  mx /= samples.length;
  my /= samples.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of samples) {
    const dx = p[0] - mx;
    const dy = p[1] - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ux = Math.cos(theta);
  const uy = Math.sin(theta);
  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const p of outer) {
    const u = p[0] * ux + p[1] * uy;
    const v = -p[0] * uy + p[1] * ux;
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }
  const vMid = (vMin + vMax) / 2;
  const at = (u) => [u * ux - vMid * uy, u * uy + vMid * ux];
  // The centre line runs from where the line along the axis, through the middle of the polygon's width, first enters the polygon to where it last
  // leaves it: in a sheared or bent polygon the middle of an end can lie outside it, so the ends are the crossings with the outline.
  let enter = Infinity;
  let leave = -Infinity;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    const va = -a[0] * uy + a[1] * ux;
    const vb = -b[0] * uy + b[1] * ux;
    if ((va - vMid) * (vb - vMid) > 0 || va === vb) continue;
    const t = (vMid - va) / (vb - va);
    const u = (a[0] + (b[0] - a[0]) * t) * ux + (a[1] + (b[1] - a[1]) * t) * uy;
    if (u < enter) enter = u;
    if (u > leave) leave = u;
  }
  const ends = (enter < leave ? [at(enter), at(leave)] : [at(uMin), at(uMax)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const lengthM = uMax - uMin;
  return {
    areaM2,
    perimeterM,
    lengthM,
    widthM: lengthM > 0 ? areaM2 / lengthM : 0,
    sliverWidthM: perimeterM > 0 ? (2 * areaM2) / perimeterM : 0,
    axis: /** @type {[[number, number], [number, number]]} */ (ends),
  };
}

// ---- uniform grid indexes ---------------------------------------------------------------------------------------------------------

/** The cells a box covers, as `cx * 4096 + cy`-free string keys are avoided: a Map of Map keeps the order out of the answer (callers sort the ids). */
function cellsOf(x0, y0, x1, y1, cellM) {
  const out = [];
  for (let cx = Math.floor(x0 / cellM); cx <= Math.floor(x1 / cellM); cx++) for (let cy = Math.floor(y0 / cellM); cy <= Math.floor(y1 / cellM); cy++) out.push(`${cx},${cy}`);
  return out;
}

/**
 * A uniform grid over the segments of some polylines. `near(x0, y0, x1, y1)` returns the ids (ascending) of every segment whose bounding box
 * touches a cell the box covers: a superset of the segments near the box, never fewer.
 * @param {[number, number][][]} lines
 */
export function makeSegmentIndex(lines, cellM) {
  const segs = [];
  const cells = new Map();
  for (const l of lines) {
    for (let i = 0; i + 1 < l.length; i++) {
      const a = l[i];
      const b = l[i + 1];
      const id = segs.length;
      segs.push([a[0], a[1], b[0], b[1]]);
      for (const key of cellsOf(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]), cellM)) {
        const list = cells.get(key);
        if (list) list.push(id);
        else cells.set(key, [id]);
      }
    }
  }
  return {
    count: segs.length,
    seg: (id) => segs[id],
    near(x0, y0, x1, y1) {
      const found = new Set();
      for (const key of cellsOf(x0, y0, x1, y1, cellM)) for (const id of cells.get(key) ?? []) found.add(id);
      return [...found].sort((p, q) => p - q);
    },
  };
}

/**
 * A uniform grid over polygons (each a list of rings) by bounding box. `at(x, y)` returns whether any of them holds the point (even-odd over its rings).
 * @param {[number, number][][][]} polygons
 */
function makePolygonIndex(polygons, cellM) {
  const open = polygons.map((rings) => rings.map(openRing));
  const cells = new Map();
  open.forEach((rings, id) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [x, y] of rings[0]) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    for (const key of cellsOf(x0, y0, x1, y1, cellM)) {
      const list = cells.get(key);
      if (list) list.push(id);
      else cells.set(key, [id]);
    }
  });
  return {
    at(x, y) {
      for (const id of cells.get(`${Math.floor(x / cellM)},${Math.floor(y / cellM)}`) ?? []) if (pointInRings(x, y, open[id])) return true;
      return false;
    },
  };
}

// ---- the tests of one part --------------------------------------------------------------------------------------------------------

const bboxOf = (ring) => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of ring) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
};

/** Distance from a point to the nearest edge of any ring. */
function distanceToRings(x, y, rings) {
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const d = distanceToSegment([x, y], ring[j], ring[i]);
      if (d < best) best = d;
    }
  }
  return best;
}

/**
 * The length, metres, of the centrelines that lie inside the polygon or within `tolM` of it (sampled every `stepM` along each segment near it).
 * @param {[number, number][][]} rings
 */
export function builtLengthWithin(rings, index, tolM, stepM) {
  const open = rings.map(openRing);
  const b = bboxOf(open[0]);
  let builtM = 0;
  for (const id of index.near(b.x0 - tolM, b.y0 - tolM, b.x1 + tolM, b.y1 + tolM)) {
    const [ax, ay, bx, by] = index.seg(id);
    // The segment's own bounding box must reach the polygon's, widened by the tolerance, before it is sampled.
    if (Math.max(ax, bx) < b.x0 - tolM || Math.min(ax, bx) > b.x1 + tolM || Math.max(ay, by) < b.y0 - tolM || Math.min(ay, by) > b.y1 + tolM) continue;
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.ceil(len / stepM));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const x = ax + (bx - ax) * t;
      const y = ay + (by - ay) * t;
      if (pointInRings(x, y, open) || distanceToRings(x, y, open) <= tolM) builtM += len / n;
    }
  }
  return builtM;
}

/**
 * The share (0..1) of a centre line `[[x, y], [x, y]]` that lies within `reachM` of a road, sampled every `stepM`. A lane with a road close beside it
 * along most of its length is the other half of that street's right-of-way (a platted strip next to the road that was built), not an unbuilt lane.
 */
export function roadAlongShare(axis, index, reachM, stepM) {
  const [[x0, y0], [x1, y1]] = axis;
  const n = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / stepM));
  let near = 0;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    let best = Infinity;
    for (const id of index.near(x - reachM, y - reachM, x + reachM, y + reachM)) {
      const [ax, ay, bx, by] = index.seg(id);
      const d = distanceToSegment([x, y], [ax, ay], [bx, by]);
      if (d < best) best = d;
    }
    if (best <= reachM) near++;
  }
  return near / n;
}

/**
 * The share of a polygon's ground (0..1) that lies inside the vacated polygons, from a lattice of sample points over its bounding box; 0 when no
 * sample falls inside the polygon.
 */
function vacatedShareOf(rings, vacated, maxSamples = 400) {
  const open = rings.map(openRing);
  const b = bboxOf(open[0]);
  const step = Math.max(1, Math.sqrt(((b.x1 - b.x0) * (b.y1 - b.y0)) / maxSamples));
  let inside = 0;
  let gone = 0;
  for (let x = b.x0 + step / 2; x < b.x1; x += step) {
    for (let y = b.y0 + step / 2; y < b.y1; y += step) {
      if (!pointInRings(x, y, open)) continue;
      inside++;
      if (vacated.at(x, y)) gone++;
    }
  }
  return inside === 0 ? 0 : gone / inside;
}

/**
 * @typedef {{ id: number, class: 'street' | 'alley' | 'pedestrian' | 'easement' | 'other' | 'unspecified', fileNum: string | null, juris?: string | null, rings: [number, number][][] }} RowPart
 */

/**
 * The paper lanes among the active right-of-way parts.
 * @param {RowPart[]} rows active right-of-way, one entry per polygon part (the outer ring first, then holes); `id` is unique
 * @param {[number, number][][]} centrelines built road centrelines, as polylines
 * @param {[number, number][][][]} vacated vacated right-of-way polygons
 * @param {Partial<typeof PAPER_LANE_DEFAULTS>} [options]
 */
export function findPaperLanes(rows, centrelines, vacated, options = {}) {
  const o = { ...PAPER_LANE_DEFAULTS, ...options };
  const index = makeSegmentIndex(centrelines, o.cellM);
  const vacatedIndex = makePolygonIndex(vacated, o.cellM);
  const ordered = [...rows].sort((a, b) => a.id - b.id);
  const verdicts = new Map();
  const lanes = [];
  const counts = { rows: ordered.length, excluded: 0, excludedByClass: {}, sliver: 0, vacated: 0, built: 0, partlyBuilt: 0, strip: 0, touching: 0, paper: 0, paperByClass: {} };
  for (const row of ordered) {
    const candidate = row.class === 'street' || row.class === 'alley' || row.class === 'pedestrian' || (o.includeUnspecified && row.class === 'unspecified');
    // A state or federal highway right-of-way and a private road are not lanes a person can use: what is left of them beside a built highway is no lane.
    const excludedAs = !candidate ? row.class : row.juris === 'State' || row.juris === 'Federal' ? 'highway' : row.juris === 'Private' ? 'private' : null;
    if (excludedAs !== null) {
      verdicts.set(row.id, 'excluded');
      counts.excluded++;
      counts.excludedByClass[excludedAs] = (counts.excludedByClass[excludedAs] ?? 0) + 1;
      continue;
    }
    const m = polygonMetrics(row.rings);
    if (m.areaM2 < o.minAreaM2 || m.sliverWidthM < o.minWidthM) {
      verdicts.set(row.id, 'sliver');
      counts.sliver++;
      continue;
    }
    if (vacatedShareOf(row.rings, vacatedIndex) >= o.vacatedShare) {
      verdicts.set(row.id, 'vacated');
      counts.vacated++;
      continue;
    }
    const builtM = builtLengthWithin(row.rings, index, o.tolM, o.stepM);
    // A road that only crosses the polygon lies within tolerance for about its width plus the tolerance either side.
    const crossingM = m.widthM + 2 * o.tolM + 2;
    if (builtM > crossingM) {
      if (builtM >= o.builtShare * m.lengthM) {
        verdicts.set(row.id, 'built');
        counts.built++;
      } else {
        verdicts.set(row.id, 'partly-built');
        counts.partlyBuilt++;
      }
      continue;
    }
    const reach = row.class === 'alley' ? o.edgeReachM : o.edgeReachStreetM;
    if (roadAlongShare(m.axis, index, reach, o.stepM) >= o.edgeShare) {
      verdicts.set(row.id, 'strip');
      counts.strip++;
      continue;
    }
    if (builtM > 0) counts.touching++;
    const cls = row.class === 'unspecified' ? 'street' : row.class;
    verdicts.set(row.id, 'paper');
    counts.paper++;
    counts.paperByClass[cls] = (counts.paperByClass[cls] ?? 0) + 1;
    lanes.push({ id: row.id, class: cls, fileNum: row.fileNum, rings: row.rings, lengthM: m.lengthM, widthM: m.widthM, areaM2: m.areaM2, axis: m.axis, builtM });
  }
  return { lanes, verdicts, counts };
}
