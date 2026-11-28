// @pocTriage: not a throwaway. This is a committed, deterministic helper of the terrain bake (scripts/build-terrain.mjs) and is unit-tested by test/despike.test.ts; nothing further to promote.
//
// Despike: a median filter that removes single-pixel (and two-pixel) elevation noise.
//
// This step REDUCES and CHANGES data: a pixel that differs from the median of its 3x3
// neighbourhood by more than `thresholdM` is replaced by that median. It is applied only to
// the coarse outer terrain, whose source tiles hold stray pits and spikes (hundreds of metres
// off their neighbours) that render as dark specks. The inner terrain is never filtered.
//
// Deterministic and independent of scan order: every median is computed from the unmodified
// input (one pass, never in place), and ties are broken by pixel index.
//
// The median of the window is always one of the window's own pixels, so the result is a source
// pixel index: the caller copies that pixel's Terrarium RGB, and no value is re-encoded.
// At the image border the window is clipped to the pixels that exist (the lower middle value
// is taken when the count is even). Border pixels of the outer crop lie at or beyond the disc
// radius, where the disc is fully transparent, so they are never drawn.

/**
 * @param {Float32Array} elev elevations in metres, row-major
 * @param {number} width
 * @param {number} height
 * @param {number} thresholdM replace when |value - median| is greater than this
 * @returns {{ source: Int32Array, replaced: number }} per pixel, the index of the pixel to copy, or -1 to keep it
 */
export function despikeElevation(elev, width, height, thresholdM) {
  const source = new Int32Array(width * height).fill(-1);
  let replaced = 0;
  const win = [];
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      win.length = 0;
      for (let dj = -1; dj <= 1; dj++) {
        const y = j + dj;
        if (y < 0 || y >= height) continue;
        for (let di = -1; di <= 1; di++) {
          const x = i + di;
          if (x < 0 || x >= width) continue;
          win.push(y * width + x);
        }
      }
      win.sort((a, b) => elev[a] - elev[b] || a - b);
      const median = win[(win.length - 1) >> 1];
      const p = j * width + i;
      if (Math.abs(elev[p] - elev[median]) > thresholdM) {
        source[p] = median;
        replaced++;
      }
    }
  }
  return { source, replaced };
}
