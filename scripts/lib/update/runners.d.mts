/** Types for scripts/lib/update/runners.mjs: the query engine runners of the data updater. */
import type { EngineRunner } from './engine.mjs';

export function createEngineRunner(options: {
  root: string;
  exec: (file: string, args: string[], options: { cwd: string; maxBuffer: number }) => Promise<{ stdout: string; stderr: string }>;
  readFile: (rel: string) => Uint8Array | null;
  removeFile: (rel: string) => void;
}): EngineRunner;
export function nodeEngineRunner(root: string): EngineRunner;
