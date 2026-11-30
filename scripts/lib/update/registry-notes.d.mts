/** Types for scripts/lib/update/registry-notes.mjs: the hand-written notes beside the source registry. */
import type { z } from 'zod';

export interface RegistryNote {
  heading?: string;
  whatItIsFor: string;
  unitOfRecord: string;
  fieldNotes: string;
  joinKeys: string;
  coverage: string;
  limits: string;
  additions?: Partial<Record<'publisher' | 'source' | 'access' | 'count' | 'fieldsKept' | 'freshness' | 'terms' | 'inThisRepo', string>>;
}

export const NOTE_FIELDS: readonly (keyof RegistryNote)[];
export const ADDITION_FIELDS: readonly string[];
export const RegistryNoteSchema: z.ZodType<RegistryNote>;
export const RegistryNotesSchema: z.ZodType<Record<string, RegistryNote>>;
export const REGISTRY_NOTES: Record<string, RegistryNote>;
export function parseRegistryNotes(value: unknown, sourceKeys: readonly string[]): Record<string, RegistryNote>;
