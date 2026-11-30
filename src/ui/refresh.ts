/** Refresh timing and the daily request budget. Pure: every clock value comes in as an argument. */
import type { Snapshot } from '../contract';
import { LIVE_CONFIG } from '../data/liveConfig.generated';
import { MODEL_GRID_POINTS, OUTER_GRID_POINTS } from '../data/schemas';

// Every timer, limit and cap below is read from the generated module, which is compiled from the live-feed entries of the source registry
// (scripts/lib/update/registry-live.mjs, by scripts/build-live-config.mjs): change a number there, not here.

/** How often the five station feeds are asked for (5 minutes). */
export const SNAPSHOT_EVERY_MS = LIVE_CONFIG.snapshotEveryMs;

/** What Open-Meteo's free tier allows: this many points a day and this many an hour. */
export const PROVIDER_DAILY_POINTS = LIVE_CONFIG.openMeteo.dailyPointLimit;
export const PROVIDER_HOURLY_POINTS = LIVE_CONFIG.openMeteo.hourlyPointLimit;

/**
 * Open-Meteo's free limit is 10,000 points a day (and 5,000 an hour); a request for a grid counts one point per grid point.
 * A page left open and visible for 24 hours with the Model and Areas layers both on asks for:
 * - the outer grid (289 points) every 90 minutes: 289 x 17 = 4,913 points;
 * - the model grid (143 points) every hour: 143 x 25 = 3,575 points;
 * which is 8,488 in all, under 9,000. That leaves room for clicked points (one each) and for a retry after a failed
 * request. `PLANNED_DAILY_POINTS` is that sum and `createPointBudget` keeps the page under the limit if something else
 * (a retry, a layer switched on and off) asks for more. At most 289 + 2 x 143 = 575 points fall in any hour.
 */
export const MODEL_EVERY_MS = LIVE_CONFIG.feeds['openmeteo-grid'].everyMs;
export const OUTER_FIELD_EVERY_MS = LIVE_CONFIG.feeds['openmeteo-outer'].everyMs;
/** After a failed outer grid request (for example HTTP 429, the per-minute limit), the next try comes this much later. */
export const OUTER_FIELD_RETRY_MS = LIVE_CONFIG.openMeteo.outerRetryMs;

/** Model points asked for over `spanMs` of an open, visible page: the fetch at open, then one per interval. */
export function modelPointsPer(spanMs: number, points: number, intervalMs: number): number {
  return points * (1 + Math.floor(spanMs / intervalMs));
}

/** Both grids' points, asked for over 24 hours of an open, visible page with both layers on. */
export const PLANNED_DAILY_POINTS = modelPointsPer(24 * 3_600_000, OUTER_GRID_POINTS, OUTER_FIELD_EVERY_MS) + modelPointsPer(24 * 3_600_000, MODEL_GRID_POINTS, MODEL_EVERY_MS);

/** True when a fetch is due: the page is visible and the interval has passed (or nothing was fetched yet). */
export function isDue(nowMs: number, lastMs: number | null, intervalMs: number, hidden: boolean): boolean {
  if (hidden) return false;
  return lastMs === null || nowMs - lastMs >= intervalMs;
}

/**
 * Whether a partial snapshot may replace what is on screen. It may while nothing is shown or only an earlier partial is.
 * It may not once a full snapshot is on screen: the 5-minute refresh would drop the stations of the feeds still to answer,
 * and they would flicker out and back. The old picture stays until the new one is complete.
 */
export function showPartialSnapshot(onScreen: Snapshot | null): boolean {
  return onScreen === null || onScreen.sources.some((s) => s.status === 'pending');
}

/** The window the provider's daily limit is counted over, as far as this page can know: the last 24 hours. */
export const BUDGET_WINDOW_MS = LIVE_CONFIG.openMeteo.windowMs;
/** The model layer's refresh is turned down once it would take the last 24 hours past this many points. */
export const MODEL_POINT_CAP = LIVE_CONFIG.openMeteo.modelPointCap;
/**
 * The outer grid and a clicked point may go up to this many. Under the provider's 10,000, because another tab, or another
 * visitor on the same network, spends from the same allowance. It is at least one outer grid (289) above `MODEL_POINT_CAP`,
 * so a model layer that was turned down never starves the outer grid.
 */
export const PRIORITY_POINT_CAP = LIVE_CONFIG.openMeteo.priorityPointCap;

/** What the page says when it skips a model request to stay inside the provider's daily allowance. */
export const BUDGET_PAUSED_NOTE = "The model estimate is paused: this page has used its share of the provider's daily allowance. It tries again later.";

/** `model`: the Model layer's refresh, the first to be skipped. `priority`: the outer grid (area estimates) and a clicked point. */
export type BudgetPriority = 'model' | 'priority';

export interface PointBudget {
  /** Asks to send a request of `points` at `nowMs`. When it answers true the request is counted; when false it is not, and must not be sent. */
  request(nowMs: number, points: number, priority: BudgetPriority): boolean;
  /** Points asked for in the 24 hours up to `nowMs`. */
  used(nowMs: number): number;
}

/**
 * A rolling budget of points asked for from the model provider in the last 24 hours. It lives in memory only: nothing is
 * stored, so a reload starts from zero (the provider's own count is the real limit; this keeps one open page well under it).
 * A request counts when it is sent, whether or not it succeeds, because the provider counts it either way.
 */
export function createPointBudget(): PointBudget {
  let log: { at: number; points: number }[] = [];
  const used = (nowMs: number): number => {
    log = log.filter((e) => nowMs - e.at < BUDGET_WINDOW_MS);
    return log.reduce((sum, e) => sum + e.points, 0);
  };
  return {
    used,
    request(nowMs, points, priority) {
      if (!(points > 0)) return false;
      const cap = priority === 'priority' ? PRIORITY_POINT_CAP : MODEL_POINT_CAP;
      if (used(nowMs) + points > cap) return false;
      log.push({ at: nowMs, points });
      return true;
    },
  };
}
