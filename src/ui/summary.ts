import { STALE_AFTER_MIN, type PositionCounts, type Snapshot, type SourceReport, type Station, type WindCounts } from '../contract';
import { isDefaultPoint } from '../data/position';
import { formatTemp, type Unit } from './format';

/** The stations with a fresh, non-suspect air headline: the colour scale's input and the neighborhood averages'. */
export function airHeadlineStations<T extends Pick<Station, 'stale' | 'suspect' | 'headline'>>(stations: readonly T[]): T[] {
  return stations.filter((s) => !s.stale && !s.suspect && s.headline.kind === 'air');
}

/** Celsius values of the fresh, non-suspect air headlines: the colour scale's input. */
export function airHeadlinesC(stations: readonly Station[]): number[] {
  return airHeadlineStations(stations).map((s) => s.headline.tempC);
}

export interface LayerFilters {
  agency: boolean;
  citizen: boolean;
  water: boolean;
}

/** Stations that pass the layer checkboxes. Government and research count as agency. */
export function filterStations<T extends Pick<Station, 'operator' | 'headline'>>(stations: readonly T[], f: LayerFilters): T[] {
  return stations.filter((s) => {
    if (s.headline.kind === 'water') return f.water;
    return s.operator === 'citizen' ? f.citizen : f.agency;
  });
}

/** Where the summary puts a low or high that belongs to a station with no set position. */
const NO_SET_POSITION = 'at a station with no set position';

/**
 * `112 live readings · low 34° in Piedmont Heights · high 45° near Superior`. `placeOf` words where a station is (never its
 * name; see `placePhrase`); without it the station's name is used (`at Thompson Hill`).
 */
export function titleLine(snapshot: Snapshot, unit: Unit, placeOf?: (station: Station) => string): string {
  const live = snapshot.stations.filter((s) => !s.stale).length;
  const old = snapshot.stations.length - live;
  const parts = [`${live} live reading${live === 1 ? '' : 's'}`];
  if (old > 0) parts.push(`${old} older than ${STALE_AFTER_MIN} min`);
  const { summary } = snapshot;
  const whereOf = (key: string | null): string => {
    const st = snapshot.stations.find((s) => s.key === key);
    if (!st) return '';
    if (st.positionNotSet) return ` ${NO_SET_POSITION}`; // its position is a guess: never name a place for it
    return placeOf ? ` ${placeOf(st)}` : ` at ${st.name}`;
  };
  if (summary.minAirC !== null && summary.maxAirC !== null) {
    parts.push(`low ${formatTemp(summary.minAirC, unit)}${whereOf(summary.minAirStationKey)}`);
    parts.push(`high ${formatTemp(summary.maxAirC, unit)}${whereOf(summary.maxAirStationKey)}`);
  }
  return parts.join(' · ');
}

/** `5 sources · 1 failed`. */
export function sourcesSummary(sources: readonly SourceReport[]): string {
  if (sources.length === 0) return 'No sources';
  const failed = sources.filter((s) => s.status === 'error').length;
  const base = `${sources.length} source${sources.length === 1 ? '' : 's'}`;
  return failed > 0 ? `${base} · ${failed} failed` : base;
}

/** The short note in the readings table's name cell for a station with no set position. */
export const POSITION_SHORT_NOTE = 'position not set';

/** The sentence in the station detail for a station with no set position. */
export function positionNote(at: { lat: number; lon: number }): string {
  return isDefaultPoint(at.lat, at.lon)
    ? 'This station reports a default position (the centre of Duluth); where it really stands is not known.'
    : 'This station reports the same position as another station with a different name, so it is probably a default; where it really stands is not known.';
}

/** The sources panel's sentence about stations with no set position, or null when a feed has none. */
export function positionCountsSentence(counts: PositionCounts | undefined): string | null {
  const n = counts?.notSet ?? 0;
  if (n <= 0) return null;
  return n === 1
    ? '1 station reports a default position and is left out of neighborhood averages.'
    : `${n} stations report a default position and are left out of neighborhood averages.`;
}

/** The sources panel's wind line for one feed, in the style of its other counts. A zero is still explained. */
export function windCountsSentence(c: WindCounts): string {
  const who = c.reporting === 1 ? 'station reports' : 'stations report';
  return `Wind: ${c.reporting} ${who} it · ${c.absent} without a wind speed · ${c.badSpeed} with a speed that cannot be real · ${c.expired} too old`;
}
