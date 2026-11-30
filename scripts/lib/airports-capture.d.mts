/** Types for scripts/lib/airports-capture.mjs: the `finish` function of the airports source. */
import type { FinishFunction } from './update/assemble.mjs';

export const AIRPORTS_BOX: Readonly<{ west: number; east: number; south: number; north: number }>;
export const KDLH_BOX: Readonly<{ west: number; east: number; south: number; north: number }>;
export const AIRPORTS_QUERY: string;
export const finishAirports: FinishFunction;
