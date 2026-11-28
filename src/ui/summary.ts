import { STALE_AFTER_MIN, type Snapshot, type SourceReport, type Station } from '../contract';
import { formatClock, formatTemp, type Unit } from './format';

/** Celsius values of the fresh, non-suspect air headlines: the colour scale's input. */
export function airHeadlinesC(stations: readonly Station[]): number[] {
  return stations.filter((s) => !s.stale && !s.suspect && s.headline.kind === 'air').map((s) => s.headline.tempC);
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

/** `112 live readings · low 34° at Thompson Hill · high 45° at Park Point`. */
export function titleLine(snapshot: Snapshot, unit: Unit): string {
  const live = snapshot.stations.filter((s) => !s.stale).length;
  const old = snapshot.stations.length - live;
  const parts = [`${live} live reading${live === 1 ? '' : 's'}`];
  if (old > 0) parts.push(`${old} older than ${STALE_AFTER_MIN} min`);
  const { summary } = snapshot;
  const nameOf = (key: string | null) => snapshot.stations.find((s) => s.key === key)?.name;
  if (summary.minAirC !== null && summary.maxAirC !== null) {
    const lowName = nameOf(summary.minAirStationKey);
    const highName = nameOf(summary.maxAirStationKey);
    parts.push(`low ${formatTemp(summary.minAirC, unit)}${lowName ? ` at ${lowName}` : ''}`);
    parts.push(`high ${formatTemp(summary.maxAirC, unit)}${highName ? ` at ${highName}` : ''}`);
  }
  return parts.join(' · ');
}

/**
 * The one-line bar summary: `42° to 51° · 128 live · 12:47 PM`. The air range comes first because
 * a narrow bar cuts the line off at its end. `null` means no snapshot has arrived.
 */
export function compactLine(snapshot: Snapshot | null, unit: Unit): string {
  if (!snapshot) return 'No readings yet';
  const live = snapshot.stations.filter((s) => !s.stale).length;
  const old = snapshot.stations.length - live;
  const parts: string[] = [];
  const { minAirC, maxAirC } = snapshot.summary;
  if (minAirC !== null && maxAirC !== null) {
    const low = formatTemp(minAirC, unit);
    const high = formatTemp(maxAirC, unit);
    parts.push(low === high ? low : `${low} to ${high}`);
  }
  parts.push(`${live} live`);
  if (old > 0) parts.push(`${old} older`);
  parts.push(formatClock(snapshot.generatedAt, false));
  return parts.join(' · ');
}

/** `5 sources · 1 failed`. */
export function sourcesSummary(sources: readonly SourceReport[]): string {
  if (sources.length === 0) return 'No sources';
  const failed = sources.filter((s) => s.status === 'error').length;
  const base = `${sources.length} source${sources.length === 1 ? '' : 's'}`;
  return failed > 0 ? `${base} · ${failed} failed` : base;
}
