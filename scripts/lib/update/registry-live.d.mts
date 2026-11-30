/** Types for scripts/lib/update/registry-live.mjs: the eight browser-live entries, before the registry parses them. */
import type { LiveLimits } from '../live-config.mjs';
export const LIVE_SOURCES: readonly Record<string, unknown>[];
/** The numbers of the live feeds that are not one feed's own: the Open-Meteo limits, the page's point budget, the grid sizes and the slower timers. */
export const LIVE_LIMITS: LiveLimits;
