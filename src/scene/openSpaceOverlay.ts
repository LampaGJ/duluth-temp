/**
 * The parks' ground fill: one RGBA canvas over the inner grid with every park polygon painted in, composited by the inner ground's fragment
 * shader as one more ground stage (see groundStages.ts), so the fill follows the terrain and costs no geometry. It paints a light green tint
 * over the aerial photo, never over water, and nothing else: the crisp outlines are ribbons (openSpace.ts), because at about 26 m a texel this
 * canvas is too coarse to draw a line. The paper lanes are 5 to 20 m wide and are not drawn here at all.
 */

import { Vector2, type Texture } from 'three';
import { makeOverlayTarget, type OverlayTarget } from './hoodOverlay';
import type { ParksJson } from './openSpaceData';

/** The marker `MapScene` looks for in a failed program's source, to tell a park-fill stage error from another one. */
export const OPEN_SPACE_SHADER_MARKER = 'DULUTH_OPEN_SPACE_OVERLAY';

/** How strongly the park tint shows over the ground (0..1) and its colour (linear RGB): a soft green that keeps the photo's light and dark. */
export const PARK_FILL_STRENGTH = 0.34;
export const PARK_FILL_LINEAR: readonly [number, number, number] = [0.1, 0.52, 0.12];
/** The tint stays off ground this far (metres) over the lake level or less: a park outline may cover a bit of bay. */
export const PARK_WATER_MARGIN_M = 0.6;

export interface OpenSpaceUniforms {
  [name: string]: { value: unknown };
  uSpaceMap: { value: Texture | null };
  uSpaceOn: { value: number };
  uSpaceOrigin: { value: Vector2 };
  uSpaceSpan: { value: Vector2 };
  /** World y of the lake level plus the water margin, with the vertical exaggeration applied. */
  uSpaceLakeY: { value: number };
}

export function makeOpenSpaceUniforms(): OpenSpaceUniforms {
  return {
    uSpaceMap: { value: null },
    uSpaceOn: { value: 0 },
    uSpaceOrigin: { value: new Vector2() },
    uSpaceSpan: { value: new Vector2(1, 1) },
    uSpaceLakeY: { value: 0.2 },
  };
}

/** The world y (km) under which the park tint is not drawn: the lake level and the margin over it, at this exaggeration. */
export const parkLakeY = (lakeM: number, exaggeration: number): number => ((lakeM + PARK_WATER_MARGIN_M) / 1000) * exaggeration;

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/**
 * Comment lines that bracket every chunk of the stage in a composed program. A compile log names a line, not a stage, so
 * `openSpaceBlockHasError` looks the line up between these markers to tell this stage's failure from the forest's or the weather's.
 */
export const OPEN_SPACE_BLOCK_BEGIN = '// DULUTH_OPEN_SPACE_BEGIN';
export const OPEN_SPACE_BLOCK_END = '// DULUTH_OPEN_SPACE_END';

/**
 * Whether the first failing line of a compile log lies inside this stage's block of the shader source the log belongs to. `true`: this stage is at
 * fault; `false`: another part of the program is; `null`: the log names no line of this source (a link error, an empty log). Reads the
 * `ERROR: 0:<line>:` form (ANGLE).
 */
export function openSpaceBlockHasError(source: string, log: string): boolean | null {
  const m = /ERROR:\s*\d+:(\d+)/.exec(log);
  if (!m) return null;
  const lines = source.split('\n');
  const at = Number(m[1]) - 1;
  if (at < 0 || at >= lines.length) return null;
  for (let i = at; i >= 0; i--) {
    const t = (lines[i] as string).trim();
    if (t === OPEN_SPACE_BLOCK_BEGIN) return true;
    if (t === OPEN_SPACE_BLOCK_END) return false;
  }
  return false;
}

export const OPEN_SPACE_STAGE = {
  vertexDecl: /* glsl */ `
${OPEN_SPACE_BLOCK_BEGIN}
#define ${OPEN_SPACE_SHADER_MARKER} 1
varying vec3 vSpaceWorld;
${OPEN_SPACE_BLOCK_END}
`,
  vertexBody: /* glsl */ `
${OPEN_SPACE_BLOCK_BEGIN}
vSpaceWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
${OPEN_SPACE_BLOCK_END}
`,
  fragmentDecl: /* glsl */ `
${OPEN_SPACE_BLOCK_BEGIN}
#define ${OPEN_SPACE_SHADER_MARKER} 1
varying vec3 vSpaceWorld;
uniform sampler2D uSpaceMap;
uniform float uSpaceOn;
uniform float uSpaceLakeY;
uniform vec2 uSpaceOrigin;
uniform vec2 uSpaceSpan;
${OPEN_SPACE_BLOCK_END}
`,
  fragmentBody: /* glsl */ `
${OPEN_SPACE_BLOCK_BEGIN}
{
  vec2 spaceUv = (vSpaceWorld.xz - uSpaceOrigin) / uSpaceSpan;
  float spaceIn = step(0.0, spaceUv.x) * step(spaceUv.x, 1.0) * step(0.0, spaceUv.y) * step(spaceUv.y, 1.0);
  float spaceA = texture2D(uSpaceMap, clamp(spaceUv, 0.0, 1.0)).a * spaceIn * uSpaceOn;
  // Land only: the ground under the lake level (and the margin over it) takes no tint.
  float spaceLand = step(uSpaceLakeY, vSpaceWorld.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${PARK_FILL_LINEAR.map(f).join(', ')}), spaceA * spaceLand * ${f(PARK_FILL_STRENGTH)});
}
${OPEN_SPACE_BLOCK_END}
`,
} as const;

/** The overlay canvas for the parks, sized like the neighborhoods' (the inner grid at up to two pixels a cell). */
export function makeParkTarget(gridW: number, gridH: number, maxTextureSize: number, anisotropy: number): OverlayTarget {
  return makeOverlayTarget(gridW, gridH, maxTextureSize, anisotropy);
}

/** Paint every park polygon opaque into the canvas (only its alpha is read); the shader applies the strength. */
export function paintParks(target: OverlayTarget, data: ParksJson): void {
  const { ctx, canvas, scale: k } = target;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  for (const park of data.parks) {
    for (const polygon of park.polygons) {
      ctx.beginPath();
      for (const ring of polygon) {
        for (let i = 0; i < ring.length; i += 2) {
          const x = ((ring[i] as number) / data.quantum) * k;
          const y = ((ring[i + 1] as number) / data.quantum) * k;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
      }
      ctx.fill('evenodd');
    }
  }
  target.texture.needsUpdate = true;
}
