/**
 * Falling snow and rain: one instanced draw call each, in a cube that follows the camera (centred a little ahead of it, its side a
 * share of the camera's distance to the orbit target, so the fall reads the same at every zoom). Every position is made in the
 * vertex shader from a per-instance seed, the time and the wind (`wxWrap` folds it into the cube, mirrored by `wrapInVolume`), so a
 * frame costs a few uniform writes and no CPU work per particle. The layer is an `AnimatedLayer`: it wants frames only while it
 * draws something, which `particlesAllowed` decides (never under reduced motion).
 */

import {
  AdditiveBlending,
  BufferAttribute,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NormalBlending,
  ShaderMaterial,
  Vector2,
  Vector3,
  type PerspectiveCamera,
} from 'three';
import type { AnimatedLayer } from './animation';
import { TABLE, type WeatherParams } from './weather';
import { WX_FOG_GLSL, type WeatherUniforms } from './weatherGlsl';

/** The marker `MapScene` looks for in a failed program's source: a failure hides the particles only. */
export const WX_PARTICLE_MARKER = 'DULUTH_WX_PARTICLES';

/** The cube's side as a share of the camera's distance to its target, and how far ahead of the camera its centre sits (in sides). */
export const VOLUME_SHARE = 0.26;
export const VOLUME_AHEAD = 0.45;

const MAX_SNOW = Math.max(...TABLE.snowCount);
const MAX_RAIN = Math.max(...TABLE.rainCount);

/** Deterministic seeds (a fixed-seed LCG): the same flakes on every load. */
function seeds(n: number, salt: number): Float32Array {
  const out = new Float32Array(n * 4);
  let s = (0x9e3779b9 ^ salt) >>> 0;
  for (let i = 0; i < out.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    out[i] = s / 4294967296;
  }
  return out;
}

const COMMON = /* glsl */ `
#define ${WX_PARTICLE_MARKER} 1
attribute vec4 aSeed;
uniform float uTime;
uniform vec3 uCentre;
uniform float uSize;
uniform vec3 uVel;        // volume sides per second (fall plus wind drift)
uniform vec2 uViewPx;     // drawing buffer, pixels
uniform float uPxPerRad;  // drawing-buffer pixels per radian
// Mirrored by wrapInVolume (weather.ts): fold a point into the cube of side s around c.
vec3 wxWrap(vec3 p, vec3 c, float s) {
  return c + (fract((p - c) / s + 0.5) - 0.5) * s;
}
// How far inside the cube (0 at a face, 0.5 at the centre), for a soft fade at the faces instead of popping.
float wxInside(vec3 p, vec3 c, float s) {
  vec3 q = abs((p - c) / s);
  return 0.5 - max(q.x, max(q.y, q.z));
}
`;

const SNOW_VERT = /* glsl */ `
${COMMON}
uniform float uFlakePx;
varying vec2 vCorner;
varying float vAlpha;
void main() {
  // Each flake its own speed (0.7..1.3 of the fall) and a gentle sway, so they do not move as a sheet.
  float speed = 0.7 + 0.6 * aSeed.w;
  vec3 sway = vec3(sin(uTime * (0.6 + aSeed.x) + aSeed.y * 6.283), 0.0, cos(uTime * (0.5 + aSeed.z) + aSeed.x * 6.283)) * 0.012;
  // World-anchored (not camera-anchored), so panning shows parallax; the wrap keeps the cube around the camera full.
  vec3 p = (aSeed.xyz + uVel * speed * uTime + sway) * uSize;
  p = wxWrap(p, uCentre, uSize);
  vec4 clip = projectionMatrix * viewMatrix * vec4(p, 1.0);
  float depth = max(clip.w, 1e-4);
  // Size by distance, clamped: far flakes stay a visible speck, near ones never become blobs.
  float px = clamp(uFlakePx * (uSize * 0.5) / depth * (0.6 + 0.8 * aSeed.y), 0.9, uFlakePx * 1.8) * (uViewPx.y / 1000.0 + 0.6);
  // Tumbling: the flake's outline flattens and turns as it falls.
  float a = uTime * (1.0 + 2.0 * aSeed.z) + aSeed.w * 6.283;
  vec2 c = position.xy;
  vec2 r = vec2(c.x * cos(a) - c.y * sin(a), c.x * sin(a) + c.y * cos(a)) * vec2(1.0, 0.75 + 0.25 * cos(a * 0.7));
  vCorner = position.xy;
  clip.xy += r * px / uViewPx * 2.0 * clip.w;
  gl_Position = clip;
  float nearFade = smoothstep(0.02, 0.09, depth / uSize);
  vAlpha = smoothstep(0.0, 0.08, wxInside(p, uCentre, uSize)) * nearFade * (0.55 + 0.45 * aSeed.x);
}
`;

const SNOW_FRAG = /* glsl */ `
${WX_FOG_GLSL}
varying vec2 vCorner;
varying float vAlpha;
void main() {
  float d = length(vCorner);
  float a = (1.0 - smoothstep(0.35, 1.0, d)) * vAlpha;
  if (a < 0.01) discard;
  vec3 col = mix(vec3(1.0), uWxFogColor, 0.15);
  gl_FragColor = vec4(wxFinish(col, wxWorldFromFrag()), a * 0.9);
}
`;

const RAIN_VERT = /* glsl */ `
${COMMON}
uniform float uLength;   // share of the volume side
varying float vAlpha;
varying float vAcross;
void main() {
  float speed = 0.85 + 0.3 * aSeed.w;
  vec3 head = (aSeed.xyz + uVel * speed * uTime) * uSize;
  head = wxWrap(head, uCentre, uSize);
  vec3 dir = normalize(uVel);
  vec3 tail = head - dir * uLength * uSize * (0.6 + 0.8 * aSeed.y);
  // In view space: the streak runs from head to tail, widened sideways (across the streak and the view ray) by a fixed pixel width.
  vec3 vh = (viewMatrix * vec4(head, 1.0)).xyz;
  vec3 vt = (viewMatrix * vec4(tail, 1.0)).xyz;
  float along = position.y;
  vAcross = position.x;
  vAlpha = 0.0;
  if (-vh.z < 0.05 || -vt.z < 0.05) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 pv = mix(vh, vt, along);
  vec3 side = cross(vt - vh, pv);
  side = side / max(length(side), 1e-9);
  float widthPx = clamp(2.2 * uViewPx.y / 1800.0, 1.2, 3.0);
  pv += side * position.x * 0.5 * widthPx * (-pv.z) / uPxPerRad;
  gl_Position = projectionMatrix * vec4(pv, 1.0);
  float nearFade = smoothstep(0.1, 0.3, -vh.z / uSize);
  vAlpha = smoothstep(0.0, 0.08, wxInside(head, uCentre, uSize)) * nearFade * (0.5 + 0.5 * aSeed.x) * (1.0 - 0.6 * along);
}
`;

const RAIN_FRAG = /* glsl */ `
${WX_FOG_GLSL}
varying float vAlpha;
varying float vAcross;
void main() {
  float a = vAlpha * (1.0 - vAcross * vAcross);
  if (a < 0.01) discard;
  vec3 col = mix(vec3(0.82, 0.86, 0.9), uWxFogColor, 0.3);
  gl_FragColor = vec4(wxFinish(col, wxWorldFromFrag()), a * 0.42);
}
`;

interface ParticleUniforms {
  [name: string]: { value: unknown };
  uTime: { value: number };
  uCentre: { value: Vector3 };
  uSize: { value: number };
  uVel: { value: Vector3 };
  uViewPx: { value: Vector2 };
  uPxPerRad: { value: number };
}

function particleUniforms(): ParticleUniforms {
  return {
    uTime: { value: 0 },
    uCentre: { value: new Vector3() },
    uSize: { value: 1 },
    uVel: { value: new Vector3(0, -0.1, 0) },
    uViewPx: { value: new Vector2(1, 1) },
    uPxPerRad: { value: 1000 },
  };
}

export class WeatherParticles implements AnimatedLayer {
  readonly group = new Group();
  readonly snow: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  readonly rain: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  onActiveChange?: () => void;
  private readonly snowU: ParticleUniforms & { uFlakePx: { value: number } };
  private readonly rainU: ParticleUniforms & { uLength: { value: number } };
  private params: WeatherParams | null = null;
  private allowed = false;
  /** False once a particle shader failed: hidden for good. */
  private ok = true;
  private wind = { east: 3, north: 0 };
  private readonly fwd = new Vector3();

  constructor(weather: WeatherUniforms) {
    this.snowU = { ...particleUniforms(), uFlakePx: { value: 3 } };
    this.rainU = { ...particleUniforms(), uLength: { value: 0.03 } };
    this.snow = this.makeMesh(MAX_SNOW, 1, SNOW_VERT, SNOW_FRAG, this.snowU, weather, 'falling snow');
    this.rain = this.makeMesh(MAX_RAIN, 2, RAIN_VERT, RAIN_FRAG, this.rainU, weather, 'falling rain');
    // Rain after snow; both after the opaque scene (transparent), never sorted per particle.
    this.snow.renderOrder = 30;
    this.rain.renderOrder = 31;
    this.group.add(this.snow, this.rain);
    this.sync();
  }

  private makeMesh(
    n: number,
    salt: number,
    vert: string,
    frag: string,
    own: ParticleUniforms,
    weather: WeatherUniforms,
    name: string,
  ): Mesh<InstancedBufferGeometry, ShaderMaterial> {
    const g = new InstancedBufferGeometry();
    // Snow: a quad -1..1. Rain: x across -1..1, y along 0 (head) .. 1 (tail).
    const quad = salt === 1 ? [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0] : [-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0];
    g.setAttribute('position', new BufferAttribute(new Float32Array(quad), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aSeed', new InstancedBufferAttribute(seeds(n, salt), 4));
    g.instanceCount = 0;
    const m = new ShaderMaterial({
      name,
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: { ...own, ...weather },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      // The quads' winding follows the streak's direction on screen: never cull them.
      side: DoubleSide,
      blending: salt === 1 ? NormalBlending : AdditiveBlending,
    });
    const mesh = new Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    return mesh;
  }

  get active(): boolean {
    return this.ok && this.allowed && this.params !== null && (this.params.snowCount > 0 || this.params.rainCount > 0);
  }

  /** The weather's numbers and whether falling particles are allowed (`particlesAllowed`). */
  setParams(p: WeatherParams, allowed: boolean): void {
    const was = this.active;
    this.params = p;
    this.allowed = allowed;
    this.sync();
    if (this.active !== was) this.onActiveChange?.();
  }

  /** The drift: the air's motion, m/s east and north (`windToVector`). */
  setWind(v: { east: number; north: number }): void {
    this.wind = { east: v.east, north: v.north };
    this.sync();
  }

  /** A particle shader failed to compile: hide them for good. */
  disable(): void {
    const was = this.active;
    this.ok = false;
    this.sync();
    if (was) this.onActiveChange?.();
  }

  get counts(): { snow: number; rain: number } {
    return { snow: this.snow.geometry.instanceCount, rain: this.rain.geometry.instanceCount };
  }

  private sync(): void {
    const p = this.params;
    const on = this.ok && this.allowed && p !== null;
    this.snow.geometry.instanceCount = on ? p.snowCount : 0;
    this.rain.geometry.instanceCount = on ? p.rainCount : 0;
    this.snow.visible = this.snow.geometry.instanceCount > 0;
    this.rain.visible = this.rain.geometry.instanceCount > 0;
    if (!p) return;
    // World x east, z south. Snow drifts at most about its own fall speed sideways; rain slants by the wind over its fall speed.
    const w = Math.hypot(this.wind.east, this.wind.north);
    const ux = w > 1e-6 ? this.wind.east / w : 0;
    const uz = w > 1e-6 ? -this.wind.north / w : 0;
    const snowDrift = p.snowFall * Math.min(1.4, w * 0.22);
    this.snowU.uVel.value.set(ux * snowDrift, -p.snowFall, uz * snowDrift);
    this.snowU.uFlakePx.value = p.flakePx;
    const rainDrift = p.rainFall * Math.min(0.7, w / 9);
    this.rainU.uVel.value.set(ux * rainDrift, -p.rainFall, uz * rainDrift);
    this.rainU.uLength.value = p.streakLength;
  }

  /** Follow the camera: call before each render with its distance to the orbit target and the drawing buffer size. */
  setView(camera: PerspectiveCamera, distanceKm: number, bufferW: number, bufferH: number): void {
    if (!this.snow.visible && !this.rain.visible) return;
    const size = Math.max(0.3, distanceKm * VOLUME_SHARE);
    camera.getWorldDirection(this.fwd);
    const pxPerRad = bufferH / (2 * Math.tan((camera.fov * Math.PI) / 360));
    for (const u of [this.snowU, this.rainU]) {
      u.uSize.value = size;
      u.uCentre.value.copy(camera.position).addScaledVector(this.fwd, size * VOLUME_AHEAD);
      u.uViewPx.value.set(bufferW, bufferH);
      u.uPxPerRad.value = pxPerRad;
    }
  }

  update(t: number): void {
    this.snowU.uTime.value = t;
    this.rainU.uTime.value = t;
  }

  dispose(): void {
    for (const m of [this.snow, this.rain]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}
