// Iowa Environmental Mesonet: one `currents` request for every inventory station.
import type { Operator, Reading, SourceReport, Wind, WindCounts } from '../../contract';
import { describeError, fetchJson } from '../http';
import { getInventory } from '../stationInventory';
import { IemCurrentsSchema, IemRowSchema, IemWindSchema, type Inventory } from '../schemas';
import { fToC, toIsoUtc } from '../util';
import { checkWind, emptyWindCounts, knotsToMs } from '../wind';
import { attachWind, emptyCounts, errorReport, failureReport, gateRefusals, keepOrExpire, makeReading, newTally, okReport, tallyRecord } from './common';

export type IemStation = Inventory['iem'][number];

/** Stations run by someone other than an agency. Everything else in this feed is `government`. */
const OPERATOR_OVERRIDES: Readonly<Record<string, Operator>> = {
  PKBW3: 'research', // Lake Superior National Estuarine Research Reserve
};

const pairKey = (station: string, network: string) => `${station}|${network}`;

/**
 * Turn one `currents` response into a report.
 *
 * Only rows whose station AND network are in the inventory are used (a station id can exist in
 * another state's network). An RWIS row also yields a pavement reading from its first non-null
 * `tsf0`..`tsf3`. An inventory station with no valid row in the response counts as unreachable.
 * The source is an error when the envelope is wrong, when every row fails its schema (`gateRefusals`: the answer changed
 * shape; a row refused while others pass is counted in `refused`), or when no inventory station came back at all.
 * Wind (`sknt` knots, `drct` degrees, `gust` knots) is read from the same row, apart from the temperature,
 * and rides on the row's air reading.
 */
export function parseIem(json: unknown, inventory: readonly IemStation[], now: Date): SourceReport {
  const envelope = IemCurrentsSchema.safeParse(json);
  if (!envelope.success) return errorReport('iem', now, describeError(envelope.error), inventory.length);

  const wanted = new Map(inventory.map((s) => [pairKey(s.id, s.network), s]));
  const answered = new Set<string>();
  const counts = { ...emptyCounts(), stationsInArea: inventory.length };
  const windCounts = emptyWindCounts();
  const readings: Reading[] = [];
  const tally = newTally();

  for (const raw of envelope.data.data) {
    const parsed = IemRowSchema.safeParse(raw);
    tallyRecord(tally, parsed);
    if (!parsed.success) continue;
    const row = parsed.data;
    const key = pairKey(row.station, row.network);
    if (!wanted.has(key) || answered.has(key)) continue;
    answered.add(key);

    const base = {
      source: 'iem',
      network: row.network,
      stationId: row.station,
      name: row.name,
      lat: row.lat,
      lon: row.lon,
      stationElevM: null, // the IEM currents feed does not carry elevation
      operator: OPERATOR_OVERRIDES[row.station] ?? 'government',
      observedAt: toIsoUtc(row.utc_valid),
      sourceUrl: `https://mesonet.agron.iastate.edu/sites/site.php?station=${encodeURIComponent(row.station)}&network=${encodeURIComponent(row.network)}`,
    } as const;

    const found: Reading[] = [];
    let air: Reading | null = null;
    if (row.tmpf !== null) {
      air = makeReading({ ...base, kind: 'air', tempC: fToC(row.tmpf) });
      found.push(air);
    }
    if (row.network.endsWith('_RWIS')) {
      const pavementF = [row.tsf0, row.tsf1, row.tsf2, row.tsf3].find((t) => typeof t === 'number');
      if (pavementF !== undefined) found.push(makeReading({ ...base, kind: 'pavement', tempC: fToC(pavementF) }));
    }
    if (found.length === 0) counts.withoutTemperature += 1;
    let airKept: Reading | null = null;
    for (const reading of found) {
      const kept = keepOrExpire(reading, counts, readings, now);
      if (reading === air) airKept = kept;
    }
    attachWind(iemWind(raw, base.observedAt, now, windCounts), airKept, windCounts);
  }

  // Every row refused: the answer changed shape. Some refused: the count reaches the Sources panel.
  const broken = gateRefusals('iem', now, counts, tally, inventory.length);
  if (broken) return broken;
  if (answered.size === 0) {
    return errorReport('iem', now, `The response held none of the ${inventory.length} stations asked for.`, inventory.length);
  }
  counts.unreachable = inventory.length - answered.size;
  return okReport('iem', now, counts, readings, windCounts);
}

/** The checked wind of one row (knots to m/s), or null with the reason counted. A wind of the wrong shape counts as a bad speed. */
function iemWind(raw: unknown, observedAt: string, now: Date, windCounts: WindCounts): Wind | null {
  const parsed = IemWindSchema.safeParse(raw);
  if (!parsed.success) {
    windCounts.badSpeed += 1;
    return null;
  }
  const { sknt, drct, gust } = parsed.data;
  return checkWind(
    {
      speedMs: sknt === null || sknt === undefined ? null : knotsToMs(sknt),
      fromDeg: drct,
      gustMs: gust === null || gust === undefined ? null : knotsToMs(gust),
      observedAt,
    },
    now,
    windCounts,
  );
}

/** The one request: every inventory station id once (the updater's health pass asks the same address). */
export function iemUrl(stations: readonly IemStation[]): string {
  const url = new URL('https://mesonet.agron.iastate.edu/api/1/currents.json');
  for (const id of new Set(stations.map((s) => s.id))) url.searchParams.append('station', id);
  return url.href;
}

/** Read every inventory station in one request. Never rejects. */
export async function fetchIem(now: Date): Promise<SourceReport> {
  try {
    const stations = getInventory().iem;
    return parseIem(await fetchJson(iemUrl(stations)), stations, now);
  } catch (e) {
    return failureReport('iem', now, e);
  }
}
