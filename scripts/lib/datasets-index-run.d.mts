/** Types for scripts/lib/datasets-index-run.mjs: the file side of the dataset index generator. */
import type { RegistryNote } from './update/registry-notes.mjs';
import type { Registry } from './update/schema.mjs';

export const INDEX_PATH: string;
export const TEMPLATE_PATH: string;
export function guardedReader(root: string, isIgnored: (path: string) => boolean, reads?: string[]): (path: string) => string | null;
export function renderFromRoot(root: string, options?: { reads?: string[]; notes?: Record<string, RegistryNote>; registry?: Registry }): string;
