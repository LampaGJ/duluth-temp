/** Types for scripts/lib/datasets-index.mjs: the renderer of docs/datasets.md. */
import type { Graph } from './update/graph.mjs';
import type { Registry, Source } from './update/schema.mjs';
import type { RegistryNote } from './update/registry-notes.mjs';

export const BLOCK_LABELS: readonly string[];
/** Hand-written label to the note field that holds it. */
export const HAND_LABELS: Readonly<Record<string, keyof RegistryNote>>;
/** Generated label to the key of `additions` that holds its verbatim remainder. */
export const GENERATED_LABELS: Readonly<Record<string, string>>;
export const MARKER: RegExp;

export interface Capture {
  capturedOn: string | null;
  records: number | null;
  bytes: number | null;
  sha256: string | null;
  recordWord: string;
  chunks?: number;
}

export interface Inventory {
  capturedOn: string;
  nws: unknown[];
  iem: unknown[];
}

export interface IndexContext {
  registry: Registry;
  notes: Record<string, RegistryNote>;
  readText: (path: string) => string | null;
  inventory: Inventory;
  graph: Graph;
  scripts: Record<string, string>;
  ignored: (path: string) => boolean;
}

export function num(n: number): string;
export function addDays(date: string, days: number): string;
export function serviceAddresses(source: Source): string[];
export function readCapture(source: Source, readText: (path: string) => string | null): Capture | null;
export function ignoredBy(gitignoreText: string): (path: string) => boolean;
export function generatedHeads(source: Source, ctx: Omit<IndexContext, 'notes'>): Record<string, string>;
export function joinLine(head: string, addition: string | undefined): string;
export function renderBlock(source: Source, ctx: IndexContext): string;
export function renderDatasetsIndex(args: IndexContext & { template: string }): string;
