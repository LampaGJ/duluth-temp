// loadSnapshot: read all five station sources at once and merge them, reporting a partial snapshot as each one answers.
import type { SourceCounts, SourceId, SourceReport, Snapshot, SnapshotProgress, WindCounts } from '../contract';
import { LIVE_CONFIG } from './liveConfig.generated';
import { buildStations, summarise } from './merge';
import { withPositionCounts } from './position';
import { fetchAmbient } from './sources/ambient';
import { failureReport, pendingReport } from './sources/common';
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
export const AMBIENT_OUTER_EVERY_MS = LIVE_CONFIG.ambientOuterEveryMs;

/**
 * The inner Ambient report with the outer devices added (readings, station and wind counts). A failed or missing outer
 * report leaves the inner one exactly as it is, so the inner map never depends on the outer request.
 */
export function combineAmbient(inner: SourceReport, outer: SourceReport | null): SourceReport {
  if (!outer || outer.status !== 'ok' || inner.status !== 'ok') return inner;
  const { refused: innerRefused, ...innerCounts } = inner.counts;
  const counts: SourceCounts = { ...innerCounts };
  for (const k of Object.keys(innerCounts) as (Exclude<keyof SourceCounts, 'refused'>)[]) counts[k] += outer.counts[k];
  const refused = (innerRefused ?? 0) + (outer.counts.refused ?? 0);
  if (refused > 0) counts.refused = refused;
  let windCounts = inner.windCounts;
  if (inner.windCounts && outer.windCounts) {
    const w = { ...inner.windCounts };
    for (const k of Object.keys(w) as (keyof WindCounts)[]) w[k] += outer.windCounts[k];
    windCounts = w;
  }
  return { ...inner, counts, ...(windCounts ? { windCounts } : {}), readings: [...inner.readings, ...outer.readings] };
}

const FEEDS: readonly ((now: Date) => Promise<SourceReport>)[] = [fetchNws, fetchIem, fetchAmbient, fetchCoops, fetchUsgs];
const AMBIENT_AT = SOURCE_ORDER.indexOf('ambient');

/**
 * Merge the reports that have answered into a Snapshot, by the one set of rules a final snapshot uses (`buildStations`,
 * `withPositionCounts`, `summarise`). A feed in `answered` that is null has not answered: it gets a `pending` report.
 *
 * A partial snapshot (some feed still pending) can mark a station `suspect` differently from the final one, because the
 * suspect rule compares a station with its nearest neighbours and a feed that has not answered holds some of them. That is
 * accepted for the few seconds of a first load: the final snapshot replaces every partial and is exactly the all-at-once result.
 */
function assemble(answered: readonly (SourceReport | null)[], outer: SourceReport | null, now: Date): Snapshot {
  const reports = SOURCE_ORDER.map((id, i) => answered[i] ?? pendingReport(id, now));
  // combineAmbient leaves a pending or failed inner report as it is, so a partial never waits for the outer report.
  reports[AMBIENT_AT] = combineAmbient(reports[AMBIENT_AT]!, outer);
  const stations = buildStations(reports, now);
  const sources = withPositionCounts(reports, stations);
  return { generatedAt: now.toISOString(), sources, stations, summary: summarise(stations) };
}

/**
 * Read every source in parallel and merge. Never rejects: a source that fails (or, against its own
 * promise, rejects) becomes a report with status `error` and no readings. `outerAmbient`, when given, is the outer Ambient
 * box's report (a fresh request or the last one kept); its devices join the Ambient report when both are ok.
 *
 * `onProgress`, when given, is called with a partial snapshot each time a feed answers (and each time the outer Ambient
 * report joins an answered Ambient report), except for the last answer: the returned snapshot stands for that one. A partial
 * lists all five feeds, those still waited for as `pending`. A callback that throws is logged and ignored, so it cannot
 * break the load.
 */
export async function loadSnapshot(
  now: Date = new Date(),
  outerAmbient?: Promise<SourceReport | null> | SourceReport | null,
  onProgress?: SnapshotProgress,
): Promise<Snapshot> {
  const answered: (SourceReport | null)[] = SOURCE_ORDER.map(() => null);
  let outer: SourceReport | null = null;
  let waiting = FEEDS.length + 1; // five feeds and the outer Ambient report

  const report = (): void => {
    if (!onProgress || waiting === 0) return;
    try {
      onProgress(assemble(answered, outer, now));
    } catch (err) {
      console.error('loadSnapshot: the progress callback threw; the load goes on.', err);
    }
  };

  const feeds = FEEDS.map(async (fetchFeed, i) => {
    try {
      answered[i] = await fetchFeed(now);
    } catch (err) {
      answered[i] = failureReport(SOURCE_ORDER[i]!, now, err);
    }
    waiting -= 1;
    report();
  });
  const outerDone = Promise.resolve(outerAmbient ?? null)
    .catch(() => null)
    .then((r) => {
      outer = r;
      waiting -= 1;
      // Only an outer report that joins an Ambient report already in changes what is on screen.
      if (r?.status === 'ok' && answered[AMBIENT_AT]?.status === 'ok') report();
    });

  await Promise.all([...feeds, outerDone]);
  return assemble(answered, outer, now);
}
