import { describe, expect, it } from 'vitest';
import { buildChangesJson, planHistoryAppend, selectRecent } from '../scripts/lib/property-changes.mjs';
import { CHANGE_KINDS, type ChangeKind, type ChangeRecord, type ChangesJson, type RecentRecord } from '../src/property/contract';
import { changesMismatch } from '../src/property/propertyData';
import {
  CHANGE_KIND_LABELS,
  HISTORY_EMPTY,
  LIST_CAP,
  MARKER_CAP,
  RECENT_NOTE,
  RECENT_TITLE,
  changeKindCounts,
  changeWhat,
  changesCompareLines,
  lotHistory,
  lotIndexByPin,
  markerLots,
  recentSummaryLine,
  selectChanges,
  toggleKind,
} from '../src/property/rules';
import { fixtureSidecar, fixtureTable } from './fixtures/property/fixture';

// The page side of the change list (issue #56): the wording, the kind filter, the list selection, the map markers and a lot's history. All pure.

const K = 'a'.repeat(64);
const rec = (o: Partial<ChangeRecord> = {}): ChangeRecord => ({
  kind: 'status',
  pin: '010-1000-00000',
  addr: '100 Example St',
  from: 'unknown',
  to: 'condemned',
  note: 'n',
  detectedOn: '2026-12-07',
  ...o,
});
const recent = (o: Partial<RecentRecord> = {}): RecentRecord => ({
  kind: 'placard',
  pin: '010-1000-00000',
  addr: '100 Example St',
  what: 'Condemnation Inspection CK3:1: Placard',
  date: '2026-11-10',
  source: 'City inspections',
  ...o,
});
const none = selectRecent({ capturedOn: '2026-12-07', lots: [], inspections: [], permits: [], licences: [] });

function file(history: ChangeRecord[], over: { previous?: string | null; capturedOn?: string; recent?: RecentRecord[] } = {}): ChangesJson {
  const capturedOn = over.capturedOn ?? '2026-12-07';
  const lines = over.previous === null ? [] : planHistoryAppend({ existing: [], key: K, previousCapturedOn: over.previous ?? '2026-11-30', capturedOn, records: history });
  const j = buildChangesJson({ history: lines, capturedOn, selection: { ...none, recent: over.recent ?? [] } });
  return j;
}

describe('changesCompareLines', () => {
  const cache = {
    maxAgeDays: 7,
    sources: [
      { name: 'lot records', publisher: 'St. Louis County', capturedOn: '2026-11-30', expiresOn: '2026-12-07' },
      { name: 'inspections', publisher: 'City of Duluth', capturedOn: '2026-11-30', expiresOn: '2026-12-07' },
    ],
  };
  it('says what the list compares with when an earlier capture was compared', () => {
    const lines = changesCompareLines(file([rec()]), cache);
    expect(lines[0]).toBe('Compared with the capture of 2026-11-30 (this capture: 2026-12-07).');
    expect(lines[1]).toBe('1 change detected.');
  });
  it('says plainly that one capture exists so far, and when the next refresh is due', () => {
    const lines = changesCompareLines(file([], { previous: null, capturedOn: '2026-11-30' }), cache);
    expect(lines).toEqual(['Only one capture exists so far (2026-11-30). Changes appear after the next refresh, due 2026-12-07.']);
  });
  it('still reads when there is no cache block to say when the refresh is due', () => {
    expect(changesCompareLines(file([], { previous: null, capturedOn: '2026-11-30' }), undefined)[0]).toBe('Only one capture exists so far (2026-11-30). Changes appear after the next refresh.');
  });
  it('says no change was detected when two captures were compared and nothing moved', () => {
    expect(changesCompareLines(file([]), cache)[1]).toBe('No change was detected between the two captures.');
  });
  it('counts changes in the plural', () => {
    expect(changesCompareLines(file([rec(), rec({ pin: 'x' })]), cache)[1]).toBe('2 changes detected.');
  });
  it('says the list is not available when there is no changes file', () => {
    expect(changesCompareLines(null, cache)).toEqual(['The list of changes is not available: the changes file was not found for these records.']);
  });
});

describe('the kind filter', () => {
  it('toggles a kind on and off, and an empty filter means every kind', () => {
    expect(toggleKind([], 'tax')).toEqual(['tax']);
    expect(toggleKind(['tax'], 'owner')).toEqual(['tax', 'owner']);
    expect(toggleKind(['tax', 'owner'], 'tax')).toEqual(['owner']);
    expect(toggleKind(['tax'], 'tax')).toEqual([]);
  });
  it('keeps the kinds in the contract order', () => {
    expect(toggleKind(['owner'], 'status')).toEqual(['status', 'owner']);
  });
  it('counts every kind, zero included', () => {
    const c = changeKindCounts([rec(), rec({ kind: 'tax' }), rec({ kind: 'tax' })]);
    expect(Object.keys(c)).toEqual([...CHANGE_KINDS]);
    expect(c).toMatchObject({ status: 1, tax: 2, lot: 0 });
  });
  it('has a label for every kind', () => {
    expect(CHANGE_KINDS.filter((k) => CHANGE_KIND_LABELS[k] === undefined || CHANGE_KIND_LABELS[k] === '')).toEqual([]);
  });
});

describe('selectChanges', () => {
  const all = [rec({ pin: 'a' }), rec({ pin: 'b', kind: 'tax' }), rec({ pin: 'c', kind: 'owner' }), rec({ pin: 'd', kind: 'tax' })];
  const j = file(all);
  it('lists the history in its own order (newest first) for an empty filter', () => {
    expect(selectChanges(j, []).rows.map((r) => r.pin)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('filters by the chosen kinds', () => {
    const s = selectChanges(j, ['tax', 'owner']);
    expect(s.rows.map((r) => r.pin)).toEqual(['b', 'c', 'd']);
    expect(s.total).toBe(3);
  });
  it('caps the rows and still reports the total', () => {
    const big = file(Array.from({ length: 700 }, (_, i) => rec({ pin: `p${String(i).padStart(4, '0')}` })));
    const s = selectChanges(big, [], LIST_CAP);
    expect(s.rows).toHaveLength(LIST_CAP);
    expect(s.total).toBe(700);
  });
  it('gives nothing for no file', () => {
    expect(selectChanges(null, [])).toEqual({ rows: [], total: 0 });
  });
});

describe('changeWhat', () => {
  it('writes kind, then before and after', () => {
    expect(changeWhat(rec({ kind: 'value', from: '$200,000', to: '$250,000' }))).toBe('Value: $200,000 → $250,000');
  });
  it('writes a status designation in the card words', () => {
    expect(changeWhat(rec())).toBe('Status: Unknown → Condemned (inspection result)');
  });
  it('keeps a text it has no word for', () => {
    expect(changeWhat(rec({ from: 'odd', to: 'condemned' }))).toBe('Status: odd → Condemned (inspection result)');
  });
});

describe('map markers', () => {
  const t = fixtureTable();
  const byPin = lotIndexByPin(t);
  it('finds a lot by its number, the first row when a number repeats', () => {
    expect(byPin.get(t.pin[3] as string)).toBe(3);
    const dup = { ...t, pin: [...t.pin] };
    dup.pin[10] = dup.pin[2] as string;
    expect(lotIndexByPin(dup).get(dup.pin[2] as string)).toBe(2);
  });
  it('marks each lot of the lists once, in order, and skips a lot number the table does not have', () => {
    const lots = markerLots(byPin, [
      [{ pin: t.pin[5] as string }, { pin: 'nowhere' }, { pin: t.pin[2] as string }],
      [{ pin: t.pin[5] as string }, { pin: t.pin[9] as string }],
    ]);
    expect(lots).toEqual([5, 2, 9]);
  });
  it('caps the markers at 500', () => {
    const pins = t.pin.map((pin) => ({ pin }));
    const many = Array.from({ length: 30 }, () => pins).flat();
    expect(markerLots(byPin, [many], 10)).toHaveLength(10);
    expect(MARKER_CAP).toBe(500);
  });
});

describe('lotHistory', () => {
  const pin = '010-1000-00000';
  const j = file([rec({ detectedOn: '2026-12-07' }), rec({ kind: 'tax', from: 'not delinquent', to: 'delinquent', detectedOn: '2026-12-07' }), rec({ pin: 'other' })], {
    recent: [recent({ date: '2026-11-10' }), recent({ pin: 'other' }), recent({ kind: 'demolition', what: 'Wrecking permit B-1 finaled', date: '2026-12-01' })],
  });
  it('lists the lot own detected changes and dated source records, newest first', () => {
    const h = lotHistory(j, pin);
    expect(h.map((e) => `${e.date}|${e.detected}|${e.label}`)).toEqual(['2026-12-07|true|Status', '2026-12-07|true|Tax', '2026-12-01|false|Demolition finished', '2026-11-10|false|Placard']);
  });
  it('says what a detected change and what a source record says', () => {
    const h = lotHistory(j, pin);
    expect(h[1]?.text).toBe('not delinquent → delinquent');
    expect(h[3]?.text).toBe('Condemnation Inspection CK3:1: Placard');
  });
  it('is empty for a lot with none, or with no file', () => {
    expect(lotHistory(j, 'unknown-pin')).toEqual([]);
    expect(lotHistory(null, pin)).toEqual([]);
    expect(HISTORY_EMPTY).toBe('No change on record');
  });
});

describe('the words of the recent list', () => {
  it('labels the list as dated source records, not detected changes', () => {
    expect(RECENT_TITLE).toBe('Recent records (last 90 days)');
    expect(RECENT_NOTE).toBe('Dated entries in the city and county records. These are not detected changes.');
  });
  it('sums the entries per kind and says what was left out', () => {
    const j = file([], { previous: null, recent: [recent()] });
    const withCounts: ChangesJson = {
      ...j,
      recentCounts: { placard: 1, vacant: 2, demolition: 16, 'licence-issued': 505, 'licence-ended': 0, council: 0 },
      recentSkipped: { noDate: 30, unplaced: 0, afterCapture: 4 },
    };
    expect(recentSummaryLine(withCounts)).toBe(
      '524 entries from 2026-09-08 to 2026-12-07: 1 placard, 2 vacant building, 16 demolition finished, 505 licence issued. 34 more records were left out: 30 have no usable date, 4 are dated after the capture.',
    );
  });
  it('says so when there are no entries', () => {
    expect(recentSummaryLine(file([], { previous: null }))).toBe('No dated entries from 2026-09-08 to 2026-12-07.');
  });
});

describe('changesMismatch', () => {
  const sidecar = fixtureSidecar(fixtureTable(), 160);
  it('is null when the changes file was made for the same capture as the property files', () => {
    expect(changesMismatch(sidecar, file([], { previous: null, capturedOn: sidecar.capturedOn }))).toBeNull();
  });
  it('names the two dates when it was made for another capture', () => {
    const msg = changesMismatch(sidecar, file([], { previous: null, capturedOn: '2030-01-01' }));
    expect(msg).toContain('2030-01-01');
    expect(msg).toContain(sidecar.capturedOn);
  });
  it('reads the newest capture date from the cache block when the sidecar has one', () => {
    const s = {
      ...sidecar,
      capturedOn: '2026-11-01',
      cache: {
        maxAgeDays: 7,
        sources: [
          { name: 'a', publisher: 'p', capturedOn: '2026-11-01', expiresOn: '2026-11-08' },
          { name: 'b', publisher: 'p', capturedOn: '2026-11-30', expiresOn: '2026-12-07' },
        ],
      },
    };
    expect(changesMismatch(s, file([], { previous: null, capturedOn: '2026-11-30' }))).toBeNull();
  });
});

describe('kinds are the contract kinds', () => {
  it('the filter, the labels and the counts agree', () => {
    const kinds: readonly ChangeKind[] = CHANGE_KINDS;
    expect(Object.keys(CHANGE_KIND_LABELS)).toEqual([...kinds]);
  });
});
