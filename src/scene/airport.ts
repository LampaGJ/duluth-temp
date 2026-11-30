/**
 * The airports: the ground of Duluth International, Sky Harbor and Richard I. Bong (runways with their markings, taxiways, aprons; one
 * draw call, shown with the Roads layer) and the modelled Duluth International buildings (one draw call, shown with the Buildings
 * layer). Both live in the terrain group, so they follow the vertical exaggeration like the ground; the models take only the milder
 * structure factor above their base. Not pickable. Geometry: `airportGeometry.ts` and `airportModels.ts`.
 *
 * Runway markings follow the FAA's pattern (Advisory Circular 150/5340-1, "Standards for Airport Markings"), simplified: threshold
 * bars, the runway number in block digits read from the approach, aiming point bars, a dashed centre line and edge stripes.
 */

import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, ShaderMaterial } from 'three';
import type { TerrainFrame } from '../geo';
import type { AirportsJson } from './airportData';
import { KIND_BANK, KIND_RUNWAY_ASPHALT, KIND_SHOULDER, KIND_TAXIWAY, buildGround, type P2 } from './airportGeometry';
import { buildModels } from './airportModels';
import type { MeshGrid } from './lines';
import type { Vec3 } from './solidKit';
import { aboveBaseScale } from './structures';

/** Found in both airport programs' vertex sources, so a compile failure is traced to this layer. */
export const AIRPORT_SHADER_MARKER = '// duluth-airport';

export interface AirportLayerStats {
  groundTriangles: number;
  modelTriangles: number;
  runways: number;
  models: number;
}

/** Least width on screen, CSS pixels, of a runway and a taxiway seen from far away. */
export const AIRPORT_MIN_PX = { runway: 3.2, taxiway: 1.2 } as const;

const VERTEX = /* glsl */ `${AIRPORT_SHADER_MARKER}-ground
attribute vec2 aSide;
attribute float aHalf;
attribute vec2 aUV;
attribute float aKind;
attribute vec4 aRwy;
uniform float uViewH;
uniform vec2 uMinPx;
varying vec2 vUV;
varying float vKind;
varying vec4 vRwy;
void main() {
  vec3 p = position;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float depth = max(-mv.z, 0.001);
  float kmPerPx = 2.0 * depth / (projectionMatrix[1][1] * uViewH);
  // A far runway or taxiway keeps a least width on screen (runway shoulders move with their runway's edge).
  float minPx = aKind > ${(KIND_RUNWAY_ASPHALT - 0.5).toFixed(1)} ? uMinPx.x : aKind > ${(KIND_TAXIWAY - 0.5).toFixed(1)} ? uMinPx.y : 0.0;
  float extra = aHalf > 0.0 ? max(0.0, 0.5 * minPx * kmPerPx - aHalf) : 0.0;
  p.xz += aSide * extra;
  p.y += extra * 0.3;
  vUV = aUV;
  vKind = aKind;
  vRwy = aRwy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
varying vec2 vUV;
varying float vKind;
varying vec4 vRwy;
// The tan of the sand bar the Sky Harbor strip stands on, as the aerial photo paints Park Point's sand.
const vec3 SAND = vec3(0.92, 0.75, 0.52);
// A stripe pattern along t: stripes of width duty * period, centred on multiples of period; aw is the size of a pixel along t.
float stripes(float t, float period, float duty, float aw) {
  float dc = abs(fract(t / period + 0.5) - 0.5) * period;
  float hw = 0.5 * duty * period;
  float c = 1.0 - smoothstep(hw - aw, hw + aw, dc);
  return mix(c, duty, smoothstep(0.5, 1.0, aw / max(hw, 1e-4)));
}
// Inside [lo, hi] on both axes, anti-aliased by aw.
float inBox(vec2 p, vec2 lo, vec2 hi, vec2 aw) {
  vec2 a = smoothstep(lo - aw, lo + aw, p) * (1.0 - smoothstep(hi - aw, hi + aw, p));
  return a.x * a.y;
}
// A band |d| < hw, faded to its coverage when under a pixel.
float band(float d, float hw, float aw) {
  return (1.0 - smoothstep(hw - aw, hw + aw, abs(d))) * clamp(2.0 * hw / max(aw, 1e-4), 0.0, 1.0);
}
float bit(float m, float k) { return mod(floor(m / exp2(k)), 2.0); }
// One block digit in a 1 x 2 cell (y up), as seven bars.
float digit(vec2 p, float d, vec2 aw) {
  float m = d < 0.5 ? 63.0 : d < 1.5 ? 6.0 : d < 2.5 ? 91.0 : d < 3.5 ? 79.0 : d < 4.5 ? 102.0 : d < 5.5 ? 109.0 : d < 6.5 ? 125.0 : d < 7.5 ? 7.0 : d < 8.5 ? 127.0 : 111.0;
  float t = 0.24;
  float c = 0.0;
  c = max(c, bit(m, 0.0) * inBox(p, vec2(0.0, 2.0 - t), vec2(1.0, 2.0), aw));
  c = max(c, bit(m, 1.0) * inBox(p, vec2(1.0 - t, 1.0), vec2(1.0, 2.0), aw));
  c = max(c, bit(m, 2.0) * inBox(p, vec2(1.0 - t, 0.0), vec2(1.0, 1.0), aw));
  c = max(c, bit(m, 3.0) * inBox(p, vec2(0.0, 0.0), vec2(1.0, t), aw));
  c = max(c, bit(m, 4.0) * inBox(p, vec2(0.0, 0.0), vec2(t, 1.0), aw));
  c = max(c, bit(m, 5.0) * inBox(p, vec2(0.0, 1.0), vec2(t, 2.0), aw));
  c = max(c, bit(m, 6.0) * inBox(p, vec2(0.0, 1.0 - 0.5 * t), vec2(1.0, 1.0 + 0.5 * t), aw));
  return c;
}
void main() {
  vec2 uv = vUV;
  vec2 fw = max(fwidth(uv), vec2(1e-3));
  vec3 col;
  float snowEdge = 0.0;
  if (vKind < 0.5) {
    // Apron: concrete slabs with faint joints.
    col = vec3(0.585, 0.58, 0.555);
    float j = max(stripes(uv.x, 7.6, 0.02, fw.x), stripes(uv.y, 7.6, 0.02, fw.y));
    col *= 1.0 - 0.07 * j;
    snowEdge = 0.5;
  } else if (vKind < 1.5) {
    // Taxiway: asphalt a step lighter than the runways, a yellow centre line and yellow edges.
    col = vec3(0.315, 0.315, 0.31);
    float hw = max(vRwy.y, 1.0);
    vec3 yellow = vec3(0.86, 0.7, 0.2);
    float lines = max(band(uv.y, 0.35, fw.y), band(abs(uv.y) - (hw - 0.8), 0.2, fw.y));
    col = mix(col, yellow, 0.95 * lines);
    snowEdge = smoothstep(0.5, 1.0, abs(uv.y) / hw);
  } else if (vKind > ${(KIND_BANK - 0.5).toFixed(1)}) {
    // Bank: sand beside a taxiway or apron that stands over ground the map paints as water.
    col = SAND;
    snowEdge = 1.0;
  } else if (vKind > ${(KIND_SHOULDER - 0.5).toFixed(1)}) {
    // Shoulder: a paved strip by the edge, then grass down to the ground; sand instead of grass where the runway stands on a sand bar
    // (vRwy.z is the sand share, 0 on dry ground).
    float beyond = abs(uv.y) - vRwy.y;
    col = mix(vec3(0.5, 0.5, 0.48), mix(vec3(0.42, 0.46, 0.31), SAND, clamp(vRwy.z, 0.0, 1.0)), smoothstep(3.5 - fw.y, 3.5 + fw.y, beyond));
    snowEdge = 1.0;
  } else {
    float L = vRwy.x;
    float hw = vRwy.y;
    bool first = uv.x < 0.5 * L;
    // s: metres in from this end; x: metres to the right of a pilot landing from it.
    float s = first ? uv.x : L - uv.x;
    float x = first ? uv.y : -uv.y;
    float num = first ? vRwy.z : vRwy.w;
    float sc = clamp(hw / 22.86, 0.55, 1.0);
    col = vKind < ${(KIND_RUNWAY_ASPHALT + 0.5).toFixed(1)} ? vec3(0.2, 0.205, 0.21) : vec3(0.3, 0.3, 0.295);
    // Rubber in the touchdown zones.
    col *= 1.0 - 0.18 * smoothstep(250.0, 400.0, s) * (1.0 - smoothstep(700.0, 1000.0, s)) * (1.0 - smoothstep(4.0, 9.0, abs(x)));
    float paint = 0.0;
    float barEnd = 6.0 + 30.0 * sc;
    if (s < barEnd + 2.0) {
      // Bars 3 m wide with 2 m gaps from 3 m off the centre line to near the edge (bolder than the FAA's 1.75 m, to read on screen).
      float lat = abs(x) - 3.0 * sc;
      float bars = stripes(lat - 1.5 * sc, 5.0 * sc, 0.6, fw.y) * step(0.0, lat) * (1.0 - smoothstep(hw - 2.8 - fw.y, hw - 2.8 + fw.y, abs(x)));
      paint = max(paint, bars * inBox(vec2(s, 0.0), vec2(6.0, -1.0), vec2(barEnd, 1.0), vec2(fw.x, 1.0)));
    }
    // Digits a third larger than the FAA's 18.3 m, so they read from the map's closest view.
    float numH = 24.0 * sc;
    float numW = 0.5 * numH;
    float gap = 0.35 * numW;
    float s0 = barEnd + 12.0 * sc;
    if (num > 0.5 && s > s0 - 2.0 && s < s0 + numH + 2.0) {
      float tens = floor(num / 10.0);
      float ones = num - 10.0 * tens;
      float nd = tens > 0.5 ? 2.0 : 1.0;
      float tw = nd * numW + (nd - 1.0) * gap;
      vec2 gaw = fw.yx / vec2(numW, 0.5 * numH);
      float gy = (s - s0) / numH * 2.0;
      if (nd > 1.5) {
        paint = max(paint, digit(vec2((x + 0.5 * tw) / numW, gy), tens, gaw));
        paint = max(paint, digit(vec2((x + 0.5 * tw - numW - gap) / numW, gy), ones, gaw));
      } else {
        paint = max(paint, digit(vec2((x + 0.5 * tw) / numW, gy), ones, gaw));
      }
    }
    if (L > 1200.0) {
      float inner = 9.0 * sc;
      paint = max(paint, inBox(vec2(s, abs(x)), vec2(300.0, inner), vec2(345.0, inner + 7.0 * sc), fw));
    }
    float cl = stripes(uv.x, 60.0, 0.6, fw.x) * band(x, 0.5, fw.y) * step(s0 + numH + 12.0, s);
    paint = max(paint, cl);
    if (hw > 15.0) paint = max(paint, band(abs(x) - (hw - 1.45), 0.45, fw.y));
    col = mix(col, vec3(0.93, 0.93, 0.91), paint);
    // Seen from far away (a few metres a pixel and more) a runway is drawn darker, so the strip reads against the ground.
    col = mix(col, vec3(0.14, 0.145, 0.15), smoothstep(2.0, 8.0, fw.y));
    snowEdge = smoothstep(0.6, 1.0, abs(x) / max(hw, 1.0));
  }
#ifdef DULUTH_WX_FOG
  // Weather (weatherGlsl.ts adds the declarations): the paving is ploughed, so it keeps a little snow at its edges and the grass
  // shoulders take the ground's; wet paving darkens and catches a faint sheen of the sky toward the horizon.
  if (uWxOn > 0.5) {
    float snow = vKind > ${(KIND_SHOULDER - 0.5).toFixed(1)} ? uWxSnow : uWxRoadSnow * mix(0.6, 1.0, snowEdge);
    col = mix(col, vec3(0.8, 0.83, 0.87), snow);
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

export class AirportLayer {
  /** The runways, taxiways and aprons (the Roads switch). */
  readonly ground = new Group();
  /** The modelled buildings (the Buildings switch). */
  readonly models = new Group();
  readonly stats: AirportLayerStats;
  private readonly groundMesh: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly modelMesh: Mesh<BufferGeometry, MeshBasicMaterial> | null;
  private readonly aboveScale = { value: aboveBaseScale(5) };

  constructor(frame: TerrainFrame, heights: Float32Array, step: number, data: AirportsJson, sun: Vec3) {
    const { width, height } = frame.meta;
    const k = frame.kmPerPx;
    const mesh: MeshGrid = { width, height, step, kmPerPx: k };
    const waterM = frame.meta.waterLevelM ?? 183;

    const g = buildGround(data, mesh, heights, waterM);
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(g.position, 3));
    geo.setAttribute('aSide', new BufferAttribute(g.side, 2));
    geo.setAttribute('aHalf', new BufferAttribute(g.half, 1));
    geo.setAttribute('aUV', new BufferAttribute(g.uv, 2));
    geo.setAttribute('aKind', new BufferAttribute(g.kind, 1));
    geo.setAttribute('aRwy', new BufferAttribute(g.runway, 4));
    geo.setIndex(new BufferAttribute(g.index, 1));
    geo.computeBoundingSphere();
    const material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uViewH: { value: 800 }, uMinPx: { value: [AIRPORT_MIN_PX.runway, AIRPORT_MIN_PX.taxiway] } },
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.groundMesh = new Mesh(geo, material);
    // The widened far runways reach outside the geometry's bounds.
    this.groundMesh.frustumCulled = false;
    this.groundMesh.raycast = () => {};
    this.ground.add(this.groundMesh);

    // The outlines of Duluth International's aprons, for which way the doors and jet bridges face.
    const airside: P2[][] = data.aprons
      .filter((a) => a.airport === 'KDLH')
      .map((a) => {
        const ring: P2[] = [];
        for (let i = 0; i + 1 < a.ring.length; i += 2) ring.push([((a.ring[i] as number) / 64 - width / 2) * k, ((a.ring[i + 1] as number) / 64 - height / 2) * k]);
        return ring;
      });
    const built = buildModels(data.models, mesh, heights, airside, sun);
    if (built.sink.triangleCount > 0) {
      const mg = new BufferGeometry();
      mg.setAttribute('position', new BufferAttribute(new Float32Array(built.sink.positions), 3));
      mg.setAttribute('color', new BufferAttribute(new Float32Array(built.sink.colors), 3));
      mg.setAttribute('aBase', new BufferAttribute(new Float32Array(built.sink.bases), 1));
      mg.computeBoundingSphere();
      const m = new Mesh(mg, modelMaterial(this.aboveScale));
      // The stretched height above the base can reach past the true-height bounds.
      m.frustumCulled = false;
      m.raycast = () => {};
      this.models.add(m);
      this.modelMesh = m;
    } else {
      this.modelMesh = null;
    }
    this.stats = { groundTriangles: g.index.length / 3, modelTriangles: built.sink.triangleCount, runways: data.runways.length, models: built.stats.models };
  }

  /** The models keep their base on the stretched ground and take the milder structure factor above it. */
  setExaggeration(f: number): void {
    this.aboveScale.value = aboveBaseScale(f);
  }

  /** The canvas height in CSS pixels: the least runway and taxiway widths are in these. */
  setViewHeight(px: number): void {
    (this.groundMesh.material.uniforms.uViewH as { value: number }).value = Math.max(1, px);
  }

  setGroundVisible(on: boolean): void {
    this.ground.visible = on;
  }

  setModelsVisible(on: boolean): void {
    this.models.visible = on;
  }

  /** The ground's shader material and the models' material, for the weather's fog. */
  get materials(): { ground: ShaderMaterial; models: MeshBasicMaterial | null } {
    return { ground: this.groundMesh.material, models: this.modelMesh?.material ?? null };
  }

  dispose(): void {
    this.groundMesh.geometry.dispose();
    this.groundMesh.material.dispose();
    this.modelMesh?.geometry.dispose();
    this.modelMesh?.material.dispose();
  }
}

/** Unlit vertex colours, each vertex's height above its base (`aBase`) scaled by the shared `uAboveScale`. */
function modelMaterial(aboveScale: { value: number }): MeshBasicMaterial {
  const m = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uAboveScale = aboveScale;
    shader.vertexShader = `${AIRPORT_SHADER_MARKER}-models\nattribute float aBase;\nuniform float uAboveScale;\n${shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n  transformed.y = aBase + (transformed.y - aBase) * uAboveScale;',
    )}`;
  };
  m.customProgramCacheKey = () => 'duluth-airport-models';
  return m;
}
