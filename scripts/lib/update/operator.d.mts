/** Types for scripts/lib/update/operator.mjs: the operator commands (--status, --explain) and the estimates of --plan. */
import type { FreshnessDecision } from './due.mjs';
import type { Graph } from './graph.mjs';
import type { Registry, Source } from './schema.mjs';

export function shorten(text: string, max?: number): string;
export function formatDuration(ms: number): string;
export function isDelegated(source: Source): boolean;
export function freshnessText(decision: FreshnessDecision): string;
export function sourceStatus(source: Source, decision: FreshnessDecision): string;
export function statusLines(registry: Registry, decisions: readonly FreshnessDecision[]): string[];
export function nearestKeys(keys: readonly string[], text: string): string[];

/** The last capture of a source as its manifest records it: counts, sizes, dates and hashes only. */
export interface LastCapture {
  form: string;
  /** The hash of the request plan the pin was captured under (updater-form manifests); null or absent for an older form. */
  planSha256?: string | null;
  capturedOn: string | null;
  /** The number of batches (requests) of the last run, or null where the manifest form does not record it. */
  batches: number | null;
  records: number | null;
  bytes: number | null;
  sha256: string | null;
  files: { path: string; bytes: number; sha256: string }[];
}
export function lastCapture(source: Source, readText: (path: string) => string | null, registry: Registry): LastCapture | { error: string } | null;

export function explainLines(input: {
  registry: Registry;
  graph: Graph;
  source: Source;
  decision: FreshnessDecision | null;
  last: LastCapture | { error: string } | null;
  date: string | null;
}): string[];

export interface SourceEstimate {
  key: string;
  requests: number;
  /** True for a static kind (every request known from the declaration); false for an estimate from the last run. */
  exact: boolean;
  bytes: number | null;
  minMs: number;
  byHost: Record<string, number>;
  text: string;
}
export function estimateSource(registry: Registry, source: Source, date: string | null, last: LastCapture | { error: string } | null): SourceEstimate;

export interface RunEstimate {
  sources: SourceEstimate[];
  hosts: Record<string, { requests: number; minMs: number; bytes: number; estimated: boolean }>;
  total: { requests: number; minMs: number; bytes: number; estimated: boolean };
  lines: string[];
}
export function estimateRun(registry: Registry, sources: readonly Source[], date: string | null, lastOf: (source: Source) => LastCapture | { error: string } | null): RunEstimate;
