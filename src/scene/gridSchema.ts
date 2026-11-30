import { z } from 'zod';

/**
 * The identity of the inner elevation grid, declared once. Every baked sidecar that is cut to the grid (the elevation sidecar
 * itself, the photo, the canopy map, the neighborhoods, the lines, the buildings and the airports) carries these four fields,
 * and the page refuses a file whose copy differs from the terrain it goes on (`gridMismatch`, `mismatchWithGrid`).
 *
 * @displayName Elevation grid identity
 * @strategicPurpose One declaration of the grid a baked file was cut for, so the seven page readers cannot drift apart: a bound loosened in one copy would let a file for another grid pass as the inner map's.
 * @tacticalObjective Reads `zoom` (web map zoom, 1 to 22), `originPx` (global pixel of the north-west corner), `width` and `height` (pixels, positive integers); the baked elevation sidecar extends it, the other files carry it as `grid`.
 */
export const GridSchema = z.object({
  zoom: z.int().min(1).max(22),
  originPx: z.object({ x: z.number(), y: z.number() }),
  width: z.int().positive(),
  height: z.int().positive(),
});

/** What a baked file needs from the terrain it goes on: the grid's zoom, origin and size. */
export type GridIdentity = z.infer<typeof GridSchema>;
