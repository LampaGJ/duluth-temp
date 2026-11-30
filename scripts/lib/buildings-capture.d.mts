/** Types for scripts/lib/buildings-capture.mjs: the SQL and the output checks of the Overture buildings capture. */
export const OVERTURE_RELEASE: string;
export const BUILDINGS_LICENCE: string;
export const BUILDINGS_TMP: string;
export const MIN_ROWS: number;
export function buildingsSql(box: { west: number; east: number; south: number; north: number }, release?: string, output?: string): string;
export function parseBuildingLines(text: string, minRows?: number): number;
export function makeFinishBuildings(minRows: number): (answers: readonly string[]) => { text: string; records: number };
export const finishBuildings: (answers: readonly string[]) => { text: string; records: number };
