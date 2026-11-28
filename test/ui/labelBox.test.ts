import { describe, expect, it } from 'vitest';
import {
  ACTIVE_FONT_PX,
  labelBoxSize,
  MIN_HIT_H,
  MIN_HIT_W,
  pickLabel,
  textWidthPx,
  valueLabelText,
  VALUE_FONT_PX,
  type PickBox,
} from '../../src/scene/labelBox';

describe('valueLabelText', () => {
  it('prefixes water with an approx sign and suffixes a suspect reading with a question mark', () => {
    expect(valueLabelText({ variant: 'citizen', text: '38°' })).toBe('38°');
    expect(valueLabelText({ variant: 'agency', text: '38°' })).toBe('38°');
    expect(valueLabelText({ variant: 'water', text: '38°' })).toBe('≈ 38°');
    expect(valueLabelText({ variant: 'citizen', text: '38°', suspect: true })).toBe('38°?');
  });

  it('keeps the approx sign for a suspect water reading, as the old chip did (water wins)', () => {
    expect(valueLabelText({ variant: 'water', text: '38°', suspect: true })).toBe('≈ 38°');
  });
});

describe('labelBoxSize', () => {
  it('is smaller than the old 46 x 22 chip for a typical value', () => {
    const { w, h } = labelBoxSize('45°');
    expect(w).toBeLessThan(46);
    expect(h).toBeLessThan(22);
  });

  it('grows with the number of characters and with the font size', () => {
    expect(labelBoxSize('−12°').w).toBeGreaterThan(labelBoxSize('5°').w);
    expect(labelBoxSize('≈ 45°').w).toBeGreaterThan(labelBoxSize('45°').w);
    expect(labelBoxSize('45°', ACTIVE_FONT_PX).w).toBeGreaterThan(labelBoxSize('45°', VALUE_FONT_PX).w);
    expect(labelBoxSize('45°', ACTIVE_FONT_PX).h).toBeGreaterThan(labelBoxSize('45°', VALUE_FONT_PX).h);
  });

  it('is whole pixels and deterministic', () => {
    const a = labelBoxSize('45°?');
    expect(labelBoxSize('45°?')).toEqual(a);
    expect(Number.isInteger(a.w)).toBe(true);
    expect(Number.isInteger(a.h)).toBe(true);
  });

  it('measures text from the font size alone', () => {
    expect(textWidthPx('', 14)).toBe(0);
    expect(textWidthPx('45°', 28)).toBeCloseTo(textWidthPx('45°', 14) * 2, 6);
  });
});

describe('pickLabel', () => {
  const box = (id: string, x: number, y: number, w = 30, h = 18): PickBox => ({ id, x, y, w, h });

  it('uses a comfortable touch target of at least 32 x 28 px', () => {
    expect(MIN_HIT_W).toBeGreaterThanOrEqual(32);
    expect(MIN_HIT_H).toBeGreaterThanOrEqual(28);
  });

  it('hits inside the drawn box and inside the padded touch target, not beyond it', () => {
    const boxes = [box('a', 100, 100)];
    expect(pickLabel(boxes, 100, 100)).toBe('a');
    expect(pickLabel(boxes, 100 + MIN_HIT_W / 2, 100 + MIN_HIT_H / 2)).toBe('a'); // the corner counts
    expect(pickLabel(boxes, 100, 100 + MIN_HIT_H / 2 - 1)).toBe('a'); // beyond the 18 px text, inside the target
    expect(pickLabel(boxes, 100 + MIN_HIT_W / 2 + 1, 100)).toBeNull();
    expect(pickLabel(boxes, 100, 100 - MIN_HIT_H / 2 - 1)).toBeNull();
  });

  it('never shrinks a box that is already larger than the minimum', () => {
    const boxes = [box('wide', 100, 100, 80, 40)];
    expect(pickLabel(boxes, 100 + 39, 100 + 19)).toBe('wide');
    expect(pickLabel(boxes, 100 + 41, 100)).toBeNull();
  });

  it('picks the nearest centre where two targets overlap, then the earlier one on a tie', () => {
    const boxes = [box('left', 100, 100), box('right', 120, 100)];
    expect(pickLabel(boxes, 105, 100)).toBe('left');
    expect(pickLabel(boxes, 116, 100)).toBe('right');
    expect(pickLabel(boxes, 110, 100)).toBe('left');
  });

  it('returns null for no boxes or a miss', () => {
    expect(pickLabel([], 10, 10)).toBeNull();
    expect(pickLabel([box('a', 100, 100)], 300, 300)).toBeNull();
  });
});
