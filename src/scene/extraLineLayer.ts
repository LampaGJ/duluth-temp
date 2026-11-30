/**
 * One of the four extra line layers (streets, minor ways, city trails, streams) as ribbons draped on the ground: one draw call, one shader that keeps a
 * far ribbon at least a pixel or so wide and paints a casing, the line colour and, for a footpath or a track, a dash. The data is the record
 * format of `duluth-lines.json` (`extraLineData.ts`) and the ribbons are built with the same helpers as the highway ribbons (`lines.ts`:
 * `densifyOnMesh`, `RibbonSink`), so a line lies on the drawn terrain surface exactly as a road does. All of it lives in the terrain group, so it
 * follows the vertical exaggeration like the ground. Not pickable.
 */

import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, ShaderMaterial, Vector4 } from 'three';
import type { TerrainFrame } from '../geo';
import { STREAM_CLASSES, STREET_CLASSES, TRAIL_CLASSES, WAY_CLASSES, type ExtraLayerKey, type ExtraLinesJson } from './extraLineData';
import { styleTable, type ExtraStyle } from './extraLineStyle';
import { RibbonSink, densifyOnMesh, makeGroundKm, quantaToWorld, type MeshGrid, type RibbonArrays } from './lines';

/** Found in the ribbon program's vertex source, so a compile failure can be traced to these layers. */
export const EXTRA_LINE_SHADER_MARKER = '// duluth-extra-lines-ribbon';

/** The class order of each layer: the index of a class is the `aKind` of its vertices, and the row of the style tables in the shader. */
export const EXTRA_CLASS_ORDER: Record<ExtraLayerKey, readonly string[]> = { streets: STREET_CLASSES, ways: WAY_CLASSES, trails: TRAIL_CLASSES, streams: STREAM_CLASSES };

export interface ExtraLineStats {
  lines: number;
  ribbonTriangles: number;
  km: number;
}

const vertexShader = (n: number) => /* glsl */ `${EXTRA_LINE_SHADER_MARKER}
attribute vec2 aSide;
attribute float aHalf;
attribute float aDist;
attribute float aAcross;
attribute float aKind;
uniform float uViewH;
uniform float uMinPx[${n}];
varying float vDist;
varying float vAcross;
varying float vKind;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float depth = max(-mv.z, 0.001);
  // World km per screen pixel at this depth.
  float kmPerPx = 2.0 * depth / (projectionMatrix[1][1] * uViewH);
  float minPx = uMinPx[int(aKind + 0.5)];
  float extra = max(0.0, 0.5 * minPx * kmPerPx - aHalf);
  vec3 p = position;
  p.xz += aSide * extra;
  // A ribbon widened far away also rises a little, so its wider edges stay clear of the slopes beside it.
  p.y += extra * 0.3;
  vDist = aDist;
  vAcross = aAcross;
  vKind = aKind;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const fragmentShader = (n: number) => /* glsl */ `
uniform vec4 uStyleA[${n}]; // core colour, dash length (km; 0 when solid)
uniform vec4 uStyleB[${n}]; // casing colour, dash period (km; 0 when solid)
varying float vDist;
varying float vAcross;
varying float vKind;
void main() {
  int k = int(vKind + 0.5);
  vec4 a4 = uStyleA[k];
  vec4 b4 = uStyleB[k];
  float a = abs(vAcross);
  // aw is 2 / (ribbon width in pixels): a thin far ribbon keeps about 0.8 pixel of casing a side, so it still reads as a line with dark edges.
  float aw = max(fwidth(vAcross), 1e-4);
  float edge = clamp(1.0 - 0.8 * aw, 0.3, 0.7);
  vec3 col = mix(a4.rgb, b4.rgb, smoothstep(edge - aw, edge + aw, a));
  float alpha = 1.0;
  if (b4.w > 0.0) {
    // A dash: on for the first a4.w of every b4.w along the line, with a soft edge about a pixel wide; a period under about three pixels fades to its average.
    float period = b4.w;
    float duty = a4.w / period;
    float dk = max(fwidth(vDist), 1e-7);
    float cyc = fract(vDist / period);
    float w = clamp(dk / period, 0.0005, 0.5);
    float m = 1.0 - smoothstep(duty - w, duty + w, cyc);
    alpha = mix(m, duty, smoothstep(0.25, 0.5, dk / period));
  }
  gl_FragColor = vec4(col, alpha);
}
`;

/**
 * The ribbons of one layer's lines, on the drawn terrain surface. Pure: no three.js objects, so a test can build them in node. `step` is the
 * sample step of the terrain mesh, `heights` the grid heights in metres.
 */
export function buildExtraRibbons(
  layer: ExtraLayerKey,
  data: Pick<ExtraLinesJson, 'lines'>,
  frame: { width: number; height: number; kmPerPx: number },
  heights: ArrayLike<number>,
  step: number,
): { arrays: RibbonArrays; stats: ExtraLineStats } {
  const { width, height, kmPerPx } = frame;
  const mesh: MeshGrid = { width, height, step, kmPerPx };
  const groundKm = makeGroundKm(heights, mesh);
  const { styles, index } = styleTable(layer, EXTRA_CLASS_ORDER[layer]);
  const sink = new RibbonSink();
  let km = 0;
  let drawn = 0;
  for (const line of data.lines) {
    const kind = index[line.class];
    const style: ExtraStyle | undefined = kind === undefined ? undefined : styles[kind];
    if (kind === undefined || !style) continue;
    const p = densifyOnMesh(quantaToWorld(line.points, width, height, kmPerPx), mesh);
    if (p.x.length < 2) continue;
    const lift = style.liftM / 1000;
    sink.add(
      p,
      p.x.map(() => style.halfKm),
      (_i, x, z) => groundKm(x, z) + lift,
      kind,
      0,
    );
    km += p.d[p.d.length - 1] as number;
    drawn++;
  }
  return { arrays: sink.finish(), stats: { lines: drawn, ribbonTriangles: sink.triangleCount, km: Math.round(km * 10) / 10 } };
}

const meters = (m: number) => m / 1000;

export class ExtraLineLayer {
  readonly group = new Group();
  readonly stats: ExtraLineStats;
  private readonly ribbons: Mesh<BufferGeometry, ShaderMaterial>;

  constructor(
    readonly key: ExtraLayerKey,
    frame: TerrainFrame,
    heights: Float32Array,
    step: number,
    data: ExtraLinesJson,
  ) {
    const { arrays, stats } = buildExtraRibbons(key, data, { width: frame.meta.width, height: frame.meta.height, kmPerPx: frame.kmPerPx }, heights, step);
    const { styles } = styleTable(key, EXTRA_CLASS_ORDER[key]);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(arrays.positions, 3));
    g.setAttribute('aSide', new BufferAttribute(arrays.side, 2));
    g.setAttribute('aHalf', new BufferAttribute(arrays.half, 1));
    g.setAttribute('aDist', new BufferAttribute(arrays.dist, 1));
    g.setAttribute('aAcross', new BufferAttribute(arrays.across, 1));
    g.setAttribute('aKind', new BufferAttribute(arrays.kind, 1));
    g.setIndex(new BufferAttribute(arrays.index, 1));
    g.computeBoundingSphere();
    const n = styles.length;
    const material = new ShaderMaterial({
      vertexShader: vertexShader(n),
      fragmentShader: fragmentShader(n),
      uniforms: {
        uViewH: { value: 800 },
        uMinPx: { value: styles.map((s) => s.minPx) },
        uStyleA: { value: styles.map((s) => new Vector4(s.core[0], s.core[1], s.core[2], s.dash ? meters(s.dash.onM) : 0)) },
        uStyleB: { value: styles.map((s) => new Vector4(s.casing[0], s.casing[1], s.casing[2], s.dash ? meters(s.dash.periodM) : 0)) },
      },
      side: DoubleSide,
      // A dash has gaps: blended, and not written to the depth buffer, so a gap shows what is under it.
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    this.ribbons = new Mesh(g, material);
    // The widened far ribbons reach outside the geometry's bounds.
    this.ribbons.frustumCulled = false;
    this.ribbons.raycast = () => {};
    this.group.add(this.ribbons);
    this.stats = stats;
  }

  /** The canvas height in CSS pixels: the shader's least ribbon width is in these. */
  setViewHeight(px: number): void {
    (this.ribbons.material.uniforms.uViewH as { value: number }).value = Math.max(1, px);
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
  }

  /** The ribbon material, for the weather's fog. */
  get material(): ShaderMaterial {
    return this.ribbons.material;
  }

  dispose(): void {
    this.ribbons.geometry.dispose();
    this.ribbons.material.dispose();
  }
}
