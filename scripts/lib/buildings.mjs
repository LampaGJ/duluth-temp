// The pure steps of scripts/build-buildings.mjs and the parse step of scripts/capture-buildings.mjs: footprint geometry, the
// height rule, the 8-byte record, the importance order and the drop rules. No clock, no Math.random, no I/O: the same input
// always gives the same output, so the bake is replayable byte for byte.
import { z } from 'zod';

// ---- the file layout ---------------------------------------------------------------------------------------------------------

/** Bytes per record: u16 x, u16 y, u8 widthQ, u8 depthQ, u8 angleQ, u8 heightQ. Little-endian. */
export const BUILDING_RECORD_BYTES = 8;
export const BUILDINGS_LAYOUT_VERSION = 1;
/** Positions are integers of 1/8 pixel of the inner elevation grid (the same quantum as the neighborhood file). */
export const POSITION_QUANTUM = 8;
/** A side is stored as `round(sqrt(metres) x SIZE_SCALE)`, so the steps are fine for houses and coarse for big sheds. */
export const SIZE_SCALE = 12;
/** The angle is stored in steps of 180 / ANGLE_STEPS degrees. */
export const ANGLE_STEPS = 256;
/** The height is stored as `round(metres x HEIGHT_SCALE)`. */
export const HEIGHT_SCALE = 2;

export const FLOOR_HEIGHT_M = 3.2;
export const MIN_HEIGHT_M = 2.5;
export const MAX_HEIGHT_M = 120;
/** Default heights from the footprint area when the source has neither a height nor a floor count. */
export const DEFAULT_HEIGHT_SMALL_M = 4;
export const DEFAULT_HEIGHT_MEDIUM_M = 6;
export const DEFAULT_HEIGHT_LARGE_M = 9;
export const SMALL_AREA_M2 = 150;
export const LARGE_AREA_M2 = 1000;

export const MIN_FOOTPRINT_M2 = 40;
/** The footprint minimum is raised only up to here to fit the budgets. */
export const MAX_MIN_FOOTPRINT_M2 = 80;
export const MAX_RECORDS = 110_000;
export const MAX_BIN_BYTES = 880_000;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---- the source row ----------------------------------------------------------------------------------------------------------

const Position = z.array(z.number()).min(2, { error: 'a position needs a longitude and a latitude' });
const LinearRing = z.array(Position).min(4, { error: 'a polygon ring needs at least four positions' });
const Polygon = z.object({ type: z.literal('Polygon'), coordinates: z.array(LinearRing).min(1) });
const MultiPolygon = z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(z.array(LinearRing).min(1)).min(1) });

/**
 * One line of the cached NDJSON. Strict on purpose: the query selects exactly these columns and nothing else (never `names`, source
 * details or any free-text field), and a row with another key fails the capture loudly instead of reaching this public repo.
 *
 * @displayName Overture building row
 * @strategicPurpose The building footprints come from the Overture Maps buildings theme, 98,000 rows cached outside the repository, and the capture and the bake must both refuse a row that carries any column the query did not ask for, such as a name or a free-text source field.
 * @tacticalObjective Reads one NDJSON line of `data/cache/buildings-overture.ndjson`: the `id`, the nullable `height`, `num_floors`, `subtype`, `class` and `primary_source`, and a Polygon or MultiPolygon `geometry`; `capture-buildings.mjs` and `build-buildings.mjs` parse every line with it.
 */
export const BuildingRowSchema = z.strictObject({
  id: z.string({ error: 'a building needs an id' }).min(1, { error: 'a building id is empty' }),
  height: z.number().nullable(),
  num_floors: z.number().nullable(),
  subtype: z.string().nullable(),
  class: z.string().nullable(),
  primary_source: z.string().nullable(),
  geometry: z.discriminatedUnion('type', [Polygon, MultiPolygon]),
});

// ---- footprint geometry ------------------------------------------------------------------------------------------------------

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/**
 * The convex hull (Andrew's monotone chain): counter-clockwise on a y-up plane, starting at the smallest x (then the smallest y),
 * with no repeated end point and no collinear points. The input is sorted first, so the result does not depend on its order.
 * Fewer than three distinct points come back as they are.
 */
export function convexHull(points) {
  const pts = points
    .map((p) => [p[0], p[1]])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .filter((p, i, all) => i === 0 || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1]);
  if (pts.length < 3) return pts;
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/** An angle in degrees folded into [0, 180). */
export function foldAxisDeg(deg) {
  const a = ((deg % 180) + 180) % 180;
  return a >= 180 ? 0 : a;
}

/**
 * The minimum-area bounding rectangle of a set of points. A rotating-calipers sweep visits exactly the rectangles that lie flush
 * with one edge of the convex hull; this tries each of those (hull order, so the first of equal areas wins) and keeps the smallest.
 * Returns the centre, the `long` and `short` side, and `angleDeg`, the direction of the long side in [0, 180), measured clockwise
 * from east when y points south (the plane of the inner grid's pixels), which is the direction `atan2(dy, dx)` gives there.
 * A collinear or single-point input gives `short` 0 and never NaN.
 */
export function minAreaRect(points) {
  const hull = convexHull(points);
  const n = hull.length;
  if (n === 0) throw new Error('minAreaRect needs at least one point');
  if (n === 1) return { cx: hull[0][0], cy: hull[0][1], long: 0, short: 0, angleDeg: 0 };
  if (n === 2) {
    const [a, b] = hull;
    return {
      cx: (a[0] + b[0]) / 2,
      cy: (a[1] + b[1]) / 2,
      long: Math.hypot(b[0] - a[0], b[1] - a[1]),
      short: 0,
      angleDeg: foldAxisDeg((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI),
    };
  }
  let best = null;
  for (let i = 0; i < n; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of hull) {
      const u = p[0] * ux + p[1] * uy;
      const v = -p[0] * uy + p[1] * ux;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const du = maxU - minU;
    const dv = maxV - minV;
    const area = du * dv;
    if (best === null || area < best.area * (1 - 1e-12)) best = { area, ux, uy, minU, maxU, minV, maxV, du, dv };
  }
  const { ux, uy, minU, maxU, minV, maxV, du, dv } = best;
  const mu = (minU + maxU) / 2;
  const mv = (minV + maxV) / 2;
  const alongU = du >= dv;
  const axisX = alongU ? ux : -uy;
  const axisY = alongU ? uy : ux;
  return {
    cx: mu * ux - mv * uy,
    cy: mu * uy + mv * ux,
    long: alongU ? du : dv,
    short: alongU ? dv : du,
    angleDeg: foldAxisDeg((Math.atan2(axisY, axisX) * 180) / Math.PI),
  };
}

/**
 * Scale both sides by one factor so that `long x short` equals `areaM2`: an L-shaped building then is not drawn bigger than it is.
 * A rectangle with no area (a sliver) cannot be scaled and comes back unchanged.
 */
export function scaleToArea(long, short, areaM2) {
  const rectArea = long * short;
  if (!(rectArea > 0) || !(areaM2 > 0)) return { long, short };
  const f = Math.sqrt(areaM2 / rectArea);
  return { long: long * f, short: short * f };
}

const ringShoelace = (ring) => {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s / 2);
};

/** Area of a polygon (outer ring first, then holes) in the square of the units of its points: outer minus holes, never below 0. */
export function polygonAreaM2(rings) {
  if (rings.length === 0) return 0;
  let area = ringShoelace(rings[0]);
  for (let i = 1; i < rings.length; i++) area -= ringShoelace(rings[i]);
  return Math.max(0, area);
}

/** The rings of a Polygon, or of the largest part of a MultiPolygon (by outer ring minus holes; the first of equals). */
export function largestPartRings(geometry) {
  if (geometry.type === 'Polygon') return geometry.coordinates;
  let best = geometry.coordinates[0];
  let bestArea = polygonAreaM2(best);
  for (let i = 1; i < geometry.coordinates.length; i++) {
    const area = polygonAreaM2(geometry.coordinates[i]);
    if (area > bestArea) {
      best = geometry.coordinates[i];
      bestArea = area;
    }
  }
  return best;
}

/**
 * One building from its GeoJSON geometry: the largest part, projected with `project(lon, lat) => [x, y]` (pixels), measured in
 * metres at `mPerPx` metres per pixel. Returns the footprint area (holes out), the centre of the minimum-area rectangle in pixels,
 * the rectangle's sides scaled to that area (`widthM` the longer, along `angleDeg`) and the angle.
 */
export function footprintOf(geometry, project, mPerPx) {
  const rings = largestPartRings(geometry).map((ring) =>
    ring.map(([lon, lat]) => {
      const [x, y] = project(lon, lat);
      return [x * mPerPx, y * mPerPx];
    }),
  );
  const areaM2 = polygonAreaM2(rings);
  const rect = minAreaRect(rings[0]);
  const sides = scaleToArea(rect.long, rect.short, areaM2);
  return { areaM2, cxPx: rect.cx / mPerPx, cyPx: rect.cy / mPerPx, widthM: sides.long, depthM: sides.short, angleDeg: rect.angleDeg };
}

// ---- height --------------------------------------------------------------------------------------------------------------------

export const clampMetres = (m) => clamp(m, MIN_HEIGHT_M, MAX_HEIGHT_M);

/**
 * The height in metres and which rule gave it. The source `height` when it is at least 2.5 m (smaller values are noise); else the
 * floor count x 3.2 m when there is one; else a default from the footprint area. Clamped to 2.5 .. 120 m.
 */
export function heightFor({ height, numFloors, areaM2 }) {
  if (typeof height === 'number' && Number.isFinite(height) && height >= MIN_HEIGHT_M) return { metres: clampMetres(height), path: 'height' };
  if (typeof numFloors === 'number' && Number.isFinite(numFloors) && numFloors > 0) return { metres: clampMetres(numFloors * FLOOR_HEIGHT_M), path: 'floors' };
  const metres = areaM2 < SMALL_AREA_M2 ? DEFAULT_HEIGHT_SMALL_M : areaM2 <= LARGE_AREA_M2 ? DEFAULT_HEIGHT_MEDIUM_M : DEFAULT_HEIGHT_LARGE_M;
  return { metres: clampMetres(metres), path: 'default' };
}

// ---- the record --------------------------------------------------------------------------------------------------------------

export const encodeSideQ = (metres) => (metres > 0 ? clamp(Math.round(Math.sqrt(metres) * SIZE_SCALE), 0, 255) : 0);
export const decodeSideQ = (q) => (q / SIZE_SCALE) ** 2;
export const encodeAngleQ = (deg) => Math.round((foldAxisDeg(deg) / 180) * ANGLE_STEPS) % ANGLE_STEPS;
export const decodeAngleQ = (q) => (q * 180) / ANGLE_STEPS;
export const encodeHeightQ = (metres) => clamp(Math.round(metres * HEIGHT_SCALE), 0, 255);
export const decodeHeightQ = (q) => q / HEIGHT_SCALE;

/**
 * Write one record at byte `offset`. `widthM` is the side along `angleDeg`. The longer side is stored as the width: if `depthM` is
 * longer the two swap and the angle turns a quarter turn, so the rectangle is the same.
 */
export function encodeRecord(view, offset, { xQ, yQ, widthM, depthM, angleDeg, heightM }) {
  let w = widthM;
  let d = depthM;
  let a = angleDeg;
  if (d > w) {
    [w, d] = [d, w];
    a += 90;
  }
  view.setUint16(offset, clamp(Math.round(xQ), 0, 65535), true);
  view.setUint16(offset + 2, clamp(Math.round(yQ), 0, 65535), true);
  view.setUint8(offset + 4, encodeSideQ(w));
  view.setUint8(offset + 5, encodeSideQ(d));
  view.setUint8(offset + 6, encodeAngleQ(a));
  view.setUint8(offset + 7, encodeHeightQ(heightM));
}

export function decodeRecord(view, offset) {
  return {
    xQ: view.getUint16(offset, true),
    yQ: view.getUint16(offset + 2, true),
    widthM: decodeSideQ(view.getUint8(offset + 4)),
    depthM: decodeSideQ(view.getUint8(offset + 5)),
    angleDeg: decodeAngleQ(view.getUint8(offset + 6)),
    heightM: decodeHeightQ(view.getUint8(offset + 7)),
  };
}

export function packBuildings(records) {
  const bytes = new Uint8Array(records.length * BUILDING_RECORD_BYTES);
  const view = new DataView(bytes.buffer);
  records.forEach((r, i) => encodeRecord(view, i * BUILDING_RECORD_BYTES, r));
  return bytes;
}

export function unpackBuildings(bytes) {
  if (bytes.length % BUILDING_RECORD_BYTES !== 0) throw new Error(`${bytes.length} bytes is not a multiple of ${BUILDING_RECORD_BYTES}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  for (let o = 0; o < bytes.length; o += BUILDING_RECORD_BYTES) out.push(decodeRecord(view, o));
  return out;
}

// ---- order, drops, statistics -----------------------------------------------------------------------------------------------

/** How much a building matters to the picture: its height times the side of a square of its footprint. */
export const importanceOf = (heightM, areaM2) => heightM * Math.sqrt(areaM2);

/** Largest importance first; equal importance goes by id in plain code-unit order (never a locale), so the order is total and repeatable. */
export function orderByImportance(buildings) {
  return buildings
    .map((b) => ({ b, imp: importanceOf(b.heightM, b.areaM2) }))
    .sort((p, q) => q.imp - p.imp || (p.b.id < q.b.id ? -1 : p.b.id > q.b.id ? 1 : 0))
    .map((p) => p.b);
}

/**
 * Why a building is dropped, or null to keep it. Rules run in this order and the first that applies wins: footprint under
 * `minAreaM2`; centre outside the grid; centre on water. A centre on water is still kept (`pier: true`) when a cell within one cell
 * of it, inside the grid, is land. `isWater(x, y)` takes pixels, as in scripts/lib/lines.mjs `makeIsWater`.
 */
export function dropReason({ areaM2, cx, cy }, { width, height, minAreaM2, isWater }) {
  if (!(areaM2 >= minAreaM2)) return { reason: 'tooSmall', pier: false };
  if (!(cx >= 0 && cx < width && cy >= 0 && cy < height)) return { reason: 'outsideGrid', pier: false };
  if (!isWater(cx, cy)) return { reason: null, pier: false };
  const col = Math.floor(cx);
  const row = Math.floor(cy);
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const c = col + dx;
      const r = row + dy;
      if (c < 0 || r < 0 || c >= width || r >= height) continue;
      if (!isWater(c + 0.5, r + 0.5)) return { reason: null, pier: true };
    }
  }
  return { reason: 'onWater', pier: false };
}

/**
 * True when (cx, cy) lies inside any of `rings` (closed implicitly, no repeated point) or within `marginPx` of one's outline: the
 * generic box centred there would stand inside a modelled airport building (scripts/lib/airports.mjs `MODELS`). Pixels throughout.
 */
export function underModel(cx, cy, rings, marginPx) {
  for (const ring of rings) {
    let inside = false;
    let near = Infinity;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i];
      const b = ring[j];
      if (a[1] > cy !== b[1] > cy && cx < ((b[0] - a[0]) * (cy - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((cx - a[0]) * dx + (cy - a[1]) * dy) / len2));
      near = Math.min(near, Math.hypot(cx - (a[0] + t * dx), cy - (a[1] + t * dy)));
    }
    if (inside || near <= marginPx) return true;
  }
  return false;
}

/** The nearest-rank percentile of an ascending list. */
export function percentile(sortedAscending, p) {
  const n = sortedAscending.length;
  if (n === 0) throw new Error('percentile of an empty list');
  return sortedAscending[clamp(Math.ceil((p / 100) * n) - 1, 0, n - 1)];
}

/** For records already in importance order: the record count and the smallest footprint area and height inside each prefix. A threshold past the end means "all". */
export function prefixTable(ordered, thresholds) {
  const out = [];
  for (const t of thresholds) {
    const count = Math.min(t, ordered.length);
    if (count === 0 || (out.length > 0 && out[out.length - 1].count === count)) continue;
    let minAreaM2 = Infinity;
    let minHeightM = Infinity;
    for (let i = 0; i < count; i++) {
      if (ordered[i].areaM2 < minAreaM2) minAreaM2 = ordered[i].areaM2;
      if (ordered[i].heightM < minHeightM) minHeightM = ordered[i].heightM;
    }
    out.push({ count, minAreaM2, minHeightM });
  }
  return out;
}
