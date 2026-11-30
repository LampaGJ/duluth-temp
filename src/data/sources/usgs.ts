// USGS Water Services: water (00010) and air (00020) temperature from active gauges in the map box.
import { MAP_BOUNDS, type ReadingKind, type SourceReport } from '../../contract';
import { describeError, fetchJson } from '../http';
import { UsgsResponseSchema, UsgsTimeSeriesSchema } from '../schemas';
import { emptyCounts, errorReport, failureReport, gateRefusals, keepOrExpire, makeReading, newTally, okReport, tallyRecord } from './common';
import { round2, toIsoUtc } from '../util';

/** USGS parameter codes this site reads. */
const KIND_BY_PARAMETER: Readonly<Record<string, ReadingKind>> = {
  '00010': 'water',
  '00020': 'air',
};

/** The one request. The bounding box values carry at most six decimals, as the service requires. */
export function usgsUrl(): string {
  const { west, south, east, north } = MAP_BOUNDS;
  return (
    `https://waterservices.usgs.gov/nwis/iv/?format=json&bBox=${west},${south},${east},${north}` +
    '&parameterCd=00010,00020&siteStatus=active'
  );
}

/**
 * Turn the WaterML-JSON response into a report. The last value of each series is the reading. A
 * site whose series all hold the no-data marker (or nothing) counts as without temperature; a
 * series of the wrong shape counts as unreachable and as refused. An empty `timeSeries` list is a real answer
 * (no active gauges), not an error; a list in which every series is refused is an error (`gateRefusals`).
 */
export function parseUsgs(json: unknown, now: Date): SourceReport {
  const envelope = UsgsResponseSchema.safeParse(json);
  if (!envelope.success) return errorReport('usgs', now, describeError(envelope.error));

  const counts = emptyCounts();
  const readings: SourceReport['readings'] = [];
  const hadValue = new Map<string, boolean>(); // site code -> any series carried a real value

  const tally = newTally();

  for (const raw of envelope.data.value.timeSeries) {
    const parsed = UsgsTimeSeriesSchema.safeParse(raw);
    tallyRecord(tally, parsed);
    if (!parsed.success) {
      counts.unreachable += 1;
      continue;
    }
    const ts = parsed.data;
    const code = ts.sourceInfo.siteCode[0]!.value;
    if (!hadValue.has(code)) hadValue.set(code, false);
    const kind = KIND_BY_PARAMETER[ts.variable.variableCode[0]!.value];
    if (kind === undefined) continue; // a parameter we did not ask for

    const last = ts.values[0]!.value.at(-1);
    const value = last === undefined || last.value.trim() === '' ? Number.NaN : Number(last.value);
    if (last === undefined || !Number.isFinite(value) || value === ts.variable.noDataValue) continue;

    hadValue.set(code, true);
    const { latitude, longitude } = ts.sourceInfo.geoLocation.geogLocation;
    keepOrExpire(
      makeReading({
        source: 'usgs',
        network: 'USGS NWIS',
        stationId: code,
        name: ts.sourceInfo.siteName,
        lat: latitude,
        lon: longitude,
        stationElevM: null,
        kind,
        operator: 'government',
        tempC: round2(value),
        observedAt: toIsoUtc(last.dateTime),
        sourceUrl: `https://waterdata.usgs.gov/monitoring-location/USGS-${encodeURIComponent(code)}/`,
      }),
      counts,
      readings,
      now,
    );
  }

  counts.stationsInArea = hadValue.size;
  for (const had of hadValue.values()) if (!had) counts.withoutTemperature += 1;
  // Every series refused: the answer changed shape, which must not read as "no active gauges".
  const broken = gateRefusals('usgs', now, counts, tally);
  if (broken) return broken;
  return okReport('usgs', now, counts, readings);
}

/** Read the gauges in one request. Never rejects. */
export async function fetchUsgs(now: Date): Promise<SourceReport> {
  try {
    return parseUsgs(await fetchJson(usgsUrl()), now);
  } catch (e) {
    return failureReport('usgs', now, e);
  }
}
