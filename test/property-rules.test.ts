import { describe, expect, it } from 'vitest';
import {
  ACTIVE_STATUSES,
  ParcelRowSchema,
  buildLotIndex,
  groupOwners,
  isResidentialClass,
  licenceFields,
  lotBox,
  matchLicences,
  findLot,
  normaliseMail,
  normaliseName,
  normaliseStreetAddress,
  parseRoster,
  rankOwners,
  siteAddress,
  standInRental,
} from '../scripts/lib/property.mjs';

const attrs = (over: Record<string, unknown> = {}) => ({
  OBJECTID: 1,
  COUNTY_PIN: '010-3110-03740',
  ANUMBERPRE: '',
  ANUMBER: 3510,
  ANUMBERSUF: '',
  ST_PRE_DIR: '',
  ST_NAME: 'MINNESOTA',
  ST_POS_TYP: 'AVE',
  ST_POS_DIR: '',
  ZIP: 55802,
  OWNER_NAME: 'LASLEY THOMAS W',
  TAX_NAME: 'PATTON TEDD D & STILES KAREN E',
  TAX_ADD_L1: '727 W MAIN ST',
  TAX_ADD_L2: 'MADISON WI  53715',
  TAX_ADD_L3: '',
  TAX_ADD_L4: '',
  HOMESTEAD: 'Y',
  EMV_LAND: 1,
  EMV_BLDG: 2,
  EMV_TOTAL: 3,
  YEAR_BUILT: 1910,
  NUM_UNITS: null,
  USECLASS1: 'Residential 1 unit',
  SALE_DATE: '08/31/2020',
  SALE_VALUE: 294500,
  FIN_SQ_FT: 1744,
  ...over,
});
const ring = [
  [-92.0, 46.7],
  [-92.0, 46.71],
  [-91.99, 46.71],
  [-92.0, 46.7],
];

describe('the county row schema', () => {
  it('takes a feature as the service returns it', () => {
    expect(ParcelRowSchema.safeParse({ attributes: attrs(), geometry: { rings: [ring] } }).success).toBe(true);
    expect(ParcelRowSchema.safeParse({ attributes: attrs(), geometry: null }).success).toBe(true);
  });

  it('refuses an attribute the query did not ask for', () => {
    const r = ParcelRowSchema.safeParse({ attributes: attrs({ created_user: 'someone' }), geometry: { rings: [ring] } });
    expect(r.success).toBe(false);
  });

  it('refuses a geometry key it does not know, and a ring that is too short', () => {
    expect(ParcelRowSchema.safeParse({ attributes: attrs(), geometry: { rings: [ring], curveRings: [] } }).success).toBe(false);
    expect(ParcelRowSchema.safeParse({ attributes: attrs(), geometry: { rings: [ring.slice(0, 2)] } }).success).toBe(false);
  });
});

describe('the site address', () => {
  it('joins the number, directions, street name and type', () => {
    expect(siteAddress(attrs())).toBe('3510 MINNESOTA AVE');
    expect(siteAddress(attrs({ ANUMBERPRE: '', ANUMBER: 12, ANUMBERSUF: 'A', ST_PRE_DIR: 'E', ST_NAME: '1ST', ST_POS_TYP: 'ST', ST_POS_DIR: 'N' }))).toBe('12 A E 1ST ST N');
  });

  it('is empty when the record has no house number', () => {
    expect(siteAddress(attrs({ ANUMBER: null }))).toBe('');
    expect(siteAddress(attrs({ ANUMBER: 0 }))).toBe('');
  });
});

describe('normalising a taxpayer name', () => {
  it('upper-cases and collapses punctuation and spacing', () => {
    expect(normaliseName("  o'brien,  mary-ann  ")).toBe('OBRIEN MARY ANN');
  });

  it('writes every company form one way', () => {
    const forms = ['ACME PROPERTIES LLC', 'Acme Properties L.L.C.', 'ACME PROPERTIES L L C'];
    expect(new Set(forms.map(normaliseName)).size).toBe(1);
    expect(normaliseName('ACME INCORPORATED')).toBe(normaliseName('ACME INC.'));
    expect(normaliseName('ACME CORPORATION')).toBe(normaliseName('ACME CORP'));
    expect(normaliseName('ACME COMPANY')).toBe(normaliseName('ACME CO'));
    expect(normaliseName('ACME L P')).toBe(normaliseName('ACME LP'));
    expect(normaliseName('SMITH FAMILY TRUSTEES')).toBe(normaliseName('SMITH FAMILY TRUSTEE'));
  });

  it('drops the et al forms and a care-of tail', () => {
    expect(normaliseName('SHAW RICHARD A ETUX')).toBe(normaliseName('SHAW RICHARD A'));
    expect(normaliseName('JONES ET AL')).toBe('JONES');
    expect(normaliseName('JONES ETAL')).toBe('JONES');
    expect(normaliseName('ACME LLC C/O SMITH MGMT')).toBe('ACME LLC');
  });

  it('turns an ampersand into AND', () => {
    expect(normaliseName('SMITH JOHN & JANE')).toBe(normaliseName('SMITH JOHN AND JANE'));
  });
});

describe('normalising a mailing address', () => {
  it('is empty when there is no address', () => {
    expect(normaliseMail(['', '', '', ''])).toBe('');
    expect(normaliseMail([null, '  ', null, null])).toBe('');
  });

  it('writes street words, spacing, punctuation and the ZIP one way', () => {
    const a = normaliseMail(['727 West Main Street', 'MADISON WI  53715-1234', '', '']);
    const b = normaliseMail(['727 W. MAIN ST.', 'Madison, WI 53715', '', '']);
    expect(a).toBe(b);
  });

  it('counts a post office box as an address, written one way', () => {
    expect(normaliseMail(['P.O. BOX 12', 'DULUTH MN 55801', '', ''])).toBe(normaliseMail(['PO BOX 12', 'DULUTH, MN 55801', '', '']));
    expect(normaliseMail(['PO BOX 12', 'DULUTH MN 55801', '', ''])).not.toBe('');
  });

  it('leaves out a care-of or attention line', () => {
    expect(normaliseMail(['C/O JOHN SMITH', 'PO BOX 5', 'DULUTH MN 55802', ''])).toBe(normaliseMail(['PO BOX 5', 'DULUTH MN 55802', '', '']));
    expect(normaliseMail(['ATTN: TAX DEPT', '1 MAIN ST', 'DULUTH MN 55802', ''])).toBe(normaliseMail(['1 MAIN ST', 'DULUTH MN 55802', '', '']));
  });
});

const lot = (taxName: string, mail: string[], ownerName = '') => ({ taxName, ownerName, mail });

describe('grouping lots into owners', () => {
  it('groups different spellings that share a mailing address, and keeps every spelling', () => {
    const lots = [
      lot('ACME PROPERTIES LLC', ['PO BOX 12', 'DULUTH MN 55801']),
      lot('ACME PROPERTIES L L C', ['P.O. BOX 12', 'DULUTH, MN 55801']),
      lot('ACME PROPERTIES LLC', ['PO BOX 12', 'DULUTH MN 55801']),
      lot('SOMEONE ELSE', ['1 MAIN ST', 'DULUTH MN 55802']),
    ];
    const groups = groupOwners(lots);
    expect(groups.length).toBe(2);
    const g = groups[0]!;
    expect(g.members).toEqual([0, 1, 2]);
    expect(g.name).toBe('ACME PROPERTIES LLC');
    expect(g.aliases).toEqual(['ACME PROPERTIES LLC', 'ACME PROPERTIES L L C']);
  });

  it('groups unrelated names at one address (the tax bill goes to one place) and lists them all', () => {
    const groups = groupOwners([lot('A BANK', ['1 BANK PLAZA', 'DULUTH MN 55802']), lot('B PERSON', ['1 BANK PLAZA', 'DULUTH MN 55802'])]);
    expect(groups.length).toBe(1);
    expect(groups[0]!.aliases.sort()).toEqual(['A BANK', 'B PERSON']);
  });

  it('falls back to the normalised name when there is no mailing address', () => {
    const groups = groupOwners([lot('ACME LLC', []), lot('Acme L.L.C.', ['', '']), lot('OTHER LLC', [])]);
    expect(groups.map((g) => g.members)).toEqual([[0, 1], [2]]);
  });

  it('does not join the same name at two different mailing addresses', () => {
    const groups = groupOwners([lot('SMITH JOHN', ['1 A ST', 'DULUTH MN 55802']), lot('SMITH JOHN', ['2 B ST', 'DULUTH MN 55802'])]);
    expect(groups.length).toBe(2);
  });

  it('uses the owner name when the taxpayer name is empty', () => {
    const groups = groupOwners([lot('', ['1 A ST', 'DULUTH MN 55802'], 'LASLEY THOMAS W')]);
    expect(groups[0]!.name).toBe('LASLEY THOMAS W');
  });

  it('names a lot with no name at all, without failing', () => {
    const groups = groupOwners([lot('', [], '')]);
    expect(groups[0]!.name).toBe('NO OWNER ON RECORD');
  });

  it('picks the most frequent spelling, then the shortest, then the lower code units', () => {
    const base = ['1 A ST', 'DULUTH MN 55802'];
    expect(groupOwners([lot('BB LLC', base), lot('B LLC', base), lot('B LLC', base)])[0]!.name).toBe('B LLC');
    expect(groupOwners([lot('BBB LLC', base), lot('B LLC', base)])[0]!.name).toBe('B LLC');
    expect(groupOwners([lot('B LLC', base), lot('A LLC', base)])[0]!.name).toBe('A LLC');
  });

  it('gives the same answer for the same lots', () => {
    const lots = [lot('X LLC', ['1 A ST']), lot('Y INC', ['2 B ST']), lot('X L L C', ['1 A ST'])];
    expect(JSON.stringify(groupOwners(lots))).toBe(JSON.stringify(groupOwners(lots)));
  });

  it('carries the most common raw mailing address', () => {
    const g = groupOwners([lot('X LLC', ['1 A ST', 'DULUTH MN 55802']), lot('X LLC', ['1 A ST', 'DULUTH MN 55802']), lot('X LLC', ['1 A STREET', 'DULUTH MN 55802'])])[0]!;
    expect(g.mail).toBe('1 A ST, DULUTH MN 55802');
  });
});

describe('ranking owners', () => {
  const groups = [
    { key: 'a', name: 'ALPHA', aliases: ['ALPHA'], mail: '', members: [0, 1] },
    { key: 'b', name: 'BRAVO', aliases: ['BRAVO'], mail: '', members: [2] },
    { key: 'c', name: 'CHARLIE', aliases: ['CHARLIE'], mail: '', members: [3, 4, 5] },
  ];
  const lots = [
    { units: 1, value: 100, rental: 0 },
    { units: 1, value: 100, rental: 1 },
    { units: 4, value: 900, rental: 1 },
    { units: 1, value: 10, rental: 1 },
    { units: 1, value: 10, rental: 1 },
    { units: 1, value: 10, rental: 2 },
  ];

  it('sorts by rental lots, then rental units, then value, largest first; counts the licensed lots when the basis is the roster', () => {
    const { owners, lotOwner } = rankOwners(groups, lots, 'roster');
    expect(owners.map((o) => o.name)).toEqual(['CHARLIE', 'BRAVO', 'ALPHA']);
    expect(owners[0]).toMatchObject({ parcels: 3, units: 3, value: 30, rentalParcels: 2, rentalUnits: 2, rentalValue: 20 });
    expect(owners[1]).toMatchObject({ rentalParcels: 1, rentalUnits: 4, rentalValue: 900 });
    expect(Array.from(lotOwner)).toEqual([2, 2, 1, 0, 0, 0]);
  });

  it('counts the stand-in lots when the basis is a stand-in', () => {
    const { owners } = rankOwners(groups, lots, 'stand-in');
    expect(owners.find((o) => o.name === 'CHARLIE')).toMatchObject({ rentalParcels: 1 });
    expect(owners.find((o) => o.name === 'ALPHA')).toMatchObject({ rentalParcels: 0 });
  });

  it('breaks ties by name in code-unit order', () => {
    const g = [
      { key: 'z', name: 'ZED', aliases: ['ZED'], mail: '', members: [0] },
      { key: 'y', name: 'YES', aliases: ['YES'], mail: '', members: [1] },
    ];
    const l = [
      { units: 1, value: 5, rental: 0 },
      { units: 1, value: 5, rental: 0 },
    ];
    expect(rankOwners(g, l, 'stand-in').owners.map((o) => o.name)).toEqual(['YES', 'ZED']);
  });
});

describe('the stand-in rental mark', () => {
  it('treats the residential classes as residential and nothing else', () => {
    expect(isResidentialClass('Residential 1 unit')).toBe(true);
    expect(isResidentialClass('Apartment (4 or more units)')).toBe(true);
    expect(isResidentialClass('Non-Homestead Qualifying Single Res Unit')).toBe(true);
    expect(isResidentialClass('Commercial Preferred')).toBe(false);
    expect(isResidentialClass('Unimproved Residential Land')).toBe(false);
    expect(isResidentialClass('')).toBe(false);
  });

  it('marks a residential lot with no homestead flag', () => {
    expect(standInRental({ useClass: 'Residential 1 unit', homestead: false })).toBe(true);
    expect(standInRental({ useClass: 'Residential 1 unit', homestead: true })).toBe(false);
    expect(standInRental({ useClass: 'Commercial Preferred', homestead: false })).toBe(false);
  });
});

describe('normalising a street address', () => {
  it('writes directions, street types and unit parts one way, and drops the city', () => {
    expect(normaliseStreetAddress('925 KENWOOD AVE DULUTH MN')).toBe('925 KENWOOD AVE');
    expect(normaliseStreetAddress('925 Kenwood Avenue, Duluth, MN 55803')).toBe('925 KENWOOD AVE');
    expect(normaliseStreetAddress('12 East 1st Street Apt 4')).toBe('12 E 1ST ST');
    expect(normaliseStreetAddress('12 E 1ST ST #4B')).toBe('12 E 1ST ST');
  });

  it('is empty for text with no house number', () => {
    expect(normaliseStreetAddress('PO BOX 5')).toBe('');
    expect(normaliseStreetAddress('')).toBe('');
  });
});

const rec = (over: Record<string, unknown> = {}) => ({
  CaseId: 'id-1',
  CaseType: 'Rental License - Duplex',
  CaseStatus: 'Issued',
  IssueDate: '2023-08-15T00:00:00',
  MainParcel: '010-2710-03741',
  Address: { FullAddress: '925 KENWOOD AVE DULUTH MN' },
  AddressDisplay: '925 KENWOOD AVE DULUTH MN',
  CompanyName: 'SISTERS BENEDICTINE',
  ...over,
});

describe('reading the licence roster', () => {
  it('turns a portal record into the small shape the matcher uses', () => {
    expect(licenceFields(rec())).toEqual({
      id: 'id-1',
      pin: '010-2710-03741',
      address: '925 KENWOOD AVE DULUTH MN',
      type: 2,
      status: 'Issued',
      issued: '2023-08-15',
      holder: 'SISTERS BENEDICTINE',
    });
  });

  it('is tolerant of missing fields', () => {
    expect(licenceFields({ CaseId: 'x' })).toEqual({ id: 'x', pin: undefined, address: undefined, type: 0, status: '', issued: '', holder: '' });
    expect(licenceFields(rec({ MainParcel: null, Address: null, AddressDisplay: '1 A ST' })).pin).toBeUndefined();
    expect(licenceFields(rec({ MainParcel: null, Address: null, AddressDisplay: '1 A ST' })).address).toBe('1 A ST');
  });

  it('maps the three licence types', () => {
    expect(licenceFields(rec({ CaseType: 'Rental License - Single Family' })).type).toBe(1);
    expect(licenceFields(rec({ CaseType: 'Rental License - Duplex' })).type).toBe(2);
    expect(licenceFields(rec({ CaseType: 'Rental License - Multi Dwelling (3+ Units)' })).type).toBe(3);
  });

  it('drops the test records and counts them', () => {
    const { licences, dropped } = parseRoster([rec(), rec({ CaseId: 't', MainParcel: '010-TEST-RECORD', Address: null, AddressDisplay: null })]);
    expect(licences.length).toBe(1);
    expect(dropped).toBe(1);
  });

  it('refuses a roster that is not a list', () => {
    expect(() => parseRoster({} as never)).toThrow();
  });

  it('names the active statuses', () => {
    expect([...ACTIVE_STATUSES].sort()).toEqual(['1st Renewal', '2nd Renewal', 'Issued', 'Issued with Comment', 'New License', 'Renewed', 'Temporary', 'Vacant']);
  });
});

describe('matching licences to lots', () => {
  const lots = [
    { pin: '010-0001-00010', addrKey: '1 A ST' },
    { pin: '010-0001-00020', addrKey: '2 A ST' },
    { pin: '010-0001-00030', addrKey: '3 A ST' },
    { pin: '010-0001-00040', addrKey: '3 A ST' },
  ];
  const L = (over: Record<string, unknown>) => ({ id: 'x', pin: undefined, address: undefined, type: 1, status: 'Issued', issued: '2023-01-01', holder: '', ...over });

  it('matches by lot number first, then by address', () => {
    const r = matchLicences(lots, [L({ id: 'a', pin: '010-0001-00010' }), L({ id: 'b', address: '2 A Street, Duluth MN' }), L({ id: 'c', pin: '999-9999-99999', address: '1 A ST' })]);
    expect(r.lotLicence[0]?.id).toBe('a');
    expect(r.lotLicence[1]?.id).toBe('b');
    expect(r.counts).toMatchObject({ activeByPin: 1, activeByAddress: 2, activeUnmatched: 0 });
  });

  it('counts a licence that matches nothing, and does not match an address two lots share', () => {
    const r = matchLicences(lots, [L({ id: 'd', address: '3 A ST' }), L({ id: 'e', pin: '000-0000-00000' })]);
    expect(r.lotLicence.every((x) => x === null)).toBe(true);
    expect(r.counts.activeUnmatched).toBe(2);
  });

  it('keeps one licence per lot, an active one over an inactive one, then the later issue date', () => {
    const r = matchLicences(lots, [
      L({ id: 'old', pin: '010-0001-00010', status: 'Issued', issued: '2020-01-01' }),
      L({ id: 'new', pin: '010-0001-00010', status: 'Renewed', issued: '2022-01-01' }),
      L({ id: 'gone', pin: '010-0001-00010', status: 'Withdrawn', issued: '2024-01-01' }),
      L({ id: 'only-inactive', pin: '010-0001-00020', status: 'Withdrawn' }),
    ]);
    expect(r.lotLicence[0]?.id).toBe('new');
    expect(r.lotLicence[1]).toMatchObject({ id: 'only-inactive', active: false });
    expect(r.lotLicence[0]?.active).toBe(true);
    expect(r.counts.active).toBe(2);
    expect(r.counts.total).toBe(4);
  });
});

describe('a lot on the grid', () => {
  const identity = (lon: number, lat: number): [number, number] => [lon, lat];

  it('gives the centre and the half extent in eighths of a pixel, over all rings', () => {
    const b = lotBox(
      [
        [
          [0, 0],
          [10, 0],
          [10, 4],
          [0, 4],
          [0, 0],
        ],
      ],
      identity,
    );
    expect(b).toEqual({ cx: 40, cy: 16, hw: 40, hh: 16 });
  });

  it('keeps a position outside the grid, negative included', () => {
    const b = lotBox(
      [
        [
          [-10, -4],
          [-2, -4],
          [-2, 0],
          [-10, 0],
          [-10, -4],
        ],
      ],
      identity,
    );
    expect(b.cx).toBe(-48);
    expect(b.cy).toBe(-16);
  });

  it('rounds the half extent up so the box covers the lot', () => {
    expect(
      lotBox(
        [
          [
            [0, 0],
            [0.3, 0],
            [0.3, 0.3],
            [0, 0.3],
            [0, 0],
          ],
        ],
        identity,
      ).hw,
    ).toBe(2);
  });
});

describe('buildings on lots', () => {
  const sq = (x0: number, y0: number, x1: number, y1: number) => [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ];
  const lots = [
    { rings: [sq(0, 0, 10, 10)] },
    { rings: [sq(20, 0, 30, 10), sq(23, 3, 27, 7)] }, // a lot with a hole
    { rings: [sq(24, 4, 26, 6)] }, // a lot inside the hole
    { rings: [sq(0, 0, 40, 40)] }, // a big lot that holds the first
  ];
  const index = buildLotIndex(lots, 4);

  it('finds the lot whose outline holds the point', () => {
    expect(findLot(index, 25, 5)).toBe(2);
    expect(findLot(index, 21, 1)).toBe(1);
  });

  it('prefers the smaller lot when outlines overlap', () => {
    expect(findLot(index, 5, 5)).toBe(0);
    expect(findLot(index, 35, 35)).toBe(3);
  });

  it('does not count a hole as part of a lot', () => {
    expect(findLot(index, 24, 3.5)).not.toBe(1);
  });

  it('answers -1 for a point on no lot, including one outside every cell', () => {
    expect(findLot(index, 100, 100)).toBe(-1);
    expect(findLot(index, -5, -5)).toBe(-1);
    expect(findLot(buildLotIndex([{ rings: [sq(0, 0, 1, 1)] }], 4), 3, 3)).toBe(-1);
  });

  it('finds the same lot by index as by testing every lot', () => {
    let wrong = 0;
    for (let i = 0; i < 400; i++) {
      const x = (i % 20) * 2 + 0.37;
      const y = Math.floor(i / 20) * 2 + 0.11;
      const brute = lots
        .map((l, k) => ({ k, inside: pointInAny(x, y, l.rings), area: Math.abs(areaOf(l.rings[0]!)) }))
        .filter((c) => c.inside)
        .sort((a, b) => a.area - b.area || a.k - b.k)[0];
      if ((brute?.k ?? -1) !== findLot(index, x, y)) wrong++;
    }
    expect(wrong).toBe(0);
  });
});

function pointInAny(x: number, y: number, rings: number[][][]) {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[i]!;
      const b = r[j]!;
      if (a[1]! > y !== b[1]! > y && x < ((b[0]! - a[0]!) * (y - a[1]!)) / (b[1]! - a[1]!) + a[0]!) inside = !inside;
    }
  }
  return inside;
}
function areaOf(r: number[][]) {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    s += a[0]! * b[1]! - b[0]! * a[1]!;
  }
  return s / 2;
}
