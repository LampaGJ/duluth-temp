/** Types for scripts/lib/update/property-refresh.mjs: the property refresh through the updater. */
import type { Engine, StagingIo } from './engine.mjs';
import type { Report } from './report.mjs';
import type { SourceOutcome } from './run.mjs';
import type { Source } from './schema.mjs';

export const PROPERTY_RUN_ORDER: readonly string[];
export const PORTAL_HOST: string;

/** One property source of a refresh: its refresh key, its label, its hosts and its registry entry. */
export interface RefreshItem {
  key: string;
  label: string;
  hosts: readonly string[];
  source: Source;
}

/** What a runner returns: an ./run.mjs outcome, or at least its outcome, error and record count. */
export type RunOutcome = Partial<SourceOutcome> & { outcome: string; error: string | null; records: number | null };

export interface RefreshResult {
  key: string;
  label: string;
  outcome: string;
  error: string | null;
  detail?: RunOutcome;
}

export function inRunOrder<T>(items: readonly T[], refreshKeyOf?: (item: T) => string | null): T[];
export function heldBackBy(source: { hosts?: readonly string[] }, stopped: readonly { hosts?: readonly string[]; label: string }[]): string | null;

export function refreshProperty<T extends { key: string; label: string; hosts: readonly string[] }>(options: {
  due: readonly T[];
  all: readonly T[];
  runOne: (source: T) => Promise<RunOutcome>;
  hasUsablePin: (source: T) => boolean;
  bakeReason: string | null;
  bake: () => number;
  log: (line: string) => void;
}): Promise<{ exitCode: number; results: RefreshResult[]; baked: 'ran' | 'failed' | 'skipped' | 'not wanted' }>;

export function refreshReport(options: {
  runKey: string;
  date: string;
  plan: readonly { key: string; label: string; action: string; reason: string | null; line?: string }[];
  results: readonly RefreshResult[];
  baked: 'ran' | 'failed' | 'skipped' | 'not wanted';
  exitCode: number;
  keyOf?: (refreshKey: string) => string;
  selection?: Record<string, unknown>;
}): Report;

export function engineSourceRunner(options: {
  engine: Engine;
  io: StagingIo;
  runKey: string;
  date: string;
  root: string;
  readText: (path: string) => string | null;
  codeRoot?: string;
}): (source: Source) => Promise<SourceOutcome>;
