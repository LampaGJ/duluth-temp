import { describe, expect, it } from 'vitest';
import {
  FILL_LIGHT,
  HOOD_SPRITE_DECL,
  HOOD_STAGE,
  RELIEF_FAR_FOOT_KM,
  RELIEF_MAX,
  RELIEF_MAX_NEAR,
  RELIEF_MIN,
  RELIEF_MIN_NEAR,
  RELIEF_NEAR_FOOT_KM,
  RELIEF_REF_LUM,
  RELIEF_REF_LUM_NEAR,
  fillPaint,
  reliefNearWeight,
} from '../src/scene/hoodOverlay';

// Close up the forest crowns (lit side, shaded side, gaps) must survive the neighborhood fill: the relief range of the tint widens as
// the pixel footprint gets small, and is the old range from afar, so the start views keep matching the legend.

const grey = (v: number): [number, number, number] => [v, v, v];
const lum = (c: readonly number[]): number => 0.2126 * (c[0] as number) + 0.7152 * (c[1] as number) + 0.0722 * (c[2] as number);
const peak = (c: readonly number[]): number => Math.max(...c);

describe('reliefNearWeight', () => {
  it('is 0 from afar, 1 close up, and falls smoothly in between', () => {
    expect(reliefNearWeight(RELIEF_FAR_FOOT_KM)).toBe(0);
    expect(reliefNearWeight(0.02)).toBe(0);
    expect(reliefNearWeight(Infinity)).toBe(0);
    expect(reliefNearWeight(RELIEF_NEAR_FOOT_KM)).toBe(1);
    expect(reliefNearWeight(0.0001)).toBe(1);
    const steps = 200;
    let worst = 0;
    let rising = 0;
    let prev = reliefNearWeight(RELIEF_NEAR_FOOT_KM);
    for (let i = 1; i <= steps; i++) {
      const w = reliefNearWeight(RELIEF_NEAR_FOOT_KM + ((RELIEF_FAR_FOOT_KM - RELIEF_NEAR_FOOT_KM) * i) / steps);
      worst = Math.max(worst, Math.abs(w - prev));
      if (w > prev + 1e-12) rising++;
      prev = w;
    }
    expect(worst).toBeLessThan(0.03);
    expect(rising).toBe(0);
  });
});

describe('fillPaint with a pixel footprint', () => {
  const hood: [number, number, number] = [0.3, 0.6, 0.8];

  it('is the old sum when the footprint is not given or is large', () => {
    const dark = fillPaint(grey(0.02), hood);
    expect(dark[2]).toBeCloseTo(0.8 * RELIEF_MIN * FILL_LIGHT, 9);
    expect(fillPaint(grey(0.02), hood, 0.01)).toEqual(dark);
    expect(fillPaint(grey(0.5), hood, 0.01)[2]).toBeCloseTo(0.8 * RELIEF_MAX * FILL_LIGHT, 9);
    expect(fillPaint(grey(RELIEF_REF_LUM), hood, 0.01)[2]).toBeCloseTo(0.8 * FILL_LIGHT, 9);
  });

  it('close up, a crown lit side and a gap differ far more than the old range allowed, and keep the colour ratios', () => {
    const near = RELIEF_NEAR_FOOT_KM / 2;
    const gap = fillPaint(grey(0.015), hood, near);
    const lit = fillPaint(grey(0.07), hood, near);
    expect(lit[2] / gap[2]).toBeGreaterThan(2.2);
    expect(lit[2] / gap[2]).toBeGreaterThan((RELIEF_MAX / RELIEF_MIN) * 1.3);
    // Hue is the scale colour's: the channels keep their ratios.
    expect(gap[1] / gap[2]).toBeCloseTo(0.75, 9);
    expect(lit[0] / lit[2]).toBeCloseTo(0.375, 9);
    // From afar the same two grounds read the same (the old clamp).
    const farGap = fillPaint(grey(0.015), hood, 0.01);
    const farLit = fillPaint(grey(0.07), hood, 0.01);
    expect(farLit[2] / farGap[2]).toBeLessThan(1.8);
  });

  it('shows the scale colour at the near reference ground', () => {
    const c = fillPaint(grey(RELIEF_REF_LUM_NEAR), hood, 0.0005);
    expect(c[2]).toBeCloseTo(0.8 * FILL_LIGHT, 9);
  });

  it('keeps pale warm fills from glaring: no channel above what the old range allowed', () => {
    const pale: [number, number, number] = [1, 0.85, 0.55];
    const limit = RELIEF_MAX * FILL_LIGHT * peak(pale);
    const over = [0.5, 0.2, 0.1, 0.05].filter((g) => [0.0003, 0.001, 0.002, 0.005, 0.01].some((f) => peak(fillPaint(grey(g), pale, f)) > Math.max(limit, 1) + 1e-9));
    expect(over).toEqual([]);
    const softer: [number, number, number] = [0.8, 0.5, 0.2];
    expect(peak(fillPaint(grey(0.5), softer, 0.0003))).toBeLessThanOrEqual(1 + 1e-9);
  });

  it('keeps dark cold fills from turning black: at least the near floor of the colour', () => {
    const cold: [number, number, number] = [0.01, 0.03, 0.2];
    const c = fillPaint(grey(0), cold, 0.0003);
    expect(c[2]).toBeCloseTo(0.2 * RELIEF_MIN_NEAR * FILL_LIGHT, 9);
    expect(lum(c)).toBeGreaterThan(0.3 * lum(cold));
    const blackish = [0.0003, 0.0007, 0.0015, 0.003, 0.006, 0.01].filter((f) => lum(fillPaint(grey(0), cold, f)) < 0.3 * lum(cold));
    expect(blackish).toEqual([]);
  });

  it('changes smoothly with the footprint: no jump in the paint', () => {
    const steps = 300;
    let worst = 0;
    let prev = fillPaint(grey(0.015), hood, RELIEF_NEAR_FOOT_KM)[2];
    for (let i = 1; i <= steps; i++) {
      const f = RELIEF_NEAR_FOOT_KM + ((RELIEF_FAR_FOOT_KM - RELIEF_NEAR_FOOT_KM) * i) / steps;
      const v = fillPaint(grey(0.015), hood, f)[2];
      worst = Math.max(worst, Math.abs(v - prev));
      prev = v;
    }
    expect(worst).toBeLessThan(0.02);
  });

  it('has a near range wider than the far one on both sides', () => {
    expect(RELIEF_MIN_NEAR).toBeLessThan(RELIEF_MIN);
    expect(RELIEF_MAX_NEAR).toBeGreaterThan(RELIEF_MAX);
    expect(RELIEF_NEAR_FOOT_KM).toBeLessThan(RELIEF_FAR_FOOT_KM);
  });
});

describe('the shader mirrors fillPaint', () => {
  it('carries the same constants, the footprint weight and the glare cap', () => {
    const decl = HOOD_STAGE.fragmentDecl;
    for (const v of [RELIEF_MIN, RELIEF_MAX, RELIEF_MIN_NEAR, RELIEF_MAX_NEAR, RELIEF_REF_LUM, RELIEF_REF_LUM_NEAR, FILL_LIGHT]) {
      expect(decl).toContain(Number.isInteger(v) ? v.toFixed(1) : String(v));
    }
    expect(HOOD_STAGE.fragmentBody).toContain(`smoothstep(${RELIEF_NEAR_FOOT_KM}, ${RELIEF_FAR_FOOT_KM}, `);
    expect(decl).toContain('vec3 hoodTint(vec3 base, vec3 hood, float nearW)');
    expect(decl).toContain('1.0 / max(peak');
  });

  it('keeps the two-argument hoodTint for the sprites, with the far range', () => {
    expect(HOOD_SPRITE_DECL).toContain('vec3 hoodTint(vec3 base, vec3 hood)');
    expect(HOOD_SPRITE_DECL).toContain('hoodTint(base, hood, 0.0)');
  });

  it('measures the footprint outside every branch and hands it to the ground tint', () => {
    const body = HOOD_STAGE.fragmentBody;
    expect(body).toContain('fwidth(vHoodWorld.xz)');
    expect(body.indexOf('fwidth(vHoodWorld.xz)')).toBeLessThan(body.indexOf('h.a > 0.003'));
    expect(body).toContain('hoodTint(diffuseColor.rgb, hc, nearW)');
    expect(body).toContain('hoodTint(diffuseColor.rgb, pow(fld.rgb, vec3(2.2)), nearW)');
  });
});
