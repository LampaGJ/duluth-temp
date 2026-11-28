import { describe, expect, it } from 'vitest';
import {
  createColorScale,
  FALLBACK_DOMAIN_C,
  hexToRgb,
  relativeLuminance,
  rgbToHex,
  SCALE_STOPS,
  scaleDomain,
  textColorFor,
} from '../../src/scene/colorScale';

describe('stops', () => {
  it('has the 11 specified stops, cold to hot', () => {
    expect(SCALE_STOPS).toHaveLength(11);
    expect(SCALE_STOPS[0]).toBe('#313695');
    expect(SCALE_STOPS[5]).toBe('#ffffbf');
    expect(SCALE_STOPS[10]).toBe('#a50026');
  });
});

describe('hex helpers', () => {
  it('round-trips', () => {
    expect(hexToRgb('#313695')).toEqual([0x31, 0x36, 0x95]);
    expect(rgbToHex([0x31, 0x36, 0x95])).toBe('#313695');
    expect(rgbToHex([300, -4, 12.4])).toBe('#ff000c');
  });
});

describe('scaleDomain', () => {
  it('is whole degrees: floor(min) - 1 to ceil(max) + 1 in the displayed unit', () => {
    // 1.0 C = 33.8 F, 7.2 C = 44.96 F
    expect(scaleDomain([1.0, 7.2], 'F')).toEqual({ min: 32, max: 46 });
    expect(scaleDomain([1.0, 7.2], 'C')).toEqual({ min: 0, max: 9 });
  });

  it('keeps a whole-degree min and max one step outside', () => {
    expect(scaleDomain([5, 10], 'C')).toEqual({ min: 4, max: 11 });
  });

  it('falls back to -10..30 C (14..86 F) when there is nothing to scale', () => {
    expect(FALLBACK_DOMAIN_C).toEqual([-10, 30]);
    expect(scaleDomain([], 'C')).toEqual({ min: -10, max: 30 });
    expect(scaleDomain([], 'F')).toEqual({ min: 14, max: 86 });
  });

  it('still has width when every reading is equal', () => {
    const d = scaleDomain([3, 3], 'C');
    expect(d.max).toBeGreaterThan(d.min);
  });
});

describe('createColorScale', () => {
  const scale = createColorScale([0, 10], 'C'); // domain -1 .. 11

  it('returns the first stop at the low end and the last stop at the high end', () => {
    expect(scale.hexAtDisplay(-1)).toBe('#313695');
    expect(scale.hexAtDisplay(11)).toBe('#a50026');
  });

  it('clamps outside the domain', () => {
    expect(scale.hexAtDisplay(-50)).toBe('#313695');
    expect(scale.hexAtDisplay(99)).toBe('#a50026');
  });

  it('hits the middle stop in the middle of the domain', () => {
    expect(scale.hexAtDisplay(5)).toBe('#ffffbf');
  });

  it('interpolates linearly in sRGB between two stops', () => {
    // between stop 0 (#313695) and stop 1 (#4575b4): halfway is domain -1 + 0.6
    const mid = hexToRgb(scale.hexAtDisplay(-1 + 0.6));
    const a = hexToRgb('#313695');
    const b = hexToRgb('#4575b4');
    // the hex output is rounded to whole channel values, so allow half a step
    for (const k of [0, 1, 2] as const) {
      expect(Math.abs((mid[k] ?? 0) - ((a[k] ?? 0) + (b[k] ?? 0)) / 2)).toBeLessThanOrEqual(0.5);
    }
  });

  it('converts a Celsius value into the displayed unit before colouring', () => {
    const f = createColorScale([0, 10], 'F'); // domain 31 .. 51 F
    expect(f.min).toBe(31);
    expect(f.max).toBe(51);
    expect(f.hexAtC(0)).toBe(f.hexAtDisplay(32));
    expect(f.rgbAtC(10)).toEqual(f.rgbAtDisplay(50));
  });

  it('reports a freezing tick position only when freezing is inside the domain', () => {
    expect(createColorScale([-5, 5], 'C').freezingFraction).toBeCloseTo(0.5, 6);
    expect(createColorScale([5, 15], 'C').freezingFraction).toBeNull();
    expect(createColorScale([-5, 5], 'F').freezingFraction).not.toBeNull();
  });
});

describe('textColorFor', () => {
  it('returns white on dark backgrounds and black on light ones', () => {
    expect(textColorFor('#313695')).toBe('#ffffff');
    expect(textColorFor('#a50026')).toBe('#ffffff');
    expect(textColorFor('#ffffbf')).toBe('#000000');
    expect(textColorFor('#e0f3f8')).toBe('#000000');
    expect(textColorFor('#000000')).toBe('#ffffff');
    expect(textColorFor('#ffffff')).toBe('#000000');
  });

  it('accepts an rgb triple', () => {
    expect(textColorFor([255, 255, 255])).toBe('#000000');
  });

  it('computes WCAG relative luminance', () => {
    expect(relativeLuminance([0, 0, 0])).toBe(0);
    expect(relativeLuminance([255, 255, 255])).toBeCloseTo(1, 6);
    expect(relativeLuminance([255, 0, 0])).toBeCloseTo(0.2126, 4);
  });
});
