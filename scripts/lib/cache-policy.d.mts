/** Types for scripts/lib/cache-policy.mjs, so the unit tests and the typed callers can import it. */

export const PROPERTY_CACHE_MAX_AGE_DAYS: 7;

export interface RefreshSource {
  key: string;
  label: string;
  manifest: string;
  format: string;
  script: string;
}
/** The captured sources in refresh order: lot records, rental licences, inspections, demolition permits, tax records, the council's liquor licences, the named places. */
export const REFRESH_SOURCES: readonly RefreshSource[];

export function cacheAgeDays(capturedOn: string, today: string): number;
export function expiresOn(capturedOn: string, maxAgeDays: number): string;
export function isCacheExpired(capturedOn: string, today: string, maxAgeDays: number): boolean;

export interface RefreshSourceFacts {
  key: string;
  label: string;
  /** The manifest's `capturedOn`, or null when there is no manifest. */
  capturedOn: string | null;
  cacheFilePresent: boolean;
}

export interface PlannedSource {
  key: string;
  label: string;
  capturedOn: string | null;
  /** Null when there is no cache to measure. */
  ageDays: number | null;
  expiresOn: string | null;
  action: 'fetch' | 'keep';
  reason: 'missing' | 'expired' | 'forced' | 'fresh';
}

export interface RefreshPlan {
  sources: PlannedSource[];
  bake: boolean;
  bakeReason: 'a source was refreshed' | 'a baked file is missing' | 'the baked files are older than the caches' | null;
}

/** `current`: every baked file is there and was made from the caches as they are now. `stale`: made from older captures. `missing`: a file is absent. */
export type BakedState = 'current' | 'stale' | 'missing';

export function bakedState(input: { filesPresent: boolean; bakedInputs: Record<string, string> | null; pinned: { file: string; sha256: string }[] }): BakedState;
export function planRefresh(input: { today: string; maxAgeDays: number; force: boolean; sources: RefreshSourceFacts[]; baked: BakedState }): RefreshPlan;
export function sourceLine(source: PlannedSource): string;
