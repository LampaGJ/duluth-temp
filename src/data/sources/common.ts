// Pieces every source normaliser shares: report construction, the expiry rule, reading ids.
import {
  EXPIRED_AFTER_MIN,
  type Reading,
  type SourceCounts,
  type SourceId,
  type SourceReport,
  type Wind,
  type WindCounts,
} from '../../contract';
import { describeError, sentence } from '../http';
import { canonicalStationKey } from '../keys';

export const SOURCE_META: Readonly<Record<SourceId, { label: string; homepage: string }>> = {
  nws: { label: 'National Weather Service', homepage: 'https://www.weather.gov/' },
  iem: { label: 'Iowa Environmental Mesonet', homepage: 'https://mesonet.agron.iastate.edu/' },
  ambient: { label: 'Ambient Weather Network', homepage: 'https://ambientweather.net/' },
  coops: { label: 'NOAA CO-OPS', homepage: 'https://tidesandcurrents.noaa.gov/' },
  usgs: { label: 'USGS Water Services', homepage: 'https://waterdata.usgs.gov/' },
};

/** How far in the future a timestamp may sit (clock skew) before it is treated as bad. */
const FUTURE_TOLERANCE_MIN = 10;

export const emptyCounts = (): SourceCounts => ({
  stationsInArea: 0,
  withoutTemperature: 0,
  unreachable: 0,
  expired: 0,
});

/** True when a reading is older than EXPIRED_AFTER_MIN at `now`, or stamped more than 10 minutes ahead of it. */
export function isExpired(observedAt: string, now: Date): boolean {
  const ageMin = (now.getTime() - new Date(observedAt).getTime()) / 60_000;
  return ageMin > EXPIRED_AFTER_MIN || ageMin < -FUTURE_TOLERANCE_MIN;
}

/** The stable id of a reading: `${source}:${stationId}:${kind}`. */
export function readingId(r: Pick<Reading, 'source' | 'stationId' | 'kind'>): string {
  return `${r.source}:${r.stationId}:${r.kind}`;
}

/** Build a Reading, deriving its id and its cross-source station key. */
export function makeReading(r: Omit<Reading, 'id' | 'stationKey'>): Reading {
  return { id: readingId(r), stationKey: canonicalStationKey(r.source, r.stationId), ...r };
}

/**
 * Add a reading to the report, or count it as expired when it is too old (or too far in the future).
 * Returns the reading when it was kept, else null.
 */
export function keepOrExpire(reading: Reading, counts: SourceCounts, readings: Reading[], now: Date): Reading | null {
  if (isExpired(reading.observedAt, now)) {
    counts.expired += 1;
    return null;
  }
  readings.push(reading);
  return reading;
}

/**
 * Put a checked wind on the air reading that carries it and count it `reporting`; when there is no reading to
 * carry it (the station had no temperature, or its temperature expired), count it `unattached` instead.
 * Does nothing for a null wind: `checkWind` has already counted why there is none.
 */
export function attachWind(wind: Wind | null, carrier: Reading | null, windCounts: WindCounts): void {
  if (wind === null) return;
  if (carrier === null) {
    windCounts.unattached += 1;
    return;
  }
  carrier.wind = wind;
  windCounts.reporting += 1;
}

export function okReport(
  source: SourceId,
  now: Date,
  counts: SourceCounts,
  readings: Reading[],
  windCounts?: WindCounts,
): SourceReport {
  const meta = SOURCE_META[source];
  return {
    source,
    label: meta.label,
    homepage: meta.homepage,
    status: 'ok',
    error: null,
    fetchedAt: now.toISOString(),
    counts,
    ...(windCounts ? { windCounts } : {}),
    readings,
  };
}

/** A failed source: one sentence of explanation and no readings. */
export function errorReport(source: SourceId, now: Date, error: string, stationsInArea = 0): SourceReport {
  const meta = SOURCE_META[source];
  return {
    source,
    label: meta.label,
    homepage: meta.homepage,
    status: 'error',
    error: sentence(error),
    fetchedAt: now.toISOString(),
    counts: { ...emptyCounts(), stationsInArea },
    readings: [],
  };
}

/** A source that has not answered yet (partial snapshots only): no readings, zero counts, no error. */
export function pendingReport(source: SourceId, now: Date): SourceReport {
  const meta = SOURCE_META[source];
  return {
    source,
    label: meta.label,
    homepage: meta.homepage,
    status: 'pending',
    error: null,
    fetchedAt: now.toISOString(),
    counts: emptyCounts(),
    readings: [],
  };
}

/** errorReport from a thrown value. */
export function failureReport(source: SourceId, now: Date, e: unknown, stationsInArea = 0): SourceReport {
  return errorReport(source, now, describeError(e), stationsInArea);
}
