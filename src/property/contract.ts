/**
 * The property layer's contract (issue #55, proof of concept): the baked files the page loads from `public/property/`, declared once.
 * `scripts/build-property.mjs` validates what it writes with these schemas, and the page parses what it loads with the same ones
 * (`parseParcelsJson`, `parseParcelTable` below). This file transforms nothing; it only says what a valid file is.
 *
 * Three files:
 *  - `parcels.json`           the sidecar: counts, sources, and the names, sizes and sha256 of the other two files.
 *  - `parcels-table.json`     one columnar table of every lot (parcel) in the map box, plus the grouped owners.
 *  - `building-parcels.bin`   one Uint32 (little-endian) per record of `public/terrain/duluth-buildings.bin`, in that file's order:
 *                             the index of the lot the building stands on, or `NO_PARCEL`.
 *
 * Property status (additive, optional): the table can also carry six columns (`status`, `statusDate`, `statusNote`, `flags`, `forfeitYear`, `statuses`) and the sidecar a
 * `status` block, made by `scripts/build-property.mjs` from the city's inspections and wrecking permits and the county's tax records (`scripts/lib/property-status.mjs`).
 *
 * Positions are integers of 1/8 pixel of the inner elevation grid (the same quantum as the buildings), x east and y south from the
 * grid's north-west corner. A lot outside the inner grid keeps its true position (it can be negative or beyond the grid's size).
 * Money is whole US dollars. A missing number is 0; a missing text is ''.
 *
 * Liquor licences (additive, optional, issue #57): the table can also carry three columns (`liquor`, `liquorTypes`, `liquorCategories`), the sidecar a `liquor` block and
 * a `premises` file reference, and a fifth baked file `premises.json` lists every licence of the city council's yearly renewal list with the lot it was placed on, or -1
 * (`PremisesJsonSchema` below). They are made by `scripts/build-property.mjs` from the council list and the named places of OpenStreetMap (`scripts/lib/liquor-match.mjs`).
 */

import { z } from 'zod';
import { GridSchema } from '../scene/gridSchema';

export const PARCELS_FORMAT = 'duluth-parcels';
export const PARCELS_VERSION = 1;
/** `building-parcels.bin` value for a building on no known lot. */
export const NO_PARCEL = 0xffffffff;
/** Positions are integers of 1/8 pixel of the inner grid. */
export const PARCEL_POSITION_QUANTUM = 8;

/** How a lot counts as a rental: 0 not a rental, 1 on the city's rental licence roster, 2 stand-in (residential, no homestead flag). */
export const RENTAL_NONE = 0;
export const RENTAL_LICENSED = 1;
export const RENTAL_STAND_IN = 2;

/** The bits of the table's optional `flags` column (property status): the county marks the lot delinquent, projects its forfeiture, an older demolition is on record, a condemnation inspection is on record and closed. */
export const FLAG_DELINQUENT = 1;
export const FLAG_PROJECTED_FORFEIT = 2;
export const FLAG_OLDER_DEMOLITION = 4;
export const FLAG_CONDEMNATION_CLOSED = 8;
const FLAGS_ALL = 15;

const count = () => z.int().min(0);
const sha = () => z.string().regex(/^[0-9a-f]{64}$/);
const fileRef = (ext: string) =>
  z.object({
    file: z.string().regex(new RegExp(`^[a-z0-9-]+\\.${ext}$`), { error: `the file name is not a plain .${ext} name` }),
    bytes: z.int().positive(),
    sha256: sha(),
  });

/**
 * @displayName Property layer sidecar
 * @strategicPurpose Tells the page which lot table and building link belong together, and how the rental mark was made, so a stand-in is never shown as a licence.
 * @tacticalObjective Carries the format and version, the capture date, the grid the positions refer to, the counts, the rental basis and the two data files with their sha256.
 */
export const ParcelsJsonSchema = z.object({
  format: z.literal(PARCELS_FORMAT, { error: `the property file format must be ${PARCELS_FORMAT}` }),
  version: z.literal(PARCELS_VERSION, { error: `the property file version must be ${PARCELS_VERSION}` }),
  capturedOn: z.iso.date(),
  grid: GridSchema,
  quantum: z.literal(PARCEL_POSITION_QUANTUM),
  /** `roster`: the rental mark comes from the city's licence roster. `stand-in`: no roster was available; residential lots with no homestead flag are marked instead. */
  rentalBasis: z.enum(['roster', 'stand-in']),
  counts: z.object({
    /** The rows of the lot table, one per county map feature. Older readers read this as the lot count; one lot number can have several features, so the page says `lots` instead. */
    parcels: count(),
    owners: count(),
    buildings: count(),
    buildingsLinked: count(),
    rentalLicensed: count(),
    rentalStandIn: count(),
    /** Roster counts (additive, optional so older files and fixtures still parse). `licencesTotal`: roster records read, test records dropped. `licencesActive`: of those, in force. The three below count the ACTIVE ones. */
    licencesTotal: count().optional(),
    licencesActive: count().optional(),
    licencesMatchedByPin: count().optional(),
    licencesMatchedByAddress: count().optional(),
    licencesUnmatched: count().optional(),
    /**
     * Additive, optional: one lot number can be published as several county map features (pieces) that repeat the lot's attributes. `lots` is the number of distinct lot
     * numbers (the lots every count and total on the page is over), `features` the number of rows in the table (equal to `parcels`), `piecesOfRepeatedLots` the rows
     * that are a further piece of a lot counted on another row (`features` minus `lots`). `rentalLicensed`, `rentalStandIn`, the roster counts and the status counts are over lots.
     */
    lots: count().optional(),
    features: count().optional(),
    piecesOfRepeatedLots: count().optional(),
  }),
  /**
   * Additive, optional: the property status (issue #55). `perStatus` counts the lots per designation; `demolition` says how the demolished lots were found
   * (`permit`, `licence`) and how many lots with a demolition on record were NOT marked because they were rebuilt (`rebuiltBy`: a later year built, an active
   * rental licence, a homestead flag, a building the county still lists); `flags` counts each flag bit; `condemnedOrVacantAlsoLicensed` counts the condemned or vacant lots that also carry an
   * active rental licence; `sources` counts, per source, the records read and how they were placed on lots.
   */
  status: z
    .object({
      statuses: z.array(z.string().min(1)).min(1),
      perStatus: z.record(z.string(), count()),
      demolition: z.object({ permit: count(), licence: count(), rebuiltNotMarked: count(), rebuiltBy: z.object({ built: count(), rental: count(), homestead: count(), standing: count() }) }),
      flags: z.object({ delinquent: count(), projectedForfeit: count(), olderDemolition: count(), condemnationClosed: count() }),
      condemnedOrVacantAlsoLicensed: count(),
      sources: z.object({
        inspections: z.object({ read: count(), byPin: count(), byAddress: count(), unmatched: count(), noLotNumber: count() }),
        permits: z.object({ read: count(), byPin: count(), byAddress: count(), unmatched: count(), noLotNumber: count() }),
        licences: z.object({ read: count(), byPin: count(), byAddress: count(), unmatched: count(), noLotNumber: count() }),
        forfeited: z.object({ read: count(), matched: count() }),
        taxMarked: z.object({ read: count(), matched: count() }),
      }),
    })
    .optional(),
  /** Additive, optional: the pinned inputs and the code the bake ran (sha256 each), so a replay can be compared. */
  inputs: z.record(z.string(), z.string()).optional(),
  /**
   * Additive, optional: these files are a cached copy of public records, built by `npm run refresh:property` (locally or by the deploy workflow) and not stored in this
   * repository. `maxAgeDays` is the interval after which the source is read again (`scripts/lib/cache-policy.mjs`); each source names what it is, who publishes it,
   * when it was captured and the last day the copy counts as fresh. An older file without the block still parses.
   */
  cache: z
    .object({
      maxAgeDays: z.int().min(1),
      sources: z.array(z.object({ name: z.string().min(1), publisher: z.string().min(1), capturedOn: z.iso.date(), expiresOn: z.iso.date() })).min(1),
    })
    .optional(),
  /**
   * Additive, optional (issue #57): how the council's liquor licences were placed on lots. `licences` is the number of licences on the council's list; `byMethod` counts those
   * placed by each method (the licence's own address note, a named OpenStreetMap place, a council matter that names the business and an address); `ambiguous` could not be
   * chosen between several places or lots and `unmatched` fit none; `lots` is the number of distinct lots that carry at least one licence; `nearestLot` counts place-name
   * placements whose point was on no lot and took the nearest lot within 25 m; `places` is the number of named OpenStreetMap places read; `councilMatters` the liquor-titled
   * council matters read. `matter` is the renewal resolution the list came from.
   */
  liquor: z
    .object({
      licences: count(),
      byMethod: z.object({ address: count(), 'place-name': count(), 'matter-address': count() }),
      ambiguous: count(),
      unmatched: count(),
      lots: count(),
      nearestLot: count(),
      places: count(),
      councilMatters: count(),
      matter: z.object({ file: z.string().min(1), date: z.iso.date() }),
    })
    .optional(),
  table: fileRef('json'),
  buildings: fileRef('bin'),
  /** Additive, optional (issue #57): `premises.json`, present when the council's liquor list was available. */
  premises: fileRef('json').optional(),
  /** One line per source, shown on the page as the credit. */
  credits: z.array(z.string().min(1)).min(1),
});
export type ParcelsJson = z.infer<typeof ParcelsJsonSchema>;

/**
 * @displayName Grouped property owner
 * @strategicPurpose Lets the page rank owners and light up everything one owner holds, although the public record writes the same owner in several spellings.
 * @tacticalObjective One owner as grouped by the bake (taxpayer name and mailing address): the display name, the spellings merged into it, the mailing address, and totals over all lots and over rental lots.
 */
export const OwnerSchema = z.object({
  name: z.string().min(1),
  /** Every spelling merged into this owner, the display name included. */
  aliases: z.array(z.string().min(1)).min(1),
  mail: z.string(),
  /** Lots (distinct lot numbers) of this owner. A further map piece of a lot number is not counted again, and neither are its units or value. */
  parcels: count(),
  units: count(),
  value: count(),
  rentalParcels: count(),
  rentalUnits: count(),
  rentalValue: count(),
});
export type Owner = z.infer<typeof OwnerSchema>;

const ints = () => z.array(z.int());
const naturals = () => z.array(count());
const texts = () => z.array(z.string());

/**
 * @displayName Lot table
 * @strategicPurpose The public record of every lot in the map box in one download, so a click and the owner ranking need no request to the county.
 * @tacticalObjective Columnar: every array has one entry per lot, in the same order. `owners` is sorted by rental lots, then rental units, then value, largest first; `owner` holds an index into it.
 */
export const ParcelTableSchema = z
  .object({
    /** The county lot number, for example `010-1234-56789` in form. */
    pin: texts(),
    /** The property's street address, or '' when the record has none. */
    addr: texts(),
    owner: naturals(),
    emvTotal: naturals(),
    emvLand: naturals(),
    emvBldg: naturals(),
    /** 0 when unknown. */
    yearBuilt: naturals(),
    units: naturals(),
    /** Index into `useClasses`. */
    useClass: naturals(),
    homestead: z.array(z.union([z.literal(0), z.literal(1)])),
    /** 0 when there is no sale on record. */
    saleYear: naturals(),
    saleValue: naturals(),
    finSqFt: naturals(),
    rental: z.array(z.union([z.literal(RENTAL_NONE), z.literal(RENTAL_LICENSED), z.literal(RENTAL_STAND_IN)])),
    /** The lot's centre, in 1/8 pixel of the inner grid. */
    cx: ints(),
    cy: ints(),
    /** Half the lot's extent east-west and north-south, in 1/8 pixel: a box to draw around the lot. */
    hw: naturals(),
    hh: naturals(),
    useClasses: z.array(z.string().min(1)),
    owners: z.array(OwnerSchema),
    /**
     * Additive, optional columns from the city's rental licence roster (all four present together, or none). `licType`: 0 no licence on record,
     * 1 single family, 2 duplex, 3 multi dwelling (3+ units). `licStatus`: index into `licStatuses` of the lot's best licence record (an active one
     * first), also when it is not in force; 0 (the empty string) when there is none. `licHolder`: the roster's holder name, '' when none (it can be a manager, not the owner).
     */
    licType: z.array(z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)])).optional(),
    licStatus: naturals().optional(),
    licHolder: texts().optional(),
    licStatuses: z.array(z.string()).optional(),
    /**
     * Additive, optional columns of the property status (all six present together, or none). `status`: index into `statuses` (demolished, condemned, vacant,
     * county-held, rental, homestead, unknown, in that order). `statusDate`: the year of the deciding record, 0 when none. `statusNote`: short plain text, ''
     * when none. `flags`: bits 1 delinquent tax, 2 projected forfeiture, 4 an older demolition on record, 8 a condemnation inspection on record that is now
     * closed. `forfeitYear`: the county's projected forfeiture year, 0 when none.
     */
    status: naturals().optional(),
    statusDate: naturals().optional(),
    statusNote: texts().optional(),
    flags: naturals().optional(),
    forfeitYear: naturals().optional(),
    statuses: z.array(z.string().min(1)).optional(),
    /**
     * Additive, optional: one lot number can be published as several county map features (pieces) with the same attributes. `piece` is 0 for the row that is the lot's
     * record (the largest `emvTotal`; a tie goes to the lowest county feature id) and 1 for a further piece of that lot. Every piece row carries the lot's full record,
     * so a click on any piece opens the same record, and every count and total is taken over the rows with `piece` 0. A table without the column has one row per lot.
     */
    piece: z.array(z.union([z.literal(0), z.literal(1)])).optional(),
    /**
     * Additive, optional columns of the liquor licences (all three present together, or none; issue #57). `liquor`: how many licences of the council's list are placed on the
     * lot (every piece of a lot carries its lot's value). `liquorTypes`: a bit mask over `liquorCategories`, bit i set when the lot has a licence of category i, 0 when it has none.
     * `liquorCategories`: the category names of the council's list, in its order (at most 30, so the mask fits a 32-bit integer).
     */
    liquor: naturals().optional(),
    liquorTypes: naturals().optional(),
    liquorCategories: z.array(z.string().min(1)).max(30).optional(),
  })
  .superRefine((t, ctx) => {
    const n = t.pin.length;
    const columns = ['addr', 'owner', 'emvTotal', 'emvLand', 'emvBldg', 'yearBuilt', 'units', 'useClass', 'homestead', 'saleYear', 'saleValue', 'finSqFt', 'rental', 'cx', 'cy', 'hw', 'hh'] as const;
    for (const c of columns) {
      if (t[c].length !== n) ctx.addIssue({ code: 'custom', message: `column ${c} has ${t[c].length} entries, pin has ${n}` });
    }
    if (t.piece !== undefined && t.piece.length !== n) ctx.addIssue({ code: 'custom', message: `column piece has ${t.piece.length} entries, pin has ${n}` });
    const optional = [t.licType, t.licStatus, t.licHolder];
    if (optional.some((c) => c !== undefined) && (optional.some((c) => c === undefined) || t.licStatuses === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'the licence columns (licType, licStatus, licHolder, licStatuses) come together or not at all' });
    }
    for (const [name, c] of [
      ['licType', t.licType],
      ['licStatus', t.licStatus],
      ['licHolder', t.licHolder],
    ] as const) {
      if (c !== undefined && c.length !== n) ctx.addIssue({ code: 'custom', message: `column ${name} has ${c.length} entries, pin has ${n}` });
    }
    const designation = [t.status, t.statusDate, t.statusNote, t.flags, t.forfeitYear, t.statuses];
    if (designation.some((c) => c !== undefined) && designation.some((c) => c === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'the status columns (status, statusDate, statusNote, flags, forfeitYear, statuses) come together or not at all' });
    }
    for (const [name, c] of [
      ['status', t.status],
      ['statusDate', t.statusDate],
      ['statusNote', t.statusNote],
      ['flags', t.flags],
      ['forfeitYear', t.forfeitYear],
    ] as const) {
      if (c !== undefined && c.length !== n) ctx.addIssue({ code: 'custom', message: `column ${name} has ${c.length} entries, pin has ${n}` });
    }
    const liquorColumns = [t.liquor, t.liquorTypes, t.liquorCategories];
    if (liquorColumns.some((c) => c !== undefined) && liquorColumns.some((c) => c === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'the liquor columns (liquor, liquorTypes, liquorCategories) come together or not at all' });
    }
    for (const [name, c] of [
      ['liquor', t.liquor],
      ['liquorTypes', t.liquorTypes],
    ] as const) {
      if (c !== undefined && c.length !== n) ctx.addIssue({ code: 'custom', message: `column ${name} has ${c.length} entries, pin has ${n}` });
    }
    let badMask = 0;
    let badLiquor = 0;
    if (t.liquor !== undefined && t.liquorTypes !== undefined && t.liquorCategories !== undefined) {
      const limit = 2 ** t.liquorCategories.length;
      for (let i = 0; i < n; i++) {
        const mask = t.liquorTypes[i] ?? 0;
        if (mask >= limit) badMask++;
        if ((t.liquor[i] ?? 0) > 0 !== mask > 0) badLiquor++;
      }
    }
    if (badMask > 0) ctx.addIssue({ code: 'custom', message: `${badMask} lots carry a liquor category bit the list does not have` });
    if (badLiquor > 0) ctx.addIssue({ code: 'custom', message: `${badLiquor} lots have a licence count and no licence category, or the reverse` });
    let badOwner = 0;
    let badClass = 0;
    let badStatus = 0;
    let badDesignation = 0;
    let badFlags = 0;
    for (let i = 0; i < n; i++) {
      if ((t.owner[i] ?? -1) >= t.owners.length) badOwner++;
      if ((t.useClass[i] ?? -1) >= t.useClasses.length) badClass++;
      if (t.licStatus !== undefined && t.licStatuses !== undefined && (t.licStatus[i] ?? -1) >= t.licStatuses.length) badStatus++;
      if (t.status !== undefined && t.statuses !== undefined && (t.status[i] ?? -1) >= t.statuses.length) badDesignation++;
      if (t.flags !== undefined && (t.flags[i] ?? 0) > FLAGS_ALL) badFlags++;
    }
    if (badDesignation > 0) ctx.addIssue({ code: 'custom', message: `${badDesignation} lots point at a designation that is not in the list` });
    if (badFlags > 0) ctx.addIssue({ code: 'custom', message: `${badFlags} lots carry a flag bit the contract does not define` });
    if (badStatus > 0) ctx.addIssue({ code: 'custom', message: `${badStatus} lots point at a licence status that is not in the list` });
    if (badOwner > 0) ctx.addIssue({ code: 'custom', message: `${badOwner} lots point at an owner that is not in the list` });
    if (badClass > 0) ctx.addIssue({ code: 'custom', message: `${badClass} lots point at a use class that is not in the list` });
  });
export type ParcelTable = z.infer<typeof ParcelTableSchema>;

/** The boundary parse of the sidecar: throws a readable error instead of handing on a file of another shape. */
export function parseParcelsJson(raw: unknown): ParcelsJson {
  const parsed = ParcelsJsonSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`property file parcels.json is not valid: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** The boundary parse of the lot table. */
export function parseParcelTable(raw: unknown): ParcelTable {
  const parsed = ParcelTableSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`property file parcels-table.json is not valid: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** One lot, read out of the table by index: what the detail card shows. */
export interface ParcelView {
  index: number;
  pin: string;
  addr: string;
  owner: Owner;
  ownerIndex: number;
  emvTotal: number;
  emvLand: number;
  emvBldg: number;
  yearBuilt: number;
  units: number;
  useClass: string;
  homestead: boolean;
  saleYear: number;
  saleValue: number;
  finSqFt: number;
  rental: 0 | 1 | 2;
}

/** Pure: the lot at `index`, or null when the index is out of range. */
export function parcelAt(table: ParcelTable, index: number): ParcelView | null {
  if (!Number.isInteger(index) || index < 0 || index >= table.pin.length) return null;
  const ownerIndex = table.owner[index] ?? 0;
  const owner = table.owners[ownerIndex];
  if (!owner) return null;
  return {
    index,
    pin: table.pin[index] ?? '',
    addr: table.addr[index] ?? '',
    owner,
    ownerIndex,
    emvTotal: table.emvTotal[index] ?? 0,
    emvLand: table.emvLand[index] ?? 0,
    emvBldg: table.emvBldg[index] ?? 0,
    yearBuilt: table.yearBuilt[index] ?? 0,
    units: table.units[index] ?? 0,
    useClass: table.useClasses[table.useClass[index] ?? -1] ?? '',
    homestead: table.homestead[index] === 1,
    saleYear: table.saleYear[index] ?? 0,
    saleValue: table.saleValue[index] ?? 0,
    finSqFt: table.finSqFt[index] ?? 0,
    rental: table.rental[index] ?? RENTAL_NONE,
  };
}

// ---- detected changes (issue #56, additive) ---------------------------------------------------------------------------------------------
//
// `changes.json` is the fourth baked file, made by `scripts/build-property.mjs` from the history file `data/cache/property-history.jsonl` (one line per
// detected change, appended each time a refresh brings a newer capture; `scripts/lib/property-changes.mjs`). Like the other three it is built from
// public records, git-ignored and not stored in this repository. The history lines are parsed with `HistoryLineSchema` on read and checked with it on write.

export const CHANGES_FORMAT = 'duluth-property-changes';
export const CHANGES_VERSION = 1;
/** The kinds of detected change, in the order the page lists them. */
export const CHANGE_KINDS = ['status', 'licence', 'homestead', 'tax', 'owner', 'value', 'lot', 'premises'] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];
/** The kinds of dated source record in the 90-day list. */
export const RECENT_KINDS = ['placard', 'vacant', 'demolition', 'licence-issued', 'licence-ended', 'council'] as const;
export type RecentKind = (typeof RECENT_KINDS)[number];
/** How many history records `changes.json` keeps, and how many dated source records. */
export const CHANGES_HISTORY_CAP = 2000;
export const CHANGES_RECENT_CAP = 1000;

const kindCounts = <K extends readonly string[]>(kinds: K) => z.object(Object.fromEntries(kinds.map((k) => [k, count()])) as Record<K[number], ReturnType<typeof count>>);

/**
 * @displayName Detected property change
 * @strategicPurpose Says what changed on one lot between two captures of the public records, in plain words, so the page can list it and the map can mark where.
 * @tacticalObjective One record per changed thing: the kind, the lot number and street address, plain-text before and after, a short note (for a status change both evidence notes) and the capture date it was detected on.
 */
export const ChangeRecordSchema = z.object({
  kind: z.enum(CHANGE_KINDS),
  /** The county lot number. */
  pin: z.string().min(1),
  addr: z.string(),
  from: z.string(),
  to: z.string(),
  note: z.string(),
  /** The newest capture date among the sources of the capture the change was detected in (never the clock). */
  detectedOn: z.iso.date(),
});
export type ChangeRecord = z.infer<typeof ChangeRecordSchema>;

/**
 * @displayName Dated source record
 * @strategicPurpose Shows the dated entries the city and county records already hold for a lot (a placard, an open vacant-building result, a finished demolition, a licence issued or ended), so the page is useful before a second capture exists, and never as a detected change.
 * @tacticalObjective One entry: the kind, the lot, a short description, the date the record carries and the source it came from. A council matter (kind `council`, issue #57) names a lot only when its title names a matched licence's trade name; otherwise its lot number and address are empty.
 */
export const RecentRecordSchema = z
  .object({
    kind: z.enum(RECENT_KINDS),
    pin: z.string(),
    addr: z.string(),
    what: z.string().min(1),
    date: z.iso.date(),
    source: z.string().min(1),
  })
  .refine((r) => r.kind === 'council' || r.pin !== '', { error: 'a dated source record other than a council matter names a lot' });
export type RecentRecord = z.infer<typeof RecentRecordSchema>;

/**
 * @displayName Property changes file
 * @strategicPurpose Tells the page which lots changed status, licence, homestead, tax mark, taxpayer or value between two captures, and which dated entries the records carry for the last 90 days, without a request to the city or county.
 * @tacticalObjective Carries the two capture dates compared, the count per kind and the records of the newest comparison, the last 2,000 detected records newest first, and the dated source records of the 90 days before the newest capture with their counts and what was left out.
 */
export const ChangesJsonSchema = z.object({
  format: z.literal(CHANGES_FORMAT, { error: `the changes file format must be ${CHANGES_FORMAT}` }),
  version: z.literal(CHANGES_VERSION, { error: `the changes file version must be ${CHANGES_VERSION}` }),
  generatedFrom: z.object({
    /** The capture date this capture was compared with; null when no earlier capture was compared (only one capture exists so far). */
    previousCapturedOn: z.iso.date().nullable(),
    /** The newest capture date among the sources of the property files this file belongs to. */
    capturedOn: z.iso.date(),
  }),
  /** Per kind, over `latest`. */
  counts: kindCounts(CHANGE_KINDS),
  latest: z.array(ChangeRecordSchema),
  history: z.array(ChangeRecordSchema).max(CHANGES_HISTORY_CAP),
  /** The window the dated source records were taken from, both days included. */
  recentWindow: z.object({ from: z.iso.date(), to: z.iso.date(), days: z.int().min(1) }),
  /** Per kind, before the cap. */
  recentCounts: kindCounts(RECENT_KINDS),
  /** Source records in the window that were left out: no usable date, placed on no lot, or dated after the capture. */
  recentSkipped: z.object({ noDate: count(), unplaced: count(), afterCapture: count() }),
  recent: z.array(RecentRecordSchema).max(CHANGES_RECENT_CAP),
});
export type ChangesJson = z.infer<typeof ChangesJsonSchema>;

/**
 * @displayName Property history line
 * @strategicPurpose Keeps every detected change for good in an append-only file, and records every comparison (also one that found nothing), so a refresh run twice never counts a change twice.
 * @tacticalObjective One line of `data/cache/property-history.jsonl`: either a `run` line (the two capture dates compared and how many changes were found) or a `change` line (one change record), each carrying the run key of the comparison.
 */
export const HistoryLineSchema = z.discriminatedUnion('entry', [
  z.object({ entry: z.literal('run'), runKey: z.string().regex(/^[0-9a-f]{64}$/), previousCapturedOn: z.iso.date(), capturedOn: z.iso.date(), changes: count() }),
  ChangeRecordSchema.extend({ entry: z.literal('change'), runKey: z.string().regex(/^[0-9a-f]{64}$/) }),
]);
export type HistoryLine = z.infer<typeof HistoryLineSchema>;

/** The boundary parse of the changes file. */
export function parseChangesJson(raw: unknown): ChangesJson {
  const parsed = ChangesJsonSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`property file changes.json is not valid: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

// ---- the licensed premises (issue #57, additive) ---------------------------------------------------------------------------------------------
//
// `premises.json` is the fifth baked file, made by `scripts/build-property.mjs` from the city council's yearly liquor-licence renewal list (a Legistar attachment) and the
// named places of OpenStreetMap. One record per licence of the list, in the list's order, with the lot it was placed on (the lot's PRIMARY row in the lot table) or -1, and how.
// The licensees and trade names are businesses, not people; the file is still git-ignored with the rest of the baked property files.

export const PREMISES_FORMAT = 'duluth-premises';
export const PREMISES_VERSION = 1;
/** How a licence was placed on a lot, or why not. The first three place it; `ambiguous` could not choose between several places or lots; `unmatched` fit none. */
export const LIQUOR_METHODS = ['address', 'place-name', 'matter-address', 'ambiguous', 'unmatched'] as const;
export type LiquorMethod = (typeof LIQUOR_METHODS)[number];
/** The methods that place a licence on a lot. */
export const LIQUOR_PLACED_METHODS = ['address', 'place-name', 'matter-address'] as const;
const placed = (m: LiquorMethod) => m === 'address' || m === 'place-name' || m === 'matter-address';

/**
 * @displayName Licensed premises record
 * @strategicPurpose Says, for one liquor licence of the council's list, which business holds it, in what category, on which lot, and by what evidence it was put there, so the page never shows a guessed placement as a fact.
 * @tacticalObjective One licence: the index of its category, the trade name and licensee as the council writes them, the lot index (-1 when not placed), the method, whether the nearest lot within 25 m was taken, and the point (1/8 pixel of the inner grid) when placed.
 */
export const PremisesRecordSchema = z.object({
  /** Index into the file's `categories`. */
  category: z.int().min(0),
  /** The trade name (the council's DBA column); '' when the row has none. */
  trade: z.string(),
  licensee: z.string().min(1),
  /** The lot's primary row in the lot table; -1 when the licence is not placed. */
  lot: z.int().min(-1),
  method: z.enum(LIQUOR_METHODS),
  /** 1 when a named place's point was on no lot and the nearest lot within 25 m was taken. */
  near: z.union([z.literal(0), z.literal(1)]),
  /** Where the licence is, in 1/8 pixel of the inner grid: the named place for a place-name match, else the lot's centre; null when not placed. */
  point: z.tuple([z.int(), z.int()]).nullable(),
});
export type PremisesRecord = z.infer<typeof PremisesRecordSchema>;

/**
 * @displayName Licensed premises file
 * @strategicPurpose Gives the page every liquor licence of the council's yearly list, placed on a lot or not, so it can colour the map, list the licences and say plainly which ones could not be placed.
 * @tacticalObjective Format `duluth-premises` version 1: the renewal matter (file number and day), the category names and one record per licence in the council's order.
 */
export const PremisesJsonSchema = z
  .object({
    format: z.literal(PREMISES_FORMAT, { error: `the premises file format must be ${PREMISES_FORMAT}` }),
    version: z.literal(PREMISES_VERSION, { error: `the premises file version must be ${PREMISES_VERSION}` }),
    matter: z.object({ file: z.string().min(1), date: z.iso.date() }),
    categories: z.array(z.string().min(1)).min(1).max(30),
    licences: z.array(PremisesRecordSchema),
  })
  .superRefine((p, ctx) => {
    let badCategory = 0;
    let badPlacing = 0;
    let badNear = 0;
    for (const l of p.licences) {
      if (l.category >= p.categories.length) badCategory++;
      if (placed(l.method) !== l.lot >= 0 || l.lot >= 0 !== (l.point !== null)) badPlacing++;
      if (l.near === 1 && l.method !== 'place-name') badNear++;
    }
    if (badCategory > 0) ctx.addIssue({ code: 'custom', message: `${badCategory} licences point at a category that is not in the list` });
    if (badPlacing > 0) ctx.addIssue({ code: 'custom', message: `${badPlacing} licences have a lot or a point that does not fit their method` });
    if (badNear > 0) ctx.addIssue({ code: 'custom', message: `${badNear} licences are marked near a lot without being matched to a named place` });
  });
export type PremisesJson = z.infer<typeof PremisesJsonSchema>;

/** The boundary parse of the premises file. */
export function parsePremisesJson(raw: unknown): PremisesJson {
  const parsed = PremisesJsonSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`property file premises.json is not valid: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
