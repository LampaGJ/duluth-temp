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

/** The fill's colour over a ground colour (both linear RGB 0..1); the shader's `hoodTint` does the same sum. */
export function fillPaint(base: readonly [number, number, number], hood: readonly [number, number, number]): [number, number, number] {
  const lb = 0.2126 * base[0] + 0.7152 * base[1] + 0.0722 * base[2];
  const k = Math.min(RELIEF_MAX, Math.max(RELIEF_MIN, lb / RELIEF_REF_LUM)) * FILL_LIGHT;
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
vec3 hoodTint(vec3 base, vec3 hood) {
  float lb = dot(base, vec3(0.2126, 0.7152, 0.0722));
  return hood * clamp(lb / ${f(RELIEF_REF_LUM)}, ${f(RELIEF_MIN)}, ${f(RELIEF_MAX)}) * ${f(FILL_LIGHT)};
}
`;

export const HOOD_STAGE = {
  vertexDecl: /* glsl */ `
#define ${HOOD_SHADER_MARKER} 1
varying vec3 vHoodWorld;
`,
  vertexBody: /* glsl */ `
vHoodWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
`,
  fragmentDecl: /* glsl */ `
#define ${HOOD_SHADER_MARKER} 1
varying vec3 vHoodWorld;
uniform float uHoodLakeY;
uniform float uHoodExag;
uniform sampler2D uFieldMap;
uniform float uFieldOn;
uniform vec2 uFieldOrigin;
uniform vec2 uFieldSpan;
const float HOOD_NO_DATA_ALPHA = ${f(NO_DATA_ALPHA_VALUE)};
const float HOOD_FIELD_STRENGTH = ${f(FIELD_STRENGTH)};
${COMMON_GLSL}
${WATER_GLSL}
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
`,
  fragmentBody: /* glsl */ `
{
  vec4 h = hoodAt(vHoodWorld.xz);
  // Water takes no fill and no wash (a town's outline can cover a bay): the weather stage's own test, soft over about a pixel.
  // Computed outside the branches below, because the derivatives need every pixel of a quad to run it.
  float water = wxWater(wxAboveM(vHoodWorld.y, uHoodLakeY, uHoodExag), wxSlopeDeg(vHoodWorld, uHoodExag), 0.5);
  // The continuous field (when loaded): land outside every area takes its colour. Where it shows, the no-data wash is not
  // needed, and an area's fill fades into it over the last FIELD_EDGE_KM of the inner overlay, so the edge draws no line.
  vec4 fld = fieldAt(vHoodWorld.xz);
  float fieldA = fld.a;
  float withField = step(0.003, fieldA);
  // 1 on an area's real fill, 0 on the wash and on empty canvas.
  float filled = smoothstep(HOOD_NO_DATA_ALPHA + 0.02, HOOD_FILL_ALPHA * 0.7, h.a) * mix(1.0, hoodEdge(vHoodWorld.xz), withField);
  if (uHoodOn > 0.5 && h.a > 0.003) {
    vec3 hc = pow(h.rgb, vec3(2.2));
    float line = smoothstep(HOOD_FILL_ALPHA + 0.1, 0.95, h.a);
    float amount = mix(HOOD_FILL_STRENGTH * min(h.a / HOOD_FILL_ALPHA, 1.0), h.a, line);
    vec3 paint = mix(hoodTint(diffuseColor.rgb, hc), hc, line);
#ifdef DULUTH_WX_GROUND
    // Over snow the fill stays a clear tint of its colour, lighter, and lets a little of the white through (0 snow: unchanged).
    paint = mix(paint, mix(paint, vec3(1.0), 0.3), gWxSnow);
    amount *= 1.0 - 0.3 * gWxSnow;
#endif
    amount *= mix(1.0, filled, withField);
    amount *= 1.0 - water;
    diffuseColor.rgb = mix(diffuseColor.rgb, paint, amount);
  }
  if (uHoodOn > 0.5 && fieldA > 0.003) {
    vec3 paint = hoodTint(diffuseColor.rgb, pow(fld.rgb, vec3(2.2)));
    float amount = HOOD_FIELD_STRENGTH * fieldA * (1.0 - filled);
#ifdef DULUTH_WX_GROUND
    paint = mix(paint, mix(paint, vec3(1.0), 0.3), gWxSnow);
    amount *= 1.0 - 0.3 * gWxSnow;
#endif
    amount *= 1.0 - water;
    diffuseColor.rgb = mix(diffuseColor.rgb, paint, amount);
  }
}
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
