import { describe, expect, it } from 'vitest';
import { NO_PARCEL } from '../src/property/contract';
import { buildIndex, pickBuilding } from '../src/property/pick';
import { propertyMismatch } from '../src/property/propertyData';
import {
  CODE_MUTED,
  CODE_NONE,
  CODE_PALE,
  CODE_STRONG,
  basisWords,
  buildingCodes,
  coverageLine,
  dollars,
  lotsBox,
  lotsWithoutBuilding,
  ownerLots,
  parcelCard,
  rankOwners,
  valueFraction,
} from '../src/property/rules';
import { FIXTURE_GRID, fixtureBuildings, fixtureLink, fixtureSidecar, fixtureTable } from './fixtures/property/fixture';

const table = fixtureTable();
const link = fixtureLink();

describe('value scale', () => {
  it('is log, clamped, and null for unknown', () => {
    expect(valueFraction(0)).toBeNull();
    expect(valueFraction(30_000)).toBe(0);
    expect(valueFraction(3_000_000)).toBe(1);
    expect(valueFraction(300_000)).toBeCloseTo(0.5, 6);
    expect(valueFraction(10)).toBe(0);
  });
});

describe('building codes', () => {
  it('mutes buildings with no lot in every mode', () => {
    for (const mode of ['value', 'rental', 'owner'] as const) {
      const c = buildingCodes(link, table, mode, 0);
      expect([c[36], c[37], c[38], c[39]]).toEqual([CODE_NONE, CODE_NONE, CODE_NONE, CODE_NONE]);
    }
  });
  it('marks licensed strong and stand-in pale in rental mode', () => {
    const c = buildingCodes(link, table, 'rental', null);
    let bad = 0;
    for (let i = 0; i < 36; i++) {
      const want = table.rental[i] === 1 ? CODE_STRONG : table.rental[i] === 2 ? CODE_PALE : CODE_MUTED;
      if (c[i] !== want) bad++;
    }
    expect(bad).toBe(0);
  });
  it('lights only the selected owner in owner mode', () => {
    const c = buildingCodes(link, table, 'owner', 2);
    let bad = 0;
    for (let i = 0; i < 36; i++) if ((c[i] === CODE_STRONG) !== (table.owner[i] === 2)) bad++;
    expect(bad).toBe(0);
  });
  it('gives an unknown value no ramp colour', () => {
    expect(buildingCodes(link, table, 'value', null)[9]).toBe(CODE_NONE);
    expect(buildingCodes(link, table, 'value', null)[10]).toBeGreaterThan(0);
  });
});

describe('owners', () => {
  it('ranks by licensed lots on the roster basis and leaves out owners with none', () => {
    const rows = rankOwners(table, 'roster', 'lots');
    expect(rows.length).toBe(2);
    expect(rows[0]?.rentalLots).toBeGreaterThanOrEqual(rows[1]?.rentalLots ?? 0);
  });
  it('ranks by units when asked', () => {
    const rows = rankOwners(table, 'roster', 'units');
    expect(rows[0]?.name).toBe('Harbor Homes Inc');
  });
  it('counts stand-in owners on the stand-in basis', () => {
    expect(rankOwners(table, 'stand-in', 'lots').map((r) => r.name)).toContain('North Shore Flats');
  });
  it('filters by any spelling', () => {
    expect(rankOwners(table, 'roster', 'lots', 'lake view').map((r) => r.name)).toEqual(['Lakeview Rentals LLC']);
  });
  it('frames all of an owner lots and finds the empty ones', () => {
    const o = table.owners.findIndex((x) => x.name === 'Pat Example');
    const lots = ownerLots(table, o);
    expect(lots.length).toBeGreaterThan(1);
    const box = lotsBox(table, lots);
    expect(box && box.maxX >= box.minX).toBe(true);
    const partial = new Uint32Array(link);
    partial[lots[0] as number] = NO_PARCEL;
    expect(lotsWithoutBuilding(partial, lots)).toEqual([lots[0]]);
  });
});

describe('words', () => {
  it('formats dollars without cents and unknown for zero', () => {
    expect(dollars(1234567.6)).toBe('$1,234,568');
    expect(dollars(0)).toBe('unknown');
  });
  it('says plainly that the stand-in is not a licence', () => {
    expect(basisWords('stand-in').note).toContain('NOT rental licences');
    expect(basisWords('roster').title).toBe('Largest owners of rental-licensed properties');
  });
  it('shows coverage only when the sidecar has the licence counts', () => {
    const s = fixtureSidecar(table, 160, 'roster');
    expect(coverageLine(s)).toBeNull();
    const withCounts = { ...s, counts: { ...s.counts, licencesActive: 3904, licencesMatchedByPin: 3890, licencesMatchedByAddress: 9 } };
    expect(coverageLine(withCounts)).toBe('3,899 of 3,904 active licences matched to a county lot');
  });
  it('builds the card with at most five other spellings and unknowns', () => {
    const lot = table.owner.findIndex((o) => table.owners[o]?.name === 'Lakeview Rentals LLC');
    const card = parcelCard(table, lot, 'roster');
    expect(card?.otherNames.length).toBe(5);
    const zeroYear = parcelCard(table, 3, 'roster');
    expect(zeroYear?.rows.find((r) => r.label === 'Year built')?.value).toBe('unknown');
    expect(zeroYear?.rows.find((r) => r.label === 'Estimated market value')?.value).toMatch(/^\$/);
  });
  it('adds the licence rows when the optional columns exist', () => {
    const t = { ...table, licType: table.pin.map(() => 3 as const), licStatus: table.pin.map(() => 0), licStatuses: ['Active'], licHolder: table.pin.map(() => 'Example Property Mgmt') };
    const rows = parcelCard(t, 0, 'roster')?.rows ?? [];
    expect(rows.map((r) => r.value)).toEqual(expect.arrayContaining(['Multi dwelling', 'Active', 'Example Property Mgmt']));
  });
});

describe('pick', () => {
  const records = fixtureBuildings();
  const ix = buildIndex(records, 2);
  it('finds the building whose rectangle holds the point', () => {
    expect(pickBuilding(ix, 90 + 1, 80 + 1, 4)).toBe(7);
  });
  it('falls back to the nearest centre and gives -1 far away', () => {
    expect(pickBuilding(ix, 40 + 6, 40, 8)).toBe(0);
    expect(pickBuilding(ix, 15, 15, 3)).toBe(-1);
  });
});

describe('file checks', () => {
  it('accepts matching files and names a wrong building link', () => {
    const s = fixtureSidecar(table, 160);
    expect(propertyMismatch(s, table, 160, 40, FIXTURE_GRID)).toBeNull();
    expect(propertyMismatch(s, table, 156, 39, FIXTURE_GRID)).toMatch(/building link|baked for/);
    expect(propertyMismatch(s, table, 160, 40, { ...FIXTURE_GRID, zoom: 13 })).toMatch(/terrain/);
  });
});
