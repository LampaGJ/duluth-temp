/** Types for scripts/lib/update/report.mjs: the run report and its summary. */
import type { FreshnessDecision } from './due.mjs';
import type { Source } from './schema.mjs';

export function decisionLine(source: Source, decision: FreshnessDecision): string;

export interface ReportSource {
  key: string;
  line: string;
  state: FreshnessDecision['state'];
  due: boolean;
  reason: FreshnessDecision['reason'];
  route: 'engine' | 'delegated' | 'none';
  outcome: string | null;
  requests: number | null;
  /** Requests made per host by this source's fetch (counts only), or null for a source another script fetched. */
  hosts?: Record<string, number> | null;
  reused: number | null;
  bytes: number | null;
  records: number | null;
  changed: boolean;
  changes: Record<string, { added: number; removed: number; changed: number }> | null;
  guard: { accept: boolean; reasons: string[] } | null;
  /** One-line facts the source's finish function reported (absent when none). */
  notes?: string[];
  stop: { code: string; message: string; remaining: { batches: number | null; next: string } | null } | null;
  error: string | null;
  delegated: { script: string; args: string[]; exit: number | null } | null;
}

export interface Report {
  format: 'duluth-update-report';
  version: 1;
  runKey: string;
  date: string;
  selection: Record<string, unknown>;
  exitCode: number;
  totals: { sources: number; due: number; viaEngine: number; delegated: number; requests: number; hosts: Record<string, number>; bytes: number; changed: string[]; held: string[] };
  sources: ReportSource[];
  bakes: { script: string; status: string; outputs: { path: string; sha256: string | null }[] }[];
  generators: { script: string; status: string }[];
  /** The sources a routine refresh never runs: the registry's `manual` block, and whether the command line named the source. */
  manualSources: ManualSourceEntry[];
}

export interface ManualSourceEntry {
  key: string;
  reason: string;
  command: string;
  check: string;
  named: boolean;
}

export function buildReport(input: {
  runKey: string;
  date: string;
  selection: Record<string, unknown>;
  sources: ReportSource[];
  bakes: Report['bakes'];
  generators: Report['generators'];
  exitCode: number;
  manualSources?: ManualSourceEntry[];
}): Report;
export function summaryText(report: Report): string;
export function exitCodeFor(sources: readonly { outcome: string | null }[], bakes?: readonly { status: string }[]): number;
