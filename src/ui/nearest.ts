import { bearingDeg, compassPoint, haversineKm } from '../geo';

export interface NearestCandidate {
  key: string;
  lat: number;
  lon: number;
  stale: boolean;
  suspect: boolean;
  headline: { kind: string };
}

export interface NearestResult<T extends NearestCandidate> {
  station: T;
  km: number;
  bearing: number;
  compass: string;
}

/**
 * The `count` closest stations with a fresh, non-suspect air headline.
 * Ties break on key so the order is stable.
 */
export function nearestStations<T extends NearestCandidate>(
  point: { lat: number; lon: number },
  stations: readonly T[],
  count = 3,
): NearestResult<T>[] {
  return stations
    .filter((s) => !s.stale && !s.suspect && s.headline.kind === 'air')
    .map((station) => {
      const bearing = bearingDeg(point.lat, point.lon, station.lat, station.lon);
      return {
        station,
        km: haversineKm(point.lat, point.lon, station.lat, station.lon),
        bearing,
        compass: compassPoint(bearing),
      };
    })
    .sort((a, b) => a.km - b.km || (a.station.key < b.station.key ? -1 : a.station.key > b.station.key ? 1 : 0))
    .slice(0, count);
}
