/**
 * Forest drawn by the ground itself. `scripts/build-canopy-map.mjs` bakes one small PNG per elevation grid from the USGS 3DEP
 * lidar canopy (red = cover in 32 levels, green = canopy height in metres); this module loads it and adds a "forest stage" to
 * the terrain's own fragment shader, so the forest costs no geometry and no draw call.
 *
 * The stage, per pixel: the lidar cover is thresholded against low-frequency noise, so stands get ragged natural edges and partial
 * cover becomes clumps and gaps. Inside the forest a cellular crown field (one dome per cell, world space) is lit from the
 * hillshade sun with a normal taken from the dome, so every crown has a lit and a shaded side and the gaps are dark. The crown
 * size follows the pixel footprint (two adjacent octaves blended, so it never pops) and is clamped to real crown sizes; where a
 * crown would be too small for the screen the crown contrast fades out instead of aliasing. The colour is pulled toward a
 * conifer / broadleaf palette that varies over the land, open ground just down-sun of forest is darkened as if in its shadow,
 * and the crown lookup slides a little with the view direction (parallax), scaled by the canopy height.
 *
 * Everything except `loadCanopyMap` and `ForestStage` is pure.
 */

import { LinearFilter, NoColorSpace, TextureLoader, Vector2, Vector3, type MeshBasicMaterial, type Texture } from 'three';
import { z } from 'zod';
import type { GridIdentity } from './photo';
import { assetUrl } from './terrain';

// ---- the baked file ----------------------------------------------------------------------------

export const CANOPY_MAP_VERSION = 1;

const GridSchema = z.object({
  zoom: z.int().min(1).max(22),
  originPx: z.object({ x: z.number(), y: z.number() }),
  width: z.int().positive(),
  height: z.int().positive(),
});

/** The sidecar of a baked canopy map, parsed at the boundary. Unknown keys (input hashes, statistics) are dropped. */
export const CanopyMapJsonSchema = z.object({
  format: z.literal('duluth-canopy-map', { error: 'the canopy map format must be duluth-canopy-map' }),
  version: z.literal(CANOPY_MAP_VERSION, { error: `the canopy map version must be ${CANOPY_MAP_VERSION}` }),
  /** The elevation grid the map was cut for: one pixel per elevation cell. */
  grid: GridSchema,
  encoding: z.object({
    coverChannel: z.literal('r'),
    coverLevels: z.int().min(2).max(256),
    heightChannel: z.literal('g'),
    heightStepM: z.number().positive(),
    heightMaxM: z.number().positive(),
  }),
  png: z.object({
    file: z.string().regex(/^[a-z0-9-]+\.png$/, { error: 'the canopy map file name is not a plain .png name' }),
    bytes: z.int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }),
});

export type CanopyMapJson = z.infer<typeof CanopyMapJsonSchema>;

/** Null when the map was cut for exactly this elevation grid; otherwise the first difference found. */
export function canopyGridMismatch(map: GridIdentity, terrain: GridIdentity): string | null {
  if (map.zoom !== terrain.zoom) return `the canopy map is for zoom ${map.zoom}, the terrain is zoom ${terrain.zoom}`;
  if (map.originPx.x !== terrain.originPx.x || map.originPx.y !== terrain.originPx.y) {
    return `the canopy map is for originPx ${map.originPx.x},${map.originPx.y}, the terrain is ${terrain.originPx.x},${terrain.originPx.y}`;
  }
  if (map.width !== terrain.width || map.height !== terrain.height) {
    return `the canopy map was cut for a ${map.width}x${map.height} grid, the terrain is ${terrain.width}x${terrain.height}`;
  }
  return null;
}

/** The PNG's URL with the first 16 hex digits of its hash, so a cached old image is never paired with a new sidecar. */
export function canopyPngUrl(header: { png: { file: string; sha256: string } }): string {
  return `${assetUrl(`terrain/${header.png.file}`)}?v=${header.png.sha256.slice(0, 16)}`;
}

export interface CanopyMap {
  header: CanopyMapJson;
  texture: Texture;
}

/**
 * Fetch, check and upload one canopy map. Throws with a plain reason on any failure. The sidecar is revalidated on every load;
 * the PNG's URL carries its hash. The texture is data, not colour: no colour-space conversion, linear filtering, no mipmaps, and
 * not flipped, so v = 0 is the north row.
 */
export async function loadCanopyMap(name: 'duluth-canopy' | 'duluth-outer-canopy', grid: GridIdentity): Promise<CanopyMap> {
  const res = await fetch(assetUrl(`terrain/${name}.json`), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${name}.json: HTTP ${res.status}`);
  const parsed = CanopyMapJsonSchema.safeParse(await res.json());
  if (!parsed.success) throw new Error(`${name}.json is not valid: ${z.prettifyError(parsed.error)}`);
  const header = parsed.data;
  const mismatch = canopyGridMismatch(header.grid, grid);
  if (mismatch) throw new Error(mismatch);
  let texture: Texture;
  try {
    texture = await new TextureLoader().loadAsync(canopyPngUrl(header));
  } catch {
    throw new Error(`${header.png.file} could not be loaded`);
  }
  const img = texture.image as { width?: number; height?: number } | null;
  if (img?.width !== header.grid.width || img?.height !== header.grid.height) {
    throw new Error(`${header.png.file} is ${img?.width}x${img?.height}, its sidecar says ${header.grid.width}x${header.grid.height}`);
  }
  texture.colorSpace = NoColorSpace;
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return { header, texture };
}

// ---- crown size from the pixel footprint ----------------------------------------------------------

/** The crown grain aimed at, pixels per crown cell. */
export const CROWN_GRAIN_PX = 6;
/** The smallest crown cell, km (a real crown of about 10 m), and the largest drawn; beyond it the crown contrast fades out. */
export const CROWN_MIN_KM = 0.01;
export const CROWN_MAX_KM = 0.16;
const CROWN_TOP_LEVEL = Math.log2(CROWN_MAX_KM / CROWN_MIN_KM);
/** The level is clamped just below the top, so `floor` never lands on it from rounding and the shader agrees. */
const LEVEL_EPS = 1e-4;

export interface CrownOctaves {
  /** The smaller cell size, km, and the next one up (twice as large). */
  lo: number;
  hi: number;
  /** Weight of `hi`; `lo` has 1 - t. */
  t: number;
  /** 1 while crowns fit the screen, falling to 0 over one octave above the largest crown. */
  contrast: number;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The two crown octaves for a pixel footprint (km per pixel). The fragment shader does the same sum. */
export function crownOctaves(footprintKm: number): CrownOctaves {
  const level = Math.log2(Math.max(footprintKm, 1e-9) * CROWN_GRAIN_PX / CROWN_MIN_KM);
  const clamped = Math.min(Math.max(level, 0), CROWN_TOP_LEVEL - LEVEL_EPS);
  const k = Math.floor(clamped);
  const lo = CROWN_MIN_KM * 2 ** k;
  return { lo, hi: lo * 2, t: clamped - k, contrast: 1 - smoothstep(CROWN_TOP_LEVEL, CROWN_TOP_LEVEL + 1, level) };
}

/** How much of the crown pattern of cell size `sizeKm` shows (0..1). Used to prove the blend has no jumps. */
export function crownWeightAt(o: CrownOctaves, sizeKm: number): number {
  const same = (a: number) => Math.abs(a - sizeKm) < sizeKm * 1e-6;
  return ((same(o.lo) ? 1 - o.t : 0) + (same(o.hi) ? o.t : 0)) * o.contrast;
}

// ---- sprite fade -------------------------------------------------------------------------------------

/** A tree sprite is full size from this many pixels tall and shrinks to nothing at `SPRITE_FADE_TO_PX`. */
export const SPRITE_FADE_FROM_PX = 9;
export const SPRITE_FADE_TO_PX = 5;

/** Size factor of a sprite `px` pixels tall (at patch scale 1). The tree vertex shader does the same sum. */
export function spriteFade(px: number): number {
  return smoothstep(SPRITE_FADE_TO_PX, SPRITE_FADE_FROM_PX, px);
}

// ---- the shader stage ----------------------------------------------------------------------------------

/** The marker `MapScene` looks for in a failed program's source, to tell a ground shader error from another one. */
export const FOREST_SHADER_MARKER = 'DULUTH_FOREST_GROUND';

const glsl = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));


/**
 * GLSL shared by the ground's forest stage and the tree sprites, so both draw the same forest: hashes, band-limited noise, the
 * cellular crown field and the forest palette. Needs `uniform float uRecolour` declared by the includer (it is here).
 */
export const FOREST_COMMON_GLSL = /* glsl */ `
uniform float uRecolour;
// Hashes without sine (Dave Hoskins), stable for cell ids in the thousands.
float fHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 fHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float fNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(fHash12(i), fHash12(i + vec2(1.0, 0.0)), u.x), mix(fHash12(i + vec2(0.0, 1.0)), fHash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
// Noise of period scaleKm that fades to its mean (0.5) as the pixel footprint nears the period: band-limited, never shimmers.
float fNoiseBL(vec2 p, float scaleKm, float foot) {
  return mix(fNoise(p / scaleKm), 0.5, smoothstep(0.15, 0.5, foot / scaleKm));
}
// One octave of crowns, cell size s (any unit): (dome height, its gradient in cell units, crown hash for brightness and hue).
// Centres are jittered over the whole cell, radii vary 0.32..1.0, and about one cell in eight is always a gap.
vec4 fCrowns(vec2 p, float s, float keepShare) {
  vec2 q = p / s;
  vec2 i = floor(q);
  vec2 f = q - i;
  float best = -1.0;
  vec2 grad = vec2(0.0);
  float bright = 1.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 id = i + o;
      vec2 c = o + fHash22(id) - f;
      float r = 0.32 + 0.68 * fHash12(id + 17.0);
      float keep = step(fHash12(id + 5.3), keepShare) * step(0.12, fHash12(id + 63.1));
      float dome = mix(-1.0, 1.0 - dot(c, c) / (r * r), keep);
      if (dome > best) {
        best = dome;
        grad = 2.0 * c / (r * r);
        bright = fHash12(id + 41.0);
      }
    }
  }
  return vec4(best, grad, bright);
}
// The forest colour at world position p (km) for a base colour col (linear RGB): pulled toward conifer stands (dark blue-green) or
// broadleaf stands (lighter yellow-green), varying over the land, keeping the base colour's brightness. uRecolour 0 keeps col.
vec3 fForestColour(vec3 col, vec2 p, float foot) {
  float stand = smoothstep(0.35, 0.65, fNoiseBL(p + 21.0, 1.6, foot) * 0.7 + fNoiseBL(p + 5.0, 0.35, foot) * 0.3);
  vec3 pal = mix(vec3(0.020, 0.052, 0.034), vec3(0.075, 0.110, 0.030), stand);
  float lumC = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float lumP = dot(pal, vec3(0.2126, 0.7152, 0.0722));
  return mix(col, pal * clamp(lumC / max(lumP, 1e-4), 0.55, 1.6), 0.55 * uRecolour);
}
`;

const VERTEX_DECL = /* glsl */ `
#define ${FOREST_SHADER_MARKER} 1
varying vec3 vForestWorld;
`;
const VERTEX_BODY = /* glsl */ `
vForestWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
`;

const FRAGMENT_DECL = /* glsl */ `
#define ${FOREST_SHADER_MARKER} 1
uniform sampler2D uCanopy;
uniform vec2 uCanopyOrigin;
uniform vec2 uCanopySpan;
uniform float uHeightScale;
uniform float uForestOn;
uniform float uExag;
uniform vec3 uSun;
varying vec3 vForestWorld;
const float CROWN_GRAIN_PX = ${glsl(CROWN_GRAIN_PX)};
const float CROWN_MIN_KM = ${glsl(CROWN_MIN_KM)};
const float CROWN_TOP_LEVEL = ${glsl(CROWN_TOP_LEVEL)};
const float LEVEL_EPS = ${glsl(LEVEL_EPS)};

${FOREST_COMMON_GLSL}
// Cover (0..1) and canopy height (m) at a world position (km, x east, z south).
vec2 fCanopy(vec2 p) {
  vec4 t = texture2D(uCanopy, (p - uCanopyOrigin) / uCanopySpan);
  return vec2(t.r, t.g * uHeightScale);
}
// The ragged forest mask: cover thresholded against low-frequency noise.
float fMask(float cover, vec2 p, float foot) {
  float n = 0.55 * fNoiseBL(p + 11.7, 0.42, foot) + 0.3 * fNoiseBL(p + 3.1, 0.13, foot) + 0.15 * fNoiseBL(p, 0.045, foot);
  float th = 0.06 + 0.56 * n;
  float aa = 0.035 + 0.5 * foot / 0.045;
  return smoothstep(th - aa, th + aa, cover);
}
`;

const FRAGMENT_BODY = /* glsl */ `
{
  vec2 fp = vForestWorld.xz;
  vec2 fw = fwidth(fp);
  float foot = max(max(fw.x, fw.y), 1e-6);
  if (uForestOn > 0.5) {
    vec2 ch = fCanopy(fp);
    float mask = fMask(ch.x, fp, foot);
    // Edge shadow: forest a short step toward the sun, as tall as the step, shades open ground here.
    vec2 sunXZ = normalize(uSun.xz + 1e-6);
    float tanAlt = uSun.y / max(length(uSun.xz), 1e-3);
    float stepKm = 0.016 * uExag / tanAlt;
    vec2 sp = fp + sunXZ * stepKm;
    vec2 sh = fCanopy(sp);
    float shadow = fMask(sh.x, sp, foot) * smoothstep(6.0, 16.0, sh.y) * (1.0 - mask);
    vec3 col = diffuseColor.rgb;
    if (mask > 0.001 || ch.x > 0.2) {
      // Parallax: the canopy top is seen where the view ray meets it, a little toward the camera.
      vec3 V = normalize(cameraPosition - vForestWorld);
      vec2 cp = fp + V.xz / max(V.y, 0.35) * (ch.y / 1000.0 * uExag) * 0.5;
      float level = log2(foot * CROWN_GRAIN_PX / CROWN_MIN_KM);
      float lc = clamp(level, 0.0, CROWN_TOP_LEVEL - LEVEL_EPS);
      float k = floor(lc);
      float t = lc - k;
      float contrast = 1.0 - smoothstep(CROWN_TOP_LEVEL, CROWN_TOP_LEVEL + 1.0, level);
      float s = CROWN_MIN_KM * exp2(k);
      float keepShare = 0.35 + 0.9 * mask;
      vec4 a = fCrowns(cp, s, keepShare);
      vec4 b = fCrowns(cp, 2.0 * s, keepShare);
      vec4 cr = mix(a, b, t);
      float h = cr.x;
      vec3 n = h > 0.0 ? normalize(vec3(-0.9 * cr.y, 1.0, -0.9 * cr.z)) : vec3(0.0, 1.0, 0.0);
      float lambert = max(dot(n, uSun), 0.0);
      float flatL = 0.42 + 0.58 * uSun.y;
      float lit = (0.42 + 0.58 * lambert) / flatL;
      float ao = mix(0.42, 1.0, smoothstep(-0.2, 0.6, h));
      // Each crown its own brightness and a slight hue: some yellower, some bluer.
      vec3 crownTint = mix(vec3(0.82, 0.9, 0.95), vec3(1.15, 1.12, 0.82), cr.w) * mix(0.68, 1.22, fract(cr.w * 7.31));
      vec3 crown = lit * ao * mix(vec3(1.0), crownTint, step(0.0, h));
      // Stand scale (a few hundred metres): clumps and gaps whose height field catches the sun on its sun side. It carries the
      // structure where crowns are too small to draw, and tints the crowns a little near by. Band-limited like all the noise.
      float sa = 0.65 * fNoiseBL(fp + 31.0, 0.32, foot) + 0.35 * fNoiseBL(fp + 17.0, 0.11, foot);
      vec2 sq = fp + sunXZ * 0.04;
      float sb = 0.65 * fNoiseBL(sq + 31.0, 0.32, foot) + 0.35 * fNoiseBL(sq + 17.0, 0.11, foot);
      float standShade = mix(0.58, 1.0, smoothstep(0.3, 0.7, sa)) * clamp(1.0 + 2.4 * (sb - sa), 0.72, 1.32);
      vec3 shade = mix(vec3(standShade * 0.86), crown * mix(0.88, 1.06, sa), contrast) * 0.9;
      // Clumps of a few crowns, lighter or darker together, so the crown field is not a regular pebble pattern.
      shade *= mix(0.82, 1.12, fNoiseBL(cp + 9.0, 0.055, foot));
      vec3 tinted = fForestColour(col, fp, foot);
      vec3 forest = tinted * shade;
      // Ground in a gap of a forested area is shaded understorey, not bare photo.
      vec3 under = mix(col, tinted * 0.8, 0.8) * 0.78;
      col = mix(mix(col, under, smoothstep(0.2, 0.6, ch.x)), forest, mask);
    }
    col *= 1.0 - 0.32 * shadow;
    diffuseColor.rgb = col;
  }
}
`;

export interface ForestUniforms {
  [name: string]: { value: unknown };
  uCanopy: { value: Texture };
  uCanopyOrigin: { value: Vector2 };
  uCanopySpan: { value: Vector2 };
  /** Metres per unit of the normalised green channel: 255 x the height step. */
  uHeightScale: { value: number };
  uForestOn: { value: number };
  uRecolour: { value: number };
  uExag: { value: number };
  uSun: { value: Vector3 };
}

/** Shared switches: one object per switch, handed to every material, so one assignment reaches them all. */
export interface ForestSwitches {
  uForestOn: { value: number };
  uRecolour: { value: number };
  uExag: { value: number };
  uSun: { value: Vector3 };
}

/**
 * Add the forest stage to a `MeshBasicMaterial` (its map stays the base colour; vertex colours, transparency and texture
 * swapping keep working). `key` keeps its program apart from the plain materials'. Undo with `removeForestStage`.
 */
export function addForestStage(material: MeshBasicMaterial, uniforms: ForestUniforms, key: string): void {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_DECL}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_DECL}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${FRAGMENT_BODY}`);
  };
  material.customProgramCacheKey = () => `duluth-forest-${key}`;
  material.needsUpdate = true;
}

/** Take the forest stage off again: the plain material as it was. */
export function removeForestStage(material: MeshBasicMaterial): void {
  material.onBeforeCompile = () => {};
  material.customProgramCacheKey = () => 'duluth-plain';
  material.needsUpdate = true;
}
