/**
 * The parks' outlines and the paper lanes, drawn as ribbons draped on the terrain (the same ribbon strips the roads use, `RibbonSink` in lines.ts):
 * crisp at any zoom and never blurred, because a ribbon's width is geometry and a far ribbon is widened in the shader to stay about a pixel or two.
 * The lanes are 5 to 20 m wide and the ground overlay's texel is about 26 m, so they could not be painted into it. A lane is its two outlines (the
 * ring) and a translucent hatched fill along its long axis, in the colour of its class. A park is its outline; its tint is the ground stage of
 * openSpaceOverlay.ts. All of it lives in the terrain group, so it follows the vertical exaggeration like the ground. Not pickable.
 */

import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, ShaderMaterial } from 'three';
import type { TerrainFrame } from '../geo';
import { RibbonSink, densifyOnMesh, makeGroundKm, polylineFrom, type MeshGrid } from './lines';
import { LANE_CLASSES, quantaToWorldKm, type LaneClass, type PaperLanesJson, type ParksJson } from './openSpaceData';

/** Found in the ribbon program's vertex source, so a compile failure can be traced to these layers. */
export const OPEN_SPACE_RIBBON_MARKER = '// duluth-open-space-ribbon';

/** Ribbon colours (the shader writes them as they are, like the road ribbons): one hue a class, bright enough to read over forest and over snow. */
export const LANE_COLOURS: Readonly<Record<LaneClass, readonly [number, number, number]>> = {
  street: [1.0, 0.16, 0.6],
  alley: [1.0, 0.46, 0.04],
  pedestrian: [0.56, 0.32, 1.0],
};
export const PARK_COLOUR: readonly [number, number, number] = [0.3, 0.74, 0.3];
/** The dark edge round every outline, so it reads on light ground (snow, sand) too. */
const CASING: readonly [number, number, number] = [0.1, 0.1, 0.08];

/** A lane's class as the number the shader reads (`aKind`). */
export const laneKind = (c: LaneClass): number => LANE_CLASSES.indexOf(c);

/** Heights above the drawn ground, metres (before the exaggeration): the fill lies lowest, the outlines over it, the roads (lines.ts) over both. */
const LIFT_M = { fill: 0.9, laneOutline: 1.2, parkOutline: 0.9 } as const;
/** Least widths on screen, pixels. */
const MIN_PX = { park: 1.7, laneOutline: 1.8, laneFill: 4.4 } as const;
/** Half width of an outline's ribbon close up, metres: a thin line at the polygon's edge. */
const OUTLINE_HALF_M = 0.35;
/** The hatch stripes of a lane's fill: one period along the lane, metres. */
const HATCH_M = 7;

/** Half the width of a lane's fill ribbon, km: a little under the lane's own half width, so the outlines sit at its edges. */
export const laneFillHalfKm = (widthM: number): number => (Math.max(1, widthM) * 0.5 * 0.9) / 1000;

/** A flat ring as a closed polyline in world km (the first point repeated at the end). */
export function closedRingKm(ring: readonly number[], quantum: number, width: number, height: number, kmPerPx: number): { x: number[]; z: number[] } {
  const p = quantaToWorldKm(ring, quantum, width, height, kmPerPx);
  if (p.x.length > 0) {
    p.x.push(p.x[0] as number);
    p.z.push(p.z[0] as number);
  }
  return p;
}

const v3 = (c: readonly number[]): string => `vec3(${c.map((x) => x.toFixed(3)).join(', ')})`;

const VERTEX = /* glsl */ `${OPEN_SPACE_RIBBON_MARKER}
attribute vec2 aSide;
attribute float aHalf;
attribute float aDist;
attribute float aAcross;
attribute float aKind;
uniform float uViewH;
uniform float uMinPx;
varying float vDist;
varying float vAcross;
varying float vKind;
varying float vHalf;
void main() {
  vec3 p = position;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float depth = max(-mv.z, 0.001);
  // World km per screen pixel at this depth: a ribbon thinner than uMinPx pixels is widened to it.
  float kmPerPx = 2.0 * depth / (projectionMatrix[1][1] * uViewH);
  float extra = max(0.0, 0.5 * uMinPx * kmPerPx - aHalf);
  p.xz += aSide * extra;
  // A ribbon widened far away also rises a little, so its wider edges stay clear of the slopes beside it.
  p.y += extra * 0.3;
  vDist = aDist;
  vAcross = aAcross;
  vKind = aKind;
  vHalf = aHalf;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform float uMode; // 0 park outline, 1 lane outline, 2 lane fill
varying float vDist;
varying float vAcross;
varying float vKind;
varying float vHalf;
vec3 laneColour(float k) {
  return k < 0.5 ? ${v3(LANE_COLOURS.street)} : k < 1.5 ? ${v3(LANE_COLOURS.alley)} : ${v3(LANE_COLOURS.pedestrian)};
}
void main() {
  float a = abs(vAcross);
  float aw = max(fwidth(vAcross), 1e-4);
  if (uMode < 0.5) {
    // A park's outline: a green core with a dark edge.
    gl_FragColor = vec4(mix(${v3(PARK_COLOUR)}, ${v3(CASING)}, smoothstep(0.5 - aw, 0.5 + aw, a)), 1.0);
  } else if (uMode < 1.5) {
    // A lane's outline: its class colour with a dark edge.
    gl_FragColor = vec4(mix(laneColour(vKind), ${v3(CASING)}, smoothstep(0.52 - aw, 0.52 + aw, a)), 1.0);
  } else {
    // A lane's fill: diagonal stripes (along the lane plus across it), fading to an even tint when they would be finer than a few pixels.
    float u = (vDist + vAcross * vHalf) / ${(HATCH_M / 1000).toFixed(4)};
    float dw = max(fwidth(u), 1e-4);
    float stripe = smoothstep(0.3 - dw, 0.3 + dw, abs(fract(u) - 0.5) * 2.0);
    float cover = mix(0.2 + 0.4 * stripe, 0.4, smoothstep(0.3, 0.8, dw));
    gl_FragColor = vec4(laneColour(vKind), cover);
  }
}
`;

function ribbonMaterial(mode: 0 | 1 | 2, minPx: number): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { uViewH: { value: 800 }, uMinPx: { value: minPx }, uMode: { value: mode } },
    side: DoubleSide,
    transparent: mode === 2,
    depthWrite: mode !== 2,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
}

function ribbonMesh(sink: RibbonSink, material: ShaderMaterial): Mesh<BufferGeometry, ShaderMaterial> {
  const r = sink.finish();
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(r.positions, 3));
  g.setAttribute('aSide', new BufferAttribute(r.side, 2));
  g.setAttribute('aHalf', new BufferAttribute(r.half, 1));
  g.setAttribute('aDist', new BufferAttribute(r.dist, 1));
  g.setAttribute('aAcross', new BufferAttribute(r.across, 1));
  g.setAttribute('aKind', new BufferAttribute(r.kind, 1));
  g.setIndex(new BufferAttribute(r.index, 1));
  g.computeBoundingSphere();
  const mesh = new Mesh(g, material);
  // The widened far ribbons reach outside the geometry's bounds.
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  return mesh;
}

export interface OpenSpaceLayerStats {
  triangles: number;
  /** Outline or lane count drawn. */
  shapes: number;
}

/** Shared by the two layers: a group of ribbon meshes, their materials and the visibility switch. */
abstract class RibbonLayer {
  readonly group = new Group();
  protected readonly meshes: Mesh<BufferGeometry, ShaderMaterial>[] = [];
  abstract readonly stats: OpenSpaceLayerStats;

  protected add(mesh: Mesh<BufferGeometry, ShaderMaterial>): void {
    this.meshes.push(mesh);
    this.group.add(mesh);
  }

  /** The canvas height in CSS pixels: the shader's least ribbon width is in these. */
  setViewHeight(px: number): void {
    for (const m of this.meshes) (m.material.uniforms.uViewH as { value: number }).value = Math.max(1, px);
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
  }

  /** The ribbon materials, for the weather's fog. */
  get materials(): ShaderMaterial[] {
    return this.meshes.map((m) => m.material);
  }

  dispose(): void {
    for (const m of this.meshes) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}

interface Draping {
  frame: TerrainFrame;
  groundKm: (x: number, z: number) => number;
  mesh: MeshGrid;
}

function draping(frame: TerrainFrame, heights: Float32Array, step: number): Draping {
  const { width, height } = frame.meta;
  const mesh: MeshGrid = { width, height, step, kmPerPx: frame.kmPerPx };
  return { frame, groundKm: makeGroundKm(heights, mesh), mesh };
}

/** The outlines of the City of Duluth parks, one closed ribbon a ring. */
export class ParksLayer extends RibbonLayer {
  readonly stats: OpenSpaceLayerStats;

  constructor(frame: TerrainFrame, heights: Float32Array, step: number, data: ParksJson) {
    super();
    const d = draping(frame, heights, step);
    const { width, height } = frame.meta;
    const sink = new RibbonSink();
    const lift = LIFT_M.parkOutline / 1000;
    let shapes = 0;
    for (const park of data.parks) {
      for (const polygon of park.polygons) {
        for (const ring of polygon) {
          const line = densifyOnMesh(closedRingKm(ring, data.quantum, width, height, frame.kmPerPx), d.mesh);
          sink.add(
            line,
            line.x.map(() => OUTLINE_HALF_M / 1000),
            (_i, x, z) => d.groundKm(x, z) + lift,
            0,
            0,
          );
          shapes++;
        }
      }
    }
    this.add(ribbonMesh(sink, ribbonMaterial(0, MIN_PX.park)));
    this.stats = { triangles: sink.triangleCount, shapes };
  }
}

/** The paper lanes: a translucent hatched fill along each lane's long axis and its outline ring, in the colour of its class. */
export class PaperLanesLayer extends RibbonLayer {
  readonly stats: OpenSpaceLayerStats;

  constructor(frame: TerrainFrame, heights: Float32Array, step: number, data: PaperLanesJson) {
    super();
    const d = draping(frame, heights, step);
    const { width, height } = frame.meta;
    const fill = new RibbonSink();
    const outline = new RibbonSink();
    const fillLift = LIFT_M.fill / 1000;
    const outlineLift = LIFT_M.laneOutline / 1000;
    for (const lane of data.lanes) {
      const kind = laneKind(lane.class);
      const axis = quantaToWorldKm(lane.axis, data.quantum, width, height, frame.kmPerPx);
      const centre = densifyOnMesh(polylineFrom(axis.x, axis.z), d.mesh);
      const half = laneFillHalfKm(lane.widthM);
      fill.add(
        centre,
        centre.x.map(() => half),
        (_i, x, z) => d.groundKm(x, z) + fillLift,
        kind,
        0,
      );
      const ring = densifyOnMesh(closedRingKm(lane.ring, data.quantum, width, height, frame.kmPerPx), d.mesh);
      outline.add(
        ring,
        ring.x.map(() => OUTLINE_HALF_M / 1000),
        (_i, x, z) => d.groundKm(x, z) + outlineLift,
        kind,
        0,
      );
    }
    this.add(ribbonMesh(fill, ribbonMaterial(2, MIN_PX.laneFill)));
    this.add(ribbonMesh(outline, ribbonMaterial(1, MIN_PX.laneOutline)));
    this.stats = { triangles: fill.triangleCount + outline.triangleCount, shapes: data.lanes.length };
  }
}
