// Iowa Environmental Mesonet: one `currents` request for every inventory station.
import type { Operator, Reading, SourceReport } from '../../contract';
import { describeError, fetchJson } from '../http';
import { getInventory } from '../stationInventory';
import { IemCurrentsSchema, IemRowSchema, type Inventory } from '../schemas';
import { fToC, toIsoUtc } from '../util';
import { emptyCounts, errorReport, failureReport, keepOrExpire, makeReading, okReport } from './common';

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
 * The source is an error when the envelope is wrong or no inventory station came back at all.
 */
export function parseIem(json: unknown, inventory: readonly IemStation[], now: Date): SourceReport {
  const envelope = IemCurrentsSchema.safeParse(json);
  if (!envelope.success) return errorReport('iem', now, describeError(envelope.error), inventory.length);

  const wanted = new Map(inventory.map((s) => [pairKey(s.id, s.network), s]));
  const answered = new Set<string>();
  const counts = { ...emptyCounts(), stationsInArea: inventory.length };
  const readings: Reading[] = [];
  let badRows = 0;
  let firstShapeProblem: string | null = null;

  for (const raw of envelope.data.data) {
    const parsed = IemRowSchema.safeParse(raw);
    if (!parsed.success) {
      badRows += 1;
      firstShapeProblem ??= describeError(parsed.error);
      continue;
    }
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
    if (row.tmpf !== null) found.push(makeReading({ ...base, kind: 'air', tempC: fToC(row.tmpf) }));
    if (row.network.endsWith('_RWIS')) {
      const pavementF = [row.tsf0, row.tsf1, row.tsf2, row.tsf3].find((t) => typeof t === 'number');
      if (pavementF !== undefined) found.push(makeReading({ ...base, kind: 'pavement', tempC: fToC(pavementF) }));
    }
    if (found.length === 0) counts.withoutTemperature += 1;
    for (const reading of found) keepOrExpire(reading, counts, readings, now);
  }

  if (answered.size === 0) {
    const why =
      badRows > 0 && badRows === envelope.data.data.length
        ? `None of the ${badRows} rows had the expected shape (${firstShapeProblem}).`
        : `The response held none of the ${inventory.length} stations asked for.`;
    return errorReport('iem', now, why, inventory.length);
  }
  counts.unreachable = inventory.length - answered.size;
  return okReport('iem', now, counts, readings);
}

/** Read every inventory station in one request. Never rejects. */
export async function fetchIem(now: Date): Promise<SourceReport> {
  try {
    const stations = getInventory().iem;
    const url = new URL('https://mesonet.agron.iastate.edu/api/1/currents.json');
    for (const id of new Set(stations.map((s) => s.id))) url.searchParams.append('station', id);
    return parseIem(await fetchJson(url.href), stations, now);
  } catch (e) {
    return failureReport('iem', now, e);
  }
}
