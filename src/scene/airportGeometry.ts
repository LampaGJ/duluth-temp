/**
 * The airport ground as plain arrays (pure; no three objects except the triangulator): runways, taxiways and aprons, in world km
 * (x east, z south, y up, before the terrain group's vertical exaggeration), ready for one draw call.
 *
 * - Aprons are cut to the triangles of the drawn terrain mesh (`buildTerrainGeometries`: each cell split from its south-west to its
 *   north-east corner), so each piece lies in one flat triangle and every vertex sits exactly on the surface, lifted by APRON_LIFT_M.
 * - A runway is flat in life, but the 52 m terrain puts bumps under it. Its height follows `upperProfile` of the ground along its
 *   length: smooth, and never under the ground sampled across its width, so it reads as a strip and nothing pokes through it. Where
 *   that leaves it above a dip, a shoulder slopes from its edge down to the ground SHOULDER_M out, so the strip never floats.
 * - Taxiways are ribbons draped on the ground, sampled wherever their centre line crosses a mesh edge.
 * - Banks: where pavement stands over ground the page paints as water (Sky Harbor lies on a sand bar the 52 m grid reads as lake along
 *   its harbor edge, `airportPad.ts`), a sand bank slopes from the pavement down to the water, so the strip sits on land. A runway's
 *   shoulder reaches farther and takes the sand colour on its wet side; a taxiway or apron gets a `KIND_BANK` strip. Pavement over dry
 *   ground gets neither, and every vertex stays on the layout the dry airports always had.
 *
 * Every vertex carries what the shader needs: its kind, its position along and across its feature in metres, and for runways the
 * length, half width and the two painted numbers. Lifts are metres above the drawn ground, taken by the vertical exaggeration like
 * the ground, and ordered apron < taxiway < runway so the three never fight for depth; the road ribbons sit higher still
 * (`ribbonLiftM` in `lines.ts`).
 */

import { ShapeUtils, Vector2 } from 'three';
import type { AirportsJson } from './airportData';
import { BANK_PROBES_M, bankReachM, isPaintedWater, offsetRing, paintedGroundM, smoothShares } from './airportPad';
import { densifyOnMesh, meshSurfaceM, tangentAt, type MeshGrid } from './lines';

export type P2 = [number, number];

export const KIND_APRON = 0;
export const KIND_TAXIWAY = 1;
export const KIND_RUNWAY_ASPHALT = 2;
export const KIND_RUNWAY_CONCRETE = 3;
export const KIND_SHOULDER = 4;
/** A strip of sand beside a taxiway or apron that stands over ground painted as water. */
export const KIND_BANK = 5;

export const APRON_LIFT_M = 0.35;
export const TAXIWAY_LIFT_M = 0.6;
export const RUNWAY_LIFT_M = 0.9;
export const SHOULDER_LIFT_M = 0.25;
/** Width of the shoulder that carries a raised runway edge down to the ground, m. */
export const SHOULDER_M = 14;
/** The runway profile is sampled this often (m) and smoothed over this window (m). */
export const PROFILE_STEP_M = 10;
export const PROFILE_WINDOW_M = 240;
/** A runway stays at least this far (m) above the water level (Sky Harbor's strip lies on a sand bar a few metres above the lake). */
export const RUNWAY_OVER_WATER_M = 1.5;

/** Signed area of a polygon (positive when it turns counter-clockwise with y up). */
export function polygonArea(p: readonly P2[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i] as P2;
    const b = p[(i + 1) % p.length] as P2;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/** Sutherland-Hodgman: the part of `subject` inside the convex polygon `clip` (either turning). Empty when they do not overlap. */
export function clipConvex(subject: readonly P2[], clip: readonly P2[]): P2[] {
  const sign = polygonArea(clip) >= 0 ? 1 : -1;
  let out: P2[] = subject.map((p) => [p[0], p[1]]);
  for (let e = 0; e < clip.length && out.length > 0; e++) {
    const a = clip[e] as P2;
    const b = clip[(e + 1) % clip.length] as P2;
    const side = (p: P2) => sign * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const p = input[i] as P2;
      const q = input[(i + 1) % input.length] as P2;
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) out.push(p);
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
  }
  return out.length >= 3 ? out : [];
}

/**
 * A smooth upper envelope of `g` (samples `stepM` apart): the running maximum over `windowM`, then the running mean over half that.
 * Every output is at least its sample, because each value in the mean's window is a maximum over a window that holds the sample.
 */
export function upperProfile(g: readonly number[], stepM: number, windowM: number): number[] {
  const n = g.length;
  const r1 = Math.max(0, Math.round(windowM / 2 / stepM));
  const r2 = Math.min(r1, Math.max(0, Math.round(windowM / 4 / stepM)));
  const dil = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let m = -Infinity;
    for (let k = Math.max(0, i - r1); k <= Math.min(n - 1, i + r1); k++) m = Math.max(m, g[k] as number);
    dil[i] = m;
  }
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, i - r2); k <= Math.min(n - 1, i + r2); k++) {
      s += dil[k] as number;
      c++;
    }
    out[i] = s / c;
  }
  return out;
}

/** The frame of a footprint's minimum-area bounding rectangle: centre, unit long axis (ux, uy), length along it and depth across. */
export interface RectFrame {
  cx: number;
  cy: number;
  ux: number;
  uy: number;
  length: number;
  depth: number;
}

function hull(points: readonly P2[]): P2[] {
  const pts = points.map((p) => [p[0], p[1]] as P2).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: P2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2] as P2, lower[lower.length - 1] as P2, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: P2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i] as P2;
    while (upper.length >= 2 && cross(upper[upper.length - 2] as P2, upper[upper.length - 1] as P2, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/** The minimum-area rectangle over the convex hull, tried flush with each hull edge (the first of equal areas wins). */
export function rectFrame(points: readonly P2[]): RectFrame {
  const h = hull(points);
  let best: (RectFrame & { area: number }) | null = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i] as P2;
    const b = h[(i + 1) % h.length] as P2;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len === 0) continue;
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const p of h) {
      const u = p[0] * ux + p[1] * uy;
      const v = -p[0] * uy + p[1] * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (best && area >= best.area * (1 - 1e-12)) continue;
    const mu = (minU + maxU) / 2;
    const mv = (minV + maxV) / 2;
    const cx = mu * ux - mv * uy;
    const cy = mu * uy + mv * ux;
    const du = maxU - minU;
    const dv = maxV - minV;
    best = du >= dv ? { cx, cy, ux, uy, length: du, depth: dv, area } : { cx, cy, ux: -uy, uy: ux, length: dv, depth: du, area };
  }
  if (!best) return { cx: points[0]?.[0] ?? 0, cy: points[0]?.[1] ?? 0, ux: 1, uy: 0, length: 0, depth: 0 };
  const { cx, cy, ux, uy, length, depth } = best;
  return { cx, cy, ux, uy, length, depth };
}

/** Triangles (index triples) of a simple polygon, either turning. */
export function triangulate(p: readonly P2[]): [number, number, number][] {
  if (p.length < 3) return [];
  const contour = p.map((q) => new Vector2(q[0], q[1]));
  return ShapeUtils.triangulateShape(contour, []) as [number, number, number][];
}

/** Interleaved arrays of the ground mesh. */
export interface GroundArrays {
  position: Float32Array;
  /** Unit direction a vertex moves when a far ribbon is widened to its least pixel width (0 for aprons). */
  side: Float32Array;
  /** Half width close up, km (0 for aprons). */
  half: Float32Array;
  /** Metres along and across the feature (aprons: metres east and south of the map centre). */
  uv: Float32Array;
  kind: Float32Array;
  /**
   * Runways: length m, half width m, the number at the first end, the number at the last (0: none). A runway shoulder carries its sand
   * share (0 grass, 1 sand) in the third value instead of a number. Taxiways: 0, half width m, 0, 0. Zero on aprons and banks.
   */
  runway: Float32Array;
  index: Uint32Array;
}

class GroundSink {
  readonly pos: number[] = [];
  readonly side: number[] = [];
  readonly half: number[] = [];
  readonly uv: number[] = [];
  readonly kind: number[] = [];
  readonly rwy: number[] = [];
  readonly index: number[] = [];
  get count(): number {
    return this.kind.length;
  }
  vertex(x: number, yKm: number, z: number, kind: number, u: number, v: number, sx = 0, sz = 0, halfKm = 0, rwy: readonly number[] = [0, 0, 0, 0]): number {
    this.pos.push(x, yKm, z);
    this.side.push(sx, sz);
    this.half.push(halfKm);
    this.uv.push(u, v);
    this.kind.push(kind);
    this.rwy.push(rwy[0] as number, rwy[1] as number, rwy[2] as number, rwy[3] as number);
    return this.count - 1;
  }
  quad(a: number, b: number, c: number, d: number): void {
    this.index.push(a, b, c, a, c, d);
  }
  finish(): GroundArrays {
    return {
      position: new Float32Array(this.pos),
      side: new Float32Array(this.side),
      half: new Float32Array(this.half),
      uv: new Float32Array(this.uv),
      kind: new Float32Array(this.kind),
      runway: new Float32Array(this.rwy),
      index: new Uint32Array(this.index),
    };
  }
}

/**
 * Build the ground of every airport in `data` on the drawn terrain `mesh` (`heights` in metres per grid pixel). `waterM` is the
 * water level, m.
 */
export function buildGround(data: Pick<AirportsJson, 'runways' | 'taxiways' | 'aprons'>, mesh: MeshGrid, heights: ArrayLike<number>, waterM: number): GroundArrays {
  const { width: W, height: H, step, kmPerPx: k } = mesh;
  const Q = 64;
  const sink = new GroundSink();
  const surfaceM = (x: number, z: number) => meshSurfaceM(heights, W, H, step, x / k + W / 2, z / k + H / 2);
  // Whether the page paints the ground at a world point as water (the texture reads the full 52 m grid, not the drawn mesh).
  const wetAt = (x: number, z: number) => isPaintedWater(paintedGroundM(heights, W, H, x / k + W / 2, z / k + H / 2), waterM);
  // The share (0..1) of the probes `BANK_PROBES_M` past an edge point, going out along (ox, oz), that lie over water.
  const wetShare = (x: number, z: number, ox: number, oz: number): number => {
    let n = 0;
    for (const d of BANK_PROBES_M) if (wetAt(x + (ox * d) / 1000, z + (oz * d) / 1000)) n++;
    return n / BANK_PROBES_M.length;
  };
  const bankLowM = waterM + SHOULDER_LIFT_M;
  const world = (flat: readonly number[]): P2[] => {
    const out: P2[] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) out.push([((flat[i] as number) / Q - W / 2) * k, ((flat[i + 1] as number) / Q - H / 2) * k]);
    return out;
  };

  // ---- aprons: cut to the mesh triangles, each vertex on the surface.
  for (const apron of data.aprons) {
    // In mesh index space: vertex i of the grid stands at pixel coordinate i + 0.5.
    const ring = world(apron.ring).map(([x, z]) => [x / k + W / 2 - 0.5, z / k + H / 2 - 0.5] as P2);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of ring) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const cells = (lo: number, hi: number, n: number): [number, number][] => {
      const out: [number, number][] = [];
      for (let i0 = Math.max(0, Math.floor(lo / step) * step); i0 < Math.min(hi, n - 1); i0 += step) out.push([i0, Math.min(i0 + step, n - 1)]);
      return out;
    };
    for (const [j0, j1] of cells(minY, maxY, H)) {
      for (const [i0, i1] of cells(minX, maxX, W)) {
        const nw: P2 = [i0, j0];
        const ne: P2 = [i1, j0];
        const sw: P2 = [i0, j1];
        const se: P2 = [i1, j1];
        for (const tri of [
          [nw, ne, sw],
          [se, sw, ne],
        ] as P2[][]) {
          const piece = clipConvex(ring, tri);
          if (piece.length < 3 || Math.abs(polygonArea(piece)) < 1e-9) continue;
          const ids = piece.map(([ix, iy]) => {
            const x = (ix + 0.5 - W / 2) * k;
            const z = (iy + 0.5 - H / 2) * k;
            const y = (meshSurfaceM(heights, W, H, step, ix + 0.5, iy + 0.5) + APRON_LIFT_M) / 1000;
            return sink.vertex(x, y, z, KIND_APRON, x * 1000, z * 1000);
          });
          for (const [a, b, c] of triangulate(piece)) sink.index.push(ids[a] as number, ids[b] as number, ids[c] as number);
        }
      }
    }

    // A sand bank along the part of the edge that stands over ground painted as water.
    const edge = world(apron.ring);
    // The corner's outward direction: a ring moved out by 1 m (0.001 km), divided by that distance.
    const outward = offsetRing(edge, 0.001);
    const share = edge.map(([x, z], i) => wetShare(x, z, ((outward[i] as P2)[0] - x) / 0.001, ((outward[i] as P2)[1] - z) / 0.001));
    if (share.some((s) => s > 0)) {
      const top = edge.map(([x, z]) => surfaceM(x, z) + APRON_LIFT_M);
      const reach = share.map((s, i) => (s * bankReachM((top[i] as number) - bankLowM)) / 1000);
      const outer = offsetRing(edge, reach);
      const inner = edge.map(([x, z], i) => sink.vertex(x, (top[i] as number) / 1000, z, KIND_BANK, x * 1000, z * 1000));
      const far = outer.map(([x, z], i) => sink.vertex(x, Math.min(top[i] as number, surfaceM(x, z) + SHOULDER_LIFT_M) / 1000, z, KIND_BANK, x * 1000, z * 1000));
      for (let i = 0; i < edge.length; i++) {
        const j = (i + 1) % edge.length;
        if ((share[i] as number) > 0 || (share[j] as number) > 0) sink.quad(inner[i] as number, inner[j] as number, far[j] as number, far[i] as number);
      }
    }
  }

  // ---- taxiways: ribbons sampled on the mesh, a little past each end so junctions close.
  for (const t of data.taxiways) {
    const pts = world(t.points);
    const halfKm = t.widthM / 2000;
    const first = pts[0] as P2;
    const second = pts[1] as P2;
    const last = pts[pts.length - 1] as P2;
    const before = pts[pts.length - 2] as P2;
    const ext = (a: P2, b: P2): P2 => {
      const l = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
      return [a[0] + ((a[0] - b[0]) / l) * halfKm * 0.8, a[1] + ((a[1] - b[1]) / l) * halfKm * 0.8];
    };
    const line = [ext(first, second), ...pts.slice(1, -1), ext(last, before)];
    const p = densifyOnMesh({ x: line.map((q) => q[0]), z: line.map((q) => q[1]) }, mesh);
    const n = p.x.length;
    if (n < 2) continue;
    const start = sink.count;
    // Per station: where the right and left edges stand and how high the ribbon is, kept for the bank beside a wet stretch.
    const edges: { cx: number; cz: number; nx: number; nz: number; h: number; miter: number; topM: number }[] = [];
    for (let i = 0; i < n; i++) {
      const [tx, tz] = tangentAt(p, i);
      const nx = tz;
      const nz = -tx;
      let miter = 1;
      if (i > 0 && i < n - 1) {
        const dx = (p.x[i + 1] as number) - (p.x[i] as number);
        const dz = (p.z[i + 1] as number) - (p.z[i] as number);
        const l = Math.hypot(dx, dz) || 1;
        miter = 1 / Math.max(0.5, nx * (dz / l) + nz * (-dx / l));
      }
      const cx = p.x[i] as number;
      const cz = p.z[i] as number;
      const h = halfKm * miter;
      const yM = Math.max(surfaceM(cx, cz), surfaceM(cx - nx * h, cz - nz * h), surfaceM(cx + nx * h, cz + nz * h));
      edges.push({ cx, cz, nx, nz, h, miter, topM: yM + TAXIWAY_LIFT_M });
      for (const s of [-1, 1]) {
        // s = +1 is the right of the direction of travel (x east, z south): the left normal is (nx, nz).
        sink.vertex(cx - s * nx * h, (yM + TAXIWAY_LIFT_M) / 1000, cz - s * nz * h, KIND_TAXIWAY, (p.d[i] as number) * 1000, (s * t.widthM) / 2, -s * nx * miter, -s * nz * miter, halfKm, [
          0,
          t.widthM / 2,
          0,
          0,
        ]);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const a = start + i * 2;
      sink.index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }

    // A sand bank on each side of a stretch that stands over ground painted as water.
    const bankShare = ([-1, 1] as const).map((s) =>
      smoothShares(
        edges.map((e) => wetShare(e.cx - s * e.nx * e.h, e.cz - s * e.nz * e.h, -s * e.nx, -s * e.nz)),
        1,
      ),
    );
    ([-1, 1] as const).forEach((s, side) => {
      const share = bankShare[side] as number[];
      if (!share.some((v) => v > 0)) return;
      const rows = edges.map((e, i) => {
        const reachKm = (((share[i] as number) * bankReachM(e.topM - bankLowM)) / 1000) * e.miter;
        const ex = e.cx - s * e.nx * e.h;
        const ez = e.cz - s * e.nz * e.h;
        const fx = ex - s * e.nx * reachKm;
        const fz = ez - s * e.nz * reachKm;
        return [
          sink.vertex(ex, e.topM / 1000, ez, KIND_BANK, ex * 1000, ez * 1000),
          sink.vertex(fx, Math.min(e.topM, surfaceM(fx, fz) + SHOULDER_LIFT_M) / 1000, fz, KIND_BANK, fx * 1000, fz * 1000),
        ] as const;
      });
      for (let i = 0; i < n - 1; i++) {
        if ((share[i] as number) <= 0 && (share[i + 1] as number) <= 0) continue;
        const [a0, a1] = rows[i] as readonly [number, number];
        const [b0, b1] = rows[i + 1] as readonly [number, number];
        sink.quad(a0, b0, b1, a1);
      }
    });
  }

  // ---- runways: a smooth profile that never dips under the ground, with sloping shoulders.
  for (const r of data.runways) {
    const [A, B] = world(r.points) as [P2, P2];
    const Lkm = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (!(Lkm > 0)) continue;
    const tx = (B[0] - A[0]) / Lkm;
    const tz = (B[1] - A[1]) / Lkm;
    // The right of the direction from the first end to the last.
    const rx = -tz;
    const rz = tx;
    const hKm = r.widthM / 2000;
    const Lm = Lkm * 1000;
    const at = (uKm: number, vKm: number): P2 => [A[0] + tx * uKm + rx * vKm, A[1] + tz * uKm + rz * vKm];
    const nS = Math.max(1, Math.ceil(Lm / PROFILE_STEP_M));
    const g: number[] = [];
    for (let i = 0; i <= nS; i++) {
      const u = (Lkm * i) / nS;
      let m = -Infinity;
      for (const v of [-hKm, -hKm / 2, 0, hKm / 2, hKm]) {
        const [x, z] = at(u, v);
        m = Math.max(m, surfaceM(x, z));
      }
      g.push(m);
    }
    const prof = upperProfile(g, Lm / nS, PROFILE_WINDOW_M).map((y) => Math.max(y, waterM + RUNWAY_OVER_WATER_M));
    const kind = r.surface === 'concrete' ? KIND_RUNWAY_CONCRETE : KIND_RUNWAY_ASPHALT;
    const rwy = [Lm, r.widthM / 2, r.ends[0], r.ends[1]];
    // On a side whose ground is painted as water the shoulder becomes a sand bank: it reaches out until it comes down to the water,
    // and its sand share (third value of `rwy`) tells the shader to colour it sand rather than grass.
    const sideShare = ([-1, 1] as const).map((s) => {
      const raw: number[] = [];
      for (let i = 0; i <= nS; i++) {
        const [ex, ez] = at((Lkm * i) / nS, s * hKm);
        raw.push(wetShare(ex, ez, s * rx, s * rz));
      }
      return smoothShares(raw, 2);
    });
    const [leftShare, rightShare] = sideShare as [number[], number[]];
    const start = sink.count;
    for (let i = 0; i <= nS; i++) {
      const u = (Lkm * i) / nS;
      const topM = (prof[i] as number) + RUNWAY_LIFT_M;
      const top = topM / 1000;
      const uM = u * 1000;
      const lShare = leftShare[i] as number;
      const rShare = rightShare[i] as number;
      const lReachM = SHOULDER_M + lShare * Math.max(0, bankReachM(topM - bankLowM) - SHOULDER_M);
      const rReachM = SHOULDER_M + rShare * Math.max(0, bankReachM(topM - bankLowM) - SHOULDER_M);
      const lRwy = [Lm, r.widthM / 2, lShare, 0];
      const rRwy = [Lm, r.widthM / 2, rShare, 0];
      // Six vertices a station: shoulder out, edge (shoulder), edge (runway) on the left, then the same mirrored on the right.
      const [lox, loz] = at(u, -hKm - lReachM / 1000);
      const [lx, lz] = at(u, -hKm);
      const [rxp, rzp] = at(u, hKm);
      const [rox, roz] = at(u, hKm + rReachM / 1000);
      sink.vertex(lox, Math.min(top, (surfaceM(lox, loz) + SHOULDER_LIFT_M) / 1000), loz, KIND_SHOULDER, uM, -r.widthM / 2 - lReachM, -rx, -rz, hKm, lRwy);
      sink.vertex(lx, top, lz, KIND_SHOULDER, uM, -r.widthM / 2, -rx, -rz, hKm, lRwy);
      sink.vertex(lx, top, lz, kind, uM, -r.widthM / 2, -rx, -rz, hKm, rwy);
      sink.vertex(rxp, top, rzp, kind, uM, r.widthM / 2, rx, rz, hKm, rwy);
      sink.vertex(rxp, top, rzp, KIND_SHOULDER, uM, r.widthM / 2, rx, rz, hKm, rRwy);
      sink.vertex(rox, Math.min(top, (surfaceM(rox, roz) + SHOULDER_LIFT_M) / 1000), roz, KIND_SHOULDER, uM, r.widthM / 2 + rReachM, rx, rz, hKm, rRwy);
    }
    for (let i = 0; i < nS; i++) {
      const a = start + i * 6;
      const b = a + 6;
      sink.quad(a, b, b + 1, a + 1);
      sink.quad(a + 2, b + 2, b + 3, a + 3);
      sink.quad(a + 4, b + 4, b + 5, a + 5);
    }
  }
  return sink.finish();
}
