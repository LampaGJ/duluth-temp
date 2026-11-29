import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FLAG_HIDE_PX,
  FLAG_LOD_GLSL,
  FLAG_SHOW_PX,
  NAMED_AREA_BOOST,
  areaExtentKm,
  flagExtentKm,
  areaScreenPx,
  flagFade,
  polygonsAreaKm2,
  ringAreaUnits,
} from '../src/scene/flagLod';
import { CLOTH_VERT, PARTS_VERT, POSE_GLSL } from '../src/scene/hoodSigns';
import { NEIGHBORHOOD_QUANTUM, type Neighborhood } from '../src/scene/neighborhoodData';

// Issue #43: a flag shows only when its area is large enough on screen to carry it.

const PX_K = 0.001; // world km of one CSS pixel at unit distance
/** The distance at which an area `extentKm` wide measures `px` CSS px on screen. */
const distFor = (extentKm: number, px: number): number => extentKm / (px * PX_K);

describe('the on-screen size of an area', () => {
  it('is its ground extent over the world size of a CSS pixel at that distance', () => {
    expect(areaScreenPx(2, 10, 0.002)).toBeCloseTo(100, 9);
    expect(areaScreenPx(2, 20, 0.002)).toBeCloseTo(50, 9);
  });
  it('takes the extent as the square root of the area, km', () => {
    expect(areaExtentKm(0.25)).toBe(0.5);
    expect(areaExtentKm(9)).toBe(3);
  });
  it('counts any area but an unofficial district for NAMED_AREA_BOOST times its extent, and an absent kind as official', () => {
    expect(flagExtentKm(0.25, 'unofficial')).toBe(0.5);
    expect([flagExtentKm(0.25, 'official'), flagExtentKm(0.25, 'town'), flagExtentKm(0.25, 'town-neighborhood'), flagExtentKm(0.25, undefined)]).toEqual(
      [0.5 * NAMED_AREA_BOOST, 0.5 * NAMED_AREA_BOOST, 0.5 * NAMED_AREA_BOOST, 0.5 * NAMED_AREA_BOOST],
    );
    expect(NAMED_AREA_BOOST).toBeGreaterThan(1);
  });
});

describe('the flag fade', () => {
  it('hides the flag at or below the lower size, shows it at or above the upper size', () => {
    expect([FLAG_HIDE_PX, FLAG_SHOW_PX]).toEqual([36, 50]);
    const at = (px: number) => flagFade(1, distFor(1, px), PX_K);
    expect([at(10), at(FLAG_HIDE_PX), at(FLAG_SHOW_PX), at(200)].map((v) => Math.round(v * 1e9) / 1e9)).toEqual([0, 0, 1, 1]);
  });
  it('is a smooth step between: half way at the middle size, flat at both ends, rising all the way', () => {
    const at = (px: number) => flagFade(1, distFor(1, px), PX_K);
    const mid = (FLAG_HIDE_PX + FLAG_SHOW_PX) / 2;
    expect(at(mid)).toBeCloseTo(0.5, 9);
    expect(at(FLAG_HIDE_PX + 1)).toBeLessThan(0.03); // the slope starts at nothing
    expect(at(FLAG_SHOW_PX - 1)).toBeGreaterThan(0.97);
    let drops = 0;
    let prev = 0;
    for (let px = FLAG_HIDE_PX; px <= FLAG_SHOW_PX; px += 0.25) {
      const v = at(px);
      if (v < prev) drops++;
      prev = v;
    }
    expect(drops).toBe(0);
  });
  it('shows a small district when the camera is near and hides it when far, by its own extent', () => {
    const small = areaExtentKm(0.15);
    const big = areaExtentKm(4);
    expect(flagFade(small, 20, PX_K)).toBe(0);
    expect(flagFade(big, 20, PX_K)).toBe(1);
    expect(flagFade(small, distFor(small, FLAG_SHOW_PX + 1), PX_K)).toBe(1);
  });
});

describe('the polygon area helper', () => {
  const square = (x: number, y: number, side: number) => [x, y, x + side, y, x + side, y + side, x, y + side];
  it('measures a ring by the shoelace formula, whichever way it winds', () => {
    expect(ringAreaUnits(square(10, 10, 100))).toBe(10000);
    expect(ringAreaUnits(square(10, 10, 100).reverse())).toBe(10000);
  });
  it('takes a square in km: units of 0.001 km, a 1000 unit side, is 1 km2', () => {
    expect(polygonsAreaKm2([[square(0, 0, 1000)]], 0.001)).toBeCloseTo(1, 12);
  });
  it('subtracts a hole and adds a second polygon', () => {
    const withHole = [square(0, 0, 1000), square(250, 250, 500)];
    expect(polygonsAreaKm2([withHole], 0.001)).toBeCloseTo(1 - 0.25, 12);
    expect(polygonsAreaKm2([withHole, [square(2000, 0, 1000)]], 0.001)).toBeCloseTo(1.75, 12);
  });
  it('agrees with the baked areaKm2 of every real area: one pixel size fits them all within 3 percent', () => {
    const hoods = (JSON.parse(readFileSync(join(__dirname, '..', 'public', 'terrain', 'duluth-neighborhoods.json'), 'utf8')) as { neighborhoods: Neighborhood[] }).neighborhoods;
    // Polygons are in 1/8 px; the implied km per pixel is the same for every area when the helper is right.
    const implied = hoods.map((n) => Math.sqrt(n.areaKm2 / polygonsAreaKm2(n.polygons, 1 / NEIGHBORHOOD_QUANTUM)));
    const sorted = [...implied].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] as number;
    const off = implied.filter((v) => Math.abs(v / median - 1) > 0.03);
    expect(median).toBeGreaterThan(0.04);
    expect(median).toBeLessThan(0.07);
    expect(off.length).toBe(0);
  });
});

describe('one rule for the CPU and both shaders', () => {
  it('writes the same constants and the same smooth step into the GLSL as the TS function uses', () => {
    expect(FLAG_LOD_GLSL).toContain(`const float FLAG_HIDE_PX = ${FLAG_HIDE_PX}.0;`);
    expect(FLAG_LOD_GLSL).toContain(`const float FLAG_SHOW_PX = ${FLAG_SHOW_PX}.0;`);
    expect(FLAG_LOD_GLSL).toContain('extentKm / max(distKm * pxK, 1e-9)');
    expect(FLAG_LOD_GLSL).toContain('return k * k * (3.0 - 2.0 * k);');
  });
  it('is in the pose both programs share, and both programs include that pose', () => {
    expect(POSE_GLSL).toContain(FLAG_LOD_GLSL);
    expect(CLOTH_VERT).toContain(POSE_GLSL);
    expect(PARTS_VERT).toContain(POSE_GLSL);
  });
  it('collapses a hidden flag off screen in both programs, so it costs no fill', () => {
    expect(CLOTH_VERT).toContain('if (sF <= 0.0)');
    expect(PARTS_VERT).toContain('if (sF <= 0.0)');
  });
  it('grows the whole flag from the ground by the one fade: pole height, cloth, cap, rings and rope', () => {
    expect(POSE_GLSL).toContain('sCenterY = sPole.y + (clear + CENTER_ABOVE * sS + aRise * sS) * sF;');
    expect(POSE_GLSL).toContain('sCapY = sCenterY + CAP_ABOVE * sS * sF;');
    expect(CLOTH_VERT).toContain('sFlagPos + local * sS * sF');
    expect(PARTS_VERT).toContain('/ POLE_R * sF;');
    expect(PARTS_VERT).toContain('* sS * sF');
  });
});
