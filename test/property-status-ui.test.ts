import { describe, expect, it } from 'vitest';
import {
  FLAG_CONDEMNATION_CLOSED,
  FLAG_DELINQUENT,
  FLAG_OLDER_DEMOLITION,
  FLAG_PROJECTED_FORFEIT,
  NO_PARCEL,
  ParcelTableSchema,
  ParcelsJsonSchema,
  RENTAL_LICENSED,
  type ParcelTable,
} from '../src/property/contract';
import {
  CODE_NONE,
  STATUS_CAVEAT,
  STATUS_CSS,
  STATUS_LABELS,
  alsoLicensedLine,
  buildingCodes,
  condemnedOrVacantByOwner,
  condemnedOrVacantAlsoLicensed,
  flagLines,
  hasStatus,
  lotAtPoint,
  parcelCard,
  statusBoxLots,
  statusLegend,
} from '../src/property/rules';
import { fixtureLink, fixtureSidecar, fixtureTable } from './fixtures/property/fixture';

// The page side of the property status (issue #55): the Status colour mode, its legend, the record card rows, the ranked list and the ground boxes.
// All pure and tested in node. The fixture is the made-up 36-lot table; the status columns are laid over it here.

const NAMES = ['demolished', 'condemned', 'vacant', 'county-held', 'rental', 'homestead', 'unknown'];
/** Lot i gets the status of index i % 7, a year, a note, and flags that depend on i; lots 0 and 1 are the demolished ones. */
function withStatus(): ParcelTable {
  const t = fixtureTable();
  const n = t.pin.length;
  const status = Array.from({ length: n }, (_, i) => i % 7);
  const withCols = {
    ...t,
    status,
    statusDate: status.map((s, i) => (s === 0 || s === 1 || s === 2 ? 2000 + i : 0)),
    statusNote: status.map((s, i) => (s === 1 ? `Condemnation inspection CK3:${i}: Placard, 2026-11-20` : '')),
    flags: status.map((_, i) => (i === 3 ? FLAG_DELINQUENT | FLAG_PROJECTED_FORFEIT : i === 4 ? FLAG_OLDER_DEMOLITION : i === 5 ? FLAG_CONDEMNATION_CLOSED : 0)),
    forfeitYear: status.map((_, i) => (i === 3 ? 2028 : 0)),
    statuses: NAMES,
  };
  const parsed = ParcelTableSchema.safeParse(withCols);
  if (!parsed.success) throw new Error(parsed.error.message);
  return parsed.data;
}
const table = withStatus();
const link = fixtureLink();

describe('the contract takes the status columns', () => {
  it('accepts the six columns together, and the table without them', () => {
    expect(hasStatus(table)).toBe(true);
    expect(hasStatus(fixtureTable())).toBe(false);
  });
  it('refuses some of the six without the others, a column of the wrong length, a designation outside the list and a flag bit nobody defined', () => {
    const base = { ...table };
    const bad = (over: Record<string, unknown>) => ParcelTableSchema.safeParse({ ...base, ...over }).success;
    expect(bad({ statusNote: undefined })).toBe(false);
    expect(bad({ status: base.status?.slice(1) })).toBe(false);
    expect(bad({ status: (base.status ?? []).map(() => 9) })).toBe(false);
    expect(bad({ flags: (base.flags ?? []).map(() => 16) })).toBe(false);
    expect(bad({})).toBe(true);
  });
  it('accepts a sidecar with the status block, and one without', () => {
    const side = fixtureSidecar(table, 160);
    const block = {
      statuses: NAMES,
      perStatus: Object.fromEntries(NAMES.map((s) => [s, 1])),
      demolition: { permit: 1, licence: 0, rebuiltNotMarked: 2, rebuiltBy: { built: 1, rental: 0, homestead: 1, standing: 0 } },
      flags: { delinquent: 1, projectedForfeit: 1, olderDemolition: 1, condemnationClosed: 1 },
      condemnedOrVacantAlsoLicensed: 0,
      sources: {
        inspections: { read: 1, byPin: 1, byAddress: 0, unmatched: 0, noLotNumber: 0 },
        permits: { read: 1, byPin: 1, byAddress: 0, unmatched: 0, noLotNumber: 0 },
        licences: { read: 1, byPin: 1, byAddress: 0, unmatched: 0, noLotNumber: 0 },
        forfeited: { read: 1, matched: 1 },
        taxMarked: { read: 1, matched: 1 },
      },
    };
    expect(ParcelsJsonSchema.safeParse({ ...side, status: block }).success).toBe(true);
    expect(ParcelsJsonSchema.safeParse(side).success).toBe(true);
    expect(ParcelsJsonSchema.safeParse({ ...side, status: { ...block, perStatus: { demolished: -1 } } }).success).toBe(false);
  });
});

describe('Status mode building codes: the status index plus one, 0 for a building on no lot', () => {
  it('gives each building the code of its lot', () => {
    const c = buildingCodes(link, table, 'status', null);
    let wrong = 0;
    for (let i = 0; i < 36; i++) if (c[i] !== (i % 7) + 1) wrong++;
    expect(wrong).toBe(0);
  });
  it('gives a building on no lot code 0', () => {
    const c = buildingCodes(link, table, 'status', null);
    expect([c[36], c[37], c[38], c[39]]).toEqual([CODE_NONE, CODE_NONE, CODE_NONE, CODE_NONE]);
  });
  it('reads a table with no status columns as unknown (the last code) so the mode never throws', () => {
    const c = buildingCodes(link, fixtureTable(), 'status', null);
    expect(c[0]).toBe(7);
  });
  it('does not change the codes of the other modes', () => {
    const a = buildingCodes(link, table, 'rental', null);
    const b = buildingCodes(link, fixtureTable(), 'rental', null);
    expect(Array.from(a)).toEqual(Array.from(b));
  });
});

describe('the status palette and legend', () => {
  it('has a colour and a plain label for each of the seven designations', () => {
    expect(NAMES.every((n) => /^#[0-9a-f]{6}$/.test(STATUS_CSS[n] ?? ''))).toBe(true);
    expect(NAMES.every((n) => (STATUS_LABELS[n] ?? '').length > 0)).toBe(true);
  });
  it('uses the existing pink for licensed rental and the muted grey for unknown, and a distinct colour for every other designation', () => {
    expect(STATUS_CSS.rental).toBe('#d6336c');
    expect(STATUS_CSS.unknown).toBe('#d9d3c7');
    expect(new Set(Object.values(STATUS_CSS)).size).toBe(7);
  });
  it('words the stand-ins as inspection results, never as an order', () => {
    expect(STATUS_LABELS.condemned).toMatch(/inspection result/);
    expect(STATUS_LABELS.vacant).toMatch(/inspection result/);
    expect(Object.values(STATUS_LABELS).join(' ')).not.toMatch(/by order/i);
  });
  it('carries the maintainer’s caveat line, word for word', () => {
    expect(STATUS_CAVEAT).toBe('Condemned and vacant are read from city inspection results; the city does not publish those lists. No public record shows whether a home is lived in today.');
  });
  it('lists the designations in order with the sidecar counts, falling back to counting the table', () => {
    const side = fixtureSidecar(table, 160);
    const counted = statusLegend(table, side);
    expect(counted.map((r) => r.name)).toEqual(NAMES);
    expect(counted.reduce((a, r) => a + r.count, 0)).toBe(36);
    const withBlock = statusLegend(table, { ...side, status: { statuses: NAMES, perStatus: { demolished: 11, condemned: 22 } } } as never);
    expect(withBlock[0]?.count).toBe(11);
    expect(withBlock[1]?.count).toBe(22);
    expect(withBlock[2]?.count).toBe(counted[2]?.count);
  });
});

describe('the record card', () => {
  it('has a Status row with the designation and its year, and the evidence as its own row', () => {
    const c = parcelCard(table, 1, 'roster');
    const row = (label: string) => c?.rows.find((r) => r.label === label)?.value;
    expect(row('Status')).toBe('Condemned (inspection result), 2001');
    expect(row('Status evidence')).toBe('Condemnation inspection CK3:1: Placard, 2026-11-20');
  });
  it('leaves out the year when there is none and the evidence when there is none', () => {
    const c = parcelCard(table, 6, 'roster');
    expect(c?.rows.find((r) => r.label === 'Status')?.value).toBe('Unknown');
    expect(c?.rows.some((r) => r.label === 'Status evidence')).toBe(false);
  });
  it('has no Status row for a table with no status columns (an older bake)', () => {
    expect(parcelCard(fixtureTable(), 1, 'roster')?.rows.some((r) => r.label === 'Status')).toBe(false);
  });
  it('words each flag in plain terms, with the projected year', () => {
    expect(flagLines(table, 3)).toEqual(['Property tax marked delinquent by the county', 'County projects forfeiture in 2028']);
    expect(flagLines(table, 4)).toEqual(['An older demolition is on record for this lot']);
    expect(flagLines(table, 5)).toEqual(['A condemnation inspection is on record and now closed']);
    expect(flagLines(table, 0)).toEqual([]);
    expect(parcelCard(table, 3, 'roster')?.flagLines).toEqual(flagLines(table, 3));
  });
});

describe('condemned or vacant lots by owner', () => {
  it('ranks owners by their condemned or vacant lots, largest first, ties by owner index, at most the limit', () => {
    const rows = condemnedOrVacantByOwner(table, 15);
    expect(rows.reduce((a, r) => a + r.count, 0)).toBe(table.status?.filter((s) => s === 1 || s === 2).length);
    let unsorted = 0;
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1]!;
      const b = rows[i]!;
      if (b.count > a.count || (b.count === a.count && b.index < a.index)) unsorted++;
    }
    expect(unsorted).toBe(0);
    expect(condemnedOrVacantByOwner(table, 2).length).toBe(2);
  });
  it('gives the owner name, and nothing for a table with no status', () => {
    const rows = condemnedOrVacantByOwner(table, 15);
    expect(rows.every((r) => r.name === table.owners[r.index]?.name)).toBe(true);
    expect(condemnedOrVacantByOwner(fixtureTable(), 15)).toEqual([]);
  });
  it('counts the condemned or vacant lots that also carry an active rental licence, and words the line', () => {
    const t = withStatus();
    // No lot is licensed; then lot 1 (condemned), lot 2 (vacant) and lot 3 (county-held) become licensed rentals: only the first two count.
    t.rental.fill(0);
    t.rental[1] = RENTAL_LICENSED;
    t.rental[2] = RENTAL_LICENSED;
    t.rental[3] = RENTAL_LICENSED;
    expect(condemnedOrVacantAlsoLicensed(t)).toBe(2);
    expect(alsoLicensedLine(1)).toBe('1 condemned or vacant lot also carries an active rental licence');
    expect(alsoLicensedLine(23)).toBe('23 condemned or vacant lots also carry an active rental licence');
    expect(alsoLicensedLine(0)).toBe('No condemned or vacant lot also carries an active rental licence');
  });
});

describe('the ground boxes of Status mode: lots with a status and no building', () => {
  it('takes demolished, condemned, vacant and county-held lots that no building stands on', () => {
    const noBuilding = new Uint32Array(40).fill(NO_PARCEL);
    const lots = statusBoxLots(table, noBuilding);
    const expected = table.status?.filter((s) => s <= 3).length;
    expect(lots.length).toBe(expected);
    expect(lots.every((l) => (table.status?.[l] ?? 9) <= 3)).toBe(true);
  });
  it('leaves out a lot that a building stands on', () => {
    const lots = statusBoxLots(table, link);
    expect(lots).toEqual([]);
    const partial = new Uint32Array(40).fill(NO_PARCEL);
    partial[0] = 0;
    expect(statusBoxLots(table, partial)).not.toContain(0);
  });
  it('is empty for a table with no status', () => {
    expect(statusBoxLots(fixtureTable(), new Uint32Array(40).fill(NO_PARCEL))).toEqual([]);
  });
});

describe('lotAtPoint: the lot box under a ground point (grid pixels), for a lot with no building', () => {
  it('finds the lot whose box holds the point, and none outside', () => {
    // Fixture lot 0 is centred at (40, 40) px with half extent 10 x 8 px.
    expect(lotAtPoint(table, [0, 1], 41, 39)).toBe(0);
    expect(lotAtPoint(table, [0, 1], 52, 40)).toBe(-1);
    expect(lotAtPoint(table, [0, 1], 90, 40)).toBe(1);
  });
  it('takes the smaller box when two overlap, then the lower index', () => {
    const t = withStatus();
    t.hw[1] = 200;
    t.cx[1] = t.cx[0] as number;
    t.cy[1] = t.cy[0] as number;
    expect(lotAtPoint(t, [0, 1], 41, 39)).toBe(0);
  });
});
