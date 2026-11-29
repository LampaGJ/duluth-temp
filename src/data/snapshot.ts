// loadSnapshot: read all five station sources at once and merge them.
import type { SourceCounts, SourceId, SourceReport, Snapshot, WindCounts } from '../contract';
import { buildStations, summarise } from './merge';
import { withPositionCounts } from './position';
import { fetchAmbient } from './sources/ambient';
import { failureReport } from './sources/common';
import { fetchCoops } from './sources/coops';
import { fetchIem } from './sources/iem';
import { fetchNws } from './sources/nws';
import { fetchUsgs } from './sources/usgs';

/** The fixed order of `Snapshot.sources`. */
const SOURCE_ORDER: readonly SourceId[] = ['nws', 'iem', 'ambient', 'coops', 'usgs'];

/**
 * How often the outer Ambient box (`fetchAmbientOuter`, about 1 MB) is asked for: every third snapshot, so the inner refresh
 * stays as cheap as before. The caller keeps the last outer report and hands it to `loadSnapshot`.
 */
export const AMBIENT_OUTER_EVERY_MS = 15 * 60_000;

/**
 * The inner Ambient report with the outer devices added (readings, station and wind counts). A failed or missing outer
 * report leaves the inner one exactly as it is, so the inner map never depends on the outer request.
 */
export function combineAmbient(inner: SourceReport, outer: SourceReport | null): SourceReport {
  if (!outer || outer.status !== 'ok' || inner.status !== 'ok') return inner;
  const counts = { ...inner.counts };
  for (const k of Object.keys(counts) as (keyof SourceCounts)[]) counts[k] += outer.counts[k];
  let windCounts = inner.windCounts;
  if (inner.windCounts && outer.windCounts) {
    const w = { ...inner.windCounts };
    for (const k of Object.keys(w) as (keyof WindCounts)[]) w[k] += outer.windCounts[k];
    windCounts = w;
  }
  return { ...inner, counts, ...(windCounts ? { windCounts } : {}), readings: [...inner.readings, ...outer.readings] };
}

/**
 * Read every source in parallel and merge. Never rejects: a source that fails (or, against its own
 * promise, rejects) becomes a report with status `error` and no readings. `outerAmbient`, when given, is the outer Ambient
 * box's report (a fresh request or the last one kept); its devices join the Ambient report.
 */
export async function loadSnapshot(now: Date = new Date(), outerAmbient?: Promise<SourceReport | null> | SourceReport | null): Promise<Snapshot> {
  const [settled, outer] = await Promise.all([
    Promise.allSettled([fetchNws(now), fetchIem(now), fetchAmbient(now), fetchCoops(now), fetchUsgs(now)]),
    Promise.resolve(outerAmbient ?? null).catch(() => null),
  ]);
  const reports = settled.map((result, i) =>
    result.status === 'fulfilled' ? result.value : failureReport(SOURCE_ORDER[i]!, now, result.reason),
  );
  const ambientAt = SOURCE_ORDER.indexOf('ambient');
  reports[ambientAt] = combineAmbient(reports[ambientAt]!, outer);
  const stations = buildStations(reports, now);
  const sources = withPositionCounts(reports, stations);
  return { generatedAt: now.toISOString(), sources, stations, summary: summarise(stations) };
}
