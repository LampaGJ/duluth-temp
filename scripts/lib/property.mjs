// The pure rules of the property proof of concept (issue #55): the strict row of the county capture, owner grouping, the rental mark,
// lots on the grid and buildings on lots. Used by scripts/capture-parcels.mjs (the row schema), scripts/build-property.mjs (everything else)
// and the property tests. No clock, no Math.random, no I/O: the same input always gives the same output, so the bake is replayable byte for byte.
// Every sort here compares code units (`<` on strings), never a locale.
import { z } from 'zod';

// ---- the county capture ------------------------------------------------------------------------------------------------------

/** The layer the capture reads: St. Louis County "Parcels State Standard", layer 6 of the Open_Data MapServer. */
export const PARCELS_LAYER_URL = 'https://gis.stlouiscountymn.gov/server2/rest/services/GeneralUse/Open_Data/MapServer/6';

/**
 * The only fields the capture asks for, in the order the schema declares them. Never `*`: the layer also holds the county's own editing
 * fields and many columns the bake does not read. TAX_* is who gets the tax bill (the owner the page groups on); OWNER_NAME is the fallback
 * when the taxpayer name is empty. The site address is assembled from ANUMBERPRE, ANUMBER, ANUMBERSUF, ST_PRE_DIR, ST_NAME, ST_POS_TYP, ST_POS_DIR.
 */
export const PARCEL_OUT_FIELDS = [
  'OBJECTID',
  'COUNTY_PIN',
  'ANUMBERPRE',
  'ANUMBER',
  'ANUMBERSUF',
  'ST_PRE_DIR',
  'ST_NAME',
  'ST_POS_TYP',
  'ST_POS_DIR',
  'ZIP',
  'OWNER_NAME',
  'TAX_NAME',
  'TAX_ADD_L1',
  'TAX_ADD_L2',
  'TAX_ADD_L3',
  'TAX_ADD_L4',
  'HOMESTEAD',
  'EMV_LAND',
  'EMV_BLDG',
  'EMV_TOTAL',
  'YEAR_BUILT',
  'NUM_UNITS',
  'USECLASS1',
  'SALE_DATE',
  'SALE_VALUE',
  'FIN_SQ_FT',
];

const Str = z.string().nullable();
const Num = z.number().nullable();

/** The attributes of one county feature. Strict: an attribute the query did not ask for fails the capture. */
const ParcelAttributes = z.strictObject({
  OBJECTID: z.int().positive(),
  COUNTY_PIN: Str,
  ANUMBERPRE: Str,
  ANUMBER: Num,
  ANUMBERSUF: Str,
  ST_PRE_DIR: Str,
  ST_NAME: Str,
  ST_POS_TYP: Str,
  ST_POS_DIR: Str,
  ZIP: Num,
  OWNER_NAME: Str,
  TAX_NAME: Str,
  TAX_ADD_L1: Str,
  TAX_ADD_L2: Str,
  TAX_ADD_L3: Str,
  TAX_ADD_L4: Str,
  HOMESTEAD: Str,
  EMV_LAND: Num,
  EMV_BLDG: Num,
  EMV_TOTAL: Num,
  YEAR_BUILT: Num,
  NUM_UNITS: Num,
  USECLASS1: Str,
  SALE_DATE: Str,
  SALE_VALUE: Num,
  FIN_SQ_FT: Num,
});

const Position = z.tuple([z.number(), z.number()]);
const Ring = z.array(Position).min(4, { error: 'a lot ring needs at least four positions' });

/**
 * One line of data/cache/parcels-stlouis.ndjson: a county feature as the service returned it (attributes and polygon rings in lon, lat
 * degrees). Strict on both levels, so an unexpected attribute or geometry key fails the capture instead of reaching the cache.
 *
 * @displayName County lot feature
 * @strategicPurpose The lot cache holds personal fields on purpose (owner, taxpayer, mailing address), so only the named fields may enter it and a county editing field must fail the capture.
 * @tacticalObjective One county map feature: the 26 requested attributes (lot number, address parts, names, mailing lines, values, year built, units, use class, sale) and the lot's polygon rings, or null.
 */
export const ParcelRowSchema = z.strictObject({
  attributes: ParcelAttributes,
  geometry: z.strictObject({ rings: z.array(Ring).min(1) }).nullable(),
});

// ---- the capture's pure steps (scripts/capture-parcels.mjs, now a wrapper over the updater; `finishParcels` is the registry's assembly) ----

/** Fewer lots than this for the map rectangle means a truncated or filtered answer: nothing is pinned. */
export const PARCEL_MIN_ROWS = 50_000;

/**
 * The county service's list of feature ids inside the map rectangle.
 *
 * @displayName County lot id list
 * @strategicPurpose The id list is what every captured page is checked against, id by id, because the service's own count query reports one feature more than it will return.
 * @tacticalObjective Parses the answer of the id-only query as `{ objectIds: positive integers }`; any other shape stops the capture.
 */
const ParcelIdListSchema = z.object({ objectIds: z.array(z.int().positive()) });

/** The answer of the id-only query: the feature ids, ascending. */
export function parseParcelIdList(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`the id list is not JSON (${err instanceof Error ? err.message : String(err)})`);
  }
  const parsed = ParcelIdListSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`the id list is not { objectIds }:\n${z.prettifyError(parsed.error)}`);
  return parsed.data.objectIds.slice().sort((a, b) => a - b);
}

/**
 * One page of the layer's query operation: every feature parsed with the strict row schema, in the order served. The envelope's other keys
 * (`fieldAliases`, `fields`) are not kept. An error body, a missing features list and a row that does not fit throw with `label` in the message.
 */
export function parseParcelPage(text, label) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`${label} is not JSON (${err instanceof Error ? err.message : String(err)})`);
  }
  if (raw !== null && typeof raw === 'object' && raw.error) throw new Error(`${label}: the service answered with an error: ${JSON.stringify(raw.error).slice(0, 200)}`);
  if (raw === null || typeof raw !== 'object' || !Array.isArray(raw.features))
    throw new Error(`${label} has no features array (keys: ${raw !== null && typeof raw === 'object' ? Object.keys(raw).join(', ') : typeof raw})`);
  return raw.features.map((f, i) => {
    const parsed = ParcelRowSchema.safeParse(f);
    if (!parsed.success) throw new Error(`${label} feature ${i + 1} (OBJECTID ${f?.attributes?.OBJECTID}) is not a parcel row:\n${z.prettifyError(parsed.error)}`);
    return parsed.data;
  });
}

/** The pinned file's text: one county feature per line in OBJECTID order, a newline after the last. */
export const serialiseParcels = (rows) => `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;

/**
 * The finish function of the registry source `county-lots` with its floor of rows: the first answer is the id list, the rest are the pages in order. Every
 * feature is parsed with the strict row schema, the OBJECTIDs must be strictly increasing and equal the service's own id list, and the file is written
 * as the capture wrote it. `minRows` is a parameter so a test with a small recording can lower the floor.
 */
export function makeFinishParcels({ minRows }) {
  return (answers) => {
    const ids = parseParcelIdList(answers[0] ?? '');
    const rows = [];
    let previous = 0;
    for (let n = 1; n < answers.length; n++) {
      for (const row of parseParcelPage(answers[n] ?? '', `page ${n}`)) {
        const id = row.attributes.OBJECTID;
        if (!(id > previous)) throw new Error(`OBJECTID ${id} does not come after ${previous}: the rows are not ordered, or an id repeats`);
        previous = id;
        rows.push(row);
      }
    }
    if (rows.length !== ids.length) throw new Error(`${rows.length} lots came back, the service listed ${ids.length} ids. The data changed while it was read, or a page was cut short`);
    if (!rows.every((row, i) => row.attributes.OBJECTID === ids[i])) throw new Error('the OBJECTIDs that came back are not the ones the service listed');
    if (rows.length < minRows) throw new Error(`only ${rows.length} rows came back; expected at least ${minRows} for this rectangle`);
    return { text: serialiseParcels(rows), records: rows.length };
  };
}

/** The registry's `finish` for `county-lots`. */
export const finishParcels = makeFinishParcels({ minRows: PARCEL_MIN_ROWS });

// ---- the site address ------------------------------------------------------------------------------------------------------------

const collapse = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
/** Code-unit order, never a locale. */
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The property's street address from the county's parts, for example `3510 MINNESOTA AVE`; '' when the record has no house number or no street. */
export function siteAddress(a) {
  const number = a.ANUMBER;
  if (number === null || number === undefined || !(number > 0) || collapse(a.ST_NAME) === '') return '';
  return [a.ANUMBERPRE, String(Math.trunc(number)), a.ANUMBERSUF, a.ST_PRE_DIR, a.ST_NAME, a.ST_POS_TYP, a.ST_POS_DIR]
    .map(collapse)
    .filter((s) => s !== '')
    .join(' ');
}

// ---- names and mailing addresses ---------------------------------------------------------------------------------------------------

const NAME_WORDS = new Map([
  ['INCORPORATED', 'INC'],
  ['CORPORATION', 'CORP'],
  ['COMPANY', 'CO'],
  ['LIMITED', 'LTD'],
  ['TRUSTEES', 'TRUSTEE'],
  ['ETAL', ''],
  ['ETUX', ''],
  ['ETVIR', ''],
]);

/**
 * A taxpayer name as a grouping key: upper case, punctuation and spacing collapsed, company and trust words written one way (LLC, L L C and
 * L.L.C. are all LLC; INCORPORATED is INC; TRUSTEES is TRUSTEE), the et al forms dropped, and everything from a care-of mark on dropped.
 */
export function normaliseName(raw) {
  let s = (raw ?? '').toUpperCase();
  s = s.replace(/\bC\/O\b.*$/, ' ');
  s = s
    .replace(/&/g, ' AND ')
    .replace(/['`]/g, '')
    .replace(/\./g, '')
    .replace(/[^A-Z0-9 ]/g, ' ');
  s = collapse(s);
  s = s
    .replace(/\bET (AL|UX|VIR)\b/g, ' ')
    .replace(/\bL L L P\b/g, 'LLLP')
    .replace(/\bL L C\b/g, 'LLC')
    .replace(/\bL L P\b/g, 'LLP')
    .replace(/\bL P\b/g, 'LP');
  return collapse(
    collapse(s)
      .split(' ')
      .map((w) => (NAME_WORDS.has(w) ? NAME_WORDS.get(w) : w))
      .join(' '),
  );
}

const DIRECTIONS = new Map([
  ['NORTH', 'N'],
  ['SOUTH', 'S'],
  ['EAST', 'E'],
  ['WEST', 'W'],
  ['NORTHEAST', 'NE'],
  ['NORTHWEST', 'NW'],
  ['SOUTHEAST', 'SE'],
  ['SOUTHWEST', 'SW'],
]);
const STREET_TYPES = new Map([
  ['STREET', 'ST'],
  ['AVENUE', 'AVE'],
  ['AV', 'AVE'],
  ['ROAD', 'RD'],
  ['BOULEVARD', 'BLVD'],
  ['DRIVE', 'DR'],
  ['LANE', 'LN'],
  ['COURT', 'CT'],
  ['PLACE', 'PL'],
  ['TERRACE', 'TER'],
  ['HIGHWAY', 'HWY'],
  ['CIRCLE', 'CIR'],
  ['PARKWAY', 'PKWY'],
  ['ALLEY', 'ALY'],
  ['TRAIL', 'TRL'],
  ['SQUARE', 'SQ'],
]);
const ORDINALS = new Map([
  ['FIRST', '1ST'],
  ['SECOND', '2ND'],
  ['THIRD', '3RD'],
  ['FOURTH', '4TH'],
  ['FIFTH', '5TH'],
  ['SIXTH', '6TH'],
  ['SEVENTH', '7TH'],
  ['EIGHTH', '8TH'],
  ['NINTH', '9TH'],
  ['TENTH', '10TH'],
]);
const ADDRESS_WORDS = new Map([...DIRECTIONS, ...STREET_TYPES, ...ORDINALS]);
const standardiseWords = (s) =>
  s
    .split(' ')
    .map((w) => ADDRESS_WORDS.get(w) ?? w)
    .join(' ');

/**
 * The mailing address (up to four lines) as a grouping key, '' when there is none: the care-of and attention lines are left out, a post office box
 * is written `PO BOX n`, street words and directions are standardised, punctuation and spacing collapse and a ZIP+4 becomes the ZIP.
 */
export function normaliseMail(lines) {
  const kept = lines.map((l) => collapse(l)).filter((l) => l !== '' && !/^(C\/O|ATTN\b|ATTENTION\b|%)/i.test(l));
  let s = kept.join(' ').toUpperCase();
  s = s.replace(/\bP\.?\s?O\.?\s?BOX\b/g, 'PO BOX').replace(/\bPOST OFFICE BOX\b/g, 'PO BOX');
  s = collapse(s.replace(/\./g, '').replace(/[^A-Z0-9 ]/g, ' '));
  s = s.replace(/\b(\d{5}) \d{4}\b/g, '$1');
  return standardiseWords(s);
}

/**
 * A street address as a matching key: `925 Kenwood Avenue, Duluth, MN 55803` and `925 KENWOOD AVE` both give `925 KENWOOD AVE`. The city, state and ZIP
 * are cut off, so is a unit part (`APT 4`, `#4B`); '' when the text does not start with a house number.
 */
export function normaliseStreetAddress(raw) {
  let s = (raw ?? '').toUpperCase().replace(/\s*#.*$/, '');
  s = collapse(s.replace(/[.,]/g, ' '));
  s = s.replace(/ (DULUTH|HERMANTOWN|PROCTOR|CLOQUET|ESKO|MN|MINNESOTA)\b.*$/, '').replace(/ \d{5}\b.*$/, '');
  s = s.replace(/ (APT|APARTMENT|UNIT|STE|SUITE|BLDG|BUILDING|FL|FLOOR|LOWER|UPPER|REAR|BSMT)\b.*$/, '');
  s = collapse(s.replace(/[^A-Z0-9 ]/g, ' '));
  if (!/^\d/.test(s)) return '';
  return standardiseWords(s);
}

// ---- one lot number on several map features ----------------------------------------------------------------------------------------

/**
 * The attributes of a lot that a piece takes from its primary row: everything the table records about the lot except where the piece is drawn.
 * The county repeats a lot's attributes on every feature of the lot number, so they agree except for a sale value the county splits between
 * features (`pieceDisagreements` counts the rest).
 */
export const LOT_RECORD_FIELDS = ['addr', 'taxName', 'ownerName', 'mail', 'emvLand', 'emvBldg', 'emvTotal', 'yearBuilt', 'units', 'useClass', 'homestead', 'saleYear', 'saleValue', 'finSqFt'];

/**
 * The county publishes some lots as several map features (pieces) with the SAME lot number. One lot is one count: for each distinct lot number
 * ONE row is primary and the others are pieces. The primary row is the one with the largest `value` (the county's estimated total value); a tie goes to
 * the lowest `objectId`. A row with no lot number is a lot of its own. `rows` is `{ pin, value, objectId }` each.
 * Returns `piece` (per row: 0 primary, 1 piece), `primaryOf` (per row: the index of its lot's primary row), `primaries` (the primary rows' indices in row
 * order), `slotOf` (per row: the position of its lot's primary row in `primaries`), and the counts `lots`, `features`, `piecesOfRepeatedLots`
 * and `repeatedLotNumbers` (lot numbers on more than one row).
 */
export function lotPieces(rows) {
  const n = rows.length;
  const best = new Map();
  const sizes = new Map();
  for (let i = 0; i < n; i++) {
    const row = rows[i];
    if (row.pin === '') continue;
    sizes.set(row.pin, (sizes.get(row.pin) ?? 0) + 1);
    const b = best.get(row.pin);
    if (b === undefined) {
      best.set(row.pin, i);
      continue;
    }
    const cur = rows[b];
    if (row.value > cur.value || (row.value === cur.value && row.objectId < cur.objectId)) best.set(row.pin, i);
  }
  const piece = new Uint8Array(n);
  const primaryOf = new Uint32Array(n);
  const slotOf = new Uint32Array(n);
  const primaries = [];
  for (let i = 0; i < n; i++) {
    const pin = rows[i].pin;
    const primary = pin === '' ? i : best.get(pin);
    primaryOf[i] = primary;
    piece[i] = primary === i ? 0 : 1;
    if (primary === i) {
      slotOf[i] = primaries.length;
      primaries.push(i);
    }
  }
  for (let i = 0; i < n; i++) slotOf[i] = slotOf[primaryOf[i]];
  let repeatedLotNumbers = 0;
  for (const size of sizes.values()) if (size > 1) repeatedLotNumbers++;
  return { piece, primaryOf, primaries: Uint32Array.from(primaries), slotOf, lots: primaries.length, features: n, piecesOfRepeatedLots: n - primaries.length, repeatedLotNumbers };
}

/** A list with one entry per primary row (in `primaries` order), spread over every row: each piece takes its lot's entry. */
export function expandFromPrimaries(pieces, perPrimary) {
  return Array.from({ length: pieces.piece.length }, (_, i) => perPrimary[pieces.slotOf[i]]);
}

/**
 * Where the pieces of a lot do not carry the same record: `lots` is the number of lots with at least one piece that differs from its primary row on one of
 * `fields`, and `byField` the number of lots that differ on each field. `rows` carry the fields; `primaryOf` is from `lotPieces`.
 */
export function pieceDisagreements(rows, primaryOf, fields = LOT_RECORD_FIELDS) {
  const lotsDiffering = new Set();
  const byField = {};
  const perLotFields = new Map();
  rows.forEach((row, i) => {
    const primary = primaryOf[i];
    if (primary === i) return;
    for (const f of fields) {
      if (JSON.stringify(row[f]) === JSON.stringify(rows[primary][f])) continue;
      lotsDiffering.add(primary);
      const seen = perLotFields.get(primary) ?? new Set();
      perLotFields.set(primary, seen.add(f));
    }
  });
  for (const seen of perLotFields.values()) for (const f of seen) byField[f] = (byField[f] ?? 0) + 1;
  return { lots: lotsDiffering.size, byField };
}

/** Give every piece the record of its primary row (`fields`), keeping the piece's own outline and box: a click on any piece opens the same record. Changes `rows`. */
export function copyPrimaryRecords(rows, primaryOf, fields = LOT_RECORD_FIELDS) {
  rows.forEach((row, i) => {
    const primary = primaryOf[i];
    if (primary === i) return;
    for (const f of fields) row[f] = Array.isArray(rows[primary][f]) ? rows[primary][f].slice() : rows[primary][f];
  });
}

// ---- owners ------------------------------------------------------------------------------------------------------------------------

const NO_OWNER = 'NO OWNER ON RECORD';

/** Most frequent first, then the shortest, then code-unit order. */
function rankSpellings(counts) {
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || byCodeUnit(a[0], b[0])).map((e) => e[0]);
}

/**
 * Group lots (`{ taxName, ownerName, mail: string[] }` each) into owners. The key is the normalised mailing address when there is one (who gets
 * the tax bill: different spellings at one address are one owner, and so are unrelated names at one bank or office address), else the normalised
 * name. The taxpayer name is used, and the owner name only when the taxpayer name is empty. A group lists every spelling merged into it
 * (`aliases`, the display name first) and the most common raw mailing address. Groups come in order of their first lot; `members` are lot indices.
 * A lot with `piece: 1` (a further map feature of a lot number counted on another row) joins its group but is left out of the spelling and address counts.
 */
export function groupOwners(lots) {
  const byKey = new Map();
  const groups = [];
  lots.forEach((lot, index) => {
    const raw = collapse(lot.taxName) || collapse(lot.ownerName);
    const mailKey = normaliseMail(lot.mail);
    const key = mailKey !== '' ? `A|${mailKey}` : `N|${normaliseName(raw)}`;
    let g = byKey.get(key);
    if (!g) {
      g = { key, members: [], names: new Map(), mails: new Map() };
      byKey.set(key, g);
      groups.push(g);
    }
    g.members.push(index);
    // A piece of a lot (`piece` 1) repeats its primary row's record: it is a member of the group, but it does not vote on the spelling or the address.
    if (lot.piece === 1) return;
    const name = raw === '' ? NO_OWNER : raw;
    g.names.set(name, (g.names.get(name) ?? 0) + 1);
    const mail = lot.mail
      .map(collapse)
      .filter((l) => l !== '')
      .join(', ');
    if (mail !== '') g.mails.set(mail, (g.mails.get(mail) ?? 0) + 1);
  });
  return groups.map((g) => {
    const aliases = rankSpellings(g.names);
    return { key: g.key, name: aliases[0], aliases, mail: g.mails.size === 0 ? '' : rankSpellings(g.mails)[0], members: g.members };
  });
}

/**
 * Total each group over its lots (`{ units, value, rental }` per lot: rental 0, 1 licensed or 2 stand-in) and sort: rental lots, then rental units, then
 * value, largest first, ties by name then key in code-unit order. The rental totals count licensed lots when `basis` is `roster`, stand-in lots
 * otherwise. Returns the owners and, per lot, the index of its owner in that order. A lot with `piece: 1` has its owner in `lotOwner` but adds to no total:
 * `parcels` and every other total count each lot number once, on its primary row.
 */
export function rankOwners(groups, lots, basis) {
  const counted = basis === 'roster' ? 1 : 2;
  const totals = groups.map((g) => {
    const o = { name: g.name, aliases: g.aliases, mail: g.mail, parcels: 0, units: 0, value: 0, rentalParcels: 0, rentalUnits: 0, rentalValue: 0 };
    for (const m of g.members) {
      const lot = lots[m];
      if (lot.piece === 1) continue;
      o.parcels++;
      o.units += lot.units;
      o.value += lot.value;
      if (lot.rental === counted) {
        o.rentalParcels++;
        o.rentalUnits += lot.units;
        o.rentalValue += lot.value;
      }
    }
    return o;
  });
  const order = totals
    .map((_, i) => i)
    .sort((a, b) => {
      const x = totals[a];
      const y = totals[b];
      return y.rentalParcels - x.rentalParcels || y.rentalUnits - x.rentalUnits || y.value - x.value || byCodeUnit(x.name, y.name) || byCodeUnit(groups[a].key, groups[b].key);
    });
  const lotOwner = new Uint32Array(lots.length);
  order.forEach((groupIndex, rank) => {
    for (const m of groups[groupIndex].members) lotOwner[m] = rank;
  });
  return { owners: order.map((i) => totals[i]), lotOwner };
}

// ---- the stand-in rental mark ---------------------------------------------------------------------------------------------------------

/**
 * The county use classes (`USECLASS1`) treated as residential for the stand-in mark: one to three unit homes (homestead or not), non-homestead
 * single units, apartments of four or more units, low-income rental housing and short-term rentals. Not residential here: vacant or seasonal land,
 * land trust homes, manufactured home parks, commercial, institutional and public classes.
 */
export const RESIDENTIAL_CLASSES = new Set([
  'Residential 1 unit',
  'Residential 2-3 units',
  'Residential Non-hstd 1-3 Units not 4bb',
  'Residential 1-3 units Previously SRR',
  'Non-Homestead Qualifying Single Res Unit',
  'Apartment (4 or more units)',
  'Qual Low Income Rental Housing - 4+ units',
  'Short Term Rental',
]);
export const isResidentialClass = (useClass) => RESIDENTIAL_CLASSES.has(useClass);
/** A residential lot with no homestead flag: a guess at a rental, shown as a guess. */
export const standInRental = ({ useClass, homestead }) => isResidentialClass(useClass) && !homestead;

// ---- the rental licence roster ---------------------------------------------------------------------------------------------------------

/** The portal's statuses that count as a licence in force. Everything else (In Review, Withdrawn, Transferred, Inactive, Revoked, Torn Down, Expired, ...) does not. */
export const ACTIVE_STATUSES = new Set(['Issued', 'Issued with Comment', '1st Renewal', '2nd Renewal', 'Renewed', 'New License', 'Temporary', 'Vacant']);
/** Units to assume for a licensed lot the county gives no unit count: single family 1, duplex 2, multi dwelling (3 or more) 3. A floor, not a count. */
export const LICENCE_UNIT_FLOOR = [0, 1, 2, 3];

const PIN_FORM = /^\d{3}-\d{4}-\d{5}$/;
const text = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * THE ONE PLACE that knows the portal's field names: a roster record becomes `{ id, pin, address, type, status, issued, holder }`. `type` is 1 single
 * family, 2 duplex, 3 multi dwelling, 0 anything else. Missing fields give `undefined` (pin, address) or '' and never throw.
 */
export function licenceFields(rec) {
  const pin = text(rec?.MainParcel);
  const address = text(rec?.Address?.FullAddress) || text(rec?.AddressDisplay) || text(rec?.Address?.AddressLine1);
  const caseType = text(rec?.CaseType);
  return {
    id: text(rec?.CaseId),
    pin: PIN_FORM.test(pin) ? pin : undefined,
    address: address === '' ? undefined : address,
    type: /single/i.test(caseType) ? 1 : /duplex/i.test(caseType) ? 2 : /multi/i.test(caseType) ? 3 : 0,
    status: text(rec?.CaseStatus),
    issued: text(rec?.IssueDate).slice(0, 10),
    holder: text(rec?.CompanyName) || text(rec?.HolderCompanyName),
  };
}

/** Read the roster file's JSON: an array of portal records. Test records (a lot number holding TEST) are dropped and counted; a record with neither a lot number nor an address stays and is simply unmatched. */
export function parseRoster(raw) {
  if (!Array.isArray(raw)) throw new Error('the rental roster is not a list of licence records');
  const licences = [];
  let dropped = 0;
  for (const rec of raw) {
    const f = licenceFields(rec);
    if (/TEST/i.test(text(rec?.MainParcel))) {
      dropped++;
      continue;
    }
    licences.push(f);
  }
  return { licences, dropped };
}

const pinKey = (pin) => pin.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
/** A beats B: an active licence over an inactive one, then the later issue date, then the lower id. */
const better = (a, b) => (a.active !== b.active ? a.active : a.issued !== b.issued ? a.issued > b.issued : a.id < b.id);

/**
 * The two lookups a record is placed on a lot by (`lots` is `{ pin, addrKey }` each): the lot number, and the street address key (several lots
 * can share one). Shared by the licence matcher below and the status rules (scripts/lib/property-status.mjs), so there is one placing rule.
 */
export function buildLotLookup(lots) {
  const byPin = new Map();
  const byAddress = new Map();
  lots.forEach((lot, i) => {
    const k = pinKey(lot.pin ?? '');
    if (k !== '' && !byPin.has(k)) byPin.set(k, i);
    if (lot.addrKey) byAddress.set(lot.addrKey, [...(byAddress.get(lot.addrKey) ?? []), i]);
  });
  return { byPin, byAddress };
}

/**
 * The lot a record (`{ pin, address }`, either may be undefined) stands on: by lot number when the county table has it, else by street address
 * when exactly one lot has that address (an address two lots share is not guessed). `how` is `pin`, `address` or '' (placed on no lot, `lot` -1).
 */
export function locateLot(lookup, rec) {
  if (rec.pin !== undefined && lookup.byPin.has(pinKey(rec.pin))) return { lot: lookup.byPin.get(pinKey(rec.pin)), how: 'pin' };
  if (rec.address !== undefined) {
    const hits = lookup.byAddress.get(normaliseStreetAddress(rec.address));
    if (hits !== undefined && hits.length === 1) return { lot: hits[0], how: 'address' };
  }
  return { lot: -1, how: '' };
}

/**
 * Match licences to lots (`{ pin, addrKey }` each): by lot number first, then by street address when exactly one lot has that address (an address two
 * lots share is not guessed). Each lot keeps its best licence, an active one first. `counts` has every licence (`total`) and, over the active ones,
 * how many matched by lot number, by address, or not at all.
 */
export function matchLicences(lots, licences) {
  const lookup = buildLotLookup(lots);
  const lotLicence = new Array(lots.length).fill(null);
  const counts = { total: 0, active: 0, activeByPin: 0, activeByAddress: 0, activeUnmatched: 0 };
  for (const lic of licences) {
    const active = ACTIVE_STATUSES.has(lic.status);
    counts.total++;
    if (active) counts.active++;
    const { lot, how } = locateLot(lookup, lic);
    if (active) {
      if (how === 'pin') counts.activeByPin++;
      else if (how === 'address') counts.activeByAddress++;
      else counts.activeUnmatched++;
    }
    if (lot >= 0) {
      const candidate = { ...lic, active };
      if (lotLicence[lot] === null || better(candidate, lotLicence[lot])) lotLicence[lot] = candidate;
    }
  }
  return { lotLicence, counts };
}

// ---- lots on the grid, buildings on lots ---------------------------------------------------------------------------------------------------

/** The quantum of the stored positions: 1/8 pixel of the inner grid (the same as scripts/lib/vector.mjs QUANTUM and src/property/contract.ts). */
export const POSITION_QUANTUM = 8;

/**
 * A lot's box in 1/8 pixel of the grid: its centre, and half its extent east-west and north-south (rounded up, so the box covers the lot).
 * `rings` are in lon, lat; `project` is the grid projector (scripts/lib/vector.mjs `gridProjector`), so there is one projection in the repository.
 */
export function lotBox(rings, project) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of rings) {
    for (const [lon, lat] of ring) {
      const [x, y] = project(lon, lat);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const q = POSITION_QUANTUM;
  return {
    cx: Math.round(((minX + maxX) / 2) * q) + 0,
    cy: Math.round(((minY + maxY) / 2) * q) + 0,
    hw: Math.ceil(((maxX - minX) / 2) * q - 1e-9),
    hh: Math.ceil(((maxY - minY) / 2) * q - 1e-9),
  };
}

const ringArea = (ring) => {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s / 2);
};

function insideRings(x, y, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i];
      const b = ring[j];
      if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
  }
  return inside;
}

/**
 * A uniform grid over the lots' bounding boxes (`lots[i].rings` in pixels, `cell` pixels a side), so a point is tested against the few lots whose box
 * shares its cell and not against every lot.
 */
export function buildLotIndex(lots, cell) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const boxes = lots.map((lot) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const ring of lot.rings) {
      for (const [x, y] of ring) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (x0 < minX) minX = x0;
    if (y0 < minY) minY = y0;
    if (x1 > maxX) maxX = x1;
    if (y1 > maxY) maxY = y1;
    return [x0, y0, x1, y1];
  });
  const cols = Math.ceil((maxX - minX) / cell) + 1;
  const rows = Math.ceil((maxY - minY) / cell) + 1;
  const cellOf = (v, lo) => Math.floor((v - lo) / cell);
  const start = new Uint32Array(cols * rows + 1);
  const each = (fn) => {
    boxes.forEach((b, i) => {
      if (!Number.isFinite(b[0])) return;
      for (let cy = cellOf(b[1], minY); cy <= cellOf(b[3], minY); cy++) for (let cx = cellOf(b[0], minX); cx <= cellOf(b[2], minX); cx++) fn(cy * cols + cx, i);
    });
  };
  each((c) => start[c + 1]++);
  for (let c = 0; c < cols * rows; c++) start[c + 1] += start[c];
  const fill = start.slice(0, cols * rows);
  const items = new Uint32Array(start[cols * rows]);
  each((c, i) => {
    items[fill[c]++] = i;
  });
  const areas = lots.map((lot) => (lot.rings.length > 0 ? ringArea(lot.rings[0]) : 0));
  return { lots, boxes, areas, cell, minX, minY, maxX, maxY, cols, rows, start, items };
}

/** The index of the lot whose outline holds (x, y), holes excluded; the smaller lot when outlines overlap (then the lower index); -1 when none does. */
export function findLot(index, x, y) {
  if (!(x >= index.minX && x <= index.maxX && y >= index.minY && y <= index.maxY)) return -1;
  const c = Math.floor((y - index.minY) / index.cell) * index.cols + Math.floor((x - index.minX) / index.cell);
  let best = -1;
  for (let k = index.start[c]; k < index.start[c + 1]; k++) {
    const i = index.items[k];
    const b = index.boxes[i];
    if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
    if (best >= 0 && !(index.areas[i] < index.areas[best])) continue;
    if (insideRings(x, y, index.lots[i].rings)) best = i;
  }
  return best;
}
