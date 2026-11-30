import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { SEAM, blendSeam, type CanopyCell } from '../scripts/lib/canopy-map.mjs';
import { mercatorBox, mercatorToLonLat } from '../scripts/lib/canopy.mjs';
import { terrariumMetres } from '../scripts/lib/terrarium.mjs';

// The outer canopy map is read from a coarser, thinner sample of the same lidar than the inner one, so along the north edge of the inner
// map it read about a fifth lower (inner 136, outer 109 of 255 in the band 0.3 to 1.4 km either side) and the forest showed a straight
// step there. `blendSeam` (scripts/lib/canopy-map.mjs) moves the outer cover toward the inner cover near the edge.

const innerGrid = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 64, height: 64 };
// The outer cells are 4 inner pixels wide; the inner map covers outer cells 15.75 to 31.75 across and 8 to 24 down.
const outerGrid = { zoom: 9, originPx: { x: 31860, y: 46120 }, width: 48, height: 48 };
const cell = (cover: number): CanopyCell => ({ cover, heightM: 10, covered: true });
const fill = (g: { width: number; height: number }, cover: number) => Array.from({ length: g.width * g.height }, () => cell(cover));
const dry = (g: { width: number; height: number }) => new Array<boolean>(g.width * g.height).fill(false);

// Ground kilometres from the inner map's rectangle of the centre of outer cell (i, j); 0 inside it.
function kmOutside(i: number, j: number): number {
  const ib = mercatorBox(innerGrid);
  const ob = mercatorBox(outerGrid);
  const x = ob.xmin + (i + 0.5) * ob.res;
  const y = ob.ymax - (j + 0.5) * ob.res;
  const dx = Math.max(ib.xmin - x, 0, x - ib.xmax);
  const dy = Math.max(ib.ymin - y, 0, y - ib.ymax);
  const lat = mercatorToLonLat(0, (ib.ymin + ib.ymax) / 2).lat;
  return (Math.hypot(dx, dy) * Math.cos((lat * Math.PI) / 180)) / 1000;
}

describe('the seam blend', () => {
  const inner = fill(innerGrid, 0.8);
  const outer = fill(outerGrid, 0.5);
  const out = blendSeam(outer, dry(outerGrid), outerGrid, inner, dry(innerGrid), innerGrid);

  it('raises the outer cover to the inner cover next to the edge, to nothing far from it, and in between by degrees', () => {
    let nearOff = 0;
    let farOff = 0;
    let midBad = 0;
    let near = 0;
    let far = 0;
    let mid = 0;
    for (let j = 0; j < outerGrid.height; j++) {
      for (let i = 0; i < outerGrid.width; i++) {
        const d = kmOutside(i, j);
        const c = out[j * outerGrid.width + i]!.cover;
        if (d <= 0) continue;
        if (d <= SEAM.fullKm) {
          near++;
          if (Math.abs(c - 0.8) > 1e-9) nearOff++;
        } else if (d >= SEAM.fullKm + SEAM.fadeKm) {
          far++;
          if (c !== 0.5) farOff++;
        } else {
          mid++;
          if (!(c > 0.5 && c < 0.8)) midBad++;
        }
      }
    }
    expect({ near: near > 20, far: far > 20, mid: mid > 20 }).toEqual({ near: true, far: true, mid: true });
    expect({ nearOff, farOff, midBad }).toEqual({ nearOff: 0, farOff: 0, midBad: 0 });
  });

  it('leaves the cells inside the inner map alone, and gives back a new list', () => {
    let changed = 0;
    for (let j = 0; j < outerGrid.height; j++) for (let i = 0; i < outerGrid.width; i++) if (kmOutside(i, j) <= 0 && out[j * outerGrid.width + i]!.cover !== 0.5) changed++;
    expect(changed).toBe(0);
    expect(out).not.toBe(outer);
    expect(outer[0]!.cover).toBe(0.5);
  });

  it('changes nothing where the two already agree', () => {
    const same = blendSeam(fill(outerGrid, 0.8), dry(outerGrid), outerGrid, inner, dry(innerGrid), innerGrid);
    let off = 0;
    for (const c of same) if (Math.abs(c.cover - 0.8) > 1e-9) off++;
    expect(off).toBe(0);
  });

  it('can lower the outer cover where it reads higher than the inner', () => {
    const high = blendSeam(fill(outerGrid, 0.9), dry(outerGrid), outerGrid, fill(innerGrid, 0.6), dry(innerGrid), innerGrid);
    expect(high[24 * 48 + 24]!.cover).toBeCloseTo(0.6, 9);
  });

  it('keeps open ground open, water as it was, and cells with no answer as they were', () => {
    const o = fill(outerGrid, 0.5);
    const water = dry(outerGrid);
    // Outer cell (23, 25) lies just south of the east half of... any cell near the edge will do: pick one that is within 0.3 km.
    let pick = -1;
    for (let j = 0; j < outerGrid.height && pick < 0; j++)
      for (let i = 0; i < outerGrid.width; i++)
        if (kmOutside(i, j) > 0 && kmOutside(i, j) < 0.3) {
          pick = j * outerGrid.width + i;
          break;
        }
    const open = pick;
    const wet = pick + 1;
    const blank = pick + 2;
    o[open] = cell(0);
    water[wet] = true;
    o[blank] = { cover: 0, heightM: 0, covered: false };
    const r = blendSeam(o, water, outerGrid, inner, dry(innerGrid), innerGrid);
    expect([r[open]!.cover, r[blank]!.covered, r[blank]!.cover]).toEqual([0, false, 0]);
    expect(r[wet]!.cover).toBe(0.5);
  });

  it('does nothing without enough inner cells to compare with', () => {
    const none = blendSeam(outer, dry(outerGrid), outerGrid, fill(innerGrid, 0.8), new Array<boolean>(64 * 64).fill(true), innerGrid);
    let off = 0;
    for (const c of none) if (c.cover !== 0.5) off++;
    expect(off).toBe(0);
  });
});

describe('the committed canopy maps at the inner map edges', () => {
  // Mean cover (red channel, 0 to 255) over land cells in the band 0.3 to 1.4 km either side of each edge, as the measurement that
  // found the step did. The land is the cells the canopy map itself does not zero by water: here, the cells the elevation says are land.
  const dir = join(__dirname, '..', 'public', 'terrain');
  const read = (name: string) => PNG.sync.read(readFileSync(join(dir, name)));
  const innerMap = read('duluth-canopy.png');
  const outerMap = read('duluth-outer-canopy.png');
  const innerDem = read('duluth.png');
  const outerDem = read('duluth-outer.png');
  const ig = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 };
  const og = { zoom: 9, originPx: { x: 31657, y: 45893 }, width: 657, height: 657 };
  const ib = mercatorBox(ig);
  const ob = mercatorBox(og);
  const lat = mercatorToLonLat(0, (ib.ymin + ib.ymax) / 2).lat;
  const kmPerMerc = Math.cos((lat * Math.PI) / 180) / 1000;
  type Png = ReturnType<typeof PNG.sync.read>;
  const isLand = (dem: Png, p: number) => terrariumMetres(dem.data[p * 4] as number, dem.data[p * 4 + 1] as number, dem.data[p * 4 + 2] as number) > 184.5;

  function bands(edge: 'N' | 'S' | 'W' | 'E') {
    const sum = { inner: 0, outer: 0 };
    const n = { inner: 0, outer: 0 };
    const scan = (map: Png, dem: Png, box: ReturnType<typeof mercatorBox>, w: number, h: number, side: 'inner' | 'outer') => {
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const x = box.xmin + (i + 0.5) * box.res;
          const y = box.ymax - (j + 0.5) * box.res;
          const along = edge === 'N' || edge === 'S' ? x > ib.xmin && x < ib.xmax : y > ib.ymin && y < ib.ymax;
          const d = (edge === 'N' ? y - ib.ymax : edge === 'S' ? ib.ymin - y : edge === 'W' ? ib.xmin - x : x - ib.xmax) * -1;
          // d: negative outside the rectangle, positive inside; the outer map is read outside, the inner inside.
          const km = (side === 'outer' ? -d : d) * kmPerMerc;
          if (!along || km < 0.3 || km > 1.4 || !isLand(dem, j * w + i)) continue;
          sum[side] += map.data[(j * w + i) * 4] as number;
          n[side]++;
        }
      }
    };
    scan(innerMap, innerDem, ib, ig.width, ig.height, 'inner');
    scan(outerMap, outerDem, ob, og.width, og.height, 'outer');
    return { inner: sum.inner / n.inner, outer: sum.outer / n.outer, cells: n.outer };
  }

  it('records the blend and the inner inputs in the outer sidecar, and none in the inner one', () => {
    const side = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as { seam?: { params: unknown }; inputs: { path: string }[] };
    const outerSide = side('duluth-outer-canopy.json');
    const innerSide = side('duluth-canopy.json');
    expect(outerSide.seam?.params).toEqual(SEAM);
    expect(outerSide.inputs.map((i) => i.path)).toEqual(['data/raw/canopy-outer.png', 'public/terrain/duluth-outer.png', 'data/raw/canopy-inner.png', 'public/terrain/duluth.png']);
    expect(innerSide.seam).toBeUndefined();
  });

  it('reads the same forest density either side of the north, south and west edges, within 7 per cent', () => {
    const ratio = (['N', 'S', 'W'] as const).map((e) => {
      const b = bands(e);
      return b.outer / b.inner;
    });
    expect(ratio.filter((r) => Math.abs(r - 1) > 0.07)).toEqual([]);
  });
});
