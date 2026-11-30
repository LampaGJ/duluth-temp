// Pure pieces of the served canopy map (scripts/build-canopy-map.mjs): the quantised pixel the page's ground shader reads.
// No file, network, process or clock access here. The page decodes the same encoding in src/scene/forest.ts.
import { mercatorBox, mercatorToLonLat } from './canopy.mjs';

/** Cover is stored as one of this many levels (0 = open, COVER_LEVELS - 1 = closed canopy), spread over 0..255 in the red channel. */
export const COVER_LEVELS = 16;
/** Height is stored in steps of this many metres in the green channel, clamped to HEIGHT_MAX_M. */
export const HEIGHT_STEP_M = 2;
export const HEIGHT_MAX_M = 60;
/** Ground at or below the water level plus this many metres is water: no forest. Same margin as the tree bake. */
export const WATER_MARGIN_M = 1;

/**
 * The RGB bytes of one served canopy pixel from a decoded lidar cell (`{ cover 0..1, heightM, covered }`).
 * R = cover level x 255 / (COVER_LEVELS - 1), G = height / HEIGHT_STEP_M (0 where the level is 0), B = 0. Water and cells with no lidar answer are all zeros.
 */
export function encodeCanopyMapPixel({ cover, heightM, covered }, water) {
  if (water || !covered) return [0, 0, 0];
  const level = Math.min(COVER_LEVELS - 1, Math.max(0, Math.round(cover * (COVER_LEVELS - 1))));
  if (level === 0) return [0, 0, 0];
  const r = Math.round((level * 255) / (COVER_LEVELS - 1));
  const g = Math.min(HEIGHT_MAX_M / HEIGHT_STEP_M, Math.max(0, Math.round(heightM / HEIGHT_STEP_M)));
  return [r, g, 0];
}

/** The cell a texel stands for, from the normalised (0..1) channel values a GPU sampler returns. */
export function decodeCanopyMapTexel(r, g) {
  const level = Math.round(r * (COVER_LEVELS - 1));
  return { cover: level / (COVER_LEVELS - 1), heightM: Math.round(g * 255) * HEIGHT_STEP_M };
}

/**
 * A 3 x 3 box smoothing of decoded lidar cells (row-major, `width` x `height`), so the served map compresses within its budget: cover is
 * the mean over the neighbourhood (water and cells with no answer count as open ground; the edge uses only the cells inside the
 * grid), height the cover-weighted mean canopy height. A cell is answered when any neighbour that is not water is. The ground shader
 * thresholds cover against noise, so the lost single-cell detail is not missed.
 */
export function smoothCanopy(cells, water, width, height) {
  const out = new Array(width * height);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      let n = 0;
      let coverSum = 0;
      let heightSum = 0;
      let covered = false;
      for (let y = j - 1; y <= j + 1; y++) {
        if (y < 0 || y >= height) continue;
        for (let x = i - 1; x <= i + 1; x++) {
          if (x < 0 || x >= width) continue;
          n++;
          const k = y * width + x;
          const c = cells[k];
          if (water[k] || !c.covered) continue;
          covered = true;
          coverSum += c.cover;
          heightSum += c.cover * c.heightM;
        }
      }
      out[j * width + i] = { cover: coverSum / n, heightM: coverSum > 0 ? heightSum / coverSum : 0, covered };
    }
  }
  return out;
}

// ---- the seam at the inner map's edge ---------------------------------------------------------------------------------------

/**
 * How the outer canopy map is blended into the inner one (`blendSeam`). Distances are ground kilometres. The two maps are cut from the
 * same lidar at different thinning (the inner read at 25 m octree resolution in 52 m cells, the outer at 80 m in about 209 m cells), and
 * along the north edge of the inner map the outer read about a fifth lower: the mean red channel over land in the band 0.3 to 1.4 km
 * either side of that edge was 136 inside and 109 outside, with no step in the aerial photo, in the elevation, or at the south and west
 * edges. So the outer cover is moved by the local difference between the two, in full out to `fullKm` from the edge and then fading to
 * nothing over `fadeKm`. The difference is the mean inner cover less the mean outer cover over the band `nearKm` to `farKm` either side of
 * the edge, within `alongKm` along it of the nearest point of the edge, and is not used unless the inner band holds `minInner` cells and
 * the outer `minOuter`.
 */
export const SEAM = Object.freeze({ nearKm: 0.3, farKm: 1.4, alongKm: 2.5, fullKm: 1.4, fadeKm: 1.0, minInner: 50, minOuter: 4 });

/**
 * The outer map's smoothed cells (`smoothCanopy`) with their cover moved toward the inner map's near the inner map's edge (see `SEAM`).
 * `outer` and `inner` are row-major cell lists for the grids `outerGrid` and `innerGrid` ({ zoom, originPx, width, height }), `*Water` their
 * water masks. Returns a new list; the inner cells are not touched. Only cells with some cover, not water, with a lidar answer and outside
 * the inner rectangle change, so open ground stays open and cells with no answer stay unanswered. Pure and deterministic.
 */
export function blendSeam(outer, outerWater, outerGrid, inner, innerWater, innerGrid, params = SEAM) {
  const ib = mercatorBox(innerGrid);
  const ob = mercatorBox(outerGrid);
  const lat = mercatorToLonLat(0, (ib.ymin + ib.ymax) / 2).lat;
  const mercPerKm = 1000 / Math.cos((lat * Math.PI) / 180);
  const near = params.nearKm * mercPerKm;
  const far = params.farKm * mercPerKm;
  const along = params.alongKm * mercPerKm;
  const full = params.fullKm * mercPerKm;
  const fade = params.fadeKm * mercPerKm;
  const outsideM = (x, y) => Math.hypot(Math.max(ib.xmin - x, 0, x - ib.xmax), Math.max(ib.ymin - y, 0, y - ib.ymax));
  const insideM = (x, y) => Math.min(x - ib.xmin, ib.xmax - x, y - ib.ymin, ib.ymax - y);
  const cellAt = (box, w, k) => [box.xmin + ((k % w) + 0.5) * box.res, box.ymax - (Math.floor(k / w) + 0.5) * box.res];
  const key = (bx, by) => `${bx},${by}`;

  // The reference samples of each map, in buckets as wide as the window along the edge.
  const gather = (cells, water, box, w, inside) => {
    const buckets = new Map();
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k];
      if (water[k] || !c.covered) continue;
      const [x, y] = cellAt(box, w, k);
      const d = inside ? insideM(x, y) : outsideM(x, y);
      if (d < near || d > far) continue;
      const id = key(Math.floor(x / along), Math.floor(y / along));
      let list = buckets.get(id);
      if (!list) buckets.set(id, (list = []));
      list.push([x, y, c.cover]);
    }
    return buckets;
  };
  const innerRef = gather(inner, innerWater, ib, innerGrid.width, true);
  const outerRef = gather(outer, outerWater, ob, outerGrid.width, false);
  const mean = (buckets, px, py) => {
    let n = 0;
    let sum = 0;
    for (let bx = Math.floor((px - along) / along); bx <= Math.floor((px + along) / along); bx++) {
      for (let by = Math.floor((py - along) / along); by <= Math.floor((py + along) / along); by++) {
        for (const [x, y, c] of buckets.get(key(bx, by)) ?? []) {
          if (Math.abs(x - px) > along || Math.abs(y - py) > along) continue;
          n++;
          sum += c;
        }
      }
    }
    return { n, mean: n > 0 ? sum / n : 0 };
  };

  const out = outer.slice();
  for (let k = 0; k < outer.length; k++) {
    const c = outer[k];
    if (outerWater[k] || !c.covered || !(c.cover > 0)) continue;
    const [x, y] = cellAt(ob, outerGrid.width, k);
    const d = outsideM(x, y);
    if (d <= 0 || d >= full + fade) continue;
    // The nearest point of the inner rectangle, and the two means around it.
    const px = Math.min(Math.max(x, ib.xmin), ib.xmax);
    const py = Math.min(Math.max(y, ib.ymin), ib.ymax);
    const a = mean(innerRef, px, py);
    const b = mean(outerRef, px, py);
    if (a.n < params.minInner || b.n < params.minOuter) continue;
    const weight = d <= full ? 1 : (full + fade - d) / fade;
    out[k] = { cover: Math.min(1, Math.max(0, c.cover + weight * (a.mean - b.mean))), heightM: c.heightM, covered: c.covered };
  }
  return out;
}
