import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HISTORY_CAP,
  RECENT_CAP,
  buildChangesJson,
  capturesDiffer,
  diffLotTables,
  historyText,
  newestCapture,
  parseHistory,
  planHistoryAppend,
  runKeyOf,
  selectRecent,
  simulateSecondCapture,
  type HistoryLine,
} from '../scripts/lib/property-changes.mjs';
import { ChangesJsonSchema, HistoryLineSchema, parseChangesJson, type ChangeRecord, type ParcelTable } from '../src/property/contract';

// The history file, the changes.json builder, the recent-records selection and the simulated second capture (issue #56). Pure, with made-up records.

const root = join(__dirname, '..');
const parseLine = (raw: unknown) => HistoryLineSchema.parse(raw);
const [K1, K2, K3, K4] = ['1', '2', '3', '4'].map((c) => c.repeat(64)) as [string, string, string, string];

describe('capture dates', () => {
  const a = [
    { name: 'lot records', capturedOn: '2026-11-30' },
    { name: 'inspections', capturedOn: '2026-11-30' },
  ];
  it('finds the newest capture date among the sources', () => {
    expect(
      newestCapture([
        { name: 'a', capturedOn: '2026-11-23' },
        { name: 'b', capturedOn: '2026-11-30' },
      ]),
    ).toBe('2026-11-30');
  });
  it('says the dates do not differ for the same sources in another order', () => {
    expect(capturesDiffer(a, [...a].reverse())).toBe(false);
  });
  it('says they differ when one source has a new date, or a source is new or gone', () => {
    expect(
      capturesDiffer(a, [
        { name: 'lot records', capturedOn: '2026-12-07' },
        { name: 'inspections', capturedOn: '2026-11-30' },
      ]),
    ).toBe(true);
    expect(capturesDiffer(a, [a[0] as (typeof a)[number]])).toBe(true);
  });
});

describe('runKeyOf', () => {
  const prev = { 'data/cache/parcels-stlouis.ndjson': 'aa', 'public/terrain/duluth.json': 'bb', 'scripts/build-property.mjs': 'c1' };
  const next = { 'data/cache/parcels-stlouis.ndjson': 'dd', 'public/terrain/duluth.json': 'bb', 'scripts/build-property.mjs': 'c1' };
  it('is a sha256 of the previous and the new input hashes', () => {
    expect(runKeyOf(prev, next)).toMatch(/^[0-9a-f]{64}$/);
  });
  it('does not depend on the order the keys were written in', () => {
    expect(runKeyOf(Object.fromEntries(Object.entries(prev).reverse()), next)).toBe(runKeyOf(prev, next));
  });
  it('changes when a data input changes, and not when only a code file changes', () => {
    expect(runKeyOf(prev, { ...next, 'data/cache/parcels-stlouis.ndjson': 'ee' })).not.toBe(runKeyOf(prev, next));
    expect(runKeyOf(prev, { ...next, 'scripts/build-property.mjs': 'c2' })).toBe(runKeyOf(prev, next));
  });
  it('tells the previous side from the new side', () => {
    expect(runKeyOf(prev, next)).not.toBe(runKeyOf(next, prev));
  });
});

const REC: ChangeRecord = { kind: 'status', pin: '010-0001-00010', addr: '1 Example St', from: 'unknown', to: 'condemned', note: 'n', detectedOn: '2026-12-07' };

describe('planHistoryAppend', () => {
  it('writes one run line and one line per record, each carrying the run key', () => {
    const lines = planHistoryAppend({ existing: [], key: K1, previousCapturedOn: '2026-11-30', capturedOn: '2026-12-07', records: [REC, { ...REC, kind: 'tax', to: 'delinquent' }] });
    expect(lines.map((l) => l.entry)).toEqual(['run', 'change', 'change']);
    expect(lines.every((l) => l.runKey === K1)).toBe(true);
    expect(lines[0]).toEqual({ entry: 'run', runKey: K1, previousCapturedOn: '2026-11-30', capturedOn: '2026-12-07', changes: 2 });
    expect(lines.every((l) => HistoryLineSchema.safeParse(l).success)).toBe(true);
  });
  it('writes a run line even when nothing changed, so the comparison is on record', () => {
    const lines = planHistoryAppend({ existing: [], key: K1, previousCapturedOn: '2026-11-30', capturedOn: '2026-12-07', records: [] });
    expect(lines).toEqual([{ entry: 'run', runKey: K1, previousCapturedOn: '2026-11-30', capturedOn: '2026-12-07', changes: 0 }]);
  });
  it('appends nothing the second time for the same run key', () => {
    const first = planHistoryAppend({ existing: [], key: K1, previousCapturedOn: '2026-11-30', capturedOn: '2026-12-07', records: [REC] });
    const again = planHistoryAppend({ existing: first, key: K1, previousCapturedOn: '2026-11-30', capturedOn: '2026-12-07', records: [REC] });
    expect(again).toEqual([]);
  });
  it('appends for a different run key', () => {
    const first = planHistoryAppend({ existing: [], key: K1, previousCapturedOn: '2026-11-30', capturedOn: '2026-12-07', records: [REC] });
    const next = planHistoryAppend({ existing: first, key: K2, previousCapturedOn: '2026-12-07', capturedOn: '2026-12-14', records: [REC] });
    expect(next).toHaveLength(2);
  });
});

describe('the history file text', () => {
  const lines: HistoryLine[] = planHistoryAppend({ existing: [], key: K1, previousCapturedOn: '2026-11-30', capturedOn: '2026-12-07', records: [REC] });
  it('is one JSON object per line, ending in a newline, and reads back the same', () => {
    const text = historyText(lines, parseLine);
    expect(text.split('\n').filter((l) => l !== '')).toHaveLength(2);
    expect(text.endsWith('\n')).toBe(true);
    expect(parseHistory(text, parseLine)).toEqual(lines);
  });
  it('reads an empty file as no lines', () => {
    expect(parseHistory('', parseLine)).toEqual([]);
  });
  it('names the line number of a line that does not fit the schema', () => {
    const text = `${historyText(lines, parseLine)}{"entry":"change","runKey":"k1"}\n`;
    expect(() => parseHistory(text, parseLine)).toThrow(/line 3/);
  });
  it('names the line number of a line that is not JSON', () => {
    expect(() => parseHistory('not json\n', parseLine)).toThrow(/line 1/);
  });
  it('refuses to write a record the schema rejects', () => {
    expect(() => historyText([{ ...lines[1], kind: 'colour' } as unknown as HistoryLine], parseLine)).toThrow();
  });
});

describe('buildChangesJson', () => {
  const empty = selectRecent({ capturedOn: '2026-11-30', lots: [], inspections: [], permits: [], licences: [] });
  it('with no history is a valid file with empty lists and no previous capture', () => {
    const j = buildChangesJson({ history: [], capturedOn: '2026-11-30', selection: empty });
    expect(ChangesJsonSchema.safeParse(j).success).toBe(true);
    expect(j.generatedFrom).toEqual({ previousCapturedOn: null, capturedOn: '2026-11-30' });
    expect(j.latest).toEqual([]);
    expect(j.history).toEqual([]);
    expect(Object.values(j.counts).every((n) => n === 0)).toBe(true);
  });
  const run = (key: string, prev: string, on: string, recs: ChangeRecord[]) => planHistoryAppend({ existing: [], key, previousCapturedOn: prev, capturedOn: on, records: recs });
  const old = run(K1, '2026-11-23', '2026-11-30', [{ ...REC, pin: 'old-1', detectedOn: '2026-11-30' }]);
  const recent = run(K2, '2026-11-30', '2026-12-07', [
    { ...REC, pin: 'new-1' },
    { ...REC, kind: 'tax', pin: 'new-2', to: 'delinquent' },
  ]);
  it('puts the newest run in latest, and every run in history, newest first', () => {
    const j = buildChangesJson({ history: [...old, ...recent], capturedOn: '2026-12-07', selection: empty });
    expect(j.generatedFrom).toEqual({ previousCapturedOn: '2026-11-30', capturedOn: '2026-12-07' });
    expect(j.latest.map((r) => r.pin)).toEqual(['new-1', 'new-2']);
    expect(j.history.map((r) => r.pin)).toEqual(['new-1', 'new-2', 'old-1']);
    expect(j.counts.status).toBe(1);
    expect(j.counts.tax).toBe(1);
    expect(ChangesJsonSchema.safeParse(j).success).toBe(true);
  });
  it('strips the entry and run key from each record', () => {
    const j = buildChangesJson({ history: recent, capturedOn: '2026-12-07', selection: empty });
    expect(Object.keys(j.latest[0] as object)).toEqual(['kind', 'pin', 'addr', 'from', 'to', 'note', 'detectedOn']);
  });
  it('says there is no comparison for a capture the history has no run for', () => {
    const j = buildChangesJson({ history: [...old, ...recent], capturedOn: '2026-12-14', selection: empty });
    expect(j.generatedFrom).toEqual({ previousCapturedOn: null, capturedOn: '2026-12-14' });
    expect(j.latest).toEqual([]);
    expect(j.history).toHaveLength(3);
  });
  it('keeps a comparison that found nothing: previous capture set, empty latest', () => {
    const j = buildChangesJson({ history: run(K3, '2026-11-30', '2026-12-07', []), capturedOn: '2026-12-07', selection: empty });
    expect(j.generatedFrom.previousCapturedOn).toBe('2026-11-30');
    expect(j.latest).toEqual([]);
  });
  it('keeps the last 2,000 records of the history', () => {
    const many = run(
      K4,
      '2026-11-30',
      '2026-12-07',
      Array.from({ length: HISTORY_CAP + 25 }, (_, i) => ({ ...REC, pin: `p${String(i).padStart(5, '0')}` })),
    );
    const j = buildChangesJson({ history: many, capturedOn: '2026-12-07', selection: empty });
    expect(j.history).toHaveLength(HISTORY_CAP);
    expect(j.latest).toHaveLength(HISTORY_CAP + 25);
  });
  it('gives the same bytes for the same history', () => {
    const a = JSON.stringify(buildChangesJson({ history: [...old, ...recent], capturedOn: '2026-12-07', selection: empty }));
    const b = JSON.stringify(buildChangesJson({ history: [...old, ...recent], capturedOn: '2026-12-07', selection: empty }));
    expect(b).toBe(a);
  });
});

// ---- the recent dated records -------------------------------------------------------------------------------------------------------

const LOTS = [
  { pin: '010-0001-00010', addr: '100 Main St' },
  { pin: '010-0002-00020', addr: '200 Oak Ave' },
];
const insp = (o: Record<string, unknown>) => ({
  CaseId: `i-${JSON.stringify(o)}`,
  CaseNumber: 'CK3:1',
  CaseType: 'LS Condemnation Inspection',
  CaseStatus: 'Placard',
  RequestDate: null,
  ScheduleDate: '2026-11-10T00:00:00',
  MainParcel: '010-0001-00010',
  AddressDisplay: '100 MAIN ST DULUTH MN 55805',
  ...o,
});
const permit = (o: Record<string, unknown>) => ({
  CaseId: `p-${JSON.stringify(o)}`,
  CaseNumber: 'BBLDG1-1',
  CaseType: 'Wrecking/Demolish Building (Dwelling) - 1 & 2 Family Dwelling',
  CaseStatus: 'Finaled',
  ApplyDate: null,
  IssueDate: null,
  FinalDate: '2026-10-15T00:00:00',
  MainParcel: '010-0002-00020',
  AddressDisplay: '200 OAK AVE DULUTH MN 55805',
  ...o,
});
const lic = (o: Record<string, unknown>) => ({
  CaseId: `l-${JSON.stringify(o)}`,
  CaseNumber: 'FPOP2020-1',
  CaseType: 'Rental License - Duplex',
  CaseStatus: 'Issued',
  IssueDate: '2026-11-01T00:00:00',
  ApplyDate: '2026-10-01T00:00:00',
  MainParcel: '010-0001-00010',
  AddressDisplay: '100 MAIN ST DULUTH MN 55805',
  ...o,
});
const pick = (over: Partial<Parameters<typeof selectRecent>[0]>) => selectRecent({ capturedOn: '2026-11-30', lots: LOTS, inspections: [], permits: [], licences: [], ...over });

describe('selectRecent: what counts', () => {
  it('takes a placard inspection, dated by its schedule date', () => {
    const r = pick({ inspections: [insp({})] });
    expect(r.recent).toHaveLength(1);
    expect(r.recent[0]).toMatchObject({ kind: 'placard', pin: LOTS[0]?.pin, addr: '100 Main St', date: '2026-11-10', source: 'City inspections' });
    expect(r.recent[0]?.what).toMatch(/Placard/);
  });
  it('takes an open vacant-building result and a board-up result, not a passed one', () => {
    const r = pick({
      inspections: [
        insp({ CaseType: 'LS Vacant Building', CaseStatus: 'In Violation' }),
        insp({ CaseType: 'LS Vacant Building', CaseStatus: 'Secured Building', ScheduleDate: '2026-11-11T00:00:00' }),
        insp({ CaseType: 'LS Board Up Reinspection', CaseStatus: 'Secured Building', ScheduleDate: '2026-11-12T00:00:00' }),
        insp({ CaseType: 'LS Vacant Building', CaseStatus: 'Passed', ScheduleDate: '2026-11-13T00:00:00' }),
      ],
    });
    expect(r.recent.map((x) => `${x.kind}:${x.date}`)).toEqual(['vacant:2026-11-12', 'vacant:2026-11-11', 'vacant:2026-11-10']);
  });
  it('counts a vacant-building placard once, as a placard', () => {
    const r = pick({ inspections: [insp({ CaseType: 'LS Vacant Building', CaseStatus: 'Placard' })] });
    expect(r.recent.map((x) => x.kind)).toEqual(['placard']);
  });
  it('leaves out a condemnation inspection that is only in violation', () => {
    expect(pick({ inspections: [insp({ CaseStatus: 'In Violation' })] }).recent).toEqual([]);
  });
  it('takes a finaled whole-building demolition permit by its final date, not a partial or accessory one', () => {
    const r = pick({
      permits: [
        permit({}),
        permit({ CaseType: 'Partial Demolition - 1 and 2 Family Dwelling' }),
        permit({ CaseType: 'Wrecking/Demolish Building (Accessory Structure) - 1 & 2 Family Dwelling' }),
        permit({ CaseStatus: 'Issued' }),
      ],
    });
    expect(r.recent).toHaveLength(1);
    expect(r.recent[0]).toMatchObject({ kind: 'demolition', date: '2026-10-15', pin: LOTS[1]?.pin, source: 'City wrecking permits' });
  });
  it('takes a rental licence issued in the window by its issue date, and an ended one by its best date', () => {
    const r = pick({
      licences: [
        lic({}),
        lic({ CaseStatus: 'Revoked', IssueDate: '2026-10-20T00:00:00' }),
        lic({ CaseStatus: 'Withdrawn', IssueDate: null, ApplyDate: '2026-10-25T00:00:00' }),
        lic({ CaseStatus: 'Inactive', IssueDate: '2026-10-21T00:00:00' }),
        lic({ CaseStatus: 'Torn Down', IssueDate: '2026-10-22T00:00:00' }),
        lic({ CaseStatus: 'In Review', IssueDate: '2026-10-23T00:00:00' }),
        lic({ CaseStatus: 'Transferred', IssueDate: '2026-10-24T00:00:00' }),
      ],
    });
    expect(r.recent.map((x) => `${x.kind}:${x.date}`)).toEqual([
      'licence-issued:2026-11-01',
      'licence-ended:2026-10-25',
      'licence-ended:2026-10-22',
      'licence-ended:2026-10-21',
      'licence-ended:2026-10-20',
    ]);
  });
  it('drops a test record of the roster', () => {
    expect(pick({ licences: [lic({ MainParcel: 'TEST-1' })] }).recent).toEqual([]);
  });
});

describe('selectRecent: the window', () => {
  const at = (d: string) => pick({ inspections: [insp({ ScheduleDate: `${d}T00:00:00` })] });
  it('is the 90 days before the capture date, both ends included', () => {
    expect(at('2026-09-01').recent).toHaveLength(1);
    expect(at('2026-08-31').recent).toHaveLength(0);
    expect(at('2026-11-30').recent).toHaveLength(1);
    expect(at('2026-09-01').window).toEqual({ from: '2026-09-01', to: '2026-11-30', days: 90 });
  });
  it('leaves out a record dated after the capture, and counts it', () => {
    const r = at('2026-12-01');
    expect(r.recent).toHaveLength(0);
    expect(r.skipped.afterCapture).toBe(1);
  });
  it('leaves out a record with no usable date and counts it', () => {
    const r = pick({ inspections: [insp({ ScheduleDate: null }), insp({ ScheduleDate: 'soon', CaseId: 'x2' })], permits: [permit({ FinalDate: null })], licences: [lic({ IssueDate: null })] });
    expect(r.recent).toEqual([]);
    expect(r.skipped.noDate).toBe(4);
  });
  it('crosses a year end', () => {
    const r = selectRecent({
      capturedOn: '2027-01-10',
      lots: LOTS,
      inspections: [insp({ ScheduleDate: '2026-10-12T00:00:00' }), insp({ ScheduleDate: '2026-10-11T00:00:00' })],
      permits: [],
      licences: [],
    });
    expect(r.window.from).toBe('2026-10-12');
    expect(r.recent).toHaveLength(1);
  });
});

describe('selectRecent: placing, order, counts and the cap', () => {
  it('places a record by its street address when it has no lot number, and counts one that fits no lot', () => {
    const r = pick({ inspections: [insp({ MainParcel: null }), insp({ MainParcel: '999-9999-99999', AddressDisplay: '1 Nowhere Rd DULUTH MN', CaseId: 'far' })] });
    expect(r.recent).toHaveLength(1);
    expect(r.recent[0]?.pin).toBe(LOTS[0]?.pin);
    expect(r.skipped.unplaced).toBe(1);
  });
  it('lists the newest first, then by kind and lot number', () => {
    const r = pick({ inspections: [insp({ ScheduleDate: '2026-11-01T00:00:00' }), insp({ ScheduleDate: '2026-11-20T00:00:00' })], permits: [permit({ FinalDate: '2026-11-20T00:00:00' })] });
    expect(r.recent.map((x) => `${x.date}:${x.kind}`)).toEqual(['2026-11-20:demolition', '2026-11-20:placard', '2026-11-01:placard']);
  });
  it('counts one source record once, whatever times it appears', () => {
    const one = insp({});
    expect(pick({ inspections: [one, one] }).recent).toHaveLength(1);
  });
  it('counts per kind before the cap', () => {
    const r = pick({ inspections: [insp({})], permits: [permit({})], licences: [lic({}), lic({ CaseId: 'l2' })] });
    expect(r.counts).toEqual({ placard: 1, vacant: 0, demolition: 1, 'licence-issued': 2, 'licence-ended': 0, council: 0 });
  });
  it('keeps the newest 1,000 and still counts the rest', () => {
    const licences = Array.from({ length: RECENT_CAP + 5 }, (_, i) => lic({ CaseId: `many-${i}`, IssueDate: `2026-10-${String((i % 28) + 1).padStart(2, '0')}T00:00:00` }));
    const r = pick({ licences });
    expect(r.recent).toHaveLength(RECENT_CAP);
    expect(r.counts['licence-issued']).toBe(RECENT_CAP + 5);
    let outOfOrder = 0;
    for (let i = 1; i < r.recent.length; i++) if ((r.recent[i - 1]?.date ?? '') < (r.recent[i]?.date ?? '')) outOfOrder++;
    expect(outOfOrder).toBe(0);
  });
  it('produces a file the page schema accepts', () => {
    const r = pick({ inspections: [insp({})], permits: [permit({})], licences: [lic({})] });
    expect(ChangesJsonSchema.safeParse(buildChangesJson({ history: [], capturedOn: '2026-11-30', selection: r })).success).toBe(true);
  });
});

// ---- the simulated second capture ---------------------------------------------------------------------------------------------------

/** A made-up table with enough lots of every sort for the simulation's picks. */
function synthetic(n = 400): ParcelTable {
  const statuses = ['demolished', 'condemned', 'vacant', 'county-held', 'rental', 'homestead', 'unknown'];
  const pin = Array.from({ length: n }, (_, i) => `010-${String(1000 + i)}-00000`);
  const col = <T>(f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
  const owners = Array.from({ length: 5 }, (_, o) => ({
    name: `OWNER ${o}`,
    aliases: [`OWNER ${o}`],
    mail: `${o} MAIN ST`,
    parcels: 1,
    units: 1,
    value: 1,
    rentalParcels: 0,
    rentalUnits: 0,
    rentalValue: 0,
  }));
  return {
    pin,
    addr: col((i) => `${i} Example St`),
    owner: col((i) => i % 5),
    emvTotal: col((i) => 100_000 + i * 1000),
    emvLand: col(() => 0),
    emvBldg: col(() => 0),
    yearBuilt: col(() => 1950),
    units: col(() => 1),
    useClass: col(() => 0),
    homestead: col((i) => (i % 3 === 0 ? 1 : 0)),
    saleYear: col(() => 0),
    saleValue: col(() => 0),
    finSqFt: col(() => 0),
    rental: col(() => 0),
    cx: col(() => 0),
    cy: col(() => 0),
    hw: col(() => 0),
    hh: col(() => 0),
    useClasses: ['Residential'],
    owners,
    licType: col((i) => (i % 4 === 0 ? (((i % 3) + 1) as 1 | 2 | 3) : 0)),
    licStatus: col((i) => (i % 4 === 0 ? 1 : 0)),
    licHolder: col(() => ''),
    licStatuses: ['', 'Issued', 'Withdrawn'],
    status: col((i) => i % 7),
    statusDate: col(() => 0),
    statusNote: col(() => ''),
    flags: col(() => 0),
    forfeitYear: col(() => 0),
    statuses,
  };
}

describe('simulateSecondCapture', () => {
  const planted = { status: 3, licence: 2, homestead: 1, tax: 1, owner: 1, value: 1, lot: 2 };
  it('plants a handful of edits and the diff finds exactly those kinds and that many', () => {
    const before = synthetic();
    const frozen = JSON.stringify(before);
    const sim = simulateSecondCapture(before);
    expect(JSON.stringify(before)).toBe(frozen);
    expect(sim.planted).toEqual(planted);
    const found: Record<string, number> = {};
    for (const r of diffLotTables(before, sim.table, '2026-12-07')) found[r.kind] = (found[r.kind] ?? 0) + 1;
    expect(found).toEqual(planted);
  });
  it('is deterministic', () => {
    expect(JSON.stringify(simulateSecondCapture(synthetic()).table)).toBe(JSON.stringify(simulateSecondCapture(synthetic()).table));
  });
  it('refuses a table without the status and licence columns, saying so', () => {
    const bare = synthetic();
    delete bare.status;
    expect(() => simulateSecondCapture(bare)).toThrow(/status/);
  });

  const real = join(root, 'public/property/parcels-table.json');
  it.skipIf(!existsSync(real))('on the baked table finds the planted kinds and count', () => {
    const t = JSON.parse(readFileSync(real, 'utf8')) as ParcelTable;
    const sim = simulateSecondCapture(t);
    const found: Record<string, number> = {};
    for (const r of diffLotTables(t, sim.table, '2026-12-07')) found[r.kind] = (found[r.kind] ?? 0) + 1;
    expect(found).toEqual(sim.planted);
    expect(sim.planted).toEqual(planted);
  });
});

describe('the contract', () => {
  const ok = () => buildChangesJson({ history: [], capturedOn: '2026-11-30', selection: selectRecent({ capturedOn: '2026-11-30', lots: [], inspections: [], permits: [], licences: [] }) });
  it('parseChangesJson returns a valid file and throws a readable error otherwise', () => {
    expect(parseChangesJson(ok()).generatedFrom.capturedOn).toBe('2026-11-30');
    expect(() => parseChangesJson({ ...ok(), format: 'other' })).toThrow(/changes\.json is not valid/);
    expect(() => parseChangesJson({ ...ok(), latest: [{ kind: 'colour' }] })).toThrow(/changes\.json is not valid/);
  });
  it('rejects a date that is not a real day and more history than the cap', () => {
    expect(ChangesJsonSchema.safeParse({ ...ok(), generatedFrom: { previousCapturedOn: '2026-13-01', capturedOn: '2026-11-30' } }).success).toBe(false);
    const rec = { ...REC };
    expect(ChangesJsonSchema.safeParse({ ...ok(), history: Array.from({ length: HISTORY_CAP + 1 }, () => rec) }).success).toBe(false);
  });
});
