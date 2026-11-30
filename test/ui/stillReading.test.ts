import { describe, expect, it } from 'vitest';
import type { Snapshot, SourceId, SourceReport, Station } from '../../src/contract';
import { lowHighCard, statusLine } from '../../src/ui/chrome';
import { showPartialSnapshot } from '../../src/ui/refresh';
import { sourceCountsLine, sourcesSummary, stillReadingCount, stillReadingNote, tableCaption, titleLine } from '../../src/ui/summary';

const report = (source: SourceId, status: SourceReport['status']): SourceReport => ({
  source,
  label: source.toUpperCase(),
  homepage: 'https://x.test',
  status,
  error: status === 'error' ? 'down' : null,
  fetchedAt: '2026-01-15T16:00:00Z',
  counts: { stationsInArea: 0, withoutTemperature: 0, unreachable: 0, expired: 0 },
  readings: [],
});

const ids: SourceId[] = ['nws', 'iem', 'ambient', 'coops', 'usgs'];
const reports = (...statuses: SourceReport['status'][]): SourceReport[] => statuses.map((s, i) => report(ids[i]!, s));

function station(key: string, tempC: number): Station {
  const reading = {
    id: `nws:${key}:air`,
    source: 'nws' as const,
    network: 'ASOS',
    stationId: key,
    stationKey: key,
    name: key,
    lat: 46.8,
    lon: -92.1,
    stationElevM: null,
    kind: 'air' as const,
    operator: 'government' as const,
    tempC,
    observedAt: '2026-01-16T01:30:00Z',
    sourceUrl: 'https://example.test',
  };
  return { key, name: key, lat: 46.8, lon: -92.1, stationElevM: null, operator: 'government', readings: [reading], headline: reading, stale: false, suspect: false };
}

function snap(sources: SourceReport[], stations: Station[] = []): Snapshot {
  const t = stations.map((s) => s.headline.tempC);
  return {
    generatedAt: '2026-01-16T01:33:00Z',
    sources,
    stations,
    summary: {
      freshAirStations: stations.length,
      minAirC: t.length ? Math.min(...t) : null,
      maxAirC: t.length ? Math.max(...t) : null,
      minAirStationKey: stations[0]?.key ?? null,
      maxAirStationKey: stations[0]?.key ?? null,
    },
  };
}

describe('stillReadingNote', () => {
  it('counts the feeds that have not answered yet', () => {
    expect(stillReadingCount(reports('ok', 'pending', 'error', 'pending', 'pending'))).toBe(3);
    expect(stillReadingCount(reports('ok', 'ok'))).toBe(0);
    expect(stillReadingCount([])).toBe(0);
  });

  it('says it in plain words, singular and plural, and says nothing when every feed has answered', () => {
    expect(stillReadingNote(reports('ok', 'ok', 'ok', 'ok', 'pending'))).toBe('still reading 1 feed');
    expect(stillReadingNote(reports('ok', 'pending', 'pending', 'ok', 'pending'))).toBe('still reading 3 feeds');
    expect(stillReadingNote(reports('ok', 'error'))).toBeNull();
  });
});

describe('the summary lines with feeds still pending', () => {
  it('statusLine counts a partial as so far, adds the note and leaves out the update time', () => {
    const s = snap(reports('ok', 'pending', 'pending', 'ok', 'ok'), [station('a', 1), station('b', 2)]);
    expect(statusLine(s)).toBe('2 live so far · still reading 2 feeds');
  });

  it('statusLine is the old line once every feed has answered', () => {
    const s = snap(reports('ok', 'error', 'ok', 'ok', 'ok'), [station('a', 1)]);
    expect(statusLine(s)).toBe('1 live · updated 7:33 PM CST');
  });

  it('titleLine carries the note too', () => {
    const s = snap(reports('ok', 'pending'), [station('a', 1)]);
    expect(titleLine(s, 'C')).toContain('still reading 1 feed');
    expect(titleLine(snap(reports('ok', 'ok'), [station('a', 1)]), 'C')).not.toContain('still reading');
  });

  it('sourcesSummary counts the pending feeds apart from the failed ones', () => {
    expect(sourcesSummary(reports('ok', 'pending', 'error', 'pending', 'ok'))).toBe('5 sources · 2 still reading · 1 failed');
    expect(sourcesSummary(reports('ok', 'pending'))).toBe('2 sources · 1 still reading');
    expect(sourcesSummary(reports('ok', 'error'))).toBe('2 sources · 1 failed');
  });

  it('the low and high card keeps waiting while a partial has no reading yet, and is empty once the load is over', () => {
    const waiting = snap(reports('pending', 'pending', 'ok'));
    expect(lowHighCard(waiting, 'F', true, () => '').state).toBe('loading');
    expect(lowHighCard(waiting, 'F', false, () => '').state).toBe('empty');
    expect(lowHighCard(snap(reports('ok', 'ok')), 'F', true, () => '').state).toBe('empty');
    const some = snap(reports('ok', 'pending'), [station('a', 1)]);
    expect(lowHighCard(some, 'F', true, () => 'in X').state).toBe('ready');
  });
});

describe('the table caption and the source rows with feeds pending', () => {
  it('calls the count so far while feeds are pending, and keeps the old caption once they have answered', () => {
    expect(tableCaption(82, reports('ok', 'pending', 'pending'))).toBe('82 stations so far, still reading 2 feeds, coldest first. Click a row to select it.');
    expect(tableCaption(1, reports('ok', 'pending'))).toBe('1 station so far, still reading 1 feed, coldest first. Click a row to select it.');
    expect(tableCaption(82, reports('ok', 'error'))).toBe('82 stations, coldest first. Click a row to select it.');
  });

  it('a pending row says it is still reading instead of listing zero counts', () => {
    const pending = report('usgs', 'pending');
    expect(sourceCountsLine(pending)).toBe('Still reading this feed…');
    expect(sourceCountsLine(pending)).not.toMatch(/0 readings/);
    expect(sourceCountsLine(report('usgs', 'ok'))).toBe('0 readings · 0 without temperature · 0 unreachable · 0 expired');
  });
});

describe('showPartialSnapshot', () => {
  it('shows partials while nothing is on screen, or only an earlier partial', () => {
    expect(showPartialSnapshot(null)).toBe(true);
    expect(showPartialSnapshot(snap(reports('ok', 'pending')))).toBe(true);
  });

  it('keeps a full snapshot on screen until the new one is complete, so stations do not vanish every refresh', () => {
    expect(showPartialSnapshot(snap(reports('ok', 'ok', 'error')))).toBe(false);
  });
});
