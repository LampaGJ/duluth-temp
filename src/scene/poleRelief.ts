/**
 * Pole clearance over the relief around a flag (issue #46). A pole stands on the ground at its area's anchor, but the ground is drawn
 * with the vertical exaggeration and the fixed 120 m clearance is not, so in a valley the hills beside the pole stand far above the
 * cloth. Fond du Lac's anchor is on the St. Louis River floor and the terrain within 1 km rises 94.5 m above it: 472 m as drawn at
 * exaggeration 5.
 *
 * The rule: the cloth lies level and streams downwind of its pole, and the wind may turn it any way, so the relief that matters is
 * the highest drawn terrain above the anchor ground within the cloth's reach, the cloth's length at the scale it is drawn at. The
 * reach changes with zoom (`signScale`), and the relief grows steeply with it: downtown has 12 m within 0.25 km, 105 m within
 * 0.75 km and 207 m within 2 km. A single radius makes a pole needlessly tall zoomed in (2 km) or lets the long far-zoom cloth lie
 * inside a hillside (0.75 km), and a near and a far value blended along the scale falls under the real relief between them. So each
 * area carries its relief at `RELIEF_SAMPLES` radii, computed once at load (`reliefProfileM`), and the reach picks the value from the
 * curve between them (`reliefAtReach`), which runs one sample ahead so it is never under the true relief.
 *
 * The clearance is then the larger of the existing clearance (the fixed minimum or the lift over buildings) and the relief times
 * the terrain exaggeration plus a margin (`poleClearanceOver`), so it follows the exaggeration slider live: the profile is in true
 * metres and the exaggeration is the uniform. `RELIEF_GLSL` is the same rule for the vertex programs, written from the same
 * numbers; `test/poleRelief.test.ts` asserts the source. Everything here is pure.
 */

import { meshHeightM } from './hoods';

/** The radii, km, at which each area's relief is sampled: a ratio of about 1.6 between them, from under the shortest cloth to past the longest (4.4 km). */
export const RELIEF_RADII_KM: readonly number[] = [0.15, 0.25, 0.4, 0.65, 1.0, 1.7, 2.7, 4.5];
export const RELIEF_SAMPLES = 8;

/** The cloth hangs this far (km as drawn, not exaggerated) over the highest relief in its reach: the drawn mesh is bilinear between its vertices and the reach is read from a preliminary scale. */
export const RELIEF_MARGIN_KM = 0.03;

/** The mesh vertex indices on one axis between `lo` and `hi` (grid px): every `step`th sample and the last, as `meshHeightM` reads them. */
function vertexRange(n: number, step: number, lo: number, hi: number): number[] {
  const out: number[] = [];
  const last = n - 1;
  for (let i = Math.max(0, Math.ceil(lo / step)) * step; i <= Math.min(hi, last); i += step) out.push(i);
  if (last % step !== 0 && last >= lo && last <= hi) out.push(last);
  return out;
}

/**
 * The highest drawn terrain within `radiusPx` grid pixels of (`u`, `v`) above the ground at that point, true metres, 0 or more. The
 * mesh draws only every `step`th sample, so only those vertices count (a vertex sits at the centre of its pixel, `index + 0.5`).
 */
export function reliefWithinM(heights: Float32Array, width: number, height: number, step: number, u: number, v: number, radiusPx: number): number {
  const g0 = meshHeightM(heights, width, height, step, u, v);
  const rows = vertexRange(height, step, v - radiusPx - 0.5, v + radiusPx - 0.5);
  const cols = vertexRange(width, step, u - radiusPx - 0.5, u + radiusPx - 0.5);
  const r2 = radiusPx * radiusPx;
  let top = 0;
  for (const j of rows) {
    const dy = j + 0.5 - v;
    for (const i of cols) {
      const dx = i + 0.5 - u;
      if (dx * dx + dy * dy <= r2) top = Math.max(top, (heights[j * width + i] ?? 0) - g0);
    }
  }
  return top;
}

/**
 * The relief at each of `radiiKm` around (`u`, `v`), true metres: the profile an area carries, never falling as the radius grows.
 * One pass over the vertices inside the largest radius, run once per area at load.
 */
export function reliefProfileM(
  heights: Float32Array,
  width: number,
  height: number,
  step: number,
  u: number,
  v: number,
  kmPerPx: number,
  radiiKm: readonly number[] = RELIEF_RADII_KM,
): number[] {
  const g0 = meshHeightM(heights, width, height, step, u, v);
  const maxPx = (radiiKm[radiiKm.length - 1] ?? 0) / kmPerPx;
  const rows = vertexRange(height, step, v - maxPx - 0.5, v + maxPx - 0.5);
  const cols = vertexRange(width, step, u - maxPx - 0.5, u + maxPx - 0.5);
  const radiiPx2 = radiiKm.map((r) => (r / kmPerPx) ** 2);
  const ring = radiiKm.map(() => 0);
  for (const j of rows) {
    const dy = j + 0.5 - v;
    for (const i of cols) {
      const dx = i + 0.5 - u;
      const d2 = dx * dx + dy * dy;
      const k = radiiPx2.findIndex((r2) => d2 <= r2);
      if (k < 0) continue;
      const h = (heights[j * width + i] ?? 0) - g0;
      if (h > (ring[k] as number)) ring[k] = h;
    }
  }
  let run = 0;
  return ring.map((x) => (run = Math.max(run, x)));
}

/**
 * The relief to clear for a cloth that reaches `reachKm` from its pole, true metres, from an area's `profile` (`reliefProfileM`).
 * The value at a reach is read one sample ahead: it runs from the first sample at no reach to the second at the first radius, and so
 * on, so at any reach it is at least the relief within the radius that holds the reach, and it never falls. Beyond the largest
 * radius it stays at the last sample. The shader's `reliefAt` does the same.
 */
export function reliefAtReach(profile: ArrayLike<number>, reachKm: number): number {
  let prev = 0;
  for (let j = 0; j < RELIEF_SAMPLES; j++) {
    const r = RELIEF_RADII_KM[j] as number;
    if (reachKm <= r) {
      const t = Math.min(1, Math.max(0, (reachKm - prev) / (r - prev)));
      const a = profile[j] as number;
      const b = profile[Math.min(j + 1, RELIEF_SAMPLES - 1)] as number;
      return a + (b - a) * t;
    }
    prev = r;
  }
  return profile[RELIEF_SAMPLES - 1] as number;
}

/**
 * The pole's clearance under the cloth, km: the larger of the existing clearance (`existingKm`, the common minimum or the lift over
 * the tallest building near) and the relief (`reliefM`, true metres) times the terrain exaggeration `exag`, plus the margin. With no
 * relief the existing clearance stands unchanged. The shader's `reliefClearance` does the same.
 */
export function poleClearanceOver(existingKm: number, reliefM: number, exag: number): number {
  return reliefM > 0 ? Math.max(existingKm, (reliefM / 1000) * exag + RELIEF_MARGIN_KM) : existingKm;
}

const g = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/** `reliefAt` and `reliefClearance` in GLSL for the pose both vertex programs share; keep them line for line with the TS above. */
export const RELIEF_GLSL = /* glsl */ `
const float RELIEF_MARGIN_KM = ${g(RELIEF_MARGIN_KM)};
const float RELIEF_R[${RELIEF_SAMPLES}] = float[${RELIEF_SAMPLES}](${RELIEF_RADII_KM.map(g).join(', ')});
float reliefAt(float reachKm, vec4 a, vec4 b) {
  float v[${RELIEF_SAMPLES}] = float[${RELIEF_SAMPLES}](a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w);
  float prev = 0.0;
  for (int j = 0; j < ${RELIEF_SAMPLES}; j++) {
    float r = RELIEF_R[j];
    if (reachKm <= r) {
      float t = clamp((reachKm - prev) / (r - prev), 0.0, 1.0);
      return mix(v[j], v[min(j + 1, ${RELIEF_SAMPLES - 1})], t);
    }
    prev = r;
  }
  return v[${RELIEF_SAMPLES - 1}];
}
float reliefClearance(float clear0, float reliefM, float exag) {
  return reliefM > 0.0 ? max(clear0, reliefM * 0.001 * exag + RELIEF_MARGIN_KM) : clear0;
}
`;
