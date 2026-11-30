/** Types for scripts/lib/update/due.mjs: the freshness policy. */
import type { Registry } from './schema.mjs';

export function dayMs(day: string): number;
export function dayText(ms: number): string;
export function checkAge(maxAgeDays: number): void;
export function cacheAgeDays(capturedOn: string, today: string): number;
export function expiresOn(capturedOn: string, maxAgeDays: number): string;
export function isCacheExpired(capturedOn: string, today: string, maxAgeDays: number): boolean;

export interface AgeDecision {
  action: 'fetch' | 'keep';
  reason: 'missing' | 'expired' | 'forced' | 'fresh';
  ageDays: number | null;
  expiresOn: string | null;
}
export function decideAge(input: { capturedOn: string | null; present: boolean; today: string; maxAgeDays: number; force: boolean; label: string }): AgeDecision;

/** The capture date per source key and the presence per output path. */
export interface DiskFacts {
  capturedOn: Record<string, string | null>;
  present: Record<string, boolean>;
}
export function diskFacts(registry: Registry, io: { readText: (path: string) => string | null; exists: (path: string) => boolean }): DiskFacts;

export interface FreshnessDecision {
  key: string;
  state: 'fresh' | 'due' | 'manual' | 'live' | 'derived' | 'authored' | 'shared' | 'held';
  due: boolean;
  reason: 'missing' | 'expired' | 'forced' | 'upstream-of-forced-bake' | null;
  capturedOn: string | null;
  ageDays: number | null;
  /** The last fresh day (`YYYY-MM-DD`), or the last fresh instant (ISO) for a minute interval. */
  freshUntil: string | null;
  note: string | null;
}
export function decideFreshness(registry: Registry, disk: DiskFacts, date: string, options?: { instant?: string | null; force?: boolean | string[]; forceBakes?: string[] }): FreshnessDecision[];
