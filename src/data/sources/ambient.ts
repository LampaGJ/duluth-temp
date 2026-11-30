// Ambient Weather Network: one request for every public device inside the map box.
import { MAP_BOUNDS, OUTER_BOUNDS, type Bounds, type SourceReport, type Wind, type WindCounts } from '../../contract';
import { describeError, fetchJson } from '../http';
import { AmbientDeviceSchema, AmbientResponseSchema, AmbientWindSchema } from '../schemas';
import { cleanElevation, fToC, inBounds, inOuterDisc, toIsoUtc } from '../util';
import { checkWind, emptyWindCounts, mphToMs } from '../wind';
import {
  attachWind,
  emptyCounts,
  errorReport,
  failureReport,
  gateRefusals,
  keepOrExpire,
  makeReading,
  newTally,
  okReport,
  tallyRecord,
} from './common';

/**
 * Ambient's per-station dashboard page answers 404 for every public slug (checked 2026-11-28), so
 * readings link to the network's home page instead.
 */
const SOURCE_URL = 'https://ambientweather.net/';

/**
 * The one request: all public devices inside a box (the map bounds by default; OUTER_BOUNDS for the slower outer request).
 * `$`, `[` and `]` are percent-encoded by URLSearchParams.
 */
export function ambientUrl(box: Bounds = MAP_BOUNDS): string {
  const q = new URLSearchParams();
  q.set('$publicBox[0][0]', String(box.west));
  q.set('$publicBox[0][1]', String(box.south));
  q.set('$publicBox[1][0]', String(box.east));
  q.set('$publicBox[1][1]', String(box.north));
  q.set('$limit', '500');
  return `https://lightning.ambientweather.net/devices?${q.toString()}`;
}

/**
 * Turn the devices response into a report. A device with no temperature or no time counts as
 * without temperature; a device of the wrong shape counts as unreachable (it was in the map box,
 * but nothing usable came back) and is also counted in `refused`; when every device is refused the report is an error
 * (`gateRefusals`), because the answer no longer has the shape this page reads. The parse keeps only the allow-listed fields, so the MAC address
 * and street address never reach a reading. Wind (`windspeedmph`, `winddir`, `windgustmph`) is read apart from the
 * temperature, so a bad wind cannot drop it.
 */
export function parseAmbient(json: unknown, now: Date, keep: (lat: number, lon: number) => boolean = inBounds): SourceReport {
  const envelope = AmbientResponseSchema.safeParse(json);
  if (!envelope.success) return errorReport('ambient', now, describeError(envelope.error));

  const counts = emptyCounts();
  const windCounts = emptyWindCounts();
  const readings: SourceReport['readings'] = [];
  const tally = newTally();

  for (const raw of envelope.data.data) {
    const parsed = AmbientDeviceSchema.safeParse(raw);
    tallyRecord(tally, parsed);
    if (!parsed.success) {
      counts.stationsInArea += 1;
      counts.unreachable += 1;
      continue;
    }
    const device = parsed.data;
    const { lat, lon } = device.info.coords.coords;
    if (!keep(lat, lon)) continue;
    counts.stationsInArea += 1;

    const { tempf, dateutc } = device.lastData;
    const wind = ambientWind(raw, dateutc, now, windCounts);
    if (tempf === undefined || dateutc === undefined) {
      counts.withoutTemperature += 1;
      attachWind(wind, null, windCounts);
      continue;
    }
    const kept = keepOrExpire(
      makeReading({
        source: 'ambient',
        network: 'Ambient Weather Network',
        stationId: device._id,
        name: device.info.name.trim() || 'Ambient Weather station',
        lat,
        lon,
        stationElevM: cleanElevation(device.info.coords.elevation),
        kind: 'air',
        operator: 'citizen',
        tempC: fToC(tempf),
        observedAt: toIsoUtc(dateutc),
        sourceUrl: SOURCE_URL,
      }),
      counts,
      readings,
      now,
    );
    attachWind(wind, kept, windCounts);
  }
  // Every device refused: the answer changed shape, which must not read as an area with no stations.
  const broken = gateRefusals('ambient', now, counts, tally, counts.stationsInArea);
  if (broken) return broken;
  return okReport('ambient', now, counts, readings, windCounts);
}

/**
 * The checked wind of one device (mph to m/s), or null with the reason counted. It is stamped with the device's
 * `dateutc`; a device with no time has no wind we can date, so it counts as absent.
 */
function ambientWind(raw: unknown, dateutc: number | undefined, now: Date, windCounts: WindCounts): Wind | null {
  const parsed = AmbientWindSchema.safeParse(raw);
  if (!parsed.success) {
    windCounts.badSpeed += 1;
    return null;
  }
  const { windspeedmph, winddir, windgustmph } = parsed.data.lastData ?? {};
  if (dateutc === undefined) {
    windCounts.absent += 1;
    return null;
  }
  return checkWind(
    {
      speedMs: windspeedmph === null || windspeedmph === undefined ? null : mphToMs(windspeedmph),
      fromDeg: winddir,
      gustMs: windgustmph === null || windgustmph === undefined ? null : mphToMs(windgustmph),
      observedAt: toIsoUtc(dateutc),
    },
    now,
    windCounts,
  );
}

/** Read the public devices in one request. Never rejects. */
export async function fetchAmbient(now: Date): Promise<SourceReport> {
  try {
    return parseAmbient(await fetchJson(ambientUrl()), now);
  } catch (e) {
    return failureReport('ambient', now, e);
  }
}

/** Outside the inner map and inside the outer disc (OUTER_DISC): the devices only the outer request contributes. */
const outerOnly = (lat: number, lon: number) => inOuterDisc(lat, lon) && !inBounds(lat, lon);

/** The outer response as a report of the devices outside the inner map (the inner request keeps those inside). */
export function parseAmbientOuter(json: unknown, now: Date): SourceReport {
  return parseAmbient(json, now, outerOnly);
}

/**
 * Read the public devices of the outer box in one request (about 1 MB, so the caller asks for it on a slower timer than the
 * inner box; see AMBIENT_OUTER_EVERY_MS in src/data/snapshot.ts). Never rejects.
 */
export async function fetchAmbientOuter(now: Date): Promise<SourceReport> {
  try {
    return parseAmbientOuter(await fetchJson(ambientUrl(OUTER_BOUNDS)), now);
  } catch (e) {
    return failureReport('ambient', now, e);
  }
}
