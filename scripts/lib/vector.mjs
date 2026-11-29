// Pure geometry shared by scripts/build-neighborhoods.mjs and scripts/build-lines.mjs. No clock, no Math.random, no I/O:
// the same input always gives the same output, so a bake that uses these is replayable byte for byte.
//
// Pixel space: x east, y south, in pixels of the inner elevation grid (Web Mercator zoom 11), measured from the crop's
// north-west corner. The page's grid is `public/terrain/duluth.json`; the lon/lat to pixel maths is `src/geo.ts`, imported
// here so the vectors land on the same ground as the terrain.
import { createTerrainFrame, lonLatToGlobalPx } from '../../src/geo.ts';

/** Stored coordinates are integers of 1/QUANTUM pixel (1/8 pixel is about 6.5 m on the ground at Duluth). */
export const QUANTUM = 8;
const EARTH_RADIUS_KM = 6371.0088;

/** `(lon, lat) => [x, y]` in pixels (fractional) of the grid. */
export function gridProjector(grid) {
  return (lon, lat) => {
    const p = lonLatToGlobalPx(lon, lat, grid.zoom);
    return [p.x - grid.originPx.x, p.y - grid.originPx.y];
  };
}

/** Metres per pixel at the grid's centre latitude (the page uses the same figure for its world units). */
export function metresPerPixel(grid) {
  const frame = createTerrainFrame({
    zoom: grid.zoom,
    originPx: grid.originPx,
    width: grid.width,
    height: grid.height,
    bounds: { west: 0, east: 0, south: 0, north: 0 },
    waterLevelM: null,
  });
  return frame.kmPerPx * 1000;
}

// `+ 0` turns a rounded -0 into 0, so no stored coordinate is a negative zero.
export const quantise = (v) => Math.round(v * QUANTUM) + 0;
export const dequantise = (q) => q / QUANTUM;

/** Distance from point p to the segment a-b. */
export function distanceToSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Douglas-Peucker on an open polyline. Keeps both ends; ties go to the first farthest point, so the result is deterministic. */
export function simplifyPolyline(points, tol) {
  const n = points.length;
  if (n <= 2) return points.map((p) => [p[0], p[1]]);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop();
    let best = -1;
    let bestAt = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distanceToSegment(points[i], points[a], points[b]);
      if (d > best) {
        best = d;
        bestAt = i;
      }
    }
    if (best > tol) {
      keep[bestAt] = 1;
      stack.push([a, bestAt], [bestAt, b]);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push([points[i][0], points[i][1]]);
  return out;
}

/** Remove a repeated closing point, if the ring has one. */
export function openRing(ring) {
  const n = ring.length;
  if (n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1]) return ring.slice(0, n - 1);
  return ring.slice();
}

/**
 * Douglas-Peucker on a closed ring (no repeated closing point in or out). The ring is cut in two at the vertex farthest from
 * its first vertex, so the first vertex is always kept and neither half is degenerate.
 */
export function simplifyRing(ring, tol) {
  const r = openRing(ring);
  if (r.length <= 3) return r.map((p) => [p[0], p[1]]);
  let far = 1;
  let farD = -1;
  for (let i = 1; i < r.length; i++) {
    const d = Math.hypot(r[i][0] - r[0][0], r[i][1] - r[0][1]);
    if (d > farD) {
      farD = d;
      far = i;
    }
  }
  const first = simplifyPolyline(r.slice(0, far + 1), tol);
  const second = simplifyPolyline([...r.slice(far), r[0]], tol);
  return [...first, ...second.slice(1, -1)];
}

/** Signed area of a ring in the plane (positive when it runs clockwise on a y-south map). */
export function ringArea(ring) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/** Even-odd test over all rings (holes included); each ring is closed implicitly. */
export function pointInRings(x, y, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i];
      const b = ring[j];
      if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
  }
  return inside;
}

/** Distance from (x, y) to the nearest edge of any ring. */
export function distanceToRings(x, y, rings) {
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const d = distanceToSegment([x, y], ring[j], ring[i]);
      if (d < best) best = d;
    }
  }
  return best;
}

// ---- polylabel ----------------------------------------------------------------------------------------------------------

/** A binary heap that pops the greatest `max`; ties go to the smaller x, then the smaller y, so the order never depends on insertion order. */
class CellHeap {
  constructor() {
    this.items = [];
  }
  get length() {
    return this.items.length;
  }
  static before(a, b) {
    if (a.max !== b.max) return a.max > b.max;
    if (a.x !== b.x) return a.x < b.x;
    return a.y < b.y;
  }
  push(cell) {
    const items = this.items;
    items.push(cell);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!CellHeap.before(items[i], items[parent])) break;
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
  }
  pop() {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < items.length && CellHeap.before(items[l], items[m])) m = l;
        if (r < items.length && CellHeap.before(items[r], items[m])) m = r;
        if (m === i) break;
        [items[i], items[m]] = [items[m], items[i]];
        i = m;
      }
    }
    return top;
  }
}

function makeCell(x, y, h, rings) {
  const dist = distanceToRings(x, y, rings);
  const d = pointInRings(x, y, rings) ? dist : -dist;
  return { x, y, h, d, max: d + h * Math.SQRT2 };
}

function centroidCell(ring, rings) {
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    const f = a[0] * b[1] - b[0] * a[1];
    cx += (a[0] + b[0]) * f;
    cy += (a[1] + b[1]) * f;
    area += f * 3;
  }
  if (area === 0) return makeCell(ring[0][0], ring[0][1], 0, rings);
  return makeCell(cx / area, cy / area, 0, rings);
}

/**
 * The pole of inaccessibility: the point inside the polygon (outer ring first, then holes) that is farthest from its
 * outline. The standard grid-refinement search (the algorithm of Mapbox's polylabel), with a total order on the cell queue.
 * `precision` is in the units of the input. Returns `{ x, y, distance }`.
 */
export function polylabel(rings, precision = 1) {
  const outer = rings[0];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of outer) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const width = maxX - minX;
  const height = maxY - minY;
  const cellSize = Math.min(width, height);
  if (cellSize === 0) return { x: minX, y: minY, distance: 0 };
  let h = cellSize / 2;
  const queue = new CellHeap();
  for (let x = minX; x < maxX; x += cellSize) {
    for (let y = minY; y < maxY; y += cellSize) queue.push(makeCell(x + h, y + h, h, rings));
  }
  let best = centroidCell(outer, rings);
  const boxCell = makeCell(minX + width / 2, minY + height / 2, 0, rings);
  if (boxCell.d > best.d) best = boxCell;
  while (queue.length > 0) {
    const cell = queue.pop();
    if (cell.d > best.d) best = cell;
    if (cell.max - best.d <= precision) continue;
    h = cell.h / 2;
    queue.push(makeCell(cell.x - h, cell.y - h, h, rings));
    queue.push(makeCell(cell.x + h, cell.y - h, h, rings));
    queue.push(makeCell(cell.x - h, cell.y + h, h, rings));
    queue.push(makeCell(cell.x + h, cell.y + h, h, rings));
  }
  return { x: best.x, y: best.y, distance: best.d };
}

// ---- long axis ----------------------------------------------------------------------------------------------------------

/** An angle in degrees folded into the half-open range (-90, 90]: a line has no direction, and text must read left to right. */
export function normaliseAxisDeg(deg) {
  const a = ((deg % 180) + 180) % 180;
  return a > 90 ? a - 180 : a;
}

/** `n` points spaced evenly along the ring's outline, starting at its first vertex. */
export function resampleRing(ring, n) {
  const m = ring.length;
  const lens = [];
  let total = 0;
  for (let i = 0; i < m; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % m];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    lens.push(l);
    total += l;
  }
  const out = [];
  if (total === 0) return ring.map((p) => [p[0], p[1]]);
  let edge = 0;
  let edgeStart = 0;
  for (let k = 0; k < n; k++) {
    const target = (k * total) / n;
    while (edge < m - 1 && edgeStart + lens[edge] <= target) {
      edgeStart += lens[edge];
      edge++;
    }
    const a = ring[edge];
    const b = ring[(edge + 1) % m];
    const t = lens[edge] === 0 ? 0 : (target - edgeStart) / lens[edge];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

/**
 * Direction of the ring's long axis, from a principal-axis fit (the eigenvector of the covariance) of its outline resampled
 * evenly along its length. Degrees clockwise from east on a map whose y points south, in (-90, 90].
 */
export function principalAxisDeg(ring) {
  const pts = resampleRing(openRing(ring), 720);
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p[0];
    my += p[1];
  }
  mx /= pts.length;
  my /= pts.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of pts) {
    const dx = p[0] - mx;
    const dy = p[1] - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return normaliseAxisDeg((theta * 180) / Math.PI);
}

/** Distance from `from` along the unit direction (dx, dy) to the nearest ring edge, or 0 when nothing is hit. */
function rayHit(from, dx, dy, rings) {
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j];
      const ex = ring[i][0] - a[0];
      const ey = ring[i][1] - a[1];
      const denom = dx * ey - dy * ex;
      if (denom === 0) continue;
      const wx = a[0] - from[0];
      const wy = a[1] - from[1];
      const t = (wx * ey - wy * ex) / denom;
      const u = (wx * dy - wy * dx) / denom;
      if (t > 1e-12 && u >= 0 && u <= 1 && t < best) best = t;
    }
  }
  return Number.isFinite(best) ? best : 0;
}

/**
 * How much room the polygon gives through `anchor`: the length of the chord along the direction `angleDeg` (clockwise from east,
 * y south) and of the chord across it, each running from the anchor to the nearest edge on either side. Holes stop the chord.
 */
export function extentThrough(rings, anchor, angleDeg) {
  const a = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  return {
    along: rayHit(anchor, dx, dy, rings) + rayHit(anchor, -dx, -dy, rings),
    across: rayHit(anchor, -dy, dx, rings) + rayHit(anchor, dy, -dx, rings),
  };
}

/** Area on the sphere, km2, of a ring of [lon, lat] degrees (the Chamberlain-Duquette formula; the direction of the ring does not matter). */
export function sphericalRingAreaKm2(ring) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dLon = ((b[0] - a[0]) * Math.PI) / 180;
    s += dLon * (2 + Math.sin((a[1] * Math.PI) / 180) + Math.sin((b[1] * Math.PI) / 180));
  }
  return Math.abs((s * EARTH_RADIUS_KM * EARTH_RADIUS_KM) / 2);
}

// ---- lines --------------------------------------------------------------------------------------------------------------

/** Liang-Barsky: the part of segment a-b inside [0, w] x [0, h] as `{ t0, t1 }`, or null. */
function clipSegment(a, b, w, h) {
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const edges = [
    [-dx, a[0]],
    [dx, w - a[0]],
    [-dy, a[1]],
    [dy, h - a[1]],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  return { t0, t1 };
}

/** Cut a polyline to the rectangle [0, w] x [0, h]. Returns the pieces that lie inside, each with at least two distinct points. */
export function clipPolyline(points, w, h) {
  const pieces = [];
  let current = null;
  const close = () => {
    if (current && current.length >= 2) pieces.push(current);
    current = null;
  };
  const add = (p) => {
    const last = current[current.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) current.push(p);
  };
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const c = clipSegment(a, b, w, h);
    if (!c) {
      close();
      continue;
    }
    const pa = c.t0 === 0 ? [a[0], a[1]] : [a[0] + (b[0] - a[0]) * c.t0, a[1] + (b[1] - a[1]) * c.t0];
    const pb = c.t1 === 1 ? [b[0], b[1]] : [a[0] + (b[0] - a[0]) * c.t1, a[1] + (b[1] - a[1]) * c.t1];
    if (current === null || c.t0 > 0) {
      close();
      current = [];
      add(pa);
    }
    add(pb);
    if (c.t1 < 1) close();
  }
  close();
  return pieces;
}

/** Length of a polyline in the units of its points. */
export function polylineLength(points) {
  let s = 0;
  for (let i = 0; i + 1 < points.length; i++) s += Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
  return s;
}

/**
 * Join polylines that meet end to end. Two ends within `snap` of each other are joined only when no third end is also there
 * (at a junction of three or more lines nothing says which way the route runs on, so they stay apart). The result does not
 * depend on the order of the input: each line runs from its lexicographically smaller end, and the lines are sorted by first
 * point, then by length.
 */
export function mergeTouching(lines, snap) {
  return mergeTouchingWithMembers(lines, snap).map((m) => m.points);
}

/** Like {@link mergeTouching}, but each result also lists `members`: the indices of the input lines it was made from, in the order they run. */
export function mergeTouchingWithMembers(lines, snap) {
  const n = lines.length;
  const ends = [];
  for (let i = 0; i < n; i++) {
    const l = lines[i];
    ends.push(l[0], l[l.length - 1]);
  }
  // Group ends that lie within `snap` of one another (single linkage, found with a hash grid).
  const cellOf = (v) => Math.floor(v / snap);
  const grid = new Map();
  ends.forEach((p, id) => {
    const key = `${cellOf(p[0])},${cellOf(p[1])}`;
    const bucket = grid.get(key);
    if (bucket) bucket.push(id);
    else grid.set(key, [id]);
  });
  const parent = ends.map((_, id) => id);
  const find = (id) => {
    while (parent[id] !== id) {
      parent[id] = parent[parent[id]];
      id = parent[id];
    }
    return id;
  };
  ends.forEach((p, id) => {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const other of grid.get(`${cellOf(p[0]) + dx},${cellOf(p[1]) + dy}`) ?? []) {
          if (other > id && Math.hypot(ends[other][0] - p[0], ends[other][1] - p[1]) <= snap) {
            const a = find(id);
            const b = find(other);
            if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
          }
        }
      }
    }
  });
  const groups = new Map();
  ends.forEach((_, id) => {
    const root = find(id);
    const g = groups.get(root);
    if (g) g.push(id);
    else groups.set(root, [id]);
  });
  const partner = new Array(ends.length).fill(-1);
  for (const g of groups.values()) {
    if (g.length === 2 && g[0] >> 1 !== g[1] >> 1) {
      partner[g[0]] = g[1];
      partner[g[1]] = g[0];
    }
  }

  const used = new Uint8Array(n);
  const walk = (startId) => {
    const pts = [];
    const members = [];
    let id = startId; // the end we enter the line at
    for (;;) {
      const line = id >> 1;
      used[line] = 1;
      members.push(line);
      const seq = (id & 1) === 0 ? lines[line] : lines[line].slice().reverse();
      for (let k = pts.length === 0 ? 0 : 1; k < seq.length; k++) pts.push([seq[k][0], seq[k][1]]);
      const exit = id ^ 1;
      const next = partner[exit];
      if (next < 0 || used[next >> 1]) break;
      id = next;
    }
    return { points: pts, members };
  };
  const out = [];
  for (let i = 0; i < n; i++) {
    if (used[i]) continue;
    // Walk back to the head of the chain this line belongs to.
    let id = 2 * i;
    const seen = new Set([i]);
    while (partner[id] >= 0) {
      const back = partner[id] ^ 1;
      if (seen.has(back >> 1)) break;
      seen.add(back >> 1);
      id = back;
    }
    out.push(walk(id));
  }
  const canonical = out.map(({ points, members }) => {
    const a = points[0];
    const b = points[points.length - 1];
    const flip = b[0] < a[0] || (b[0] === a[0] && b[1] < a[1]);
    return flip ? { points: points.slice().reverse(), members: members.slice().reverse() } : { points, members };
  });
  canonical.sort((m, o) => {
    const p = m.points;
    const q = o.points;
    return p[0][0] - q[0][0] || p[0][1] - q[0][1] || q.length - p.length || p[p.length - 1][0] - q[q.length - 1][0] || p[p.length - 1][1] - q[q.length - 1][1];
  });
  return canonical;
}
