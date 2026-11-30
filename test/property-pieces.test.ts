import { describe, expect, it } from 'vitest';
import { ParcelTableSchema, ParcelsJsonSchema, RENTAL_LICENSED, type ParcelTable } from '../src/property/contract';
import { propertyMismatch } from '../src/property/propertyData';
import {
  condemnedOrVacantAlsoLicensed,
  condemnedOrVacantByOwner,
  datasetSummary,
  licensedTotals,
  lotIndexByPin,
  lotsWithoutBuilding,
  rankOwners as rankPageOwners,
  statusBoxLots,
  statusLegend,
  stackedPieces,
} from '../src/property/rules';
import { copyPrimaryRecords, expandFromPrimaries, groupOwners, lotPieces, pieceDisagreements, rankOwners } from '../scripts/lib/property.mjs';
import { FIXTURE_GRID, fixtureSidecar, fixtureTable } from './fixtures/property/fixture';

// One lot number on several map features (issue #55 follow-up). The county publishes some lots as several features (pieces) with the same lot number
// and the same attributes. One lot is one count: every total is taken over the primary row of each lot number, and the pieces stay in the table with
// the lot's full record. Made-up data only.

const rowsOf = (spec: [pin: string, value: number, objectId: number][]) => spec.map(([pin, value, objectId]) => ({ pin, value, objectId }));

describe('the primary row of a lot number', () => {
  it('makes every row primary when no lot number repeats', () => {
    const p = lotPieces(
      rowsOf([
        ['a', 5, 1],
        ['b', 5, 2],
        ['c', 5, 3],
      ]),
    );
    expect(Array.from(p.piece)).toEqual([0, 0, 0]);
    expect(Array.from(p.primaries)).toEqual([0, 1, 2]);
    expect(p).toMatchObject({ lots: 3, features: 3, piecesOfRepeatedLots: 0, repeatedLotNumbers: 0 });
  });
  it('takes the row with the largest value as the lot record, whatever the row order', () => {
    const p = lotPieces(
      rowsOf([
        ['a', 100, 1],
        ['a', 300, 2],
        ['a', 200, 3],
        ['b', 1, 4],
      ]),
    );
    expect(Array.from(p.piece)).toEqual([1, 0, 1, 0]);
    expect(Array.from(p.primaryOf)).toEqual([1, 1, 1, 3]);
    expect(p).toMatchObject({ lots: 2, features: 4, piecesOfRepeatedLots: 2, repeatedLotNumbers: 1 });
  });
  it('breaks a tie in value by the lowest object id, not by row order', () => {
    const p = lotPieces(
      rowsOf([
        ['a', 100, 9],
        ['a', 100, 4],
        ['a', 100, 7],
      ]),
    );
    expect(Array.from(p.piece)).toEqual([1, 0, 1]);
  });
  it('never joins rows with no lot number: each is its own lot', () => {
    const p = lotPieces(
      rowsOf([
        ['', 1, 1],
        ['', 1, 2],
        ['a', 1, 3],
      ]),
    );
    expect(Array.from(p.piece)).toEqual([0, 0, 0]);
    expect(p.lots).toBe(3);
  });
  it('lists the primary rows in row order and gives each row its slot among them', () => {
    const p = lotPieces(
      rowsOf([
        ['a', 1, 1],
        ['b', 9, 2],
        ['a', 5, 3],
        ['b', 2, 4],
      ]),
    );
    expect(Array.from(p.primaries)).toEqual([1, 2]);
    expect(Array.from(p.slotOf)).toEqual([1, 0, 1, 0]);
  });
  it('gives the same answer for the same rows', () => {
    const rows = rowsOf([
      ['a', 1, 1],
      ['a', 1, 2],
      ['b', 3, 3],
    ]);
    expect(JSON.stringify(lotPieces(rows))).toBe(JSON.stringify(lotPieces(rows)));
  });
});

describe('what a lot number keeps from its primary row', () => {
  const rec = (over: Record<string, unknown> = {}) => ({
    addr: '1 A ST',
    taxName: 'ALPHA',
    ownerName: '',
    mail: ['PO BOX 1'],
    emvLand: 1,
    emvBldg: 2,
    emvTotal: 3,
    yearBuilt: 1900,
    units: 2,
    useClass: 'X',
    homestead: false,
    saleYear: 2000,
    saleValue: 10,
    finSqFt: 5,
    rings: [[[0, 0]]],
    ...over,
  });
  it('counts the lots whose pieces disagree, and on which fields', () => {
    const rows = [rec(), rec({ saleValue: 7 }), rec({ taxName: 'BETA' }), rec({ saleValue: 1 }), rec()];
    const primaryOf = [0, 0, 2, 2, 4];
    const d = pieceDisagreements(rows, Uint32Array.from(primaryOf));
    expect(d.lots).toBe(2);
    expect(d.byField).toEqual({ saleValue: 2, taxName: 1 });
  });
  it('copies the record onto each piece and keeps the piece own outline', () => {
    const rows = [rec({ rings: [[[1, 1]]] }), rec({ saleValue: 7, emvTotal: 99, rings: [[[2, 2]]] })];
    copyPrimaryRecords(rows, Uint32Array.from([0, 0]));
    expect(rows[1]).toMatchObject({ saleValue: 10, emvTotal: 3, taxName: 'ALPHA', rings: [[[2, 2]]] });
  });
  it('spreads a per-primary list over every row of the lot', () => {
    const p = lotPieces(
      rowsOf([
        ['a', 1, 1],
        ['b', 9, 2],
        ['a', 5, 3],
      ]),
    );
    expect(expandFromPrimaries(p, ['lot b', 'lot a'])).toEqual(['lot a', 'lot b', 'lot a']);
  });
});

describe('owners over lot pieces', () => {
  const lots: { taxName: string; ownerName: string; mail: string[]; piece: 0 | 1 }[] = [
    { taxName: 'ALPHA LLC', ownerName: '', mail: ['PO BOX 1'], piece: 0 },
    { taxName: 'ALPHA LLC', ownerName: '', mail: ['PO BOX 1'], piece: 1 },
    { taxName: 'ALPHA LLC', ownerName: '', mail: ['PO BOX 1'], piece: 1 },
    { taxName: 'BETA', ownerName: '', mail: ['2 MAIN ST'], piece: 0 },
  ];
  it('keeps a piece among the members of its owner (the owner column covers every row)', () => {
    const g = groupOwners(lots);
    expect(g.map((x) => x.members)).toEqual([[0, 1, 2], [3]]);
  });
  it('does not let pieces vote on the display spelling or the mailing address', () => {
    const g = groupOwners([
      { taxName: 'ALPHA LLC', ownerName: '', mail: ['PO BOX 1'], piece: 0 as const },
      { taxName: 'ALPHA L L C', ownerName: '', mail: ['P.O. BOX 1'], piece: 1 as const },
      { taxName: 'ALPHA L L C', ownerName: '', mail: ['P.O. BOX 1'], piece: 1 as const },
    ]);
    expect(g[0]?.name).toBe('ALPHA LLC');
    expect(g[0]?.mail).toBe('PO BOX 1');
  });
  it('totals each owner over primary rows only: lots, units, value and the rental counts', () => {
    const groups = groupOwners(lots);
    const { owners, lotOwner } = rankOwners(
      groups,
      [
        { units: 2, value: 100, rental: 1, piece: 0 },
        { units: 2, value: 100, rental: 1, piece: 1 },
        { units: 2, value: 100, rental: 1, piece: 1 },
        { units: 1, value: 50, rental: 0, piece: 0 },
      ],
      'roster',
    );
    expect(owners[0]).toMatchObject({ name: 'ALPHA LLC', parcels: 1, units: 2, value: 100, rentalParcels: 1, rentalUnits: 2, rentalValue: 100 });
    expect(owners[1]).toMatchObject({ name: 'BETA', parcels: 1, units: 1, value: 50, rentalParcels: 0 });
    expect(Array.from(lotOwner)).toEqual([0, 0, 0, 1]);
  });
  it('counts every row when no piece flag is given (older callers)', () => {
    const groups = groupOwners([
      { taxName: 'A', ownerName: '', mail: [] },
      { taxName: 'A', ownerName: '', mail: [] },
    ]);
    const { owners } = rankOwners(
      groups,
      [
        { units: 1, value: 1, rental: 0 },
        { units: 1, value: 1, rental: 0 },
      ],
      'roster',
    );
    expect(owners[0]?.parcels).toBe(2);
  });
});

// ---- the contract and the page ---------------------------------------------------------------------------------------------------------

/** The made-up 36-lot table with lots 1, 2 and 7 turned into pieces of lots 0, 0 and 6 (same record, so the same owner, rental mark and value). */
function withPieces(): ParcelTable {
  const t = fixtureTable();
  const primaryOf = new Map([
    [1, 0],
    [2, 0],
    [7, 6],
  ]);
  for (const [piece, primary] of primaryOf) {
    t.pin[piece] = t.pin[primary] as string;
    for (const col of ['owner', 'emvTotal', 'emvLand', 'emvBldg', 'yearBuilt', 'units', 'useClass', 'homestead', 'rental'] as const)
      (t[col] as number[])[piece] = (t[col] as number[])[primary] as number;
  }
  return { ...t, piece: t.pin.map((_, i) => (primaryOf.has(i) ? 1 : 0)) as (0 | 1)[] };
}

describe('the contract takes the piece column and the lot counts', () => {
  it('parses a table with a piece column of 0 and 1, one entry per row, and the table without it', () => {
    expect(ParcelTableSchema.safeParse(withPieces()).success).toBe(true);
    expect(ParcelTableSchema.safeParse(fixtureTable()).success).toBe(true);
  });
  it('refuses a piece column of the wrong length or with another value', () => {
    expect(ParcelTableSchema.safeParse({ ...withPieces(), piece: [0, 1] }).success).toBe(false);
    expect(ParcelTableSchema.safeParse({ ...withPieces(), piece: withPieces().piece?.map(() => 2) }).success).toBe(false);
  });
  it('parses the sidecar counts lots, features and piecesOfRepeatedLots, and still parses a sidecar without them', () => {
    const base = fixtureSidecar(fixtureTable(), 160, 'roster');
    expect(ParcelsJsonSchema.safeParse(base).success).toBe(true);
    expect(ParcelsJsonSchema.safeParse({ ...base, counts: { ...base.counts, lots: 33, features: 36, piecesOfRepeatedLots: 3 } }).success).toBe(true);
    expect(ParcelsJsonSchema.safeParse({ ...base, counts: { ...base.counts, lots: -1 } }).success).toBe(false);
  });
  it('tells a sidecar whose lot count is not the number of primary rows from its table', () => {
    const t = withPieces();
    const side = fixtureSidecar(t, 160, 'roster');
    const ok = { ...side, counts: { ...side.counts, lots: 33, features: 36, piecesOfRepeatedLots: 3 } };
    expect(propertyMismatch(ok, t, 160, 40, FIXTURE_GRID)).toBeNull();
    expect(propertyMismatch({ ...ok, counts: { ...ok.counts, lots: 34 } }, t, 160, 40, FIXTURE_GRID)).toMatch(/34 lots, the table has 33/);
    expect(propertyMismatch({ ...ok, counts: { ...ok.counts, features: 35 } }, t, 160, 40, FIXTURE_GRID)).toMatch(/35 features/);
  });
});

describe('the page counts lots, not map pieces', () => {
  const t = withPieces();
  it('words the summary in lots first and map pieces after, only when there are pieces', () => {
    const side = fixtureSidecar(t, 160, 'roster');
    const withLots = { ...side, counts: { ...side.counts, parcels: 69214, owners: 36392, lots: 68378, features: 69214, piecesOfRepeatedLots: 836 } };
    // A sidecar with no cache block keeps the single capture date after the counts.
    expect(datasetSummary(withLots)[0]).toBe('68,378 county lots (69,214 map pieces), 36,392 owners after grouping, captured 2026-11-30.');
    const cached = { ...withLots, cache: { maxAgeDays: 7, sources: [{ name: 'lot records', publisher: 'St. Louis County', capturedOn: '2026-11-30', expiresOn: '2026-12-07' }] } };
    expect(datasetSummary(cached)[0]).toBe('68,378 county lots (69,214 map pieces), 36,392 owners after grouping.');
    const noPieces = { ...side, counts: { ...side.counts, parcels: 36, lots: 36, features: 36, piecesOfRepeatedLots: 0 } };
    expect(datasetSummary(noPieces)[0]).toBe('36 county lots, 8 owners after grouping, captured 2026-11-30.');
  });
  it('totals the licensed lots of an owner over primary rows', () => {
    const lic = licensedTotals(t);
    // Lot 0 is licensed in the fixture; its two pieces carry the same mark and must not add to the owner's totals.
    expect(t.rental[0]).toBe(RENTAL_LICENSED);
    const wantLots = new Array<number>(t.owners.length).fill(0);
    const wantValue = new Array<number>(t.owners.length).fill(0);
    t.pin.forEach((_, i) => {
      if (t.rental[i] !== RENTAL_LICENSED || t.piece?.[i] !== 0) return;
      wantLots[t.owner[i] as number]! += 1;
      wantValue[t.owner[i] as number]! += t.emvTotal[i] as number;
    });
    const wrong = t.owners.filter((_, o) => lic.lots[o] !== wantLots[o] || lic.value[o] !== wantValue[o]).length;
    expect(wrong).toBe(0);
    const allRows = licensedTotals({ ...t, piece: undefined });
    expect(Array.from(allRows.lots).reduce((a, b) => a + b, 0) - Array.from(lic.lots).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });
  it('ranks owners by licensed lots counted once per lot', () => {
    const rows = rankPageOwners(t, 'roster', 'lots');
    const total = rows.reduce((a, r) => a + r.rentalLots, 0);
    expect(total).toBe(t.rental.filter((r, i) => r === RENTAL_LICENSED && t.piece?.[i] === 0).length);
  });
  it('counts a designation, a condemned or vacant lot and a licensed condemned lot once per lot', () => {
    const base = withPieces();
    const status = base.pin.map((_, i) => (i === 1 || i === 2 || i === 4 ? 1 : 6));
    const s: ParcelTable = {
      ...base,
      status,
      statusDate: status.map(() => 0),
      statusNote: status.map(() => ''),
      flags: status.map(() => 0),
      forfeitYear: status.map(() => 0),
      statuses: ['demolished', 'condemned', 'vacant', 'county-held', 'rental', 'homestead', 'unknown'],
    };
    // Rows 1 and 2 are pieces of lot 0 and carry its record (condemned here only for the test); row 4 is a lot of its own.
    const legend = statusLegend(s, fixtureSidecar(s, 160));
    expect(legend[1]?.count).toBe(1);
    expect(legend.reduce((a, r) => a + r.count, 0)).toBe(33);
    expect(condemnedOrVacantByOwner(s, 15).reduce((a, r) => a + r.count, 0)).toBe(1);
    const licensed: ParcelTable = { ...s, rental: s.rental.map((_, i) => (i === 1 || i === 2 || i === 4 ? RENTAL_LICENSED : 0)) as ParcelTable['rental'] };
    expect(condemnedOrVacantAlsoLicensed(licensed)).toBe(1);
  });
  describe('ground boxes of pieces drawn over each other', () => {
    // Rows 1 and 2 are pieces of lot 0. Row 1 has exactly lot 0's outline box (a twin: the county draws some pieces over each other); row 2 has its own place.
    const base = withPieces();
    const twin: ParcelTable = { ...base, cx: [...base.cx], cy: [...base.cy], hw: [...base.hw], hh: [...base.hh] };
    for (const col of ['cx', 'cy', 'hw', 'hh'] as const) twin[col][1] = twin[col][0] as number;
    const building = Uint32Array.of(0);
    it('names the piece that sits exactly on an earlier row of its lot number', () => {
      expect([...stackedPieces(twin)]).toEqual([[1, 0]]);
      expect(stackedPieces(fixtureTable()).size).toBe(0);
    });
    it('draws one box for twins and none for a place that has a building, and still a box for a piece with its own place', () => {
      expect(lotsWithoutBuilding(building, [0, 1, 2], twin)).toEqual([2]);
      expect(lotsWithoutBuilding(new Uint32Array(0), [0, 1, 2], twin)).toEqual([0, 2]);
      expect(lotsWithoutBuilding(building, [0, 1, 2])).toEqual([1, 2]);
    });
    it('does the same for the status boxes', () => {
      const status = twin.pin.map((_, i) => (i <= 2 ? 0 : 6));
      const s: ParcelTable = {
        ...twin,
        status,
        statusDate: status.map(() => 0),
        statusNote: status.map(() => ''),
        flags: status.map(() => 0),
        forfeitYear: status.map(() => 0),
        statuses: ['demolished', 'condemned', 'vacant', 'county-held', 'rental', 'homestead', 'unknown'],
      };
      expect(statusBoxLots(s, building)).toEqual([2]);
      expect(statusBoxLots(s, new Uint32Array(0))).toEqual([0, 2]);
    });
  });
  it('finds a lot number at its primary row when the first row of the number is a piece', () => {
    const base = fixtureTable();
    const dup = { ...base, pin: [...base.pin], piece: base.pin.map((_, i) => (i === 2 ? 1 : 0)) as (0 | 1)[] };
    dup.pin[10] = dup.pin[2] as string;
    expect(lotIndexByPin(dup).get(dup.pin[2] as string)).toBe(10);
  });
});
