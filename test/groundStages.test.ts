import { describe, expect, it } from 'vitest';
import { MeshBasicMaterial, type WebGLProgramParametersWithUniforms } from 'three';
import { applyGroundStages, stageKey, type GroundStages } from '../src/scene/groundStages';
import { HOOD_STAGE, makeHoodUniforms, overlayScale } from '../src/scene/hoodOverlay';
import { WATER_GLSL, WEATHER_STAGE, makeWeatherUniforms } from '../src/scene/weatherGlsl';
import type { ForestUniforms } from '../src/scene/forest';

describe('ground stages', () => {
  const forest = {} as ForestUniforms;
  const hood = makeHoodUniforms();
  it('gives each stage set its own program key, and none the plain one', () => {
    expect(stageKey({ forest: null, hood: null }, 'inner')).toBe('duluth-plain');
    expect(stageKey({ forest, hood: null }, 'inner')).toBe('duluth-forest-inner');
    expect(stageKey({ forest: null, hood }, 'inner')).toBe('duluth-hood-inner');
    expect(stageKey({ forest, hood }, 'inner')).toBe('duluth-forest-hood-inner');
  });
  it('tells water from land in the neighborhood stage with the weather stage\'s own function, defined once in any composition', () => {
    // The shared function is declared once, and the fill and the weather's snow and wet both call it (no second copy of the test).
    expect(WATER_GLSL).toContain('float wxWater(');
    expect(HOOD_STAGE.fragmentDecl).toContain(WATER_GLSL);
    expect(WEATHER_STAGE.fragmentDecl).toContain(WATER_GLSL);
    expect(HOOD_STAGE.fragmentBody).toContain('wxWater(');
    expect(HOOD_STAGE.fragmentBody).toMatch(/amount \*= 1\.0 - water/);
    expect(WEATHER_STAGE.fragmentBody).toContain('wxWater(');
    // The derivatives need every pixel of a quad, so the hood stage computes the test before its alpha branch.
    expect(HOOD_STAGE.fragmentBody.indexOf('wxWater(')).toBeLessThan(HOOD_STAGE.fragmentBody.indexOf('h.a > 0.003'));
    expect(HOOD_STAGE.fragmentBody).not.toContain('step(0.6');
    expect(WEATHER_STAGE.fragmentBody).not.toContain('step(0.6');
    expect(HOOD_STAGE.fragmentBody).not.toContain('uWx');
    const compose = (stages: GroundStages): string => {
      const material = new MeshBasicMaterial();
      applyGroundStages(material, stages, 'inner');
      const shader = {
        uniforms: {},
        vertexShader: '#include <common>\n#include <project_vertex>',
        fragmentShader: '#include <common>\n#include <map_fragment>\n#include <fog_fragment>',
      } as unknown as WebGLProgramParametersWithUniforms;
      material.onBeforeCompile(shader, undefined as never);
      return shader.fragmentShader;
    };
    const count = (s: string, needle: string): number => s.split(needle).length - 1;
    const hoodOnly = compose({ forest: null, hood });
    const both = compose({ forest: null, hood, weather: makeWeatherUniforms() });
    // Each copy of the declarations sits inside the include guard, so the preprocessor keeps one definition.
    expect(count(hoodOnly, 'float wxWater(')).toBe(1);
    expect(count(both, 'float wxWater(')).toBe(2);
    expect(count(both, '#ifndef DULUTH_WATER_GLSL')).toBe(2);
    expect(count(both, '#define DULUTH_WATER_GLSL')).toBe(2);
    expect(hoodOnly).not.toContain('uWxLakeY');
  });
  it('gives the neighborhood stage its own lake level and exaggeration, so water is told without the weather stage', () => {
    expect(hood.uHoodLakeY.value).toBeGreaterThan(0);
    expect(hood.uHoodExag.value).toBeGreaterThanOrEqual(1);
    expect(HOOD_STAGE.fragmentDecl).toContain('uniform float uHoodLakeY;');
    expect(HOOD_STAGE.fragmentDecl).toContain('uniform float uHoodExag;');
  });
  it('sizes the overlay at the photo size of 1750 px on the long side and within the GPU limit', () => {
    expect(875 * overlayScale(875, 745, 16384)).toBe(1750);
    expect(875 * overlayScale(875, 745, 2048)).toBeLessThanOrEqual(2048);
  });
});
