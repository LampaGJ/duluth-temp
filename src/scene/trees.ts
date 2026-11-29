/**
 * Simulated tree cover. `scripts/build-trees.mjs` bakes one file of tiny 8-byte records (a position, a height, a
 * type, a patch scale and a tint) from USGS 3DEP lidar canopy cover and height (`scripts/build-canopy.mjs`; the aerial photo's
 * greenness only where there is no lidar); this module loads it and draws every tree as an "impostor sprite".
 *
 * Each tree is one flat rectangle (two triangles) that turns to face the camera. The vertex shader rebuilds the
 * tree from 12 bytes (position, ground height, tree height, type, tint, patch scale) and sizes the rectangle so it just holds the
 * tree's outline at the current viewing angle. The fragment shader then draws that outline: the outline a cone
 * (types 3 and 4, conifers) or an upright ellipsoid (types 0 to 2, broadleaf) would have from where the camera is,
 * so a tree is a crown seen from the side and a round disc seen from above. All trees are one draw call, and the
 * vertical exaggeration is one number handed to the shader, so the slider costs no work on the CPU.
 *
 * A real tree is far below one pixel at this scale, so each sprite stands for a patch of forest and is drawn larger
 * than life (see `treeScale`). Inside the inner map a patch is one block (about 104 m); outside it the patch grows with
 * the distance from the inner map's edge, up to `maxScale` blocks wide, and each record stores its own patch scale. The scene has no lights; the shader shades each outline as if it were round, from the
 * same sun direction as the terrain's hillshade. Edges are smoothed with alpha to coverage when the canvas is
 * multisampled, so the trees need no sorting and no blending.
 *
 * Everything except `loadTrees` and `TreeLayer` is pure.
 */

import {
  AddEquation,
  BufferAttribute,
  CustomBlending,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  ShaderMaterial,
  Vector2,
  Vector3,
  ZeroFactor,
} from 'three';
import { z } from 'zod';
import type { TerrainFrame } from '../geo';
import type { GridIdentity } from './photo';
import { FOREST_COMMON_GLSL, SPRITE_FADE_FROM_PX, SPRITE_FADE_TO_PX } from './forest';
import { HOOD_SPRITE_BODY, HOOD_SPRITE_DECL, makeHoodUniforms, type HoodUniforms } from './hoodOverlay';
import { LIGHT_ALTITUDE_DEG, LIGHT_AZIMUTH_DEG } from './shade';
import { assetUrl } from './terrain';

/** Bytes per record: u16 x, u16 y, u8 heightM, u8 (type in the low 3 bits, scaleQ in the high 5), u16 RGB565 tint. Little-endian. */
export const TREE_RECORD_BYTES = 8;
/** The layout version of the sidecar: 1 was the 10-byte record with an RGB888 tint, 2 had one block size inside the inner map and one outside, and no scaleQ. */
export const TREES_LAYOUT_VERSION = 3;
/** Types 0 to 2 are broadleaf, 3 and 4 conifer. */
export const TREE_TYPE_COUNT = 5;
/** Bits of byte 5 that hold the type; scaleQ is the rest. */
const TYPE_MASK = 7;
const TYPE_BITS = 3;
/** scaleQ has 5 bits: 0 is the inner block, 31 is the maximum patch scale. */
export const SCALE_Q_MAX = 31;

// ---- the baked file ----------------------------------------------------------------------------

const GridSchema = z.object({
  zoom: z.int().min(1).max(22),
  originPx: z.object({ x: z.number(), y: z.number() }),
  width: z.int().positive(),
  height: z.int().positive(),
});

/**
 * The sidecar of the baked tree file, parsed at the boundary. Unknown keys (the bake's parameters, the input hashes)
 * are dropped: the page needs only the layout, the counts, the block sizes and the grids the positions refer to.
 */
export const TreesJsonSchema = z
  .object({
    format: z.literal('duluth-trees'),
    version: z.literal(TREES_LAYOUT_VERSION, { error: `the tree file layout version must be ${TREES_LAYOUT_VERSION}` }),
    record: z.object({ bytes: z.literal(TREE_RECORD_BYTES) }),
    /** The first `inner` records are inside the inner map, the rest are in the outer disc. */
    counts: z.object({
      total: z.int().min(0),
      inner: z.int().min(0),
      outer: z.int().min(0),
      byType: z.array(z.int().min(0)).length(TREE_TYPE_COUNT),
    }),
    /**
     * The patch rule. `baseM` is the side of the block the trees were placed on (the inner block), metres. A tree stands for
     * a patch `1 + scaleQ / 31 x (maxScale - 1)` blocks wide; the patch grew from 1 at the inner map's edge to `maxScale`
     * `blendKm` km outside it.
     */
    blocks: z.object({
      baseM: z.number().positive(),
      maxScale: z.number().min(1, { error: 'blocks.maxScale must be at least 1' }),
      blendKm: z.number().positive(),
    }),
    /** The square that bounds the outer disc: positions are fractions (0..65535) of it. `grid` is the outer elevation grid it equals. */
    box: z.object({
      bboxSR: z.literal(3857),
      bbox: z.object({ xmin: z.number(), ymin: z.number(), xmax: z.number(), ymax: z.number() }),
      grid: GridSchema,
    }),
    /** The inner elevation grid the inner trees were placed on. */
    innerGrid: GridSchema,
    bin: z.object({ file: z.string().regex(/^[a-z0-9-]+\.bin$/), bytes: z.int().min(0), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  })
  .refine(
    (h) =>
      h.counts.total === h.counts.inner + h.counts.outer &&
      h.counts.total === h.counts.byType.reduce((a, b) => a + b, 0) &&
      h.bin.bytes === h.counts.total * TREE_RECORD_BYTES,
    { error: 'the tree counts and the file size do not add up' },
  );

export type TreesJson = z.infer<typeof TreesJsonSchema>;

export interface TreeRecords {
  count: number;
  /** Position across the box, 0..65535, west to east. */
  x: Uint16Array;
  /** Position across the box, 0..65535, north to south. */
  y: Uint16Array;
  heightM: Uint8Array;
  type: Uint8Array;
  /** Patch scale step, 0..31 (see `patchScaleOf`); 0 for every inner tree. */
  scaleQ: Uint8Array;
  /** sRGB bytes, three per tree (widened from the file's RGB565). */
  rgb: Uint8Array;
}

export interface TreeData {
  header: TreesJson;
  records: TreeRecords;
}

/** Widen an RGB565 value to three bytes by bit replication (0 stays 0, full 5 or 6 bits become 255). */
export function unpackRgb565(v: number): [number, number, number] {
  const r5 = (v >> 11) & 31;
  const g6 = (v >> 5) & 63;
  const b5 = v & 31;
  return [(r5 << 3) | (r5 >> 2), (g6 << 2) | (g6 >> 4), (b5 << 3) | (b5 >> 2)];
}

/** The patch scale (in blocks) that a stored step stands for: `1 + q / 31 x (maxScale - 1)`. The vertex shader does the same sum. */
export function patchScaleOf(scaleQ: number, maxScale: number): number {
  return 1 + (scaleQ / SCALE_Q_MAX) * (maxScale - 1);
}

/** A plain message when the sidecar is an old layout (version 1 or 2), else null. Checked before the schema so the reason is not a schema dump. */
export function oldLayoutMessage(raw: unknown): string | null {
  const version = typeof raw === 'object' && raw !== null ? (raw as { version?: unknown }).version : undefined;
  if (version === 1 || version === 2) {
    return `duluth-trees.json is an old layout (version ${version}); this page reads layout version ${TREES_LAYOUT_VERSION} (8-byte records with a patch scale). Rebuild the tree file with npm run build:trees.`;
  }
  return null;
}

/** Decode `count` records. Throws when the buffer is not exactly that long or a record has an unknown type (byte 5, low 3 bits). */
export function decodeTrees(buffer: ArrayBuffer, count: number): TreeRecords {
  if (buffer.byteLength !== count * TREE_RECORD_BYTES) {
    throw new Error(`the tree file is ${buffer.byteLength} bytes, ${count} trees need ${count * TREE_RECORD_BYTES} bytes`);
  }
  const view = new DataView(buffer);
  const out: TreeRecords = {
    count,
    x: new Uint16Array(count),
    y: new Uint16Array(count),
    heightM: new Uint8Array(count),
    type: new Uint8Array(count),
    scaleQ: new Uint8Array(count),
    rgb: new Uint8Array(count * 3),
  };
  for (let i = 0; i < count; i++) {
    const o = i * TREE_RECORD_BYTES;
    const byte5 = view.getUint8(o + 5);
    const type = byte5 & TYPE_MASK;
    if (type >= TREE_TYPE_COUNT) throw new Error(`tree ${i} has type ${type}, only 0 to ${TREE_TYPE_COUNT - 1} exist`);
    out.x[i] = view.getUint16(o, true);
    out.y[i] = view.getUint16(o + 2, true);
    out.heightM[i] = view.getUint8(o + 4);
    out.type[i] = type;
    out.scaleQ[i] = byte5 >> TYPE_BITS;
    const [r, g, b] = unpackRgb565(view.getUint16(o + 6, true));
    out.rgb[i * 3] = r;
    out.rgb[i * 3 + 1] = g;
    out.rgb[i * 3 + 2] = b;
  }
  return out;
}

/** Null when two grids are the same crop; otherwise the first difference found. */
export function gridMismatch(expected: GridIdentity, actual: GridIdentity): string | null {
  if (expected.zoom !== actual.zoom) return `the trees are for zoom ${expected.zoom}, the terrain is zoom ${actual.zoom}`;
  if (expected.originPx.x !== actual.originPx.x || expected.originPx.y !== actual.originPx.y) {
    return `the trees are for originPx ${expected.originPx.x},${expected.originPx.y}, the terrain is ${actual.originPx.x},${actual.originPx.y}`;
  }
  if (expected.width !== actual.width || expected.height !== actual.height) {
    return `the trees were cut for a ${expected.width}x${expected.height} grid, the terrain is ${actual.width}x${actual.height}`;
  }
  return null;
}

/** The URL of the record file: its name plus the first 16 hex digits of its hash, so a new file is a new URL and a cached old one is never paired with a new sidecar. */
export function treeBinUrl(header: { bin: { file: string; sha256: string } }): string {
  return `${assetUrl(`terrain/${header.bin.file}`)}?v=${header.bin.sha256.slice(0, 16)}`;
}

/**
 * Fetch the record file and check its length. A wrong length (a stale half of the file pair in some cache) is retried
 * once with `cache: 'reload'`; if it is still wrong, the error names both byte counts.
 */
export async function fetchTreeRecords(
  url: string,
  expectedBytes: number,
  fetchFn: (url: string, init?: RequestInit) => Promise<Response> = (u, i) => fetch(u, i),
): Promise<ArrayBuffer> {
  let got = 0;
  for (const init of [undefined, { cache: 'reload' } as RequestInit]) {
    const res = await fetchFn(url, init);
    if (!res.ok) throw new Error(`tree records: HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength === expectedBytes) return buf;
    got = buf.byteLength;
  }
  throw new Error(`the tree record file is ${got} bytes, but its metadata says ${expectedBytes} bytes (a stale copy of one of the two files)`);
}

/**
 * Fetch and check the baked tree file. Throws with a plain reason on any failure; the caller warns once and the
 * map stays without trees. The sidecar is revalidated on every load; the records' URL carries their hash.
 */
export async function loadTrees(innerGrid: GridIdentity): Promise<TreeData> {
  const metaRes = await fetch(assetUrl('terrain/duluth-trees.json'), { cache: 'no-cache' });
  if (!metaRes.ok) throw new Error(`tree metadata: HTTP ${metaRes.status}`);
  const raw: unknown = await metaRes.json();
  const old = oldLayoutMessage(raw);
  if (old) throw new Error(old);
  const parsed = TreesJsonSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`tree metadata duluth-trees.json is not valid: ${z.prettifyError(parsed.error)}`);
  const header = parsed.data;
  const mismatch = gridMismatch(header.innerGrid, innerGrid);
  if (mismatch) throw new Error(`the tree file does not fit the terrain: ${mismatch}`);
  const buf = await fetchTreeRecords(treeBinUrl(header), header.counts.total * TREE_RECORD_BYTES);
  return { header, records: decodeTrees(buf, header.counts.total) };
}

// ---- size on screen ----------------------------------------------------------------------------

/**
 * Scale-up of a tree's real size, so a tree drawn for a patch of 104 m or more reads from the camera (a real tree is far below
 * one pixel). With the five shapes below, a typical lidar tree (13 m, `TYPICAL_TREE_HEIGHT_M`: the mean height in the baked
 * file is 12.8 m) at the default exaggeration of 5 has a canopy about 0.55 of its block wide: 0.013 km x 2.1 x 5 =
 * 0.1365 km tall in the world, times a mean canopy ratio of 0.82 = 0.112 km, of a block of 0.2 km (the share is the same for
 * any block size, because the scale grows with the block). A 35 m tree at 5x would be wider than its block and is clamped to it.
 */
export const TREE_SIZE_BOOST = 2.1;
/** The height, metres, `TREE_SIZE_BOOST` is tuned for: the mean tree height of the lidar bake (median 12 m inner, 14 m outer). */
export const TYPICAL_TREE_HEIGHT_M = 13;
/** The block size the scale rule is written against, km. A patch of any other size (the 104 m inner block, or up to `maxScale` times that outside) scales the rule with it, so the canopy share of its patch does not change. */
export const REFERENCE_BLOCK_KM = 0.2;

/**
 * Uniform scale of one tree instance, km per unit of the unit-height shape: `heightM / 1000 x TREE_SIZE_BOOST x
 * exaggeration`, times the size of the tree's patch relative to the reference block (`blockKm` is the patch side: the base
 * block times the tree's patch scale), and never more than makes the canopy (`canopyRatio` x scale) wider than the patch.
 */
export function treeScale(heightM: number, exaggeration: number, blockKm: number, canopyRatio: number): number {
  const raw = (heightM / 1000) * TREE_SIZE_BOOST * exaggeration * (blockKm / REFERENCE_BLOCK_KM);
  return Math.min(raw, blockKm / canopyRatio);
}

/** Canopy width as a share of the block width. */
export function canopyFraction(heightM: number, exaggeration: number, blockKm: number, canopyRatio: number): number {
  return (treeScale(heightM, exaggeration, blockKm, canopyRatio) * canopyRatio) / blockKm;
}

// ---- shading -----------------------------------------------------------------------------------------

/** Brightness floor from the light: a face that looks away from the sun still keeps this much. */
const AMBIENT = 0.62;
/** Brightness at the foot of a tree, relative to its top. */
const FOOT_DARKEN = 0.8;
/** Brightness of a sprite in forest colours, tuned by measurement so sprites match the ground forest around them. */
export const SPRITE_FOREST_GAIN = 2.4;
/** The tint is multiplied by this (in sRGB, like the photo's own dimming) so trees read as canopy over the photo. */
export const TREE_TINT = 1;

/** Unit vector toward the sun in world axes (x east, y up, z south): the hillshade's light, from shade.ts. */
export function lightDirection(): [number, number, number] {
  const az = (LIGHT_AZIMUTH_DEG * Math.PI) / 180;
  const alt = (LIGHT_ALTITUDE_DEG * Math.PI) / 180;
  return [Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt)];
}

/** Brightness 0..1 of a surface point: `0.62 + 0.38 max(0, n . L)`, a little darker toward the foot (`heightFraction` 0 at the foot, 1 at the top). The shader does the same sum. */
export function vertexBrightness(normal: readonly [number, number, number], heightFraction: number): number {
  const l = lightDirection();
  const dot = normal[0] * l[0] + normal[1] * l[1] + normal[2] * l[2];
  const light = AMBIENT + (1 - AMBIENT) * Math.max(0, dot);
  const foot = FOOT_DARKEN + (1 - FOOT_DARKEN) * Math.min(1, Math.max(0, heightFraction));
  return light * foot;
}

// ---- the five shapes, as outlines -------------------------------------------------------------------

/** Crown width / tree height of each type: three broadleaf proportions, then two conifers. */
export const TREE_WIDTHS: readonly number[] = [0.95, 0.8, 1.1, 0.45, 0.6];
/** Types from this one up are conifers (a cone); below it, broadleaf (an upright ellipsoid). */
const FIRST_CONIFER = 3;

/*
 * The outline functions below work in "half-width units" (lengths divided by half the crown width), with x across the
 * screen and y up the tree's axis on screen, the foot of the tree at the origin. `sinP` is the sine of the angle the
 * camera looks down at the tree (0 from the side, 1 from straight above). Each returns a value that is negative inside
 * the outline and positive outside; the shaders compute exactly the same thing.
 */

/** The smallest half-height of the base ellipse, so a side view keeps a sliver of base instead of dividing by zero. */
const MIN_E = 1e-3;

/** The rectangle that holds both outlines: across -1..1, along `low`..`high`. */
export function spriteExtent(ratio: number, sinP: number): { across: number; low: number; high: number } {
  const cosP = Math.sqrt(Math.max(0, 1 - sinP * sinP));
  const e = Math.max(sinP, MIN_E);
  return { across: 1, low: -e, high: (2 / ratio) * cosP + e };
}

/** A cone (conifer): the outline of its base disc (an ellipse of half-height `sinP`) joined to its apex. */
export function coniferField(x: number, y: number, ratio: number, sinP: number): number {
  const cosP = Math.sqrt(Math.max(0, 1 - sinP * sinP));
  const e = Math.max(sinP, MIN_E);
  const yp = y / e;
  const a = ((2 / ratio) * cosP) / e;
  const f1 = Math.hypot(x, yp) - 1;
  if (a <= 1) return f1;
  const c = Math.sqrt(1 - 1 / (a * a));
  const f2 = Math.max(Math.abs(x) * c + yp / a - 1, 1 / a - yp);
  return Math.min(f1, f2);
}

/** An upright ellipsoid (broadleaf), half-axes 1 across and `1 / ratio` up, standing on the foot: on screen an ellipse. */
export function broadleafField(x: number, y: number, ratio: number, sinP: number): number {
  const cosP = Math.sqrt(Math.max(0, 1 - sinP * sinP));
  const hh = 1 / ratio;
  const b = Math.sqrt(hh * hh * cosP * cosP + sinP * sinP);
  return Math.hypot(x, (y - hh * cosP) / b) - 1;
}

// ---- packed instance data -----------------------------------------------------------------------------

/** Ground heights are stored as `(metres + 100) x 32` in 16 bits: 1/32 m steps from -100 m to about 1,948 m. */
export function encodeGround(m: number): number {
  if (!Number.isFinite(m)) return 0;
  return Math.min(65535, Math.max(0, Math.round((m + 100) * 32)));
}

export function decodeGround(q: number): number {
  return q / 32 - 100;
}

export interface PackedTrees {
  /** Four u16 per tree: x16, y16, ground (see `encodeGround`), heightM + 256 x type. */
  pos: Uint16Array;
  /** Four bytes per tree: the sRGB tint, then scaleQ (0..31; 0 for an inner tree), which the shader rebuilds as `a x 255 / 31`. */
  tint: Uint8Array;
}

/** Pack the records into the 12 bytes per tree the shader reads. `groundM` is metres per record (NaN when not known yet: stored as 0). */
export function packTrees(records: TreeRecords, groundM: Float32Array): PackedTrees {
  const n = records.count;
  const pos = new Uint16Array(n * 4);
  const tint = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    pos[i * 4] = records.x[i] as number;
    pos[i * 4 + 1] = records.y[i] as number;
    pos[i * 4 + 2] = encodeGround(groundM[i] as number);
    pos[i * 4 + 3] = (records.heightM[i] as number) + 256 * (records.type[i] as number);
    tint[i * 4] = records.rgb[i * 3] as number;
    tint[i * 4 + 1] = records.rgb[i * 3 + 1] as number;
    tint[i * 4 + 2] = records.rgb[i * 3 + 2] as number;
    tint[i * 4 + 3] = records.scaleQ[i] as number;
  }
  return { pos, tint };
}

// ---- ground ------------------------------------------------------------------------------------------

/**
 * Bilinear height at (u, v), in grid pixels from the crop's north-west corner (sample (i, j) sits at i + 0.5, j + 0.5),
 * clamped to the edge samples. The arithmetic of `elevationAt` in geo.ts, without the lon/lat step.
 */
export function sampleHeights(heights: Float32Array, width: number, height: number, u: number, v: number): number {
  const fi = Math.min(Math.max(u - 0.5, 0), width - 1);
  const fj = Math.min(Math.max(v - 0.5, 0), height - 1);
  const i0 = Math.floor(fi);
  const j0 = Math.floor(fj);
  const i1 = Math.min(i0 + 1, width - 1);
  const j1 = Math.min(j0 + 1, height - 1);
  const tx = fi - i0;
  const ty = fj - j0;
  const h = (i: number, j: number) => heights[j * width + i] ?? 0;
  const top = h(i0, j0) * (1 - tx) + h(i1, j0) * tx;
  const bottom = h(i0, j1) * (1 - tx) + h(i1, j1) * tx;
  return top * (1 - ty) + bottom * ty;
}

/**
 * World position (km) of a point given as a fraction (0..1) across a grid's box. The terrain frame is linear in the
 * Web Mercator pixels of its zoom, so another zoom's pixels scale by a power of two.
 */
export function treeWorldXZ(frame: TerrainFrame, box: GridIdentity, fx: number, fy: number): { x: number; z: number } {
  const k = 2 ** (frame.meta.zoom - box.zoom);
  const gx = (box.originPx.x + fx * box.width) * k;
  const gy = (box.originPx.y + fy * box.height) * k;
  const cx = frame.meta.originPx.x + frame.meta.width / 2;
  const cy = frame.meta.originPx.y + frame.meta.height / 2;
  return { x: (gx - cx) * frame.kmPerPx, z: (gy - cy) * frame.kmPerPx };
}

/** `treeWorldXZ` as an affine map: world x = origin[0] + span[0] x fx, world z = origin[1] + span[1] x fy. The shader uses this form. */
export function treeAffine(frame: TerrainFrame, box: GridIdentity): { origin: [number, number]; span: [number, number] } {
  const a = treeWorldXZ(frame, box, 0, 0);
  const b = treeWorldXZ(frame, box, 1, 1);
  return { origin: [a.x, a.z], span: [b.x - a.x, b.z - a.z] };
}

// ---- the shaders --------------------------------------------------------------------------------------

/** A number as a GLSL float literal. */
const glsl = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/** The marker `MapScene` looks for in a failed program's source, to tell a tree shader error from another one. */
export const TREE_SHADER_MARKER = 'DULUTH_TREE_SPRITE';

const VERTEX_SHADER = /* glsl */ `
#define ${TREE_SHADER_MARKER} 1
const float SPRITE_FOREST_GAIN = ${glsl(SPRITE_FOREST_GAIN)};
${FOREST_COMMON_GLSL}
${HOOD_SPRITE_DECL}
const float TREE_SIZE_BOOST = ${glsl(TREE_SIZE_BOOST)};
const float REFERENCE_BLOCK_KM = ${glsl(REFERENCE_BLOCK_KM)};
attribute vec4 aPos;   // x16, y16, ground (1/32 m from -100 m), heightM + 256 * type
attribute vec4 aTint;  // sRGB tint, a: scaleQ / 255 (scaleQ 0 to 31, the patch scale step)
uniform vec2 uOrigin;
uniform vec2 uSpan;
uniform float uExag;
uniform float uBaseBlockKm;
uniform float uMaxScale;
uniform float uWidths[${TREE_WIDTHS.length}];
uniform vec3 uSun;
uniform float uFadeOn;    // 1: shrink sprites that are small on screen (the ground's forest texture takes over)
uniform float uPxPerRad;  // CSS pixels per radian of the camera's vertical field
varying vec2 vXY;      // position in the sprite, half-width units, foot at the origin
varying vec3 vShape;   // e = sin(pitch), H = apex height on screen, hh = half the tree height
varying vec2 vPitch;   // sin, cos of the pitch
varying float vConifer;
varying vec3 vTint;
varying vec3 vMottle;  // crown mottling: seed xy, and 1 when the forest stage is on
varying vec3 vSun;     // the sun in the sprite's axes: across, up the axis, toward the camera
varying vec3 vWxTreeWorld;
void main() {
  float type = floor(aPos.w / 256.0);
  float hM = aPos.w - 256.0 * type;
  float ratio = uWidths[int(type)];
  float q = aTint.a * 255.0 / ${glsl(SCALE_Q_MAX)};
  float blockKm = uBaseBlockKm * (1.0 + q * (uMaxScale - 1.0));
  float s = min(hM / 1000.0 * TREE_SIZE_BOOST * uExag * (blockKm / REFERENCE_BLOCK_KM), blockKm / ratio);
  float halfW = 0.5 * s * ratio;
  vec3 base = vec3(
    uOrigin.x + uSpan.x * (aPos.x / 65535.0),
    (aPos.z / 32.0 - 100.0) / 1000.0 * uExag,
    uOrigin.y + uSpan.y * (aPos.y / 65535.0));
  vec4 mv = modelViewMatrix * vec4(base, 1.0);
  // Shrink a sprite to nothing between ${SPRITE_FADE_FROM_PX} and ${SPRITE_FADE_TO_PX} px tall, judged at patch scale 1 so the large far patch trees go too.
  float s1 = min(hM / 1000.0 * TREE_SIZE_BOOST * uExag * (uBaseBlockKm / REFERENCE_BLOCK_KM), uBaseBlockKm / ratio);
  float px = s1 * uPxPerRad / max(-mv.z, 1e-4);
  halfW *= uFadeOn > 0.5 ? smoothstep(${glsl(SPRITE_FADE_TO_PX)}, ${glsl(SPRITE_FADE_FROM_PX)}, px) : 1.0;
  vec3 toCam = cameraPosition - base;
  float sinP = clamp(toCam.y / max(length(toCam), 1e-6), 0.0, 1.0);
  float cosP = sqrt(max(0.0, 1.0 - sinP * sinP));
  vec2 axis = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xy;
  float axisLen = length(axis);
  axis = axisLen > 1e-4 ? axis / axisLen : vec2(0.0, 1.0);
  vec2 across = vec2(axis.y, -axis.x);
  float e = max(sinP, ${glsl(MIN_E)});
  float hh = 1.0 / ratio;
  float H = 2.0 * hh * cosP;
  float x = position.x;
  float y = mix(-e, H + e, position.y);
  vec3 viewPos = mv.xyz + vec3((across * x + axis * y) * halfW, 0.0);
  gl_Position = projectionMatrix * vec4(viewPos, 1.0);
  // Pull only the depth toward the camera, so the ground in front of the foot does not cut the lower part of the sprite.
  // The last term is for slopes: seen from above, ground rising up to twice the half-width across the crown (a slope of
  // about 63 degrees, common at 5x exaggeration) would otherwise cut the uphill half of the disc.
  float d = s * sinP + halfW * cosP + 2.0 * halfW * sinP;
  vec4 biased = projectionMatrix * vec4(viewPos.xy, min(viewPos.z + d, 0.5 * viewPos.z), 1.0);
  gl_Position.z = max(biased.z / biased.w, -0.9999) * gl_Position.w;
  // The weather's fog takes the foot's world position: the biased depth would put the sprite nearer than it is.
  vWxTreeWorld = base;
  vec3 sunView = (viewMatrix * vec4(uSun, 0.0)).xyz;
  vSun = vec3(dot(sunView.xy, across), dot(sunView.xy, axis), sunView.z);
  vXY = vec2(x, y);
  vShape = vec3(e, H, hh);
  vPitch = vec2(sinP, cosP);
  vConifer = type > ${glsl(FIRST_CONIFER - 0.5)} ? 1.0 : 0.0;
  vTint = aTint.rgb;
  vMottle = vec3(fract(aPos.xy * 0.0137) * 97.0, uFadeOn);
  if (uFadeOn > 0.5) {
    // With the ground's forest stage on, a sprite takes the forest colour of the ground it stands on (the same palette function,
    // at this position), with a little of its baked tint for variety. Linear for the palette, back to sRGB for the output.
    vec3 baked = pow(aTint.rgb, vec3(2.2));
    vec3 forest = fForestColour(baked, base.xz, 0.0);
    vTint = pow(mix(forest, baked, 0.2) * SPRITE_FOREST_GAIN, vec3(1.0 / 2.2));
  }
  // A sprite standing in a filled neighborhood takes its tint, like the ground around it.
${HOOD_SPRITE_BODY}
}
`;

const FRAGMENT_SHADER = /* glsl */ `
${FOREST_COMMON_GLSL}
varying vec3 vMottle;
varying vec3 vWxTreeWorld;
const float AMBIENT = ${glsl(AMBIENT)};
const float FOOT_DARKEN = ${glsl(FOOT_DARKEN)};
const float TREE_TINT = ${glsl(TREE_TINT)};
varying vec2 vXY;
varying vec3 vShape;
varying vec2 vPitch;
varying float vConifer;
varying vec3 vTint;
varying vec3 vSun;
void main() {
  float x = vXY.x;
  float y = vXY.y;
  float e = vShape.x;
  float H = vShape.y;
  float hh = vShape.z;
  float sinP = vPitch.x;
  float cosP = vPitch.y;
  float f;
  vec3 n;
  float frac;
  if (vConifer > 0.5) {
    float yp = y / e;
    float a = H / e;
    f = length(vec2(x, yp)) - 1.0;
    if (a > 1.0) {
      float c = sqrt(1.0 - 1.0 / (a * a));
      f = min(f, max(abs(x) * c + yp / a - 1.0, 1.0 / a - yp));
    }
    // From the side: the slope faces sideways and a little up, narrowing to the apex. From above: a normal that points out from the centre.
    float u = clamp(x / max(1.0 - y / max(H, 1e-3), 0.05), -1.0, 1.0);
    vec3 nSide = vec3(u * 0.85, 0.35, sqrt(max(0.0, 1.0 - 0.7225 * u * u)));
    vec2 r = vec2(x, yp);
    vec3 nTop = vec3(r * 0.7, 1.0);
    float t = sinP * sinP;
    n = normalize(mix(normalize(nSide), normalize(nTop), t));
    frac = mix(clamp(y / max(H, 1e-3), 0.0, 1.0), 1.0 - min(length(r), 1.0), t);
  } else {
    float b = sqrt(hh * hh * cosP * cosP + sinP * sinP);
    float v = (y - hh * cosP) / b;
    f = length(vec2(x, v)) - 1.0;
    float w = sqrt(max(0.0, 1.0 - x * x - v * v));
    // Outside the outline (the soft edge band) the normal stays unit length, so the edge is not brighter than the crown.
    n = vec3(vec2(x, v) / max(1.0, length(vec2(x, v))), w);
    frac = clamp(0.5 + 0.5 * (v * cosP + w * sinP), 0.0, 1.0);
  }
  float fw = fwidth(f);
  float alpha = fw > 0.0 ? clamp(0.5 - f / fw, 0.0, 1.0) : step(f, 0.0);
#ifdef TREE_HARD_EDGE
  if (alpha < 0.5) discard;
  alpha = 1.0;
#else
  if (alpha < 0.02) discard;
#endif
  float light = AMBIENT + (1.0 - AMBIENT) * max(0.0, dot(n, vSun));
  float foot = FOOT_DARKEN + (1.0 - FOOT_DARKEN) * frac;
  // sRGB tint times the shade, written as sRGB, the way the terrain multiplies its photo bytes by its hillshade.
  float mottle = 1.0;
  if (vMottle.z > 0.5) {
    // A leafy crown, not a smooth ball: the crown cells, a few across the sprite, as a brightness term.
    vec4 m = fCrowns(vec2(x, y) + vMottle.xy, 0.34, 0.95);
    mottle = mix(0.8, 1.04, smoothstep(-0.25, 0.6, m.x)) * mix(0.94, 1.06, m.w);
  }
  vec3 treeCol = vTint * (light * foot * TREE_TINT * mottle);
#ifdef DULUTH_WX_FOG
  // Weather (weatherGlsl.ts adds the declarations): snow lies on the upper, outer side of the crown, in clumps.
  if (uWxOn > 0.5 && uWxTreeSnow > 0.0) {
    float upward = smoothstep(0.15, 0.85, n.y * 0.9 + frac * 0.55 - 0.1);
    float clump = fHash12(floor(vec2(x, y) * 5.0 + vMottle.xy * 11.0));
    float s = clamp(uWxTreeSnow * upward * mix(0.55, 1.15, clump) * 1.25, 0.0, 1.0);
    treeCol = mix(treeCol, vec3(0.9, 0.92, 0.96) * (0.6 + 0.4 * light), s);
  }
#endif
  gl_FragColor = vec4(treeCol, alpha);
}
`;

// ---- the layer ----------------------------------------------------------------------------------------

export interface TreeUniforms {
  [name: string]: { value: unknown };
  uOrigin: { value: Vector2 };
  uSpan: { value: Vector2 };
  uExag: { value: number };
  uBaseBlockKm: { value: number };
  uMaxScale: { value: number };
  uWidths: { value: number[] };
  uSun: { value: Vector3 };
  uFadeOn: { value: number };
  uPxPerRad: { value: number };
  uRecolour: { value: number };
}

/**
 * Every tree, as one camera-facing sprite in one draw call. Not part of the y-scaled terrain group (that would stretch
 * the trees): the shader puts each sprite at `ground x exaggeration`, and the exaggeration is a uniform.
 *
 * The inner trees show at once. The outer trees need the outer elevation grid for their ground, so they join when
 * `setOuter` is called; if it never is, they are never shown (the outer records sit after the inner ones, and the draw
 * stops at the inner count until then).
 *
 * `multisampled` says whether the canvas's drawing buffer has samples. Alpha to coverage smooths the edges only then;
 * without it the shader cuts the outline at half coverage instead, so a sprite is never drawn as a rectangle.
 */
export class TreeLayer {
  readonly group = new Group();
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly material: ShaderMaterial;
  readonly uniforms: TreeUniforms;
  /** Crown width / tree height of each of the five types. */
  readonly canopyRatios: number[] = [...TREE_WIDTHS];
  readonly packed: PackedTrees;
  private readonly posAttr: InstancedBufferAttribute;
  private readonly affine: { origin: [number, number]; span: [number, number] };
  private outerShown = false;

  constructor(
    private readonly frame: TerrainFrame,
    private readonly innerHeights: Float32Array,
    private readonly data: TreeData,
    exaggeration: number,
    multisampled: boolean,
    /** The forest stage's recolour switch, shared so one assignment reaches the ground and the sprites. */
    recolour: { value: number } = { value: 1 },
    /** The neighborhood overlay's uniforms, shared with the ground so one assignment reaches both. */
    hood: HoodUniforms = makeHoodUniforms(),
  ) {
    const { header, records } = data;
    const n = records.count;
    const innerCount = header.counts.inner;
    this.affine = treeAffine(frame, header.box.grid);
    const ground = new Float32Array(n).fill(Number.NaN);
    for (let i = 0; i < innerCount; i++) {
      const w = this.worldXZ(i);
      ground[i] = this.innerGroundM(w.x, w.z);
    }
    this.packed = packTrees(records, ground);

    const geometry = new InstancedBufferGeometry();
    // The corner of the quad: x across (-1 or 1), y along (0 at the low end, 1 at the high end).
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.posAttr = new InstancedBufferAttribute(this.packed.pos, 4, false);
    geometry.setAttribute('aPos', this.posAttr);
    geometry.setAttribute('aTint', new InstancedBufferAttribute(this.packed.tint, 4, true));
    geometry.instanceCount = innerCount;

    const sun = lightDirection();
    this.uniforms = {
      uOrigin: { value: new Vector2(this.affine.origin[0], this.affine.origin[1]) },
      uSpan: { value: new Vector2(this.affine.span[0], this.affine.span[1]) },
      uExag: { value: exaggeration },
      uBaseBlockKm: { value: header.blocks.baseM / 1000 },
      uMaxScale: { value: header.blocks.maxScale },
      uWidths: { value: [...TREE_WIDTHS] },
      uSun: { value: new Vector3(sun[0], sun[1], sun[2]) },
      uFadeOn: { value: 0 },
      uPxPerRad: { value: 1000 },
      uRecolour: recolour,
      ...hood,
    };
    this.material = new ShaderMaterial({
      name: 'tree sprites',
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms: this.uniforms,
      defines: multisampled ? {} : { TREE_HARD_EDGE: 1 },
      transparent: false,
      depthTest: true,
      depthWrite: true,
      // The fragment's alpha is the coverage, not a transparency: alpha to coverage would also write it into the drawing
      // buffer, and the browser composites the canvas over the page, so every edge sample would let the page's sky blue
      // through as a pale rim. This blend replaces the colour and keeps the alpha already there (1). It does not make the
      // material transparent: no sorting.
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: ZeroFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
    });
    this.material.alphaToCoverage = multisampled;
    this.mesh = new Mesh(geometry, this.material);
    this.mesh.frustumCulled = false; // the instances span the whole disc
    this.group.add(this.mesh);
  }

  /** World x and z (km) of record `i`. */
  private worldXZ(i: number): { x: number; z: number } {
    const { origin, span } = this.affine;
    const r = this.data.records;
    return { x: origin[0] + span[0] * ((r.x[i] as number) / 65535), z: origin[1] + span[1] * ((r.y[i] as number) / 65535) };
  }

  /** Ground height (metres) from the inner grid at a world position, clamped to its edge. */
  private innerGroundM(x: number, z: number): number {
    const { width, height } = this.frame.meta;
    return sampleHeights(this.innerHeights, width, height, x / this.frame.kmPerPx + width / 2, z / this.frame.kmPerPx + height / 2);
  }

  private insideInner(x: number, z: number): boolean {
    const { width, height } = this.frame.meta;
    const u = x / this.frame.kmPerPx + width / 2;
    const v = z / this.frame.kmPerPx + height / 2;
    return u >= 0 && u <= width && v >= 0 && v <= height;
  }

  /** The stored ground height of record `i`, metres (as the shader reads it). */
  groundM(i: number): number {
    return decodeGround(this.packed.pos[i * 4 + 2] as number);
  }

  /**
   * Add the outer trees, grounded on the outer elevation grid (or on the inner grid where they fall inside the inner map).
   * Returns null when they are added, or a plain reason when the grid is not the one they were placed on.
   */
  setOuter(outer: { meta: GridIdentity; heights: Float32Array }): string | null {
    if (this.outerShown) return null;
    const mismatch = gridMismatch(this.data.header.box.grid, outer.meta);
    if (mismatch) return mismatch;
    const { records, header } = this.data;
    const { width, height } = outer.meta;
    const pos = this.packed.pos;
    for (let i = header.counts.inner; i < records.count; i++) {
      const w = this.worldXZ(i);
      const m = this.insideInner(w.x, w.z)
        ? this.innerGroundM(w.x, w.z)
        : sampleHeights(outer.heights, width, height, ((records.x[i] as number) / 65535) * width, ((records.y[i] as number) / 65535) * height);
      pos[i * 4 + 2] = encodeGround(m);
    }
    this.posAttr.needsUpdate = true;
    this.mesh.geometry.instanceCount = records.count;
    this.outerShown = true;
    return null;
  }

  setExaggeration(f: number): void {
    this.uniforms.uExag.value = f;
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
  }

  /** Shrink sprites that are small on screen (true, when the ground draws the forest) or draw every one at full size (false). */
  setFade(on: boolean): void {
    this.uniforms.uFadeOn.value = on ? 1 : 0;
  }

  /** CSS pixels per radian of the camera's vertical field of view; call on resize. */
  setPixelsPerRadian(v: number): void {
    this.uniforms.uPxPerRad.value = v;
  }

  /** Sprites drawn now, their triangles (two each), the draw calls (one) and the GPU bytes per tree. */
  get stats(): { shown: number; triangles: number; drawCalls: number; bytesPerTree: number } {
    const shown = this.mesh.geometry.instanceCount;
    return { shown, triangles: shown * 2, drawCalls: 1, bytesPerTree: 12 };
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
