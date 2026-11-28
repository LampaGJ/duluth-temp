/** Refresh timing. Pure. */

export const SNAPSHOT_EVERY_MS = 5 * 60_000;
export const MODEL_EVERY_MS = 15 * 60_000;

/** True when a fetch is due: the page is visible and the interval has passed (or nothing was fetched yet). */
export function isDue(nowMs: number, lastMs: number | null, intervalMs: number, hidden: boolean): boolean {
  if (hidden) return false;
  return lastMs === null || nowMs - lastMs >= intervalMs;
}
