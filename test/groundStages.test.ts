import { describe, expect, it } from 'vitest';
import { stageKey } from '../src/scene/groundStages';
import { makeHoodUniforms, overlayScale } from '../src/scene/hoodOverlay';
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
  it('sizes the overlay at least 2048 px on the long side and within the GPU limit', () => {
    expect(875 * overlayScale(875, 745, 16384)).toBeGreaterThanOrEqual(2048);
    expect(875 * overlayScale(875, 745, 2048)).toBeLessThanOrEqual(2048);
  });
});
