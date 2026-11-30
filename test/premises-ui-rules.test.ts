import { describe, expect, it } from 'vitest';
import type { ParcelTable, PremisesJson, PremisesRecord } from '../src/property/contract';
import { buildingCodes, lotIndexByPin } from '../src/property/rules';
import {
  CAPACITY_LINE,
  LICENSED_NONE,
  LIQUOR_GROUPS,
  LIQUOR_GROUP_CSS,
  LIQUOR_GROUP_LABELS,
  PLACEMENT_CAVEAT,
  categoryGroup,
  groupCounts,
  legendSource,
  licenceRow,
  licencesOnLot,
  licensedLotRows,
  licensedPalette,
  listLicences,
  lotCode,
  methodWords,
  placedCount,
} from '../src/property/premises';

// The page's rules for the licensed premises (issue #57): the groups and their colours, the building codes, the card wording, the legend line and the list filter.
// Pure, made-up data in the contract's own forms.

const CATEGORIES = [
  'On Sale Intoxicating',
  'Off Sale',
  'Brewer/Microdistiller/Cidery',
  'On Sale Club',
  'Combination Wine & Beer',
  'Off Sale 3.2% Malt Liquor',
  'On Sale Theater',
  'On Sale 3.2% Malt Liquor',
];

const rec = (over: Partial<PremisesRecord> & { category: number }): PremisesRecord => ({ trade: 'Place', licensee: 'Place Inc.', lot: -1, method: 'unmatched', near: 0, point: null, ...over });
const placed = (over: Partial<PremisesRecord> & { category: number; lot: number }): PremisesRecord => rec({ method: 'place-name', point: [80, 160], ...over });
const premises = (licences: PremisesRecord[]): PremisesJson => ({ format: 'duluth-premises', version: 1, matter: { file: '26-0541R', date: '2026-06-05' }, categories: CATEGORIES, licences });

/** A table of four lots; `liquor` and `liquorTypes` are set from the licences placed on them. */
function table(licences: PremisesRecord[], pieceOfThree = true): ParcelTable {
  const n = 4;
  const liquor = new Array<number>(n).fill(0);
  const types = new Array<number>(n).fill(0);
  for (const l of licences) {
    if (l.lot < 0) continue;
    liquor[l.lot] = (liquor[l.lot] ?? 0) + 1;
    types[l.lot] = (types[l.lot] ?? 0) | (1 << l.category);
  }
  // Row 3 is a further piece of the lot of row 2: it carries the same liquor columns.
  if (pieceOfThree) {
    liquor[3] = liquor[2] ?? 0;
    types[3] = types[2] ?? 0;
  }
  const zeros = new Array<number>(n).fill(0);
  return {
    pin: ['010-1', '010-2', '010-3', '010-3'],
    addr: ['1 MAIN ST', '2 MAIN ST', '3 MAIN ST', '3 MAIN ST'],
    owner: zeros,
    emvTotal: zeros,
    emvLand: zeros,
    emvBldg: zeros,
    yearBuilt: zeros,
    units: zeros,
    useClass: zeros,
    homestead: [0, 0, 0, 0],
    saleYear: zeros,
    saleValue: zeros,
    finSqFt: zeros,
    rental: [0, 0, 0, 0],
    cx: zeros,
    cy: zeros,
    hw: zeros,
    hh: zeros,
    useClasses: ['x'],
    owners: [{ name: 'A', aliases: ['A'], mail: '', parcels: 4, units: 0, value: 0, rentalParcels: 0, rentalUnits: 0, rentalValue: 0 }],
    piece: [0, 0, 0, 1],
    liquor,
    liquorTypes: types,
    liquorCategories: CATEGORIES,
  };
}

describe('the groups of a licence category', () => {
  it('reads the council categories as on sale, off sale, brewer or distiller, and club', () => {
    expect(categoryGroup('On Sale Intoxicating')).toBe('on-sale');
    expect(categoryGroup('Combination Wine & Beer')).toBe('on-sale');
    expect(categoryGroup('On Sale 3.2% Malt Liquor')).toBe('on-sale');
    expect(categoryGroup('On Sale Theater')).toBe('on-sale');
    expect(categoryGroup('Off Sale')).toBe('off-sale');
    expect(categoryGroup('Off Sale 3.2% Malt Liquor')).toBe('off-sale');
    expect(categoryGroup('Brewer/Microdistiller/Cidery')).toBe('producer');
    expect(categoryGroup('On Sale Club')).toBe('club');
  });
  it('puts a category it does not know in a group of its own, never into one of the four silently', () => {
    expect(categoryGroup('Something New')).toBe('other');
    expect(LIQUOR_GROUPS).toEqual(['on-sale', 'off-sale', 'producer', 'club', 'other']);
  });
  it('has a label and a colour for every group, and the colours differ', () => {
    expect(LIQUOR_GROUPS.every((g) => LIQUOR_GROUP_LABELS[g] !== undefined && /^#[0-9a-f]{6}$/.test(LIQUOR_GROUP_CSS[g]))).toBe(true);
    expect(new Set(LIQUOR_GROUPS.map((g) => LIQUOR_GROUP_CSS[g])).size).toBe(LIQUOR_GROUPS.length);
  });
});

describe('the building codes of the licensed mode', () => {
  const list = [placed({ category: 0, lot: 0 }), placed({ category: 1, lot: 1 }), placed({ category: 2, lot: 2 }), placed({ category: 1, lot: 2 })];
  const t = table(list);

  it('codes a lot by its group: 1 on sale, 2 off sale, 3 brewer or distiller, 4 club, 5 other; 6 for a lot with no licence', () => {
    expect(lotCode(t, 0)).toBe(1);
    expect(lotCode(t, 1)).toBe(2);
    expect(lotCode(t, 2)).toBe(3); // brewer wins over off sale on the same lot
    expect(lotCode(table([placed({ category: 3, lot: 0 })]), 0)).toBe(4);
    expect(lotCode(table([placed({ category: 3, lot: 1 })]), 0)).toBe(LICENSED_NONE);
    expect(LICENSED_NONE).toBe(6);
  });
  it('on sale wins over every other group on a lot that has several', () => {
    const t2 = table([placed({ category: 2, lot: 0 }), placed({ category: 0, lot: 0 }), placed({ category: 1, lot: 0 })]);
    expect(lotCode(t2, 0)).toBe(1);
  });
  it('gives a piece of a lot the code of its lot', () => {
    expect(lotCode(t, 3)).toBe(lotCode(t, 2));
  });
  it('is what buildingCodes writes in licensed mode: 0 for a building on no lot, the lot code otherwise', () => {
    const link = Uint32Array.from([0, 1, 2, 3, 0xffffffff]);
    expect(Array.from(buildingCodes(link, t, 'licensed', null))).toEqual([1, 2, 3, 3, 0]);
  });
  it('treats a table with no liquor columns as having no licence anywhere', () => {
    const bare = { ...t, liquor: undefined, liquorTypes: undefined, liquorCategories: undefined } as unknown as ParcelTable;
    expect(Array.from(buildingCodes(Uint32Array.from([0, 1]), bare, 'licensed', null))).toEqual([LICENSED_NONE, LICENSED_NONE]);
  });
  it('has a palette of seven colours for the shader: the five groups, then the muted colour twice', () => {
    const p = licensedPalette([0.8, 0.8, 0.8]);
    expect(p).toHaveLength(7);
    expect(p[5]).toEqual([0.8, 0.8, 0.8]);
    expect(p[6]).toEqual([0.8, 0.8, 0.8]);
    expect(new Set(p.slice(0, 5).map((c) => c.join(','))).size).toBe(5);
  });
});

describe('the licences on a lot (the card)', () => {
  const list = [
    placed({ category: 0, lot: 2, trade: 'Corktown Deli and Brews', licensee: 'Corktown LLC', method: 'address' }),
    placed({ category: 2, lot: 2, trade: 'Corktown Brewing', licensee: 'Corktown LLC', method: 'matter-address' }),
    placed({ category: 1, lot: 1, trade: 'Elsewhere Liquor', licensee: 'Elsewhere Inc' }),
    rec({ category: 0, trade: 'Nowhere', method: 'unmatched' }),
  ];
  const p = premises(list);
  it('lists the licences placed on a lot, in the council order', () => {
    expect(licencesOnLot(p, 2).map((l) => l.trade)).toEqual(['Corktown Deli and Brews', 'Corktown Brewing']);
    expect(licencesOnLot(p, 0)).toEqual([]);
    expect(licencesOnLot(p, -1)).toEqual([]);
  });
  it('writes a card row: the category, the trade name, the licensee and how it was placed, in the maintainer’s words', () => {
    const [a, b] = licencesOnLot(p, 2);
    expect(licenceRow(p, a!)).toEqual({ category: 'On Sale Intoxicating', name: 'Corktown Deli and Brews', licensee: 'Corktown LLC', how: 'matched by address' });
    expect(licenceRow(p, b!).how).toBe('matched from a council record');
  });
  it('says the licensee when a row has no trade name', () => {
    expect(licenceRow(p, rec({ category: 1, trade: '', licensee: 'Only Licensee LLC' })).name).toBe('Only Licensee LLC');
  });
  it('names the three methods in plain words, and says "not placed" for the others', () => {
    expect(methodWords('address')).toBe('matched by address');
    expect(methodWords('place-name')).toBe('matched to a named place on the map');
    expect(methodWords('matter-address')).toBe('matched from a council record');
    expect(methodWords('ambiguous')).toBe('not placed: the name fits several places');
    expect(methodWords('unmatched')).toBe('not placed');
  });
  it('carries a caveat that a placement is by name and may be wrong, and the capacity line', () => {
    expect(PLACEMENT_CAVEAT).toMatch(/by name/);
    expect(PLACEMENT_CAVEAT).toMatch(/may be wrong/);
    expect(CAPACITY_LINE).toBe('Occupant capacity is not published as data by the city or the state.');
  });
});

describe('the legend', () => {
  const list = [
    placed({ category: 0, lot: 0 }),
    placed({ category: 4, lot: 1 }),
    placed({ category: 1, lot: 2 }),
    rec({ category: 1, method: 'ambiguous' }),
    rec({ category: 2 }),
    rec({ category: 3, method: 'unmatched' }),
  ];
  const p = premises(list);
  it('counts the licences placed and the licences in all', () => {
    expect(placedCount(p)).toBe(3);
  });
  it('says where the list is from and how many licences could be placed on a lot, in the maintainer’s words', () => {
    expect(legendSource(p)).toBe("From the city council's yearly renewal list (26-0541R, 2026-06-05). 3 of 6 licences could be placed on a lot; the rest are listed below.");
  });
  it('counts per group, placed of all, in the order of the groups, with the colour and the label', () => {
    const rows = groupCounts(p);
    expect(rows.map((r) => [r.group, r.placed, r.total])).toEqual([
      ['on-sale', 2, 2],
      ['off-sale', 1, 2],
      ['producer', 0, 1],
      ['club', 0, 1],
      ['other', 0, 0],
    ]);
    expect(rows[0]).toMatchObject({ css: LIQUOR_GROUP_CSS['on-sale'], label: LIQUOR_GROUP_LABELS['on-sale'] });
  });
});

describe('the list: all licences, a filter by category and by text', () => {
  const list = [
    placed({ category: 0, lot: 0, trade: 'Alpine Bar & Lounge', licensee: 'Alpine Bar & Lounge Inc.' }),
    placed({ category: 1, lot: 1, trade: 'Cash Wise Liquor', licensee: "Coborn's Inc" }),
    rec({ category: 0, trade: 'Rustic Bar', licensee: 'Rustic Bar Inc.' }),
    rec({ category: 1, trade: 'Costco Wholesale #1422', licensee: 'Costco Wholesale Corporation', method: 'ambiguous' }),
  ];
  const p = premises(list);
  const t = table(list);
  it('lists every licence in the council order, each with its index, its wording and whether it can be selected', () => {
    const rows = listLicences(p, t, null, '');
    expect(rows.map((r) => [r.name, r.placed, r.where])).toEqual([
      ['Alpine Bar & Lounge', true, '1 MAIN ST'],
      ['Cash Wise Liquor', true, '2 MAIN ST'],
      ['Rustic Bar', false, 'not placed'],
      ['Costco Wholesale #1422', false, 'not placed'],
    ]);
    expect(rows.map((r) => r.index)).toEqual([0, 1, 2, 3]);
    expect(rows[0]?.lot).toBe(0);
    expect(rows[2]?.lot).toBe(-1);
  });
  it('says why an ambiguous licence is not placed, in its detail', () => {
    const rows = listLicences(p, t, null, '');
    expect(rows[3]?.detail).toBe('not placed: the name fits several places');
    expect(rows[2]?.detail).toBe('not placed');
    expect(rows[0]?.detail).toBe('matched to a named place on the map');
  });
  it('narrows by category, and by text in the trade name, the licensee or the address, ignoring case and punctuation', () => {
    expect(listLicences(p, t, 1, '').map((r) => r.name)).toEqual(['Cash Wise Liquor', 'Costco Wholesale #1422']);
    expect(listLicences(p, t, null, 'cobORNS').map((r) => r.name)).toEqual(['Cash Wise Liquor']);
    expect(listLicences(p, t, null, 'lounge inc').map((r) => r.name)).toEqual(['Alpine Bar & Lounge']);
    expect(listLicences(p, t, null, '2 main').map((r) => r.name)).toEqual(['Cash Wise Liquor']);
    expect(listLicences(p, t, 0, 'liquor')).toEqual([]);
  });
  it('lists the placed lots once each, for the markers, as table rows', () => {
    const two = premises([placed({ category: 0, lot: 2 }), placed({ category: 1, lot: 2 }), placed({ category: 0, lot: 0 }), rec({ category: 0 })]);
    expect(licensedLotRows(two)).toEqual([0, 2]);
  });
});

describe('lotIndexByPin finds the primary row of a lot, which the card reads its licences by', () => {
  it('maps a piece row to its lot’s primary row', () => {
    const t = table([placed({ category: 0, lot: 2 })]);
    expect(lotIndexByPin(t).get('010-3')).toBe(2);
  });
});
