import { describe, expect, it } from 'vitest';
import {
  CANOPY_MAX_HEIGHT_M,
  HEIGHT_PNG_SCALE,
  MIN_FIRST_RETURNS,
  blockCanopy,
  cellFromCounts,
  decodeCanopyPixel,
  encodeCanopyPixel,
  chunkBox,
  mercatorBox,
  mercatorToLonLat,
  planChunks,
  rectIntersectsRing,
} from '../scripts/lib/canopy.mjs';

describe('cellFromCounts', () => {
  it('cover is canopy first returns over all first returns, height is the mean canopy height', () => {
    const c = cellFromCounts({ firstCount: 10, canopyCount: 4, heightSumM: 4 * 18.5 });
    expect(c.covered).toBe(true);
    expect(c.cover).toBeCloseTo(0.4, 12);
    expect(c.heightM).toBeCloseTo(18.5, 12);
  });

  it('a cell with zero first returns has no lidar answer, cover 0 and height 0 (no division by zero)', () => {
    const c = cellFromCounts({ firstCount: 0, canopyCount: 0, heightSumM: 0 });
    expect(c).toEqual({ cover: 0, heightM: 0, covered: false });
  });

  it('needs at least three first returns for an answer', () => {
    expect(MIN_FIRST_RETURNS).toBe(3);
    expect(cellFromCounts({ firstCount: 2, canopyCount: 2, heightSumM: 20 }).covered).toBe(false);
    expect(cellFromCounts({ firstCount: 3, canopyCount: 0, heightSumM: 0 }).covered).toBe(true);
  });

  it('a covered cell with no canopy returns has cover 0 and height 0', () => {
    expect(cellFromCounts({ firstCount: 9, canopyCount: 0, heightSumM: 0 })).toEqual({ cover: 0, heightM: 0, covered: true });
  });

  it('clamps the mean height to 0..60 m', () => {
    expect(CANOPY_MAX_HEIGHT_M).toBe(60);
    expect(cellFromCounts({ firstCount: 5, canopyCount: 5, heightSumM: 5 * 75 }).heightM).toBe(60);
    expect(cellFromCounts({ firstCount: 5, canopyCount: 5, heightSumM: -5 }).heightM).toBe(0);
  });

  it('refuses counts that cannot come from one point set', () => {
    expect(() => cellFromCounts({ firstCount: 3, canopyCount: 4, heightSumM: 40 })).toThrow(/canopy/);
    expect(() => cellFromCounts({ firstCount: -1, canopyCount: 0, heightSumM: 0 })).toThrow();
    expect(() => cellFromCounts({ firstCount: Number.NaN, canopyCount: 0, heightSumM: 0 })).toThrow();
  });
});

describe('canopy pixel', () => {
  it('writes R = cover x 255, G = height x 4, B = 255 when answered', () => {
    expect(HEIGHT_PNG_SCALE).toBe(4);
    expect(encodeCanopyPixel({ cover: 0.4, heightM: 18.5, covered: true })).toEqual([102, 74, 255]);
    expect(encodeCanopyPixel({ cover: 1, heightM: 60, covered: true })).toEqual([255, 240, 255]);
  });

  it('writes B = 0, and zeros for R and G, when there is no lidar answer (whatever a few stray returns said)', () => {
    expect(encodeCanopyPixel({ cover: 0, heightM: 0, covered: false })).toEqual([0, 0, 0]);
    expect(encodeCanopyPixel({ cover: 0.9, heightM: 30, covered: false })).toEqual([0, 0, 0]);
  });

  it('clamps G to a byte', () => {
    expect(encodeCanopyPixel({ cover: 0.5, heightM: 200, covered: true })[1]).toBe(255);
  });

  it('round-trips to within the quantisation step', () => {
    for (const cover of [0, 0.013, 0.5, 0.987, 1]) {
      for (const heightM of [0, 3.1, 17.77, 59.9]) {
        const [r, g, b] = encodeCanopyPixel({ cover, heightM, covered: true });
        const back = decodeCanopyPixel(r, g, b);
        expect(back.covered).toBe(true);
        expect(Math.abs(back.cover - cover)).toBeLessThanOrEqual(0.5 / 255 + 1e-12);
        expect(Math.abs(back.heightM - heightM)).toBeLessThanOrEqual(0.125 + 1e-12);
      }
    }
    expect(decodeCanopyPixel(0, 0, 0)).toEqual({ cover: 0, heightM: 0, covered: false });
  });
});

describe('blockCanopy', () => {
  const px = (cover: number, heightM: number, covered = true) => ({ cover, heightM, covered });

  it('averages the cover of the cells that have an answer, and ignores the others', () => {
    const b = blockCanopy([px(0.8, 20), px(0.4, 10), px(0, 0, false), px(0.6, 15)]);
    expect(b.cells).toBe(4);
    expect(b.answered).toBe(3);
    expect(b.hasAnswer).toBe(true);
    expect(b.cover).toBeCloseTo(0.6, 12);
  });

  it('weights the mean height by cover, so a bare cell does not pull a tree height down', () => {
    const b = blockCanopy([px(0.8, 20), px(0, 0), px(0.2, 10), px(0, 0)]);
    expect(b.heightM).toBeCloseTo((0.8 * 20 + 0.2 * 10) / 1.0, 12);
  });

  it('has an answer at exactly half the cells, not below', () => {
    expect(blockCanopy([px(0.5, 12), px(0.5, 12), px(0, 0, false), px(0, 0, false)]).hasAnswer).toBe(true);
    expect(blockCanopy([px(0.5, 12), px(0, 0, false), px(0, 0, false), px(0, 0, false)]).hasAnswer).toBe(false);
  });

  it('has no answer, cover 0 and height 0 when no cell answers', () => {
    const b = blockCanopy([px(0, 0, false), px(0, 0, false)]);
    expect(b).toEqual({ cells: 2, answered: 0, hasAnswer: false, cover: 0, heightM: 0 });
  });

  it('has no answer for an empty block', () => {
    expect(blockCanopy([]).hasAnswer).toBe(false);
  });
});

describe('mercatorBox', () => {
  it('is the Web Mercator box of a grid, the way build-imagery computes it', () => {
    const box = mercatorBox({ zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 });
    // 76.437... m per pixel at zoom 11
    expect(box.res).toBeCloseTo(40075016.685578 / (256 * 2 ** 11), 6);
    expect(box.xmin).toBeCloseTo(-10291557.9253, 3);
    expect(box.ymax).toBeCloseTo(5933959.3798, 3);
    expect(box.xmax).toBeCloseTo(-10224675.5256, 3);
    expect(box.ymin).toBeCloseTo(5877013.7938, 3);
  });
});

describe('planChunks', () => {
  it('tiles a grid with chunks of whole cells that touch and never overlap', () => {
    const chunks = planChunks(875, 745, 128);
    expect(chunks).toHaveLength(7 * 6);
    let cells = 0;
    for (const c of chunks) {
      expect(c.w).toBeGreaterThan(0);
      expect(c.w).toBeLessThanOrEqual(128);
      expect(c.h).toBeLessThanOrEqual(128);
      expect(c.x0 + c.w).toBeLessThanOrEqual(875);
      expect(c.y0 + c.h).toBeLessThanOrEqual(745);
      cells += c.w * c.h;
    }
    expect(cells).toBe(875 * 745);
  });
});

describe('chunkBox', () => {
  it('is the Mercator rectangle of a chunk of whole cells, north-west cell first', () => {
    const grid = { xmin: 1000, ymax: 9000, res: 10, xmax: 1500, ymin: 8500 };
    expect(chunkBox(grid, { x0: 2, y0: 3, w: 5, h: 4 })).toEqual({ xmin: 1020, xmax: 1070, ymax: 8970, ymin: 8930 });
  });
});

describe('mercatorToLonLat', () => {
  it('maps the origin to 0,0 and a Duluth point to Duluth', () => {
    expect(mercatorToLonLat(0, 0)).toEqual({ lon: 0, lat: 0 });
    const d = mercatorToLonLat(-10_259_204, 5_902_988);
    expect(d.lon).toBeCloseTo(-92.16, 1);
    expect(d.lat).toBeCloseTo(46.78, 1);
  });
});

describe('rectIntersectsRing', () => {
  const square = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
    [0, 0],
  ] as [number, number][];
  const rect = (xmin: number, ymin: number, xmax: number, ymax: number) => ({ xmin, ymin, xmax, ymax });

  it('is true when the rectangle is inside the ring, contains it, overlaps it or crosses an edge only', () => {
    expect(rectIntersectsRing(rect(2, 2, 3, 3), square)).toBe(true); // inside the ring
    expect(rectIntersectsRing(rect(-5, -5, 20, 20), square)).toBe(true); // the ring is inside the rectangle
    expect(rectIntersectsRing(rect(8, 8, 12, 12), square)).toBe(true); // a corner overlap
    expect(rectIntersectsRing(rect(4, -3, 6, 13), square)).toBe(true); // a bar through the middle: no corner or vertex inside
  });

  it('is false when they do not meet', () => {
    expect(rectIntersectsRing(rect(11, 0, 20, 5), square)).toBe(false);
    expect(rectIntersectsRing(rect(-9, -9, -1, -1), square)).toBe(false);
  });

  it('handles a concave ring: the notch is outside', () => {
    const u = [
      [0, 0],
      [10, 0],
      [10, 10],
      [7, 10],
      [7, 3],
      [3, 3],
      [3, 10],
      [0, 10],
      [0, 0],
    ] as [number, number][];
    expect(rectIntersectsRing(rect(4, 5, 6, 9), u)).toBe(false);
    expect(rectIntersectsRing(rect(4, 1, 6, 9), u)).toBe(true);
  });
});
