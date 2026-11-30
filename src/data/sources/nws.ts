// National Weather Service: one `observations/latest` request per inventory station.
import type { Operator, SourceReport, Wind, WindCounts } from '../../contract';
import { fetchOutcome, mapPool, type Outcome } from '../http';
import { getInventory } from '../stationInventory';
import type { Inventory } from '../schemas';
import { NWS_DIRECTION_UNIT, NwsObservationSchema, NwsWindSchema } from '../schemas';
import { round2, toIsoUtc } from '../util';
import { checkWind, emptyWindCounts, nwsQuantityToMs } from '../wind';
import { attachWind, emptyCounts, errorReport, failureReport, gateRefusals, keepOrExpire, makeReading, newTally, okReport, tallyRecord } from './common';

export type NwsStation = Inventory['nws'][number];

/** One inventory station and what its request came to. */
export interface NwsProbe {
  station: NwsStation;
  outcome: Outcome;
}

/** At most this many station requests run at once. */
const CONCURRENCY = 6;

/**
 * Network and operator for an NWS station, from its provider and id.
 * Provider `APRSWXNET` is a citizen CWOP station. Otherwise a 4-character `K???` id is an airport
 * ASOS/AWOS and `MN###` is a MnDOT road sensor. Any other station is named after its provider.
 */
export function nwsNetwork(id: string, provider: string): { network: string; operator: Operator } {
  if (provider === 'APRSWXNET') return { network: 'CWOP/APRS', operator: 'citizen' };
  if (/^K[A-Z0-9]{3}$/.test(id)) return { network: 'ASOS/AWOS', operator: 'government' };
  if (/^MN\d{3}$/.test(id)) return { network: 'MnDOT RWIS', operator: 'government' };
  return { network: provider || 'NWS/MADIS', operator: 'government' };
}

/**
 * The checked wind of one observation, or null with the reason counted. The wind is parsed apart from the
 * temperature, so a wind of the wrong shape counts as a bad speed and the temperature is untouched.
 */
function nwsWind(json: unknown, observedAt: string, now: Date, windCounts: WindCounts): Wind | null {
  const parsed = NwsWindSchema.safeParse(json);
  if (!parsed.success) {
    windCounts.badSpeed += 1;
    return null;
  }
  const { windSpeed, windDirection, windGust } = parsed.data.properties;
  const direction =
    windDirection === null || windDirection === undefined || windDirection.value === null
      ? null
      : windDirection.unitCode === NWS_DIRECTION_UNIT
        ? windDirection.value
        : Number.NaN;
  return checkWind(
    { speedMs: nwsQuantityToMs(windSpeed), fromDeg: direction, gustMs: nwsQuantityToMs(windGust), observedAt },
    now,
    windCounts,
  );
}

/**
 * Turn the probes into a report. Position, name and elevation come from the inventory, because the
 * observation rounds them. A 404 or a failed request counts as unreachable; a null temperature counts
 * as without temperature. The source is an error when no station returned a usable observation, and, with a message that
 * says the shape changed, when every body that did arrive failed its schema (`gateRefusals`: the 404s are not records).
 */
export function parseNws(probes: readonly NwsProbe[], now: Date): SourceReport {
  const counts = { ...emptyCounts(), stationsInArea: probes.length };
  const windCounts = emptyWindCounts();
  const readings: SourceReport['readings'] = [];
  const tally = newTally();
  let answered = 0;
  let firstProblem: string | null = null;

  for (const { station, outcome } of probes) {
    if (outcome.kind === 'missing') {
      counts.unreachable += 1;
      continue;
    }
    if (outcome.kind === 'failed') {
      counts.unreachable += 1;
      firstProblem ??= outcome.error;
      continue;
    }
    const parsed = NwsObservationSchema.safeParse(outcome.json);
    tallyRecord(tally, parsed);
    if (!parsed.success) {
      counts.unreachable += 1;
      continue;
    }
    answered += 1;
    const { timestamp, temperature } = parsed.data.properties;
    const wind = nwsWind(outcome.json, toIsoUtc(timestamp), now, windCounts);
    if (temperature.value === null) {
      counts.withoutTemperature += 1;
      attachWind(wind, null, windCounts);
      continue;
    }
    const { network, operator } = nwsNetwork(station.id, station.provider);
    const kept = keepOrExpire(
      makeReading({
        source: 'nws',
        network,
        stationId: station.id,
        name: station.name,
        lat: station.lat,
        lon: station.lon,
        stationElevM: station.elevM,
        kind: 'air',
        operator,
        tempC: round2(temperature.value),
        observedAt: toIsoUtc(timestamp),
        sourceUrl: `https://www.weather.gov/wrh/timeseries?site=${encodeURIComponent(station.id)}`,
      }),
      counts,
      readings,
      now,
    );
    attachWind(wind, kept, windCounts);
  }

  // A record here is an answer that arrived with a body (a 404 or a failed request is not one). When every body that arrived
  // was refused the answer changed shape; when only some were, the count reaches the Sources panel.
  const broken = gateRefusals('nws', now, counts, tally, probes.length);
  if (broken) return broken;
  if (answered === 0) {
    return errorReport('nws', now, firstProblem ?? 'No station returned a recent observation.', probes.length);
  }
  return okReport('nws', now, counts, readings, windCounts);
}

/** The request for one station's latest observation (the updater's health pass asks the same address). */
export function nwsObservationUrl(stationId: string): string {
  return `https://api.weather.gov/stations/${encodeURIComponent(stationId)}/observations/latest`;
}

/** Read every inventory station's latest observation, six at a time. Never rejects. */
export async function fetchNws(now: Date): Promise<SourceReport> {
  try {
    const stations = getInventory().nws;
    const probes = await mapPool(stations, CONCURRENCY, async (station): Promise<NwsProbe> => ({
      station,
      outcome: await fetchOutcome(nwsObservationUrl(station.id)),
    }));
    return parseNws(probes, now);
  } catch (e) {
    return failureReport('nws', now, e);
  }
}
