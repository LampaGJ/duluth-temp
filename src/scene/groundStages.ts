/**
 * The ground materials' shader stages, composed in one `onBeforeCompile`: the forest stage (forest.ts), the weather stage
 * (weatherGlsl.ts: snow cover and wet ground, and the fog at the very end) and then the neighborhood overlay (hoodOverlay.ts), each
 * optional. The weather stage's declarations go first, so the forest stage can hand it the canopy and the overlay can read the snow.
 * The program cache key names the stages present, so every combination compiles once and a material without stages is the plain
 * one. A stage whose program fails is dropped by `MapScene` and the rest stay.
 */

import type { MeshBasicMaterial } from 'three';
import { FOREST_STAGE, type ForestUniforms } from './forest';
import { HOOD_STAGE, type HoodUniforms } from './hoodOverlay';
import { OPEN_SPACE_STAGE, type OpenSpaceUniforms } from './openSpaceOverlay';
import { WEATHER_STAGE, type WeatherUniforms } from './weatherGlsl';

export interface GroundStages {
  forest: ForestUniforms | null;
  hood: HoodUniforms | null;
  /** The weather (snow cover, wet ground, fog); absent or null: none. */
  weather?: WeatherUniforms | null;
  /** The parks' ground fill (openSpaceOverlay.ts), after the neighborhoods; absent or null: none. */
  space?: OpenSpaceUniforms | null;
}

interface StageSource {
  vertexDecl: string;
  vertexBody: string;
  fragmentDecl: string;
  fragmentBody: string;
  /** After three's fog chunk, where the colour is written (sRGB). */
  fragmentTail?: string;
}

/** The cache key of a stage set: `duluth-plain`, `duluth-forest-inner`, `duluth-hood-inner`, `duluth-forest-wx-hood-inner`, ... */
export function stageKey(stages: GroundStages, key: string): string {
  const names = [stages.forest ? 'forest' : null, stages.weather ? 'wx' : null, stages.hood ? 'hood' : null, stages.space ? 'space' : null].filter(Boolean);
  return names.length === 0 ? 'duluth-plain' : `duluth-${names.join('-')}-${key}`;
}

/** Put exactly these stages on a `MeshBasicMaterial` (none: the plain material). Its map, colours and transparency keep working. */
export function applyGroundStages(material: MeshBasicMaterial, stages: GroundStages, key: string): void {
  type Entry = { src: StageSource; uniforms: Record<string, { value: unknown }> };
  const body: Entry[] = [];
  if (stages.forest) body.push({ src: FOREST_STAGE, uniforms: stages.forest });
  if (stages.weather) body.push({ src: WEATHER_STAGE, uniforms: stages.weather });
  if (stages.hood) body.push({ src: HOOD_STAGE, uniforms: stages.hood });
  if (stages.space) body.push({ src: OPEN_SPACE_STAGE, uniforms: stages.space });
  // Declarations: the weather's first (it declares the globals the others write and read), then the rest in body order.
  const decl = [...body.filter((s) => s.src === WEATHER_STAGE), ...body.filter((s) => s.src !== WEATHER_STAGE)];
  if (body.length === 0) {
    material.onBeforeCompile = () => {};
  } else {
    const vDecl = decl.map((s) => s.src.vertexDecl).join('\n');
    const vBody = body.map((s) => s.src.vertexBody).join('\n');
    const fDecl = decl.map((s) => s.src.fragmentDecl).join('\n');
    const fBody = body.map((s) => s.src.fragmentBody).join('\n');
    const fTail = body.map((s) => s.src.fragmentTail ?? '').join('\n');
    material.onBeforeCompile = (shader) => {
      for (const s of body) Object.assign(shader.uniforms, s.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${vDecl}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${vBody}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${fDecl}`)
        .replace('#include <map_fragment>', `#include <map_fragment>\n${fBody}`)
        .replace('#include <fog_fragment>', `#include <fog_fragment>\n${fTail}`);
    };
  }
  const cacheKey = stageKey(stages, key);
  material.customProgramCacheKey = () => cacheKey;
  material.needsUpdate = true;
}
