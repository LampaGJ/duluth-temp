import { describe, expect, it } from 'vitest';
import {
  EXAGGERATION_DEFAULT,
  EXAGGERATION_MAX,
  EXAGGERATION_MIN,
  EXAGGERATION_STEP,
  parseExaggeration,
} from '../../src/ui/exaggeration';

describe('vertical exaggeration setting', () => {
  it('defaults to 5x on a 1x to 10x slider with half steps', () => {
    expect(EXAGGERATION_DEFAULT).toBe(5);
    expect(EXAGGERATION_MIN).toBe(1);
    expect(EXAGGERATION_MAX).toBe(10);
    expect(EXAGGERATION_STEP).toBe(0.5);
  });

  it('accepts a stored value inside the range', () => {
    expect(parseExaggeration('7.5')).toBe(7.5);
    expect(parseExaggeration('1')).toBe(1);
    expect(parseExaggeration('10')).toBe(10);
    expect(parseExaggeration(3)).toBe(3);
  });

  it('snaps a stored value to the slider step', () => {
    expect(parseExaggeration('2.3')).toBe(2.5);
    expect(parseExaggeration('9.8')).toBe(10);
  });

  it('falls back to the default for anything missing, malformed or out of range', () => {
    for (const bad of [null, undefined, '', 'tall', '0', '0.5', '11', '-3', 'NaN', 'Infinity', {}]) {
      expect(parseExaggeration(bad), String(bad)).toBe(EXAGGERATION_DEFAULT);
    }
  });
});
