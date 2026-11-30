/**
 * The rules that keep airport pavement off the water (pure; no three objects). Sky Harbor lies on a sand bar a few hundred metres
 * wide, and the 52 m elevation grid reads the bar's harbor edge as lake, so part of its runway, taxiways and apron stand over ground
 * the page paints as water. Where that happens the ground arrays carry a sand bank beside the pavement that slopes down to the water
 * (`buildGround` in `airportGeometry.ts`), so the strip sits on a bar as it does in life. These are the pieces of that rule: what the
 * page paints as water, how far a bank reaches, and the small list and ring helpers it needs.
 */

import { WATER_MARGIN_M } from './shade';

type P2 = [number, number];

/** Metres a bank runs sideways for each metre it drops to the water (about 5 degrees: a beach, not a wall). */
export const BANK_RUN_PER_M = 12;
/** A bank is never narrower than this where it exists (m): the pavement needs some land beside it to read as standing on land. */
export const BANK_MIN_REACH_M = 6;
/** A bank never reaches farther than this (m). */
export const BANK_MAX_REACH_M = 40;
/** How far past the pavement edge (m) the page looks for water, to decide how much of a bank a stretch needs. */
export const BANK_PROBES_M: readonly number[] = [0, 7, 14, 21];

/**
 * Height, metres, of the ground exactly as the terrain painter reads it: the four nearest pixel centres blended bilinearly (pixel i
 * stands at u = i + 0.5, the same convention as `paintPhoto` in `shade.ts`), the edge value held outside the grid. `u` and `v` are
 * pixels from the north-west corner. The page paints ground at or below the water level plus a margin as water (`isPaintedWater`).
 */
export function paintedGroundM(heights: ArrayLike<number>, width: number, height: number, u: number, v: number): number {
  const fu = Math.min(Math.max(u - 0.5, 0), width - 1);
  const fv = Math.min(Math.max(v - 0.5, 0), height - 1);
  const i0 = Math.min(Math.floor(fu), width - 1);
  const j0 = Math.min(Math.floor(fv), height - 1);
  const i1 = Math.min(i0 + 1, width - 1);
  const j1 = Math.min(j0 + 1, height - 1);
  const tx = fu - i0;
  const ty = fv - j0;
  const h = (i: number, j: number) => heights[j * width + i] ?? 0;
  return h(i0, j0) * (1 - tx) * (1 - ty) + h(i1, j0) * tx * (1 - ty) + h(i0, j1) * (1 - tx) * ty + h(i1, j1) * tx * ty;
}

/** Whether ground at `elevM` is painted as water on a map whose water level is `waterM` (the rule of `paintTerrain`). */
export function isPaintedWater(elevM: number, waterM: number): boolean {
  return elevM <= waterM + WATER_MARGIN_M;
}

/** How far (m) a bank reaches sideways to come down `dropM` metres to the water, within its least and greatest reach. */
export function bankReachM(dropM: number): number {
  return Math.min(BANK_MAX_REACH_M, Math.max(BANK_MIN_REACH_M, dropM * BANK_RUN_PER_M));
}

/** A running mean of `values` over `radius` samples each way; only samples inside the list count, so an end does not fade. */
export function smoothShares(values: readonly number[], radius: number): number[] {
  const n = values.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, i - radius); k <= Math.min(n - 1, i + radius); k++) {
      s += values[k] as number;
      c++;
    }
    out[i] = s / c;
  }
  return out;
}

/**
 * The ring with every corner moved outward by `distance` (one number, or one per corner), along the mean of its two sides' outward
 * normals and lengthened so each side keeps that distance (at most twice, so a sharp spike does not fly off). Either turning; "outward"
 * is decided from the ring's own area. A cosmetic offset for a strip beside the ring: a tight notch may cross itself, which a strip of
 * triangles drawn in one flat colour does not show.
 */
export function offsetRing(ring: readonly P2[], distance: number | readonly number[]): P2[] {
  const n = ring.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = ring[i] as P2;
    const b = ring[(i + 1) % n] as P2;
    area += a[0] * b[1] - b[0] * a[1];
  }
  // A ring of positive signed area has its outward normal on the right of each side, (dy, -dx); a negative one on the left.
  const sign = area >= 0 ? 1 : -1;
  const normal = (a: P2, b: P2): P2 => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(sign * (b[1] - a[1])) / l, (-sign * (b[0] - a[0])) / l];
  };
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = ring[(i + n - 1) % n] as P2;
    const here = ring[i] as P2;
    const next = ring[(i + 1) % n] as P2;
    const n1 = normal(prev, here);
    const n2 = normal(here, next);
    let mx = n1[0] + n2[0];
    let my = n1[1] + n2[1];
    const ml = Math.hypot(mx, my);
    const d = typeof distance === 'number' ? distance : (distance[i] as number);
    if (ml < 1e-9) {
      // A spike that doubles back on itself: push straight out along either side.
      out.push([here[0] + n1[0] * d, here[1] + n1[1] * d]);
      continue;
    }
    mx /= ml;
    my /= ml;
    const cos = Math.max(0.5, mx * n1[0] + my * n1[1]);
    out.push([here[0] + (mx * d) / cos, here[1] + (my * d) / cos]);
  }
  return out;
}
