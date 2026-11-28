// NOAA CO-OPS: air and water temperature from harbor gauges, one request per gauge and product.
import type { Reading, SourceReport } from '../../contract';
import { describeError, fetchOutcome, mapPool, sentence, type Outcome } from '../http';
import { CoopsResponseSchema } from '../schemas';
import { round2, toIsoUtc } from '../util';
import { emptyCounts, errorReport, failureReport, keepOrExpire, makeReading, okReport } from './common';

/** The gauges to read. Add a gauge here (and an alias in src/data/keys.ts if NWS knows it by another id). */
export const COOPS_STATIONS = [{ id: '9099064' }] as const;

export type CoopsStation = (typeof COOPS_STATIONS)[number];
export type CoopsProduct = 'air' | 'water';

export interface CoopsProbe {
  station: CoopsStation;
  product: CoopsProduct;
  outcome: Outcome;
}

const PRODUCT_NAME: Record<CoopsProduct, string> = { air: 'air_temperature', water: 'water_temperature' };

export function coopsUrl(stationId: string, product: CoopsProduct): string {
  return (
    'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?date=latest' +
    `&station=${encodeURIComponent(stationId)}&product=${PRODUCT_NAME[product]}` +
    '&units=metric&time_zone=gmt&format=json&application=duluth-temp-map'
  );
}

/**
 * Turn the per-product responses into a report. A request that failed, answered with an error
 * envelope or had the wrong shape is a failure; if every request failed the source is an error
 * (the first failure is the explanation). A gauge that answered with an empty value counts as
 * without temperature; a gauge with only failures counts as unreachable.
 */
export function parseCoops(probes: readonly CoopsProbe[], now: Date): SourceReport {
  const counts = { ...emptyCounts(), stationsInArea: COOPS_STATIONS.length };
  const readings: Reading[] = [];
  let firstFailure: string | null = null;
  let anyAnswered = false;

  for (const station of COOPS_STATIONS) {
    let emitted = 0;
    let sawEmptyValue = false;
    for (const probe of probes) {
      if (probe.station.id !== station.id) continue;
      const { outcome } = probe;
      if (outcome.kind !== 'ok') {
        firstFailure ??= outcome.kind === 'failed' ? outcome.error : 'The service had nothing for this gauge.';
        continue;
      }
      const parsed = CoopsResponseSchema.safeParse(outcome.json);
      if (!parsed.success) {
        firstFailure ??= describeError(parsed.error);
        continue;
      }
      const body = parsed.data;
      if ('error' in body) {
        firstFailure ??= sentence(body.error.message);
        continue;
      }
      anyAnswered = true;
      const latest = body.data.at(-1);
      const value = latest === undefined ? Number.NaN : latest.v.trim() === '' ? Number.NaN : Number(latest.v);
      if (latest === undefined || !Number.isFinite(value)) {
        sawEmptyValue = true;
        continue;
      }
      emitted += 1;
      keepOrExpire(
        makeReading({
          source: 'coops',
          network: 'NOAA CO-OPS',
          stationId: station.id,
          name: body.metadata.name,
          lat: body.metadata.lat,
          lon: body.metadata.lon,
          stationElevM: null,
          kind: probe.product,
          operator: 'government',
          tempC: round2(value),
          observedAt: toIsoUtc(`${latest.t.replace(' ', 'T')}:00Z`),
          sourceUrl: `https://tidesandcurrents.noaa.gov/stationhome.html?id=${encodeURIComponent(station.id)}`,
        }),
        counts,
        readings,
        now,
      );
    }
    if (emitted === 0) {
      if (sawEmptyValue) counts.withoutTemperature += 1;
      else counts.unreachable += 1;
    }
  }

  if (!anyAnswered) {
    return errorReport('coops', now, firstFailure ?? 'No gauge answered.', COOPS_STATIONS.length);
  }
  return okReport('coops', now, counts, readings);
}

/** Read every gauge's air and water temperature. Never rejects. */
export async function fetchCoops(now: Date): Promise<SourceReport> {
  try {
    const jobs = COOPS_STATIONS.flatMap((station) =>
      (['air', 'water'] as const).map((product) => ({ station, product })),
    );
    const probes = await mapPool(jobs, 6, async (job): Promise<CoopsProbe> => ({
      ...job,
      // CO-OPS sends its error envelope with HTTP 400, and the envelope is the explanation we want.
      outcome: await fetchOutcome(coopsUrl(job.station.id, job.product), { jsonOnStatuses: [400] }),
    }));
    return parseCoops(probes, now);
  } catch (e) {
    return failureReport('coops', now, e, COOPS_STATIONS.length);
  }
}
