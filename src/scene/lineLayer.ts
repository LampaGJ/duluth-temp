/**
 * Highways, railroads and bridges on the map: the ribbons draped on the ground (one draw call, a shader that keeps a far ribbon at
 * least a pixel or two wide and draws the asphalt, casing, centre line and rail ties), the generic bridge decks (one merged mesh) and
 * the five landmark bridges (one merged mesh). All of it lives in the terrain group, so it follows the vertical exaggeration like the
 * ground. Not pickable.
 */

import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, ShaderMaterial, Vector4 } from 'three';
import type { TerrainFrame } from '../geo';
import { DESIGNS, ORE_DOCKS, axisFrame, axisFromChains, chainBridge, landmarkDeckM, oreDockParts, placeBeams, placeStraight, projectOnto, type LandmarkKey, type PartsContext } from './landmarks';
import type { LinesJson } from './lineData';
import {
  GENERIC_MIN_KM,
  HALF_KM,
  KIND_RAIL,
  KIND_STATE,
  MIN_PX,
  PIER_SPACING_KM,
  ROAD_CLASS_KIND,
  ROAD_STYLE,
  STREET_STYLE,
  KIND_STREET,
  RibbonSink,
  dedupeLines,
  densifyEvery,
  densifyOnMesh,
  genericDeckBaseM,
  genericDeckProfile,
  makeDeckIndex,
  makeGroundKm,
  pierStations,
  polylineFrom,
  quantaToWorld,
  ribbonLiftM,
  runs,
  sampleLine,
  tangentAt,
  type DeckTrace,
  type LineSamples,
  type MeshGrid,
  type Polyline,
} from './lines';
import { SolidSink, srgbHexToLinear, type Vec3 } from './solidKit';
import { aboveBaseScale } from './structures';

/** Found in the ribbon program's vertex source, so a compile failure can be traced to this layer. */
export const LINE_SHADER_MARKER = '// duluth-lines-ribbon';

/** A deck slab's top sits this far (metres) under its ribbon, so the two never fight for depth. */
const DECK_UNDER_RIBBON_M = 0.3;
/** Generic deck slab depth, metres. */
const GENERIC_DEPTH_M = { road: 1.6, rail: 1.3 } as const;
/** Over this many metres from its ends a landmark deck blends from the ribbon height into its design height. */
const LANDMARK_BLEND_M: Record<LandmarkKey, number> = { 'aerial-lift': 12, blatnik: 60, bong: 60, oliver: 30, 'grassy-point': 20 };
/** Width of a landmark deck ribbon blends from the approaching ribbon's to the structure's over this many metres. */
const WIDTH_BLEND_M = 80;

export interface LineLayerStats {
  ribbonTriangles: number;
  genericTriangles: number;
  landmarkTriangles: number;
  roadKm: number;
  railKm: number;
  genericDecks: number;
  landmarkDecks: number;
}

const VERTEX = /* glsl */ `${LINE_SHADER_MARKER}
attribute vec2 aSide;
attribute float aHalf;
attribute float aDist;
attribute float aAcross;
attribute float aKind;
attribute float aAbove;
uniform float uViewH;
uniform float uAboveScale;
uniform vec4 uMinPx;
uniform float uMinPxStreet;
varying float vDist;
varying float vAcross;
varying float vKind;
void main() {
  // A deck's height above its base takes the milder structure exaggeration (the group scales y by the terrain's).
  vec3 p = position;
  p.y += aAbove * uAboveScale;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float depth = max(-mv.z, 0.001);
  // World km per screen pixel at this depth.
  float kmPerPx = 2.0 * depth / (projectionMatrix[1][1] * uViewH);
  float minPx = aKind < 0.5 ? uMinPx.x : aKind < 1.5 ? uMinPx.y : aKind < 2.5 ? uMinPx.z : aKind < 3.5 ? uMinPx.w : uMinPxStreet;
  float extra = max(0.0, 0.5 * minPx * kmPerPx - aHalf);
  p.xz += aSide * extra;
  // A ribbon widened far away also rises a little, so its wider edges stay clear of the slopes beside it.
  p.y += extra * 0.3;
  vDist = aDist;
  vAcross = aAcross;
  vKind = aKind;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const v3 = (c: readonly number[] | undefined): string => `vec3(${(c ?? [0, 0, 0]).map((x) => x.toFixed(3)).join(', ')})`;

const FRAGMENT = /* glsl */ `
varying float vDist;
varying float vAcross;
varying float vKind;
// 1 on a tie, 0 between, for a tie every period; dw is the distance one pixel covers, in periods.
float ties(float dist, float period, float dw) {
  float tri = abs(fract(dist / period) - 0.5) * 2.0;
  return smoothstep(0.55 - dw, 0.55 + dw, tri);
}
void main() {
  float a = abs(vAcross);
  float aw = max(fwidth(vAcross), 1e-4);
  vec3 col;
  if (vKind < 2.5 || vKind > 3.5) {
    // ROAD_STYLE by kind (3 here: a street, STREET_STYLE): a casing, a road tone a few pixels wide (far) and a calmer one when the road is wide on screen (near).
    int k = vKind < 0.5 ? 0 : vKind < 1.5 ? 1 : vKind < 2.5 ? 2 : 3;
    vec3 casing = k == 0 ? ${v3(ROAD_STYLE[0]?.casing)} : k == 1 ? ${v3(ROAD_STYLE[1]?.casing)} : k == 2 ? ${v3(ROAD_STYLE[2]?.casing)} : ${v3(STREET_STYLE.casing)};
    vec3 far = k == 0 ? ${v3(ROAD_STYLE[0]?.far)} : k == 1 ? ${v3(ROAD_STYLE[1]?.far)} : k == 2 ? ${v3(ROAD_STYLE[2]?.far)} : ${v3(STREET_STYLE.far)};
    vec3 near = k == 0 ? ${v3(ROAD_STYLE[0]?.near)} : k == 1 ? ${v3(ROAD_STYLE[1]?.near)} : k == 2 ? ${v3(ROAD_STYLE[2]?.near)} : ${v3(STREET_STYLE.near)};
    // aw is 2 / (ribbon width in pixels): far tone under about 8 px, near tone over about 40 px.
    vec3 asphalt = mix(near, far, smoothstep(0.05, 0.25, aw));
    // The dark casing keeps at least about 0.8 pixel a side (an interstate a little more), so a thin far road still reads as a band with dark edges.
    float edge = clamp(1.0 - (k == 0 ? 1.1 : 0.8) * aw, 0.3, k == 0 ? 0.62 : 0.7);
    col = mix(asphalt, casing, smoothstep(edge - aw, edge + aw, a));
    if (k == 0) {
      // A thin centre line, faded to its coverage when it is under a pixel.
      float lw = 0.07;
      float line = (1.0 - smoothstep(lw - aw, lw + aw, a)) * clamp(2.0 * lw / aw, 0.0, 1.0);
      col = mix(col, vec3(0.98, 0.93, 0.80), line);
    }
  } else {
    vec3 bed = vec3(0.22, 0.19, 0.17);
    vec3 tieColour = vec3(0.62, 0.55, 0.46);
    // Ties at least about 6 pixels apart: the period doubles as the line gets smaller on screen, cross-faded between steps.
    float dk = max(fwidth(vDist), 1e-7);
    float lv = log2(max(1.0, 6.0 * dk / 0.010));
    float l0 = floor(lv);
    float p0 = 0.010 * exp2(l0);
    float t = mix(ties(vDist, p0, dk / p0), ties(vDist, 2.0 * p0, dk / (2.0 * p0)), lv - l0);
    col = mix(bed, tieColour, t * (1.0 - smoothstep(0.82 - aw, 0.82 + aw, a)));
    // The two rails, close up.
    float r = (1.0 - smoothstep(0.05 - aw, 0.05 + aw, abs(a - 0.42))) * clamp(0.1 / aw, 0.0, 1.0);
    col = mix(col, vec3(0.74, 0.74, 0.72), r * 0.9);
  }
#ifdef DULUTH_WX_FOG
  // Weather (weatherGlsl.ts adds the declarations): ploughed roads keep a little snow at the edges; wet roads darken and catch
  // a faint sheen of the sky toward the horizon.
  if (uWxOn > 0.5) {
    col = mix(col, vec3(0.8, 0.83, 0.87), uWxRoadSnow * mix(0.7, 1.0, smoothstep(0.4, 0.9, a)));
    if (uWxWet > 0.0) {
      vec3 V = normalize(cameraPosition - wxWorldFromFrag());
      float graze = pow(1.0 - clamp(V.y, 0.0, 1.0), 3.0);
      col = col * (1.0 - 0.35 * uWxWet) + uWxFogColor * (0.08 + 0.3 * graze) * uWxWet;
    }
  }
#endif
  gl_FragColor = vec4(col, 1.0);
}
`;

type XZ = { x: number[]; z: number[] };

export class LineLayer {
  readonly group = new Group();
  readonly stats: LineLayerStats;
  private readonly ribbons: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly solids: Mesh<BufferGeometry, MeshBasicMaterial>[] = [];
  /** `aboveBaseScale(exaggeration)`, shared by the ribbon and solid shaders: the slider changes one number. */
  private readonly aboveScale = { value: aboveBaseScale(5) };

  constructor(frame: TerrainFrame, heights: Float32Array, step: number, data: LinesJson, sun: Vec3) {
    const { width, height } = frame.meta;
    const k = frame.kmPerPx;
    const mesh: MeshGrid = { width, height, step, kmPerPx: k };
    const groundKm = makeGroundKm(heights, mesh);
    const waterM = frame.meta.waterLevelM ?? data.terrain.waterLevelM;
    const world = (pts: readonly number[]) => quantaToWorld(pts, width, height, k);

    const roadsXZ = data.roads.map((r) => ({ kind: ROAD_CLASS_KIND[r.class] as number, line: world(r.points) }));
    /** Kind of the most important road with a point within `reach` km of (x, z) running alongside (tx, tz), or null. */
    const roadKindNear = (x: number, z: number, reach: number): number | null => {
      let best: number | null = null;
      for (const r of roadsXZ) {
        if (best !== null && r.kind >= best) continue;
        const l = r.line;
        for (let j = 0; j + 1 < l.x.length; j++) {
          const ax = l.x[j] as number;
          const az = l.z[j] as number;
          const dx = (l.x[j + 1] as number) - ax;
          const dz = (l.z[j + 1] as number) - az;
          const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1e-18)));
          if (Math.hypot(x - ax - dx * t, z - az - dz * t) <= reach) {
            best = r.kind;
            break;
          }
        }
      }
      return best;
    };

    const ribbonSink = new RibbonSink();
    const genericSink = new SolidSink(sun);
    const landmarkSink = new SolidSink(sun);
    const traces: DeckTrace[] = [];

    // ---- landmarks: chain each deck with the entries that continue it, build along the shared axis.
    const bridgesXZ = data.bridges.map((b) => world(b.points));
    const taken = new Set<number>();
    data.bridges.forEach((b, i) => {
      if (b.landmark) taken.add(i);
    });
    const tol = 0.25 * k;
    let landmarkDecks = 0;
    for (const key of Object.keys(DESIGNS) as LandmarkKey[]) {
      const design = DESIGNS[key];
      const entries = data.bridges.map((b, i) => ({ b, i })).filter((e) => e.b.landmark === key);
      if (entries.length === 0) continue;
      const chains: Record<'road' | 'rail', XZ[]> = { road: [], rail: [] };
      for (const e of entries) {
        const others = bridgesXZ.map((l, i) => (data.bridges[i]?.kind === e.b.kind ? l : { x: [], z: [] }));
        const c = chainBridge(bridgesXZ[e.i] as XZ, others, tol, taken);
        chains[e.b.kind].push(c.line);
      }
      // A deck kind the design needs but the landmark entries lack (the Oliver rail deck): the bridge of that kind alongside.
      for (const dk of design.decks) {
        if (chains[dk.kind].length > 0) continue;
        const near = chains.road[0] ?? chains.rail[0];
        if (!near) continue;
        const mid = (l: XZ) => [((l.x[0] as number) + (l.x[l.x.length - 1] as number)) / 2, ((l.z[0] as number) + (l.z[l.z.length - 1] as number)) / 2];
        const [mx, mz] = mid(near) as [number, number];
        let best = -1;
        let bestD = 0.12;
        data.bridges.forEach((b, i) => {
          if (taken.has(i) || b.kind !== dk.kind) return;
          const [bx, bz] = mid(bridgesXZ[i] as XZ) as [number, number];
          const d = Math.hypot(bx - mx, bz - mz);
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        });
        if (best >= 0) {
          taken.add(best);
          chains[dk.kind].push(
            chainBridge(
              bridgesXZ[best] as XZ,
              bridgesXZ.map((l, i) => (data.bridges[i]?.kind === dk.kind ? l : { x: [], z: [] })),
              tol,
              taken,
            ).line,
          );
        }
      }
      const mainKind = design.decks[0]?.kind ?? 'road';
      const mainChains = chains[mainKind];
      if (mainChains.length === 0) continue;
      const axis = axisFromChains(mainChains, 0.01);
      const L = axis.d[axis.d.length - 1] as number;
      const c = frame.lonLatToWorld(design.centre.lon, design.centre.lat);
      const centreKm = projectOnto(axis, c.x, c.z);
      const uStart = -centreKm * 1000;
      const uEnd = (L - centreKm) * 1000;
      const blend = LANDMARK_BLEND_M[key];
      const groundAt = (u: number, v: number) => {
        const f = axisFrame(axis, centreKm + u / 1000);
        return groundKm(f.x + (f.nx * v) / 1000, f.z + (f.nz * v) / 1000) * 1000 - waterM;
      };
      // Each deck: its u range (the pulled road deck spans its own entry) and its lift (that of the ribbon meeting it).
      const deckInfo = design.decks.map((dk) => {
        let u0 = uStart;
        let u1 = uEnd;
        let v0 = 0;
        let v1 = 0;
        const own = chains[dk.kind][0];
        if (dk.pull && own) {
          const ends = [0, own.x.length - 1].map((i) => {
            const x = own.x[i] as number;
            const z = own.z[i] as number;
            const s = projectOnto(axis, x, z);
            const f = axisFrame(axis, s);
            return { u: (s - centreKm) * 1000, v: ((x - f.x) * f.nx + (z - f.z) * f.nz) * 1000 };
          });
          ends.sort((p, q) => p.u - q.u);
          u0 = (ends[0] as { u: number }).u;
          u1 = (ends[1] as { u: number }).u;
          v0 = (ends[0] as { v: number }).v;
          v1 = (ends[1] as { v: number }).v;
        }
        let kind = dk.kind === 'rail' ? KIND_RAIL : KIND_STATE;
        if (dk.kind === 'road') {
          const e0 = axisFrame(axis, centreKm + u0 / 1000);
          const e1 = axisFrame(axis, centreKm + u1 / 1000);
          const near = [roadKindNear(e0.x, e0.z, 0.1), roadKindNear(e1.x, e1.z, 0.1)].filter((x): x is number => x !== null);
          kind = near.length ? Math.min(...near) : KIND_STATE;
        }
        const hasRibbon = dk.kind === 'rail' || roadKindNear(axisFrame(axis, centreKm + u0 / 1000).x, axisFrame(axis, centreKm + u0 / 1000).z, 0.1) !== null;
        const liftM = ribbonLiftM(kind, 0);
        const g0 = groundAt(u0, 0);
        const g1 = groundAt(u1, 0);
        // The deck's base: the straight line between its ends' ground plus the lift (so an end stands zero above it), flat beyond.
        const baseM = (u: number) => g0 + (g1 - g0) * Math.min(1, Math.max(0, (u - u0) / (u1 - u0 || 1))) + liftM;
        return { u0, u1, v0, v1, kind, liftM, baseM, endHalfKm: hasRibbon ? (HALF_KM[kind] as number) : dk.halfM / 1000 };
      });
      const deckSurface = (d: number, u: number): number => {
        const dk = design.decks[d];
        const info = deckInfo[d];
        if (!dk || !info) return 0;
        const dist = Math.min(u - info.u0, info.u1 - u);
        return landmarkDeckM(dk.target(u), groundAt(u, 0), info.liftM, Math.max(0, dist), blend);
      };
      const ctx: PartsContext = { deckAt: (d, u) => deckSurface(d, u) - DECK_UNDER_RIBBON_M, groundAt, uStart, uEnd };
      // Every part stands on the main deck's base, but the Oliver road deck slab on its own deck's, so it stays under its ribbon.
      const mainBase = deckInfo[0]?.baseM ?? (() => 0);
      const roadBase = design.decks.length > 1 ? (deckInfo[design.decks.findIndex((x) => x.pull === 'road')]?.baseM ?? mainBase) : mainBase;
      placeBeams(design.parts(ctx), axis, centreKm, waterM, landmarkSink, (u, beam) => (beam.tag === 'road-deck' ? roadBase(u) : mainBase(u)));

      design.decks.forEach((dk, d) => {
        const info = deckInfo[d];
        if (!info) return;
        const n = Math.max(2, Math.ceil((info.u1 - info.u0) / 8));
        const xs: number[] = [];
        const zs: number[] = [];
        const ys: number[] = [];
        const bs: number[] = [];
        const half: number[] = [];
        const clear: number[] = [];
        for (let i = 0; i <= n; i++) {
          const u = info.u0 + ((info.u1 - info.u0) * i) / n;
          const toEnd = Math.min(u - info.u0, info.u1 - u);
          const pullW = 1 - Math.min(1, toEnd / 40);
          const v = pullW * (u - info.u0 < info.u1 - u ? info.v0 : info.v1);
          const f = axisFrame(axis, centreKm + u / 1000);
          const x = f.x + (f.nx * v) / 1000;
          const z = f.z + (f.nz * v) / 1000;
          const surface = deckSurface(d, u);
          xs.push(x);
          zs.push(z);
          ys.push((waterM + surface) / 1000);
          bs.push((waterM + info.baseM(u)) / 1000);
          clear.push(surface - (groundKm(x, z) * 1000 - waterM));
          const w = Math.min(1, toEnd / WIDTH_BLEND_M);
          half.push(info.endHalfKm + (dk.halfM / 1000 - info.endHalfKm) * w * w * (3 - 2 * w));
        }
        const p = polylineFrom(xs, zs);
        if (p.x.length !== xs.length) return;
        ribbonSink.add(
          p,
          half,
          (i) => ys[i] as number,
          info.kind,
          0,
          (i) => bs[i] as number,
        );
        traces.push({ kind: dk.kind, x: xs, z: zs, clearM: clear });
        landmarkDecks++;
      });
    }

    // ---- the West Duluth ore docks, standing out into the bay on the authored positions (`ORE_DOCKS`).
    for (const d of ORE_DOCKS) {
      const r = frame.lonLatToWorld(d.root.lon, d.root.lat);
      const b = (d.bearingDeg * Math.PI) / 180;
      // x east, z south.
      placeStraight(oreDockParts(d.lengthM), r.x, r.z, Math.sin(b), -Math.cos(b), waterM, landmarkSink);
    }

    // ---- generic bridges: over water or long, not part of a landmark.
    let genericDecks = 0;
    data.bridges.forEach((b, i) => {
      if (taken.has(i) || !(b.overWater || b.lengthKm > GENERIC_MIN_KM)) return;
      const p = densifyEvery(bridgesXZ[i] as XZ, 0.02);
      if (p.x.length < 2) return;
      const mid = Math.floor(p.x.length / 2);
      const kind = b.kind === 'rail' ? KIND_RAIL : (roadKindNear(p.x[mid] as number, p.z[mid] as number, 1.5 * k) ?? KIND_STATE);
      const liftM = ribbonLiftM(kind, 0);
      const ground = p.x.map((x, j) => groundKm(x, p.z[j] as number) * 1000);
      const deck = genericDeckProfile(p.d, ground, liftM);
      const clear = deck.map((h, j) => h - (ground[j] as number));
      const base = genericDeckBaseM(p.d, ground, liftM);
      const halfKm = HALF_KM[kind] as number;
      ribbonSink.add(
        p,
        p.x.map(() => halfKm),
        (j) => (deck[j] as number) / 1000,
        kind,
        0,
        (j) => (base[j] as number) / 1000,
      );
      traces.push({ kind: b.kind, x: p.x, z: p.z, clearM: clear });
      addGenericShell(genericSink, p, deck, ground, clear, halfKm, b.kind, base);
      genericDecks++;
    });

    // ---- ribbons: densified on the mesh, shared stretches dropped, given way to raised decks.
    const lines: LineSamples[] = [];
    data.roads.forEach((r, i) => {
      const w = roadsXZ[i]?.line ?? world(r.points);
      lines.push(sampleLine(densifyOnMesh(w, mesh), ROAD_CLASS_KIND[r.class], i, r.ref));
    });
    data.rails.forEach((r, i) => lines.push(sampleLine(densifyOnMesh(world(r.points), mesh), KIND_RAIL, i, null)));
    dedupeLines(lines);
    const decks = makeDeckIndex(traces, 1.5 * k);
    let roadKm = 0;
    let railKm = 0;
    lines.forEach((l, li) => {
      const kindName = l.kind === KIND_RAIL ? 'rail' : 'road';
      for (let i = 0; i < l.x.length; i++) {
        if (!l.keep[i]) continue;
        const [tx, tz] = tangentAt(l, i);
        if (decks.covered(l.x[i] as number, l.z[i] as number, tx, tz, kindName)) l.keep[i] = false;
      }
      const lift = ribbonLiftM(l.kind, li) / 1000;
      for (const [a, b] of runs(l.keep)) {
        const sub: Polyline = { x: [], z: [], d: [] };
        const half: number[] = [];
        for (let i = a; i <= b; i++) {
          sub.x.push((l.x[i] as number) + (l.ox[i] as number));
          sub.z.push((l.z[i] as number) + (l.oz[i] as number));
          sub.d.push(l.d[i] as number);
          half.push(l.half[i] as number);
        }
        ribbonSink.add(sub, half, (_i, x, z) => groundKm(x, z) + lift, l.kind, 0);
        const km = (l.d[b] as number) - (l.d[a] as number);
        if (l.kind === KIND_RAIL) railKm += km;
        else roadKm += km;
      }
    });

    // ---- meshes.
    const r = ribbonSink.finish();
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(r.positions, 3));
    g.setAttribute('aSide', new BufferAttribute(r.side, 2));
    g.setAttribute('aHalf', new BufferAttribute(r.half, 1));
    g.setAttribute('aDist', new BufferAttribute(r.dist, 1));
    g.setAttribute('aAcross', new BufferAttribute(r.across, 1));
    g.setAttribute('aKind', new BufferAttribute(r.kind, 1));
    g.setAttribute('aAbove', new BufferAttribute(r.above, 1));
    g.setIndex(new BufferAttribute(r.index, 1));
    g.computeBoundingSphere();
    const material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uViewH: { value: 800 },
        uMinPx: { value: new Vector4(MIN_PX[0], MIN_PX[1], MIN_PX[2], MIN_PX[3]) },
        uMinPxStreet: { value: MIN_PX[KIND_STREET] },
        uAboveScale: this.aboveScale,
      },
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    this.ribbons = new Mesh(g, material);
    // The widened far ribbons reach outside the geometry's bounds.
    this.ribbons.frustumCulled = false;
    this.ribbons.raycast = () => {};
    this.group.add(this.ribbons);
    for (const sink of [genericSink, landmarkSink]) {
      if (sink.triangleCount === 0) continue;
      const sg = new BufferGeometry();
      sg.setAttribute('position', new BufferAttribute(new Float32Array(sink.positions), 3));
      sg.setAttribute('color', new BufferAttribute(new Float32Array(sink.colors), 3));
      sg.setAttribute('aBase', new BufferAttribute(new Float32Array(sink.bases), 1));
      sg.computeBoundingSphere();
      const m = new Mesh(sg, structureMaterial(this.aboveScale));
      // The stretched height above the base can reach past the true-height bounds.
      m.frustumCulled = false;
      m.raycast = () => {};
      this.solids.push(m);
      this.group.add(m);
    }
    this.stats = {
      ribbonTriangles: ribbonSink.triangleCount,
      genericTriangles: genericSink.triangleCount,
      landmarkTriangles: landmarkSink.triangleCount,
      roadKm: Math.round(roadKm * 10) / 10,
      railKm: Math.round(railKm * 10) / 10,
      genericDecks,
      landmarkDecks,
    };
  }

  /** The terrain's vertical exaggeration: bridges keep their base on the stretched ground and take the milder structure factor above it. */
  setExaggeration(f: number): void {
    this.aboveScale.value = aboveBaseScale(f);
  }

  /** The canvas height in CSS pixels: the shader's least ribbon width is in these. */
  setViewHeight(px: number): void {
    (this.ribbons.material.uniforms.uViewH as { value: number }).value = Math.max(1, px);
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
  }

  /** The ribbon material and the bridge solids' materials, for the weather's fog. */
  get materials(): { ribbons: ShaderMaterial; solids: MeshBasicMaterial[] } {
    return { ribbons: this.ribbons.material, solids: this.solids.map((m) => m.material) };
  }

  dispose(): void {
    this.ribbons.geometry.dispose();
    this.ribbons.material.dispose();
    for (const m of this.solids) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}

/** Unlit vertex colours, with each vertex's height above its base (`aBase`) scaled by the shared `uAboveScale`. */
function structureMaterial(aboveScale: { value: number }): MeshBasicMaterial {
  const m = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uAboveScale = aboveScale;
    shader.vertexShader = `${LINE_SHADER_MARKER}-solids\nattribute float aBase;\nuniform float uAboveScale;\n${shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n  transformed.y = aBase + (transformed.y - aBase) * uAboveScale;',
    )}`;
  };
  m.customProgramCacheKey = () => 'duluth-structure-solids';
  return m;
}

const SHELL = {
  road: { side: srgbHexToLinear('#a3a19b'), pier: srgbHexToLinear('#aaa59b') },
  rail: { side: srgbHexToLinear('#4f4741'), pier: srgbHexToLinear('#5e5249') },
} as const;

/** The slab under a generic deck ribbon (sides and a dark underside) and its piers down to the ground or water. */
function addGenericShell(
  sink: SolidSink,
  p: Polyline,
  deckM: readonly number[],
  groundM: readonly number[],
  clearM: readonly number[],
  halfKm: number,
  kind: 'road' | 'rail',
  baseM: readonly number[],
): void {
  const bk = (j: number) => (baseM[j] as number) / 1000;
  const depth = GENERIC_DEPTH_M[kind] / 1000;
  const c = SHELL[kind];
  const top = (j: number) => (deckM[j] as number) / 1000 - DECK_UNDER_RIBBON_M / 1000;
  for (let j = 0; j + 1 < p.x.length; j++) {
    // Only where it stands clear: at the abutments the slab would sit in the ground.
    if ((clearM[j] as number) < 0.8 && (clearM[j + 1] as number) < 0.8) continue;
    sink.beam([p.x[j] as number, top(j) - depth / 2, p.z[j] as number], [p.x[j + 1] as number, top(j + 1) - depth / 2, p.z[j + 1] as number], 2 * halfKm, depth, c.side, false, [
      bk(j),
      bk(j),
      bk(j),
      bk(j),
      bk(j + 1),
      bk(j + 1),
      bk(j + 1),
      bk(j + 1),
    ]);
  }
  for (const s of pierStations(p.d, clearM, PIER_SPACING_KM)) {
    let j = 0;
    while (j + 2 < p.d.length && (p.d[j + 1] as number) < s) j++;
    const t = (s - (p.d[j] as number)) / ((p.d[j + 1] as number) - (p.d[j] as number) || 1);
    const x = (p.x[j] as number) + ((p.x[j + 1] as number) - (p.x[j] as number)) * t;
    const z = (p.z[j] as number) + ((p.z[j + 1] as number) - (p.z[j] as number)) * t;
    const y1 = top(j) + (top(j + 1) - top(j)) * t - depth;
    const y0 = ((groundM[j] as number) + ((groundM[j + 1] as number) - (groundM[j] as number)) * t - 1) / 1000;
    const [tx, tz] = tangentAt(p, j);
    const off = kind === 'road' ? halfKm * 0.55 : 0;
    for (const sgn of off > 0 ? [-1, 1] : [0]) {
      const px = x + tz * off * sgn;
      const pz = z - tx * off * sgn;
      sink.beam([px, y0, pz], [px, y1, pz], 0.0022, 0.0022, c.pier, true, bk(j) + (bk(j + 1) - bk(j)) * t);
    }
  }
}
