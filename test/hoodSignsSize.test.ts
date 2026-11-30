import { describe, expect, it } from 'vitest';
import {
  BELLY,
  CLOTH_MAX_KM,
  CLOTH_MIN_KM,
  FABRIC_H,
  NAME_FONT_PX,
  POLE_CLEARANCE_KM,
  POLE_MIN_PX,
  SIGN_TARGET_PX,
  TIER_GAP,
  TIER_STEP,
  clothLayout,
  clothLocal,
  estimateTextPx,
  nameCapPx,
  poleRadiusKm,
  poleRises,
  poleVertex,
  signCenterAboveKm,
  tierRise,
  windStrength,
} from '../src/scene/hoodSigns';

// Issue #33: the lake clipped drooping flags, the flags were too small to read, and the cloths hung at a slant.

const WINDS_MS = [0, 0.5, 2, 5, 8, 12, 20];
const TIMES = [0, 0.7, 3.1, 12.4, 99.9];
const W = 4.5;

describe('flag size (issue #33)', () => {
  it('targets about 60 CSS px of cloth with name capitals of at least 11 px, and a wide far clamp', () => {
    expect([SIGN_TARGET_PX, nameCapPx(SIGN_TARGET_PX) >= 11, CLOTH_MAX_KM > 0.42]).toEqual([60, true, true]);
  });
  it('holds the target size close up: the near clamp starts only within about 1 km on a phone', () => {
    // A 45 degree field of view on an 844 px tall canvas: the distance at which 60 px of cloth is CLOTH_MIN_KM tall.
    const pxK = (2 * Math.tan((45 * Math.PI) / 360)) / 844;
    expect(CLOTH_MIN_KM / (SIGN_TARGET_PX * pxK)).toBeLessThan(1);
  });

  it('gives the pole at least POLE_MIN_PX of screen width however small the sign scale', () => {
    const pxK = 0.0008;
    const d = 30;
    expect((2 * poleRadiusKm(0.001, d, pxK)) / (d * pxK)).toBeGreaterThanOrEqual(POLE_MIN_PX - 1e-9);
  });

  it('keeps the longest real name inside the cloth layout at the new font size', () => {
    const l = clothLayout(estimateTextPx('Morley Heights / Parkview', NAME_FONT_PX), 60);
    expect(l.fw).toBeGreaterThan(estimateTextPx('Morley Heights / Parkview', NAME_FONT_PX));
  });
});

describe('level cloth in a vertical plane (issue #33 follow-up)', () => {
  it('keeps the top edge level, at the hoist height, for every wind, time and point along it', () => {
    const off: string[] = [];
    for (const ms of WINDS_MS)
      for (const t of TIMES)
        for (let i = 0; i <= 10; i++) {
          const y = clothLocal((i / 10) * W, FABRIC_H / 2, W, t, 1.3, windStrength(ms), 2)[1];
          if (Math.abs(y - FABRIC_H / 2) > 1e-12) off.push(`${ms} ${t} ${i}`);
        }
    expect(off).toEqual([]);
  });

  it('keeps the text baseline level: every point of a horizontal line in the text box stays at one height', () => {
    // The name sits a little above the middle; a line there may belly at most its share of BELLY, far below a slant.
    let worst = 0;
    for (const ms of WINDS_MS)
      for (const t of TIMES) {
        const ys = [0.2, 0.4, 0.6, 0.8].map((u) => clothLocal(u * W, 0.2, W, t, 0.4, windStrength(ms), 1)[1]);
        worst = Math.max(worst, Math.max(...ys) - Math.min(...ys));
      }
    expect(worst).toBeLessThan(0.05 * FABRIC_H);
  });

  it('never moves a cloth point along the cloth, and leaves the hoist edge still', () => {
    const hoist = clothLocal(0, -0.7, W, 5, 2, windStrength(0), 1);
    expect([clothLocal(3, 0.1, W, 5, 2, 0.6, 1)[0], hoist[1], Math.abs(hoist[2])]).toEqual([3, -0.7, 0]);
  });

  it('bellies the calm lower fly corner by BELLY at most and not at all at full strength', () => {
    const calm = clothLocal(W, -FABRIC_H / 2, W, 0, 0, 0, 1)[1];
    const full = clothLocal(W, -FABRIC_H / 2, W, 0, 0, 1, 1)[1];
    expect([calm, full]).toEqual([-FABRIC_H / 2 - BELLY, -FABRIC_H / 2]);
  });
});

describe('vertical pole (issue #33 follow-up)', () => {
  it('puts the pole top straight over the base for every wind and time', () => {
    const base = [4.96, 0.92, 1.13] as const;
    const off: number[] = [];
    for (const ms of WINDS_MS)
      for (const t of TIMES) {
        const sS = 0.2 + 0.01 * t;
        const top = poleVertex(base, 0, 1, 0, poleRadiusKm(sS, 5, 0.001), base[1] + signCenterAboveKm(0.12, sS) + windStrength(ms));
        off.push(Math.hypot(top[0] - base[0], top[2] - base[2]));
      }
    expect(Math.max(...off)).toBe(0);
  });
});

describe('no part of the cloth below the pole base (issue #33 clipping cause)', () => {
  it('keeps the lowest cloth point (bottom edge and calm belly) at or above the clearance for every wind and scale', () => {
    const bad: string[] = [];
    for (const ms of WINDS_MS)
      for (const sS of [0.05, 0.1, 0.3, 0.45])
        for (const t of TIMES) {
          const centre = signCenterAboveKm(0.12, sS);
          let lowest = Infinity;
          for (let i = 0; i <= 20; i++) lowest = Math.min(lowest, clothLocal((i / 20) * W, -FABRIC_H / 2, W, t, 0, windStrength(ms), 2)[1]);
          if (centre + lowest * sS < 0.12 - 1e-12) bad.push(`${ms} ${sS} ${t}`);
        }
    expect(bad).toEqual([]);
  });
});

describe('pole tiers in cloth units (issue #41)', () => {
  it('steps one tier by a cloth height, the calm belly and a small gap, so one tier clears the next in calm air', () => {
    const lowestOfUpper = tierRise(1) - FABRIC_H / 2 - BELLY; // relative to the lower tier's centre, reference units
    const topOfLower = FABRIC_H / 2;
    expect([tierRise(0), TIER_STEP]).toEqual([0, FABRIC_H + BELLY + TIER_GAP]);
    expect(lowestOfUpper - topOfLower).toBeCloseTo(TIER_GAP, 12);
    expect(TIER_GAP).toBeGreaterThan(0);
  });

  it('keeps the separation at every zoom: the tier step in km grows with the sign scale, one for one', () => {
    const bad: number[] = [];
    for (const sS of [0.07, 0.15, 0.3, 0.44]) {
      const stepKm = tierRise(1) * sS;
      const clothKm = FABRIC_H * sS;
      if (stepKm <= clothKm) bad.push(sS);
    }
    expect(bad).toEqual([]);
  });

  it('turns the layout into rises: conflicting areas get different rises, a lone area none, whatever the order', () => {
    const areas = [
      { id: 'b', x: 1, z: 0, fabricW: 4 },
      { id: 7, x: 0, z: 0, fabricW: 4 },
      { id: 'far', x: 80, z: 80, fabricW: 4 },
    ];
    const r = poleRises(areas);
    const reversed = poleRises([...areas].reverse());
    expect([r.get('b') !== r.get(7), r.get('far'), [...r].sort().toString() === [...reversed].sort().toString()]).toEqual([true, 0, true]);
  });

  it('measures the cloth at the largest size a sign reaches: two areas a cloth length apart at the cap conflict, two a little beyond both clothes do not', () => {
    const lenKm = (4 * CLOTH_MAX_KM) / FABRIC_H;
    const near = poleRises([
      { id: 1, x: 0, z: 0, fabricW: 4 },
      { id: 2, x: 1.9 * lenKm, z: 0, fabricW: 4 },
    ]);
    const far = poleRises([
      { id: 1, x: 0, z: 0, fabricW: 4 },
      { id: 2, x: 2.1 * lenKm, z: 0, fabricW: 4 },
    ]);
    expect([near.get(1) !== near.get(2), far.get(1), far.get(2)]).toEqual([true, 0, 0]);
  });

  it('gives every area a clearance of one common value, so the tiers alone set the pole heights', () => {
    expect(POLE_CLEARANCE_KM).toBeGreaterThan(0);
  });
});
