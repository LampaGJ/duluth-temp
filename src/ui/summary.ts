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
  const reading = stillReadingNote(snapshot.sources);
  if (reading) parts.push(reading);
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

/** How many feeds of a partial snapshot have not answered yet (0 for a final snapshot). */
export function stillReadingCount(sources: readonly SourceReport[]): number {
  return sources.filter((s) => s.status === 'pending').length;
}

/** `still reading 2 feeds`, or null once every feed has answered. Keeps a partial count from being read as the full one. */
export function stillReadingNote(sources: readonly SourceReport[]): string | null {
  const n = stillReadingCount(sources);
  return n > 0 ? `still reading ${n} feed${n === 1 ? '' : 's'}` : null;
}

/** The readings table's caption. While feeds are still pending the count is "so far", so it is not read as the full one. */
export function tableCaption(rows: number, sources: readonly SourceReport[]): string {
  const reading = stillReadingNote(sources);
  return reading
    ? `${rows} station${rows === 1 ? '' : 's'} so far, ${reading}, coldest first. Click a row to select it.`
    : `${rows} stations, coldest first. Click a row to select it.`;
}

/** The count line of one row in the sources panel. A feed not answered yet says so instead of showing zeros. */
export function sourceCountsLine(src: Pick<SourceReport, 'status' | 'readings' | 'counts'>): string {
  if (src.status === 'pending') return 'Still reading this feed…';
  const c = src.counts;
  const line = `${src.readings.length} readings · ${c.withoutTemperature} without temperature · ${c.unreachable} unreachable · ${c.expired} expired`;
  // Only when some records were refused for their shape, so a healthy feed's line stays as it was.
  return c.refused ? `${line} · ${c.refused} refused (unexpected shape)` : line;
}

/** `5 sources · 2 still reading · 1 failed`. */
export function sourcesSummary(sources: readonly SourceReport[]): string {
  if (sources.length === 0) return 'No sources';
  const failed = sources.filter((s) => s.status === 'error').length;
  const reading = stillReadingCount(sources);
  const parts = [`${sources.length} source${sources.length === 1 ? '' : 's'}`];
  if (reading > 0) parts.push(`${reading} still reading`);
  if (failed > 0) parts.push(`${failed} failed`);
  return parts.join(' · ');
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
