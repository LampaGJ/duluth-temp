/** The temperature colour scale. Pure: no DOM, no three.js. */

import { cToF, type Unit } from '../ui/format';

export type RGB = readonly [number, number, number];

/** Cold to hot. */
export const SCALE_STOPS = [
  '#313695',
  '#4575b4',
  '#74add1',
  '#abd9e9',
  '#e0f3f8',
  '#ffffbf',
  '#fee090',
  '#fdae61',
  '#f46d43',
  '#d73027',
  '#a50026',
] as const;

/** Domain used when there are no fresh, non-suspect air readings, in Celsius. */
export const FALLBACK_DOMAIN_C: readonly [number, number] = [-10, 30];

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, (c) => c + c) : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(rgb: RGB): string {
  const part = (v: number) => Math.min(255, Math.max(0, Math.round(v))).toString(16).padStart(2, '0');
  return `#${part(rgb[0])}${part(rgb[1])}${part(rgb[2])}`;
}

const STOP_RGB: RGB[] = SCALE_STOPS.map((h) => hexToRgb(h));

/** Colour at t in [0, 1], linear interpolation in sRGB between the stops. */
function rgbAtFraction(t: number): [number, number, number] {
  const clamped = Math.min(1, Math.max(0, Number.isNaN(t) ? 0 : t));
  const pos = clamped * (STOP_RGB.length - 1);
  const i = Math.min(Math.floor(pos), STOP_RGB.length - 2);
  const f = pos - i;
  const a = STOP_RGB[i] as RGB;
  const b = STOP_RGB[i + 1] as RGB;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** Whole-degree domain in the displayed unit: floor(min) - 1 to ceil(max) + 1. */
export function scaleDomain(valuesC: readonly number[], unit: Unit): { min: number; max: number } {
  const conv = (c: number) => (unit === 'F' ? cToF(c) : c);
  if (valuesC.length === 0) {
    return { min: conv(FALLBACK_DOMAIN_C[0]), max: conv(FALLBACK_DOMAIN_C[1]) };
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of valuesC) {
    const v = conv(c);
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return { min: Math.floor(lo) - 1, max: Math.ceil(hi) + 1 };
}

export interface ColorScale {
  unit: Unit;
  min: number;
  max: number;
  /** Where freezing sits on the ramp (0..1), or null when it is outside the domain. */
  freezingFraction: number | null;
  rgbAtDisplay(value: number): [number, number, number];
  hexAtDisplay(value: number): string;
  rgbAtC(tempC: number): [number, number, number];
  hexAtC(tempC: number): string;
  /** A CSS `linear-gradient(...)` of the whole ramp, left = cold. */
  cssGradient(): string;
}

export function createColorScale(valuesC: readonly number[], unit: Unit): ColorScale {
  const { min, max } = scaleDomain(valuesC, unit);
  const span = max - min || 1;
  const rgbAtDisplay = (v: number) => rgbAtFraction((v - min) / span);
  const toDisplay = (c: number) => (unit === 'F' ? cToF(c) : c);
  const freezing = unit === 'F' ? 32 : 0;
  const freezingFraction = freezing > min && freezing < max ? (freezing - min) / span : null;
  return {
    unit,
    min,
    max,
    freezingFraction,
    rgbAtDisplay,
    hexAtDisplay: (v) => rgbToHex(rgbAtDisplay(v)),
    rgbAtC: (c) => rgbAtDisplay(toDisplay(c)),
    hexAtC: (c) => rgbToHex(rgbAtDisplay(toDisplay(c))),
    cssGradient: () => {
      const stops = SCALE_STOPS.map((h, i) => `${h} ${((i / (SCALE_STOPS.length - 1)) * 100).toFixed(1)}%`);
      return `linear-gradient(90deg, ${stops.join(', ')})`;
    },
  };
}

/** WCAG relative luminance of an sRGB colour (0..255 channels). */
export function relativeLuminance(rgb: RGB): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

/** Black or white, whichever has the higher WCAG contrast against the background. */
export function textColorFor(bg: string | RGB): '#000000' | '#ffffff' {
  const rgb = typeof bg === 'string' ? hexToRgb(bg) : bg;
  const L = relativeLuminance(rgb);
  const contrastWhite = 1.05 / (L + 0.05);
  const contrastBlack = (L + 0.05) / 0.05;
  return contrastBlack >= contrastWhite ? '#000000' : '#ffffff';
}

/** WCAG AA contrast for normal-size text. */
export const MIN_TEXT_CONTRAST = 4.5;

function contrastRatio(a: RGB, b: RGB): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function rgbToHsl([r, g, b]: RGB): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === rn ? ((gn - bn) / d) % 6 : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const ch = (v: number) => Math.min(255, Math.max(0, Math.round((v + m) * 255)));
  return [ch(r), ch(g), ch(b)];
}

/**
 * A scale colour made fit for text drawn over `background` (the dark water colour of the terrain painter):
 * lightened, hue and saturation kept, until its WCAG contrast ratio against the background is at least
 * {@link MIN_TEXT_CONTRAST}. A colour that already passes comes back unchanged.
 */
export function legibleTextColor(rgb: RGB, background: RGB, minContrast = MIN_TEXT_CONTRAST): [number, number, number] {
  const same: [number, number, number] = [rgb[0], rgb[1], rgb[2]];
  if (contrastRatio(rgb, background) >= minContrast) return same;
  const [h, s, l0] = rgbToHsl(rgb);
  const at = (l: number) => hslToRgb(h, s, l);
  // Contrast rises with HSL lightness, and white always passes against a dark background. Bisect to the smallest lightness that does.
  let lo = l0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (contrastRatio(at(mid), background) >= minContrast) hi = mid;
    else lo = mid;
  }
  // 8-bit rounding can land a hair under the target; step up until it does not.
  let out = at(hi);
  for (let l = hi; contrastRatio(out, background) < minContrast && l < 1; ) {
    l = Math.min(1, l + 0.002);
    out = at(l);
  }
  return out;
}
