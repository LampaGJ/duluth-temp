/** Types for scripts/lib/update/run.mjs: one source through the updater. */
import type { CodeHashes, FinishFunction, RecordSchema } from './assemble.mjs';
import type { Engine, FetchResult, StagingIo } from './engine.mjs';
import type { GuardVerdict } from './hooks.mjs';
import type { PlanContext } from './plan.mjs';
import type { Source } from './schema.mjs';

export interface SourceOutcome {
  key: string;
  outcome: 'pinned' | 'unchanged' | 'stopped' | 'invalid' | 'refused';
  changed: boolean;
  error: string | null;
  fetch: FetchResult;
  records: number | null;
  bytes: number | null;
  sha256: string | null;
  previousSha256: string | null;
  guard: GuardVerdict | null;
  /** One-line facts the source's finish function reported, printed beside the source in the run report (absent when it reported none). */
  notes?: string[];
}

export function updateViaEngine(options: {
  engine: Engine;
  source: Source;
  io: StagingIo;
  runKey: string;
  date: string;
  recordSchema: RecordSchema;
  code: CodeHashes;
  root: string;
  context?: PlanContext;
  /** The function the source's `assembly.finish` names, imported by the caller. */
  finish?: FinishFunction | null;
  /** Refuse, writing nothing, bytes that differ from an existing pinned file. */
  holdChanged?: boolean;
}): Promise<SourceOutcome>;
