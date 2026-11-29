import { describe, expect, it } from 'vitest';
import { EXAGGERATION_DEFAULT } from '../src/ui/exaggeration';
import { STRUCTURE_EXAGGERATION_SHARE, structureExaggeration } from '../src/scene/structures';

describe('structureExaggeration', () => {
  it('is 1 when the terrain is not exaggerated', () => {
    expect(structureExaggeration(1)).toBe(1);
  });

  it('is one half of the terrain exaggeration above 1 (3x at the default 5x)', () => {
    expect(STRUCTURE_EXAGGERATION_SHARE).toBe(0.5);
    expect(structureExaggeration(EXAGGERATION_DEFAULT)).toBeCloseTo(1 + (EXAGGERATION_DEFAULT - 1) * STRUCTURE_EXAGGERATION_SHARE, 12);
    expect(structureExaggeration(10)).toBeCloseTo(5.5, 12);
  });

  it('never exceeds the terrain exaggeration and never drops below 1', () => {
    let bad = 0;
    for (let e = 1; e <= 10; e += 0.25) {
      const s = structureExaggeration(e);
      if (!(s >= 1 && s <= e)) bad++;
    }
    expect(bad).toBe(0);
  });

  it('grows with the terrain exaggeration', () => {
    let bad = 0;
    let previous = structureExaggeration(1);
    for (let e = 1.25; e <= 10; e += 0.25) {
      const s = structureExaggeration(e);
      if (!(s > previous)) bad++;
      previous = s;
    }
    expect(bad).toBe(0);
  });

  it('treats an exaggeration below 1 or a bad number as 1', () => {
    expect(structureExaggeration(0.2)).toBe(1);
    expect(structureExaggeration(Number.NaN)).toBe(1);
  });
});
