/**
 * Buildings on the map: every baked footprint (`buildingData.ts`) drawn as a small box in ONE draw call.
 *
 * The base shape is a unit box without a bottom face (5 faces, 10 triangles, 20 vertices so each face keeps its own normal). Each
 * building is 12 bytes on the GPU: four u16 (its position in 1/8 grid pixel, its ground height in 1/32 m, and a byte of colour
 * seed with a byte of "relief", the drop of the ground under its footprint, in quarter metres) and four u8 (the file's own width,
 * depth, angle and height steps). The vertex shader rebuilds the box from them: it turns it to the angle, sizes it in km, stands
 * it on `ground x exaggeration`, gives it `height x structureExaggeration` (see `structures.ts`: milder than the hills) and
 * lets its walls reach down to the lowest ground under the footprint, so none floats on a slope.
 *
 * There are no lights: the shader shades each face from the hillshade sun the way the tree sprites do (roof brightest, sun-side
 * walls lit, far walls darker, a little darker toward the foot), takes a muted roof and wall tone from a small palette by a
 * per-building hash (the class, `buildingClass`, picks the palette row: house, shed, commercial, tower), nudges it toward the
 * local tone of the ground photo, and mixes part of a neighborhood fill's tint in where one is on.
 *
 * Two level-of-detail rules keep it cheap and keep it from popping. (a) A building shrinks to nothing between
 * `BUILDING_FADE_FROM_PX` and `BUILDING_FADE_TO_PX` on screen (the larger of its width and its stretched height). (b) Because the
 * records are ordered by importance, the first N are a level of detail: `buildingPrefixCount` picks the smallest sidecar prefix
 * whose tail (the 99.5th percentile of what lies beyond it, `tailSizesM`) is still under one drawn pixel (`BUILDING_JOIN_PX`) from the nearest
 * point of the view (`nearestViewDistanceKm`), so what a larger prefix adds is already invisible when it joins.
 *
 * Everything except `BuildingLayer` is pure.
 */

import { BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Group, Mesh, ShaderMaterial, Vector2, Vector3, type Texture } from 'three';
import type { TerrainFrame } from '../geo';
import type { BuildingRecords } from './buildingData';
import { BUILDING_ANGLE_STEPS, BUILDING_HEIGHT_SCALE, BUILDING_POSITION_QUANTUM, BUILDING_SIZE_SCALE } from './buildingData';
import { HOOD_SPRITE_BODY, HOOD_SPRITE_DECL, makeHoodUniforms, type HoodUniforms } from './hoodOverlay';
import { meshSurfaceM, type MeshGrid } from './lines';
import { structureExaggeration } from './structures';
import { decodeGround, encodeGround, lightDirection } from './trees';

/** The marker `MapScene` looks for in a failed program's source, to tell a building shader error from another one. */
export const BUILDING_SHADER_MARKER = 'DULUTH_BUILDING_BOXES';

/** Bytes per building on the GPU: four u16 and four u8. */
export const BUILDING_BYTES = 12;

// ---- size on screen -----------------------------------------------------------------------------------

/** A building is at full size from this many pixels (its larger side or stretched height) and shrinks to nothing at `BUILDING_FADE_TO_PX`. */
export const BUILDING_FADE_FROM_PX = 4.5;
export const BUILDING_FADE_TO_PX = 2.5;
/**
 * The first this many records of the importance-ordered file (the downtown towers, the hospitals, the university, the harbour
 * elevators) never fade: under `IMPORTANT_FLOOR_PX` on screen they are grown to it, base anchored, so the city keeps a silhouette
 * from the start views. Every sidecar prefix is larger than this, so they are always drawn.
 */
export const IMPORTANT_BUILDINGS = 450;
export const IMPORTANT_FLOOR_PX = 3;

/** The tail percentile `tailSizesM` takes: 1 % of what a smaller prefix leaves out may still be over a drawn pixel when a larger one joins. */
export const TAIL_PERCENTILE = 0.995;

/** The shader's size scale 0..1 for a building `px` pixels big: a smoothstep between the two limits. */
export function buildingFade(px: number): number {
  if (!(px > BUILDING_FADE_TO_PX)) return 0;
  if (px >= BUILDING_FADE_FROM_PX) return 1;
  const t = (px - BUILDING_FADE_TO_PX) / (BUILDING_FADE_FROM_PX - BUILDING_FADE_TO_PX);
  return t * t * (3 - 2 * t);
}

/** The shader's scale for record `index` that is `px` pixels big: the fade, or for an important building the growth to the floor. */
export function buildingScreenScale(px: number, index: number): number {
  if (index < IMPORTANT_BUILDINGS) return px >= IMPORTANT_FLOOR_PX ? 1 : IMPORTANT_FLOOR_PX / Math.max(px, 1e-6);
  return buildingFade(px);
}

/**
 * The size on screen, in pixels, at which a building is drawn one pixel big: the fade has scaled it to `px x buildingFade(px) = 1`.
 * A building under this is not visible yet, so it may join the draw (a larger prefix) without a pop.
 */
export const BUILDING_JOIN_PX = (() => {
  let lo = BUILDING_FADE_TO_PX;
  let hi = BUILDING_FADE_FROM_PX;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (mid * buildingFade(mid) > 1) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
})();

/** Pixels that `sizeM` metres cover at `distanceKm` on a screen of `pxPerRad` pixels per radian of the camera's vertical field. */
export function projectedPx(sizeM: number, distanceKm: number, pxPerRad: number): number {
  return ((sizeM / 1000) * pxPerRad) / Math.max(distanceKm, 1e-6);
}

// ---- which records to draw ----------------------------------------------------------------------------

/**
 * Distance from the camera to the nearest ground in view, from its distance to the orbit target, the angle it looks down by
 * (`elevationRad`, 90 degrees is straight down) and the vertical field of view. The bottom edge of the picture looks down by
 * `elevation + fov / 2` and meets the target's level that much closer, so a prefix chosen from the target distance alone would
 * leave out buildings that are large on screen at the bottom edge.
 */
export function nearestViewDistanceKm(distanceKm: number, elevationRad: number, fovDeg: number): number {
  const centre = Math.min(Math.PI / 2, Math.max(0.05, elevationRad));
  const bottom = Math.min(Math.PI / 2, centre + (fovDeg * Math.PI) / 360);
  return distanceKm * (Math.sin(centre) / Math.sin(bottom));
}

/**
 * For each sidecar prefix size but the last, how big (metres: the larger of the width and the height times `heightFactor`) the
 * records beyond it are at the `TAIL_PERCENTILE`. A zero-length result means the sidecar has one prefix: nothing to choose.
 */
export function tailSizesM(records: BuildingRecords, counts: readonly number[], heightFactor: number, percentile = TAIL_PERCENTILE): Float32Array {
  const out = new Float32Array(Math.max(0, counts.length - 1));
  for (let k = 0; k < out.length; k++) {
    const from = Math.min(counts[k] as number, records.count);
    const sizes = new Float32Array(Math.max(0, records.count - from));
    for (let i = from; i < records.count; i++) sizes[i - from] = Math.max(records.widthM[i] as number, (records.heightM[i] as number) * heightFactor);
    sizes.sort();
    out[k] = sizes.length > 0 ? (sizes[Math.min(sizes.length - 1, Math.floor(percentile * (sizes.length - 1)))] as number) : 0;
  }
  return out;
}

/**
 * How many of the file's first records to draw: the smallest sidecar prefix whose tail is under one drawn pixel (`BUILDING_JOIN_PX`) from
 * `nearKm`, else all of them. Never zero for a sidecar with prefixes; never more as the camera backs off.
 */
export function buildingPrefixCount(nearKm: number, pxPerRad: number, counts: readonly number[], tailSizeM: ArrayLike<number>): number {
  if (counts.length === 0) return 0;
  for (let k = 0; k < counts.length - 1; k++) {
    const tail = tailSizeM[k];
    if (tail !== undefined && projectedPx(tail, nearKm, pxPerRad) <= BUILDING_JOIN_PX) return counts[k] as number;
  }
  return counts[counts.length - 1] as number;
}

// ---- palette ------------------------------------------------------------------------------------------

export type BuildingClass = 'house' | 'shed' | 'commercial' | 'tower';
/** Tones per class and role: the shader picks one of them by the building's hash. */
export const BUILDING_PALETTE_TONES = 6;
/** House: under this footprint (m2) and this height (m). Shed: over `SHED_MIN_AREA_M2` and under `SHED_MAX_HEIGHT_M`. Tower: this height and over. */
export const HOUSE_MAX_AREA_M2 = 220;
export const HOUSE_MAX_HEIGHT_M = 9;
export const SHED_MIN_AREA_M2 = 1200;
export const SHED_MAX_HEIGHT_M = 18;
export const TOWER_MIN_HEIGHT_M = 22;

export function buildingClass(areaM2: number, heightM: number): BuildingClass {
  if (heightM >= TOWER_MIN_HEIGHT_M) return 'tower';
  if (areaM2 > SHED_MIN_AREA_M2 && heightM < SHED_MAX_HEIGHT_M) return 'shed';
  if (areaM2 < HOUSE_MAX_AREA_M2 && heightM < HOUSE_MAX_HEIGHT_M) return 'house';
  return 'commercial';
}

type Rgb = readonly [number, number, number];
const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];

/**
 * sRGB tones, muted on purpose: a roof reads as a roof and a wall as a wall beside the aerial photo, not as a white die on it.
 * Houses have dark roofs and painted or sided walls; sheds have pale flat roofs and grey or tan walls; commercial buildings have
 * brick, tan and concrete walls under mid roofs; towers have cool grey roofs and glass or concrete walls.
 */
export const BUILDING_PALETTE: Record<BuildingClass, { roof: readonly Rgb[]; wall: readonly Rgb[] }> = {
  house: {
    roof: ['#4a4d52', '#4b423d', '#5d4f45', '#4f5a52', '#6a4a42', '#3c3e42'].map(hex),
    wall: ['#cfc6b0', '#b8a78a', '#9aa5ad', '#d8d6cf', '#9a6252', '#a3ab94'].map(hex),
  },
  shed: {
    roof: ['#aeb1b2', '#bcbab4', '#9ea2a3', '#c4c2bd', '#93989a', '#b1aa9b'].map(hex),
    wall: ['#b5b6b3', '#a8a9a6', '#c4c0b5', '#9da29f', '#b7a58a', '#8f9499'].map(hex),
  },
  commercial: {
    roof: ['#8d8f90', '#77797b', '#a09a90', '#5f6164', '#8a7f72', '#6d7378'].map(hex),
    wall: ['#9b5e4d', '#a67565', '#c0ae90', '#a8a8a4', '#8f8b84', '#b9b2a2'].map(hex),
  },
  tower: {
    roof: ['#9ea3a6', '#8b9196', '#aaa8a2', '#7f858a', '#b3b1ab', '#969b9e'].map(hex),
    wall: ['#7e929f', '#8aa0ad', '#aaa9a5', '#98a4ab', '#b8b4aa', '#8a8f93'].map(hex),
  },
};
const CLASS_ORDER: readonly BuildingClass[] = ['house', 'shed', 'commercial', 'tower'];

/** The palette as flat uniform arrays: row `class x BUILDING_PALETTE_TONES + tone`. */
function paletteUniform(role: 'roof' | 'wall'): Vector3[] {
  const out: Vector3[] = [];
  for (const cls of CLASS_ORDER) for (let t = 0; t < BUILDING_PALETTE_TONES; t++) out.push(new Vector3(...(BUILDING_PALETTE[cls][role][t] as Rgb)));
  return out;
}

// ---- shading constants (mirrored in the shader) -----------------------------------------------------------

/** Brightness of a face turned away from the sun. */
const AMBIENT = 0.55;
/** A roof is lit a little more than a wall that faces the sun at the same angle, so roofs read first from above. */
const ROOF_GAIN = 1.12;
/** Brightness at the foot of a wall relative to its top. */
const FOOT_DARKEN = 0.66;
/** How much of the ground photo's local hue (and lightness) a roof and a wall take. */
const GROUND_HUE_ROOF = 0.45;
const GROUND_HUE_WALL = 0.25;
const GROUND_LIGHT = 0.3;
/** How much of a neighborhood fill's tint reaches a building (the tree sprites take all of it). */
const HOOD_SHARE = 0.3;
/** Per-building lightness spread (total width of the range, 1 +- half of it). */
const LIGHTNESS_SPREAD = 0.16;

// ---- the box -----------------------------------------------------------------------------------------

/**
 * The unit box without a bottom face, standing on y = 0 and rising to y = 1, 1 wide and 1 deep and centred on the origin: 20
 * vertices (four per face, so every face has its own normal) and 30 indices. Triangles wind counter-clockwise seen from outside.
 */
export function boxGeometryData(): { position: Float32Array; normal: Float32Array; index: Uint16Array } {
  // Each face: its outward normal and its four corners, counter-clockwise from outside.
  const faces: { n: [number, number, number]; c: [number, number, number][] }[] = [
    {
      n: [0, 1, 0],
      c: [
        [-0.5, 1, -0.5],
        [-0.5, 1, 0.5],
        [0.5, 1, 0.5],
        [0.5, 1, -0.5],
      ],
    },
    {
      n: [1, 0, 0],
      c: [
        [0.5, 0, 0.5],
        [0.5, 0, -0.5],
        [0.5, 1, -0.5],
        [0.5, 1, 0.5],
      ],
    },
    {
      n: [-1, 0, 0],
      c: [
        [-0.5, 0, -0.5],
        [-0.5, 0, 0.5],
        [-0.5, 1, 0.5],
        [-0.5, 1, -0.5],
      ],
    },
    {
      n: [0, 0, 1],
      c: [
        [-0.5, 0, 0.5],
        [0.5, 0, 0.5],
        [0.5, 1, 0.5],
        [-0.5, 1, 0.5],
      ],
    },
    {
      n: [0, 0, -1],
      c: [
        [0.5, 0, -0.5],
        [-0.5, 0, -0.5],
        [-0.5, 1, -0.5],
        [0.5, 1, -0.5],
      ],
    },
  ];
  const position = new Float32Array(faces.length * 12);
  const normal = new Float32Array(faces.length * 12);
  const index = new Uint16Array(faces.length * 6);
  faces.forEach((f, fi) => {
    f.c.forEach((p, vi) => {
      position.set(p, (fi * 4 + vi) * 3);
      normal.set(f.n, (fi * 4 + vi) * 3);
    });
    index.set(
      [0, 1, 2, 0, 2, 3].map((k) => fi * 4 + k),
      fi * 6,
    );
  });
  return { position, normal, index };
}

// ---- packed instance data ------------------------------------------------------------------------------

export interface PackedBuildings {
  /** Four u16 per building: x and y in 1/8 grid pixel, ground height (`encodeGround`), seed + 256 x relief (quarter metres). */
  pos: Uint16Array;
  /** Four u8 per building: widthQ, depthQ, angleQ, heightQ, the file's own steps. */
  size: Uint8Array;
}

/** A byte of colour seed from a building's packed position: the same place always gets the same colours. */
export function buildingSeed(x16: number, y16: number): number {
  let h = (Math.imul(x16 | 0, 73856093) ^ Math.imul(y16 | 0, 19349663)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x45d9f3b) >>> 0;
  h ^= h >>> 16;
  return h & 255;
}

/** Largest relief (m) a byte of quarter metres holds. */
const RELIEF_MAX_M = 255 / 4;

/** Pack the records into the 12 bytes per building the shader reads. `groundM` is NaN when not known (stored as the lowest value). */
export function packBuildings(records: BuildingRecords, groundM: Float32Array, reliefM: Float32Array): PackedBuildings {
  const n = records.count;
  const pos = new Uint16Array(n * 4);
  const size = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const x16 = Math.round((records.x[i] as number) * BUILDING_POSITION_QUANTUM);
    const y16 = Math.round((records.y[i] as number) * BUILDING_POSITION_QUANTUM);
    const relief = Math.min(RELIEF_MAX_M, Math.max(0, reliefM[i] as number)) || 0;
    pos[i * 4] = x16;
    pos[i * 4 + 1] = y16;
    pos[i * 4 + 2] = encodeGround(groundM[i] as number);
    pos[i * 4 + 3] = buildingSeed(x16, y16) + 256 * Math.round(relief * 4);
    size[i * 4] = Math.round(Math.sqrt(records.widthM[i] as number) * BUILDING_SIZE_SCALE);
    size[i * 4 + 1] = Math.round(Math.sqrt(records.depthM[i] as number) * BUILDING_SIZE_SCALE);
    size[i * 4 + 2] = Math.round(((records.angleDeg[i] as number) * BUILDING_ANGLE_STEPS) / 180) % BUILDING_ANGLE_STEPS;
    size[i * 4 + 3] = Math.round((records.heightM[i] as number) * BUILDING_HEIGHT_SCALE);
  }
  return { pos, size };
}

export interface UnpackedBuilding {
  /** Grid pixels from the crop's north-west corner. */
  x: number;
  y: number;
  groundM: number;
  reliefM: number;
  seed: number;
  widthM: number;
  depthM: number;
  angleDeg: number;
  heightM: number;
}

/** What the vertex shader reads back out of record `i` (for the tests and for debugging). */
export function unpackBuilding(p: PackedBuildings, i: number): UnpackedBuilding {
  const w = p.pos[i * 4 + 3] as number;
  return {
    x: (p.pos[i * 4] as number) / BUILDING_POSITION_QUANTUM,
    y: (p.pos[i * 4 + 1] as number) / BUILDING_POSITION_QUANTUM,
    groundM: decodeGround(p.pos[i * 4 + 2] as number),
    reliefM: Math.floor(w / 256) / 4,
    seed: w % 256,
    widthM: ((p.size[i * 4] as number) / BUILDING_SIZE_SCALE) ** 2,
    depthM: ((p.size[i * 4 + 1] as number) / BUILDING_SIZE_SCALE) ** 2,
    angleDeg: ((p.size[i * 4 + 2] as number) * 180) / BUILDING_ANGLE_STEPS,
    heightM: (p.size[i * 4 + 3] as number) / BUILDING_HEIGHT_SCALE,
  };
}

// ---- ground -------------------------------------------------------------------------------------------

/**
 * World position of a packed grid position: `x = origin[0] + unitKm x x16`, `z = origin[1] + unitKm x y16`. The inner grid is the
 * terrain frame, so a grid pixel is `kmPerPx` and the grid's centre is the world origin; one packed unit is an eighth of a pixel.
 */
export function buildingAffine(frame: TerrainFrame): { origin: [number, number]; unitKm: number } {
  const { width, height } = frame.meta;
  return { origin: [(-width / 2) * frame.kmPerPx, (-height / 2) * frame.kmPerPx], unitKm: frame.kmPerPx / BUILDING_POSITION_QUANTUM };
}

/**
 * For each building, the height (m) of the drawn terrain surface (the mesh triangle, as the roads do) under its centre, and the
 * relief: how far the lowest of its four corners lies below that, so the walls can reach down to it. Zero on level ground.
 */
export function groundAndRelief(records: BuildingRecords, heights: ArrayLike<number>, mesh: MeshGrid): { groundM: Float32Array; reliefM: Float32Array } {
  const n = records.count;
  const groundM = new Float32Array(n);
  const reliefM = new Float32Array(n);
  const mPerPx = mesh.kmPerPx * 1000;
  for (let i = 0; i < n; i++) {
    const x = records.x[i] as number;
    const y = records.y[i] as number;
    const g = meshSurfaceM(heights, mesh.width, mesh.height, mesh.step, x, y);
    const a = ((records.angleDeg[i] as number) * Math.PI) / 180;
    const hw = (records.widthM[i] as number) / 2 / mPerPx;
    const hd = (records.depthM[i] as number) / 2 / mPerPx;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    let lowest = g;
    for (const [sw, sd] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ] as const) {
      const u = x + dx * hw * sw - dy * hd * sd;
      const v = y + dy * hw * sw + dx * hd * sd;
      lowest = Math.min(lowest, meshSurfaceM(heights, mesh.width, mesh.height, mesh.step, u, v));
    }
    groundM[i] = g;
    reliefM[i] = g - lowest;
  }
  return { groundM, reliefM };
}

// ---- the shaders -----------------------------------------------------------------------------------------

/** A number as a GLSL float literal. */
const glsl = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

const TONES = CLASS_ORDER.length * BUILDING_PALETTE_TONES;

/** Pitched roofs (drawn approximation, property layer only): footprint under this (m2), height under this (m), drawn over this many px. */
export const PITCHED_MAX_AREA_M2 = 260;
export const PITCHED_MAX_HEIGHT_M = 11;
export const PITCHED_MIN_PX = 14;
/** Ridge height over the eaves as a share of the short side (about a 30 degree pitch). */
export const PITCH_RISE = 0.3;
/** The smallest size on screen (px) of a building the property layer highlights, so a city-wide view still shows it. */
export const PROPERTY_FLOOR_PX = 3.5;

/** Is this building drawn with a pitched roof (when the property layer is on and it is close)? Mirrors the shader. */
export function isPitched(areaM2: number, heightM: number, px: number): boolean {
  return areaM2 < PITCHED_MAX_AREA_M2 && heightM < PITCHED_MAX_HEIGHT_M && px > PITCHED_MIN_PX;
}

/**
 * The roof prism: a ridge along x at y = 1 over z = 0, eaves at y = 0 on z = +-0.5, two slopes and two gable ends (14 vertices,
 * 6 triangles, counter-clockwise from outside). Slope normals are those of a 1:1 prism, good enough for the flat light.
 */
export function roofGeometryData(): { position: Float32Array; normal: Float32Array; index: Uint16Array } {
  const s = Math.SQRT1_2;
  const faces: { n: [number, number, number]; c: [number, number, number][] }[] = [
    {
      n: [0, s, s],
      c: [
        [-0.5, 0, 0.5],
        [0.5, 0, 0.5],
        [0.5, 1, 0],
        [-0.5, 1, 0],
      ],
    },
    {
      n: [0, s, -s],
      c: [
        [0.5, 0, -0.5],
        [-0.5, 0, -0.5],
        [-0.5, 1, 0],
        [0.5, 1, 0],
      ],
    },
    {
      n: [1, 0, 0],
      c: [
        [0.5, 0, 0.5],
        [0.5, 0, -0.5],
        [0.5, 1, 0],
      ],
    },
    {
      n: [-1, 0, 0],
      c: [
        [-0.5, 0, -0.5],
        [-0.5, 0, 0.5],
        [-0.5, 1, 0],
      ],
    },
  ];
  const nv = faces.reduce((a, f) => a + f.c.length, 0);
  const position = new Float32Array(nv * 3);
  const normal = new Float32Array(nv * 3);
  const idx: number[] = [];
  let v = 0;
  for (const f of faces) {
    const first = v;
    for (const p of f.c) {
      position.set(p, v * 3);
      normal.set(f.n, v * 3);
      v++;
    }
    idx.push(first, first + 1, first + 2);
    if (f.c.length === 4) idx.push(first, first + 2, first + 3);
  }
  return { position, normal, index: new Uint16Array(idx) };
}

const vertexShader = (roofPass: boolean): string => `${roofPass ? '#define BUILDING_ROOF_PASS 1\n' : ''}${VERTEX_SHADER}`;

const VERTEX_SHADER = /* glsl */ `
#define ${BUILDING_SHADER_MARKER} 1
uniform float uRoofOn;
${HOOD_SPRITE_DECL}
const float PI = 3.14159265;
const float AMBIENT = ${glsl(AMBIENT)};
const float ROOF_GAIN = ${glsl(ROOF_GAIN)};
const float FOOT_DARKEN = ${glsl(FOOT_DARKEN)};
attribute vec4 aPos;   // x, y: 1/8 grid pixel; z: ground, (m + 100) x 32; w: seed + 256 x relief (quarter metres)
attribute vec4 aSize;  // widthQ, depthQ, angleQ, heightQ (the file's steps)
attribute float aProp; // the property layer's code (src/property/rules.ts buildingCodes); read only while uPropMode > 0
uniform float uPropMode;  // 0 off, 1 value ramp, 2 categories (1 strong, 2 pale, 3 muted), 3 status (1..7, the designation's index plus one), 4 licensed premises (1..5 the group, 6 none; the status palette)
uniform vec3 uPropRamp[5];
uniform vec3 uPropStatus[7];
uniform vec3 uPropStrong;
uniform vec3 uPropPale;
uniform vec3 uPropMuted;
attribute float aSel;  // 1 on the clicked lot's buildings (src/property/rules.ts selectedFlags)
uniform vec3 uPropSel;
uniform vec2 uOrigin;     // world km of packed position 0
uniform float uUnitKm;    // world km of one packed unit
uniform vec2 uGridInv;    // 1 / (8 x grid width), 1 / (8 x grid height)
uniform float uExag;
uniform float uStructExag;
uniform float uPxPerRad;  // CSS pixels per radian of the camera's vertical field
uniform vec3 uSun;
uniform vec3 uRoof[${TONES}];
uniform vec3 uWall[${TONES}];
uniform sampler2D uGround;  // the inner ground's texture: the aerial photo, or the model colours
uniform float uGroundOn;
varying vec3 vColour;
varying float vWxRoof;
varying float vWxLight;
void main() {
  float wM = aSize.x / ${glsl(BUILDING_SIZE_SCALE)};
  wM *= wM;
  float dM = aSize.y / ${glsl(BUILDING_SIZE_SCALE)};
  dM *= dM;
  float ang = aSize.z * PI / ${glsl(BUILDING_ANGLE_STEPS)};
  float hM = aSize.w / ${glsl(BUILDING_HEIGHT_SCALE)};
  float ground = aPos.z / 32.0 - 100.0;
  float rq = floor(aPos.w / 256.0);
  float seed = aPos.w - 256.0 * rq;
  float reliefM = rq * 0.25;
  vec2 c = uOrigin + uUnitKm * aPos.xy;
  float groundY = ground / 1000.0 * uExag;
  float hKm = hM / 1000.0 * uStructExag;
  // Size on screen: the larger of the width and the stretched height. Under about 2 px the building is gone.
  vec4 mvc = modelViewMatrix * vec4(c.x, groundY, c.y, 1.0);
  float px = max(wM / 1000.0, hKm) * uPxPerRad / max(-mvc.z, 1e-4);
  float fade = smoothstep(${glsl(BUILDING_FADE_TO_PX)}, ${glsl(BUILDING_FADE_FROM_PX)}, px);
  // The most important records (the file's first ones) grow to a floor instead (buildingScreenScale).
  if (gl_InstanceID < ${IMPORTANT_BUILDINGS}) fade = max(1.0, ${glsl(IMPORTANT_FLOOR_PX)} / max(px, 1e-6));
  // The property layer's highlighted buildings (rental or the selected owner's) never fade: they grow to the floor instead.
  // In Status mode the designations that matter (demolished, condemned, vacant, county-held: codes 1 to 4) do the same, and in Licensed premises mode every group (codes 1 to 5).
  if ((uPropMode > 1.5 && uPropMode < 2.5 && aProp > 0.5 && aProp < 2.5) || (uPropMode > 2.5 && uPropMode < 3.5 && aProp > 0.5 && aProp < 4.5) || (uPropMode > 3.5 && aProp > 0.5 && aProp < 5.5) || (uPropMode > 0.5 && aSel > 0.5)) fade = max(1.0, ${glsl(PROPERTY_FLOOR_PX)} / max(px, 1e-6));
  vec2 dir = vec2(cos(ang), sin(ang));   // the width axis, x east and z south
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 local = position.xz * vec2(wM, dM) / 1000.0 * fade;
  vec2 off = dir * local.x + perp * local.y;
  float yBot = groundY - reliefM / 1000.0 * uExag * fade;
  float yTop = groundY + hKm * fade;
#ifdef BUILDING_ROOF_PASS
  // The pitched roof (a drawn approximation, issue #55): a ridge along the long side on small, low buildings while the property
  // layer is on and the building is large on screen; every other instance collapses to nothing.
  bool pitched = uRoofOn > 0.5 && wM * dM < ${glsl(PITCHED_MAX_AREA_M2)} && hM < ${glsl(PITCHED_MAX_HEIGHT_M)} && px > ${glsl(PITCHED_MIN_PX)};
  float riseKm = dM * ${glsl(PITCH_RISE)} / 1000.0 * uStructExag * fade;
  float y = yTop + position.y * riseKm;
  if (!pitched) local = vec2(0.0);
  off = dir * local.x + perp * local.y;
#else
  float y = mix(yBot, yTop, position.y);
#endif
  vec3 base = vec3(c.x, groundY, c.y);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(c.x + off.x, y, c.y + off.y, 1.0);

  // Light: the box's normal turned to the building's angle, against the hillshade sun.
  vec3 n = vec3(dir.x * normal.x + perp.x * normal.z, normal.y, dir.y * normal.x + perp.y * normal.z);
  bool isRoof = normal.y > 0.5;
  float light = AMBIENT + (1.0 - AMBIENT) * max(0.0, dot(n, uSun));
  if (isRoof) light *= ROOF_GAIN;
  float up = clamp((y - groundY) / max(yTop - groundY, 1e-6), 0.0, 1.0);
  float foot = isRoof ? 1.0 : FOOT_DARKEN + (1.0 - FOOT_DARKEN) * up;

  // Colour: the class, then a roof tone and a wall tone by the building's hash.
  float area = wM * dM;
  float cls = hM >= ${glsl(TOWER_MIN_HEIGHT_M)} ? 3.0
    : (area > ${glsl(SHED_MIN_AREA_M2)} && hM < ${glsl(SHED_MAX_HEIGHT_M)}) ? 1.0
    : (area < ${glsl(HOUSE_MAX_AREA_M2)} && hM < ${glsl(HOUSE_MAX_HEIGHT_M)}) ? 0.0 : 2.0;
  float u = seed / 256.0;
  int roofIx = int(cls) * ${BUILDING_PALETTE_TONES} + int(floor(u * ${glsl(BUILDING_PALETTE_TONES)}));
  int wallIx = int(cls) * ${BUILDING_PALETTE_TONES} + int(floor(fract(u * 7.31 + 0.37) * ${glsl(BUILDING_PALETTE_TONES)}));
  vec3 roof = uRoof[roofIx];
  vec3 wall = uWall[wallIx];
  if (uGroundOn > 0.5) {
    // The ground's local tone: its hue, and a little of its lightness. Sampled once at the centre; the photo's own roof is there.
    vec3 g = pow(texture2D(uGround, vec2(aPos.x * uGridInv.x, 1.0 - aPos.y * uGridInv.y)).rgb, vec3(1.0 / 2.2));
    float gLum = dot(g, vec3(0.299, 0.587, 0.114));
    vec3 hue = clamp(g / max(gLum, 0.05), vec3(0.7), vec3(1.4));
    float lum = mix(1.0, clamp(gLum / 0.35, 0.75, 1.25), ${glsl(GROUND_LIGHT)});
    roof = mix(roof, roof * hue, ${glsl(GROUND_HUE_ROOF)}) * lum;
    wall = mix(wall, wall * hue, ${glsl(GROUND_HUE_WALL)}) * lum;
  }
  float jitter = 1.0 + (fract(u * 13.7 + 0.11) - 0.5) * ${glsl(LIGHTNESS_SPREAD)};
  roof *= jitter;
  wall *= jitter;
  // A building standing in a filled neighborhood takes part of its tint, like the tree sprites (all of it, there).
  vec3 vTint = roof;
${HOOD_SPRITE_BODY}
  roof = mix(roof, vTint, ${glsl(HOOD_SHARE)});
  vTint = wall;
${HOOD_SPRITE_BODY}
  wall = mix(wall, vTint, ${glsl(HOOD_SHARE)});
  // The property layer: its colour replaces the palette and the neighborhood tint on the buildings (the ground keeps its fill).
  if (uPropMode > 0.5) {
    vec3 pc = uPropMuted * 0.94;
    if (aProp > 0.5) {
      if (uPropMode < 1.5) {
        float t = clamp((aProp - 1.0) / 254.0, 0.0, 1.0) * 4.0;
        int k = int(min(floor(t), 3.0));
        pc = mix(uPropRamp[k], uPropRamp[k + 1], t - float(k));
      } else if (uPropMode < 2.5) {
        pc = aProp < 1.5 ? uPropStrong : aProp < 2.5 ? uPropPale : uPropMuted;
      } else {
        pc = uPropStatus[int(clamp(aProp - 1.0, 0.0, 6.0) + 0.5)];
      }
    }
    // The clicked lot: the accent colour, lifted so it reads on every face.
    if (aSel > 0.5) pc = uPropSel;
    roof = pc;
    wall = pc * (aSel > 0.5 ? 1.0 : 0.88);
  }
  vColour = (isRoof ? roof : wall) * (light * foot);
  vWxRoof = isRoof ? 1.0 : 0.0;
  vWxLight = light * foot;
}
`;

const FRAGMENT_SHADER = /* glsl */ `
varying vec3 vColour;
varying float vWxRoof;
varying float vWxLight;
void main() {
  vec3 col = vColour;
#ifdef DULUTH_WX_FOG
  // Weather (weatherGlsl.ts adds the declarations): roofs turn white under snow, walls stay; wet walls and roofs darken a little.
  if (uWxOn > 0.5) {
    col *= 1.0 - 0.18 * uWxWet;
    col = mix(col, vec3(0.88, 0.9, 0.94) * min(vWxLight, 1.1), uWxRoofSnow * vWxRoof);
  }
#endif
  gl_FragColor = vec4(col, 1.0);
}
`;

// ---- the layer ---------------------------------------------------------------------------------------

export interface BuildingUniforms {
  [name: string]: { value: unknown };
  uOrigin: { value: Vector2 };
  uUnitKm: { value: number };
  uGridInv: { value: Vector2 };
  uExag: { value: number };
  uStructExag: { value: number };
  uPxPerRad: { value: number };
  uSun: { value: Vector3 };
  uRoof: { value: Vector3[] };
  uWall: { value: Vector3[] };
  uGround: { value: Texture | null };
  uGroundOn: { value: number };
  uPropMode: { value: number };
  uPropRamp: { value: Vector3[] };
  uPropStatus: { value: Vector3[] };
  uPropStrong: { value: Vector3 };
  uPropPale: { value: Vector3 };
  uPropMuted: { value: Vector3 };
  uPropSel: { value: Vector3 };
  uRoofOn: { value: number };
}

/**
 * Every building, as one box in one draw call. Not part of the y-scaled terrain group (that would stretch the buildings): the
 * shader stands each on `ground x exaggeration` and gives it `height x structureExaggeration`, both from uniforms, so the slider
 * costs no work on the CPU. `setView` keeps the draw to a prefix of the file.
 */
export class BuildingLayer {
  readonly group = new Group();
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly material: ShaderMaterial;
  readonly uniforms: BuildingUniforms;
  readonly packed: PackedBuildings;
  /** The tail sizes the prefix rule reads, metres (see `tailSizesM`), for the current exaggeration's height factor. */
  tails: Float32Array;
  private readonly tailCache = new Map<number, Float32Array>();
  private pxPerRad = 1000;
  /** One property code per building (`aProp`); all zero until the property layer sets them. */
  private readonly propCodes: Uint8Array;
  /** One byte per building (`aSel`): 1 on the clicked lot. */
  private readonly selFlags: Uint8Array;

  constructor(
    frame: TerrainFrame,
    heights: ArrayLike<number>,
    step: number,
    private readonly records: BuildingRecords,
    private readonly prefixCounts: readonly number[],
    exaggeration = 5,
    /** The neighborhood overlay's uniforms, shared with the ground so one assignment reaches both. */
    hood: HoodUniforms = makeHoodUniforms(),
  ) {
    const { width, height } = frame.meta;
    const { groundM, reliefM } = groundAndRelief(records, heights, { width, height, step, kmPerPx: frame.kmPerPx });
    this.packed = packBuildings(records, groundM, reliefM);
    this.tails = this.tailsFor(structureExaggeration(exaggeration));

    const box = boxGeometryData();
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(box.position, 3));
    geometry.setAttribute('normal', new BufferAttribute(box.normal, 3));
    geometry.setIndex(new BufferAttribute(box.index, 1));
    geometry.setAttribute('aPos', new InstancedBufferAttribute(this.packed.pos, 4, false));
    geometry.setAttribute('aSize', new InstancedBufferAttribute(this.packed.size, 4, false));
    this.propCodes = new Uint8Array(records.count);
    geometry.setAttribute('aProp', new InstancedBufferAttribute(this.propCodes, 1, false));
    this.selFlags = new Uint8Array(records.count);
    geometry.setAttribute('aSel', new InstancedBufferAttribute(this.selFlags, 1, false));
    geometry.instanceCount = records.count;

    const aff = buildingAffine(frame);
    const sun = lightDirection();
    this.uniforms = {
      uOrigin: { value: new Vector2(aff.origin[0], aff.origin[1]) },
      uUnitKm: { value: aff.unitKm },
      uGridInv: { value: new Vector2(1 / (width * BUILDING_POSITION_QUANTUM), 1 / (height * BUILDING_POSITION_QUANTUM)) },
      uExag: { value: exaggeration },
      uStructExag: { value: structureExaggeration(exaggeration) },
      uPxPerRad: { value: this.pxPerRad },
      uSun: { value: new Vector3(sun[0], sun[1], sun[2]) },
      uRoof: { value: paletteUniform('roof') },
      uWall: { value: paletteUniform('wall') },
      uGround: { value: null },
      uGroundOn: { value: 0 },
      uPropMode: { value: 0 },
      uPropRamp: { value: [0, 1, 2, 3, 4].map(() => new Vector3()) },
      uPropStatus: { value: [0, 1, 2, 3, 4, 5, 6].map(() => new Vector3()) },
      uPropStrong: { value: new Vector3() },
      uPropPale: { value: new Vector3() },
      uPropMuted: { value: new Vector3() },
      uPropSel: { value: new Vector3(0.13, 0.83, 0.93) },
      uRoofOn: { value: 0 },
      ...hood,
    };
    this.material = new ShaderMaterial({
      name: 'buildings',
      vertexShader: vertexShader(false),
      fragmentShader: FRAGMENT_SHADER,
      uniforms: this.uniforms,
      transparent: false,
      depthTest: true,
      depthWrite: true,
    });
    this.mesh = new Mesh(geometry, this.material);
    this.mesh.frustumCulled = false; // the instances span the whole map
    this.group.add(this.mesh);

    // The pitched roofs: a second instanced pass over the same instance data, drawn only while `setRoofs(true)`.
    const prism = roofGeometryData();
    const roofGeometry = new InstancedBufferGeometry();
    roofGeometry.setAttribute('position', new BufferAttribute(prism.position, 3));
    roofGeometry.setAttribute('normal', new BufferAttribute(prism.normal, 3));
    roofGeometry.setIndex(new BufferAttribute(prism.index, 1));
    for (const name of ['aPos', 'aSize', 'aProp', 'aSel']) roofGeometry.setAttribute(name, geometry.getAttribute(name) as InstancedBufferAttribute);
    roofGeometry.instanceCount = records.count;
    this.roofMaterial = new ShaderMaterial({ name: 'building-roofs', vertexShader: vertexShader(true), fragmentShader: FRAGMENT_SHADER, uniforms: this.uniforms });
    this.roofMesh = new Mesh(roofGeometry, this.roofMaterial);
    this.roofMesh.frustumCulled = false;
    this.roofMesh.visible = false;
    // A child of the box mesh: it follows its visibility, and the group keeps one child.
    this.mesh.add(this.roofMesh);
  }

  readonly roofMesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly roofMaterial: ShaderMaterial;

  /** Pitched roofs on small, low buildings close to the camera (a drawn approximation; the property layer turns them on). */
  setRoofs(on: boolean): void {
    this.uniforms.uRoofOn.value = on ? 1 : 0;
    this.roofMesh.visible = on;
  }

  /** The inner ground's texture, for the local tone under each building; call again when the ground repaints into another one. */
  setGround(texture: Texture): void {
    this.uniforms.uGround.value = texture;
    this.uniforms.uGroundOn.value = 1;
  }

  setExaggeration(f: number): void {
    this.uniforms.uExag.value = f;
    this.uniforms.uStructExag.value = structureExaggeration(f);
    this.tails = this.tailsFor(structureExaggeration(f));
  }

  /** The tails for one height factor, computed once per value (the slider has 19 steps). */
  private tailsFor(factor: number): Float32Array {
    const key = Math.round(factor * 1000);
    let t = this.tailCache.get(key);
    if (!t) {
      t = tailSizesM(this.records, this.prefixCounts, factor);
      this.tailCache.set(key, t);
    }
    return t;
  }

  /**
   * The property layer's colours (issue #55): `mode` 0 off (the palette as before), 1 value ramp, 2 categories, 3 status (seven colours, one per
   * designation), 4 licensed premises (the same seven-colour palette: five groups, then muted). `codes` has one byte per building (`buildingCodes`); colours are sRGB 0..1, the ramp low to high (five stops).
   */
  /** The clicked lot's buildings (`selectedFlags`), drawn in the accent colour while the property layer is on. */
  setPropertySelection(flags: Uint8Array): void {
    if (flags.length !== this.selFlags.length) return;
    this.selFlags.set(flags);
    (this.mesh.geometry.getAttribute('aSel') as InstancedBufferAttribute).needsUpdate = true;
  }

  setProperty(
    mode: 0 | 1 | 2 | 3 | 4,
    codes: Uint8Array | null,
    colours?: { ramp: readonly (readonly number[])[]; strong: readonly number[]; pale: readonly number[]; muted: readonly number[]; status?: readonly (readonly number[])[] },
  ): void {
    this.uniforms.uPropMode.value = mode;
    if (codes && codes.length === this.propCodes.length) {
      this.propCodes.set(codes);
      const attr = this.mesh.geometry.getAttribute('aProp') as InstancedBufferAttribute;
      attr.needsUpdate = true;
    }
    if (colours) {
      colours.ramp.forEach((c, i) => this.uniforms.uPropRamp.value[i]?.set(c[0] ?? 0, c[1] ?? 0, c[2] ?? 0));
      colours.status?.forEach((c, i) => this.uniforms.uPropStatus.value[i]?.set(c[0] ?? 0, c[1] ?? 0, c[2] ?? 0));
      this.uniforms.uPropStrong.value.set(colours.strong[0] ?? 0, colours.strong[1] ?? 0, colours.strong[2] ?? 0);
      this.uniforms.uPropPale.value.set(colours.pale[0] ?? 0, colours.pale[1] ?? 0, colours.pale[2] ?? 0);
      this.uniforms.uPropMuted.value.set(colours.muted[0] ?? 0, colours.muted[1] ?? 0, colours.muted[2] ?? 0);
    }
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
  }

  /** CSS pixels per radian of the camera's vertical field of view; call on resize. */
  setPixelsPerRadian(v: number): void {
    this.pxPerRad = v;
    this.uniforms.uPxPerRad.value = v;
  }

  /**
   * Draw the prefix of the file the camera needs: its distance to the orbit target, the angle it looks down by and its vertical
   * field of view. Returns the count drawn.
   */
  setView(distanceKm: number, elevationRad: number, fovDeg: number): number {
    const near = nearestViewDistanceKm(distanceKm, elevationRad, fovDeg);
    // While the property layer highlights buildings, all are drawn: a highlighted one may lie beyond the prefix.
    const n = this.uniforms.uPropMode.value > 1.5 ? this.records.count : Math.min(this.records.count, buildingPrefixCount(near, this.pxPerRad, this.prefixCounts, this.tails));
    this.mesh.geometry.instanceCount = n;
    this.roofMesh.geometry.instanceCount = n;
    return n;
  }

  /** Boxes drawn now, their triangles, the draw calls (one) and the GPU bytes per building. */
  get stats(): { shown: number; triangles: number; drawCalls: number; bytesPerBuilding: number } {
    const shown = this.mesh.geometry.instanceCount;
    return { shown, triangles: shown * 10, drawCalls: 1, bytesPerBuilding: BUILDING_BYTES };
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.roofMesh.geometry.dispose();
    this.roofMaterial.dispose();
  }
}
