/** Types for scripts/lib/canopy-reads.mjs: the two strict reads of scripts/build-canopy.mjs. */
import type { z } from 'zod';

export const FootprintIndexSchema: z.ZodType;
export const FootprintFeatureSchema: z.ZodType;
export const PdalStatsSchema: z.ZodType;

/** A lidar resource and the outer ring of each polygon of its footprint, `[x, y]` positions. */
export interface LidarFootprint {
  name: string;
  rings: number[][][];
}
export function parseFootprintIndex(text: string, names: readonly string[]): LidarFootprint[];
export function parsePointCount(metadata: unknown): number;
