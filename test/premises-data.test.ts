import { describe, expect, it } from 'vitest';
import { PremisesJsonSchema, ParcelsJsonSchema, ParcelTableSchema, parsePremisesJson } from '../src/property/contract';
import { premisesMismatch } from '../src/property/propertyData';

// The contract of the licensed premises (issue #57) and the check that the premises file belongs to the lot table it is loaded with. Made-up data.

const file = (over: Record<string, unknown> = {}) => ({
  format: 'duluth-premises',
  version: 1,
  matter: { file: '26-0541R', date: '2026-06-05' },
  categories: ['On Sale Intoxicating', 'Off Sale'],
  licences: [
    { category: 0, trade: 'A Bar', licensee: 'A Bar Inc.', lot: 1, method: 'place-name', near: 0, point: [80, 160] },
    { category: 1, trade: 'B Liquor', licensee: 'B Inc', lot: 2, method: 'address', near: 0, point: [1, 2] },
    { category: 0, trade: 'C', licensee: 'C LLC', lot: -1, method: 'unmatched', near: 0, point: null },
  ],
  ...over,
});

describe('PremisesJsonSchema', () => {
  it('accepts a file of placed and unplaced licences', () => {
    expect(PremisesJsonSchema.safeParse(file()).success).toBe(true);
    expect(parsePremisesJson(file()).licences).toHaveLength(3);
  });
  it('refuses a wrong format or version, with the page’s own wording', () => {
    expect(() => parsePremisesJson(file({ format: 'other' }))).toThrow(/premises file format/);
    expect(() => parsePremisesJson(file({ version: 2 }))).toThrow(/premises file version/);
  });
  it('refuses a licence in a category the file does not list, a placed licence with no point, an unplaced one with a lot, and a near flag on a method that has no place', () => {
    const bad = (over: Record<string, unknown>) => {
      const f = file();
      return PremisesJsonSchema.safeParse({ ...f, licences: [{ ...f.licences[0], ...over }] }).success;
    };
    expect(bad({ category: 5 })).toBe(false);
    expect(bad({ point: null })).toBe(false);
    expect(bad({ method: 'unmatched' })).toBe(false);
    expect(bad({ method: 'address', near: 1 })).toBe(false);
    expect(bad({ method: 'ambiguous', lot: -1, point: null })).toBe(true);
    expect(bad({})).toBe(true);
  });
  it('refuses a method it does not know', () => {
    const f = file();
    expect(PremisesJsonSchema.safeParse({ ...f, licences: [{ ...f.licences[0], method: 'guess' }] }).success).toBe(false);
  });
});

/** A table of three lots (row 2 has a further piece on row 3), with the liquor columns. */
const table = () => {
  const zeros = [0, 0, 0, 0];
  return {
    pin: ['a', 'b', 'c', 'c'],
    addr: ['', '', '', ''],
    owner: zeros,
    emvTotal: zeros,
    emvLand: zeros,
    emvBldg: zeros,
    yearBuilt: zeros,
    units: zeros,
    useClass: zeros,
    homestead: zeros,
    saleYear: zeros,
    saleValue: zeros,
    finSqFt: zeros,
    rental: zeros,
    cx: zeros,
    cy: zeros,
    hw: zeros,
    hh: zeros,
    useClasses: ['x'],
    owners: [{ name: 'A', aliases: ['A'], mail: '', parcels: 4, units: 0, value: 0, rentalParcels: 0, rentalUnits: 0, rentalValue: 0 }],
    piece: [0, 0, 0, 1],
    liquor: [0, 1, 1, 1],
    liquorTypes: [0, 1, 2, 2],
    liquorCategories: ['On Sale Intoxicating', 'Off Sale'],
  };
};

describe('the liquor columns of the lot table', () => {
  it('parse together, and a table without them still parses', () => {
    expect(ParcelTableSchema.safeParse(table()).success).toBe(true);
    const { liquor: _l, liquorTypes: _t, liquorCategories: _c, ...bare } = table();
    expect(ParcelTableSchema.safeParse(bare).success).toBe(true);
  });
  it('refuse two of the three columns, a bit the category list does not have, and a count with no category', () => {
    const { liquorCategories: _c, ...two } = table();
    expect(ParcelTableSchema.safeParse(two).success).toBe(false);
    expect(ParcelTableSchema.safeParse({ ...table(), liquorTypes: [0, 1, 4, 2] }).success).toBe(false);
    expect(ParcelTableSchema.safeParse({ ...table(), liquor: [1, 1, 1, 1] }).success).toBe(false);
    expect(ParcelTableSchema.safeParse({ ...table(), liquor: [0, 1] }).success).toBe(false);
  });
});

describe('the sidecar block of the liquor counts', () => {
  it('is optional, and its counts are whole numbers', () => {
    const liquor = {
      licences: 3,
      byMethod: { address: 1, 'place-name': 1, 'matter-address': 0 },
      ambiguous: 0,
      unmatched: 1,
      lots: 2,
      nearestLot: 0,
      places: 400,
      councilMatters: 62,
      matter: { file: '26-0541R', date: '2026-06-05' },
    };
    expect(ParcelsJsonSchema.shape.liquor.safeParse(liquor).success).toBe(true);
    expect(ParcelsJsonSchema.shape.liquor.safeParse({ ...liquor, unmatched: -1 }).success).toBe(false);
    expect(ParcelsJsonSchema.shape.liquor.safeParse(undefined).success).toBe(true);
  });
});

describe('premisesMismatch', () => {
  const t = ParcelTableSchema.parse(table());
  it('is null when every placed lot is a primary row of the table and the categories are the table’s', () => {
    expect(premisesMismatch(parsePremisesJson(file()), t)).toBeNull();
  });
  it('says which licence points past the end of the table, or at a piece row, and when the categories differ', () => {
    const past = parsePremisesJson(file({ licences: [{ category: 0, trade: 'A', licensee: 'A', lot: 9, method: 'address', near: 0, point: [1, 1] }] }));
    expect(premisesMismatch(past, t)).toMatch(/lot 9/);
    const piece = parsePremisesJson(file({ licences: [{ category: 0, trade: 'A', licensee: 'A', lot: 3, method: 'address', near: 0, point: [1, 1] }] }));
    expect(premisesMismatch(piece, t)).toMatch(/piece/);
    expect(premisesMismatch(parsePremisesJson(file({ categories: ['Other', 'Off Sale'] })), t)).toMatch(/categories/);
  });
});
