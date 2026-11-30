/**
 * The neighborhood overlay: one RGBA canvas over the inner grid with every neighborhood's fill (the scale colour of its average),
 * and the faint no-data wash (no outlines), composited by the inner ground's fragment shader after the forest stage (see
 * groundStages.ts), and mixed into the tree sprites at their foot (trees.ts), so both follow the terrain and cost no geometry.
 *
 * Everything is painted at most `FILL_ALPHA`. The shader draws it as a tint that keeps the ground's own light and dark (photo,
 * hillshade, crowns); water (the ground stage's own test, `WATER_GLSL` in weatherGlsl.ts) takes no fill and no wash; its flat-colour branch for alpha near 1 (outlines, no longer painted) stays for any later use.
 */

import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, Vector2, type Texture } from 'three';
import { NEIGHBORHOOD_QUANTUM, rankOf, type Neighborhood } from './neighborhoodData';
import type { HoodStyle } from './hoods';
import { WATER_GLSL } from './weatherGlsl';

/** The marker `MapScene` looks for in a failed program's source, to tell a neighborhood stage error from another one. */
export const HOOD_SHADER_MARKER = 'DULUTH_HOOD_OVERLAY';

/** Alpha of a fill in the canvas; anything at or below it is a fill, an outline is painted at 1. */
export const FILL_ALPHA = 0.5;
/** Alpha of the no-data wash (see NO_DATA_ALPHA below); here so the shader source can use it. */
const NO_DATA_ALPHA_VALUE = FILL_ALPHA * 0.18;
/** How strongly a fill tints the ground (0..1). */
export const FILL_STRENGTH = 0.85;
/** The ground brightness (linear luminance) at which a fill shows its scale colour unchanged, and the range of the relief. */
export const RELIEF_REF_LUM = 0.08;
export const RELIEF_MIN = 0.65;
export const RELIEF_MAX = 1.12;
/** A fill's lightness at the reference ground (slightly under 1, so pale colours do not glare). */
export const FILL_LIGHT = 0.92;

/**
 * Close up (a small pixel footprint, km per pixel) the relief range widens, so the forest's crowns, their shaded sides and the gaps
 * between them stay readable under a fill: a wider range, around the brightness of dark forest ground instead of typical ground.
 * From `RELIEF_FAR_FOOT_KM` up (the start views, about 10 m per pixel) the range is the old one, so the colour matches the legend;
 * from `RELIEF_NEAR_FOOT_KM` down it is the wide one, and in between the two blend.
 */
export const RELIEF_MIN_NEAR = 0.35;
export const RELIEF_MAX_NEAR = 1.25;
export const RELIEF_REF_LUM_NEAR = 0.045;
export const RELIEF_NEAR_FOOT_KM = 0.0015;
export const RELIEF_FAR_FOOT_KM = 0.005;

/** 1 for a footprint at or under `RELIEF_NEAR_FOOT_KM`, 0 at or over `RELIEF_FAR_FOOT_KM`, smooth between. The shader's `near`. */
export function reliefNearWeight(footprintKm: number): number {
  const t = Math.min(1, Math.max(0, (footprintKm - RELIEF_NEAR_FOOT_KM) / (RELIEF_FAR_FOOT_KM - RELIEF_NEAR_FOOT_KM)));
  return 1 - t * t * (3 - 2 * t);
}

/**
 * The fill's colour over a ground colour (both linear RGB 0..1) at a pixel footprint (km per pixel; default: far, the old range);
 * the shader's `hoodTint` does the same sum. The scale never lifts the brightest channel past what the old range allowed (the
 * glare cap), so a pale warm fill stays a colour, and the near floor keeps a dark cold fill from going black.
 */
export function fillPaint(
  base: readonly [number, number, number],
  hood: readonly [number, number, number],
  footprintKm: number = Infinity,
): [number, number, number] {
  const lb = 0.2126 * base[0] + 0.7152 * base[1] + 0.0722 * base[2];
  const far = Math.min(RELIEF_MAX, Math.max(RELIEF_MIN, lb / RELIEF_REF_LUM));
  const near = Math.min(RELIEF_MAX_NEAR, Math.max(RELIEF_MIN_NEAR, lb / RELIEF_REF_LUM_NEAR));
  const w = reliefNearWeight(footprintKm);
  const peak = Math.max(hood[0], hood[1], hood[2]);
  const k = Math.min((far + (near - far) * w) * FILL_LIGHT, Math.max(RELIEF_MAX * FILL_LIGHT, 1 / Math.max(peak, 1e-3)));
  return [hood[0] * k, hood[1] * k, hood[2] * k];
}

/** Canvas pixels per grid cell: the long side at least 2048 px, at most the GPU's texture limit and 4096. */
export function overlayScale(gridW: number, gridH: number, maxTextureSize: number): number {
  const long = Math.max(gridW, gridH);
  const cap = Math.min(4096, maxTextureSize);
  const k = Math.min(2, cap / long);
  return Math.max(1, k);
}

export interface HoodUniforms {
  [name: string]: { value: unknown };
  uHoodMap: { value: Texture | null };
  uHoodOn: { value: number };
  uHoodOrigin: { value: Vector2 };
  uHoodSpan: { value: Vector2 };
  /** World y of the lake level and the vertical exaggeration: the water test of the ground's weather stage (set with the weather's). */
  uHoodLakeY: { value: number };
  uHoodExag: { value: number };
  /** The continuous temperature field (outerField.ts): colour in rgb, strength (the rim fade) in alpha, over a world square. */
  uFieldMap: { value: Texture | null };
  /** 1 when a field is loaded; 0: the ground looks as it did without one (the no-data wash stays). */
  uFieldOn: { value: number };
  uFieldOrigin: { value: Vector2 };
  uFieldSpan: { value: Vector2 };
}

export function makeHoodUniforms(): HoodUniforms {
  return {
    uHoodMap: { value: null },
    uHoodOn: { value: 0 },
    uHoodOrigin: { value: new Vector2() },
    uHoodSpan: { value: new Vector2(1, 1) },
    uHoodLakeY: { value: 0.915 },
    uHoodExag: { value: 5 },
    uFieldMap: { value: null },
    uFieldOn: { value: 0 },
    uFieldOrigin: { value: new Vector2() },
    uFieldSpan: { value: new Vector2(1, 1) },
  };
}

/** How strongly the field tints land outside every area (0..1): a little under an area fill, so the relief and the forest read. */
export const FIELD_STRENGTH = 0.7;
/** Over this distance inside the inner overlay's edge, km, the area fills give way to the field, so no line marks the edge. */
export const FIELD_EDGE_KM = 4;

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/** Shared by the ground stage and the sprites. */
const COMMON_GLSL = /* glsl */ `
uniform sampler2D uHoodMap;
uniform float uHoodOn;
uniform vec2 uHoodOrigin;
uniform vec2 uHoodSpan;
const float HOOD_FILL_ALPHA = ${f(FILL_ALPHA)};
const float HOOD_FILL_STRENGTH = ${f(FILL_STRENGTH)};
// The overlay at a world position (x, z km); alpha 0 outside the inner grid.
vec4 hoodAt(vec2 p) {
  vec2 uv = (p - uHoodOrigin) / uHoodSpan;
  vec4 h = texture2D(uHoodMap, clamp(uv, 0.0, 1.0));
  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  return vec4(h.rgb, h.a * inside);
}
// A fill's colour: the scale colour itself, made lighter or darker by the ground's brightness around a typical ground brightness,
// within a limited range, so the relief reads through and typical ground shows the true colour. Mirrored by \`fillPaint\`.
// \`nearW\` is 1 close up and 0 from afar (\`reliefNearWeight\`): the range widens as the pixel footprint shrinks, so crowns survive.
// The brightest channel never rises past what the far range allowed (no glare on pale fills).
vec3 hoodTint(vec3 base, vec3 hood, float nearW) {
  float lb = dot(base, vec3(0.2126, 0.7152, 0.0722));
  float farK = clamp(lb / ${f(RELIEF_REF_LUM)}, ${f(RELIEF_MIN)}, ${f(RELIEF_MAX)});
  float closeK = clamp(lb / ${f(RELIEF_REF_LUM_NEAR)}, ${f(RELIEF_MIN_NEAR)}, ${f(RELIEF_MAX_NEAR)});
  float peak = max(max(hood.r, hood.g), hood.b);
  float k = min(mix(farK, closeK, nearW) * ${f(FILL_LIGHT)}, max(${f(RELIEF_MAX * FILL_LIGHT)}, 1.0 / max(peak, 0.001)));
  return hood * k;
}
// Without a footprint (a tree sprite, a building): the far range.
vec3 hoodTint(vec3 base, vec3 hood) {
  return hoodTint(base, hood, 0.0);
}
`;

/**
 * The continuous temperature field and how it shares the land with the area fills, written once. The ground's neighborhood stage
 * (`HOOD_STAGE`) and the tree sprites (`HOOD_SPRITE_FIELD_DECL`, in trees.ts) both include it, so a sprite and the ground under its
 * foot take the same sum and cannot drift apart. It reads the overlay uniforms and constants of `COMMON_GLSL`, which come first.
 */
export const HOOD_FIELD_GLSL = /* glsl */ `
uniform sampler2D uFieldMap;
uniform float uFieldOn;
uniform vec2 uFieldOrigin;
uniform vec2 uFieldSpan;
const float HOOD_NO_DATA_ALPHA = ${f(NO_DATA_ALPHA_VALUE)};
const float HOOD_FIELD_STRENGTH = ${f(FIELD_STRENGTH)};
// The field at a world position: sRGB colour and strength; strength 0 outside its square.
vec4 fieldAt(vec2 p) {
  vec2 uv = (p - uFieldOrigin) / uFieldSpan;
  vec4 v = texture2D(uFieldMap, clamp(uv, 0.0, 1.0));
  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  return vec4(v.rgb, v.a * inside * uFieldOn);
}
// 0 at the inner overlay's edge, 1 from FIELD_EDGE_KM inside it (and outside it, where there is no fill anyway).
float hoodEdge(vec2 p) {
  vec2 uv = (p - uHoodOrigin) / uHoodSpan;
  vec2 km = min(uv, 1.0 - uv) * uHoodSpan;
  return smoothstep(0.0, ${f(FIELD_EDGE_KM)}, min(km.x, km.y));
}
// How an area's fill and the field share a point p. hoodA is the overlay's alpha there (hoodAt(p).a), fieldA the field's strength
// there (fieldAt(p).a). Where the field shows, the no-data wash is not needed, and an area's fill fades into the field over the last
// FIELD_EDGE_KM of the inner overlay, so the edge draws no line.
//   x: what the area fill's weight is multiplied by (1 with no field; else 1 on an area's real fill, 0 on the wash and empty canvas)
//   y: the field's weight (strength, under every real fill), before water or snow take their share
vec2 hoodFieldShare(float hoodA, float fieldA, vec2 p) {
  float withField = step(0.003, fieldA);
  float filled = smoothstep(HOOD_NO_DATA_ALPHA + 0.02, HOOD_FILL_ALPHA * 0.7, hoodA) * mix(1.0, hoodEdge(p), withField);
  return vec2(mix(1.0, filled, withField), HOOD_FIELD_STRENGTH * fieldA * (1.0 - filled));
}
`;

/**
 * Comment lines that bracket every chunk of the stage in a composed program. A compile log names a line, not a stage, so
 * `hoodBlockHasError` looks the line up between these markers to tell this stage's failure from the forest's or the weather's.
 */
export const HOOD_BLOCK_BEGIN = '// DULUTH_HOOD_BEGIN';
export const HOOD_BLOCK_END = '// DULUTH_HOOD_END';

/**
 * Whether the first failing line of a compile log lies inside a neighborhood block of the shader source the log belongs to.
 * `true`: the neighborhood stage is at fault; `false`: another part of the program is; `null`: the log names no line of this source
 * (a link error, an empty log), so the caller decides on other evidence. Reads the `ERROR: 0:<line>:` form (ANGLE, three's own
 * prefix included in the source three hands to the hook).
 */
export function hoodBlockHasError(source: string, log: string): boolean | null {
  const m = /ERROR:\s*\d+:(\d+)/.exec(log);
  if (!m) return null;
  const lines = source.split('\n');
  const at = Number(m[1]) - 1;
  if (at < 0 || at >= lines.length) return null;
  for (let i = at; i >= 0; i--) {
    const t = (lines[i] as string).trim();
    if (t === HOOD_BLOCK_BEGIN) return true;
    if (t === HOOD_BLOCK_END) return false;
  }
  return false;
}

export const HOOD_STAGE = {
  vertexDecl: /* glsl */ `
${HOOD_BLOCK_BEGIN}
#define ${HOOD_SHADER_MARKER} 1
varying vec3 vHoodWorld;
${HOOD_BLOCK_END}
`,
  vertexBody: /* glsl */ `
${HOOD_BLOCK_BEGIN}
vHoodWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
${HOOD_BLOCK_END}
`,
  fragmentDecl: /* glsl */ `
${HOOD_BLOCK_BEGIN}
#define ${HOOD_SHADER_MARKER} 1
varying vec3 vHoodWorld;
uniform float uHoodLakeY;
uniform float uHoodExag;
${COMMON_GLSL}
${HOOD_FIELD_GLSL}
${WATER_GLSL}
${HOOD_BLOCK_END}
`,
  fragmentBody: /* glsl */ `
${HOOD_BLOCK_BEGIN}
{
  vec4 h = hoodAt(vHoodWorld.xz);
  // Water takes no fill and no wash (a town's outline can cover a bay): the weather stage's own test, soft over about a pixel.
  // Computed outside the branches below, because the derivatives need every pixel of a quad to run it.
  float water = wxWater(wxAboveM(vHoodWorld.y, uHoodLakeY, uHoodExag), wxSlopeDeg(vHoodWorld, uHoodExag), 0.5);
  // The pixel footprint (km per pixel), likewise outside the branches: close up the fill's relief range widens (\`reliefNearWeight\`).
  vec2 hoodFw = fwidth(vHoodWorld.xz);
  float nearW = 1.0 - smoothstep(${f(RELIEF_NEAR_FOOT_KM)}, ${f(RELIEF_FAR_FOOT_KM)}, max(max(hoodFw.x, hoodFw.y), 1e-6));
  // The continuous field (when loaded): land outside every area takes its colour. The weights are the shared sum of
  // \`hoodFieldShare\` (HOOD_FIELD_GLSL), the one the tree sprites use too.
  vec4 fld = fieldAt(vHoodWorld.xz);
  float fieldA = fld.a;
  vec2 share = hoodFieldShare(h.a, fieldA, vHoodWorld.xz);
  if (uHoodOn > 0.5 && h.a > 0.003) {
    vec3 hc = pow(h.rgb, vec3(2.2));
    float line = smoothstep(HOOD_FILL_ALPHA + 0.1, 0.95, h.a);
    float amount = mix(HOOD_FILL_STRENGTH * min(h.a / HOOD_FILL_ALPHA, 1.0), h.a, line);
    vec3 paint = mix(hoodTint(diffuseColor.rgb, hc, nearW), hc, line);
#ifdef DULUTH_WX_GROUND
    // Over snow the fill stays a clear tint of its colour, lighter, and lets a little of the white through (0 snow: unchanged).
    paint = mix(paint, mix(paint, vec3(1.0), 0.3), gWxSnow);
    amount *= 1.0 - 0.3 * gWxSnow;
#endif
    amount *= share.x;
    amount *= 1.0 - water;
    diffuseColor.rgb = mix(diffuseColor.rgb, paint, amount);
  }
  if (uHoodOn > 0.5 && fieldA > 0.003) {
    vec3 paint = hoodTint(diffuseColor.rgb, pow(fld.rgb, vec3(2.2)), nearW);
    float amount = share.y;
#ifdef DULUTH_WX_GROUND
    paint = mix(paint, mix(paint, vec3(1.0), 0.3), gWxSnow);
    amount *= 1.0 - 0.3 * gWxSnow;
#endif
    amount *= 1.0 - water;
    diffuseColor.rgb = mix(diffuseColor.rgb, paint, amount);
  }
}
${HOOD_BLOCK_END}
`,
} as const;

/**
 * For the tree sprite vertex shader: tint `vTint` (sRGB) toward the fill under the sprite's foot `base.xz`. Outlines are left
 * out (a sprite on a boundary keeps its colour). Expects `vTint` and `base` in scope.
 */
export const HOOD_SPRITE_DECL = COMMON_GLSL;
export const HOOD_SPRITE_BODY = /* glsl */ `
  if (uHoodOn > 0.5) {
    vec4 hs = hoodAt(base.xz);
    float fillA = hs.a <= HOOD_FILL_ALPHA + 0.05 ? min(hs.a / HOOD_FILL_ALPHA, 1.0) : 0.0;
    if (fillA > 0.003) {
      vec3 lin = pow(vTint, vec3(2.2));
      vec3 t = hoodTint(lin, pow(hs.rgb, vec3(2.2)));
      vTint = pow(mix(lin, t, HOOD_FILL_STRENGTH * fillA), vec3(1.0 / 2.2));
    }
  }
`;

/**
 * For the tree sprite vertex shader, which also has the continuous field: the declarations of `HOOD_SPRITE_DECL` plus the shared
 * field sum (`HOOD_FIELD_GLSL`). The buildings take the plain `HOOD_SPRITE_*` pair: they have no field.
 */
export const HOOD_SPRITE_FIELD_DECL = `${HOOD_SPRITE_DECL}\n${HOOD_FIELD_GLSL}`;
/**
 * The sprite tint with the field: the area fill under the sprite's foot (outlines left out), and outside the areas the continuous
 * field when it is drawn, with the weights the ground's neighborhood stage uses (`hoodFieldShare`). Expects `lin` (linear colour)
 * and `base` in scope.
 */
export const HOOD_SPRITE_FIELD_BODY = /* glsl */ `
  if (uHoodOn > 0.5) {
    vec4 hs = hoodAt(base.xz);
    vec4 fld = fieldAt(base.xz);
    vec2 share = hoodFieldShare(hs.a, fld.a, base.xz);
    float fillA = hs.a <= HOOD_FILL_ALPHA + 0.05 ? min(hs.a / HOOD_FILL_ALPHA, 1.0) : 0.0;
    if (fillA > 0.003) lin = mix(lin, hoodTint(lin, pow(hs.rgb, vec3(2.2))), HOOD_FILL_STRENGTH * fillA * share.x);
    if (fld.a > 0.003) lin = mix(lin, hoodTint(lin, pow(fld.rgb, vec3(2.2))), share.y);
  }
`;

// ---- the canvas ------------------------------------------------------------------------------------------

export interface OverlayTarget {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: CanvasTexture;
  /** Canvas pixels per grid cell. */
  scale: number;
}

export function makeOverlayTarget(gridW: number, gridH: number, maxTextureSize: number, anisotropy: number): OverlayTarget {
  const scale = overlayScale(gridW, gridH, maxTextureSize);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(gridW * scale);
  canvas.height = Math.round(gridH * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available to paint the neighborhoods');
  const texture = new CanvasTexture(canvas);
  // Data in sRGB bytes decoded by the shader; v = 0 is the north row like the canopy maps.
  texture.colorSpace = NoColorSpace;
  texture.flipY = false;
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = anisotropy;
  return { canvas, ctx, texture, scale };
}

function tracePolygons(ctx: CanvasRenderingContext2D, n: Neighborhood, k: number): void {
  ctx.beginPath();
  for (const polygon of n.polygons) {
    for (const ring of polygon) {
      for (let i = 0; i < ring.length; i += 2) {
        const x = ((ring[i] as number) / NEIGHBORHOOD_QUANTUM) * k;
        const y = ((ring[i + 1] as number) / NEIGHBORHOOD_QUANTUM) * k;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
  }
}

/**
 * Alpha of the no-data look in the canvas: a plain, faint neutral wash, far under a fill, so a neighborhood without readings
 * reads as "no data" (greyed, not coloured) without an outline and without a pattern.
 */
export const NO_DATA_ALPHA = NO_DATA_ALPHA_VALUE;
export const NO_DATA_WASH = `rgba(214, 218, 222, ${NO_DATA_ALPHA})`;

/**
 * Paint every area's fill, or the faint no-data wash. No outlines: neighbours of one colour read as one area. The areas with the
 * highest rank (the least specific: towns, then the official neighborhoods) go first and each area first clears its own shape, so an
 * unofficial area replaces the official fill under it instead of blending with it (translucent fills would otherwise add up).
 */
export function paintOverlay(target: OverlayTarget, neighborhoods: readonly Neighborhood[], styles: readonly HoodStyle[]): void {
  const { ctx, canvas, scale: k } = target;
  const byId = new Map(styles.map((s) => [s.id, s]));
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const n of [...neighborhoods].sort((a, b) => rankOf(b) - rankOf(a))) {
    const fill = byId.get(n.id)?.fill ?? null;
    tracePolygons(ctx, n, k);
    ctx.save();
    ctx.clip('evenodd');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    ctx.fillStyle = fill ? `rgba(${fill[0]}, ${fill[1]}, ${fill[2]}, ${FILL_ALPHA})` : NO_DATA_WASH;
    ctx.fill('evenodd');
  }
  target.texture.needsUpdate = true;
}
