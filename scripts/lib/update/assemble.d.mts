/** Types for scripts/lib/update/assemble.mjs: the pure assembly of a source and the all-or-nothing pin. */
import type { z } from 'zod';
import type { TileStoreManifest, UpdaterManifest } from '../inputs-manifest.mjs';
import type { JournalLine } from './engine.mjs';
import type { PlanContext } from './plan.mjs';
import type { Source } from './schema.mjs';

export class AssemblyError extends Error {
  source: string;
  batch: number | null;
  field: string;
}

export interface CodeHashes {
  planner: string;
  schema: string | null;
  assembler: string;
}
export function planHash(source: Source): string;
export function runKeyFor(date: string, sources: readonly Source[]): string;
export function codeHashes(source: Source, readText: (path: string) => string | null): CodeHashes;

export type RecordSchema = z.ZodType | Record<string, z.ZodType> | null;

/** The function an assembly `finish` option names: the staged answers' texts in plan order to the pinned text and its record count. Pure. */
export type FinishFunction = (
  answers: readonly string[],
  context: { source: Source; date: string; /** The staged bytes of each answer, in the same order (a binary answer has an empty text). */ bodies?: readonly Uint8Array[] },
) => {
  text: string;
  records: number;
  /** A source with several outputs: the further outputs' texts, in the registry's order. */ files?: { path: string; text: string }[];
  /** One-line facts for the run report (counts of what the function dropped); not part of the pinned bytes. */ notes?: string[];
};

export function assemble(
  source: Source,
  batches: readonly (JournalLine & { body: Uint8Array })[],
  options: { date: string; recordSchema: RecordSchema; code: CodeHashes; context?: PlanContext; finish?: FinishFunction | null },
): {
  pinned: Uint8Array;
  files?: { path: string; bytes: Uint8Array }[];
  extraFiles?: { path: string; bytes: Uint8Array }[];
  manifest: UpdaterManifest | TileStoreManifest;
  manifestText: string | null;
  records: number;
  notes?: string[];
};

export function pinAtomically(root: string, files: { path: string; bytes: Uint8Array | string }[]): void;
