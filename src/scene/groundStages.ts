/**
 * The ground materials' shader stages, composed in one `onBeforeCompile`: the forest stage (forest.ts) and then the neighborhood
 * overlay (hoodOverlay.ts), each optional. The program cache key names the stages present, so every combination compiles once and
 * a material without stages is the plain one. A stage whose program fails is dropped by `MapScene` and the rest stay.
 */

import type { MeshBasicMaterial } from 'three';
import { FOREST_STAGE, type ForestUniforms } from './forest';
import { HOOD_STAGE, type HoodUniforms } from './hoodOverlay';

export interface GroundStages {
  forest: ForestUniforms | null;
  hood: HoodUniforms | null;
}

interface StageSource {
  vertexDecl: string;
  vertexBody: string;
  fragmentDecl: string;
  fragmentBody: string;
}

/** The cache key of a stage set: `duluth-plain`, `duluth-forest-inner`, `duluth-hood-inner`, `duluth-forest-hood-inner`. */
export function stageKey(stages: GroundStages, key: string): string {
  const names = [stages.forest ? 'forest' : null, stages.hood ? 'hood' : null].filter(Boolean);
  return names.length === 0 ? 'duluth-plain' : `duluth-${names.join('-')}-${key}`;
}

/** Put exactly these stages on a `MeshBasicMaterial` (none: the plain material). Its map, colours and transparency keep working. */
export function applyGroundStages(material: MeshBasicMaterial, stages: GroundStages, key: string): void {
  const list: { src: StageSource; uniforms: Record<string, { value: unknown }> }[] = [];
  if (stages.forest) list.push({ src: FOREST_STAGE, uniforms: stages.forest });
  if (stages.hood) list.push({ src: HOOD_STAGE, uniforms: stages.hood });
  if (list.length === 0) {
    material.onBeforeCompile = () => {};
  } else {
    const vDecl = list.map((s) => s.src.vertexDecl).join('\n');
    const vBody = list.map((s) => s.src.vertexBody).join('\n');
    const fDecl = list.map((s) => s.src.fragmentDecl).join('\n');
    const fBody = list.map((s) => s.src.fragmentBody).join('\n');
    material.onBeforeCompile = (shader) => {
      for (const s of list) Object.assign(shader.uniforms, s.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${vDecl}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${vBody}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${fDecl}`)
        .replace('#include <map_fragment>', `#include <map_fragment>\n${fBody}`);
    };
  }
  const cacheKey = stageKey(stages, key);
  material.customProgramCacheKey = () => cacheKey;
  material.needsUpdate = true;
}
