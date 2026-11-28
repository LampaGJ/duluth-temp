// Ambient Weather Network: one request for every public device inside the map box.
import { MAP_BOUNDS, type SourceReport } from '../../contract';
import { describeError, fetchJson } from '../http';
import { AmbientDeviceSchema, AmbientResponseSchema } from '../schemas';
import { cleanElevation, fToC, inBounds, toIsoUtc } from '../util';
import { emptyCounts, errorReport, failureReport, keepOrExpire, makeReading, okReport } from './common';

/**
 * Ambient's per-station dashboard page answers 404 for every public slug (checked 2026-11-28), so
 * readings link to the network's home page instead.
 */
const SOURCE_URL = 'https://ambientweather.net/';

/** The one request: all public devices inside the map bounds. `$`, `[` and `]` are percent-encoded by URLSearchParams. */
export function ambientUrl(): string {
  const q = new URLSearchParams();
  q.set('$publicBox[0][0]', String(MAP_BOUNDS.west));
  q.set('$publicBox[0][1]', String(MAP_BOUNDS.south));
  q.set('$publicBox[1][0]', String(MAP_BOUNDS.east));
  q.set('$publicBox[1][1]', String(MAP_BOUNDS.north));
  q.set('$limit', '500');
  return `https://lightning.ambientweather.net/devices?${q.toString()}`;
}

/**
 * Turn the devices response into a report. A device with no temperature or no time counts as
 * without temperature; a device of the wrong shape counts as unreachable (it was in the map box,
 * but nothing usable came back). The parse keeps only the allow-listed fields, so the MAC address
 * and street address never reach a reading.
 */
export function parseAmbient(json: unknown, now: Date): SourceReport {
  const envelope = AmbientResponseSchema.safeParse(json);
  if (!envelope.success) return errorReport('ambient', now, describeError(envelope.error));

  const counts = emptyCounts();
  const readings: SourceReport['readings'] = [];

  for (const raw of envelope.data.data) {
    const parsed = AmbientDeviceSchema.safeParse(raw);
    if (!parsed.success) {
      counts.stationsInArea += 1;
      counts.unreachable += 1;
      continue;
    }
    const device = parsed.data;
    const { lat, lon } = device.info.coords.coords;
    if (!inBounds(lat, lon)) continue;
    counts.stationsInArea += 1;

    const { tempf, dateutc } = device.lastData;
    if (tempf === undefined || dateutc === undefined) {
      counts.withoutTemperature += 1;
      continue;
    }
    keepOrExpire(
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
  }
  return okReport('ambient', now, counts, readings);
}

/** Read the public devices in one request. Never rejects. */
export async function fetchAmbient(now: Date): Promise<SourceReport> {
  try {
    return parseAmbient(await fetchJson(ambientUrl()), now);
  } catch (e) {
    return failureReport('ambient', now, e);
  }
}
