/** Types for scripts/lib/lines-capture.mjs: the `finish` functions of the lines sources. */
import type { FinishFunction } from './update/assemble.mjs';

export const LINES_BOX: Readonly<{ west: number; east: number; south: number; north: number }>;
export function streetsUrl(): string;
export const BRIDGES_QUERY: string;
export const LINES_TIGER_LAYERS: readonly [2, 6, 9];
export const LINES_TIGER_FILES: readonly ['data/raw/lines-roads-primary.geojson', 'data/raw/lines-roads-secondary.geojson', 'data/raw/lines-rail.geojson', 'data/raw/lines-streets-local.geojson'];
export const finishTigerLines: FinishFunction;
export const finishBridges: FinishFunction;
