/** Refresh timing. Pure. */

export const SNAPSHOT_EVERY_MS = 5 * 60_000;
export const MODEL_EVERY_MS = 15 * 60_000;
/**
 * The outer model grid (289 points): hourly, so a page left open all day asks for 289 x 25 = 7,225 model points, under the
 * provider's 10,000 a day, and at most 289 + 4 x 143 = 861 in an hour with the Model layer on, under its 5,000.
 */
export const OUTER_FIELD_EVERY_MS = 60 * 60_000;
/** After a failed outer grid request (for example HTTP 429, the per-minute limit), the next try comes this much later. */
export const OUTER_FIELD_RETRY_MS = 5 * 60_000;

/** Model points asked for over `spanMs` of an open, visible page: the fetch at open, then one per interval. */
export function modelPointsPer(spanMs: number, points: number, intervalMs: number): number {
  return points * (1 + Math.floor(spanMs / intervalMs));
}

/** True when a fetch is due: the page is visible and the interval has passed (or nothing was fetched yet). */
export function isDue(nowMs: number, lastMs: number | null, intervalMs: number, hidden: boolean): boolean {
  if (hidden) return false;
  return lastMs === null || nowMs - lastMs >= intervalMs;
}
