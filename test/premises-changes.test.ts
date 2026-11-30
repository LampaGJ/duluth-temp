import { describe, expect, it } from 'vitest';
import { CHANGE_KINDS, RECENT_KINDS, buildChangesJson, comparableSources, diffPremises, selectRecent } from '../scripts/lib/property-changes.mjs';
import { ChangesJsonSchema, CHANGE_KINDS as PAGE_CHANGE_KINDS, RECENT_KINDS as PAGE_RECENT_KINDS, RecentRecordSchema } from '../src/property/contract';

// Liquor licences in the change feed (issue #57): a licence that appeared on a lot, left a lot or changed category between two bakes, and the council matters of the
// last 90 days. Pure: made-up tables and licence lists, no cache and no clock.

const table = (rows: { pin: string; addr: string }[]) => ({ pin: rows.map((r) => r.pin), addr: rows.map((r) => r.addr) });
const premises = (licences: { category: number; trade: string; licensee?: string; lot: number }[]) => ({
  categories: ['On Sale Intoxicating', 'Off Sale', 'Brewer/Microdistiller/Cidery'],
  licences: licences.map((l) => ({ licensee: 'Someone Inc.', ...l })),
});

const T = table([
  { pin: '010-0001-00001', addr: '1 MAIN ST' },
  { pin: '010-0001-00002', addr: '2 MAIN ST' },
  { pin: '010-0001-00003', addr: '3 MAIN ST' },
]);
const diff = (before: ReturnType<typeof premises>, after: ReturnType<typeof premises>, nextTable = T) =>
  diffPremises({ previous: { table: T, premises: before }, next: { table: nextTable, premises: after }, detectedOn: '2026-12-07' });

describe('the kinds are declared once on each side', () => {
  it('the bake and the page agree on the change kinds and the recent kinds, and both have the new ones', () => {
    expect([...CHANGE_KINDS]).toEqual([...PAGE_CHANGE_KINDS]);
    expect([...RECENT_KINDS]).toEqual([...PAGE_RECENT_KINDS]);
    expect(CHANGE_KINDS).toContain('premises');
    expect(RECENT_KINDS).toContain('council');
  });
});

describe('diffPremises', () => {
  it('reports a licence that appeared on a lot, once, with the lot number, address and the date given', () => {
    const r = diff(premises([]), premises([{ category: 0, trade: 'Alpine Bar', lot: 1 }]));
    expect(r).toEqual([
      {
        kind: 'premises',
        pin: '010-0001-00002',
        addr: '2 MAIN ST',
        from: 'no liquor licence',
        to: 'Alpine Bar (On Sale Intoxicating)',
        note: 'A liquor licence appeared on this lot',
        detectedOn: '2026-12-07',
      },
    ]);
  });

  it('reports a licence that left a lot', () => {
    const r = diff(premises([{ category: 1, trade: 'Corner Liquor', lot: 0 }]), premises([]));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ pin: '010-0001-00001', from: 'Corner Liquor (Off Sale)', to: 'no liquor licence', note: 'A liquor licence left this lot' });
  });

  it('reports a licence that changed category as one change, by trade name', () => {
    const r = diff(premises([{ category: 1, trade: 'Vikre', lot: 2 }]), premises([{ category: 2, trade: 'VIKRE', lot: 2 }]));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ from: 'Vikre (Off Sale)', to: 'VIKRE (Brewer/Microdistiller/Cidery)', note: 'A liquor licence changed category' });
  });

  it('compares by normalised trade name and category: a licensee change, a spelling of the punctuation or a legal suffix is no change', () => {
    const before = premises([{ category: 0, trade: "Grandma's Saloon & Grill", licensee: 'Grandmas Inc', lot: 0 }]);
    const after = premises([{ category: 0, trade: 'Grandmas Saloon and Grill LLC', licensee: 'New Owner LLC', lot: 0 }]);
    expect(diff(before, after)).toEqual([]);
  });

  it('uses the licensee name when a row has no trade name', () => {
    const r = diff(premises([]), premises([{ category: 0, trade: '', licensee: 'Only Licensee LLC', lot: 0 }]));
    expect(r[0]?.to).toBe('Only Licensee LLC (On Sale Intoxicating)');
  });

  it('reports a lot once even when several of its licences changed', () => {
    const r = diff(
      premises([]),
      premises([
        { category: 0, trade: 'A Bar', lot: 0 },
        { category: 2, trade: 'A Brewery', lot: 0 },
      ]),
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ from: 'no liquor licence', to: 'A Bar (On Sale Intoxicating); A Brewery (Brewer/Microdistiller/Cidery)', note: 'A liquor licence appeared on this lot' });
  });

  it('says the licences changed when one came and another went on the same lot', () => {
    const r = diff(premises([{ category: 0, trade: 'Old Place', lot: 0 }]), premises([{ category: 0, trade: 'New Place', lot: 0 }]));
    expect(r).toHaveLength(1);
    expect(r[0]?.note).toBe('The liquor licences on this lot changed');
  });

  it('ignores licences that are not placed on a lot, and finds a lot again by its lot number when the rows moved', () => {
    expect(diff(premises([{ category: 0, trade: 'X', lot: -1 }]), premises([{ category: 0, trade: 'Y', lot: -1 }]))).toEqual([]);
    const moved = table([
      { pin: '010-0001-00003', addr: '3 MAIN ST' },
      { pin: '010-0001-00001', addr: '1 MAIN ST' },
    ]);
    // Before: lot index 0 of T is 00001. After: lot index 1 of `moved` is 00001 too, so nothing changed.
    expect(diff(premises([{ category: 0, trade: 'X', lot: 0 }]), premises([{ category: 0, trade: 'X', lot: 1 }]), moved)).toEqual([]);
  });

  it('is sorted by lot number and gives the same records twice', () => {
    const after = premises([
      { category: 0, trade: 'B', lot: 2 },
      { category: 0, trade: 'A', lot: 0 },
    ]);
    const a = diff(premises([]), after);
    expect(a.map((r) => r.pin)).toEqual(['010-0001-00001', '010-0001-00003']);
    expect(JSON.stringify(diff(premises([]), after))).toBe(JSON.stringify(a));
  });
});

describe('comparableSources', () => {
  const s = (name: string, capturedOn: string) => ({ name, capturedOn });
  it('keeps the sources the earlier bake also had, so a source added since is not a changed capture', () => {
    const previous = [s('lot records', '2026-11-30'), s('rental licences', '2026-11-30')];
    const next = [s('lot records', '2026-11-30'), s('rental licences', '2026-11-30'), s('liquor licences', '2026-11-30'), s('named places', '2026-11-30')];
    expect(comparableSources(previous, next)).toEqual(previous);
  });
  it('keeps a source whose date moved, and a source the new bake lacks stays visible as a difference by the count', () => {
    const previous = [s('a', '2026-11-30'), s('b', '2026-11-30')];
    expect(comparableSources(previous, [s('a', '2026-12-07'), s('b', '2026-11-30'), s('c', '2026-12-07')])).toEqual([s('a', '2026-12-07'), s('b', '2026-11-30')]);
    expect(comparableSources(previous, [s('a', '2026-11-30')])).toEqual([s('a', '2026-11-30')]);
  });
});

describe('selectRecent: council matters', () => {
  const matter = (over: Record<string, unknown> = {}) => ({
    id: 1,
    file: 'AGT1',
    date: '2026-11-10',
    title: 'Temporary Liquor License for Pizza Luce',
    pin: '010-0001-00002',
    addr: '2 MAIN ST',
    ...over,
  });
  const pick = (council: ReturnType<typeof matter>[]) => selectRecent({ capturedOn: '2026-11-30', lots: [], inspections: [], permits: [], licences: [], council });

  it('lists the council matters of the 90 days before the capture, newest first, with the file number and the title', () => {
    const r = pick([matter({ id: 1, date: '2026-10-01' }), matter({ id: 2, file: '26-0900R', date: '2026-11-20', title: 'RESOLUTION APPROVING THE ISSUANCE OF A LIQUOR LICENSE', pin: '', addr: '' })]);
    expect(r.counts.council).toBe(2);
    expect(r.recent.map((x) => [x.kind, x.date, x.pin, x.what])).toEqual([
      ['council', '2026-11-20', '', '26-0900R: RESOLUTION APPROVING THE ISSUANCE OF A LIQUOR LICENSE'],
      ['council', '2026-10-01', '010-0001-00002', 'AGT1: Temporary Liquor License for Pizza Luce'],
    ]);
    expect(r.recent[0]?.source).toBe('City council (Legistar)');
  });

  it('leaves out a matter older than the window or dated after the capture, and counts the later ones as such', () => {
    const r = pick([matter({ id: 1, date: '2026-01-01' }), matter({ id: 2, date: '2026-12-15' })]);
    expect(r.recent).toEqual([]);
    expect(r.skipped.afterCapture).toBe(1);
  });

  it('does not count a council matter that names no lot as unplaced: the matter is still a council record', () => {
    const r = pick([matter({ pin: '', addr: '' })]);
    expect(r.skipped.unplaced).toBe(0);
    expect(r.recent).toHaveLength(1);
  });

  it('lists a matter once and cuts a very long title', () => {
    const long = 'X'.repeat(500);
    const r = pick([matter({ id: 5 }), matter({ id: 5 }), matter({ id: 6, title: long })]);
    expect(r.recent).toHaveLength(2);
    expect(Math.max(...r.recent.map((x) => x.what.length))).toBeLessThanOrEqual(240);
  });

  it('gives the page contract a record it accepts: a council matter may have no lot, another kind may not', () => {
    const r = pick([matter({ pin: '', addr: '' })]);
    expect(RecentRecordSchema.safeParse(r.recent[0]).success).toBe(true);
    expect(RecentRecordSchema.safeParse({ ...r.recent[0], kind: 'placard' }).success).toBe(false);
  });

  it('is part of a changes file the page schema accepts, with the new kinds counted', () => {
    const selection = pick([matter()]);
    const json = buildChangesJson({ history: [], capturedOn: '2026-11-30', selection });
    expect(ChangesJsonSchema.safeParse(json).success).toBe(true);
    expect(json.counts.premises).toBe(0);
    expect(json.recentCounts.council).toBe(1);
  });
});
