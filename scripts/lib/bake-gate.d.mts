/** Types for scripts/lib/bake-gate.mjs, so the unit tests and the typed callers can import it. */
import type { z } from 'zod';

/** Throws when the page could not read `text`; returns nothing on success (the bake writes its own bytes). */
export function assertPageCanRead(schema: z.ZodType, text: string, what: string): void;

/** The page's parse of an elevation sidecar, plus the `outputSha256` of its PNG, which the page schema does not carry. */
export function parseTerrainSidecar<S extends z.ZodType>(schema: S, text: string, what: string): z.output<S> & { outputSha256: string };
