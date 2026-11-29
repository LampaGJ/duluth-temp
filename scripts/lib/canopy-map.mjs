// Pure pieces of the served canopy map (scripts/build-canopy-map.mjs): the quantised pixel the page's ground shader reads.
// No file, network, process or clock access here. The page decodes the same encoding in src/scene/forest.ts.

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
