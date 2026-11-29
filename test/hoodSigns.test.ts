import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { packAtlas } from '../src/scene/hoods';
import type { Neighborhood } from '../src/scene/neighborhoodData';
import {
  ATLAS_K,
  ATLAS_MAX,
  CLOTH_MAX_KM,
  CLOTH_MIN_KM,
  DEFAULT_WIND_STRENGTH,
  FABRIC_H,
  NAME_FONT_PX,
  POLE_MAX_KM,
  OBSTACLE_MARGIN_KM,
  POLE_MIN_KM,
  poleClearanceFor,
  tallestBuildingNear,
  ROPE_INDICES,
  ROPE_VERTS,
  SIGN_TARGET_PX,
  DEFAULT_HEADING,
  DROOP_MAX,
  HEAD_BLEND_S,
  blendHeading,
  buildSignGeometry,
  droopAngle,
  headingFor,
  mirrorTextU,
  clothLayout,
  estimateTextPx,
  gustScale,
  luffing,
  partTemplateCounts,
  poleClearanceKm,
  rippleZ,
  signScale,
  signText,
  windLift,
  windStrength,
} from '../src/scene/hoodSigns';

const hoods = (JSON.parse(readFileSync(join(__dirname, '..', 'public', 'terrain', 'duluth-neighborhoods.json'), 'utf8')) as { neighborhoods: Neighborhood[] }).neighborhoods;

describe('wind to flag strength', () => {
  it('is 0 in calm air, 1 at about 12 m/s and above, with a gentle floor in light air', () => {
    expect(windStrength(0)).toBe(0);
    expect(windStrength(0.2)).toBe(0);
    expect(windStrength(0.5)).toBeGreaterThanOrEqual(0.12);
    expect(windStrength(6)).toBeCloseTo(0.5, 5);
    expect(windStrength(12)).toBe(1);
    expect(windStrength(30)).toBe(1);
    expect(windStrength(null)).toBe(DEFAULT_WIND_STRENGTH);
  });
  it('scales the gust term by the gust ratio: 1 at a typical 1.5 ratio or without a gust, more for gustier air, capped', () => {
    expect(gustScale(6, null)).toBe(1);
    expect(gustScale(6, 9)).toBeCloseTo(1, 5);
    expect(gustScale(6, 6)).toBe(0);
    expect(gustScale(4, 12)).toBe(2);
  });
});

describe('sign text', () => {
  const red = (c: number) => [c * 10, 0, 0] as const;
  it('puts the label on the first line and the average with a scale-colour chip on the second', () => {
    expect(signText('Lakeside', 5, 'F', red)).toEqual({ name: 'Lakeside', avg: '41°', chip: [50, 0, 0] });
    expect(signText('Lakeside', 5, 'C', red).avg).toBe('5°');
  });
  it('has no second line and no chip without an average', () => {
    expect(signText('Lakeside', null, 'F', red)).toEqual({ name: 'Lakeside', avg: null, chip: null });
  });
});

describe('cloth layout and atlas', () => {
  it('follows the reference proportions: pads, tail, a 12 px margin and room for both lines', () => {
    const l = clothLayout(100, 40);
    expect(l.fw).toBe(100 + l.padL + l.padR + l.tail);
    expect(l.cw).toBe(l.fw + 12);
    expect(l.ch).toBe(l.fh + 8);
    expect(clothLayout(10, 80).fw).toBe(80 + l.padL + l.padR + l.tail);
  });
  it('packs all 31 real labels into one atlas within the limit', () => {
    expect(hoods.length).toBe(31);
    const sizes = hoods.map((n) => {
      const l = clothLayout(estimateTextPx(n.label, NAME_FONT_PX), 60);
      return { w: Math.ceil(l.cw * ATLAS_K), h: Math.ceil(l.ch * ATLAS_K) };
    });
    const packed = packAtlas(sizes, ATLAS_MAX);
    expect(packed).not.toBeNull();
    expect(packed?.width).toBeLessThanOrEqual(ATLAS_MAX);
    expect(packed?.height).toBeLessThanOrEqual(ATLAS_MAX);
  });
});

describe('poles', () => {
  it('vary in height by neighborhood id, deterministically and within bounds', () => {
    const hs = hoods.map((n) => poleClearanceKm(n.id));
    expect(hs).toEqual(hoods.map((n) => poleClearanceKm(n.id)));
    expect(hs.filter((h) => h < POLE_MIN_KM || h > POLE_MAX_KM).length).toBe(0);
    expect(new Set(hs.map((h) => h.toFixed(4))).size).toBeGreaterThanOrEqual(6);
  });
});

describe('pole clearance over buildings', () => {
  it('keeps the id-varied height in the open and clears the tallest building near the anchor, at its drawn height', () => {
    expect(poleClearanceFor(0.15, 0, 3)).toBe(0.15);
    expect(poleClearanceFor(0.15, 75, 3)).toBeCloseTo(0.075 * 3 + OBSTACLE_MARGIN_KM, 9);
    expect(poleClearanceFor(0.3, 20, 3)).toBe(0.3);
  });
  it('finds the tallest building within the radius of each anchor', () => {
    const recs = { count: 3, x: Float32Array.of(10, 11, 50), y: Float32Array.of(10, 10, 50), heightM: Float32Array.of(30, 80, 200) };
    const out = tallestBuildingNear([{ id: 7, x: 10, y: 10 }, { id: 8, x: 100, y: 100 }], recs, 0.1, 0.017);
    expect(out.get(7)).toBe(80);
    expect(out.get(8)).toBe(0);
  });
});

describe('on-screen size', () => {
  // A 45 degree field of view on a 900 px tall canvas.
  const pxK = (2 * Math.tan((45 * Math.PI) / 360)) / 900;
  it('holds the cloth at the target pixel height between the clamps', () => {
    const d = 3;
    const clothPx = (FABRIC_H * signScale(d, pxK)) / (d * pxK);
    expect(clothPx).toBeCloseTo(SIGN_TARGET_PX, 5);
  });
  it('clamps close up and far away', () => {
    expect(FABRIC_H * signScale(0.01, pxK)).toBeCloseTo(CLOTH_MIN_KM, 9);
    expect(FABRIC_H * signScale(500, pxK)).toBeCloseTo(CLOTH_MAX_KM, 9);
  });
});

describe('cloth motion, mirrored from the reference', () => {
  it('ripples as sin(u*freq - t*speed + phase) * u^2 * amp * gust * (1 - luffing*0.7)', () => {
    // t = 0: dynAmpMul = 0.6 + 0.5 sin(1.1), dynFreqMul = 0.8 + 0.3 sin(3.7), gust = 1 + 0.9 * max(0, sin(0))^4 = 1.
    const amp = 0.35 * (0.6 + 0.5 * Math.sin(1.1));
    const freq = 5.5 * (0.8 + 0.3 * Math.sin(3.7));
    const lf = luffing(1);
    expect(lf).toBe(0);
    expect(rippleZ(1, 0, 0, 1, 1)).toBeCloseTo(Math.sin(freq) * amp, 9);
    expect(rippleZ(0, 0, 0, 1, 1)).toBe(0);
    expect(rippleZ(0.5, 0, 0, 0, 1)).toBe(0);
  });
  it('luffs below half strength: (max(0, 1 - 2s))^2', () => {
    expect(luffing(0)).toBe(1);
    expect(luffing(0.25)).toBeCloseTo(0.25, 9);
    expect(luffing(0.5)).toBe(0);
  });
  it('lifts as sin(u*3.5 - t*liftSpeed + 0.8 phase) * u^2 * 0.4 * gust * strength, and droops by -u^2 * luffing * 0.6', () => {
    // t = 0, phase = 0, u = 1, strength 1: sin(3.5) * 0.4; strength 0: the droop -0.6.
    expect(windLift(1, 0, 0, 1, 1)).toBeCloseTo(Math.sin(3.5) * 0.4, 9);
    expect(windLift(1, 0, 0, 0, 1)).toBeCloseTo(-0.6, 9);
  });
});

describe('downwind heading', () => {
  it('streams the flag toward fromDeg + 180: wind from the west flies east (0), from the south flies north (pi/2)', () => {
    expect(headingFor(270, 0)).toBeCloseTo(0, 9);
    expect(headingFor(180, 0)).toBeCloseTo(Math.PI / 2, 9);
    expect(headingFor(0, 0)).toBeCloseTo(-Math.PI / 2, 9);
  });
  it('keeps the last heading with no direction, and starts at the default', () => {
    expect(headingFor(null, 1.2)).toBe(1.2);
    expect(DEFAULT_HEADING).toBe(0);
  });
  it('turns the short way over HEAD_BLEND_S seconds', () => {
    // From 170 degrees to -170 degrees is 20 degrees through 180, not 340 back through 0.
    const from = (170 * Math.PI) / 180;
    const to = (-170 * Math.PI) / 180;
    const mid = blendHeading(from, to, 0, HEAD_BLEND_S / 2);
    expect(Math.abs(Math.cos(mid) - Math.cos(Math.PI))).toBeLessThan(1e-9);
    expect(blendHeading(from, to, 0, HEAD_BLEND_S * 2)).toBeCloseTo(from + (20 * Math.PI) / 180, 9);
    expect(blendHeading(from, to, 0, 0)).toBe(from);
  });
});

describe('droop', () => {
  it('hangs the fly end near the pole in calm air and stands it straight out at full strength', () => {
    expect(droopAngle(0)).toBe(DROOP_MAX);
    expect(droopAngle(1)).toBe(0);
    // Calm air: the shear plus the reference's gravity droop (-0.6 at the fly end) stays within 50 degrees below level for any
    // cloth from 3 to 8 reference units long, so a name stays readable; and it is never limp (at least 25 degrees).
    let tooLimp = 0;
    for (let fw = 3; fw <= 8; fw += 0.5) {
      const deg = (Math.atan2(Math.sin(DROOP_MAX) * fw + 0.6, Math.cos(DROOP_MAX) * fw) * 180) / Math.PI;
      if (deg > 50 || deg < 25) tooLimp++;
    }
    expect(tooLimp).toBe(0);
    expect(droopAngle(0.5)).toBeGreaterThan(0);
    expect(droopAngle(0.5)).toBeLessThan(DROOP_MAX / 2);
  });
});

describe('text from the back', () => {
  it('mirrors u inside the text box only, so the back reads left to right and the pennant keeps its shape', () => {
    expect(mirrorTextU(0.3, 0.2, 0.8)).toBeCloseTo(0.7, 9);
    expect(mirrorTextU(0.1, 0.2, 0.8)).toBe(0.1);
    expect(mirrorTextU(0.95, 0.2, 0.8)).toBe(0.95);
  });
});

describe('sign geometry', () => {
  it('draws 31 signs in two meshes with fixed vertex and index counts', () => {
    const specs = hoods.map((n, i) => ({ id: n.id, x: i, z: -i, groundKm: 0.2, fabricW: 4, uv: { u0: 0, v0: 0, u1: 0.1, v1: 0.1 } }));
    const g = buildSignGeometry(specs);
    expect(g.cloth.getAttribute('position').count).toBe(31 * 42);
    expect(g.cloth.getIndex()?.count).toBe(31 * 120);
    const t = partTemplateCounts();
    expect(ROPE_VERTS).toBe(24);
    expect(ROPE_INDICES).toBe(72);
    expect(t.pole).toEqual({ verts: 10, indices: 24 });
    expect(g.parts.getAttribute('position').count).toBe(31 * t.totalVerts);
    expect(g.parts.getIndex()?.count).toBe(31 * t.totalIndices);
    expect(g.meshes).toBe(2);
  });
});
