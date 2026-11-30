/** Types for test/helpers/live-recording.mjs: a synthetic recording of what the six live publishers answer. */
export const RECORDING_DATE: string;
export const RECORDING_INSTANT: string;

export interface SyntheticInventory {
  capturedOn: string;
  bounds: { west: number; east: number; south: number; north: number };
  iemBounds: { west: number; east: number; south: number; north: number };
  nws: { id: string; name: string; lat: number; lon: number; elevM: number | null; provider: string }[];
  iem: { id: string; network: string; name: string; lat: number; lon: number }[];
}

export function syntheticInventory(): SyntheticInventory;
export function gridPoints(): { lats: number[]; lons: number[] };
/** `{ [url]: { status, json } }`: every address the old capture-fixtures script asked (a station that answers 404 has `json: null`). */
export function syntheticAnswers(inventory: SyntheticInventory): Record<string, { status: number; json: unknown }>;
export function omWind(i: number): { wind_speed_10m: number; wind_direction_10m: number; wind_gusts_10m: number };
export function omPoint(lat: number, lon: number, i: number, current: (i: number) => Record<string, number>): Record<string, unknown>;
