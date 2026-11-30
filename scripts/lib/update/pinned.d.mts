/** Types for scripts/lib/update/pinned.mjs: the pin of a source the updater fetches, as the bakes and the asset tests read it. */
import type { Registry } from './schema.mjs';

export interface SourcePin {
  source: string;
  /** The pinned file's repository path. */
  file: string;
  bytes: number;
  sha256: string;
  capturedOn: string;
  credit: string;
  /** The registry's `terms` for the source. */
  licence: string;
  /** The address of the source's first request (null for a request that is not an address). */
  url: string | null;
  records: number;
}
export function readSourcePin(key: string, options: { readText: (path: string) => string | null; registry?: Registry }): SourcePin;
