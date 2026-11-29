// loadSnapshot: read all five station sources at once and merge them.
import type { SourceId, Snapshot } from '../contract';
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
 * Read every source in parallel and merge. Never rejects: a source that fails (or, against its own
 * promise, rejects) becomes a report with status `error` and no readings.
 */
export async function loadSnapshot(now: Date = new Date()): Promise<Snapshot> {
  const settled = await Promise.allSettled([
    fetchNws(now),
    fetchIem(now),
    fetchAmbient(now),
    fetchCoops(now),
    fetchUsgs(now),
  ]);
  const reports = settled.map((result, i) =>
    result.status === 'fulfilled' ? result.value : failureReport(SOURCE_ORDER[i]!, now, result.reason),
  );
  const stations = buildStations(reports, now);
  const sources = withPositionCounts(reports, stations);
  return { generatedAt: now.toISOString(), sources, stations, summary: summarise(stations) };
}
