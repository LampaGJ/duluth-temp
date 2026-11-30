/**
 * The modelled Duluth International buildings as face-shaded solids (pure): each on its OpenStreetMap footprint, walls standing from
 * just under the lowest ground of the footprint, roofs at the model's height above the ground at its centre. Each vertex keeps its
 * base (`SolidSink.bases`), so the layer's shader scales only the height above it by the milder structure exaggeration
 * (`structures.ts`), as the bridge landmarks do. Colours are the bridges' palette of muted sRGB tones.
 *
 * Shapes, from the public descriptions the bake cites (`scripts/lib/airports.mjs` MODELS) and the aerial photo:
 * - terminal: red panel walls, a long curved roof that rises from the airside to a crest and falls to a tall glass front on the
 *   landside, and four jet bridges reaching onto the apron;
 * - garage: a concrete deck block with dark open bands between its levels;
 * - tower: a low building with the tower at its east end, a shaft, a glazed cab, a dark roof slab and a mast;
 * - maintenance-hangar and ang-hangar: walls under a shallow arched roof spanning the depth, a large door on the side facing the apron;
 * - plant: white walls with a blue band under a flat roof.
 */

import type { AirportModel } from './airportData';
import { clipConvex, polygonArea, rectFrame, triangulate, type P2, type RectFrame } from './airportGeometry';
import { meshSurfaceM, type MeshGrid } from './lines';
import { SolidSink, addTriangle, srgbHexToLinear, type Vec3 } from './solidKit';

const C = {
  terminalWall: srgbHexToLinear('#9b3b2e'),
  terminalRoof: srgbHexToLinear('#c9cbcc'),
  glass: srgbHexToLinear('#3a5866'),
  bridge: srgbHexToLinear('#b8b8b2'),
  concrete: srgbHexToLinear('#aaa9a3'),
  openDeck: srgbHexToLinear('#3d3c3a'),
  towerBase: srgbHexToLinear('#d4d0c6'),
  towerShaft: srgbHexToLinear('#e2dfd7'),
  cab: srgbHexToLinear('#2c4651'),
  cabSlab: srgbHexToLinear('#8a8a86'),
  darkRoof: srgbHexToLinear('#4c4c4a'),
  mast: srgbHexToLinear('#9b9b97'),
  hangarWall: srgbHexToLinear('#d3d5d4'),
  hangarRoof: srgbHexToLinear('#b6bbbe'),
  hangarDoor: srgbHexToLinear('#8e98a0'),
  angWall: srgbHexToLinear('#cbc8bd'),
  angRoofDark: srgbHexToLinear('#5f6466'),
  angRoof: srgbHexToLinear('#b5b8b6'),
  angDoor: srgbHexToLinear('#7d8680'),
  plantWall: srgbHexToLinear('#e4e4e0'),
  plantRoof: srgbHexToLinear('#c0c3c3'),
  plantBand: srgbHexToLinear('#2b4c86'),
} as const;

/** The ANG hangars whose roofs are dark on the aerial photo (OpenStreetMap way ids). */
const DARK_ROOF_WAYS = new Set([393040810, 393040850]);

export interface ModelStats {
  models: number;
  triangles: number;
}

/** The longest edge of `ring` (x, z; either turning) whose outward normal faces `dir`, with that normal. Any edge when none faces it. */
export function outwardEdge(ring: readonly P2[], dir: P2): { a: P2; b: P2; normal: P2; length: number } {
  const turn = polygonArea(ring) >= 0 ? 1 : -1;
  const dl = Math.hypot(dir[0], dir[1]) || 1;
  let best: { a: P2; b: P2; normal: P2; length: number; score: number } | null = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as P2;
    const b = ring[(i + 1) % ring.length] as P2;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len === 0) continue;
    // Counter-clockwise (x right, z up in the maths sense) keeps the inside on the left, so the outside is the right normal.
    const normal: P2 = turn > 0 ? [dz / len, -dx / len] : [-dz / len, dx / len];
    const facing = (normal[0] * dir[0] + normal[1] * dir[1]) / dl;
    const score = facing >= 0.5 ? len * (1 + facing) : len * Math.max(0, facing) * 0.01;
    if (!best || score > best.score) best = { a, b, normal, length: len, score };
  }
  const e = best ?? { a: ring[0] as P2, b: ring[1] as P2, normal: [0, -1] as P2, length: 0, score: 0 };
  return { a: e.a, b: e.b, normal: e.normal, length: e.length };
}

/** Every edge of `ring` at least `minKm` long whose outward normal faces `dir` by at least `minFacing` (a cosine). */
export function facingEdges(ring: readonly P2[], dir: P2, minFacing: number, minKm: number): { a: P2; b: P2; normal: P2 }[] {
  const turn = polygonArea(ring) >= 0 ? 1 : -1;
  const dl = Math.hypot(dir[0], dir[1]) || 1;
  const out: { a: P2; b: P2; normal: P2 }[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as P2;
    const b = ring[(i + 1) % ring.length] as P2;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < minKm) continue;
    const normal: P2 = turn > 0 ? [(b[1] - a[1]) / len, -(b[0] - a[0]) / len] : [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
    if ((normal[0] * dir[0] + normal[1] * dir[1]) / dl >= minFacing) out.push({ a, b, normal });
  }
  return out;
}

/** Wall colour by height above the base (metres): the first band whose top is above the height. */
type Bands = readonly { topM: number; rgb: Vec3 }[];

interface Ctx {
  sink: SolidSink;
  sun: Vec3;
  /** Base (ground at the footprint's centre) and bottom (under the lowest ground of the footprint), km. */
  baseKm: number;
  bottomKm: number;
  ring: P2[];
  frame: RectFrame;
  centre: P2;
}

const lerp2 = (a: P2, b: P2, t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Local metres of a world point: `a` along the footprint's long axis, `b` across it. */
function local(f: RectFrame, p: P2): [number, number] {
  const dx = p[0] - f.cx;
  const dz = p[1] - f.cy;
  return [(dx * f.ux + dz * f.uy) * 1000, (-dx * f.uy + dz * f.ux) * 1000];
}

/** Walls round the ring from the bottom up to `roofM` (metres above the base at that point), in colour bands, and the roof over it. */
function prism(c: Ctx, roofM: (a: number, b: number) => number, bands: Bands, roofRgb: Vec3, curved: boolean): void {
  const { sink, ring, frame, baseKm, bottomKm } = c;
  const yAt = (m: number) => baseKm + m / 1000;
  const insideWall: Vec3 = [c.centre[0], (bottomKm + yAt(roofM(0, 0))) / 2, c.centre[1]];
  for (let i = 0; i < ring.length; i++) {
    const p0 = ring[i] as P2;
    const p1 = ring[(i + 1) % ring.length] as P2;
    const lenM = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) * 1000;
    const parts = curved ? Math.max(1, Math.ceil(lenM / 6)) : 1;
    for (let s = 0; s < parts; s++) {
      const a = lerp2(p0, p1, s / parts);
      const b = lerp2(p0, p1, (s + 1) / parts);
      const ta = roofM(...local(frame, a));
      const tb = roofM(...local(frame, b));
      let lo = -Infinity;
      for (const band of bands) {
        const hiA = Math.min(band.topM, ta);
        const hiB = Math.min(band.topM, tb);
        if (lo !== -Infinity && hiA <= lo && hiB <= lo) break;
        const yA0 = lo === -Infinity ? bottomKm : yAt(lo);
        const yB0 = yA0;
        const bLo = lo === -Infinity ? bottomKm : baseKm;
        sink.quad([a[0], yA0, a[1]], [b[0], yB0, b[1]], [b[0], yAt(hiB), b[1]], [a[0], yAt(hiA), a[1]], band.rgb, insideWall, [bLo, bLo, baseKm, baseKm]);
        lo = Math.min(hiA, hiB);
        if (lo >= Math.max(ta, tb)) break;
      }
    }
  }
  const below: Vec3 = [c.centre[0], bottomKm - 0.5, c.centre[1]];
  const roofPiece = (piece: P2[]) => {
    for (const [i, j, k] of triangulate(piece)) {
      const v = [piece[i], piece[j], piece[k]].map((p) => [(p as P2)[0], yAt(roofM(...local(frame, p as P2))), (p as P2)[1]] as Vec3);
      addTriangle(sink, c.sun, v[0] as Vec3, v[1] as Vec3, v[2] as Vec3, roofRgb, below, [baseKm, baseKm, baseKm]);
    }
  };
  if (!curved) {
    roofPiece(ring);
    return;
  }
  // A curved roof: the footprint cut into 5 m cells of its own frame, each piece lifted to the roof's height at its corners.
  const cell = 5;
  const L = frame.length * 1000;
  const D = frame.depth * 1000;
  const toWorld = (a: number, b: number): P2 => [frame.cx + (frame.ux * a - frame.uy * b) / 1000, frame.cy + (frame.uy * a + frame.ux * b) / 1000];
  for (let a0 = -L / 2; a0 < L / 2; a0 += cell) {
    for (let b0 = -D / 2; b0 < D / 2; b0 += cell) {
      const a1 = Math.min(L / 2, a0 + cell) + 1e-6;
      const b1 = Math.min(D / 2, b0 + cell) + 1e-6;
      const sq = [toWorld(a0 - 1e-6, b0 - 1e-6), toWorld(a1, b0 - 1e-6), toWorld(a1, b1), toWorld(a0 - 1e-6, b1)];
      const piece = clipConvex(ring, sq);
      if (piece.length >= 3 && Math.abs(polygonArea(piece)) > 1e-12) roofPiece(piece);
    }
  }
}

/** A flat panel (a door, a glass front) just outside the edge a-b, from `f0` to `f1` of its length and `y0M` to `y1M` above the base. */
function panel(c: Ctx, e: { a: P2; b: P2; normal: P2 }, f0: number, f1: number, y0M: number, y1M: number, rgb: Vec3): void {
  const off = 0.35 / 1000;
  const p0 = lerp2(e.a, e.b, f0);
  const p1 = lerp2(e.a, e.b, f1);
  const o: P2 = [e.normal[0] * off, e.normal[1] * off];
  const y0 = c.baseKm + y0M / 1000;
  const y1 = c.baseKm + y1M / 1000;
  const inside: Vec3 = [c.centre[0], (y0 + y1) / 2, c.centre[1]];
  c.sink.quad([p0[0] + o[0], y0, p0[1] + o[1]], [p1[0] + o[0], y0, p1[1] + o[1]], [p1[0] + o[0], y1, p1[1] + o[1]], [p0[0] + o[0], y1, p0[1] + o[1]], rgb, inside, [
    c.baseKm,
    c.baseKm,
    c.baseKm,
    c.baseKm,
  ]);
}

/** A box turned to the unit axis (ux, uz): `halfL` along it, `halfW` across, from `y0M` to `y1M` above the base (`y0M` null: the bottom). */
function box(c: Ctx, x: number, z: number, ux: number, uz: number, halfL: number, halfW: number, y0M: number | null, y1M: number, rgb: Vec3): void {
  const y0 = y0M === null ? c.bottomKm : c.baseKm + y0M / 1000;
  const y1 = c.baseKm + y1M / 1000;
  const corners: Vec3[] = [];
  for (const y of [y0, y1])
    for (const [s, t] of [
      [1, 1],
      [1, -1],
      [-1, -1],
      [-1, 1],
    ] as const) {
      corners.push([x + ux * halfL * s - uz * halfW * t, y, z + uz * halfL * s + ux * halfW * t]);
    }
  // `hexahedron` joins corners i and i + 4 for its sides; reorder to two rings of four, bottom then top.
  const bottomBase = y0M === null ? c.bottomKm : c.baseKm;
  c.sink.hexahedron(corners, rgb, true, [bottomBase, bottomBase, bottomBase, bottomBase, c.baseKm, c.baseKm, c.baseKm, c.baseKm]);
}

/**
 * Build every model in `models` on the drawn terrain. `airside` lists the apron outlines (world km, x and z): a model's doors and
 * jet bridges face the nearest point on them, and the terminal's glass front faces away from it.
 */
export function buildModels(models: readonly AirportModel[], mesh: MeshGrid, heights: ArrayLike<number>, airside: readonly (readonly P2[])[], sun: Vec3): { sink: SolidSink; stats: ModelStats } {
  const { width: W, height: H, step, kmPerPx: k } = mesh;
  const sink = new SolidSink(sun);
  const surfaceM = (x: number, z: number) => meshSurfaceM(heights, W, H, step, x / k + W / 2, z / k + H / 2);
  for (const m of models) {
    const ring: P2[] = [];
    for (let i = 0; i + 1 < m.ring.length; i += 2) ring.push([((m.ring[i] as number) / 64 - W / 2) * k, ((m.ring[i + 1] as number) / 64 - H / 2) * k]);
    const frame = rectFrame(ring);
    const centre: P2 = [frame.cx, frame.cy];
    const baseM = surfaceM(centre[0], centre[1]);
    let minM = baseM;
    for (const [x, z] of ring) minM = Math.min(minM, surfaceM(x, z));
    const c: Ctx = { sink, sun, baseKm: baseM / 1000, bottomKm: (minM - 1) / 1000, ring, frame, centre };
    // The nearest point on any apron outline: the side of the building that faces the apron.
    let near: P2 = [centre[0], centre[1] - 1];
    let nearD = Infinity;
    for (const r of airside) {
      for (let i = 0; i < r.length; i++) {
        const a = r[i] as P2;
        const b = r[(i + 1) % r.length] as P2;
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const t = Math.max(0, Math.min(1, ((centre[0] - a[0]) * dx + (centre[1] - a[1]) * dz) / (dx * dx + dz * dz || 1e-18)));
        const p: P2 = [a[0] + dx * t, a[1] + dz * t];
        const d = Math.hypot(p[0] - centre[0], p[1] - centre[1]);
        if (d < nearD) {
          nearD = d;
          near = p;
        }
      }
    }
    const toAir: P2 = [near[0] - centre[0], near[1] - centre[1]];
    // Across the frame (metres): positive b toward the apron.
    const airB = Math.sign(-toAir[0] * frame.uy + toAir[1] * frame.ux) || 1;
    const h = m.heightM;
    const D = frame.depth * 1000;
    const flat = (top: number) => () => top;
    switch (m.kind) {
      case 'terminal': {
        // Rises from the airside (t = 0) to a crest and falls a little toward the glass front (t = 1); a slow wave along its length.
        const roof = (a: number, b: number) => {
          const t = Math.min(1, Math.max(0, 0.5 - (airB * b) / Math.max(D, 1)));
          return h - 4.2 + 4.2 * Math.sin(Math.PI * (0.15 + 0.6 * t)) + 0.5 * Math.cos((2 * Math.PI * a) / 45);
        };
        prism(c, roof, [{ topM: Infinity, rgb: C.terminalWall }], C.terminalRoof, true);
        // The glass front: every wall longer than 8 m that faces away from the apron.
        for (const e of facingEdges(ring, [-toAir[0], -toAir[1]], 0.5, 0.008)) panel(c, e, 0.06, 0.94, 0.4, Math.min(11.6, roof(...local(frame, lerp2(e.a, e.b, 0.5))) - 0.6), C.glass);
        const air = outwardEdge(ring, toAir);
        for (const f of [0.2, 0.4, 0.6, 0.8]) {
          const p = lerp2(air.a, air.b, f);
          const out = 0.011;
          box(c, p[0] + air.normal[0] * out, p[1] + air.normal[1] * out, air.normal[0], air.normal[1], out, 0.0017, 3.4, 6.6, C.bridge);
          box(c, p[0] + air.normal[0] * 0.017, p[1] + air.normal[1] * 0.017, air.normal[0], air.normal[1], 0.0006, 0.0006, null, 3.4, C.bridge);
        }
        break;
      }
      case 'garage':
        prism(
          c,
          flat(h),
          [
            { topM: 1.1, rgb: C.concrete },
            { topM: 2.9, rgb: C.openDeck },
            { topM: 4.1, rgb: C.concrete },
            { topM: 5.9, rgb: C.openDeck },
            { topM: 7.1, rgb: C.concrete },
            { topM: 8.9, rgb: C.openDeck },
            { topM: Infinity, rgb: C.concrete },
          ],
          C.concrete,
          false,
        );
        break;
      case 'tower': {
        prism(c, flat(5), [{ topM: Infinity, rgb: C.towerBase }], C.towerBase, false);
        // The tower stands at the east end of the building, where its shadow falls on the aerial photo.
        let maxX = -Infinity;
        for (const [x] of ring) maxX = Math.max(maxX, x);
        let tx = 0;
        let tz = 0;
        let n = 0;
        for (const [x, z] of ring)
          if (x >= maxX - 0.009) {
            tx += x;
            tz += z;
            n++;
          }
        tx /= n;
        tz /= n;
        const ux = frame.ux;
        const uz = frame.uy;
        box(c, tx, tz, ux, uz, 0.00275, 0.00275, null, 9.8, C.towerShaft);
        box(c, tx, tz, ux, uz, 0.0043, 0.0043, 9.6, 10.0, C.cabSlab);
        box(c, tx, tz, ux, uz, 0.004, 0.004, 10.0, 12.9, C.cab);
        box(c, tx, tz, ux, uz, 0.0046, 0.0046, 12.9, h, C.darkRoof);
        box(c, tx, tz, ux, uz, 0.00015, 0.00015, h, h + 3, C.mast);
        break;
      }
      case 'maintenance-hangar':
      case 'ang-hangar': {
        const big = m.kind === 'maintenance-hangar';
        const rise = big ? 4 : 3;
        const eave = h - rise;
        const roof = (_a: number, b: number) => eave + rise * Math.max(0, 1 - ((2 * b) / Math.max(D, 1)) ** 2);
        const roofRgb = big ? C.hangarRoof : DARK_ROOF_WAYS.has(m.way) ? C.angRoofDark : C.angRoof;
        prism(c, roof, [{ topM: Infinity, rgb: big ? C.hangarWall : C.angWall }], roofRgb, true);
        const door = outwardEdge(ring, toAir);
        panel(c, door, 0.08, 0.92, 0.2, Math.max(4, eave * 0.8), big ? C.hangarDoor : C.angDoor);
        break;
      }
      case 'plant':
        prism(
          c,
          flat(h),
          [
            { topM: h - 1.8, rgb: C.plantWall },
            { topM: h - 0.9, rgb: C.plantBand },
            { topM: Infinity, rgb: C.plantWall },
          ],
          C.plantRoof,
          false,
        );
        break;
    }
  }
  return { sink, stats: { models: models.length, triangles: sink.triangleCount } };
}
