/**
 * Which station values the map prints. While the Neighborhoods layer is on and the area averages are really drawing, each
 * area shows its average above its pole, so NO individual value draws, inside an area or outside every one. The selected
 * station always draws, so choosing one from the table or the location card still shows where it stands. When the averages
 * are not drawing (the neighborhood file failed to load, or the flag shader failed), every value draws as before.
 * Pure: the scene feeds it, and the layer switches (agency, citizen, water) apply before it.
 */

import type { Station } from '../contract';
import type { GridIdentity } from './photo';
import { neighborhoodAt, toQuantisedPx, type Neighborhood } from './neighborhoodData';

export interface DrawsValueInput {
  /** The Neighborhoods layer is on. */
  hoodsVisible: boolean;
  /** The area averages are really drawing: see {@link averagesAreDrawing}. */
  averagesDrawing: boolean;
  /** It is the selected station. */
  selected: boolean;
}

/** False only when the layer is on, the averages are drawing, and the station is not the selected one. */
export function drawsValue({ hoodsVisible, averagesDrawing, selected }: DrawsValueInput): boolean {
  return !(hoodsVisible && averagesDrawing && !selected);
}

export interface AveragesState {
  /** The neighborhood file loaded and its signs were built. */
  hoodsLoaded: boolean;
  /** The flag shader compiled (it is turned off for good on the first failure). */
  signsOk: boolean;
}

/** True only when the averages can show: the neighborhoods are loaded and their sign layer works. */
export function averagesAreDrawing({ hoodsLoaded, signsOk }: AveragesState): boolean {
  return hoodsLoaded && signsOk;
}

/** The neighborhoods and the grid their outlines are in; null while the file is not loaded (or failed). */
export type PinHoods = { neighborhoods: readonly Neighborhood[]; grid: GridIdentity } | null;

/**
 * The keys of the stations whose reported position lies inside a neighborhood. A station with no set position is judged
 * from its reported position like any other. With no neighborhood data nothing is inside. Not part of the draw rule since
 * issue #37 (no value draws while the averages do); kept as a pure helper for reports.
 */
export function stationsInsideNeighborhoods(stations: readonly Pick<Station, 'key' | 'lon' | 'lat'>[], hoods: PinHoods): Set<string> {
  const inside = new Set<string>();
  if (!hoods) return inside;
  for (const s of stations) {
    const q = toQuantisedPx(hoods.grid, s.lon, s.lat);
    if (neighborhoodAt(hoods.neighborhoods, q.xQ, q.yQ)) inside.add(s.key);
  }
  return inside;
}

/** The keys, in order, whose value draws under the rule. */
export function drawnKeys(keys: readonly string[], hoodsVisible: boolean, averagesDrawing: boolean, selectedKey: string | null): string[] {
  return keys.filter((key) => drawsValue({ hoodsVisible, averagesDrawing, selected: key === selectedKey }));
}
