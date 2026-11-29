import { describe, expect, it } from 'vitest';
import { underModel } from '../scripts/lib/buildings.mjs';

// scripts/build-buildings.mjs leaves out a generic box whose centre lies under a modelled airport building (or within a small margin
// of its outline), so the model and the box never draw in the same place.
const square: [number, number][] = [
  [10, 10],
  [20, 10],
  [20, 20],
  [10, 20],
];

describe('a generic box under a modelled building', () => {
  it('is found when its centre is inside the footprint', () => {
    expect(underModel(15, 15, [square], 0.05)).toBe(true);
  });
  it('is found when its centre is just outside, within the margin', () => {
    expect(underModel(20.04, 15, [square], 0.05)).toBe(true);
  });
  it('is kept when its centre is clear of every footprint', () => {
    expect(underModel(20.2, 15, [square], 0.05)).toBe(false);
    expect(underModel(5, 5, [], 0.05)).toBe(false);
  });
});
