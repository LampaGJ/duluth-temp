import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { declutter, RANK_SELECTED, type LabelCandidate } from '../src/scene/declutter';
import { ACTIVE_FONT_PX, VALUE_FONT_PX } from '../src/scene/labelBox';
import type { Neighborhood } from '../src/scene/neighborhoodData';
import {
  ATLAS_K,
  ATLAS_K_STEPS,
  ATLAS_MAX,
  CAP_ABOVE,
  CAP_R,
  CENTER_ABOVE,
  FABRIC_H,
  NAME_FONT_PX,
  POLE_CLEARANCE_KM,
  POLE_MIN_PX,
  POLE_R,
  TIER_STEP,
  clothLayout,
  estimateTextPx,
  fitSignAtlas,
  idSeed,
  phaseOffset,
  poleClearanceFor,
  poleTop,
  signScale,
  tallestBuildingNear,
  tierRise,
  type PoleTopInput,
} from '../src/scene/hoodSigns';
import { FLAG_HIDE_PX, FLAG_SHOW_PX } from '../src/scene/flagLod';
import { RANK_HOOD_TEMP, TEMP_FONT_PX, hoodTempCandidates, hoodTempKey, tempBox, type HoodTempItem } from '../src/scene/hoodTemps';

// Issue #37: each area's average stands above its pole top, facing the camera; the cloth carries the name only.

const hoods = (JSON.parse(readFileSync(join(__dirname, '..', 'public', 'terrain', 'duluth-neighborhoods.json'), 'utf8')) as { neighborhoods: Neighborhood[] }).neighborhoods;

const PX_K = 0.001; // world km of one CSS pixel at unit distance
const FAR = { x: 0, y: 30, z: 40 };
// Close enough that the cap's pixel floor stays under its world size, far enough that the sign scale sits at its upper clamp.
const MID = { x: 0, y: 12, z: 16 };
const AREA: PoleTopInput = { x: 0, z: 0, groundKm: 0.2, clearKm: 0.15, obstacleM: 0, rise: 0 };

describe('pole top (where the temperature stands)', () => {
  it('is above the cap by the cap radius at the sign scale, with the clearance and the cloth room under it', () => {
    const t = poleTop(AREA, 5, 3, FAR, PX_K);
    const sS = signScale(t.distKm, PX_K);
    const capY = AREA.groundKm * 5 + AREA.clearKm + (CENTER_ABOVE + CAP_ABOVE) * sS;
    expect(t.sS).toBeCloseTo(sS, 12);
    expect(t.y).toBeGreaterThan(capY);
    expect(t.y - capY).toBeCloseTo(CAP_R * Math.max(sS, (0.5 * POLE_MIN_PX * t.distKm * PX_K) / POLE_R), 9);
    expect([t.x, t.z]).toEqual([0, 0]);
  });

  it('follows the vertical exaggeration one for one: the ground rises, the pole stays the same length', () => {
    const a = poleTop(AREA, 1, 1, MID, PX_K);
    const b = poleTop(AREA, 5, 3, MID, PX_K);
    const c = poleTop(AREA, 10, 5.5, MID, PX_K);
    // Far enough that the sign scale sits at its upper clamp, so only the ground term moves.
    expect([a.sS, b.sS, c.sS].every((s) => s === a.sS)).toBe(true);
    expect((b.y - a.y) / AREA.groundKm).toBeCloseTo(4, 9);
    expect((c.y - a.y) / AREA.groundKm).toBeCloseTo(9, 9);
  });

  it('rises over a tall building at its drawn height, as the shader does', () => {
    const open = poleTop(AREA, 5, 3, MID, PX_K);
    const tall = poleTop({ ...AREA, obstacleM: 120 }, 5, 3, MID, PX_K);
    const lift = poleClearanceFor(AREA.clearKm, 120, 3) - AREA.clearKm;
    expect(lift).toBeGreaterThan(0.2);
    expect(tall.y - open.y).toBeCloseTo(lift, 9);
  });

  it('adds the tier rise at the sign scale', () => {
    const flat = poleTop(AREA, 5, 3, MID, PX_K);
    const risen = poleTop({ ...AREA, rise: 0.7 * FABRIC_H }, 5, 3, MID, PX_K);
    expect(risen.y - flat.y).toBeCloseTo(0.7 * FABRIC_H * flat.sS, 9);
  });

  it('shrinks with the sign scale when the camera comes close, and never below the lower clamp', () => {
    const near = poleTop(AREA, 5, 3, { x: 0, y: 0.5, z: 0.8 }, PX_K);
    const far = poleTop(AREA, 5, 3, FAR, PX_K);
    expect(near.sS).toBeLessThan(far.sS);
    expect(near.sS).toBeGreaterThan(0);
    expect((near.y - AREA.groundKm * 5 - AREA.clearKm) / near.sS).toBeGreaterThan(CENTER_ABOVE + CAP_ABOVE);
  });
});

describe('pole top of a flag that is fading in (issue #43)', () => {
  const extentAt = (px: number, camDist = 16) => px * PX_K * Math.hypot(MID.y - (AREA.groundKm * 5 + AREA.clearKm), camDist);

  it('is unchanged for an area with no extent, and for one at or above the upper size', () => {
    const plain = poleTop(AREA, 5, 3, MID, PX_K);
    const big = poleTop({ ...AREA, extentKm: extentAt(FLAG_SHOW_PX + 5) }, 5, 3, MID, PX_K);
    expect([plain.fade, big.fade, big.y]).toEqual([1, 1, plain.y]);
  });

  it('has no fade, and no height, below the lower size: the flag is hidden', () => {
    const t = poleTop({ ...AREA, extentKm: extentAt(FLAG_HIDE_PX - 5) }, 5, 3, MID, PX_K);
    expect(t.fade).toBe(0);
  });

  it('grows the whole pole, from the ground, by the fade: base and clearance first, then the cloth room, the cap and the cap radius', () => {
    const half = poleTop({ ...AREA, extentKm: extentAt((FLAG_HIDE_PX + FLAG_SHOW_PX) / 2) }, 5, 3, MID, PX_K);
    const base = AREA.groundKm * 5;
    const f = half.fade;
    expect(f).toBeCloseTo(0.5, 2);
    const capY = base + (AREA.clearKm + (CENTER_ABOVE + CAP_ABOVE) * half.sS) * f;
    const capRadius = CAP_R * Math.max(half.sS, (0.5 * POLE_MIN_PX * half.distKm * PX_K) / POLE_R) * f;
    expect(half.y).toBeCloseTo(capY + capRadius, 9);
    const full = poleTop(AREA, 5, 3, MID, PX_K);
    expect(half.y).toBeGreaterThan(base);
    expect(half.y).toBeLessThan(full.y);
  });
});

describe('area ids that are strings as well as numbers', () => {
  it('seeds a number as itself and a string deterministically', () => {
    expect(idSeed(7)).toBe(7);
    expect(idSeed('lakeside')).toBe(idSeed('lakeside'));
    expect(idSeed('lakeside')).not.toBe(idSeed('lakeshore'));
    expect(Number.isFinite(idSeed('x'))).toBe(true);
  });

  it('keeps a finite wind phase for number and string ids alike, and gives them one pole clearance', () => {
    const ids = Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? `area-${i}` : i));
    const bad = ids.filter((id) => !Number.isFinite(phaseOffset(id)));
    expect([bad, POLE_CLEARANCE_KM]).toEqual([[], 0.12]);
  });

  it('lifts the temperature with the tier of the area it belongs to, at the sign scale, from the shared clearance', () => {
    const tiers = [0, 1, 2, 3].map((tier) => poleTop({ ...AREA, clearKm: POLE_CLEARANCE_KM, rise: tierRise(tier) }, 5, 3, MID, PX_K));
    const steps = tiers.slice(1).map((t, i) => t.y - (tiers[i] as { y: number }).y);
    expect(steps.every((s) => Math.abs(s - TIER_STEP * (tiers[0] as { sS: number }).sS) < 1e-9)).toBe(true);
  });

  it('finds the tallest building near an anchor whose id is a string', () => {
    const recs = { count: 2, x: Float32Array.of(10, 90), y: Float32Array.of(10, 90), heightM: Float32Array.of(40, 200) };
    const out = tallestBuildingNear([{ id: 'east-ridge', x: 10, y: 10 }], recs, 0.1, 0.017);
    expect(out.get('east-ridge')).toBe(40);
  });
});

describe('the cloth carries the name only', () => {
  it('sets the name larger than the two-line cloth did (26 px)', () => {
    expect(NAME_FONT_PX).toBeGreaterThan(26);
  });

  const layoutsOf = (names: readonly string[]) => names.map((n) => clothLayout(estimateTextPx(n, NAME_FONT_PX), 0));

  it('packs 60 areas, a quarter of them with the longest real name, into one atlas within the limit, softening the atlas if it must', () => {
    const names = Array.from({ length: 60 }, (_, i) => ['Morley Heights / Parkview', 'Lakeside', 'Chester Park-UMD', 'Central Hillside'][i % 4] as string);
    const fit = fitSignAtlas(layoutsOf(names));
    expect(fit).not.toBeNull();
    expect(fit?.packed.rects.length).toBe(60);
    expect(fit?.packed.width).toBeLessThanOrEqual(ATLAS_MAX);
    expect(fit?.packed.height).toBeLessThanOrEqual(ATLAS_MAX);
    expect(ATLAS_K_STEPS).toContain(fit?.k);
  });

  it('keeps the preferred atlas scale for 60 areas of typical name length', () => {
    const names = Array.from({ length: 60 }, (_, i) => ['Lakeside', 'Duluth Heights', 'Piedmont', 'Kenwood', 'Lincoln Park', 'Endion'][i % 6] as string);
    expect(fitSignAtlas(layoutsOf(names))?.k).toBe(ATLAS_K);
  });

  it('packs every real label in the neighborhood file, whatever its count', () => {
    const fit = fitSignAtlas(layoutsOf(hoods.map((n) => n.label)));
    expect(fit?.packed.rects.length).toBe(hoods.length);
  });

  it('gives up only when even the smallest scale cannot hold the list', () => {
    expect(fitSignAtlas(layoutsOf(Array.from({ length: 400 }, () => 'Morley Heights / Parkview')))).toBeNull();
  });
});

describe('the temperature label', () => {
  it('is at least as large as a station value, and as large as a selected one', () => {
    expect(TEMP_FONT_PX).toBeGreaterThanOrEqual(VALUE_FONT_PX);
    expect(TEMP_FONT_PX).toBeGreaterThanOrEqual(ACTIVE_FONT_PX);
  });

  const project = (v: { x: number; y: number }) => ({ x: v.x, y: v.y, onScreen: true });
  const item = (id: number | string, x: number, y: number, distKm: number, text: string | null = '41°'): HoodTempItem => ({ id, text, world: { x, y, z: 0 }, distKm });

  it('puts the box above the pole top, resting on it', () => {
    const [c] = hoodTempCandidates([item(1, 100, 200, 9)], project);
    const b = tempBox('41°');
    expect(c?.id).toBe(hoodTempKey(1));
    expect(c?.rank).toBe(RANK_HOOD_TEMP);
    expect(c?.tieBreak).toBe(9);
    expect((c?.y ?? 0) + (c?.h ?? 0) / 2).toBeCloseTo(200, 9);
    expect([c?.w, c?.h]).toEqual([b.w, b.h]);
  });

  it('has no label for a hidden flag, which takes no part in declutter, and keeps one that is fading in', () => {
    const hidden: HoodTempItem = { ...item(1, 100, 200, 9), fade: 0 };
    const fading: HoodTempItem = { ...item(2, 300, 200, 9), fade: 0.3 };
    expect(hoodTempCandidates([hidden, fading], project).map((c) => c.id)).toEqual([hoodTempKey(2)]);
    // A hidden flag that stands nearer cannot push a shown one out.
    const near: HoodTempItem = { ...item('near', 104, 203, 1), fade: 0 };
    expect([...declutter(hoodTempCandidates([near, item('far', 100, 200, 12)], project))]).toEqual([hoodTempKey('far')]);
  });

  it('has no label for an area with no reading', () => {
    expect(hoodTempCandidates([item(1, 100, 200, 9, null), item(2, 300, 200, 9)], project).map((c) => c.id)).toEqual([hoodTempKey(2)]);
  });

  it('keeps the nearer of two temperatures that collide, and its neighbour hides', () => {
    const kept = declutter(hoodTempCandidates([item('far-one', 100, 200, 12), item('near-one', 104, 203, 4)], project));
    expect([...kept]).toEqual([hoodTempKey('near-one')]);
  });

  it('never covers the selected station value', () => {
    const selected: LabelCandidate = { id: 'station', x: 100, y: 190, rank: RANK_SELECTED, tieBreak: 0, w: 40, h: 24 };
    const kept = declutter([...hoodTempCandidates([item(1, 100, 200, 1)], project), selected]);
    expect([...kept]).toEqual(['station']);
  });

  it('keeps 60 synthetic areas on a phone screen apart: no two kept boxes overlap, and the nearest of a crowd stays', () => {
    const items = Array.from({ length: 60 }, (_, i) => item(i % 3 === 0 ? `a${i}` : i, 20 + ((i * 97) % 350), 60 + ((i * 211) % 700), 3 + (i % 17)));
    const cands = hoodTempCandidates(items, project);
    const kept = declutter(cands);
    const boxes = cands.filter((c) => kept.has(c.id)).map((c) => ({ l: c.x - (c.w ?? 0) / 2, r: c.x + (c.w ?? 0) / 2, t: c.y - (c.h ?? 0) / 2, b: c.y + (c.h ?? 0) / 2 }));
    let overlaps = 0;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i] as (typeof boxes)[number];
        const b = boxes[j] as (typeof boxes)[number];
        if (a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t) overlaps++;
      }
    }
    expect(boxes.length).toBeGreaterThan(20);
    expect(overlaps).toBe(0);
    // Every candidate that was dropped overlaps a kept one that is at least as near the camera.
    const nearest = cands
      .filter((c) => !kept.has(c.id))
      .filter((c) => {
        const hit = cands.some((k) => kept.has(k.id) && k.tieBreak <= c.tieBreak && Math.abs(k.x - c.x) < ((k.w ?? 0) + (c.w ?? 0)) / 2 && Math.abs(k.y - c.y) < ((k.h ?? 0) + (c.h ?? 0)) / 2);
        return !hit;
      });
    expect(nearest.length).toBe(0);
  });

  it('leaves out a pole behind the camera or off screen', () => {
    const off = (v: { x: number; y: number }) => ({ x: v.x, y: v.y, onScreen: false });
    expect(declutter(hoodTempCandidates([item(1, 100, 200, 9)], off)).size).toBe(0);
  });
});
