// National Weather Service: one `observations/latest` request per inventory station.
import type { Operator, SourceReport } from '../../contract';
import { describeError, fetchOutcome, mapPool, type Outcome } from '../http';
import { getInventory } from '../stationInventory';
import type { Inventory } from '../schemas';
import { NwsObservationSchema } from '../schemas';
import { round2, toIsoUtc } from '../util';
import { emptyCounts, errorReport, failureReport, keepOrExpire, makeReading, okReport } from './common';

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
 * Turn the probes into a report. Position, name and elevation come from the inventory, because the
 * observation rounds them. A 404 or a failed request counts as unreachable; a null temperature counts
 * as without temperature. The source is an error only when no station returned a usable observation.
 */
export function parseNws(probes: readonly NwsProbe[], now: Date): SourceReport {
  const counts = { ...emptyCounts(), stationsInArea: probes.length };
  const readings: SourceReport['readings'] = [];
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
    if (!parsed.success) {
      counts.unreachable += 1;
      firstProblem ??= describeError(parsed.error);
      continue;
    }
    answered += 1;
    const { timestamp, temperature } = parsed.data.properties;
    if (temperature.value === null) {
      counts.withoutTemperature += 1;
      continue;
    }
    const { network, operator } = nwsNetwork(station.id, station.provider);
    keepOrExpire(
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
  }

  if (answered === 0) {
    return errorReport('nws', now, firstProblem ?? 'No station returned a recent observation.', probes.length);
  }
  return okReport('nws', now, counts, readings);
}

/** Read every inventory station's latest observation, six at a time. Never rejects. */
export async function fetchNws(now: Date): Promise<SourceReport> {
  try {
    const stations = getInventory().nws;
    const probes = await mapPool(stations, CONCURRENCY, async (station): Promise<NwsProbe> => ({
      station,
      outcome: await fetchOutcome(
        `https://api.weather.gov/stations/${encodeURIComponent(station.id)}/observations/latest`,
      ),
    }));
    return parseNws(probes, now);
  } catch (e) {
    return failureReport('nws', now, e);
  }
}
