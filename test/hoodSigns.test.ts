import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Neighborhood } from '../src/scene/neighborhoodData';
import { MAX_POLE_TIERS } from '../src/scene/poleLayout';
import {
  ATLAS_MAX,
  CLOTH_MAX_KM,
  CLOTH_MIN_KM,
  DEFAULT_WIND_STRENGTH,
  FABRIC_H,
  NAME_FONT_PX,
  OBSTACLE_MARGIN_KM,
  TIER_STEP,
  poleClearanceFor,
  poleRises,
  tallestBuildingNear,
  ROPE_INDICES,
  ROPE_VERTS,
  SIGN_TARGET_PX,
  DEFAULT_HEADING,
  CALM_RIPPLE,
  HEAD_BLEND_S,
  blendHeading,
  buildSignGeometry,
  headingFor,
  mirrorTextU,
  clothLayout,
  estimateTextPx,
  fitSignAtlas,
  gustScale,
  partTemplateCounts,
  rippleZ,
  signScale,
  signText,
  windStrength,
} from '../src/scene/hoodSigns';

const hoods = (JSON.parse(readFileSync(join(__dirname, '..', 'public', 'terrain', 'duluth-neighborhoods.json'), 'utf8')) as { neighborhoods: Neighborhood[] }).neighborhoods;

/** The 31 areas the page started with; the list has grown since, so the tests assert these are present and never the count. */
const OFFICIAL_31 = [
  'Fond du Lac',
  'Gary-New Duluth',
  'Morgan Park',
  'Smithville',
  'Riverside',
  'Norton Park',
  'Cody',
  'Fairmount',
  'Irving',
  'Bayview Heights',
  'Hunters Park',
  'Spirit Valley',
  'Oneota',
  'Lincoln Park',
  'Piedmont Heights',
  'East Hillside',
  'Duluth Heights',
  'Endion',
  'Park Point',
  'Kenwood',
  'Central Hillside',
  'Woodland',
  'Downtown',
  'Chester Park-UMD',
  'Denfeld',
  'Morley Heights / Parkview',
  'Congdon Park',
  'Lakeside-Lester Park',
  'North Shore',
  'Rice Lake Annex',
  'Midway Annex',
];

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
  it('packs every real label, the 31 official names among them, into one atlas within the limit', () => {
    const labels = new Set(hoods.map((n) => n.label));
    const missing = OFFICIAL_31.filter((name) => !labels.has(name));
    expect(missing).toEqual([]);
    // The page's own path: name-only cloths (the average stands above the pole), packed at the largest scale that fits.
    const fit = fitSignAtlas(hoods.map((n) => clothLayout(estimateTextPx(n.label, NAME_FONT_PX), 0)));
    expect(fit).not.toBeNull();
    expect(fit?.packed.width).toBeLessThanOrEqual(ATLAS_MAX);
    expect(fit?.packed.height).toBeLessThanOrEqual(ATLAS_MAX);
    // At least one atlas pixel per CSS pixel, so the names stay sharp as the area list grows.
    expect(fit?.k).toBeGreaterThanOrEqual(1);
  });
});

describe('poles', () => {
  const places = () => hoods.map((n, i) => ({ id: n.id, x: n.anchor.x / 1000, z: n.anchor.y / 1000, fabricW: 4 + (i % 5) * 0.5 }));

  it('vary in height by the computed tier layout, the same on every call, in whole tiers within the cap', () => {
    const a = poleRises(places());
    const b = poleRises(places());
    const rises = hoods.map((n) => a.get(n.id) as number);
    expect(rises).toEqual(hoods.map((n) => b.get(n.id) as number));
    const odd = rises.filter((r) => Math.abs(r / TIER_STEP - Math.round(r / TIER_STEP)) > 1e-9 || r < 0 || Math.round(r / TIER_STEP) >= MAX_POLE_TIERS);
    expect(odd.length).toBe(0);
    // These synthetic anchors sit within a few km of each other, so every area conflicts with every other: the layout's worst
    // case (about 1 s a call here, against milliseconds on the real, spread-out areas). The default 5 s limit is too tight on a
    // loaded CI runner.
  }, 30_000);

  it('give two clustered neighbours different heights', () => {
    const r = poleRises(
      places()
        .slice(0, 2)
        .map((p, i) => ({ ...p, x: i * 0.1, z: 0 })),
    );
    const [first, second] = hoods.slice(0, 2).map((n) => r.get(n.id));
    expect(first).not.toBe(second);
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
    const out = tallestBuildingNear(
      [
        { id: 7, x: 10, y: 10 },
        { id: 8, x: 100, y: 100 },
      ],
      recs,
      0.1,
      0.017,
    );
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
  it('ripples as sin(u*freq - t*speed + phase) * u^2 * amp * gust, a calm cloth keeping CALM_RIPPLE of the amplitude', () => {
    // t = 0: dynAmpMul = 0.6 + 0.5 sin(1.1), dynFreqMul = 0.8 + 0.3 sin(3.7), gust = 1 + 0.9 * max(0, sin(0))^4 = 1.
    const amp = 0.35 * (0.6 + 0.5 * Math.sin(1.1));
    const freq = 5.5 * (0.8 + 0.3 * Math.sin(3.7));
    expect(rippleZ(1, 0, 0, 1, 1)).toBeCloseTo(Math.sin(freq) * amp, 9);
    expect(rippleZ(1, 0, 0, 0, 1)).toBeCloseTo(Math.sin(freq) * amp * CALM_RIPPLE, 9);
    expect(rippleZ(0, 0, 0, 1, 1)).toBe(0);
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

describe('text from the back', () => {
  it('mirrors u inside the text box only, so the back reads left to right and the pennant keeps its shape', () => {
    expect(mirrorTextU(0.3, 0.2, 0.8)).toBeCloseTo(0.7, 9);
    expect(mirrorTextU(0.1, 0.2, 0.8)).toBe(0.1);
    expect(mirrorTextU(0.95, 0.2, 0.8)).toBe(0.95);
  });
});

describe('sign geometry', () => {
  it('draws every sign in two meshes with fixed vertex and index counts', () => {
    const n = hoods.length;
    const specs = hoods.map((h, i) => ({ id: h.id, x: i, z: -i, groundKm: 0.2, fabricW: 4, uv: { u0: 0, v0: 0, u1: 0.1, v1: 0.1 } }));
    const g = buildSignGeometry(specs);
    expect(g.cloth.getAttribute('position').count).toBe(n * 42);
    expect(g.cloth.getIndex()?.count).toBe(n * 120);
    const t = partTemplateCounts();
    expect(ROPE_VERTS).toBe(24);
    expect(ROPE_INDICES).toBe(72);
    expect(t.pole).toEqual({ verts: 10, indices: 24 });
    expect(g.parts.getAttribute('position').count).toBe(n * t.totalVerts);
    expect(g.parts.getIndex()?.count).toBe(n * t.totalIndices);
    expect(g.meshes).toBe(2);
  });

  it('carries each area ground extent as one attribute in both meshes, and an area with none is never faded out', () => {
    const specs = [
      { id: 1, x: 0, z: 0, groundKm: 0.2, fabricW: 4, uv: { u0: 0, v0: 0, u1: 0.1, v1: 0.1 }, extentKm: 0.39 },
      { id: 2, x: 1, z: 1, groundKm: 0.2, fabricW: 4, uv: { u0: 0, v0: 0, u1: 0.1, v1: 0.1 } },
    ];
    const g = buildSignGeometry(specs);
    const t = partTemplateCounts();
    const cloth = g.cloth.getAttribute('aExtent');
    const parts = g.parts.getAttribute('aExtent');
    expect([cloth.getX(0), cloth.getX(42 - 1), parts.getX(0), parts.getX(t.totalVerts - 1)].map((v) => Math.round(v * 100) / 100)).toEqual([0.39, 0.39, 0.39, 0.39]);
    expect(cloth.getX(42)).toBeGreaterThan(1000);
    expect(parts.getX(t.totalVerts)).toBeGreaterThan(1000);
  });
});
