/** Types for scripts/lib/update/hooks.mjs: the degraded-feed guard and the change hook reference. */
import type { Guard, Source } from './schema.mjs';

export interface KeyedCounts {
  before: number;
  after: number;
  added: number;
  removed: number;
  changed: number;
}
export interface GuardVerdict {
  accept: boolean;
  reasons: string[];
  collections: Record<string, KeyedCounts>;
  groups: Record<string, Record<string, { before: number; after: number }>>;
}
export function guardCapture(guard: Guard, previous: unknown, next: unknown): GuardVerdict;
/** A hook's signature is its module's own; the updater only resolves it. */
export function resolveChangeHook(source: Source, load: (path: string) => Promise<Record<string, unknown>>): Promise<((...args: never[]) => unknown) | null>;
