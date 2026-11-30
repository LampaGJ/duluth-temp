import { describe, expect, it } from 'vitest';
import { POLE_CLEARANCE_KM, POSE_GLSL, CLOTH_VERT, PARTS_VERT, OBSTACLE_MARGIN_KM, buildSignGeometry, poleClearanceFor, poleTop, signScale, type PoleTopInput } from '../src/scene/hoodSigns';
import { RELIEF_GLSL, RELIEF_MARGIN_KM, RELIEF_RADII_KM, RELIEF_SAMPLES, poleClearanceOver, reliefAtReach, reliefProfileM, reliefWithinM } from '../src/scene/poleRelief';

// Issue #46: a pole rises over the relief around it as drawn, so no flag sits below the hills beside it.

/** A synthetic height field `w` x `h` px with `f(i, j)` metres in each cell. */
function field(w: number, h: number, f: (i: number, j: number) => number): Float32Array {
  const a = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) a[j * w + i] = f(i, j);
  return a;
}

const W = 200;
const H = 200;
const KM_PER_PX = 0.05; // 50 m cells, like the real terrain
const STEP = 2;

describe('the relief around an anchor (reliefWithinM)', () => {
  it('is 0 on a flat plain', () => {
    const flat = field(W, H, () => 190);
    expect(reliefWithinM(flat, W, H, STEP, 100.5, 100.5, 40)).toBe(0);
  });

  it('is the height of a 100 m wall within the radius, and 0 outside it', () => {
    // The anchor stands on a valley floor at 190 m; a wall 100 m higher begins 30 cells (1.5 km) east.
    const valley = field(W, H, (i) => (i >= 130 ? 290 : 190));
    const u = 100.5;
    const v = 100.5;
    expect(reliefWithinM(valley, W, H, STEP, u, v, 35)).toBe(100);
    expect(reliefWithinM(valley, W, H, STEP, u, v, 25)).toBe(0);
  });

  it('measures above the anchor ground, never below it', () => {
    // The anchor stands on the 400 m ground; a lower plain lies within the radius to the east.
    const hill = field(W, H, (i) => (i < 100 ? 400 : 250));
    expect(reliefWithinM(hill, W, H, STEP, 90.5, 100.5, 40)).toBe(0);
  });

  it('stays inside the grid at an edge', () => {
    const wall = field(W, H, (i) => (i >= 5 ? 300 : 200));
    expect(reliefWithinM(wall, W, H, STEP, 0.5, 0.5, 20)).toBe(100);
  });
});

describe('the relief profile (reliefProfileM)', () => {
  it('has one value per radius, never falling as the radius grows, and 0 on a plain', () => {
    const slope = field(W, H, (i) => 190 + i * 2);
    const p = reliefProfileM(slope, W, H, STEP, 20.5, 100.5, KM_PER_PX);
    expect(p.length).toBe(RELIEF_SAMPLES);
    expect(RELIEF_RADII_KM.length).toBe(RELIEF_SAMPLES);
    const falls = p.filter((x, i) => i > 0 && x < (p[i - 1] as number)).length;
    expect(falls).toBe(0);
    expect(p[RELIEF_SAMPLES - 1]).toBeGreaterThan(0);
    const plain = reliefProfileM(
      field(W, H, () => 200),
      W,
      H,
      STEP,
      100.5,
      100.5,
      KM_PER_PX,
    );
    expect(plain.every((x) => x === 0)).toBe(true);
  });

  it('puts a wall at 1.5 km into the samples from the first radius that reaches it', () => {
    const valley = field(W, H, (i) => (i >= 130 ? 290 : 190));
    const p = reliefProfileM(valley, W, H, STEP, 100.5, 100.5, KM_PER_PX);
    const reached = RELIEF_RADII_KM.map((r, i) => ({ r, v: p[i] as number }));
    expect(reached.filter((x) => x.r < 1.5 && x.v > 0).length).toBe(0);
    expect(reached.filter((x) => x.r >= 1.6 && x.v !== 100).length).toBe(0);
  });
});

describe('the relief at a cloth reach (reliefAtReach)', () => {
  const profile = [5, 12, 49, 105, 162, 195, 207, 228];

  it('is never under the true relief at any reach: the curve runs one sample ahead', () => {
    // The true relief within r is at most the sample at the first radius that holds r.
    const under: string[] = [];
    for (let r = 0.01; r <= RELIEF_RADII_KM[RELIEF_SAMPLES - 1]!; r += 0.01) {
      const k = RELIEF_RADII_KM.findIndex((x) => x >= r);
      const bound = profile[k] as number;
      if (reliefAtReach(profile, r) < bound - 1e-9) under.push(r.toFixed(2));
    }
    expect(under).toEqual([]);
  });

  it('rises smoothly and never falls as the reach grows', () => {
    let falls = 0;
    let last = -1;
    for (let r = 0; r <= 6; r += 0.01) {
      const v = reliefAtReach(profile, r);
      if (v < last - 1e-9) falls++;
      last = v;
    }
    expect(falls).toBe(0);
  });

  it('gives the first sample at no reach, and the last beyond the largest radius', () => {
    expect(reliefAtReach(profile, 0)).toBe(5);
    expect(reliefAtReach(profile, 99)).toBe(228);
  });

  it('is 0 for a flat profile', () => {
    expect(reliefAtReach(new Array(RELIEF_SAMPLES).fill(0), 1.3)).toBe(0);
  });
});

describe('the pole clearance rule (poleClearanceOver)', () => {
  const exags = [1, 5, 10] as const;
  const structOf = (e: number) => 1 + (e - 1) * 0.5;

  it('keeps the fixed minimum on flat ground at every exaggeration', () => {
    const wrong = exags.filter((e) => poleClearanceOver(poleClearanceFor(POLE_CLEARANCE_KM, 0, structOf(e)), 0, e) !== POLE_CLEARANCE_KM);
    expect(wrong).toEqual([]);
  });

  it('keeps a building lift when it is the largest', () => {
    const e = 5;
    const lift = poleClearanceFor(POLE_CLEARANCE_KM, 150, structOf(e));
    expect(lift).toBeGreaterThan(POLE_CLEARANCE_KM);
    expect(poleClearanceOver(lift, 20, e)).toBe(lift); // 20 m of relief at 5x is 0.1 km: under the lift
  });

  it('follows the relief times the terrain exaggeration, plus the margin, when that is the largest', () => {
    const rows = exags.map((e) => ({ e, got: poleClearanceOver(POLE_CLEARANCE_KM, 94.5, e), want: (94.5 / 1000) * e + RELIEF_MARGIN_KM }));
    // 94.5 m: 0.125 km at 1x (over the 0.12 minimum), 0.5 km at 5x, 0.975 km at 10x.
    const off = rows.filter((r) => Math.abs(r.got - r.want) > 1e-12);
    expect(off).toEqual([]);
    expect(rows[0]!.got).toBeGreaterThan(POLE_CLEARANCE_KM);
  });

  it('takes the largest of the three when all apply', () => {
    const e = 5;
    const building = poleClearanceFor(POLE_CLEARANCE_KM, 300, structOf(e)); // 0.3 * 3 + 0.04 = 0.94
    const relief = (150 / 1000) * e + RELIEF_MARGIN_KM; // 0.78
    expect(poleClearanceOver(building, 150, e)).toBe(Math.max(building, relief));
    expect(poleClearanceOver(building, 150, e)).toBe(building);
    expect(poleClearanceOver(building, 250, e)).toBeCloseTo((250 / 1000) * e + RELIEF_MARGIN_KM, 12);
  });

  it('leaves a margin over the relief and does not shrink the building margin', () => {
    expect(RELIEF_MARGIN_KM).toBeGreaterThan(0);
    expect(OBSTACLE_MARGIN_KM).toBeGreaterThan(0);
  });
});

describe('the pole top and the shader agree on the relief clearance', () => {
  const PX_K = 0.001;
  const profile = [4, 51, 82, 94, 94, 94, 159, 212];
  // A long cloth: 12 reference units, so at the world-size cap its reach (5.3 km) is past the largest radius.
  const AREA: PoleTopInput = { x: 0, z: 0, groundKm: 0.2, clearKm: POLE_CLEARANCE_KM, obstacleM: 0, rise: 0, fabricW: 12, reliefM: profile };
  const FAR = { x: 0, y: 30, z: 40 };

  it('lifts the clearance with the relief as the exaggeration grows, with the flag drawn whole', () => {
    const at = (e: number) => poleTop(AREA, e, 1 + (e - 1) * 0.5, FAR, PX_K).clearKm;
    const c1 = at(1);
    const c5 = at(5);
    const c10 = at(10);
    expect(c5).toBeGreaterThan(c1);
    expect(c10).toBeGreaterThan(c5);
    // At the far view the cloth is at its world-size cap, so its reach is the whole cloth length: the last sample.
    expect(c5).toBeCloseTo((212 / 1000) * 5 + RELIEF_MARGIN_KM, 9);
  });

  it('reports the clearance the pole top uses: the cap stands that far over its base', () => {
    const t = poleTop(AREA, 5, 3, FAR, PX_K);
    expect(t.clearKm).toBeGreaterThan(POLE_CLEARANCE_KM);
    const capTop = t.y;
    const base = AREA.groundKm * 5;
    expect(capTop).toBeGreaterThan(base + t.clearKm);
  });

  it('reads the relief at the reach of the cloth, which shrinks as the camera nears', () => {
    const far = poleTop(AREA, 5, 3, { x: 0, y: 30, z: 40 }, PX_K).clearKm;
    const near = poleTop(AREA, 5, 3, { x: 0, y: 1.2, z: 0.8 }, PX_K).clearKm;
    expect(near).toBeLessThan(far);
  });

  it('is the old pose when the area has no relief data', () => {
    const plain = poleTop({ ...AREA, reliefM: undefined, fabricW: undefined }, 5, 3, FAR, PX_K);
    expect(plain.clearKm).toBe(POLE_CLEARANCE_KM);
  });

  it('uses the sign scale of the camera distance, from the hoist at the existing clearance, for the reach', () => {
    const cam = { x: 0, y: 2, z: 3 };
    const dist = Math.hypot(cam.y - (0.2 * 5 + POLE_CLEARANCE_KM), cam.z);
    const reach = 12 * signScale(dist, PX_K);
    expect(reach).toBeGreaterThan(0.65); // mid-curve, not at either end
    expect(reach).toBeLessThan(4.5);
    const want = poleClearanceOver(POLE_CLEARANCE_KM, reliefAtReach(profile, reach), 5);
    expect(poleTop(AREA, 5, 3, cam, PX_K).clearKm).toBeCloseTo(want, 12);
  });

  it('puts the same functions, constants and call into both vertex programs', () => {
    expect(POSE_GLSL).toContain(RELIEF_GLSL);
    expect(CLOTH_VERT).toContain(POSE_GLSL);
    expect(PARTS_VERT).toContain(POSE_GLSL);
    expect(RELIEF_GLSL).toContain(`const float RELIEF_MARGIN_KM = ${RELIEF_MARGIN_KM};`);
    for (const r of RELIEF_RADII_KM) expect(RELIEF_GLSL).toContain(String(r));
    expect(POSE_GLSL).toContain('float clear = reliefClearance(clear0, reliefAt(reach, aReliefA, aReliefB), uExag);');
    expect(POSE_GLSL).toContain('uniform float uExag;');
    expect(POSE_GLSL).toContain('attribute vec4 aReliefA;');
    expect(POSE_GLSL).toContain('attribute vec4 aReliefB;');
  });

  it('computes the reach from the existing clearance, so no value depends on itself', () => {
    expect(POSE_GLSL).toContain('float reach = aFlag.z * clamp(TARGET_PX * reachDist * uPxK, CLOTH_MIN_KM, CLOTH_MAX_KM) / FABRIC_H;');
    expect(POSE_GLSL).toContain('float clear0 = aFlag.w > 0.0');
  });
});

describe('the sign geometry carries each area relief profile', () => {
  const spec = (id: number, reliefM?: readonly number[]) => ({
    id,
    x: id,
    z: 0,
    groundKm: 0.2,
    fabricW: 5,
    uv: { u0: 0, v0: 0, u1: 1, v1: 1 },
    reliefM,
  });

  it('writes the eight samples of each area to every vertex of its cloth and parts, in two vec4 attributes', () => {
    const g = buildSignGeometry([spec(1, [1, 2, 3, 4, 5, 6, 7, 8]), spec(2, [10, 20, 30, 40, 50, 60, 70, 80])]);
    for (const geo of [g.cloth, g.parts]) {
      const a = geo.getAttribute('aReliefA');
      const b = geo.getAttribute('aReliefB');
      expect(a.itemSize).toBe(4);
      expect(b.itemSize).toBe(4);
      expect([a.getX(0), a.getW(0), b.getX(0), b.getW(0)]).toEqual([1, 4, 5, 8]);
      const last = a.count - 1;
      expect([a.getX(last), a.getW(last), b.getX(last), b.getW(last)]).toEqual([10, 40, 50, 80]);
    }
  });

  it('writes zeros for an area without a profile', () => {
    const g = buildSignGeometry([spec(1)]);
    const a = g.cloth.getAttribute('aReliefA');
    const zeros = Array.from({ length: a.count }, (_, i) => a.getX(i) + a.getY(i) + a.getZ(i) + a.getW(i)).filter((x) => x !== 0).length;
    expect(zeros).toBe(0);
  });
});
