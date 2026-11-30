/**
 * Highways and railroads draped on the ground, and the generic bridges that carry them over water: the pure part. Everything is
 * in world km (x east, z south, y up, unexaggerated), like the terrain mesh. `lineLayer.ts` turns the arrays into three.js meshes.
 *
 * - `densifyOnMesh` breaks a line at every row, column and diagonal of the drawn terrain mesh, so between two samples a ribbon lies
 *   in one flat triangle and every sample sits exactly on the drawn surface (`meshSurfaceM`): no chord cuts through a hill.
 * - `dedupeLines` drops the lower-class copy of a stretch two routes share (US 2 on US 53), merges two carriageways of one road that
 *   lie within a ribbon width into one wider ribbon between them, and thins parallel yard tracks so ribbons do not overlap.
 * - `makeDeckIndex` answers "does a raised bridge deck take over here?", so a ribbon stops where a deck rises and never lies on the
 *   water under it. The baked `water` flag alone is not used: on rail it mostly marks low shore ground, not bridges.
 * - `genericDeckProfile` and `pierStations` shape a plain bridge: a smooth rise from the abutments to a clearance that grows with
 *   length, and piers at a regular spacing.
 */

/** Line kinds, in drawing priority: a ribbon of a lower kind wins a shared stretch. */
export const KIND_INTERSTATE = 0;
export const KIND_US = 1;
export const KIND_STATE = 2;
export const KIND_RAIL = 3;
/** A local street (Lake Avenue to the Aerial Lift Bridge): drawn as a road, below every route in priority. */
export const KIND_STREET = 4;
export const ROAD_CLASS_KIND = { interstate: KIND_INTERSTATE, us: KIND_US, state: KIND_STATE, street: KIND_STREET } as const;

/**
 * Half the ribbon width close up, km, by kind. Wider than life so a road reads (a real four-lane interstate is about 25 m), but
 * capped near the real width times about 1.3, so a road is not a runway when zoomed in.
 */
export const HALF_KM: readonly number[] = [0.019, 0.0125, 0.0095, 0.006, 0.0075];
/** Least on-screen width, pixels, by kind; the vertex shader widens a far ribbon to this, so it never flickers away. */
export const MIN_PX: readonly number[] = [5.4, 3.0, 2.2, 2.0, 1.6];

/**
 * Road colours by kind (linear-ish 0..1 RGB, as the shader mixes them): the casing, the road colour when the ribbon is a few pixels
 * wide (`far`, what the start views see) and when it is wide on screen (`near`, a calmer tone so a close road is not a cartoon
 * stripe). The interstate is warm amber in a near-black casing, so I-35 reads over the pale neighborhood fills, water and forest;
 * the US routes are a pale warm tone and the state routes a pale grey, each a step quieter.
 */
export const ROAD_STYLE: readonly { casing: readonly [number, number, number]; far: readonly [number, number, number]; near: readonly [number, number, number] }[] = [
  { casing: [0.1, 0.07, 0.05], far: [1.0, 0.66, 0.2], near: [0.9, 0.76, 0.55] },
  { casing: [0.2, 0.18, 0.16], far: [0.98, 0.88, 0.62], near: [0.86, 0.83, 0.76] },
  { casing: [0.24, 0.23, 0.22], far: [0.86, 0.85, 0.8], near: [0.8, 0.79, 0.75] },
];
/** A local street: a pale ribbon with a soft grey casing, a step under the state routes. */
export const STREET_STYLE = { casing: [0.36, 0.35, 0.34], far: [0.84, 0.83, 0.8], near: [0.8, 0.79, 0.77] } as const;

/** A road's lift above the drawn surface, metres (before the exaggeration): higher classes lie on top where ribbons cross. */
export function ribbonLiftM(kind: number, lineIndex: number): number {
  const base = kind === KIND_RAIL ? 1.2 : kind === KIND_STREET ? 1.6 : 2.0 + (KIND_STATE - kind) * 0.4;
  // A small per-line step gives overlapping ribbons of one kind a fixed order instead of a depth fight.
  return base + (lineIndex % 4) * 0.15;
}

// ---- coordinates and the drawn surface ------------------------------------------------------------------

/** World km of a baked flat `[x0, y0, ...]` line in eighths of an inner-grid pixel. */
export function quantaToWorld(points: readonly number[], width: number, height: number, kmPerPx: number): { x: number[]; z: number[] } {
  const x: number[] = [];
  const z: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    x.push(((points[i] as number) / 8 - width / 2) * kmPerPx);
    z.push(((points[i + 1] as number) / 8 - height / 2) * kmPerPx);
  }
  return { x, z };
}

export interface Polyline {
  x: number[];
  z: number[];
  /** Distance along the line from its first point, km; strictly rising. */
  d: number[];
}

/** A polyline with its running distance; repeated points are dropped. */
export function polylineFrom(x: readonly number[], z: readonly number[]): Polyline {
  const out: Polyline = { x: [], z: [], d: [] };
  for (let i = 0; i < x.length; i++) {
    const px = x[i] as number;
    const pz = z[i] as number;
    const n = out.x.length;
    if (n === 0) {
      out.x.push(px);
      out.z.push(pz);
      out.d.push(0);
      continue;
    }
    const step = Math.hypot(px - (out.x[n - 1] as number), pz - (out.z[n - 1] as number));
    if (step < 1e-9) continue;
    out.x.push(px);
    out.z.push(pz);
    out.d.push((out.d[n - 1] as number) + step);
  }
  return out;
}

/** The drawn terrain mesh: grid size, the sample step of its vertices, and the cell size. */
export interface MeshGrid {
  width: number;
  height: number;
  step: number;
  kmPerPx: number;
}

/** The mesh cell along one axis that holds grid coordinate `c`: its two vertex samples and the fraction across. */
function cellAxis(c: number, n: number, step: number): [number, number, number] {
  const f = Math.min(Math.max(c, 0), n - 1);
  let i0 = Math.floor(f / step) * step;
  if (i0 >= n - 1) i0 = Math.max(0, n - 1 - ((n - 1) % step || step));
  const i1 = Math.min(i0 + step, n - 1);
  return [i0, i1, i1 > i0 ? (f - i0) / (i1 - i0) : 0];
}

/**
 * Height, metres, of the drawn terrain surface at grid position (u, v) in pixels from the north-west corner: the mesh triangle under
 * the point (each cell is split from its south-west to its north-east corner, `buildTerrainGeometries`), not a bilinear blend.
 */
export function meshSurfaceM(heights: ArrayLike<number>, width: number, height: number, step: number, u: number, v: number): number {
  const [i0, i1, tx] = cellAxis(u - 0.5, width, step);
  const [j0, j1, ty] = cellAxis(v - 0.5, height, step);
  const h = (i: number, j: number) => heights[j * width + i] ?? 0;
  const nw = h(i0, j0);
  const ne = h(i1, j0);
  const sw = h(i0, j1);
  const se = h(i1, j1);
  if (tx + ty <= 1) return nw + tx * (ne - nw) + ty * (sw - nw);
  return se + (1 - tx) * (sw - se) + (1 - ty) * (ne - se);
}

/** Ground height in km at a world point, on the drawn mesh. */
export function makeGroundKm(heights: ArrayLike<number>, mesh: MeshGrid): (x: number, z: number) => number {
  const { width, height, step, kmPerPx } = mesh;
  return (x, z) => meshSurfaceM(heights, width, height, step, x / kmPerPx + width / 2, z / kmPerPx + height / 2) / 1000;
}

/** Fractions in (0, 1) where `a + (b - a) t` crosses a multiple of `step`. */
function crossings(a: number, b: number, step: number, out: number[]): void {
  if (Math.abs(b - a) < 1e-12) return;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  for (let k = Math.floor(lo / step) + 1; k * step < hi; k++) out.push((k * step - a) / (b - a));
}

/**
 * The line with a sample added wherever it crosses a row, column or diagonal of the drawn mesh, so the straight piece between two
 * samples lies in one triangle.
 */
export function densifyOnMesh(line: { x: readonly number[]; z: readonly number[] }, mesh: MeshGrid): Polyline {
  const { width, height, step, kmPerPx } = mesh;
  const cx = (x: number) => x / kmPerPx + width / 2 - 0.5;
  const cz = (z: number) => z / kmPerPx + height / 2 - 0.5;
  const xs: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i + 1 < line.x.length; i++) {
    const x0 = line.x[i] as number;
    const z0 = line.z[i] as number;
    const x1 = line.x[i + 1] as number;
    const z1 = line.z[i + 1] as number;
    xs.push(x0);
    zs.push(z0);
    const ts: number[] = [];
    const a = cx(x0);
    const b = cx(x1);
    const c = cz(z0);
    const d = cz(z1);
    crossings(a, b, step, ts);
    crossings(c, d, step, ts);
    crossings(a + c, b + d, step, ts);
    ts.sort((p, q) => p - q);
    let last = 0;
    for (const t of ts) {
      if (t - last < 1e-7 || t > 1 - 1e-7) continue;
      xs.push(x0 + (x1 - x0) * t);
      zs.push(z0 + (z1 - z0) * t);
      last = t;
    }
  }
  xs.push(line.x[line.x.length - 1] as number);
  zs.push(line.z[line.z.length - 1] as number);
  return polylineFrom(xs, zs);
}

/** The line resampled so no step is longer than `maxKm` (the original points kept). */
export function densifyEvery(line: { x: readonly number[]; z: readonly number[] }, maxKm: number): Polyline {
  const xs: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i + 1 < line.x.length; i++) {
    const x0 = line.x[i] as number;
    const z0 = line.z[i] as number;
    const x1 = line.x[i + 1] as number;
    const z1 = line.z[i + 1] as number;
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / maxKm));
    for (let k = 0; k < n; k++) {
      xs.push(x0 + ((x1 - x0) * k) / n);
      zs.push(z0 + ((z1 - z0) * k) / n);
    }
  }
  xs.push(line.x[line.x.length - 1] as number);
  zs.push(line.z[line.z.length - 1] as number);
  return polylineFrom(xs, zs);
}

/** Unit direction of a polyline at sample i (the mean of the two segment directions inside). */
export function tangentAt(p: { x: readonly number[]; z: readonly number[] }, i: number): [number, number] {
  const n = p.x.length;
  const seg = (j: number): [number, number] => {
    const dx = (p.x[j + 1] as number) - (p.x[j] as number);
    const dz = (p.z[j + 1] as number) - (p.z[j] as number);
    const l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  };
  if (n < 2) return [1, 0];
  if (i <= 0) return seg(0);
  if (i >= n - 1) return seg(n - 2);
  const a = seg(i - 1);
  const b = seg(i);
  const tx = a[0] + b[0];
  const tz = a[1] + b[1];
  const l = Math.hypot(tx, tz);
  return l < 1e-9 ? b : [tx / l, tz / l];
}

// ---- spatial index of segments -------------------------------------------------------------------------

const CELL_KM = 0.05;
const cellKey = (ix: number, iz: number) => (ix + 60000) * 120000 + (iz + 60000);

interface Seg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** Owner and the segment's first sample. */
  owner: number;
  j: number;
}

class SegmentIndex {
  private readonly cells = new Map<number, Seg[]>();
  constructor(private readonly reach: number) {}

  add(s: Seg): void {
    const r = this.reach;
    const x0 = Math.floor((Math.min(s.ax, s.bx) - r) / CELL_KM);
    const x1 = Math.floor((Math.max(s.ax, s.bx) + r) / CELL_KM);
    const z0 = Math.floor((Math.min(s.az, s.bz) - r) / CELL_KM);
    const z1 = Math.floor((Math.max(s.az, s.bz) + r) / CELL_KM);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const k = cellKey(ix, iz);
        const list = this.cells.get(k);
        if (list) list.push(s);
        else this.cells.set(k, [s]);
      }
    }
  }

  /** Segments whose padded box covers the point's cell (a superset of those within `reach`). */
  near(x: number, z: number): readonly Seg[] {
    return this.cells.get(cellKey(Math.floor(x / CELL_KM), Math.floor(z / CELL_KM))) ?? [];
  }
}

/** Distance from (x, z) to a segment, the fraction along it of the nearest point, and the segment's unit direction. */
function toSegment(x: number, z: number, s: Seg): { d: number; t: number; raw: number; ux: number; uz: number; px: number; pz: number } {
  const dx = s.bx - s.ax;
  const dz = s.bz - s.az;
  const l2 = dx * dx + dz * dz || 1e-18;
  const raw = ((x - s.ax) * dx + (z - s.az) * dz) / l2;
  const t = Math.min(1, Math.max(0, raw));
  const px = s.ax + dx * t;
  const pz = s.az + dz * t;
  const l = Math.sqrt(l2);
  return { d: Math.hypot(x - px, z - pz), t, raw, ux: dx / l, uz: dz / l, px, pz };
}

/** |cos| of the angle between two lines at or above which they count as running alongside each other. */
export const PARALLEL_COS = 0.85;

// ---- shared stretches and carriageways ------------------------------------------------------------------

/** Two road lines this close (km) and parallel are one stretch shared by two routes. */
export const SHARED_ROAD_KM = 0.025;

export interface LineSamples extends Polyline {
  kind: number;
  /** Order inside the kind: lower wins. */
  priority: number;
  /** The road's route ("I-35"); null for rail. */
  ref: string | null;
  /** Half width per sample, km. */
  half: number[];
  /** Whether each sample is drawn. */
  keep: boolean[];
  /** Shift of each sample toward a merged carriageway, km. */
  ox: number[];
  oz: number[];
}

export function sampleLine(p: Polyline, kind: number, priority: number, ref: string | null): LineSamples {
  const n = p.x.length;
  return {
    ...p,
    kind,
    priority,
    ref,
    half: new Array<number>(n).fill(HALF_KM[kind] as number),
    keep: new Array<boolean>(n).fill(true),
    ox: new Array<number>(n).fill(0),
    oz: new Array<number>(n).fill(0),
  };
}

/**
 * Drop the samples a more important line already draws, in place. Order: kind, then priority (a lower number wins). A road sample
 * goes when a winning road runs alongside within `SHARED_ROAD_KM`, or, for the other carriageway of the same route, within a ribbon
 * width: then the winner's ribbon moves to the middle and widens to cover both. A rail sample goes when a winning track runs
 * alongside within one rail ribbon width, so yard tracks thin out to ribbons that just touch.
 */
export function dedupeLines(lines: LineSamples[]): void {
  const order = lines
    .map((_, i) => i)
    .sort((a, b) => {
      const la = lines[a] as LineSamples;
      const lb = lines[b] as LineSamples;
      return la.kind - lb.kind || la.priority - lb.priority || a - b;
    });
  const reach = Math.max(SHARED_ROAD_KM, 2 * (HALF_KM[KIND_INTERSTATE] as number));
  const roads = new SegmentIndex(reach);
  const rails = new SegmentIndex(reach);
  /** Merge requests on a winner's sample: summed shift to the other carriageway, its largest distance, count. */
  const pulls = lines.map((l) => l.x.map(() => ({ sx: 0, sz: 0, n: 0, d: 0 })));

  for (const li of order) {
    const a = lines[li] as LineSamples;
    const isRail = a.kind === KIND_RAIL;
    const index = isRail ? rails : roads;
    const halfA = HALF_KM[a.kind] as number;
    for (let i = 0; i < a.x.length; i++) {
      const x = a.x[i] as number;
      const z = a.z[i] as number;
      const [tx, tz] = tangentAt(a, i);
      let drop = false;
      let pull: { owner: number; j: number; t: number; vx: number; vz: number; d: number } | null = null;
      for (const s of index.near(x, z)) {
        const q = toSegment(x, z, s);
        if (Math.abs(q.ux * tx + q.uz * tz) < PARALLEL_COS) continue;
        const b = lines[s.owner] as LineSamples;
        if (isRail) {
          if (q.d <= 2 * halfA) drop = true;
        } else if (b.ref !== null && b.ref === a.ref && q.d <= 2 * halfA) {
          drop = true;
          if (!pull || q.d < pull.d) pull = { owner: s.owner, j: s.j, t: q.t, vx: x - q.px, vz: z - q.pz, d: q.d };
        } else if (q.d <= SHARED_ROAD_KM) {
          drop = true;
        }
      }
      if (drop) a.keep[i] = false;
      if (pull) {
        const target = (pulls[pull.owner] as { sx: number; sz: number; n: number; d: number }[])[pull.t < 0.5 ? pull.j : pull.j + 1];
        if (target) {
          target.sx += pull.vx;
          target.sz += pull.vz;
          target.n += 1;
          target.d = Math.max(target.d, pull.d);
        }
      }
    }
    for (let j = 0; j + 1 < a.x.length; j++) {
      if (!a.keep[j] || !a.keep[j + 1]) continue;
      index.add({ ax: a.x[j] as number, az: a.z[j] as number, bx: a.x[j + 1] as number, bz: a.z[j + 1] as number, owner: li, j });
    }
  }

  // Move each winner toward the carriageway it absorbed and widen it to cover both; short gaps between pulled samples are filled.
  lines.forEach((l, li) => {
    const p = pulls[li] as { sx: number; sz: number; n: number; d: number }[];
    const has = p.map((q) => q.n > 0);
    if (!has.some(Boolean)) return;
    const base = HALF_KM[l.kind] as number;
    const set = (i: number, sx: number, sz: number, d: number) => {
      l.ox[i] = sx / 2;
      l.oz[i] = sz / 2;
      l.half[i] = Math.max(l.half[i] as number, base + d / 2);
    };
    for (let i = 0; i < p.length; i++) {
      const q = p[i] as { sx: number; sz: number; n: number; d: number };
      if (q.n > 0) set(i, q.sx / q.n, q.sz / q.n, q.d);
    }
    for (let i = 0; i < p.length; i++) {
      if (has[i]) continue;
      let lo = i - 1;
      let hi = i + 1;
      while (lo >= 0 && !has[lo] && i - lo <= 3) lo--;
      while (hi < p.length && !has[hi] && hi - i <= 3) hi++;
      if (lo < 0 || hi >= p.length || !has[lo] || !has[hi]) continue;
      const f = (i - lo) / (hi - lo);
      set(
        i,
        2 * ((l.ox[lo] as number) * (1 - f) + (l.ox[hi] as number) * f),
        2 * ((l.oz[lo] as number) * (1 - f) + (l.oz[hi] as number) * f),
        2 * (((l.half[lo] as number) - base) * (1 - f) + ((l.half[hi] as number) - base) * f),
      );
    }
  });
}

/**
 * The drawn stretches of a line as inclusive [first, last] sample ranges: each run of kept samples, reaching one sample into the
 * dropped neighbour on each side, so it meets whatever draws the dropped part. Runs shorter than two samples are left out.
 */
export function runs(keep: readonly boolean[]): [number, number][] {
  const out: [number, number][] = [];
  let i = 0;
  while (i < keep.length) {
    if (!keep[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < keep.length && keep[j + 1]) j++;
    const a = Math.max(0, i - 1);
    const b = Math.min(keep.length - 1, j + 1);
    if (b > a) out.push([a, b]);
    i = j + 1;
  }
  return out;
}

// ---- bridges taking over ----------------------------------------------------------------------------------

/** A ribbon gives way to a deck that runs alongside and stands at least this high (metres) above the ground under it. */
export const COVER_MIN_M = 2.5;

/** A drawn bridge deck, as the ribbons see it: its centre line and its height above the ground or water at each sample. */
export interface DeckTrace {
  kind: 'road' | 'rail';
  x: readonly number[];
  z: readonly number[];
  clearM: readonly number[];
}

export interface DeckIndex {
  /** True when a deck of this kind runs alongside (x, z) heading (tx, tz), within the reach, raised at least `COVER_MIN_M`. */
  covered(x: number, z: number, tx: number, tz: number, kind: 'road' | 'rail'): boolean;
}

export function makeDeckIndex(decks: readonly DeckTrace[], reachKm: number): DeckIndex {
  const index = new SegmentIndex(reachKm);
  decks.forEach((dk, owner) => {
    for (let j = 0; j + 1 < dk.x.length; j++) {
      index.add({ ax: dk.x[j] as number, az: dk.z[j] as number, bx: dk.x[j + 1] as number, bz: dk.z[j + 1] as number, owner, j });
    }
  });
  return {
    covered(x, z, tx, tz, kind) {
      const l = Math.hypot(tx, tz) || 1;
      for (const s of index.near(x, z)) {
        const dk = decks[s.owner] as DeckTrace;
        if (dk.kind !== kind) continue;
        const q = toSegment(x, z, s);
        // Only a deck the point lies abeam of: past a segment's end, its raised end must not reach out along the line.
        if (q.raw < -1e-9 || q.raw > 1 + 1e-9 || q.d > reachKm || Math.abs((q.ux * tx + q.uz * tz) / l) < PARALLEL_COS) continue;
        const c = (dk.clearM[s.j] as number) * (1 - q.t) + (dk.clearM[s.j + 1] as number) * q.t;
        if (c >= COVER_MIN_M) return true;
      }
      return false;
    },
  };
}

// ---- ribbon strips ------------------------------------------------------------------------------------------

export interface RibbonArrays {
  /** Each vertex at its own ground (or deck) plus the lift. */
  positions: Float32Array;
  /** Unit side direction times the side (-1 left, +1 right) and the miter factor: the shader widens a far ribbon along it. */
  side: Float32Array;
  /** Half width close up, km. */
  half: Float32Array;
  /** Distance along the line, km (the rail ties and the centre line dashes). */
  dist: Float32Array;
  /** -1 at the left edge, +1 at the right. */
  across: Float32Array;
  /** Height above the vertex's base, km (a bridge deck; 0 on the ground): the shader scales it by the milder structure factor. */
  above: Float32Array;
  kind: Float32Array;
  index: Uint32Array;
}

/** Collects ribbon strips into one set of arrays (one draw call). */
export class RibbonSink {
  private readonly pos: number[] = [];
  private readonly side: number[] = [];
  private readonly half: number[] = [];
  private readonly dist: number[] = [];
  private readonly across: number[] = [];
  private readonly above: number[] = [];
  private readonly kind: number[] = [];
  private readonly index: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  get triangleCount(): number {
    return this.index.length / 3;
  }

  /**
   * One strip along `p`: two vertices a sample, `half[i]` either side of the centre, each at height `y(i, x, z)` km. `distStart`
   * offsets the distance attribute. `base(i)` (km), when given, is the sample's base: the position stores it and `above` the rest,
   * so a raised deck takes the milder structure exaggeration while its base keeps the terrain's.
   */
  add(
    p: { x: readonly number[]; z: readonly number[]; d: readonly number[] },
    half: readonly number[],
    y: (i: number, x: number, z: number) => number,
    kind: number,
    distStart: number,
    baseOf?: (i: number) => number,
  ): void {
    const n = p.x.length;
    if (n < 2) return;
    const base = this.vertexCount;
    for (let i = 0; i < n; i++) {
      const [tx, tz] = tangentAt(p, i);
      // Left normal (x east, z south): turning the heading a quarter to the left.
      const nx = tz;
      const nz = -tx;
      let miter = 1;
      if (i > 0 && i < n - 1) {
        const dx = (p.x[i + 1] as number) - (p.x[i] as number);
        const dz = (p.z[i + 1] as number) - (p.z[i] as number);
        const l = Math.hypot(dx, dz) || 1;
        // The segment's own left normal is (dz, -dx) / l; the averaged normal is longer by 1 / cos(half the turn).
        miter = 1 / Math.max(0.5, nx * (dz / l) + nz * (-dx / l));
      }
      const h = (half[i] as number) * miter;
      const cx = p.x[i] as number;
      const cz = p.z[i] as number;
      for (const s of [-1, 1]) {
        const vx = cx - s * nx * h;
        const vz = cz - s * nz * h;
        const yy = y(i, vx, vz);
        const b = baseOf ? baseOf(i) : yy;
        this.pos.push(vx, b, vz);
        this.above.push(yy - b);
        this.side.push(-s * nx * miter, -s * nz * miter);
        this.half.push(half[i] as number);
        this.dist.push(distStart + (p.d[i] as number));
        this.across.push(s);
        this.kind.push(kind);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2;
      this.index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }

  finish(): RibbonArrays {
    return {
      positions: new Float32Array(this.pos),
      side: new Float32Array(this.side),
      half: new Float32Array(this.half),
      dist: new Float32Array(this.dist),
      across: new Float32Array(this.across),
      above: new Float32Array(this.above),
      kind: new Float32Array(this.kind),
      index: new Uint32Array(this.index),
    };
  }
}

// ---- generic bridges ----------------------------------------------------------------------------------------

/** A bridge gets a raised deck when it is over water or longer than this, km (shorter ones on land stay ribbons). */
export const GENERIC_MIN_KM = 0.15;
/** The steepest rise of a generic deck from its abutment, rise / run. */
export const GENERIC_GRADE = 0.045;
/** Spacing of generic piers, km. */
export const PIER_SPACING_KM = 0.045;
/** A pier stands only where the deck is at least this high (metres) over the ground or water. */
export const PIER_MIN_CLEAR_M = 2.5;

/** Mid-span clearance of a generic bridge, metres: about 3 m for a 150 m bridge, growing to 12 m for a kilometre-long causeway. */
export function clearanceForLengthM(lengthKm: number): number {
  return 2 + 10 * Math.min(1, Math.max(0, (lengthKm - 0.05) / 0.95));
}

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/**
 * Deck height (metres) at each sample of a generic bridge: a straight line between the abutments' ground plus a smooth rise to the
 * clearance and back, never lower than the ground or water under it, all plus the lift. `d` is km along the bridge, `groundM` the
 * ground (or water) height at each sample.
 */
export function genericDeckProfile(d: readonly number[], groundM: readonly number[], liftM: number): number[] {
  const n = d.length;
  const L = (d[n - 1] as number) || 1e-9;
  const c = clearanceForLengthM(L);
  const ramp = Math.max(1e-6, Math.min(0.3 * L, c / GENERIC_GRADE / 1000));
  const g0 = groundM[0] as number;
  const g1 = groundM[n - 1] as number;
  return d.map((s, i) => {
    const base = g0 + (g1 - g0) * (s / L);
    const rise = c * smooth(s / ramp) * smooth((L - s) / ramp);
    return Math.max(base + rise, groundM[i] as number) + liftM;
  });
}

/**
 * The base (metres) under each sample of a generic deck: the straight line between the two abutments' ground plus the ribbon lift,
 * which takes the full vertical exaggeration like the ribbons meeting it. The deck's height above this (zero at both abutments,
 * never negative) takes the milder structure one. The line, not the ground under each sample: a base that followed the valley floor
 * would make the deck sag into every dip by the difference of the two exaggerations.
 */
export function genericDeckBaseM(d: readonly number[], groundM: readonly number[], liftM: number): number[] {
  const n = d.length;
  const L = (d[n - 1] as number) || 1e-9;
  const g0 = groundM[0] as number;
  const g1 = groundM[n - 1] as number;
  return d.map((s) => g0 + (g1 - g0) * (s / L) + liftM);
}

/** Distances (km) of the piers: every L/n with n spans of about `spacingKm`, where the deck is at least `PIER_MIN_CLEAR_M` clear. */
export function pierStations(d: readonly number[], clearM: readonly number[], spacingKm: number): number[] {
  const n = d.length;
  const L = d[n - 1] as number;
  const spans = Math.max(2, Math.round(L / spacingKm));
  const out: number[] = [];
  let j = 0;
  for (let k = 1; k < spans; k++) {
    const s = (L * k) / spans;
    while (j + 1 < n - 1 && (d[j + 1] as number) < s) j++;
    const a = d[j] as number;
    const b = d[j + 1] as number;
    const t = b > a ? (s - a) / (b - a) : 0;
    const c = (clearM[j] as number) * (1 - t) + (clearM[j + 1] as number) * t;
    if (c >= PIER_MIN_CLEAR_M) out.push(s);
  }
  return out;
}
