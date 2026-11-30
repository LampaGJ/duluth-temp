import { describe, expect, it } from 'vitest';
import { COVER_LEVELS, HEIGHT_MAX_M, HEIGHT_STEP_M, decodeCanopyMapTexel, encodeCanopyMapPixel, smoothCanopy } from '../scripts/lib/canopy-map.mjs';
import {
  CROWN_MAX_KM,
  CROWN_MIN_KM,
  CROWN_GRAIN_PX,
  CanopyMapJsonSchema,
  SPRITE_FADE_FROM_PX,
  SPRITE_FADE_TO_PX,
  canopyGridMismatch,
  canopyPngUrl,
  crownOctaves,
  crownWeightAt,
  spriteFade,
} from '../src/scene/forest';

describe('canopy map encode / decode', () => {
  it('round trips cover to one of the cover levels and height to the height step', () => {
    let bad = 0;
    for (let c = 0; c <= 255; c++) {
      for (const h of [0, 3.25, 12.6, 59.9, 63.75]) {
        const [r, g, b] = encodeCanopyMapPixel({ cover: c / 255, heightM: h, covered: true }, false);
        const d = decodeCanopyMapTexel(r / 255, g / 255);
        const level = Math.round((c / 255) * (COVER_LEVELS - 1));
        const wantH = level === 0 ? 0 : Math.min(HEIGHT_MAX_M, Math.round(h / HEIGHT_STEP_M) * HEIGHT_STEP_M);
        if (!(Math.abs(d.cover - level / (COVER_LEVELS - 1)) < 1e-9) || !(d.heightM === wantH) || b !== 0) bad++;
      }
    }
    expect(bad).toBe(0);
  });

  it('water and cells with no lidar answer get zero cover and zero height', () => {
    expect(encodeCanopyMapPixel({ cover: 0.9, heightM: 20, covered: true }, true)).toEqual([0, 0, 0]);
    expect(encodeCanopyMapPixel({ cover: 0.9, heightM: 20, covered: false }, false)).toEqual([0, 0, 0]);
  });
});

describe('smoothCanopy', () => {
  it('averages cover over the 3x3 neighbourhood and height weighted by cover; no answer and water count as open ground', () => {
    const cells = [
      { cover: 1, heightM: 20, covered: true },
      { cover: 0, heightM: 0, covered: true },
      { cover: 1, heightM: 10, covered: false },
      { cover: 0.5, heightM: 10, covered: true },
      { cover: 1, heightM: 30, covered: true },
      { cover: 1, heightM: 30, covered: true },
    ];
    const water = [false, false, false, false, false, true];
    const out = smoothCanopy(cells, water, 3, 2);
    // Centre top (1, 0): neighbours (0,0) (1,0) (2,0: no answer) (0,1) (1,1) (2,1: water) -> cover (1 + 0 + 0 + 0.5 + 1 + 0) / 6.
    expect(out[1]?.cover).toBeCloseTo(2.5 / 6, 12);
    expect(out[1]?.heightM).toBeCloseTo((20 + 5 + 30) / 2.5, 12);
    expect(out[1]?.covered).toBe(true);
    expect(out.length).toBe(6);
  });
});

describe('crownOctaves', () => {
  it('aims at a grain of a few pixels and is clamped at both ends', () => {
    expect(CROWN_GRAIN_PX).toBeGreaterThanOrEqual(5);
    expect(CROWN_GRAIN_PX).toBeLessThanOrEqual(8);
    const tiny = crownOctaves(1e-6);
    expect(tiny.lo).toBeCloseTo(CROWN_MIN_KM, 12);
    expect(tiny.t).toBe(0);
    const huge = crownOctaves(10);
    expect(huge.lo * (1 - huge.t) + huge.hi * huge.t).toBeLessThanOrEqual(CROWN_MAX_KM + 1e-12);
    expect(huge.contrast).toBe(0);
    expect(tiny.contrast).toBe(1);
  });

  it('the blended crown size grows monotonically with the footprint', () => {
    let prev = 0;
    let bad = 0;
    for (let i = 0; i <= 2000; i++) {
      const f = 1e-4 * 1.005 ** i;
      const o = crownOctaves(f);
      const size = o.lo * (1 - o.t) + o.hi * o.t;
      if (!(size >= prev - 1e-12)) bad++;
      prev = size;
    }
    expect(bad).toBe(0);
  });

  it('the weight of every crown size is continuous across octave boundaries (no pop)', () => {
    const sizes = [0.005, 0.01, 0.02, 0.04, 0.08, 0.16];
    let worst = 0;
    for (let i = 0; i < 3000; i++) {
      const f = 1e-4 * 1.002 ** i;
      const g = f * 1.0001;
      for (const s of sizes) worst = Math.max(worst, Math.abs(crownWeightAt(crownOctaves(f), s) - crownWeightAt(crownOctaves(g), s)));
    }
    expect(worst).toBeLessThan(0.01);
  });
});

describe('spriteFade', () => {
  it('is 1 above the upper size, 0 below the lower size, and monotonic between', () => {
    expect(SPRITE_FADE_FROM_PX).toBeGreaterThan(SPRITE_FADE_TO_PX);
    expect(spriteFade(SPRITE_FADE_FROM_PX + 1)).toBe(1);
    expect(spriteFade(SPRITE_FADE_TO_PX - 1)).toBe(0);
    let prev = 0;
    let bad = 0;
    for (let px = 0; px <= 20; px += 0.01) {
      const v = spriteFade(px);
      if (!(v >= prev - 1e-12) || !(v >= 0 && v <= 1)) bad++;
      prev = v;
    }
    expect(bad).toBe(0);
  });
});

const good = {
  format: 'duluth-canopy-map',
  version: 1,
  grid: { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 },
  encoding: { coverChannel: 'r', coverLevels: 32, heightChannel: 'g', heightStepM: 1, heightMaxM: 60 },
  png: { file: 'duluth-canopy.png', bytes: 1000, sha256: 'a'.repeat(64) },
};

describe('CanopyMapJsonSchema', () => {
  it('accepts a good sidecar and builds a hashed URL', () => {
    const h = CanopyMapJsonSchema.parse(good);
    expect(canopyPngUrl(h)).toMatch(/terrain\/duluth-canopy\.png\?v=a{16}$/);
  });

  it('rejects a wrong format, version, encoding or file name', () => {
    expect(CanopyMapJsonSchema.safeParse({ ...good, format: 'x' }).success).toBe(false);
    expect(CanopyMapJsonSchema.safeParse({ ...good, version: 2 }).success).toBe(false);
    expect(CanopyMapJsonSchema.safeParse({ ...good, encoding: { ...good.encoding, coverLevels: 1.5 } }).success).toBe(false);
    expect(CanopyMapJsonSchema.safeParse({ ...good, png: { ...good.png, file: '../x.png' } }).success).toBe(false);
    expect(CanopyMapJsonSchema.safeParse({ ...good, grid: { ...good.grid, width: 0 } }).success).toBe(false);
  });

  it('names the first grid difference', () => {
    const h = CanopyMapJsonSchema.parse(good);
    expect(canopyGridMismatch(h.grid, good.grid)).toBeNull();
    expect(canopyGridMismatch(h.grid, { ...good.grid, zoom: 10 })).toMatch(/zoom/);
    expect(canopyGridMismatch(h.grid, { ...good.grid, width: 10 })).toMatch(/875x745/);
  });
});
