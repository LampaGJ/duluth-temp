/**
 * The temperature of an area with no station inside it, estimated from the stations round it. The rule is the maintainer's:
 * stations are ranked by the shared nearness cost (`locateCost`: 100 m of height counts like 2 km of ground), the nearest
 * `ESTIMATE_NEAREST_COUNT` are averaged, each weighing 1 / cost squared with the cost floored at `ESTIMATE_MIN_COST_M` so one very
 * close station cannot swamp the rest. There is no distance cut-off: with one station reporting, every area gets a value.
 * Pure: the caller supplies the heights (the map's own terrain, the same surface for the area and every station).
 */

import { locateCost } from '../data/nearness';
import { haversineKm } from '../geo';

/** How many of the nearest stations an estimate averages. */
export const ESTIMATE_NEAREST_COUNT = 4;
/** A station's cost counts as at least this much in the weights, metres, so one very close station cannot swamp the rest. */
export const ESTIMATE_MIN_COST_M = 500;

/** A station as the estimate reads it: where it is, its terrain height and its reading. */
export interface EstimateStation {
  key: string;
  lon: number;
  lat: number;
  /** The map terrain's height at the station, metres. */
  elevationM: number;
  tempC: number;
}

/** An area as the estimate reads it: its reference point (the label anchor) with the terrain height there, and any measured mean. */
export interface AreaPoint<K extends string | number = number> {
  id: K;
  lon: number;
  lat: number;
  /** The map terrain's height at the point, metres; null when unknown, which leaves the area without an estimate. */
  elevationM: number | null;
  /** The mean of the stations inside the area, when there are any; the area then stays as it is. */
  measuredC?: number | null;
  /** How many stations are inside the area. */
  measuredCount?: number;
}

/** One station an estimate used, with what made it count. */
export interface EstimateUse {
  key: string;
  tempC: number;
  /** Horizontal distance from the area's point, metres. */
  horizontalM: number;
  /** Station height minus the area's, metres. */
  elevDiffM: number;
  /** `locateCost` of the two differences, metres. */
  cost: number;
  /** Its share of the estimate, 0..1 (the shares add to 1). */
  share: number;
}

export type AreaSource = 'measured' | 'estimate' | 'none';

export interface AreaTemp<K extends string | number = number> {
  id: K;
  /** The area's temperature, or null for `none`. */
  meanC: number | null;
  /** `measured`: stations inside; `estimate`: made from nearby stations; `none`: no station reports. */
  source: AreaSource;
  /** Stations used: those inside for `measured`, the nearest ones for `estimate`, 0 for `none`. */
  count: number;
  /** The stations an estimate used, nearest first; empty unless `source` is `estimate`. */
  used: EstimateUse[];
}

const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * One value per area, in the order given. An area with a measured mean keeps it (`source` measured). An area without one takes
 * the weighted mean of its nearest stations (`source` estimate), which never lies outside the range of the stations it used.
 * Ties on cost go to the station key, so the input order never changes the answer. With no station, or an area whose height is
 * unknown, the area has no value (`source` none).
 */
export function estimateAreaTemps<K extends string | number>(areas: readonly AreaPoint<K>[], stations: readonly EstimateStation[]): AreaTemp<K>[] {
  return areas.map((area) => {
    if (area.measuredC !== undefined && area.measuredC !== null) {
      return { id: area.id, meanC: area.measuredC, source: 'measured', count: area.measuredCount ?? 0, used: [] };
    }
    const none: AreaTemp<K> = { id: area.id, meanC: null, source: 'none', count: 0, used: [] };
    if (area.elevationM === null) return none;
    const reaches = stations
      .filter((s) => Number.isFinite(s.tempC) && Number.isFinite(s.elevationM))
      .map((s) => {
        const horizontalM = haversineKm(area.lat, area.lon, s.lat, s.lon) * 1000;
        const elevDiffM = s.elevationM - (area.elevationM as number);
        return { s, horizontalM, elevDiffM, cost: locateCost(horizontalM, elevDiffM) };
      })
      .sort((a, b) => a.cost - b.cost || byKey(a.s.key, b.s.key))
      .slice(0, ESTIMATE_NEAREST_COUNT);
    if (reaches.length === 0) return none;
    const weights = reaches.map((r) => 1 / Math.max(r.cost, ESTIMATE_MIN_COST_M) ** 2);
    const total = weights.reduce((a, b) => a + b, 0);
    const temps = reaches.map((r) => r.s.tempC);
    let mean = reaches.reduce((sum, r, i) => sum + r.s.tempC * (weights[i] as number), 0) / total;
    // A weighted mean is inside the range in exact arithmetic; rounding must not move it out.
    mean = Math.min(Math.max(mean, Math.min(...temps)), Math.max(...temps));
    const used = reaches.map((r, i) => ({
      key: r.s.key,
      tempC: r.s.tempC,
      horizontalM: r.horizontalM,
      elevDiffM: r.elevDiffM,
      cost: r.cost,
      share: (weights[i] as number) / total,
    }));
    return { id: area.id, meanC: mean, source: 'estimate', count: used.length, used };
  });
}
