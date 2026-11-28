import { describe, expect, it } from 'vitest';
import {
  createColorScale,
  FALLBACK_DOMAIN_C,
  hexToRgb,
  legibleTextColor,
  MIN_TEXT_CONTRAST,
  relativeLuminance,
  type RGB,
  rgbToHex,
  SCALE_STOPS,
  scaleDomain,
  textColorFor,
} from '../../src/scene/colorScale';
import { WATER_RGB } from '../../src/scene/shade';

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

describe('legibleTextColor', () => {
  const contrast = (a: RGB, b: RGB) => {
    const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  };
  const hue = ([r, g, b]: RGB) => {
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    if (d === 0) return 0;
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
  };
  const hueGap = (a: RGB, b: RGB) => {
    const d = Math.abs(hue(a) - hue(b));
    return Math.min(d, 360 - d);
  };

  it('lifts the darkest blue and the darkest red of the scale to at least 4.5:1 against the water colour', () => {
    for (const stop of [SCALE_STOPS[0], SCALE_STOPS[10]]) {
      const rgb = hexToRgb(stop);
      expect(contrast(rgb, WATER_RGB)).toBeLessThan(MIN_TEXT_CONTRAST); // the test only means something if the input fails
      const out = legibleTextColor(rgb, WATER_RGB);
      expect(contrast(out, WATER_RGB)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    }
  });

  it('gives every stop of the scale, and every colour between them, at least 4.5:1', () => {
    const scale = createColorScale([-20, 40], 'C');
    for (let v = scale.min; v <= scale.max; v += 0.5) {
      const out = legibleTextColor(scale.rgbAtDisplay(v), WATER_RGB);
      expect(contrast(out, WATER_RGB)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    }
  });

  it('returns a colour that already passes unchanged', () => {
    for (const hex of ['#ffffbf', '#e0f3f8', '#abd9e9', '#fee090']) {
      const rgb = hexToRgb(hex);
      expect(legibleTextColor(rgb, WATER_RGB)).toEqual(rgb);
    }
  });

  it('keeps the hue of the colour it lightens', () => {
    for (const stop of SCALE_STOPS) {
      const rgb = hexToRgb(stop);
      expect(hueGap(legibleTextColor(rgb, WATER_RGB), rgb)).toBeLessThanOrEqual(4);
    }
  });

  it('is deterministic and returns whole 0..255 channels', () => {
    const rgb = hexToRgb('#313695');
    const a = legibleTextColor(rgb, WATER_RGB);
    expect(legibleTextColor(rgb, WATER_RGB)).toEqual(a);
    for (const v of a) {
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(255);
    }
  });

  it('only ever lightens', () => {
    for (const stop of SCALE_STOPS) {
      const rgb = hexToRgb(stop);
      expect(relativeLuminance(legibleTextColor(rgb, WATER_RGB))).toBeGreaterThanOrEqual(relativeLuminance(rgb));
    }
  });
});
