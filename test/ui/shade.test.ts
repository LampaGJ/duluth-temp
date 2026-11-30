import { describe, expect, it } from 'vitest';
import { chooseStep, gridIndices } from '../../src/scene/grid';
import { hillshade, landColor, paintTerrain, PHOTO_DIM, PHOTO_LAND_BLEND, PHOTO_NODATA_MAX, sampleField, shadeFactor, WATER_RGB } from '../../src/scene/shade';

describe('chooseStep / gridIndices', () => {
  it('uses step 1 when the grid already fits', () => {
    expect(chooseStep(100, 100, 300_000)).toBe(1);
  });

  it('picks the smallest integer step that fits under the cap', () => {
    // 875 x 745 = 651,875 vertices at step 1; step 2 gives 438 x 373 = 163,374
    expect(chooseStep(875, 745, 300_000)).toBe(2);
    // 1749 x 1489: step 2 -> 875 x 745 = 651,875 (too many); step 3 -> 583 x 497 = 289,751
    expect(chooseStep(1749, 1489, 300_000)).toBe(3);
  });

  it('always ends on the last sample so the edge is covered', () => {
    expect(gridIndices(10, 4)).toEqual([0, 4, 8, 9]);
    expect(gridIndices(9, 4)).toEqual([0, 4, 8]);
    expect(gridIndices(5, 1)).toEqual([0, 1, 2, 3, 4]);
  });

  it('counts the vertices that gridIndices produces within the cap', () => {
    for (const [w, h] of [
      [875, 745],
      [1749, 1489],
      [333, 777],
    ] as const) {
      const s = chooseStep(w, h, 300_000);
      expect(gridIndices(w, s).length * gridIndices(h, s).length).toBeLessThanOrEqual(300_000);
    }
  });
});

describe('hillshade', () => {
  const n = 7;
  const flat = new Float32Array(n * n).fill(200);

  it('gives sin(altitude) on flat ground', () => {
    const hs = hillshade(flat, n, n, 50);
    expect(hs[3 * n + 3]).toBeCloseTo(Math.sin(Math.PI / 4), 5);
  });

  it('is brighter on a slope facing the light (north-west) than one facing away', () => {
    // Heights falling toward the north-west: the ground faces north-west.
    const facing = new Float32Array(n * n);
    const away = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        facing[j * n + i] = 200 + 10 * i + 10 * j; // rises to the south-east
        away[j * n + i] = 200 - 10 * i - 10 * j; // rises to the north-west
      }
    }
    const a = hillshade(facing, n, n, 50)[3 * n + 3] ?? 0;
    const b = hillshade(away, n, n, 50)[3 * n + 3] ?? 0;
    expect(a).toBeGreaterThan(Math.sin(Math.PI / 4));
    expect(b).toBeLessThan(Math.sin(Math.PI / 4));
  });

  it('stays within 0..1 and handles the image edge', () => {
    const steep = new Float32Array(n * n);
    for (let i = 0; i < steep.length; i++) steep[i] = (i % 2) * 500;
    for (const v of hillshade(steep, n, n, 10)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});

describe('landColor', () => {
  it('hits the three stops and clamps beyond them', () => {
    expect(landColor(183)).toEqual([0x3a, 0x46, 0x40]);
    expect(landColor(300)).toEqual([0x56, 0x61, 0x52]);
    expect(landColor(450)).toEqual([0x85, 0x83, 0x6b]);
    expect(landColor(100)).toEqual([0x3a, 0x46, 0x40]);
    expect(landColor(900)).toEqual([0x85, 0x83, 0x6b]);
  });

  it('interpolates between stops', () => {
    const mid = landColor(241.5); // halfway 183..300
    expect(mid[0]).toBeCloseTo((0x3a + 0x56) / 2, 5);
  });
});

describe('sampleField', () => {
  // 3 cols x 2 rows; value = 10 * col + row. row 0 is the SOUTH edge.
  const field = {
    cols: 3,
    rows: 2,
    lons: [0, 1, 2],
    lats: [10, 11],
    tempC: [0, 10, 20, 1, 11, 21],
  };

  it('interpolates bilinearly and clamps outside the grid', () => {
    const out = sampleField(field, Float64Array.from([0, 0.5, 1.5, 5, -5]), Float64Array.from([10, 10.5, 11]));
    // pixel grid: 5 columns x 3 rows, row-major
    const at = (c: number, r: number) => out[r * 5 + c];
    expect(at(0, 0)).toBeCloseTo(0, 6);
    expect(at(1, 0)).toBeCloseTo(5, 6);
    expect(at(2, 1)).toBeCloseTo(15.5, 6);
    expect(at(3, 2)).toBeCloseTo(21, 6); // clamped east, north row
    expect(at(4, 0)).toBeCloseTo(0, 6); // clamped west, south row
  });
});

describe('paintTerrain', () => {
  const width = 2;
  const height = 1;
  const heights = Float32Array.from([183.5, 300]); // [water, land]
  const hs = Float32Array.from([0.5, 0.5]);

  it('paints water flat and land with the soft hillshade', () => {
    const px = paintTerrain({ width, height, heights, hillshade: hs, waterLevelM: 183.5 });
    expect([px[0], px[1], px[2], px[3]]).toEqual([...WATER_RGB, 255]);
    const shade = shadeFactor(0.5);
    expect(px[4]).toBe(Math.round(0x56 * shade));
    expect(px[5]).toBe(Math.round(0x61 * shade));
    expect(px[6]).toBe(Math.round(0x52 * shade));
    expect(px[7]).toBe(255);
  });

  it('treats everything as land when there is no water level', () => {
    const px = paintTerrain({ width, height, heights, hillshade: hs, waterLevelM: null });
    expect(px[0]).not.toBe(WATER_RGB[0]);
  });

  it('mixes the model colour 45% over water and 65% over land, then shades land only', () => {
    const red: [number, number, number] = [200, 0, 0];
    const px = paintTerrain({
      width,
      height,
      heights,
      hillshade: hs,
      waterLevelM: 183.5,
      model: { tempC: Float32Array.from([5, 5]), rgbAtC: () => red },
    });
    expect(px[0]).toBe(Math.round(WATER_RGB[0] * 0.55 + 200 * 0.45));
    expect(px[1]).toBe(Math.round(WATER_RGB[1] * 0.55));
    const shade = shadeFactor(0.5);
    expect(px[4]).toBe(Math.round((0x56 * 0.35 + 200 * 0.65) * shade));
    expect(px[5]).toBe(Math.round(0x61 * 0.35 * shade));
  });
});

describe('paintTerrain with an aerial photo', () => {
  /** A uniform photo of the given size, every pixel the same colour. */
  const flatPhoto = (width: number, height: number, rgb: [number, number, number]) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let p = 0; p < width * height; p++) data.set([rgb[0], rgb[1], rgb[2], 255], p * 4);
    return { width, height, data };
  };
  const uniform = (n: number, v: number) => new Float32Array(n).fill(v);
  const expectedLand = (photo: [number, number, number], elev: number, hs: number) => {
    const land = landColor(elev);
    const shade = shadeFactor(hs);
    return [0, 1, 2].map((c) => Math.round(((photo[c] as number) * PHOTO_DIM * (1 - PHOTO_LAND_BLEND) + (land[c] as number) * PHOTO_LAND_BLEND) * shade));
  };

  it('sizes the output to the photo, not the elevation grid', () => {
    const photo = flatPhoto(8, 6, [90, 120, 60]);
    const px = paintTerrain({ width: 4, height: 3, heights: uniform(12, 300), hillshade: uniform(12, 0.5), waterLevelM: 183.5, photo });
    expect(px.length).toBe(8 * 6 * 4);
  });

  it('paints a land pixel as photo x dim, eased toward the land colour, x hillshade', () => {
    const photo = flatPhoto(4, 4, [100, 150, 80]);
    const px = paintTerrain({ width: 2, height: 2, heights: uniform(4, 300), hillshade: uniform(4, 0.5), waterLevelM: 183.5, photo });
    const want = expectedLand([100, 150, 80], 300, 0.5);
    for (let p = 0; p < 16; p++) {
      expect([px[p * 4], px[p * 4 + 1], px[p * 4 + 2], px[p * 4 + 3]]).toEqual([...want, 255]);
    }
  });

  it('paints water exactly as the plain map does, ignoring the photo (even a black no-data block)', () => {
    const photo = flatPhoto(4, 4, [0, 0, 0]);
    const px = paintTerrain({ width: 2, height: 2, heights: uniform(4, 183.5), hillshade: uniform(4, 0.9), waterLevelM: 183.5, photo });
    for (let p = 0; p < 16; p++) expect([px[p * 4], px[p * 4 + 1], px[p * 4 + 2], px[p * 4 + 3]]).toEqual([...WATER_RGB, 255]);
  });

  it('lets an inland lake above the water level show the photo', () => {
    const photo = flatPhoto(4, 4, [20, 60, 90]);
    const px = paintTerrain({ width: 2, height: 2, heights: uniform(4, 190), hillshade: uniform(4, 0.5), waterLevelM: 183.5, photo });
    expect([px[0], px[1], px[2]]).toEqual(expectedLand([20, 60, 90], 190, 0.5));
  });

  it('falls back to the land colour for a black no-data pixel on land, and not for one just above the limit', () => {
    const black = flatPhoto(2, 2, [PHOTO_NODATA_MAX - 1, 0, 0]);
    const a = paintTerrain({ width: 1, height: 1, heights: uniform(1, 300), hillshade: uniform(1, 0.5), waterLevelM: 183.5, photo: black });
    const shade = shadeFactor(0.5);
    expect([a[0], a[1], a[2]]).toEqual([Math.round(0x56 * shade), Math.round(0x61 * shade), Math.round(0x52 * shade)]);
    const dark = flatPhoto(2, 2, [PHOTO_NODATA_MAX, 0, 0]);
    const b = paintTerrain({ width: 1, height: 1, heights: uniform(1, 300), hillshade: uniform(1, 0.5), waterLevelM: 183.5, photo: dark });
    expect([b[0], b[1], b[2]]).toEqual(expectedLand([PHOTO_NODATA_MAX, 0, 0], 300, 0.5));
  });

  it('samples elevation bilinearly from the coarser grid', () => {
    // Grid 2 x 1 at 200 m and 300 m; photo 4 x 1. Photo column 1 sits a quarter of the way across: 225 m.
    const photo = flatPhoto(4, 1, [0, 0, 0]);
    const px = paintTerrain({ width: 2, height: 1, heights: Float32Array.from([200, 300]), hillshade: uniform(2, 0.5), waterLevelM: null, photo });
    const land = landColor(225);
    const shade = shadeFactor(0.5);
    expect(px[4]).toBe(Math.round(land[0] * shade));
    expect(px[5]).toBe(Math.round(land[1] * shade));
    expect(px[6]).toBe(Math.round(land[2] * shade));
  });

  it('samples the hillshade bilinearly too', () => {
    const photo = flatPhoto(4, 1, [100, 100, 100]);
    const px = paintTerrain({ width: 2, height: 1, heights: uniform(2, 300), hillshade: Float32Array.from([0, 1]), waterLevelM: null, photo });
    // Photo column 1 is a quarter across: hillshade 0.25; column 2 is three quarters across: 0.75.
    expect(px[4]).toBe(expectedLand([100, 100, 100], 300, 0.25)[0]);
    expect(px[8]).toBe(expectedLand([100, 100, 100], 300, 0.75)[0]);
  });

  it('keeps the model overlay: 65% over land (photo base), 45% over water, shade on land only', () => {
    const red: [number, number, number] = [200, 0, 0];
    const photo = flatPhoto(2, 1, [100, 150, 80]);
    const land = paintTerrain({
      width: 1,
      height: 1,
      heights: uniform(1, 300),
      hillshade: uniform(1, 0.5),
      waterLevelM: 183.5,
      photo,
      model: { tempC: uniform(1, 5), rgbAtC: () => red },
    });
    const l = landColor(300);
    const base = [0, 1, 2].map((c) => ([100, 150, 80][c] as number) * PHOTO_DIM * (1 - PHOTO_LAND_BLEND) + (l[c] as number) * PHOTO_LAND_BLEND);
    const shade = shadeFactor(0.5);
    expect(land[0]).toBe(Math.round(((base[0] as number) * 0.35 + 200 * 0.65) * shade));
    expect(land[1]).toBe(Math.round((base[1] as number) * 0.35 * shade));
    const water = paintTerrain({
      width: 1,
      height: 1,
      heights: uniform(1, 183.5),
      hillshade: uniform(1, 0.5),
      waterLevelM: 183.5,
      photo,
      model: { tempC: uniform(1, 5), rgbAtC: () => red },
    });
    expect(water[0]).toBe(Math.round(WATER_RGB[0] * 0.55 + 200 * 0.45));
    expect(water[1]).toBe(Math.round(WATER_RGB[1] * 0.55));
  });

  it('paints the plain map byte for byte as before when no photo is given', () => {
    const heights = Float32Array.from([183.5, 300]);
    const hs = Float32Array.from([0.5, 0.5]);
    const plain = paintTerrain({ width: 2, height: 1, heights, hillshade: hs, waterLevelM: 183.5 });
    const shade = shadeFactor(0.5);
    expect(Array.from(plain)).toEqual([...WATER_RGB, 255, Math.round(0x56 * shade), Math.round(0x61 * shade), Math.round(0x52 * shade), 255]);
  });

  it('paints the full-size inner map quickly enough (1750 x 1490 photo over an 875 x 745 grid)', () => {
    const gw = 875;
    const gh = 745;
    const heights = new Float32Array(gw * gh);
    for (let p = 0; p < heights.length; p++) heights[p] = 180 + (p % 300);
    const photo = flatPhoto(1750, 1490, [70, 110, 60]);
    const model = { tempC: new Float32Array(gw * gh).fill(3), rgbAtC: (): [number, number, number] => [10, 20, 30] };
    const t0 = performance.now();
    const px = paintTerrain({ width: gw, height: gh, heights, hillshade: new Float32Array(gw * gh).fill(0.6), waterLevelM: 183.5, photo, model });
    const ms = performance.now() - t0;
    console.log(`paintTerrain with photo + model, 1750 x 1490: ${ms.toFixed(0)} ms`);
    expect(px.length).toBe(1750 * 1490 * 4);
    expect(ms).toBeLessThan(5000);
  });
});
