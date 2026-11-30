/** Types for scripts/lib/live-config.mjs: the browser's live-feed configuration, compiled from the registry's browser-live entries. */
export const GENERATED_PATH: string;

export interface LiveLimits {
  openMeteo: {
    dailyPointLimit: number;
    hourlyPointLimit: number;
    windowMs: number;
    modelPointCap: number;
    priorityPointCap: number;
    outerRetryMs: number;
    outerUrlLimit: number;
    modelGrid: { cols: number; rows: number };
    outerGrid: { cols: number; rows: number };
  };
  ambientOuterEveryMs: number;
}

export interface LiveFeedConfig {
  key: string;
  everyMs: number | null;
  timeoutMs: number;
  budget: number;
  points: number | null;
}

export interface LiveConfigValue {
  requestTimeoutMs: number;
  snapshotEveryMs: number;
  feeds: Record<string, LiveFeedConfig>;
  openMeteo: LiveLimits['openMeteo'];
  ambientOuterEveryMs: number;
}

export function liveConfigValue(sources: readonly Record<string, unknown>[], limits: LiveLimits): LiveConfigValue;
export function renderLiveConfig(sources: readonly Record<string, unknown>[], limits: LiveLimits): string;
