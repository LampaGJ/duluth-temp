// Merging: group readings by station key, pick the headline, mark stale and suspect stations,
// and summarise. Everything here is pure; `now` is an argument and nothing reads the clock.
import {
  STALE_AFTER_MIN,
  SUSPECT_DELTA_C,
  SUSPECT_NEIGHBOURS,
  SUSPECT_RADIUS_KM,
  type Reading,
  type ReadingKind,
  type SnapshotSummary,
  type SourceId,
  type SourceReport,
  type Station,
  type Wind,
} from '../contract';
import { classifyPositions } from './position';
import { distanceKm, inBounds } from './util';

/** Which source's position, name, elevation and operator win when several describe one station. */
const SOURCE_PRIORITY: readonly SourceId[] = ['nws', 'iem', 'coops', 'usgs', 'ambient'];
const KIND_ORDER: readonly ReadingKind[] = ['air', 'water', 'pavement'];

const priorityOf = (s: SourceId) => SOURCE_PRIORITY.indexOf(s);
const timeOf = (r: Reading) => new Date(r.observedAt).getTime();
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Freshest first; ties broken by kind and then id so the order is the same on every run. */
function freshestFirst(a: Reading, b: Reading): number {
  return timeOf(b) - timeOf(a) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || compareText(a.id, b.id);
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

interface Draft {
  key: string;
  name: string;
  lat: number;
  lon: number;
  stationElevM: number | null;
  operator: Station['operator'];
  readings: Reading[];
  headline: Reading;
  stale: boolean;
  wind: Wind | null;
}

/**
 * The station's wind: the freshest valid wind among its air readings. Ties on time go to the source that names
 * the station (SOURCE_PRIORITY), then to the reading id, so the answer is the same on every run. A wind on a
 * water or pavement reading is ignored. The wind may come from a different reading than the headline temperature.
 */
function stationWind(readings: readonly Reading[]): Wind | null {
  const withWind = readings.filter((r): r is Reading & { wind: Wind } => r.kind === 'air' && !!r.wind);
  withWind.sort(
    (a, b) =>
      new Date(b.wind.observedAt).getTime() - new Date(a.wind.observedAt).getTime() ||
      priorityOf(a.source) - priorityOf(b.source) ||
      compareText(a.id, b.id),
  );
  return withWind[0]?.wind ?? null;
}

/**
 * Group the readings of every source by station key into Stations. Nothing is dropped: every reading
 * stays in `station.readings`, freshest first. A station with no air and no water reading is not
 * emitted. Output is sorted by key. Expiry is applied earlier, by each source's normaliser.
 */
export function buildStations(reports: readonly SourceReport[], now: Date): Station[] {
  const groups = new Map<string, Reading[]>();
  for (const report of reports) {
    for (const reading of report.readings) {
      const list = groups.get(reading.stationKey);
      if (list) list.push(reading);
      else groups.set(reading.stationKey, [reading]);
    }
  }

  const drafts: Draft[] = [];
  for (const [key, group] of groups) {
    const readings = [...group].sort(freshestFirst);
    const headline = readings.find((r) => r.kind === 'air') ?? readings.find((r) => r.kind === 'water');
    if (!headline) continue; // pavement only: not a place to pin a temperature

    const byPriority = [...readings].sort((a, b) => priorityOf(a.source) - priorityOf(b.source));
    const primary = byPriority[0]!;
    drafts.push({
      key,
      name: primary.name,
      lat: primary.lat,
      lon: primary.lon,
      stationElevM: byPriority.find((r) => r.stationElevM !== null)?.stationElevM ?? null,
      operator: primary.operator,
      readings,
      headline,
      stale: (now.getTime() - timeOf(headline)) / 60_000 > STALE_AFTER_MIN,
      wind: stationWind(readings),
    });
  }
  drafts.sort((a, b) => compareText(a.key, b.key));

  const suspect = findSuspects(drafts);
  const unset = classifyPositions(drafts);
  return drafts.map((d) => ({ ...d, suspect: suspect.has(d.key), ...(unset.has(d.key) ? { positionNotSet: true } : {}) }));
}

/** True for a station whose headline is a fresh air reading: it may judge and be judged. */
const isFreshAir = (d: Draft) => d.headline.kind === 'air' && !d.stale;

/**
 * One pass over the set of fresh air stations (nothing is flagged yet, and flags found here do not feed
 * back). A station is suspect when at least 3 of its up-to-SUSPECT_NEIGHBOURS nearest fresh air
 * neighbours lie within SUSPECT_RADIUS_KM and its temperature differs from their median by more than
 * SUSPECT_DELTA_C.
 */
function findSuspects(drafts: readonly Draft[]): Set<string> {
  const fresh = drafts.filter(isFreshAir);
  const flagged = new Set<string>();
  for (const d of fresh) {
    const neighbours = fresh
      .filter((o) => o !== d)
      .map((o) => ({ o, km: distanceKm(d, o) }))
      .filter((n) => n.km <= SUSPECT_RADIUS_KM)
      .sort((a, b) => a.km - b.km || compareText(a.o.key, b.o.key))
      .slice(0, SUSPECT_NEIGHBOURS);
    if (neighbours.length < 3) continue;
    const typical = median(neighbours.map((n) => n.o.headline.tempC));
    if (Math.abs(d.headline.tempC - typical) > SUSPECT_DELTA_C) flagged.add(d.key);
  }
  return flagged;
}

/** Count and extremes over stations with a fresh, non-suspect air headline. */
export function summarise(stations: readonly Station[]): SnapshotSummary {
  // The LOW and HIGH card is about the inner map: a station on the outer disc never names the coldest or warmest place.
  const used = stations.filter((s) => s.headline.kind === 'air' && !s.stale && !s.suspect && inBounds(s.lat, s.lon));
  let min: Station | null = null;
  let max: Station | null = null;
  for (const s of used) {
    if (min === null || s.headline.tempC < min.headline.tempC) min = s;
    if (max === null || s.headline.tempC > max.headline.tempC) max = s;
  }
  return {
    freshAirStations: used.length,
    minAirC: min ? min.headline.tempC : null,
    maxAirC: max ? max.headline.tempC : null,
    minAirStationKey: min ? min.key : null,
    maxAirStationKey: max ? max.key : null,
  };
}
