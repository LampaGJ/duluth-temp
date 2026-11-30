// Pure pieces of the lidar canopy bake (scripts/build-canopy.mjs) and of its use by the canopy-map bake (scripts/build-canopy-map.mjs):
// per-cell cover and height from point counts, the canopy PNG pixel, the block summary, the Web Mercator box of a grid and
// the chunk plan. No file, network, process or clock access here.

/** Web Mercator world circumference in metres (EPSG:3857): 2 pi x 6378137. */
const WORLD_M = 2 * Math.PI * 6378137;
const TILE = 256;

/** A cell needs at least this many first returns to have a lidar answer. */
export const MIN_FIRST_RETURNS = 3;
/** First returns count as canopy from this height above ground, metres, up to CANOPY_MAX_HEIGHT_M. */
export const CANOPY_MIN_HEIGHT_M = 3;
export const CANOPY_MAX_HEIGHT_M = 60;
/** The PNG's green channel holds the mean canopy height in quarter metres. */
export const HEIGHT_PNG_SCALE = 4;

const byte = (v) => Math.min(255, Math.max(0, Math.round(v)));

/**
 * One cell from its point counts: `firstCount` first returns, `canopyCount` of them 3 to 60 m above ground,
 * `heightSumM` the sum of those canopy heights. `cover` is canopyCount / firstCount, `heightM` the mean canopy height
 * clamped to 0..60, `covered` is true when there are at least MIN_FIRST_RETURNS first returns (fewer is no lidar answer).
 * Throws on counts that cannot come from one point set.
 */
export function cellFromCounts({ firstCount, canopyCount, heightSumM }, minReturns = MIN_FIRST_RETURNS) {
  if (!Number.isFinite(firstCount) || !Number.isFinite(canopyCount) || !Number.isFinite(heightSumM) || firstCount < 0 || canopyCount < 0) {
    throw new Error(`cell counts are not valid: first ${firstCount}, canopy ${canopyCount}, height sum ${heightSumM}`);
  }
  if (canopyCount > firstCount) throw new Error(`a cell has more canopy returns (${canopyCount}) than first returns (${firstCount})`);
  if (firstCount === 0) return { cover: 0, heightM: 0, covered: false };
  const cover = canopyCount / firstCount;
  const heightM = canopyCount === 0 ? 0 : Math.min(CANOPY_MAX_HEIGHT_M, Math.max(0, heightSumM / canopyCount));
  return { cover, heightM, covered: firstCount >= minReturns };
}

/** The RGB bytes of one canopy PNG pixel: R = cover x 255, G = height x 4 (clamped), B = 255 when answered. A cell with no answer is all zeros. */
export function encodeCanopyPixel({ cover, heightM, covered }) {
  if (!covered) return [0, 0, 0];
  return [byte(cover * 255), byte(heightM * HEIGHT_PNG_SCALE), 255];
}

/** The cell a canopy PNG pixel stands for. */
export function decodeCanopyPixel(r, g, b) {
  return { cover: r / 255, heightM: g / HEIGHT_PNG_SCALE, covered: b === 255 };
}

/**
 * The lidar summary of one block of cells (decoded pixels). `cover` is the mean cover of the cells that have an answer;
 * `heightM` is their mean canopy height weighted by cover (a bare cell has no canopy height to average in). The block has
 * an answer when at least half of its cells do.
 */
export function blockCanopy(cells) {
  let answered = 0;
  let coverSum = 0;
  let heightWeighted = 0;
  for (const c of cells) {
    if (!c.covered) continue;
    answered++;
    coverSum += c.cover;
    heightWeighted += c.cover * c.heightM;
  }
  return {
    cells: cells.length,
    answered,
    hasAnswer: answered > 0 && answered * 2 >= cells.length,
    cover: answered > 0 ? coverSum / answered : 0,
    heightM: coverSum > 0 ? heightWeighted / coverSum : 0,
  };
}

/**
 * The Web Mercator box of an elevation grid from its zoom, originPx, width and height (the arithmetic of cropBbox in
 * scripts/build-imagery.mjs, without its rounding), and the metres per pixel. y grows northward here, southward in pixels.
 */
export function mercatorBox({ zoom, originPx, width, height }) {
  const res = WORLD_M / (TILE * 2 ** zoom);
  const xmin = -WORLD_M / 2 + originPx.x * res;
  const ymax = WORLD_M / 2 - originPx.y * res;
  return { res, xmin, ymax, xmax: xmin + width * res, ymin: ymax - height * res };
}

/** Tile a width x height grid of cells with chunks of at most `size` cells a side, row by row from the north-west. */
export function planChunks(width, height, size) {
  const out = [];
  for (let y0 = 0; y0 < height; y0 += size) {
    for (let x0 = 0; x0 < width; x0 += size) out.push({ x0, y0, w: Math.min(size, width - x0), h: Math.min(size, height - y0) });
  }
  return out;
}

/** The Mercator rectangle of a chunk of whole cells (`grid` is `mercatorBox` of the grid; the chunk is from `planChunks`). */
export function chunkBox(grid, chunk) {
  return {
    xmin: grid.xmin + chunk.x0 * grid.res,
    xmax: grid.xmin + (chunk.x0 + chunk.w) * grid.res,
    ymax: grid.ymax - chunk.y0 * grid.res,
    ymin: grid.ymax - (chunk.y0 + chunk.h) * grid.res,
  };
}

/** Longitude and latitude, degrees, of a Web Mercator point. */
export function mercatorToLonLat(x, y) {
  const r = 6378137;
  return { lon: ((x / r) * 180) / Math.PI, lat: (Math.atan(Math.sinh(y / r)) * 180) / Math.PI };
}

/** True when the point is inside the ring (even-odd rule). */
function pointInRing(px, py, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** True when segments (a, b) and (c, d) cross or touch. */
function segmentsMeet(a, b, c, d) {
  const orient = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const on = (p, q, r) => Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1]);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && on(a, b, c)) || (o2 === 0 && on(a, b, d)) || (o3 === 0 && on(c, d, a)) || (o4 === 0 && on(c, d, b));
}

/**
 * True when the rectangle {xmin, ymin, xmax, ymax} and the area inside a closed ring of [x, y] points meet. Holes are
 * ignored (a hole can only make this answer "yes" where the truth is "no", which costs one empty request, never a miss).
 */
export function rectIntersectsRing(rect, ring) {
  const corners = [
    [rect.xmin, rect.ymin],
    [rect.xmax, rect.ymin],
    [rect.xmax, rect.ymax],
    [rect.xmin, rect.ymax],
  ];
  if (ring.some(([x, y]) => x >= rect.xmin && x <= rect.xmax && y >= rect.ymin && y <= rect.ymax)) return true;
  if (corners.some(([x, y]) => pointInRing(x, y, ring))) return true;
  for (let i = 0; i + 1 < ring.length; i++) {
    for (let k = 0; k < 4; k++) {
      if (segmentsMeet(ring[i], ring[i + 1], corners[k], corners[(k + 1) % 4])) return true;
    }
  }
  return false;
}
