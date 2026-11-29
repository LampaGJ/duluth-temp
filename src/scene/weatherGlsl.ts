/**
 * The weather's shader side: ONE shared uniforms object (handed to every material, like the neighborhood overlay's uniforms, so one
 * assignment reaches them all), the fog chunk, and the ground stage (snow cover and wet ground).
 *
 * Fog approach, one for every layer: three's own `scene.fog` is NOT used. Every lit surface ends with `wxFinish(colour, world)`, a
 * height fog (thick at the lake level, thinning upward, integrated along the view ray) plus distance haze, applied to the colour
 * as written (sRGB, after three's colour-space conversion), and a slight overcast flattening of the light. The ground materials
 * pass their world position from the vertex shader; every other material (the tree, building, ribbon and flag `ShaderMaterial`s,
 * the skirt and bridge solids) is patched with `addWeatherFog` / `applyWeatherFog`, which rebuild the world position in the
 * fragment shader from `gl_FragCoord` and the inverse view-projection, so no vertex shader has to change. With weather off the
 * switch `uWxOn` is 0 and every addition is skipped: the pixels are the ones without weather.
 */

import { Matrix4, Vector2, Vector3, type MeshBasicMaterial, type ShaderMaterial, type WebGLProgramParametersWithUniforms } from 'three';
import { SNOW_SHED_FROM_DEG, SNOW_SHED_TO_DEG } from './weather';

/** Markers `MapScene` looks for in a failed program's source. */
export const WX_FOG_MARKER = 'DULUTH_WX_FOG';
export const WX_GROUND_MARKER = 'DULUTH_WX_GROUND';

export interface WeatherUniforms {
  [name: string]: { value: unknown };
  /** 1 while any weather is on; 0 skips every weather sum. */
  uWxOn: { value: number };
  /** Fog and sky colour, sRGB 0..1. */
  uWxFogColor: { value: Vector3 };
  uWxFogDensity: { value: number };
  /** World km (true falloff times the exaggeration). */
  uWxFogFalloff: { value: number };
  uWxHaze: { value: number };
  uWxOvercast: { value: number };
  /** World y of the lake level. */
  uWxLakeY: { value: number };
  uWxExag: { value: number };
  uWxSnow: { value: number };
  uWxTreeSnow: { value: number };
  uWxRoofSnow: { value: number };
  uWxRoadSnow: { value: number };
  uWxWet: { value: number };
  /** Inverse of projection x view, and the drawing buffer size in pixels: the world position from `gl_FragCoord`. */
  uWxInvViewProj: { value: Matrix4 };
  uWxViewport: { value: Vector2 };
}

export function makeWeatherUniforms(): WeatherUniforms {
  return {
    uWxOn: { value: 0 },
    uWxFogColor: { value: new Vector3(0.53, 0.81, 0.92) },
    uWxFogDensity: { value: 0 },
    uWxFogFalloff: { value: 0.6 },
    uWxHaze: { value: 0 },
    uWxOvercast: { value: 0 },
    uWxLakeY: { value: 0.915 },
    uWxExag: { value: 5 },
    uWxSnow: { value: 0 },
    uWxTreeSnow: { value: 0 },
    uWxRoofSnow: { value: 0 },
    uWxRoadSnow: { value: 0 },
    uWxWet: { value: 0 },
    uWxInvViewProj: { value: new Matrix4() },
    uWxViewport: { value: new Vector2(1, 1) },
  };
}

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/** Uniform declarations and the fog sums. Needs three's `cameraPosition` (declared for every non-raw material). */
export const WX_FOG_GLSL = /* glsl */ `
#define ${WX_FOG_MARKER} 1
uniform float uWxOn;
uniform vec3 uWxFogColor;
uniform float uWxFogDensity;
uniform float uWxFogFalloff;
uniform float uWxHaze;
uniform float uWxOvercast;
uniform float uWxLakeY;
uniform float uWxExag;
uniform float uWxSnow;
uniform float uWxTreeSnow;
uniform float uWxRoofSnow;
uniform float uWxRoadSnow;
uniform float uWxWet;
uniform highp mat4 uWxInvViewProj;
uniform vec2 uWxViewport;
// The world position of this fragment, rebuilt from its window position and depth.
highp vec3 wxWorldFromFrag() {
  highp vec4 ndc = vec4(gl_FragCoord.xy / uWxViewport * 2.0 - 1.0, gl_FragCoord.z * 2.0 - 1.0, 1.0);
  highp vec4 w = uWxInvViewProj * ndc;
  return w.xyz / w.w;
}
// The share of fog between the camera and world point wp: height fog e^(-h/H) over the lake integrated along the ray, plus haze.
float wxFogAmount(highp vec3 wp) {
  highp vec3 d = wp - cameraPosition;
  float dist = length(d);
  float H = max(uWxFogFalloff, 1e-3);
  float hc = max(cameraPosition.y - uWxLakeY, 0.0);
  float hp = max(wp.y - uWxLakeY, 0.0);
  float ec = exp(-hc / H);
  float ep = exp(-hp / H);
  float dh = hp - hc;
  float mean = abs(dh) > 1e-4 * H ? H * (ec - ep) / dh : ep;
  float optical = uWxFogDensity * dist * mean + uWxHaze * dist;
  return 1.0 - exp(-optical);
}
// The weather's last step for a colour as written (sRGB): flatter, greyer light under overcast, then the fog.
vec3 wxFinish(vec3 c, highp vec3 wp) {
  if (uWxOn < 0.5) return c;
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(c, vec3(l), 0.28 * uWxOvercast) * (1.0 - 0.1 * uWxOvercast);
  return mix(c, uWxFogColor, wxFogAmount(wp));
}
`;

// ---- the ground stage ----------------------------------------------------------------------------------------

const GROUND_VERTEX_DECL = /* glsl */ `
#define ${WX_GROUND_MARKER} 1
varying vec3 vWxWorld;
`;
const GROUND_VERTEX_BODY = /* glsl */ `
vWxWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
`;

/**
 * Water against land on the ground, for every ground stage that needs it (the weather's snow and wet ground here, the neighborhood
 * fill in hoodOverlay.ts), so the test lives once. Water is flat ground within 0.6 m (true height, the exaggeration taken out) of the
 * lake level, under a true slope of 1.5 degrees; the lake, the bays and the river show as water, an inland lake above the lake level
 * does not. `soft` widens each edge by that many pixels' worth of change (`fwidth`) so a stage that paints on or off by it gets a
 * soft shore; 0 is the hard step. Declared once however many stages include it (the guard), and needs derivatives (fragment only).
 */
export const WATER_GLSL = /* glsl */ `
#ifndef DULUTH_WATER_GLSL
#define DULUTH_WATER_GLSL 1
// True metres above the lake level at world height y (lakeY and y are world km, exaggerated).
float wxAboveM(float y, float lakeY, float ex) {
  return (y - lakeY) / max(ex, 1e-3) * 1000.0;
}
// The true slope in degrees: the facet normal with the exaggeration taken out of its horizontal part.
float wxSlopeDeg(vec3 wp, float ex) {
  float e = max(ex, 1e-3);
  vec3 fn = cross(dFdx(wp), dFdy(wp));
  vec3 tn = normalize(vec3(fn.x / e, abs(fn.y), fn.z / e) + vec3(0.0, 1e-6, 0.0));
  return degrees(acos(clamp(tn.y, 0.0, 1.0)));
}
// 1 on water, 0 on land.
float wxWater(float aboveM, float slopeDeg, float soft) {
  float dA = fwidth(aboveM) * soft;
  float dS = fwidth(slopeDeg) * soft;
  float low = dA > 0.0 ? 1.0 - smoothstep(0.6 - dA, 0.6 + dA, aboveM) : 1.0 - step(0.6, aboveM);
  float gentle = dS > 0.0 ? 1.0 - smoothstep(1.5 - dS, 1.5 + dS, slopeDeg) : 1.0 - step(1.5, slopeDeg);
  return low * gentle;
}
#endif
`;

/**
 * Declared before every other ground stage: the forest stage writes its mask and crown height into `gWxForest` / `gWxCrown`
 * (under `#ifdef DULUTH_WX_GROUND`), and the neighborhood stage reads `gWxSnow` to keep its fill readable over snow.
 */
const GROUND_FRAGMENT_DECL = /* glsl */ `
#define ${WX_GROUND_MARKER} 1
varying vec3 vWxWorld;
float gWxForest = 0.0;
float gWxCrown = -1.0;
float gWxSnow = 0.0;
${WX_FOG_GLSL}
${WATER_GLSL}
float wxHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float wxNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 g = fract(p);
  vec2 u = g * g * (3.0 - 2.0 * g);
  return mix(mix(wxHash(i), wxHash(i + vec2(1.0, 0.0)), u.x), mix(wxHash(i + vec2(0.0, 1.0)), wxHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// Band-limited: fades to its mean as the pixel footprint nears the period, so it never shimmers.
float wxNoiseBL(vec2 p, float scaleKm, float foot) {
  return mix(wxNoise(p / scaleKm), 0.5, smoothstep(0.15, 0.5, foot / scaleKm));
}
// Mirrored by snowCoverAt (weather.ts).
float wxSnowAt(float cover, float slopeDeg, float n) {
  if (cover <= 0.0) return 0.0;
  float keep = 1.0 - smoothstep(${f(SNOW_SHED_FROM_DEG)}, ${f(SNOW_SHED_TO_DEG)}, slopeDeg);
  float v = n * keep;
  float th = 1.0 - 0.9 * cover;
  float drift = smoothstep(th - 0.15, th + 0.15, v);
  float dust = 0.32 * smoothstep(0.0, 0.4, cover) * keep;
  return max(drift, dust);
}
`;

const GROUND_FRAGMENT_BODY = /* glsl */ `
if (uWxOn > 0.5 && (uWxSnow > 0.0 || uWxWet > 0.0)) {
  vec3 col = diffuseColor.rgb;
  vec3 wp = vWxWorld;
  float aboveM = wxAboveM(wp.y, uWxLakeY, uWxExag);
  float slopeDeg = wxSlopeDeg(wp, uWxExag);
  float water = wxWater(aboveM, slopeDeg, 0.0);
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  // Wet: darker, a little more contrast; standing water on the lake untouched.
  float wet = uWxWet * (1.0 - water);
  col = pow(max(col, vec3(0.0)), vec3(1.0 + 0.35 * wet)) * (1.0 - 0.3 * wet);
  if (uWxSnow > 0.0) {
    vec2 p = wp.xz;
    vec2 fw = fwidth(p);
    float foot = max(max(fw.x, fw.y), 1e-6);
    float n = 0.5 * wxNoiseBL(p + 7.0, 0.9, foot) + 0.3 * wxNoiseBL(p + 2.0, 0.23, foot) + 0.2 * wxNoiseBL(p, 0.06, foot);
    // Sunny, bright faces hold a little less, shaded hollows a little more (the hillshade is in the base colour).
    n += 0.12 * clamp((0.09 - lum) / 0.06, -1.0, 1.0);
    // Forest: the crown tops catch snow as the cover grows, their sides, the gaps and the understorey stay dark (conifers shed
    // little onto the ground below), so the forest reads as dark trees with white caps, not as white ground.
    float crownTop = smoothstep(0.2, 0.85, gWxCrown);
    float stand = wxNoiseBL(p + 41.0, 0.5, foot);
    // Canopy snow starts only past a dusting (min keeps the forest green), and some stands stay dark even at max.
    float treeHold = (0.05 + 0.8 * crownTop * smoothstep(0.3, 0.75, stand + 0.3 * uWxSnow)) * smoothstep(0.25, 1.0, uWxSnow);
    float snow = wxSnowAt(uWxSnow, slopeDeg, clamp(n, 0.0, 1.0));
    snow = mix(snow, min(snow, treeHold), gWxForest) * (1.0 - water);
    // Snow keeps the relief: brighter on lit faces, bluish grey in shade; slush is greyer.
    vec3 white = vec3(0.78, 0.82, 0.88) * clamp(0.62 + lum * 4.0, 0.7, 1.08) * (1.0 - 0.18 * wet);
    col = mix(col, white, snow);
    gWxSnow = snow;
  }
  diffuseColor.rgb = col;
}
`;

const GROUND_FRAGMENT_TAIL = /* glsl */ `
gl_FragColor.rgb = wxFinish(gl_FragColor.rgb, vWxWorld);
`;

/** The weather stage, for `applyGroundStages`. `fragmentTail` goes after three's fog chunk (the colour is sRGB there). */
export const WEATHER_STAGE = {
  vertexDecl: GROUND_VERTEX_DECL,
  vertexBody: GROUND_VERTEX_BODY,
  fragmentDecl: GROUND_FRAGMENT_DECL,
  fragmentBody: GROUND_FRAGMENT_BODY,
  fragmentTail: GROUND_FRAGMENT_TAIL,
} as const;

// ---- patching other materials ----------------------------------------------------------------------------------

/** The fragment shader with the fog declarations in front and `wxFinish` as the last statement of `main`. */
export function withWeatherFog(fragmentShader: string, world = 'wxWorldFromFrag()'): string {
  const end = fragmentShader.lastIndexOf('}');
  if (end < 0) return fragmentShader;
  return `${WX_FOG_GLSL}\n${fragmentShader.slice(0, end)}  gl_FragColor.rgb = wxFinish(gl_FragColor.rgb, ${world});\n}${fragmentShader.slice(end + 1)}`;
}

/**
 * Give a `ShaderMaterial` the weather's fog (and its weather uniforms, shared). Once per material. `world` is a GLSL expression for
 * the fragment's world position when the depth is biased (the tree sprites pass their foot); default: rebuilt from the depth.
 */
export function addWeatherFog(material: ShaderMaterial, uniforms: WeatherUniforms, world?: string): void {
  // Patched once: the declarations define `wxFinish` (a layer's own `#ifdef DULUTH_WX_FOG` lines do not count).
  if (material.fragmentShader.includes('vec3 wxFinish(')) return;
  Object.assign(material.uniforms, uniforms);
  material.fragmentShader = withWeatherFog(material.fragmentShader, world);
  material.needsUpdate = true;
}

/** Give a plain `MeshBasicMaterial` the weather's fog, keeping any `onBeforeCompile` it already has. Once per material. */
export function applyWeatherFog(material: MeshBasicMaterial, uniforms: WeatherUniforms, key: string): void {
  const flagged = material as MeshBasicMaterial & { duluthWx?: true };
  if (flagged.duluthWx) return;
  flagged.duluthWx = true;
  const prev = material.onBeforeCompile.bind(material);
  const prevKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer) => {
    prev(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${WX_FOG_GLSL}`)
      .replace('#include <fog_fragment>', '#include <fog_fragment>\n gl_FragColor.rgb = wxFinish(gl_FragColor.rgb, wxWorldFromFrag());');
  };
  material.customProgramCacheKey = () => `${prevKey()}-wx-${key}`;
  material.needsUpdate = true;
}
