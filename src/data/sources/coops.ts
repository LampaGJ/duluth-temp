// NOAA CO-OPS: air and water temperature from harbor gauges, one request per gauge and product.
import type { Reading, SourceReport, Wind, WindCounts } from '../../contract';
import { describeError, fetchOutcome, mapPool, sentence, type Outcome } from '../http';
import { CoopsResponseSchema, CoopsWindResponseSchema } from '../schemas';
import { round2, toIsoUtc } from '../util';
import { checkWind, emptyWindCounts } from '../wind';
import { attachWind, emptyCounts, errorReport, failureReport, gateRefusals, keepOrExpire, makeReading, newTally, okReport, tallyRecord } from './common';

/**
 * The gauges to read. Add a gauge here (and an alias in src/data/keys.ts if NWS knows it by another id).
 * `hasWind` is true for a gauge with an anemometer: it gets one extra request for the `wind` product. Duluth
 * 9099064 answered the wind product on 2026-11-28; a gauge without the sensor answers an error envelope.
 */
export const COOPS_STATIONS = [{ id: '9099064', hasWind: true }] as const;

export type CoopsStation = (typeof COOPS_STATIONS)[number];
export type CoopsProduct = 'air' | 'water' | 'wind';

export interface CoopsProbe {
  station: CoopsStation;
  product: CoopsProduct;
  outcome: Outcome;
}

const PRODUCT_NAME: Record<CoopsProduct, string> = { air: 'air_temperature', water: 'water_temperature', wind: 'wind' };

export function coopsUrl(stationId: string, product: CoopsProduct): string {
  return (
    'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?date=latest' +
    `&station=${encodeURIComponent(stationId)}&product=${PRODUCT_NAME[product]}` +
    '&units=metric&time_zone=gmt&format=json&application=duluth-temp-map'
  );
}

/** CO-OPS sends numbers as text; blank or missing is "not reported" (null), anything else that is not a number is NaN. */
const textNumber = (v: string | undefined): number | null => (v === undefined || v.trim() === '' ? null : Number(v));

/**
 * The checked wind from the wind product's latest row (metric units: m/s and degrees), or null with the reason
 * counted. A failed request, an error envelope or an empty answer counts as absent; a wrong shape as a bad speed.
 */
function coopsWind(outcome: Outcome, now: Date, windCounts: WindCounts): Wind | null {
  if (outcome.kind !== 'ok') {
    windCounts.absent += 1;
    return null;
  }
  const parsed = CoopsWindResponseSchema.safeParse(outcome.json);
  if (!parsed.success) {
    windCounts.badSpeed += 1;
    return null;
  }
  const body = parsed.data;
  const latest = 'error' in body ? undefined : body.data.at(-1);
  if (latest === undefined) {
    windCounts.absent += 1;
    return null;
  }
  return checkWind(
    {
      speedMs: textNumber(latest.s),
      fromDeg: textNumber(latest.d),
      gustMs: textNumber(latest.g),
      observedAt: toIsoUtc(`${latest.t.replace(' ', 'T')}:00Z`),
    },
    now,
    windCounts,
  );
}

/**
 * Turn the per-product responses into a report. A request that failed, answered with an error
 * envelope or had the wrong shape is a failure; if every request failed the source is an error
 * (the first failure is the explanation); one whose every answer had the wrong shape says so (`gateRefusals`), and a
 * refused answer beside an answered one is counted in `refused`. A gauge that answered with an empty value counts as
 * without temperature; a gauge with only failures counts as unreachable. A `wind` probe never makes the source
 * fail: it adds a wind to the gauge's air reading, or is counted in `windCounts` (see `coopsWind`).
 */
export function parseCoops(probes: readonly CoopsProbe[], now: Date): SourceReport {
  const counts = { ...emptyCounts(), stationsInArea: COOPS_STATIONS.length };
  const windCounts = emptyWindCounts();
  const readings: Reading[] = [];
  const tally = newTally();
  let firstFailure: string | null = null;
  let anyAnswered = false;

  for (const station of COOPS_STATIONS) {
    let emitted = 0;
    let sawEmptyValue = false;
    let airKept: Reading | null = null;
    const windProbe = probes.find((p) => p.station.id === station.id && p.product === 'wind');
    const wind = windProbe ? coopsWind(windProbe.outcome, now, windCounts) : null;
    for (const probe of probes) {
      if (probe.station.id !== station.id || probe.product === 'wind') continue;
      const { outcome } = probe;
      if (outcome.kind !== 'ok') {
        firstFailure ??= outcome.kind === 'failed' ? outcome.error : 'The service had nothing for this gauge.';
        continue;
      }
      const parsed = CoopsResponseSchema.safeParse(outcome.json);
      tallyRecord(tally, parsed);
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
      const kept = keepOrExpire(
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
      if (probe.product === 'air') airKept = kept;
    }
    attachWind(wind, airKept, windCounts);
    if (emitted === 0) {
      if (sawEmptyValue) counts.withoutTemperature += 1;
      else counts.unreachable += 1;
    }
  }

  // Every product answer that arrived was refused: the answer changed shape. Some refused: the count reaches the Sources panel.
  const broken = gateRefusals('coops', now, counts, tally, COOPS_STATIONS.length);
  if (broken) return broken;
  if (!anyAnswered) {
    return errorReport('coops', now, firstFailure ?? 'No gauge answered.', COOPS_STATIONS.length);
  }
  return okReport('coops', now, counts, readings, windCounts);
}

/** Read every gauge's air and water temperature, and the wind of each gauge with a wind sensor. Never rejects. */
export async function fetchCoops(now: Date): Promise<SourceReport> {
  try {
    const jobs = COOPS_STATIONS.flatMap((station) =>
      (station.hasWind ? (['air', 'water', 'wind'] as const) : (['air', 'water'] as const)).map((product) => ({
        station,
        product,
      })),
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
