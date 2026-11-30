import { describe, expect, it } from 'vitest';
import { diffLotTables, keyLots } from '../scripts/lib/property-changes.mjs';
import type { Owner, ParcelTable } from '../src/property/contract';

// The pure diff of two lot tables (issue #56): which lots changed status, licence, homestead, tax mark, taxpayer, value, or appeared or went away.
// Everything here is made-up data in the table's own columnar form; no cache and no clock.

const STATUSES = ['demolished', 'condemned', 'vacant', 'county-held', 'rental', 'homestead', 'unknown'];
const LIC_STATUSES = ['', 'Issued', 'Withdrawn'];

interface Row {
  pin: string;
  addr?: string;
  owner?: number;
  emv?: number;
  homestead?: 0 | 1;
  status?: string;
  note?: string;
  licType?: 0 | 1 | 2 | 3;
  licStatus?: string;
  flags?: number;
  forfeitYear?: number;
  /** 1 marks a piece of a lot counted on another row; leave out for a table with no piece column. */
  piece?: 0 | 1;
}

function owner(name: string, mail: string): Owner {
  return { name, aliases: [name], mail, parcels: 1, units: 1, value: 1, rentalParcels: 0, rentalUnits: 0, rentalValue: 0 };
}
const OWNERS = [owner('ALPHA LLC', 'PO BOX 1 DULUTH MN'), owner('BETA INC', '2 MAIN ST DULUTH MN'), owner('GAMMA', '')];

/** A columnar table from short row specs; `withStatus` and `withLicence` add the optional column sets. */
function table(rows: Row[], opts: { owners?: Owner[]; withStatus?: boolean; withLicence?: boolean } = {}): ParcelTable {
  const withStatus = opts.withStatus ?? true;
  const withLicence = opts.withLicence ?? true;
  const t: ParcelTable = {
    pin: rows.map((r) => r.pin),
    addr: rows.map((r) => r.addr ?? `${r.pin} Example St`),
    owner: rows.map((r) => r.owner ?? 0),
    emvTotal: rows.map((r) => r.emv ?? 200_000),
    emvLand: rows.map(() => 0),
    emvBldg: rows.map(() => 0),
    yearBuilt: rows.map(() => 1950),
    units: rows.map(() => 1),
    useClass: rows.map(() => 0),
    homestead: rows.map((r) => r.homestead ?? 0),
    saleYear: rows.map(() => 0),
    saleValue: rows.map(() => 0),
    finSqFt: rows.map(() => 0),
    rental: rows.map(() => 0),
    cx: rows.map(() => 0),
    cy: rows.map(() => 0),
    hw: rows.map(() => 0),
    hh: rows.map(() => 0),
    useClasses: ['Residential'],
    owners: opts.owners ?? OWNERS,
  };
  if (rows.some((r) => r.piece !== undefined)) t.piece = rows.map((r) => r.piece ?? 0);
  if (withLicence) {
    t.licStatuses = LIC_STATUSES;
    t.licType = rows.map((r) => r.licType ?? 0);
    t.licStatus = rows.map((r) => LIC_STATUSES.indexOf(r.licStatus ?? ''));
    t.licHolder = rows.map(() => '');
  }
  if (withStatus) {
    t.statuses = STATUSES;
    t.status = rows.map((r) => STATUSES.indexOf(r.status ?? 'unknown'));
    t.statusDate = rows.map(() => 0);
    t.statusNote = rows.map((r) => r.note ?? '');
    t.flags = rows.map((r) => r.flags ?? 0);
    t.forfeitYear = rows.map((r) => r.forfeitYear ?? 0);
  }
  return t;
}

const ON = '2026-12-07';
const A: Row = { pin: '010-0001-00010' };
const B: Row = { pin: '010-0002-00020' };
const C: Row = { pin: '010-0003-00030' };
const diff = (prev: Row[], next: Row[]) => diffLotTables(table(prev), table(next), ON);

describe('no change', () => {
  it('gives an empty list for identical tables', () => {
    expect(diff([A, B, C], [A, B, C])).toEqual([]);
  });
  it('gives an empty list when lots only moved position in the table', () => {
    expect(diff([A, B, C], [C, A, B])).toEqual([]);
  });
  it('does not read a shifted owner index as a change: the owner is compared by name and mailing address', () => {
    const prev = table([
      { ...A, owner: 0 },
      { ...B, owner: 1 },
    ]);
    const next = table(
      [
        { ...A, owner: 1 },
        { ...B, owner: 0 },
      ],
      { owners: [OWNERS[1] as Owner, OWNERS[0] as Owner] },
    );
    expect(diffLotTables(prev, next, ON)).toEqual([]);
  });
  it('ignores a value move under 10 percent, and one under 10,000 dollars', () => {
    const out = diff(
      [
        { ...A, emv: 500_000 },
        { ...B, emv: 40_000 },
      ],
      [
        { ...A, emv: 540_000 },
        { ...B, emv: 49_000 },
      ],
    );
    expect(out).toEqual([]);
  });
});

describe('status', () => {
  it('records a changed designation with both labels and both evidence notes', () => {
    const out = diff([{ ...A, status: 'unknown', note: '' }], [{ ...A, status: 'condemned', note: 'Placard inspection CK3:1: Placard, 2026-12-01' }]);
    expect(out).toEqual([
      { kind: 'status', pin: A.pin, addr: `${A.pin} Example St`, from: 'unknown', to: 'condemned', note: 'Was: no evidence note. Now: Placard inspection CK3:1: Placard, 2026-12-01', detectedOn: ON },
    ]);
  });
  it('carries both notes when both exist', () => {
    const out = diff([{ ...A, status: 'condemned', note: 'Placard 2024' }], [{ ...A, status: 'demolished', note: 'Wrecking permit finaled 2026' }]);
    expect(out[0]?.from).toBe('condemned');
    expect(out[0]?.to).toBe('demolished');
    expect(out[0]?.note).toBe('Was: Placard 2024. Now: Wrecking permit finaled 2026');
  });
  it('does not record a new evidence note under the same designation', () => {
    expect(diff([{ ...A, status: 'vacant', note: 'old' }], [{ ...A, status: 'vacant', note: 'new' }])).toEqual([]);
  });
  it('compares a designation by name, so a reordered designation list is not a change', () => {
    const prev = table([{ ...A, status: 'rental' }]);
    const next = table([{ ...A, status: 'rental' }]);
    next.statuses = [...STATUSES].reverse();
    next.status = [next.statuses.indexOf('rental')];
    expect(diffLotTables(prev, next, ON)).toEqual([]);
  });
  it('makes no status record when one of the tables has no status columns', () => {
    const prev = table([A], { withStatus: false });
    const next = table([{ ...A, status: 'condemned' }]);
    expect(diffLotTables(prev, next, ON)).toEqual([]);
  });
});

describe('licence', () => {
  it('records a licence that appeared', () => {
    const out = diff([A], [{ ...A, licType: 2, licStatus: 'Issued' }]);
    expect(out).toEqual([
      { kind: 'licence', pin: A.pin, addr: `${A.pin} Example St`, from: 'no licence', to: 'duplex licence, Issued', note: 'A rental licence appeared on this lot', detectedOn: ON },
    ]);
  });
  it('records a licence that went away', () => {
    const out = diff([{ ...A, licType: 1, licStatus: 'Issued' }], [A]);
    expect(out[0]).toMatchObject({ kind: 'licence', from: 'single family licence, Issued', to: 'no licence', note: 'The rental licence is no longer on record' });
  });
  it('records a changed licence status and a changed licence type', () => {
    const status = diff([{ ...A, licType: 1, licStatus: 'Issued' }], [{ ...A, licType: 1, licStatus: 'Withdrawn' }]);
    expect(status).toHaveLength(1);
    expect(status[0]).toMatchObject({ kind: 'licence', from: 'single family licence, Issued', to: 'single family licence, Withdrawn', note: 'The licence status changed' });
    const type = diff([{ ...A, licType: 1, licStatus: 'Issued' }], [{ ...A, licType: 3, licStatus: 'Issued' }]);
    expect(type[0]).toMatchObject({ kind: 'licence', note: 'The licence type changed', to: 'multi dwelling licence, Issued' });
  });
  it('compares the licence status by its text, not its index', () => {
    const prev = table([{ ...A, licType: 1, licStatus: 'Issued' }]);
    const next = table([{ ...A, licType: 1, licStatus: 'Issued' }]);
    next.licStatuses = ['', 'Withdrawn', 'Issued'];
    next.licStatus = [2];
    expect(diffLotTables(prev, next, ON)).toEqual([]);
  });
  it('makes no licence record when a table has no licence columns', () => {
    const prev = table([A], { withLicence: false });
    const next = table([{ ...A, licType: 1, licStatus: 'Issued' }]);
    expect(diffLotTables(prev, next, ON)).toEqual([]);
  });
});

describe('homestead', () => {
  it('records the flag turning on and off', () => {
    const on = diff([A], [{ ...A, homestead: 1 }]);
    expect(on).toEqual([{ kind: 'homestead', pin: A.pin, addr: `${A.pin} Example St`, from: 'no homestead flag', to: 'homestead flag', note: 'The county homestead flag was set', detectedOn: ON }]);
    const off = diff([{ ...A, homestead: 1 }], [A]);
    expect(off[0]).toMatchObject({ kind: 'homestead', from: 'homestead flag', to: 'no homestead flag', note: 'The county homestead flag was cleared' });
  });
});

describe('tax', () => {
  it('records delinquent turning on and off', () => {
    const on = diff([A], [{ ...A, flags: 1 }]);
    expect(on).toEqual([{ kind: 'tax', pin: A.pin, addr: `${A.pin} Example St`, from: 'not delinquent', to: 'delinquent', note: 'The county marked the property tax delinquent', detectedOn: ON }]);
    expect(diff([{ ...A, flags: 1 }], [A])[0]).toMatchObject({ kind: 'tax', from: 'delinquent', to: 'not delinquent' });
  });
  it('records a projected forfeiture appearing, and a changed forfeiture year', () => {
    const appear = diff([A], [{ ...A, flags: 2, forfeitYear: 2028 }]);
    expect(appear).toHaveLength(1);
    expect(appear[0]).toMatchObject({ kind: 'tax', from: 'no projected forfeiture', to: 'forfeiture projected for 2028' });
    const moved = diff([{ ...A, flags: 2, forfeitYear: 2028 }], [{ ...A, flags: 2, forfeitYear: 2029 }]);
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ kind: 'tax', from: 'forfeiture projected for 2028', to: 'forfeiture projected for 2029' });
  });
  it('gives one record per changed thing', () => {
    const out = diff([A], [{ ...A, flags: 3, forfeitYear: 2028 }]);
    expect(out.map((r) => r.to).sort()).toEqual(['delinquent', 'forfeiture projected for 2028']);
  });
  it('ignores the other flag bits (an older demolition, a closed condemnation)', () => {
    expect(diff([A], [{ ...A, flags: 4 | 8 }])).toEqual([]);
  });
});

describe('owner', () => {
  it('records a changed taxpayer name', () => {
    const out = diff([{ ...A, owner: 0 }], [{ ...A, owner: 1 }]);
    expect(out).toEqual([
      { kind: 'owner', pin: A.pin, addr: `${A.pin} Example St`, from: 'ALPHA LLC (PO BOX 1 DULUTH MN)', to: 'BETA INC (2 MAIN ST DULUTH MN)', note: 'The taxpayer of record changed', detectedOn: ON },
    ]);
  });
  it('records the same name at a new mailing address', () => {
    const next = table([{ ...A, owner: 0 }], { owners: [owner('ALPHA LLC', '9 OTHER RD DULUTH MN')] });
    const out = diffLotTables(table([{ ...A, owner: 0 }]), next, ON);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'owner', from: 'ALPHA LLC (PO BOX 1 DULUTH MN)', to: 'ALPHA LLC (9 OTHER RD DULUTH MN)' });
  });
  it('writes an owner with no mailing address as the bare name', () => {
    const out = diff([{ ...A, owner: 0 }], [{ ...A, owner: 2 }]);
    expect(out[0]?.to).toBe('GAMMA');
  });
});

describe('value', () => {
  it('records a move of at least 10 percent and 10,000 dollars, up or down', () => {
    const up = diff([{ ...A, emv: 200_000 }], [{ ...A, emv: 250_000 }]);
    expect(up).toEqual([{ kind: 'value', pin: A.pin, addr: `${A.pin} Example St`, from: '$200,000', to: '$250,000', note: 'The estimated market value rose 25%', detectedOn: ON }]);
    expect(diff([{ ...A, emv: 250_000 }], [{ ...A, emv: 200_000 }])[0]?.note).toBe('The estimated market value fell 20%');
  });
  it('treats exactly 10 percent and exactly 10,000 dollars as a change, one dollar under as noise', () => {
    expect(diff([{ ...A, emv: 100_000 }], [{ ...A, emv: 110_000 }])).toHaveLength(1);
    expect(diff([{ ...A, emv: 100_000 }], [{ ...A, emv: 109_999 }])).toHaveLength(0);
    expect(diff([{ ...A, emv: 200_000 }], [{ ...A, emv: 209_999 }])).toHaveLength(0);
  });
  it('reads a value that appears from nothing (0 before) as a change when it is 10,000 dollars or more', () => {
    const out = diff([{ ...A, emv: 0 }], [{ ...A, emv: 30_000 }]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ from: 'unknown', to: '$30,000', note: 'The estimated market value appeared' });
  });
});

describe('lot', () => {
  it('records a lot that appeared and a lot that went away, and nothing else for them', () => {
    const out = diff([A, B], [B, C]);
    expect(out.map((r) => `${r.kind}:${r.pin}:${r.from}>${r.to}`)).toEqual([`lot:${A.pin}:on record>not on record`, `lot:${C.pin}:not on record>on record`]);
    expect(out[0]?.note).toBe('The lot is no longer in the county records');
    expect(out[1]?.note).toBe('The lot appeared in the county records');
  });
});

describe('duplicate lot numbers', () => {
  it('keys a repeated lot number on the number plus the row order among its duplicates', () => {
    const keys = keyLots(table([A, { ...A, addr: 'second' }, B, { ...A, addr: 'third' }]));
    expect([...keys.keys()]).toEqual([A.pin, `${A.pin}#1`, B.pin, `${A.pin}#2`]);
  });
  it('compares the first duplicate with the first and the second with the second', () => {
    const prev = [
      { ...A, addr: 'one', emv: 100_000 },
      { ...A, addr: 'two', emv: 100_000 },
    ];
    const next = [
      { ...A, addr: 'one', emv: 100_000 },
      { ...A, addr: 'two', emv: 200_000 },
    ];
    const out = diff(prev, next);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'value', addr: 'two', pin: A.pin });
  });
  it('records a third duplicate that appeared as a lot', () => {
    const out = diff([A, { ...A, addr: 'two' }], [A, { ...A, addr: 'two' }, { ...A, addr: 'three' }]);
    expect(out.map((r) => `${r.kind}:${r.addr}`)).toEqual(['lot:three']);
  });
  it('leaves a lot with no lot number out of the comparison', () => {
    expect(diff([{ pin: '' }, A], [{ pin: '', emv: 1_000_000 }, A])).toEqual([]);
  });
});

describe('lot pieces (one lot number on several map features)', () => {
  const lot = (over: Row = A): Row[] => [
    { ...over, piece: 0, addr: 'one' },
    { ...over, piece: 1, addr: 'two' },
    { ...over, piece: 1, addr: 'three' },
  ];
  it('reports a change found on every piece of a lot once, on the primary row', () => {
    const out = diff(lot({ ...A, emv: 100_000 }), lot({ ...A, emv: 300_000 }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'value', pin: A.pin, addr: 'one' });
  });
  it('reports a status change of a lot with pieces once', () => {
    const out = diff(lot({ ...A, status: 'unknown' }), lot({ ...A, status: 'condemned', note: 'Placard' }));
    expect(out.map((r) => r.kind)).toEqual(['status']);
  });
  it('finds the primary row when it is not the first row of the number', () => {
    const rows = (emv: number): Row[] => [
      { ...A, piece: 1, addr: 'two', emv },
      { ...A, piece: 0, addr: 'one', emv },
    ];
    const out = diff(rows(100_000), rows(300_000));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'value', addr: 'one' });
  });
  it('does not report a lot that gained or lost a piece as a lot that appeared or went away', () => {
    expect(diff([{ ...A, piece: 0 }], lot())).toEqual([]);
    expect(diff(lot(), [{ ...A, piece: 0 }])).toEqual([]);
  });
  it('still reports a whole lot that went away, once', () => {
    const out = diff([...lot(), { ...B, piece: 0 }], [{ ...B, piece: 0 }]);
    expect(out.map((r) => `${r.kind}:${r.pin}`)).toEqual([`lot:${A.pin}`]);
  });
  it('compares a table with a piece column to an older table with none, by lot', () => {
    const older = diffLotTables(
      table([
        { ...A, addr: 'one' },
        { ...A, addr: 'two' },
      ]),
      table(lot()),
      ON,
    );
    expect(older).toEqual([]);
    const changed = diffLotTables(
      table([
        { ...A, addr: 'one', emv: 100_000 },
        { ...A, addr: 'two', emv: 100_000 },
      ]),
      table(lot({ ...A, emv: 300_000 })),
      ON,
    );
    expect(changed.map((r) => r.kind)).toEqual(['value']);
  });
});

describe('output', () => {
  const prev = [
    { ...A, status: 'unknown' },
    { ...B, homestead: 1 as const },
    { ...C, emv: 100_000 },
  ];
  const next = [{ ...A, status: 'condemned', flags: 1 }, { ...B, homestead: 0 as const }, { ...C, emv: 300_000 }, { pin: '010-0009-00090' }];
  it('is sorted by lot number, then kind, in code-unit order', () => {
    const out = diff(prev, next);
    expect(out.map((r) => `${r.pin}|${r.kind}`)).toEqual([`${A.pin}|status`, `${A.pin}|tax`, `${B.pin}|homestead`, `${C.pin}|value`, '010-0009-00090|lot']);
  });
  it('is the same whatever order the rows of either table come in', () => {
    const a = diff(prev, next);
    const b = diff([...prev].reverse(), [...next].reverse());
    expect(b).toEqual(a);
  });
  it('stamps every record with the detection date it was given', () => {
    const out = diffLotTables(table(prev), table(next), '2027-01-15');
    expect(out.filter((r) => r.detectedOn !== '2027-01-15')).toHaveLength(0);
  });
  it('does not change its inputs', () => {
    const p = table(prev);
    const n = table(next);
    const before = JSON.stringify([p, n]);
    diffLotTables(p, n, ON);
    expect(JSON.stringify([p, n])).toBe(before);
  });
});
