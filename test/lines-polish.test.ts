import { describe, expect, it } from 'vitest';
import {
  HALF_KM,
  KIND_INTERSTATE,
  KIND_RAIL,
  KIND_STATE,
  KIND_STREET,
  KIND_US,
  MIN_PX,
  ROAD_CLASS_KIND,
  ROAD_STYLE,
  STREET_STYLE,
  ribbonLiftM,
  genericDeckBaseM,
  genericDeckProfile,
} from '../src/scene/lines';
import { landmarkDeckM } from '../src/scene/landmarks';
import { SolidSink } from '../src/scene/solidKit';
import { aboveBaseScale, structureExaggeration, structureY } from '../src/scene/structures';
import { IMPORTANT_BUILDINGS, IMPORTANT_FLOOR_PX, buildingScreenScale, buildingFade } from '../src/scene/buildings';

const lum = (c: readonly number[]) => 0.299 * (c[0] as number) + 0.587 * (c[1] as number) + 0.114 * (c[2] as number);
const warmth = (c: readonly number[]) => (c[0] as number) - (c[2] as number);

describe('road style: interstates stand out', () => {
  it('gives the interstate the darkest casing and the warmest, strongest road colour; US and state routes a step quieter', () => {
    const i = ROAD_STYLE[KIND_INTERSTATE]!;
    const u = ROAD_STYLE[KIND_US]!;
    const s = ROAD_STYLE[KIND_STATE]!;
    expect(lum(i.casing)).toBeLessThan(lum(u.casing));
    expect(lum(u.casing)).toBeLessThanOrEqual(lum(s.casing));
    expect(warmth(i.far)).toBeGreaterThan(warmth(u.far) + 0.15);
    expect(warmth(u.far)).toBeGreaterThan(warmth(s.far));
    // Close up the interstate is calmer than far away: no cartoon stripe.
    expect(warmth(i.near)).toBeLessThan(warmth(i.far));
  });
  it('makes the interstate the widest ribbon with the largest least width on screen', () => {
    expect(MIN_PX[KIND_INTERSTATE]).toBeGreaterThanOrEqual(5);
    expect(MIN_PX[KIND_INTERSTATE]).toBeGreaterThan(MIN_PX[KIND_US] as number);
    expect(HALF_KM[KIND_INTERSTATE]).toBeGreaterThan(HALF_KM[KIND_US] as number);
    expect(HALF_KM[KIND_INTERSTATE]).toBeLessThanOrEqual(0.021);
    expect(MIN_PX[KIND_RAIL]).toBeGreaterThan(0);
  });
});

describe('local streets', () => {
  it('draws class street as a modest ribbon: narrower and thinner on screen than a state route, quieter in colour', () => {
    expect(ROAD_CLASS_KIND.street).toBe(KIND_STREET);
    expect(HALF_KM[KIND_STREET]).toBeLessThan(HALF_KM[KIND_STATE] as number);
    expect(MIN_PX[KIND_STREET]).toBeLessThan(MIN_PX[KIND_STATE] as number);
    expect(lum(STREET_STYLE.casing)).toBeGreaterThan(lum(ROAD_STYLE[KIND_STATE]!.casing));
    expect(ribbonLiftM(KIND_STREET, 0)).toBeGreaterThan(0);
  });
});

describe('structures: base at full exaggeration, height above it at the milder one', () => {
  it('draws y = base x exag + above x structureExaggeration, and the local scale inside the exaggerated group', () => {
    let bad = 0;
    for (const e of [1, 2.5, 5, 10]) {
      if (!(Math.abs(structureY(0.2, 0.05, e) - (0.2 * e + 0.05 * structureExaggeration(e))) < 1e-12)) bad++;
      // In a group scaled by e in y: local y = base + above x aboveBaseScale(e).
      if (!(Math.abs((0.2 + 0.05 * aboveBaseScale(e)) * e - structureY(0.2, 0.05, e)) < 1e-12)) bad++;
    }
    expect(bad).toBe(0);
    expect(aboveBaseScale(1)).toBe(1);
  });

  it('puts a generic deck abutment at zero height above its base, and lifts the middle', () => {
    const d = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3];
    const ground = [190, 184, 183, 183, 183, 185, 191];
    const deck = genericDeckProfile(d, ground, 2);
    const base = genericDeckBaseM(d, ground, 2);
    expect(deck[0]! - base[0]!).toBe(0);
    expect(deck[6]! - base[6]!).toBe(0);
    expect(deck[3]! - base[3]!).toBeGreaterThan(2);
    let below = 0;
    for (let j = 0; j < d.length; j++) if (!(deck[j]! - base[j]! >= 0)) below++;
    expect(below).toBe(0);
  });

  it('puts a landmark deck end at zero height above its base (ground plus lift)', () => {
    for (const blend of [12, 60]) expect(landmarkDeckM(36.6, 4, 2, 0, blend) - (4 + 2)).toBe(0);
    expect(landmarkDeckM(36.6, 0, 2, 200, 60) - 2).toBeCloseTo(34.6, 9);
  });

  it('keeps a base per solid vertex', () => {
    const sink = new SolidSink([0, 1, 0]);
    sink.beam([0, 1, 0], [1, 1, 0], 0.1, 0.1, [1, 1, 1], true, 0.4);
    expect(sink.bases.length).toBe(sink.positions.length / 3);
    expect(sink.bases.every((b) => b === 0.4)).toBe(true);
    const plain = new SolidSink([0, 1, 0]);
    plain.beam([0, 1, 0], [1, 1, 0], 0.1, 0.1, [1, 1, 1], false);
    // Without a base the vertex is its own base: nothing above it to scale.
    let off = 0;
    for (let i = 0; i < plain.bases.length; i++) if (!(plain.bases[i] === plain.positions[i * 3 + 1])) off++;
    expect(off).toBe(0);
  });
});

describe('buildings: the most important ones keep a size floor on screen', () => {
  it('holds the first IMPORTANT_BUILDINGS records at IMPORTANT_FLOOR_PX instead of fading them', () => {
    expect(IMPORTANT_BUILDINGS).toBeGreaterThanOrEqual(300);
    expect(IMPORTANT_BUILDINGS).toBeLessThanOrEqual(600);
    expect(IMPORTANT_FLOOR_PX).toBeGreaterThanOrEqual(2.5);
    let bad = 0;
    for (const px of [0.2, 1, 2, 2.9]) {
      const s = buildingScreenScale(px, 0);
      if (!(Math.abs(px * s - IMPORTANT_FLOOR_PX) < 1e-9)) bad++;
      if (!(buildingScreenScale(px, IMPORTANT_BUILDINGS) === buildingFade(px))) bad++;
    }
    // Big enough already: drawn true size.
    if (!(buildingScreenScale(40, 5) === 1)) bad++;
    if (!(buildingScreenScale(40, IMPORTANT_BUILDINGS + 3) === 1)) bad++;
    expect(bad).toBe(0);
  });
});
