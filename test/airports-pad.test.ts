import { describe, expect, it } from 'vitest';
import { BANK_MAX_REACH_M, BANK_MIN_REACH_M, bankReachM, isPaintedWater, offsetRing, paintedGroundM, smoothShares } from '../src/scene/airportPad';
import { KIND_BANK, KIND_SHOULDER, SHOULDER_M, buildGround } from '../src/scene/airportGeometry';
import type { AirportsJson } from '../src/scene/airportData';

// Sky Harbor lies on a sand bar the 52 m elevation grid reads as lake along its harbor edge. Where an airport feature stands over ground
// the page paints as water, the ground arrays carry a sand bank around it. These tests cover the pure rules and the ground they give.

describe('the ground the page paints as water', () => {
  // 2 x 2 pixels: the painter blends the four pixel centres bilinearly, a pixel i standing at u = i + 0.5.
  const heights = new Float32Array([100, 104, 108, 112]);
  it('reads a pixel centre exactly and blends the four in the middle', () => {
    expect(paintedGroundM(heights, 2, 2, 0.5, 0.5)).toBeCloseTo(100);
    expect(paintedGroundM(heights, 2, 2, 1.5, 1.5)).toBeCloseTo(112);
    expect(paintedGroundM(heights, 2, 2, 1, 1)).toBeCloseTo(106);
  });
  it('holds the edge value outside the grid', () => {
    expect(paintedGroundM(heights, 2, 2, -5, -5)).toBeCloseTo(100);
    expect(paintedGroundM(heights, 2, 2, 9, 9)).toBeCloseTo(112);
  });
  it('counts ground at or below the water level plus the paint margin as water', () => {
    expect(isPaintedWater(183.5, 183.5)).toBe(true);
    expect(isPaintedWater(183.79, 183.5)).toBe(true);
    expect(isPaintedWater(183.81, 183.5)).toBe(false);
  });
});

describe('the bank rules', () => {
  it('slopes a bank from its top to the water, within a least and a greatest reach', () => {
    expect(bankReachM(0.01)).toBe(BANK_MIN_REACH_M);
    expect(bankReachM(2)).toBeGreaterThan(BANK_MIN_REACH_M);
    expect(bankReachM(2)).toBeLessThan(BANK_MAX_REACH_M);
    expect(bankReachM(500)).toBe(BANK_MAX_REACH_M);
  });
  it('smooths shares with a running mean that uses only the samples inside the list', () => {
    const s = smoothShares([0, 0, 1, 0, 0], 1);
    expect(s[0]).toBeCloseTo(0);
    expect(s[1]).toBeCloseTo(1 / 3);
    expect(s[2]).toBeCloseTo(1 / 3);
    expect(s[3]).toBeCloseTo(1 / 3);
    expect(s[4]).toBeCloseTo(0);
    expect(smoothShares([1, 0], 1)).toEqual([0.5, 0.5]);
    expect(smoothShares([0.25], 3)).toEqual([0.25]);
  });
  it('moves every ring corner out by the distance, whichever way the ring turns', () => {
    const square: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    for (const ring of [square, [...square].reverse()]) {
      // Each corner of the offset square is 2 outside both sides it touches.
      const out = offsetRing(ring, 2).map((p) => `${Math.round(p[0] * 1e6) / 1e6},${Math.round(p[1] * 1e6) / 1e6}`);
      expect([...out].sort()).toEqual(['-2,-2', '-2,12', '12,-2', '12,12']);
    }
  });
});

describe('the ground arrays over ground painted as water', () => {
  // 60 x 40 pixels of 50 m. The west half (pixel columns 0..29) is at the water level, 100 m; the east half rises 4 m, so the painted
  // shore (100.3 m) lies along x = 29.575 px, the pixel centres 29.5 and 30.5 blending between. Water level 100 m.
  const W = 60;
  const H = 40;
  const k = 0.05;
  const heights = new Float32Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) heights[j * W + i] = i < 30 ? 100 : 104;
  const mesh = { width: W, height: H, step: 1, kmPerPx: k };
  const q = 64;
  const wetData = {
    // A runway along the shore (its west side wet, its east side dry), a taxiway out into the water, an apron straddling the shore, and
    // a taxiway wholly on land.
    // Its centre at 29.55 px puts the west edge at 29.32 px (painted as water, which ends at 29.575 px) and the east edge at 29.78 px (land).
    runways: [{ airport: 'KDYT', way: 1, ref: '14/32', surface: 'asphalt', widthM: 22.86, ends: [32, 14], points: [29.55 * q, 5 * q, 29.55 * q, 35 * q] }],
    taxiways: [
      { airport: 'KDYT', way: 2, widthM: 10.5, points: [40 * q, 8 * q, 20 * q, 8 * q] },
      { airport: 'KDYT', way: 3, widthM: 10.5, points: [40 * q, 30 * q, 55 * q, 30 * q] },
    ],
    aprons: [{ airport: 'KDYT', way: 4, ring: [26 * q, 12 * q, 36 * q, 12 * q, 36 * q, 18 * q, 26 * q, 18 * q] }],
  } as unknown as AirportsJson;
  const out = buildGround(wetData, mesh, heights, 100);
  const x = (v: number) => out.position[3 * v] as number;

  it('carries the runway shoulder farther out on the wet side, and sand colours it', () => {
    // A shoulder vertex's uv.y is its metres across the runway: positive on the right of the way from its first end, which is west here.
    let westFar = 0;
    let eastFar = 0;
    let westSand = 0;
    let eastSand = 0;
    for (let v = 0; v < out.kind.length; v++) {
      if (out.kind[v] !== KIND_SHOULDER) continue;
      const across = out.uv[2 * v + 1] as number;
      const beyond = Math.abs(across) - 22.86 / 2;
      if (across > 0) {
        westFar = Math.max(westFar, beyond);
        westSand = Math.max(westSand, out.runway[4 * v + 2] as number);
      } else {
        eastFar = Math.max(eastFar, beyond);
        eastSand = Math.max(eastSand, out.runway[4 * v + 2] as number);
      }
    }
    expect({ westReachesPastTheDryShoulder: westFar > SHOULDER_M + 5, eastKeepsItsShoulder: Math.abs(eastFar - SHOULDER_M) < 1e-3 }).toEqual({
      westReachesPastTheDryShoulder: true,
      eastKeepsItsShoulder: true,
    });
    expect({ westSand, eastSand }).toEqual({ westSand: 1, eastSand: 0 });
  });

  it('keeps the bank end on the water level, just above it, and never above the runway', () => {
    let high = 0;
    let low = 0;
    let n = 0;
    for (let v = 0; v < out.kind.length; v++) {
      if (out.kind[v] !== KIND_SHOULDER) continue;
      const across = out.uv[2 * v + 1] as number;
      if (across <= 0 || Math.abs(across) - 22.86 / 2 < SHOULDER_M + 5) continue;
      n++;
      const yM = (out.position[3 * v + 1] as number) * 1000;
      if (yM > 100 + 0.5) high++;
      if (yM < 100) low++;
    }
    expect(n).toBeGreaterThan(5);
    expect({ high, low }).toEqual({ high: 0, low: 0 });
  });

  it('puts a sand bank beside a taxiway over water, and none beside one on land', () => {
    let wet = 0;
    let dry = 0;
    for (let v = 0; v < out.kind.length; v++) {
      if (out.kind[v] !== KIND_BANK) continue;
      const z = (out.position[3 * v + 2] as number) / k + H / 2;
      // Taxiway 2 lies at 8 px and the apron at 12..18 px from the north; taxiway 3 lies at 30 px.
      if (z < 11) wet++;
      if (z > 28) dry++;
    }
    expect(wet).toBeGreaterThan(4);
    expect(dry).toBe(0);
  });

  it('lays a bank round the wet edge of an apron and holds the bank on the water side of the shore', () => {
    let apron = 0;
    let onLand = 0;
    for (let v = 0; v < out.kind.length; v++) {
      if (out.kind[v] !== KIND_BANK) continue;
      const px = x(v) / k + W / 2;
      const pz = (out.position[3 * v + 2] as number) / k + H / 2;
      if (pz > 10.5 && pz < 19.5) {
        apron++;
        if (px > 36.5) onLand++;
      }
    }
    expect(apron).toBeGreaterThan(3);
    expect(onLand).toBe(0);
  });

  it('builds indices that all point at real vertices', () => {
    let bad = 0;
    for (const i of out.index) if (i >= out.kind.length) bad++;
    expect(bad).toBe(0);
    expect(out.index.length % 3).toBe(0);
  });
});

describe('the ground arrays over dry ground', () => {
  const W = 40;
  const H = 40;
  const heights = new Float32Array(W * H).fill(400);
  const mesh = { width: W, height: H, step: 2, kmPerPx: 0.05 };
  const q = 64;
  const dryData = {
    runways: [{ airport: 'KDLH', way: 1, ref: '09/27', surface: 'asphalt', widthM: 45, ends: [9, 27], points: [5 * q, 20 * q, 35 * q, 20 * q] }],
    taxiways: [{ airport: 'KDLH', way: 2, widthM: 23, points: [10 * q, 10 * q, 30 * q, 10 * q] }],
    aprons: [{ airport: 'KDLH', way: 3, ring: [8 * q, 25 * q, 18 * q, 25 * q, 18 * q, 33 * q, 8 * q, 33 * q] }],
  } as unknown as AirportsJson;
  const out = buildGround(dryData, mesh, heights, 100);

  it('adds no bank and keeps every shoulder at its usual width with no sand', () => {
    let banks = 0;
    let wide = 0;
    let sand = 0;
    for (let v = 0; v < out.kind.length; v++) {
      if (out.kind[v] === KIND_BANK) banks++;
      if (out.kind[v] !== KIND_SHOULDER) continue;
      if (Math.abs(Math.abs(out.uv[2 * v + 1] as number) - 22.5) > SHOULDER_M + 1e-3) wide++;
      if ((out.runway[4 * v + 2] as number) !== 0) sand++;
    }
    expect({ banks, wide, sand }).toEqual({ banks: 0, wide: 0, sand: 0 });
  });
});
