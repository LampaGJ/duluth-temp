/**
 * Which station values the map prints. While the Neighborhoods layer is on, each neighborhood already shows its
 * average, so a station inside one leaves its own value out; stations outside every neighborhood draw as before. The
 * selected station always draws, so choosing one from the table or the location card still shows where it stands.
 * Pure: the scene feeds it, and the layer switches (agency, citizen, water) apply before it.
 */

import type { Station } from '../contract';
import type { GridIdentity } from './photo';
import { neighborhoodAt, toQuantisedPx, type Neighborhood } from './neighborhoodData';

export interface DrawsValueInput {
  /** The Neighborhoods layer is on. */
  hoodsVisible: boolean;
  /** The station's reported position lies inside a neighborhood polygon. */
  insideNeighborhood: boolean;
  /** It is the selected station. */
  selected: boolean;
}

/** False only when the layer is on, the station is inside a neighborhood, and it is not the selected station. */
export function drawsValue({ hoodsVisible, insideNeighborhood, selected }: DrawsValueInput): boolean {
  return !(hoodsVisible && insideNeighborhood && !selected);
}

/** The neighborhoods and the grid their outlines are in; null while the file is not loaded (or failed). */
export type PinHoods = { neighborhoods: readonly Neighborhood[]; grid: GridIdentity } | null;

/**
 * The keys of the stations whose reported position lies inside a neighborhood. A station with no set position is judged
 * from its reported position like any other. With no neighborhood data nothing is inside. Computed once per snapshot or
 * data change, never per frame.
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
export function drawnKeys(keys: readonly string[], inside: ReadonlySet<string>, hoodsVisible: boolean, selectedKey: string | null): string[] {
  return keys.filter((key) => drawsValue({ hoodsVisible, insideNeighborhood: inside.has(key), selected: key === selectedKey }));
}
