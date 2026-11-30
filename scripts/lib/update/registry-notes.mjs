// @pocTriage: not a throwaway. The hand-written notes beside the data updater's source registry (issue #58, item datasets-index-from-registry): the prose of
// docs/datasets.md that no registry field, manifest or graph edge can state. docs/datasets.md is generated from the registry, the hosts, the manifests and
// these notes by scripts/build-datasets-index.mjs; test/datasets-index.test.ts fails when the committed index is stale.
//
// One entry per source key, in the registry's order. Six notes are required for every key (the five hand-written labels of a dataset block and its unit of
// record, which the registry does not hold): `whatItIsFor`, `unitOfRecord`, `fieldNotes`, `joinKeys`, `coverage`, `limits`. They are copied verbatim from the
// index as it was hand-written, one line each, and are never generated. `heading` (optional) keeps a block's heading where the registry's `title` is a different
// words. `additions` (optional) holds, per generated label, the hand-written text that follows the generated head: facts the registry cannot state (a count
// made from a git-ignored cache, a helper library, a test file). An addition starts with its own first separator (a comma, a semicolon, a full stop and a space,
// or a bracket) and ends with a full stop; a label whose generated head is empty is made of its addition alone.
//
// A sentence here that states a number a manifest also holds (a count, a capture date) is a candidate for trimming: the generated head already says it.
import { z } from 'zod';
import { loadRegistry } from './registry.mjs';

const Prose = z
  .string()
  .min(1)
  .regex(/^[^\n]+$/, { error: 'one line of text' });

/** The hand-written notes (required) for one source, and the optional heading and additions. */
const Additions = z.strictObject({
  publisher: Prose.optional(),
  source: Prose.optional(),
  access: Prose.optional(),
  count: Prose.optional(),
  fieldsKept: Prose.optional(),
  freshness: Prose.optional(),
  terms: Prose.optional(),
  inThisRepo: Prose.optional(),
});

/** The note fields every source must have, and the keys of `additions`. */
export const NOTE_FIELDS = Object.freeze(['whatItIsFor', 'unitOfRecord', 'fieldNotes', 'joinKeys', 'coverage', 'limits']);
export const ADDITION_FIELDS = Object.freeze(Object.keys(Additions.shape));

/**
 * The hand-written notes of one dataset block: what it is for, its unit of record, field notes, join keys, coverage and limits, plus an optional heading and
 * the verbatim hand-written remainder of each generated label.
 *
 * @displayName Dataset index note
 * @strategicPurpose The Duluth data agent reads docs/datasets.md first on every question; the prose that no registry field can state must survive the move from a hand-kept file to a generated one, and be refused when a note is missing.
 * @tacticalObjective Requires the six notes as single lines of text, allows a heading override and a set of additions keyed by generated label, and refuses any other key.
 */
export const RegistryNoteSchema = z.strictObject({
  heading: Prose.optional(),
  whatItIsFor: Prose,
  unitOfRecord: Prose,
  fieldNotes: Prose,
  joinKeys: Prose,
  coverage: Prose,
  limits: Prose,
  additions: Additions.optional(),
});

/**
 * Every source's notes, by source key.
 *
 * @displayName Dataset index notes
 * @strategicPurpose A source with no note would render a block with a hole in it, and a note for a key the registry no longer has would rot unseen; both are refused when the file loads.
 * @tacticalObjective Maps each source key to its note, and (through parseRegistryNotes) requires exactly the registry's keys.
 */
export const RegistryNotesSchema = z.record(z.string(), RegistryNoteSchema);

/** Parse the notes and check they cover exactly `sourceKeys`: throws naming every missing and every unknown key. */
export function parseRegistryNotes(value, sourceKeys) {
  const parsed = RegistryNotesSchema.safeParse(value);
  if (!parsed.success) throw new Error(`the registry notes do not fit their schema:\n${z.prettifyError(parsed.error)}`);
  const have = Object.keys(parsed.data);
  const unknown = have.filter((k) => !sourceKeys.includes(k));
  const missing = sourceKeys.filter((k) => !have.includes(k));
  if (unknown.length > 0 || missing.length > 0)
    throw new Error(`the registry notes and the registry disagree: no source for ${unknown.join(', ') || '(none)'}; no note for ${missing.join(', ') || '(none)'}`);
  return parsed.data;
}

const NOTES = {
  'county-lots': {
    whatItIsFor:
      'Gives every lot in the map box its outline box, taxpayer and value, which the property layer uses to colour buildings by value, by rental mark or by owner, to rank owners and to fill the lot detail card.',
    unitOfRecord:
      "One county map feature (a parcel feature with its outline). A lot number (`COUNTY_PIN`) can be published as several features (pieces) that repeat the lot's attributes, so a feature is not always a lot.",
    fieldNotes:
      "`EMV_*` is the assessor's estimated market value (EMV), an estimate with a vintage, not a sale price; the county's tax year is 2026 and market year 2025 (from the 2026-11-30 inventory). `TAX_NAME` is who gets the tax bill; `OWNER_NAME` is the titleholder as the county writes it, and the bake uses it only when `TAX_NAME` is empty (`scripts/lib/property.mjs:330`). Both names are free text of at most 35 characters, with no owner identifier (from the 2026-11-30 inventory). `HOMESTEAD`: the bake sets the flag when the field holds any non-empty value (`scripts/build-property.mjs:232`); the values seen are `Y` and `F` (from the 2026-11-30 inventory). `NUM_UNITS` is the county's count and is often 0; where it is 0 and the lot has a licence in force, the bake uses a floor from the licence type (single family 1, duplex 2, multi dwelling 3), which is a floor and not a count (`scripts/build-property.mjs:272`). `SALE_DATE` is text; the year is read from its last four digits. `ANUMBER` of 0 or an empty `ST_NAME` gives no address (`siteAddress`, `scripts/lib/property.mjs:102`).",
    joinKeys: '`COUNTY_PIN` joins to `MainParcel` of `rental-licences-city`, `inspections-city`, `demolition-permits-city` and to `PRCL_NBR` of `tax-forfeit-county`. Buildings join by position only.',
    coverage: 'St. Louis County, Minnesota, inside the map box. Not covered: the Wisconsin side (Superior and Douglas County); the county data ends at the state line.',
    limits:
      'One lot number can have several map features, so a count of features is not a count of lots: every count and total the project makes is over distinct lot numbers. An estimate with a vintage, not a price and not an appraisal. No owner identifier, so "who owns" is a grouping and not a fact. The taxpayer is not necessarily the owner and neither is the licence holder. No people behind a company. `NUM_UNITS` is unreliable where it is 0. No lot records for Wisconsin. The page never queries the county live.',
    additions: {
      source:
        ', layer "Parcels State Standard" (`scripts/lib/property.mjs:10`, `data/raw/parcels-inputs.json`). The county lists the layer as query-only (capabilities Map, Query, Data) (from the 2026-11-30 inventory).',
      access:
        '. Captured by `scripts/capture-parcels.mjs`, not read by the page. Read-only query operation (GET) with the box as an envelope, paged by `OBJECTID`, 2,000 per page, one request at a time, 1.5 s apart. `returnGeometry=true`, `outSR=4326`, `geometryPrecision=6`, `f=json`. The `outFields` list is explicit (26 fields, never `*`).',
      count:
        ", on 68,378 distinct lot numbers. 365 lot numbers are on more than one feature (333 on two, 32 on three or more, the largest on 246), which makes 836 extra features; no repeated lot number is blank. Three of the repeated values are placeholder text, not lot numbers, written on unrelated features that all have no owner on record and a value of 0: `Unidentified` (246 features), `Unsurveyed Land` (86) and `Unknown` (11); they account for 340 of the 836 extra features, and the bake counts each of the three as one lot like any other repeated value (counted from the table). The pieces of a lot carry the same attributes except `SALE_VALUE`, which differs between pieces on 278 of the 365 lots (counted from the cache; the reason is not in the data); the bake takes the lot's record from one primary feature (see `property-table-derived`). The service's id list gives 69,214 while its count-only query gives 69,215 (comment in `scripts/capture-parcels.mjs`), so the id list is the truth the pages are checked against. 186,378 lots county-wide (from the 2026-11-30 inventory).",
      fieldsKept:
        ". In detail: Identity `OBJECTID`, `COUNTY_PIN` (baked as `pin`). Site address `ANUMBERPRE`, `ANUMBER`, `ANUMBERSUF`, `ST_PRE_DIR`, `ST_NAME`, `ST_POS_TYP`, `ST_POS_DIR`, `ZIP` (the first seven are assembled into `addr`; `ZIP` is captured but not baked). Names `OWNER_NAME`, `TAX_NAME` (grouped into `owner`, with `aliases`). Mailing address `TAX_ADD_L1` to `TAX_ADD_L4` (baked as the owner group's `mail`). `HOMESTEAD` (baked as `homestead` 0 or 1). Values `EMV_LAND` (`emvLand`), `EMV_BLDG` (`emvBldg`), `EMV_TOTAL` (`emvTotal`). Building facts `YEAR_BUILT` (`yearBuilt`), `NUM_UNITS` (`units`), `USECLASS1` (`useClass`, an index into `useClasses`), `FIN_SQ_FT` (`finSqFt`). Sale `SALE_DATE` (baked as `saleYear`, its last four digits), `SALE_VALUE` (`saleValue`). The outline rings are kept in the cache; the table keeps only the box `cx`, `cy`, `hw`, `hh`.",
      freshness: '. The county can edit at any time. The refresh interval is `PROPERTY_CACHE_MAX_AGE_DAYS` (`scripts/lib/cache-policy.mjs:15`).',
      terms:
        '. The county\'s data page says the data is provided "as is" with no warranty and states no redistribution terms (from the 2026-11-30 inventory). Credit line the page shows: "St. Louis County, MN - Enterprise GIS (Open Data service, Parcels State Standard layer), captured 2026-11-30. Lot outlines, owners (taxpayer name and mailing address) and values are the county\'s public record; the Wisconsin (Superior) side of the map is not covered." (`public/property/parcels.json`, `credits`).',
      inThisRepo: '; the manifest holds no names; strict row schema `ParcelRowSchema` in `scripts/lib/property.mjs`; the bake writes into `property-table-derived`.',
    },
  },
  'rental-licences-city': {
    whatItIsFor: 'Marks a lot as a licensed rental when a licence in force matches its lot number or its street address, and carries the licence type, status and holder onto the lot detail card.',
    unitOfRecord: 'One licence case (`CaseId`). A lot can have several, and the active one wins in the bake (`better`, `scripts/lib/property.mjs`).',
    fieldNotes:
      '`CaseStatus` has 21 values in this capture, counted from the cache: Issued 3,196; In Review 1,490; Withdrawn 1,422; Issued with Comment 498; Transferred 418; Inactive 213; 1st Renewal 133; Revoked 67; Torn Down 46; Renewed 42; Invoiced 42; New License 19; Expired 13; 2nd Renewal 12; Submitted 5; Fees Paid 4; Fees Due 3; Temporary 2; Submitted - Online 2; Vacant 2; On Hold 1. This project counts a licence as in force for exactly these eight statuses: Issued, Issued with Comment, 1st Renewal, 2nd Renewal, Renewed, New License, Temporary and Vacant (`ACTIVE_STATUSES`, `scripts/lib/property.mjs:422`). The status named Vacant is a licence status, not an observation that the house is empty. `MainParcel` holds the county lot number on 7,622 of 7,630 records (99.9%). `CompanyName` is the licence holder, filled on 79.5% of records (it equals `HolderCompanyName` here); it can be a property manager and not the owner. There is no unit count and no contact in this feed; unit counts and contacts are not public (from the 2026-11-30 inventory). `IssueDate` runs from 2011-12-27 to 2028-11-25 in the capture, so some issue dates lie after the capture date: do not read `IssueDate` as "already issued".',
    joinKeys:
      '`MainParcel` joins to `COUNTY_PIN` of `county-lots` (3,896 of 3,903 in-force licences by number). Street address is the fallback when exactly one lot has it (1 licence). 6 in-force licences match no lot.',
    coverage: 'Duluth city licences only. A rental licence is a city licence; rentals not licensed, and rentals outside Duluth, are absent.',
    limits:
      'A licence is not occupancy. A lot with no licence may still be rented. The holder is not necessarily the owner and the people behind a company are in no dataset here. A status such as Withdrawn, Transferred, Inactive, Revoked, Expired, Torn Down or In Review is not a licence in force. The type filter must be applied after reading.',
    additions: {
      publisher: '; the Fire Department division is from the 2026-11-30 inventory, and the portal is Tyler EnerGov Citizen Self Service.',
      source:
        " (`data/raw/rental-licences-inputs.json`, `baseUrl`). The portal's own public search API: `GET /energov/search/criteria` for the blank search model, then `POST /energov/search/search` (`scripts/lib/rental-roster.mjs`).",
      access:
        '. Captured by `scripts/capture-rental-licences.mjs`. The search is read without a keyword, `SearchModule` 1, `FilterModule` 10, 1,000 per page (`ROSTER_PAGE_SIZE`, `scripts/lib/rental-roster.mjs:11`), sorted by `LicenseNumber.keyword`, 9 requests since the page of 1,000 (the criteria call and 8 pages; 17 at 500 a page on 2026-11-30, with the same 7,632 records, byte for byte). The server ignores the licence-type filter, so the script keeps the records whose `CaseType` starts with "Rental License" (`isRental`, `scripts/lib/rental-roster.mjs:78`). No session.',
      count:
        ', all with a unique `CaseId`. The portal holds 7,854 licence records of all types (from the 2026-11-30 inventory). Two records whose `MainParcel` holds the text TEST are dropped by the bake, leaving 7,628 (`public/property/parcels.json`, `licencesTotal`). 3,903 are in force (`licencesActive`). Types, counted from `data/cache/rental-licences.json`: Rental License - Single Family 4,624; Rental License - Duplex 1,828; Rental License - Multi Dwelling (3+ Units) 1,178.',
      fieldsKept:
        '. In detail: The cache keeps each portal record as returned: 39 keys, 18 of which hold a value in this capture (`CaseId`, `CaseNumber`, `CaseTypeId`, `CaseType`, `CaseWorkclassId`, `CaseWorkclass`, `CaseStatusId`, `CaseStatus`, `IssueDate`, `ApplyDate`, `ExpireDate`, `Address`, `ModuleName`, `AddressDisplay`, `MainParcel`, `CompanyName`, `HolderCompanyName`, `Highlights`). The bake reads `CaseId`, `CaseType`, `CaseStatus`, `IssueDate`, `MainParcel`, `Address.FullAddress`, `AddressDisplay`, `Address.AddressLine1`, `CompanyName`, `HolderCompanyName` (`licenceFields`, `scripts/lib/property.mjs`). The lot table keeps `licType` (1 single family, 2 duplex, 3 multi dwelling), `licStatus` (an index into `licStatuses`) and `licHolder`.',
      freshness: '. Refreshed with the lot records.',
      terms:
        '. Credit line the page shows: "City of Duluth, MN (licence portal, rental licences), captured 2026-11-30. A lot is marked as a licensed rental only when an active licence matches its lot number or its street address." (`public/property/parcels.json`, `credits`).',
      inThisRepo:
        '; `--verify-only` pins an existing cache; helper `scripts/lib/rental-roster.mjs`; the manifest holds no holder, address or lot number; the bake writes into `property-table-derived`; the page-side schema covers `licType`, `licStatus`, `licHolder` and `licStatuses`.',
    },
  },
  'inspections-city': {
    whatItIsFor:
      "Records which lots have had a condemnation, vacant-building, dilapidated-building, board-up, placard or occupancy inspection, and with what result. The bake reads them to decide a lot's status (condemned, vacant; see `property-table-derived`).",
    unitOfRecord: 'One inspection (`CaseId`).',
    fieldNotes:
      '`CaseType` is the inspection type; the prefixes LS and CS are not expanded anywhere in the records. `CaseStatus` holds the result of the inspection, not a case state. Counted from the cache: In Violation 800; Passed 342; Placard 246; See Notes 158; LS Non-Compliant 140; Default 132; LS Compliant 84; Secured Building 56; Canceled 47; Approved 30; Completed 20; Closed - Legacy 17; Scheduled 17; No Show 14; Unfounded 11; and 17 more values of 9 or fewer records each. The portal gives no definition for result statuses such as Placard. "Condemned" is this project\'s reading, not a published status: a lot is condemned when the latest record of the condemnation family (LS Condemnation Inspection, LS Condemnation Reinspection, LS Placard) has the result Placard; a later Passed, Approved, LS Compliant or Completed closes it and sets a flag instead. A lot is vacant when its latest LS Vacant Building or LS Board Up Reinspection result is In Violation, Secured Building or Placard (`scripts/lib/property-status.mjs`). `ScheduleDate` runs 2015-06-04 to 2026-11-30 (2,165 records have one); `RequestDate` runs to 2026-11-25 and holds the placeholder 1900-01-01 on 5 records.',
    joinKeys: '`MainParcel` joins to `COUNTY_PIN` of `county-lots` (the bake falls back to a street address that only one lot has; it placed none that way here).',
    coverage:
      'Duluth city inspections of the nine kept types that the keywords found, 2015-06-04 to 2026-11-30. Not covered: inspections of other types, and any inspection before 2015-06-04 (the earliest `ScheduleDate`).',
    limits:
      "Keyword matches only, and only nine inspection types are kept, so an inspection of another type is absent. A result is not a legal order: no dataset here lists condemned buildings, and the city's vacant-building register is not public. An inspection says what an inspector recorded on a date; it does not say the building is empty today.",
    additions: {
      publisher:
        '; the office is the Life Safety division of the Fire Department (from the 2026-11-30 inventory), and the portal is the same one as `rental-licences-city` (the inspection module: `FilterModule` 4; `ModuleName` is "4" on every record).',
      source:
        ", the portal's public search (`GET /energov/search/criteria`, then `POST /energov/search/search` with `SearchModule` 1, `FilterModule` 4, sorted by `InspectionNumber.keyword`; `data/raw/inspections-inputs.json`). The records are found by keyword, one keyword after the other: condemnation, vacant, placard, secured, occupancy, demo, dilapidated, board.",
      access:
        '. No session; it stops at once on a refusal or an odd answer. The server ignores the type filter, so the answers are de-duplicated by `CaseId` and only the nine inspection types the status rule reads are kept (`scripts/lib/city-records.mjs`). The inspection module holds 238,232 records and only the keyword matches were read (from the 2026-11-30 inventory).',
      count:
        ', all with a distinct `CaseId`; counted from `data/cache/inspections.json`: 741 distinct lot numbers, 2,169 records carrying a lot number in the standard form. The bake placed 2,142 on a lot by lot number, 0 by address, left 34 unmatched, and found 7 with no usable lot number (`public/property/parcels.json`, `status.sources.inspections`). By `CaseType` (manifest `types`): LS Condemnation Inspection 1,405; LS Check Occupancy 193; LS Condemnation Reinspection 151; LS Vacant Building 121; CS Demo Process Inspection 113; LS Dilapidated Bldg 84; LS Dilapidated Bldg Reinspection 52; LS Board Up Reinspection 45; LS Placard 12.',
      fieldsKept:
        ". In detail: The cache record has 39 keys; 13 hold a value: `CaseId`, `CaseNumber`, `CaseTypeId`, `CaseType`, `CaseStatusId`, `CaseStatus`, `RequestDate`, `ScheduleDate`, `Address`, `AddressDisplay`, `ModuleName`, `MainParcel`, `Highlights`. `CaseWorkclass` is empty on all 2,176. The bake reads `CaseId`, `CaseNumber`, `CaseType`, `CaseStatus`, `RequestDate`, `ScheduleDate`, `MainParcel`, `AddressDisplay` and `Address.FullAddress` / `Address.AddressLine1` (`inspectionFields`, `scripts/lib/property-status.mjs`; `InspectionRecord`, `scripts/lib/city-records.mjs`). It keeps no inspection in the table: only the lot's status, its year, a short note and flags (see `property-table-derived`).",
      freshness:
        ". Refreshed with the other four property sources (`REFRESH_SOURCES`, `scripts/lib/cache-policy.mjs:22`). The manifest's provenance is `capture`: a live run of the capture script on 2026-11-30 (11 search requests) read the same 2,176 records, CaseIds and type counts as the earlier probe's file (`scripts/capture-inspections.mjs`, header).",
      terms:
        '. Credit line the page shows: "City of Duluth, MN (licence and permit portal, inspections), captured 2026-11-30 ... The status of a lot is read from these records: condemned and vacant are inspection results, not city lists (the city publishes neither)." (`public/property/parcels.json`, `credits`).',
      inThisRepo:
        '; `--verify-only` pins an existing cache; helper `scripts/lib/city-records.mjs`; the manifest holds no address, lot number or name; the bake applies the rule in `scripts/lib/property-status.mjs` and writes into `property-table-derived`; the page-side schema covers the `status` block and the status columns; tests `test/property-status.test.ts`.',
    },
  },
  'demolition-permits-city': {
    whatItIsFor:
      "Records which lots had a wrecking or demolition permit, of what kind and with what outcome, so a lot with a standing building in the lot data can be told apart from one whose building was torn down. The bake reads them to decide a lot's status (demolished; see `property-table-derived`).",
    unitOfRecord: 'One permit (`CaseId`).',
    fieldNotes:
      'A permit counts as a whole-building demolition when it is not a partial demolition, not an accessory structure and its `CaseStatus` is Finaled, Torn Down or Complete (`isDemolitionPermit`, `scripts/lib/property-status.mjs`). The bake does not mark a lot demolished when the lot looks rebuilt: the county year built is later than the permit year, or the lot has a licence in force or a homestead flag today, or the county still lists a building value on it and the permit is from an earlier year than the county capture (1,933 lots with a demolition on record were not marked for these reasons, 523 were marked, `status.demolition`). `CaseStatus` counted from the cache: Finaled 2,954; Torn Down 1,062; Issued 161; Void 36; Expired Permit 33; Withdrawn 19; Complete 15; Expired Application 12; In Review 5; Closed with No Final Inspection 4; Letter of Completion 4; Closed 4; Awaiting Applicant Response 3; Awaiting Review 3; Fees Due 2; Unresolved Violation 1; Revoked Permit 1. Torn Down and Finaled are permit outcomes, not an inspection of the lot. `CaseWorkclass` values: C Wrecking 2,450; CS Accessory Structure 796; CS 1 or 2 Unit Dwelling 512; CS Partial Demolition 327; CS 3+ Multi-Family & Commercial 229; CS Residential Partial Demolition 5. The meaning of the "C Wrecking" prefix is not documented in the records. A permit for an accessory structure (a garage or shed) is not a demolition of the house. `ApplyDate` runs 1994-12-05 to 2026-11-25; `IssueDate` is filled on 4,228 records; `FinalDate` on 4,027 (2011-11-28 to 2026-11-24).',
    joinKeys: '`MainParcel` joins to `COUNTY_PIN` of `county-lots` (the bake falls back to a street address that only one lot has; 18 permits were placed that way).',
    coverage: 'Duluth city permits whose type names a wrecking or demolition and that the keywords found, 1994-12-05 to 2026-11-25.',
    limits:
      'A permit is an application and its outcome, not proof that a building came down or when. Keyword matches only. A partial demolition leaves a building standing. The lot data (`county-lots`) is a snapshot of one date, so a lot demolished after that date or before the county updated its record can disagree with the permit.',
    additions: {
      publisher: '; the portal is the same one as `rental-licences-city` (the permit module: `FilterModule` 2; `ModuleName` is "2" on every record). The issuing office is not named in the records.',
      source:
        ', the portal\'s public search (`POST /energov/search/search` with `SearchModule` 1, `FilterModule` 2, sorted by `PermitNumber.keyword`; `data/raw/demolition-permits-inputs.json`). The records are found by the keywords "wrecking" and "demolition", one after the other.',
      access:
        '. No session. The server ignores the type filter, so the answers are de-duplicated by `CaseId` and the permits whose type names a wrecking or demolition are kept (`scripts/lib/city-records.mjs`).',
      count:
        ", all with a distinct `CaseId`; counted from `data/cache/demolition-permits.json`: 4,306 carry a lot number in the standard form, 3,702 distinct lot numbers. The bake placed 3,884 on a lot by lot number and 18 by address, left 417 unmatched and found 13 with no usable lot number (`public/property/parcels.json`, `status.sources.permits`). 3,372 lots have a finished full demolition (from the 2026-11-30 inventory); counted from the cache, that figure holds only when accessory-structure permits are included (3,855 finished permits on 3,372 lots), and the bake's whole-building rule, which leaves accessory structures out, gives 3,129 finished permits on 2,741 lots. By `CaseType` (manifest `types`): C Wrecking - C Wrecking 2,450; Wrecking/Demolish Building (Accessory Structure) - 1 & 2 Family Dwelling 796; Wrecking/Demolish Building (Dwelling) - 1 & 2 Family Dwelling 512; Wrecking/Demolish Building - Commercial & 3+ Multi-Family 229; Partial Demolition - Commercial & 3+ Multi-Family 219; Partial Demolition - 1 and 2 Family Dwelling 113.",
      fieldsKept:
        ". In detail: The cache record has 39 keys; 18 hold a value: `CaseId`, `CaseNumber`, `CaseTypeId`, `CaseType`, `CaseWorkclassId`, `CaseWorkclass`, `CaseStatusId`, `CaseStatus`, `ProjectName` (3 records), `IssueDate`, `ApplyDate`, `ExpireDate`, `FinalDate`, `Address`, `AddressDisplay`, `ModuleName`, `MainParcel`, `Highlights`. The bake reads `CaseId`, `CaseNumber`, `CaseType`, `CaseStatus`, `ApplyDate`, `IssueDate`, `FinalDate`, `MainParcel`, `AddressDisplay` and `Address` (`permitFields`, `scripts/lib/property-status.mjs`; `PermitRecord`, `scripts/lib/city-records.mjs`); a permit's year is the year of `FinalDate`, else `IssueDate`, else `ApplyDate`.",
      freshness:
        ". The manifest's provenance is `capture`: a live run of the capture script on 2026-11-30 (9 search requests; keywords wrecking and demolition) read the same 4,319 records, CaseIds and type counts as the earlier probe's file (`scripts/capture-demolition-permits.mjs`, header).",
      terms: '. Credit line the page shows: "City of Duluth, MN (licence and permit portal, wrecking and demolition permits), captured 2026-11-30" (`public/property/parcels.json`, `credits`).',
      inThisRepo:
        '; `--verify-only` pins an existing cache; helper `scripts/lib/city-records.mjs`; the bake applies the rule in `scripts/lib/property-status.mjs` and writes into `property-table-derived`; tests `test/property-status.test.ts`.',
    },
  },
  'tax-forfeit-county': {
    whatItIsFor:
      "Marks the lots the county lists as tax-forfeit land, and the lots marked delinquent or projected to forfeit, as a recorded designation for the lot's status (county-held) and its flags (see `property-table-derived`).",
    unitOfRecord: 'One lot (a parcel record without geometry).',
    fieldNotes:
      "`Ownership = 'Tax Forfeit'` is the county's own recorded value. `DELINQUENT` holds `Y` on every tax-marked record here. `PRJ_FORF_YR` is an integer year; the values run from 2026 to 3000, so the top of the range is almost certainly a placeholder and not a year (counted from the cache). The county's exact definitions of delinquent and projected forfeiture are not recorded in this repository. The two lists do not overlap: no tax-marked lot is on the forfeited list.",
    joinKeys: '`PRCL_NBR` joins to `COUNTY_PIN` of `county-lots` (all matched, so the lot number form is the same).',
    coverage: 'Duluth lots (lot numbers starting `010-`) in St. Louis County. Not covered: other tax districts, and Wisconsin.',
    limits:
      'A designation with no date in these fields: it says the county lists the lot as forfeit land, not since when. It is not an occupancy statement. A lot sold or redeemed after the capture still shows.',
    additions: {
      source:
        ", layer \"Parcels\" (the manifest's own name for it; `data/raw/tax-forfeit-inputs.json`). Two queries: `Ownership='Tax Forfeit' AND PRCL_NBR like '010-%'`, and `PRCL_NBR like '010-%' AND (DELINQUENT='Y' OR PRJ_FORF_YR IS NOT NULL)` (`scripts/lib/tax-forfeit.mjs`). Duluth lot numbers start with `010-`.",
      access:
        ". Captured by `scripts/capture-tax-forfeit.mjs`; the layer's query operation only, no geometry, 2,000 per page, ordered by `OBJECTID`, one request at a time 1.5 s apart, a failed page tried once more after 10 s; a 403 or 429 stops it; no key or account.",
      count:
        ": 3,738 forfeited records (counted from `data/cache/tax-forfeit.json`: 3,723 distinct lot numbers) and 616 tax-marked records. The bake matched all 3,738 and all 616 to a lot (`public/property/parcels.json`, `status.sources`) and marked 3,718 lots county-held (`perStatus`; a lot with a higher-ranked status, such as demolished or condemned, takes that status instead). Of the 616 tax-marked lots, all 616 are delinquent and 552 also carry a projected forfeiture year (counted from the cache). The table's flag counts are 618 delinquent and 553 projected forfeiture (`status.flags`), two and one more than those records; this index does not explain the difference.",
      fieldsKept:
        ". In detail: `PRCL_NBR` (the lot number), `Ownership`, `DELINQUENT`, `PRJ_FORF_YR` (`outFields` of the manifest). Baked: only through the lot's status and `flags` (bit 1 delinquent, bit 2 projected forfeiture) and `forfeitYear` (the projected year, 0 when none) (`src/property/contract.ts`).",
      freshness: '. The county edits at any time.',
      terms: '. Credit line the page shows: "St. Louis County, MN - Enterprise GIS (Open Data service, Parcels layer), captured 2026-11-30" (`public/property/parcels.json`, `credits`).',
      inThisRepo:
        '; rules `scripts/lib/tax-forfeit.mjs`; the manifest holds no lot number, name or address; the bake uses `buildForfeitMap` (`scripts/lib/property-status.mjs`) and writes into `property-table-derived`.',
    },
  },
  'liquor-council-list': {
    whatItIsFor:
      "The only public, machine-readable list of liquor licences in Duluth. The Licensed premises mode of the property layer colours lots by licence category, marks them, lists every licence and shows a lot's licences on its card (see `property-table-derived`).",
    unitOfRecord: 'One licence (a row of the workbook) and, separately, one council matter.',
    fieldNotes:
      'The category is the section header of the sheet ("On Sale Intoxicating Licensee Name"; one header is spelled "Liecensee"), the licensee is column A, the trade name column B ("DBA") and the address note column C. An address note is a full street address on some rows, only a street name or a district on others ("Woodland", "307 Canal Park"). A trade name is sometimes the company and the licensee the shop (at least one row has them swapped) and a few are misspelled; the bake keeps them as written. The council also keeps a staff e-mail address on a matter record and a staff name in the workbook\'s document properties: neither is requested or read, and the matter schema is strict, so an answer that carries one fails the capture. Matter titles run over several lines and are kept on one.',
    joinKeys:
      "None. A licence has no licence number and no lot number. The bake places it on a lot by three methods in this order, and records the method: the row's own address note when one lot has that address; the trade name (then the licensee name) matched to a named place of `places-osm` and that place's point put on the lot that holds it (else the nearest lot within 25 m, flagged); or a council matter whose title (not a temporary licence) names the business and a street address that one lot has (`scripts/lib/liquor-match.mjs`). Only lots with a lot number starting `010-` (the City of Duluth) can hold a licence.",
    coverage: 'Licences of the City of Duluth that were up for renewal in the 2026/2027 cycle (the renewal date in the agenda title is 8/31/2026).',
    limits:
      'Occupant capacity (capacity ratings) is published nowhere as data (see "Not available or not used"). The list gives no licence number, no expiry beyond the renewal cycle and no lot, so a placement is by name or address note and can be wrong: 81 of 176 licences are not placed at all, mostly because the business is not on OpenStreetMap under that name, and the matcher does no fuzzy matching (a misspelled trade name is not matched). A licence placed by the name of a place sits where a contributor put that place. A lot can carry several licences (a bar that also brews). Of the 78 licences placed by the name of a place, 58 had a house number on the place to compare with the lot\'s: 42 agree, 10 are within ten numbers and 6 differ (counted from the bake output of 2026-11-30, not a published figure). The state\'s own lookup is closed to automated search and is not used.',
    additions: {
      publisher: " (the council's public web API).",
      source:
        ' (the matters whose title holds "LIQUOR LICENSE RENEWALS", newest first), `matters/{id}/attachments`, and the attachment itself, an `.xlsx` workbook on `https://duluth-mn.legistar1.com/duluth-mn/attachments/` (`data/raw/liquor-licences-inputs.json`). On 2026-11-30 the newest renewal resolution was matter 13045, file 26-0541R, introduced 2026-06-05, "RESOLUTION APPROVING 2026/2027 LIQUOR LICENSE RENEWALS", attachment 15566 "Liquor Licenses Up for Renewal 2026" (17,603 bytes). A second request lists the matters whose title holds "LIQUOR" and that were introduced since 2025-01-01. The newest renewal resolution is found by its title, never by a fixed id (`pickRenewalMatter`, `scripts/lib/liquor-licences.mjs`).',
      access:
        '. Captured by `scripts/capture-liquor-licences.mjs` (`npm run capture:liquor-licences`): four GET requests (the renewal search, the attachment list, the workbook, the matters), one at a time and at least 1.3 s apart, each asking for named fields only (`$select`). A 403 or 429 stops the capture at once; any other failure is tried once more after 10 s. No key or account. The workbook is read with a small zip and XML reader written for this project (`readZip`, `sheetRows`); no dependency was added.',
      count:
        ', in 8 categories (On Sale Intoxicating 96; Combination Wine & Beer 21; Off Sale 3.2% Malt Liquor 18; Off Sale 17; Brewer/Microdistiller/Cidery 12; On Sale Club 7; On Sale Theater 3; On Sale 3.2% Malt Liquor 2), of which 18 rows carry an address note; and 62 liquor-titled council matters since 2025-01-01 (4 of them in the 90 days before the capture). The bake placed 91 of the 176 licences on 84 lots (12 by address, 78 by the name of an OpenStreetMap place, 1 by a council matter); 4 are ambiguous and 81 are unmatched (`public/property/parcels.json`, `liquor`).',
      fieldsKept:
        ". In detail: Per licence: category, licensee, trade name (the workbook's DBA column), address note, sheet row. Per matter: `MatterId`, `MatterFile`, `MatterTitle`, `MatterTypeName`, `MatterStatusName`, `MatterIntroDate` (the six fields of `MATTER_FIELDS`). Baked (`premises.json`): category, trade name, licensee, lot, method, near flag, point; nothing else.",
      freshness: '. The council posts a new list each June; a licence issued, transferred or ended after that appears only as a council matter, not on the list.',
      terms:
        '. Credit line the page shows: "City of Duluth city council (Legistar), captured 2026-11-30: the yearly liquor licence renewal list (council file 26-0541R, 2026-06-05)" and a warning that a placement can be wrong (`public/property/parcels.json`, `credits`).',
      inThisRepo:
        "; rules `scripts/lib/liquor-licences.mjs` and `scripts/lib/liquor-match.mjs`; the manifest holds the matter's file number and day, the workbook's address, size and sha256, and counts, and no licensee, trade name or address; the bake also writes the liquor columns of `property-table-derived`; page-side schemas `src/property/contract.ts` (`PremisesJsonSchema`) and rules `src/property/premises.ts`; tests `test/liquor-licences.test.ts`, `test/liquor-match.test.ts`, `test/premises-*.test.ts`. The real workbook is not committed (its document properties name a staff member and a folder); the tests build a synthetic workbook of the same layout.",
    },
  },
  'places-osm': {
    whatItIsFor:
      "The names and positions of bars, restaurants, shops, hotels, breweries and similar places, so a liquor licence's trade name can be matched to a place and the place's point put on a lot (see `liquor-council-list`).",
    unitOfRecord: 'One named OpenStreetMap node or way.',
    fieldNotes:
      "A way is given by its centre point. A place with several qualifying tags records the first in the order of the list above. The matcher reads the name, each part of `alt_name` (`;` separates), `old_name` and `brand` as the place's names.",
    joinKeys:
      'The type and id of the element identify a place. A place joins to `county-lots` by position (its point inside a lot outline, else the nearest lot within 25 m) and to `liquor-council-list` by normalised name. Not baked into any page file.',
    coverage: 'The map box (west -92.45, east -91.85, south 46.60, north 46.95), which includes Superior, Wisconsin; a place there is on no Duluth lot and is never used.',
    limits:
      "Contributor-mapped, and only 434 named places of these kinds are mapped in the whole box. Many licensed businesses are not mapped, or are mapped under another name, so most unmatched licences are a gap in this dataset and not in the council's list. A place can be mapped on the wrong lot (one licensed bar is mapped on a lot whose street number differs from its own address tag). Not an authority for where a business is.",
    additions: {
      source:
        '; one query for the map box, nodes and ways with a `name` and one of: `amenity` bar, pub, restaurant, cafe, fast_food, nightclub, biergarten, theatre, cinema, casino, social_club; `shop` alcohol, convenience, supermarket, wine, beverages; `craft` brewery, distillery, winery, cidery; any `club`; `tourism` hotel, motel; `leisure` bowling_alley, golf_course (the query as sent is in `data/raw/places-inputs.json`; `PLACE_QUALIFIERS`, `scripts/lib/places.mjs`).',
      access:
        '. Captured by `scripts/capture-places.mjs` (`npm run capture:places`); one Overpass request, `out tags center;`, never `out meta`. A busy or refused answer is waited out once, for 60 s; a second refusal stops the capture.',
      count:
        '; 209 nodes and 225 ways, database snapshot 2026-11-30T18:30:51Z. By tag: restaurant 110, fast_food 70, convenience 47, cafe 42, bar 37, hotel 37, supermarket 18, alcohol 13, theatre 12, motel 12, pub 9, brewery 7, golf_course 7, cinema 4, and a few others (counted from `data/cache/places-osm.json`). 266 carry a house number and a street; 15 an `alt_name`, 168 a `brand`, 1 an `old_name`.',
      fieldsKept:
        ". In detail: Node or way, id, the tag that qualified it (`key=value`), `name`, `alt_name`, `old_name`, `brand`, `addr:housenumber`, `addr:street` and the position (a way's centre). Every other tag, and every attribute of the contributors' editing (user, uid, changeset, time stamp, version), is dropped or refused.",
      terms: ' (the page shows "© OpenStreetMap contributors"; `public/property/parcels.json`, `credits`).',
      inThisRepo: '; rules `scripts/lib/places.mjs`; tests `test/places-capture.test.ts`, `test/liquor-match.test.ts`.',
    },
  },
  'property-table-derived': {
    whatItIsFor: 'The three baked files the page loads for the property layer: the lot table, the owner groups and the building-to-lot link. They are the only property files the page reads.',
    unitOfRecord:
      "Three files. `parcels-table.json`: one columnar row per county map feature (a lot number on several features has several rows; the `piece` column says which row is the lot's primary row). `parcels.json`: the sidecar (counts, credits, input hashes, cache block). `building-parcels.bin`: one little-endian `Uint32` per building record of `duluth-buildings.bin`, the index of the lot the building stands on, or `0xffffffff` (`NO_PARCEL`) for none.",
    fieldNotes:
      "`status` is one designation per lot, the first match in this order (`STATUSES`, `scripts/lib/property-status.mjs`): demolished (a finished whole-building wrecking permit or a rental licence record with status Torn Down, unless the lot looks rebuilt); condemned (the latest condemnation-family inspection is a Placard); vacant (an open vacant-building or board-up inspection, or a licence record with status Vacant); county-held (listed as tax forfeit land); rental (a licence in force); homestead (the county's homestead flag); unknown. `statusDate` is the year of the deciding record (0 for none), `statusNote` is short plain text naming that record, `forfeitYear` is the county's projected forfeiture year (0 for none). `flags` bits: 1 delinquent tax, 2 projected forfeiture, 4 an older demolition on record, 8 a condemnation inspection on record that is now closed. Condemned and vacant are stand-ins read from inspection results; the city publishes neither list. \"Unknown\" is the absence of any of the six designations, not a finding. `rental`: 0 not a rental, 1 licensed (a licence in force matches the lot), 2 stand-in. The stand-in is a guess: a residential lot with no homestead flag and no licence in force (`standInRental`, `scripts/lib/property.mjs`). Residential use classes (the county's `USECLASS1` text): Residential 1 unit; Residential 2-3 units; Residential Non-hstd 1-3 Units not 4bb; Residential 1-3 units Previously SRR; Non-Homestead Qualifying Single Res Unit; Apartment (4 or more units); Qual Low Income Rental Housing - 4+ units; Short Term Rental (`RESIDENTIAL_CLASSES`, `scripts/lib/property.mjs:405`). The sidecar's `rentalBasis` is `roster` when the licence roster was present, else `stand-in`. Owner totals count licensed lots on a roster basis and stand-in lots otherwise (`rankOwners`). Owners are sorted by rental lots, then rental units, then value, largest first, ties by name in code-unit order. `piece`: for each distinct lot number one row is primary, the one with the largest `emvTotal` (a tie goes to the lowest `OBJECTID`; no lot differed in `EMV_TOTAL`, so the lowest `OBJECTID` decided all 365), and the other rows are pieces; a piece takes the primary row's whole record (owner, values, licence, status, flags, and the sale value) and keeps only its own box `cx`, `cy`, `hw`, `hh`, so a click on any piece opens the same record, and the licences and the city and county records are placed on the primary rows only. 396 of the 836 pieces have exactly the box of an earlier row of the same lot (counted from the table); the page draws one ground box for such rows. Money is whole US dollars; a missing number is 0 and a missing text is ''. `liquor` is the number of licences placed on the lot, `liquorTypes` a bit mask over `liquorCategories` (bit i for category i of the council's list), and every piece of a lot carries its lot's values; a lot's licence count and mask are counted over primary rows (`scripts/build-property.mjs`). Positions are integers of 1/8 pixel of the inner grid, x east, y south.",
    joinKeys:
      "Row index in the table is the map feature's index; the entry at building index i in `building-parcels.bin` is a row index into the table (a building links to the row whose outline holds its centre, so a lot with several pieces can have buildings on any of them). `pin` joins to every lot-number key in the join map.",
    coverage: 'Lots of the Minnesota side of the map box; buildings of the whole box, 69% of which fall on a lot.',
    limits:
      "Every limit of its sources applies. One lot number can have several rows (map pieces): the rows are not lots, every count and total is over distinct lot numbers, and a piece's sale value is the primary row's, not its own. Units are the county's count with a licence-type floor where the county gives 0, so a unit total mixes counts and floors. Owner groups are a grouping rule and not owners. The stand-in mark is not a licence. A status is a designation with a year, not an observation: no dataset says whether anyone lives in a lot's building today. The status places each city record on a lot by lot number, else by an address that only one lot has, so the unmatched records (34 inspections, 417 permits) are not on any lot. The lot table keeps a box, not an outline.",
    additions: {
      source:
        "`scripts/build-property.mjs`, reading `data/cache/parcels-stlouis.ndjson`, `data/cache/rental-licences.json`, `data/cache/inspections.json`, `data/cache/demolition-permits.json`, `data/cache/tax-forfeit.json`, `data/cache/liquor-licences.json`, `data/cache/places-osm.json`, `public/terrain/duluth-buildings.bin` and `public/terrain/duluth.json`. The status columns are made only when all three status sources are present, else none; the liquor columns and `premises.json` are made only when the council's liquor list is present (`scripts/build-property.mjs`, header).",
      access: 'Baked by `npm run build:property`; run after a refresh by `npm run refresh:property`. The page loads the files from `public/property/`.',
      count:
        "On 2026-11-30 (`public/property/parcels.json`): 68,378 lots (`counts.lots`, distinct lot numbers) on 69,214 table rows (`counts.features` and `counts.parcels`, one per county map feature), so 836 rows are a further piece of a lot counted on another row (`counts.piecesOfRepeatedLots`, from 365 repeated lot numbers); 36,392 owner groups; 90,142 buildings, 62,224 linked to a lot; 3,802 lots marked as licensed rentals (`RENTAL_LICENSED`); 7,886 lots marked as stand-in rentals (`RENTAL_STAND_IN`); 3,903 licences in force; 3,897 of them matched to a lot (3,896 by number, 1 by address); 6 unmatched. The matched licences exceed the licensed lots by 95 because a lot keeps only its one best licence. Lots per status (`status.perStatus`): demolished 523; condemned 51; vacant 33; county-held 3,703; rental 3,781; homestead 33,028; unknown 27,259 (68,378 in all). 21 condemned or vacant lots also carry an active rental licence (`condemnedOrVacantAlsoLicensed`). Every count and total here, and every owner total, is over distinct lot numbers (the table's primary rows); only `counts.parcels` and `counts.features` count rows.",
      fieldsKept:
        "Lot columns: `pin`, `addr`, `owner` (an index into `owners`), `emvTotal`, `emvLand`, `emvBldg`, `yearBuilt`, `units`, `useClass` (an index into `useClasses`), `homestead`, `saleYear`, `saleValue`, `finSqFt`, `rental`, `cx`, `cy`, `hw`, `hh`, and optionally `licType`, `licStatus`, `licHolder`, `licStatuses` (the licence columns) and `status`, `statusDate`, `statusNote`, `flags`, `forfeitYear`, `statuses` (the status columns) and `piece` (0 for a lot's primary row, 1 for a further piece of it) and optionally `liquor`, `liquorTypes`, `liquorCategories` (the liquor columns) (`src/property/contract.ts`). Owner group: `name`, `aliases`, `mail`, `parcels`, `units`, `value`, `rentalParcels`, `rentalUnits`, `rentalValue`. `premises.json` (one record per licence of `liquor-council-list`, in the council's order): `category` (an index into the file's `categories`), `trade`, `licensee`, `lot` (the lot's primary row, or -1), `method` (`address`, `place-name`, `matter-address`, `ambiguous`, `unmatched`), `near` (1 when the nearest lot within 25 m was taken), `point` (1/8 pixel of the inner grid, null when not placed); the file also carries the renewal matter's file number and day.",
      freshness:
        ". Baked 2026-11-30 from captures of 2026-11-30. The sidecar records the sha256 of each input and each code file; `npm run refresh:property` runs the bake again when a source is fetched, an input hash differs from the sidecar's or a baked file is missing.",
      terms:
        '. The files are git-ignored because they carry names, mailing addresses and values; they are not stored in this repository and are built by `npm run refresh:property`, locally or by the deploy workflow. Credit lines: `public/property/parcels.json`, `credits`.',
      inThisRepo:
        '; rules `scripts/lib/property.mjs` and `scripts/lib/property-status.mjs`; cache policy `scripts/lib/cache-policy.mjs`; refresh `scripts/refresh-property.mjs`; all of these files are built by `npm run refresh:property` (on the live site by the deploy workflow); the page-side schemas are `ParcelsJsonSchema`, `ParcelTableSchema` and `PremisesJsonSchema` in `src/property/contract.ts`, and the rules are `src/property/premises.ts`; tests `test/property-*.test.ts` and `test/premises-*.test.ts`.',
    },
  },
  'roads-rail-tiger': {
    whatItIsFor: "Draws the interstates, US and state highways and the railroads, and Lake Avenue to the Aerial Lift Bridge, as the map's main road and rail lines.",
    unitOfRecord: 'One road or rail segment (a line feature).',
    fieldNotes:
      '`RTTYP` is the route type; only type I, U and S roads are kept, and a state route number is mapped to its state by a committed table (an unknown number stops the bake). County and municipal roads are dropped. Where two kept routes run on identical geometry only the higher class is kept (I-535 and US 53 over the Blatnik Bridge). The request asks for no generalisation; the bake simplifies to 10 m.',
    joinKeys: 'none; by position only.',
    coverage: 'The map box, roads and rail that meet it. Not covered: local streets (`ways-osm` covers them).',
    limits: 'A drawing layer, not a road inventory: generalised, clipped to the grid, no street names for local roads. It cannot say who maintains a road.',
    additions: {
      source: ': layer 2 is the primary roads, layer 6 the secondary roads, layer 9 the railroads and layer 8 the local roads (Lake Avenue only) (`data/raw/roads-rail-tiger-inputs.json`).',
      access:
        '. Captured through the updater (`node scripts/update.mjs --only roads-rail-tiger`; `scripts/capture-lines.mjs` is a wrapper over it): one GET per layer, one request at a time and 1 s apart, no repeat of a failed request, the map box as an envelope, `outFields` limited to what the bake reads, `f=geojson`. Layer 8 is asked for a small box round the Aerial Lift Bridge and the names `Lake Ave S` and `S Lake Ave`.',
      count:
        ' in all four layers (the answers were byte for byte those of the earlier captures): layer 2, 14 features; layer 6, 103; layer 9, 583; layer 8, 3. Baked (`public/terrain/duluth-lines.json`): 61 roads, 570 rail lines, 304 bridges.',
      fieldsKept:
        '. In detail: Roads `NAME`, `RTTYP`, `MTFCC`; railroads `NAME`, `MTFCC`. Baked: a road\'s `ref` (for example "I-35", "US 53", "MN 61") and `class` (`interstate`, `us`, `state`, `street`); a rail line\'s `operator` (BNSF, CN, CPKC, UP, North Shore Scenic, other) from its `NAME` (`railOperator`, `scripts/lib/lines.mjs`).',
      freshness: '. The page does not refresh it; it changes when the capture is run again.',
      terms: ' (the page shows "Highways and railroads: US Census Bureau TIGER/Line."; `src/ui/sources.ts`, `LINES_CREDIT`).',
      inThisRepo: ' (`LinesJsonSchema`).',
    },
  },
  'bridges-osm': {
    whatItIsFor: 'Draws road and rail bridges, including the five named landmark bridges (Aerial Lift, Blatnik, Bong, Oliver and Grassy Point), and says which cross water.',
    unitOfRecord: 'One OpenStreetMap way (a bridge segment).',
    fieldNotes:
      'A bridge with a deck per direction has an entry per deck. `overWater` is true when any vertex sits on a cell at or below the water level plus 1 m. Free-text tags such as `note` and `fixme` are pinned as received (the seams manifest lists this as an open gap, `docs/contract-seams.json`, `hand-raw-bridges`).',
    joinKeys: 'none; the baked bridge keeps the OpenStreetMap way ids it was chained from. By position otherwise.',
    coverage: 'Major road and rail bridges in the map box. Not covered: bridges of local streets, pedestrian bridges.',
    limits: 'Whatever contributors have tagged; completeness and the `bridge` and `name` tags vary by place. Not a bridge inspection record.',
    additions: {
      publisher: ' (the OpenStreetMap Foundation project).',
      source:
        '. The query asks for ways with a `bridge` tag other than `no` that are `highway` motorway, motorway_link, trunk, trunk_link, primary, secondary or tertiary, or `railway` rail, narrow_gauge or preserved, inside the map box, with `out geom tags;` (`data/raw/bridges-osm-inputs.json`).',
      access:
        '. Captured through the updater (`node scripts/update.mjs --only bridges-osm`; `scripts/capture-lines.mjs` is a wrapper over it); one Overpass request to the main server, asked once more after 60 s when it is refused or fails, then the source stops. Never `out meta`, so no user, uid, changeset or timestamp is received.',
      count:
        "; the file is the answer as received, header included, so it records the server's database time (2026-11-30T20:47:38Z) and its bytes differ on every capture although the ways did not (the same 327 ways as the capture of 2026-11-28). Baked: 304 bridges, 41 over water (`public/terrain/duluth-lines.json`).",
      fieldsKept:
        '. In detail: The capture pins every tag of every way (108 distinct tag keys in the committed file, counted from it) and the geometry. The bake reads `highway`, `bridge`, `bridge:name`, `name` (`scripts/lib/lines.mjs`). Baked: `kind`, `name`, `movable`, `lengthKm`, `overWater`, `landmark`, `ways` (the OpenStreetMap way ids), `points`.',
      freshness: '. OpenStreetMap is edited continuously.',
      terms: '. The page credit: "Bridges, airport runways, taxiways and aprons: OpenStreetMap contributors (ODbL).".',
    },
  },
  'ways-osm': {
    whatItIsFor: 'Draws every ordinary street, and the alleys, service roads, footpaths, tracks, steps and cycleways, which no other layer draws. Also used by the paper-lane rule as built roads.',
    unitOfRecord: 'One OpenStreetMap way.',
    fieldNotes:
      'Streets by `highway` class: residential 2,676; unclassified 253; tertiary 332; secondary 199; primary 72; trunk 37; link roads fold into their base class (baked counts). Ways by class: alley 770; service 3,194; pedestrian 175; living_street 9; track 190; footway 1,645; path 688; steps 168; cycleway 380. Left out of the streets file: motorway (351), tunnels (7), and trunk, primary or secondary ways already drawn by `roads-rail-tiger` (110 + 51 + 571). Left out of the ways file: every road class drawn elsewhere (6,602), sidewalks and crossings (7,406), parking aisles, drive-throughs and driveways (4,846), tunnels (164) and 40 of another class. A way is "already drawn" when 70% of points sampled every 30 m lie within 20 m of a baked highway route; it is cut where 30% to under 70% do.',
    joinKeys: 'none; by position only.',
    coverage: 'The map box (Duluth, Superior and surroundings), clipped to the inner grid. Not covered: the outer disc.',
    limits:
      'No street names in the baked files, no one-way or speed data, no ownership (public, county, city or private roads are not distinguished). An alley in OpenStreetMap is an alley in use, not a right-of-way on record.',
    additions: {
      source: ', the query `way["highway"]` in the map box (with the stream and river ways of `streams-osm` in the same answer) with `out tags geom;` (`data/raw/ways-osm-inputs.json`).',
      access:
        '. Fetched through the updater (`scripts/capture-ways.mjs` is a wrapper over it); one Overpass request, asked of the first server and, when that fails (HTTP 502, 504, a timeout or any other answer that is not 200), once more after 60 s, then once of the second server; a 403 or a 429 ends it with no request to the second server. The manifest names the server that answered.',
      count:
        ': 28,035 `highway` ways in the box (counted from `data/cache/ways-osm.json`) and 2,574 waterway ways in the same answer. Baked (`public/property/streets.json`, `public/property/ways.json`): 3,569 street lines and 7,219 way lines.',
      fieldsKept:
        '. In detail: The cache keeps per way the `id`, the tags in `WAY_TAG_KEYS` only (`access`, `bicycle`, `bridge`, `foot`, `footway`, `highway`, `name`, `service`, `surface`, `tunnel`, `waterway`; `scripts/lib/ways.mjs:69`) and the node positions. Baked: `class`, `points` (a street or way has no `name` in these files).',
      freshness:
        '. OpenStreetMap is edited continuously. The pinned file drops the answer header, so no database time is recorded; the engine run of 2026-11-30 gave the same bytes as the earlier capture of that day, whose database time was 2026-11-30T15:42:51Z.',
      terms: '. Page credit: "Streets, alleys, footpaths, tracks, cycleways and streams outside the city: © OpenStreetMap contributors (ODbL)." (`src/ui/sources.ts`, `EXTRA_LINES_CREDIT`).',
      inThisRepo: '; rules `scripts/lib/ways.mjs`; `npm run build:ways` runs the ways bake.',
    },
  },
  'trails-city': {
    whatItIsFor: "Draws the City of Duluth's official trails, coloured by their main use (hike, bike, multi-use, ski, other).",
    unitOfRecord: 'One trail segment (a line feature).',
    fieldNotes:
      'The three use flags hold `Y` or `N`. Class rule (`trailClass`, `scripts/lib/ways.mjs:414`): hiking and mountain biking both `Y` is `multi`; mountain biking only is `bike`; hiking only is `hike`; cross-country skiing only is `ski`; none is `other`. A segment that allows both skiing and hiking is `hike` or `multi`, so `ski` means skiing only.',
    joinKeys: 'none; by position only.',
    coverage: 'Official city trails inside Duluth. Not covered: trails of other agencies, unofficial trails, and trails outside the city (`ways-osm` draws footways and paths).',
    limits: "The flags are the city's use flags, not a statement of legal access, surface or difficulty. The layer holds editor fields that the capture never requests.",
    additions: {
      source: " (`Parks/TrailsDuluthService/MapServer/14` on the city's ArcGIS gateway; `trails-city` in `scripts/lib/update/registry.mjs`).",
      access: ". Captured by `scripts/capture-ways.mjs`; one query with `outFields` limited to four fields, `outSR=4326`, `f=geojson`, ordered by `OBJECTID`, one page (the layer's limit is 1,000).",
      count: '. Baked (`public/property/trails.json`): 739 lines (hike 330, multi 249, ski 100, bike 39, other 21).',
      fieldsKept: ' (`TRAIL_FIELDS`, `scripts/lib/ways.mjs:20`). Baked: `class`, `name`, `points`.',
      terms: '. Page credit: "Official trails and streams inside the city: City of Duluth.".',
    },
  },
  'streams-city': {
    whatItIsFor: "Draws the City of Duluth's stream segments, with trout streams marked apart.",
    unitOfRecord: 'One stream segment (a line feature).',
    fieldNotes:
      'The layer also carries state stream identifiers (Kittle numbers) and more fields; this project does not capture them (from the 2026-11-30 inventory). Streams are cut where they run over water (cells at or below the water level 183.5 m plus 1 m margin) and culverts and tunnels are dropped.',
    joinKeys: 'none; by position only.',
    coverage: 'Streams inside the City of Duluth. Outside the city the map draws `streams-osm`.',
    limits:
      "The Kittle number is not captured, so a stream cannot be matched to the state's stream register from this data. The trout flag is the city's, not the Minnesota Department of Natural Resources' designation. Culverted stretches are dropped, so a drawn stream can look broken.",
    additions: {
      source: ' (`streams-city` in `scripts/lib/update/registry.mjs`).',
      access: '. Captured by `scripts/capture-ways.mjs`; three pages of 1,000, ordered by `OBJECTID`, `outFields` limited to two fields, `outSR=4326`, `f=geojson`, a 3 s pause between pages.',
      count: '. Baked: part of the 1,549 lines of `public/property/streams.json` (1,324 `stream`, 225 `trout`), together with `streams-osm`.',
      fieldsKept: ' (`STREAM_FIELDS`, `scripts/lib/ways.mjs:21`). Baked: `class` (`trout` when `TROUT_FLAG` is 1, else `stream`; `streamClass`, `scripts/lib/ways.mjs:425`), `name`, `points`.',
      terms: '. Page credit: "Official trails and streams inside the city: City of Duluth.".',
    },
  },
  'streams-osm': {
    whatItIsFor: 'Draws streams and rivers where the city layer does not reach (outside Duluth), and nowhere inside the city.',
    unitOfRecord: 'One OpenStreetMap way tagged `waterway` stream or river.',
    fieldNotes: "OpenStreetMap streams inside the city boundary are dropped in favour of the city's layer; every stream is cut where it runs over water.",
    joinKeys: 'none; by position only.',
    coverage: 'The map box outside the City of Duluth boundary (the 31 official neighborhoods, `neighborhoods-city`).',
    limits: 'Contributor-mapped; no trout designation. The boundary between the two stream sources is the city outline, so a stream crossing it is two layers.',
    additions: {
      source: ', the query `way["waterway"~"^(stream|river)$"]` in the map box, in the same answer as `ways-osm` (`data/raw/ways-osm-inputs.json`).',
      access: '. As `ways-osm` (one request through the updater, with its second server; `scripts/capture-ways.mjs` is a wrapper over it).',
      count:
        "2,574 waterway ways captured 2026-11-30 (river 274, stream 2,300; counted from `data/cache/ways-osm.json`). Baked: counted together with `streams-city` in 1,549 lines. For the whole streams file the bake's dropped counts are 614 `inside-city-or-over-water` and 609 `tunnel` (`public/property/streams.json`, `counts.dropped`).",
      fieldsKept: '. In detail: The tags `waterway`, `name`, `tunnel`, `bridge` and the others in `WAY_TAG_KEYS` (see `ways-osm`). Baked: `class` (`stream`), `name`, `points`.',
      freshness: '. As `ways-osm` (no database time is recorded).',
      inThisRepo: '; its pinned raw file is `data/cache/ways-osm.json` (git-ignored cache), the one of `ways-osm`.',
    },
  },
  'parks-city': {
    heading: 'City parks',
    whatItIsFor: "Draws the City of Duluth's park boundaries on the ground so a person can see where public parkland lies.",
    unitOfRecord: 'One park (a polygon feature, possibly several polygons).',
    fieldNotes:
      '`PARK_TYPE` is free text in 16 spellings in this capture, including a trailing-space variant ("Destination "), a typo ("Communty Park"), case variants ("undeveloped", "Special use") and question marks ("Plaza?", "Garden Plot?  "); the page keeps them as written. `DISTRICT` is a text number ("8"). `ACRES` is the city\'s own figure. The layer holds editor fields (`created_user`, `last_edited_user`) that this public repository never requests; the schema refuses an answer that carries one.',
    joinKeys: 'none; by position only.',
    coverage: 'City-managed parks inside Duluth. Not covered: county, state or school land, and parks of other towns.',
    limits: 'A park boundary is not a statement of public access or hours. A trail or a street may cross it. The baked outline is simplified at 3 m and rounded.',
    additions: {
      source: " (`Parks/ParkBoundaryService/MapServer/0` on the city's ArcGIS gateway; `parks-city` in `scripts/lib/update/registry.mjs`).",
      access:
        ". Captured by `scripts/capture-openspace.mjs`; the map box as an envelope, 1,000 features per request, ordered by `OBJECTID`, `geometryPrecision=6`, `f=geojson`; read-only, one request at a time with a pause, stops after two refusals. The capture checks that the pages add up to the layer's own count for the box.",
      count: '; baked 165 parks, 219 polygons, 220 rings, 3,483 points (`public/property/parks.json`).',
      fieldsKept: " (`OPEN_SPACE_LAYERS`, `scripts/lib/openspace-capture.mjs:17`). Baked: `name`, `type`, `district`, `acres`, `polygons`, and `id` (the park's position in the city's layer, from 1).",
      inThisRepo: '; `npm run build:openspace` runs the bake; the baked file uses a 1/16 pixel quantum; the page-side schema is `ParksJsonSchema`.',
    },
  },
  'row-active-county': {
    heading: 'County right-of-way, active',
    whatItIsFor: 'The input to the paper-lane rule: public road right-of-way the county lists as active, from which this project derives the stretches with no built road.',
    unitOfRecord: 'One right-of-way feature (a polygon, possibly in several parts).',
    fieldNotes:
      "`ROW_TYPE` is free text: 151 distinct values in this capture, counting an empty value as one, and 1,629 features have an empty `ROW_TYPE` (counted from the raw file). The county's own ROW type does not say whether a road is built or unbuilt. This project classifies the text into street, alley, pedestrian, easement, other or unspecified (`classifyRowType`, `scripts/lib/openspace.mjs:66`). `ROAD_JURIS` (jurisdiction) counted from the raw file: City 3,480; County 653; Township 419; Federal 211; State 86; Private 21; empty 200; the text `<Null>` 7. `FILE_NUM` is the county's right-of-way file number, kept as the lane's `fileNum`. A few polygons have degenerate rings that the bake drops and counts.",
    joinKeys: '`FILE_NUM` is carried into the paper lane; it joins to no other dataset here. By position only.',
    coverage: 'County right-of-way records inside the map box; the Wisconsin side is not covered.',
    limits: 'Active on record is not built, open to the public or passable. The county records no built or unbuilt flag. A polygon with an empty type says only that a right-of-way exists.',
    additions: {
      source: ', layer "Road", filtered to `ROW_STATUS = \'Active\'` (`row-active-county` in `scripts/lib/update/registry.mjs`).',
      access: '. Captured by `scripts/capture-openspace.mjs`; envelope, 2,000 per request, ordered by `OBJECTID`, `f=geojson`; read-only.',
      count: ', which split into 5,092 parts (`public/property/paper-lanes.json`, `counts.activeParts`).',
      inThisRepo: '; the bake writes into `paper-lanes-derived`; the strict capture schema is `scripts/lib/openspace-capture.mjs`. No page file of its own.',
    },
  },
  'row-vacated-county': {
    heading: 'County right-of-way, vacated',
    whatItIsFor: 'The input that removes right-of-way the county has vacated (given up) from the paper-lane rule, because a vacated right-of-way is no longer public.',
    unitOfRecord: 'One vacated right-of-way feature (a polygon).',
    fieldNotes:
      'Same free-text `ROW_TYPE` problem as `row-active-county`. A part of an active right-of-way is treated as vacated when at least 50% of its ground lies inside a vacated polygon (`vacatedShare`, `public/property/paper-lanes.json`, `rule`).',
    joinKeys: '`FILE_NUM`; joins to no other dataset here. By position only.',
    coverage: 'As `row-active-county`.',
    limits: 'The vacation date is not in the fields kept. A vacation recorded after the capture is missing. Vacated land may now belong to a neighbouring lot.',
    additions: {
      source: ', layer "Vacated Road ROW" (`row-vacated-county` in `scripts/lib/update/registry.mjs`).',
      access: '. As `row-active-county` (no `where` narrowing: `1=1`).',
      count: ', counted from the raw file: 56 distinct `ROW_TYPE` values, 135 with none.',
      fieldsKept: ' (no `ROAD_JURIS` on this layer).',
      inThisRepo: '. No page file of its own.',
    },
  },
  'road-centrelines-county': {
    heading: 'County road centrelines',
    whatItIsFor: "The county's built roads, used by the paper-lane rule to decide whether a right-of-way polygon has a road in it.",
    unitOfRecord: 'One road centreline segment.',
    fieldNotes:
      '`FeatureType` counted from the raw file: Thoroughfare 8,902; Virtual: addressed 72; Virtual 14; Virtual: signed 13; Virtual: signed, addressed 10; Shoreline 1. `SURF_TYPE`: Bituminous 7,754; Gravel 582; Concrete 526; Unknown 82; Unknown: non-trafficway 65; Aggregate 2; Shoreline 1. A "Virtual" feature is an address-routing line, not necessarily a road on the ground (the layer\'s own meaning is not recorded here).',
    joinKeys: 'none; by position only.',
    coverage: "The county's addressed road network in the map box; the Wisconsin side is not covered.",
    limits: "A centreline is the county's line for dispatch and addressing; it can lie several metres off the road. The paper-lane rule forgives 6 m.",
    additions: {
      source: ', layer "Road Centerlines" (`road-centrelines-county` in `scripts/lib/update/registry.mjs`).',
      access: '. As `row-active-county`, 2,000 per request, line geometry. The raw file is under 5 MB and sits in `data/raw/`.',
      inThisRepo: '. No page file of its own.',
    },
  },
  'paper-lanes-derived': {
    whatItIsFor: 'Shows stretches of public right-of-way that the county lists as active and in which no built road was found: platted alleys and street stubs that exist on paper.',
    unitOfRecord: 'One lane (one part of one right-of-way feature).',
    fieldNotes:
      "A part is, in order: `excluded` (its `ROW_TYPE` says it is not a street right-of-way, or says nothing, or `ROAD_JURIS` is State, Federal or Private); `sliver` (under 150 m2 or narrower than 3 m by 2A/P); `vacated` (at least 50% inside a vacated polygon); `built` (a centreline within 6 m for at least 50% of its length); `partly-built`; `strip` (a road within 16 m, or 28 m for a street-class lane, along at least 60% of its length: the other half of a road's right-of-way); else `paper`. `touching` counts paper lanes a road only crosses. The numbers are in `rule` in the baked file. Lane geometry is stored at 1/64 pixel (about 0.8 m).",
    joinKeys: "`fileNum` is the county's right-of-way file number; it joins to no other dataset here. By position only.",
    coverage: 'Minnesota side of the map box.',
    limits:
      '"No built road found here", not "unbuilt" and not "walkable" or "open to the public". No legal finding. Polygons that hold a road for part of their length and strips beside a road are left out. A wrong `ROW_TYPE` text or a misplaced centreline yields a wrong lane.',
    additions: {
      publisher: '; `ways-osm` is an input only where the map has it.',
      source: '`scripts/build-openspace.mjs` and the rule in `scripts/lib/openspace.mjs:20` (`PAPER_LANE_DEFAULTS`).',
      access: 'Baked by `npm run build:openspace` from pinned inputs only; the page loads the baked file.',
      count:
        '289 lanes on 2026-11-30: 215 alleys and 74 streets (`public/property/paper-lanes.json`). 271 are inside Duluth; a spot check of ten found 7 right, 1 unclear and 2 wrong (from the 2026-11-30 inventory). Of 5,092 active parts: 2,159 excluded, 460 slivers, 5 vacated, 2,072 built, 39 partly built, 68 strips, 15 touching (`counts`). 1,902 right-of-way parts with no recorded type are left out (from the 2026-11-30 inventory).',
      fieldsKept: "Baked per lane: `id`, `class` (`street`, `alley` or `pedestrian`; no pedestrian lane was baked), `fileNum` (the county's `FILE_NUM`), `ring`, `axis`, `lengthM`, `widthM`.",
      freshness: '. Baked 2026-11-30 from the captures of 2026-11-30.',
      terms:
        '. Not a published dataset. The note the page shows: "Derived, not recorded: stretches of public right-of-way that St. Louis County lists as active and in which no built road was found... It is not a survey and not legal advice on access." (`public/property/paper-lanes.json`, `note`).',
      inThisRepo: '; rules `scripts/lib/openspace.mjs`; the page-side schema is `PaperLanesJsonSchema`; tests `test/openspace-rules.test.ts`, `test/openspace-asset.test.ts`.',
    },
  },
  'buildings-overture': {
    whatItIsFor: 'Draws every building as a box with a modelled height, and gives the property layer the buildings it colours by lot.',
    unitOfRecord: 'One building footprint (a polygon).',
    fieldNotes:
      "The baked box is the minimum-area rectangle of the largest polygon part, scaled to the footprint's area. Height: `height` when at least 2.5 m, else `num_floors` times 3.2 m, else 4, 6 or 9 m by footprint area (under 150 m2, up to 1,000 m2, over); clamped to 2.5 to 120 m. Of the baked buildings 76,180 took the source height, 149 the floor count and 13,813 the area default (`byHeightPath`). Heights are modelled, not surveyed. `subtype` and `class` are mostly empty (86,662 and 86,912 of 98,145).",
    joinKeys: 'none; buildings join to lots by position only (`building-parcels.bin`).',
    coverage: 'The map box, including the Wisconsin side. 62,209 of the 98,145 footprints are machine-detected (Microsoft ML Buildings).',
    limits:
      'True roof shapes are not available (see "Not available or not used"). A box is not an outline: an L-shaped building is a rectangle of the same area. Height is modelled, so no storey or floor-area claims. Buildings under 40 m2 are dropped. Use of a building (house, garage, shed) is mostly unknown.',
    additions: {
      publisher: ' (machine-learned building footprints).',
      source:
        'Overture Maps buildings theme, release `2026-11-18.0`, public Parquet at `s3://overturemaps-us-west-2/release/2026-11-18.0/theme=buildings/type=building/*` (`data/raw/buildings-inputs.json`).',
      access:
        ". Captured through the data updater (`scripts/capture-buildings.mjs` is a thin entry point to `node scripts/update.mjs --only buildings-overture`): the engine runs one DuckDB query (v1.5.5 on 2026-11-30), no account, as one staged batch, and pins the query's own output; the rows whose bounding box meets the map box. Selected columns: `id`, `height`, `num_floors`, `subtype`, `class`, the first source's dataset name, the geometry. Never `*`, never `names` or free text.",
      count:
        '; of them 62,209 from Microsoft ML Buildings and 35,936 from OpenStreetMap (counted from `data/cache/buildings-overture.ndjson`). Baked: 90,142 records after dropping 7,950 under 40 m2, 41 on open water and 12 under an airport model (`public/terrain/duluth-buildings.json`, `counts`). 84,069 captured rows have a `height`; 363 have `num_floors`. Roof shape is filled on 7 of 98,145 buildings (from the 2026-11-30 inventory); the capture does not select a roof column.',
      fieldsKept:
        ". In detail: `id`, `height`, `num_floors`, `subtype`, `class`, `primary_source` (the first source's dataset name), geometry. Baked per building (8 bytes): centre x and y, side lengths, angle and height. The baked file carries no id.",
      freshness:
        '. Release 2026-11-18.0, first captured 2026-11-28 by the old script and captured again on 2026-11-30 through the updater (`capturedOn` in `data/raw/buildings-inputs.json`): the same 35,075,967 bytes and the same sha256. The release is pinned by name, so the bytes should not change.',
      terms:
        ' (the page shows "Building footprints and heights: Overture Maps Foundation, with OpenStreetMap contributors and Microsoft (ODbL). Heights are modelled, not surveyed."; `src/ui/sources.ts`, `BUILDINGS_CREDIT`).',
      inThisRepo: '; the capture needs DuckDB; rules `scripts/lib/buildings.mjs`; the page-side schema is `BuildingsJsonSchema`.',
    },
  },
  'airports-osm': {
    whatItIsFor: 'Draws the runways, taxiways and aprons of Duluth International, Sky Harbor and Richard I. Bong airports, and models 12 Duluth International buildings.',
    unitOfRecord: 'One OpenStreetMap way.',
    fieldNotes:
      'A runway is drawn straight between its first and last node, `width` metres wide (default 23 m), with the painted numbers from `ref`. Features farther than 3 km from the three airports, unpaved runways and aprons that are not closed rings are dropped (`counts.dropped`). Airport building sizes are mostly estimates.',
    joinKeys: 'none; by position only. `buildings-overture` leaves out the generic boxes under a modelled airport building.',
    coverage: 'The three airports named; other airfields are dropped as far away.',
    limits: "Contributor-mapped. Not an airport authority's survey; not an airspace or procedure source.",
    additions: {
      source: '; ways with `aeroway` runway, taxiway, apron, terminal or hangar in the map box, and building ways inside a small box round Duluth International (`data/raw/airports-osm-inputs.json`).',
      access:
        '. Captured through the updater (`node scripts/update.mjs --only airports-osm`; `scripts/capture-airports.mjs` is a wrapper over it); one Overpass request to the main server, asked once more after 60 s when it is refused or fails, then the source stops; `out tags geom;`, never `out meta`.',
      count:
        '; 400 on 2026-11-29 (the one new way is a building). By type: apron 13; building 279; hangar 38; runway 10; taxiway 60; terminal 1. Baked (`public/terrain/duluth-airports.json`): 5 runways, 59 taxiways, 13 aprons, 12 models, 3 airports.',
      fieldsKept:
        '. In detail: The tags `aeroway`, `building`, `building:levels`, `height`, `military`, `name`, `ref`, `roof:shape`, `surface`, `width` (`AIRPORT_TAG_KEYS`, `scripts/lib/airports.mjs:12`) and node positions.',
      terms: '. Page credit: "Bridges, airport runways, taxiways and aprons: OpenStreetMap contributors (ODbL)."',
      inThisRepo: ' (`AirportsJsonSchema`).',
    },
  },
  'neighborhoods-city': {
    whatItIsFor: 'The 31 official Duluth neighborhoods: shaded by the average of the readings inside each and used to name the place a point is in.',
    unitOfRecord: 'One neighborhood (a polygon).',
    fieldNotes:
      '`ID` runs 1 to 31. The layer also carries edit-tracking fields (`created_user`, `last_edited_user`, dates) that hold account names and an email address; the capture never requests them and its schema refuses a response that holds them. The area is measured on the sphere from the raw outline before any clipping or simplification. The bake simplifies to 12 m and rounds to 1/8 pixel.',
    joinKeys:
      'baked `id` (1 to 31); a point belongs to the area of the lowest `rank` holding it (`KIND_PRECEDENCE`, `scripts/build-neighborhoods.mjs:89`: unofficial, official, town-neighborhood, town). Not joined to lots in the lot table.',
    coverage: 'The City of Duluth, Minnesota.',
    limits:
      "The licence field forbids commercial use and derivatives as stated on the item; this project gives no legal advice. Official neighborhood boundaries are the planning division's, not a postal or school boundary.",
    additions: {
      source: ' (`data/raw/neighborhoods-city-inputs.json`).',
      access:
        '. Captured through the updater (`node scripts/update.mjs --only neighborhoods-city`; `scripts/capture-neighborhoods.mjs` is a wrapper over it): one response with `outFields=NAME,ID`, `outSR=4326`, `f=geojson`; the bytes are written as received.',
      count: '; the answer was byte for byte that of 2026-11-28; 31 baked as `official` areas of 84 in all (`public/terrain/duluth-neighborhoods.json`).',
      fieldsKept: '. Baked: `name`, `id`, plus `label`, `kind`, `rank`, `prep`, `polygons`, `areaKm2`, `anchor`, `angleDeg`, `lengthKm`, `widthKm`.',
      terms: ' (the ArcGIS Online item\'s licence field, recorded as found in the registry entry `neighborhoods-city`; the page shows "Neighborhood boundaries: City of Duluth Planning Division.").',
      inThisRepo: ' (`NeighborhoodsJsonSchema`).',
    },
  },
  'neighborhoods-superior': {
    whatItIsFor: 'The 9 official neighborhoods of Superior, Wisconsin, drawn and shaded in place of the single Census outline of Superior.',
    unitOfRecord: 'One neighborhood (a polygon).',
    fieldNotes:
      '`NBRHOOD` values in this capture: CBD, Wade Bowl, Central Park, East End, Pattison School, NorthEnd, SouthEnd, Billings Park, Allouez\\Itasca. After the nine are cut out of the Census outline of Superior under 3 km2 of land is left, so the bake drops that single area and records the measure as `replaced`.',
    joinKeys: 'baked `id`; by position.',
    coverage: 'The City of Superior, Wisconsin.',
    limits: 'No lot, owner or licence data exists for Superior in this project.',
    additions: {
      source: ' (`data/raw/neighborhoods-superior-inputs.json`).',
      access:
        '. Captured through the updater (`node scripts/update.mjs --only neighborhoods-superior`; `scripts/capture-areas.mjs` is a wrapper over it); one read-only query, `outFields=OBJECTID,NBRHOOD`, `outSR=4326`, `f=geojson`. The service advertises editing; no request here uses it.',
      count: '; the answer was byte for byte that of 2026-11-29.',
      fieldsKept:
        '. Baked: `id` is 2000 plus `OBJECTID` (2001 to 2009); `name` is `NBRHOOD`; `label` comes from an explicit table (`NorthEnd`, `SouthEnd` and `Allouez\\Itasca` get clean labels; an unknown name stops the bake).',
      terms: '. The server publishes no robots.txt (404) and no licence.',
    },
  },
  'places-census': {
    whatItIsFor: 'Draws the towns and townships around Duluth (Hermantown, Proctor, Rice Lake, Oliver, Esko, Cloquet and the townships) as one area each.',
    unitOfRecord: 'One place, census designated place or county subdivision (a polygon).',
    fieldNotes:
      'The City of Duluth itself and the "not defined" water subdivisions are left out. Where a place and a county subdivision overlap, the place wins; a subdivision with a place\'s name is dropped; a place inside another subdivision is cut out of it as a hole; a partial overlap stops the bake. An area under 1 km2 inside the frame is dropped.',
    joinKeys: 'baked `id` (the `GEOID`); by position.',
    coverage: 'The map box, both sides of the state line.',
    limits:
      'Generalised outlines. A Census place is a statistical or incorporated area, not a neighborhood. No neighborhood layer exists for the towns (Hermantown and the others stay one area each).',
    additions: {
      source: ': layer 4 is the incorporated places, layer 5 the census designated places and layer 1 the county subdivisions (townships and Wisconsin towns) (`data/raw/places-census-inputs.json`).',
      access:
        '. Captured through the updater (`node scripts/update.mjs --only places-census`; `scripts/capture-areas.mjs` is a wrapper over it); one GET per layer, one request at a time and 1 s apart, the map box as an envelope, `outFields=NAME,GEOID`, `maxAllowableOffset=0.00005` (about 5 m), `geometryPrecision=5`, `f=geojson`.',
      count:
        ' in three layers (the answers were byte for byte those of 2026-11-29): layer 4, 11 features; layer 5, 1 (Esko CDP); layer 1, 32. Baked: 29 `town` areas of 84 (`public/terrain/duluth-neighborhoods.json`).',
      fieldsKept: '. Baked: `id` is the `GEOID` (7 digits for a place, 10 for a county subdivision).',
      terms: ' (the page shows "Town and township boundaries: US Census Bureau TIGERweb (public domain).").',
    },
  },
  'districts-authored-v3': {
    whatItIsFor: "The outlines of the 14 unofficial Duluth districts (for example Canal Park, Miller Hill, the Craft District, Goat Hill, Rice's Point), which have no public boundary.",
    unitOfRecord: 'One district: a ring of vertices, each the crossing of two named streets (`cross`) or, where no named crossing exists, an explicit point with a reason (`at`).',
    fieldNotes:
      'Outlines are straight lines between vertices and are "a believable reading, not a survey". Confidence is low for Goat Hill and Miller Creek. Neighbouring districts share vertices along a common edge. Version 3 changed four districts of version 2 (Goat Hill, Miller Creek, Rice\'s Point and Canal Park) and carried the other ten over exactly (`data/authored/areas-v3.json`, `method`). Versions 1 (`data/authored/areas-v1.geojson`) and 2 (`data/authored/areas-v2.json`) stay unedited in the repository and are no longer read.',
    joinKeys: 'baked `id` (1001 and up, fixed in `UNOFFICIAL_IDS`); by position.',
    coverage: 'Inside Duluth only. They take precedence over the official neighborhood under them.',
    limits: 'Not an official boundary of any agency. Do not use for assigning a lot to a district as a finding.',
    additions: {
      publisher: ' (the authored file names its author as "claude-fable-5-2 (2026-11-30)", a dated model id).',
      source: " (format `duluth-authored-districts`, version 3), with each district's OpenStreetMap place node as its anchor point.",
      access: 'Read by `scripts/build-neighborhoods.mjs` from the repository. Authored inputs are written once and never edited; a change is a new version file.',
      count: '14 districts (the airport adds a 15th unofficial area from `aerodrome-osm`); 15 areas of kind `unofficial` are baked.',
      fieldsKept: 'Per district: `key`, `label`, `prep`, `nodes` (the OpenStreetMap node name, latitude and longitude), `basis` (a one-line reason), `ring`.',
      freshness: ". Authored 2026-11-30. sha256 of the file `bb2f9ef747e3160d3e1e3ccba8e702c6698f47be42718d2ddd14c20d820756af`; the hash is in the baked file's header.",
      inThisRepo: '; rules `scripts/lib/districts.mjs`; resolved against `data/raw/areas-streets-osm.json`; the page-side schema is `src/scene/neighborhoodData.ts`.',
    },
  },
  'district-streets-osm': {
    whatItIsFor: 'The street geometry from which the bake resolves the crossings that make up the authored district outlines.',
    unitOfRecord: 'One OpenStreetMap way.',
    fieldNotes:
      'The query names the 66 streets the district definition yields (`streetQuery`, `scripts/lib/districts.mjs`); the earlier pinned capture asked for 67 and held two ways of "North 17th Avenue West", which the bake never resolved and a fresh capture does not return (`test/areas-capture.test.ts`). The baked districts did not change. The bake stops when a street pair does not meet within 15 m.',
    joinKeys: 'none; by position.',
    coverage: 'The streets named in the district file, inside the box.',
    limits: 'Only the named streets, not the street network. See `ways-osm` for the street network.',
    additions: {
      source:
        "; named `highway` ways whose names match the district file's 66 street names, inside a box of west -92.215, east -92.08, south 46.70, north 46.845 (`data/raw/district-streets-osm-inputs.json`).",
      access:
        '. Captured through the updater (`node scripts/update.mjs --only district-streets-osm`; `scripts/capture-areas.mjs` is a wrapper over it); one request to the main server, tags `name` and `highway` and geometry only; the source stops when a street name of the district file has no way in the answer.',
      count: ': 648 on the earlier capture of the same day, which also asked for "North 17th Avenue West"; the two ways of that street are the only difference.',
      fieldsKept: '. In detail: `id`, `name`, `highway` and geometry.',
      inThisRepo: '. No page file of its own.',
    },
  },
  'aerodrome-osm': {
    whatItIsFor: 'The outline of Duluth International Airport, drawn as an area of its own (an `unofficial` area that takes precedence over Duluth Heights).',
    unitOfRecord: 'One OpenStreetMap way (the aerodrome polygon).',
    fieldNotes: 'The airport takes its readings from Duluth Heights because the airport is a smaller area of higher precedence over it.',
    joinKeys: 'baked `id` of the airport area (an unofficial id); by position.',
    coverage: 'One airport.',
    limits: "One airport, a contributor-drawn boundary. Not the airport authority's legal boundary.",
    additions: {
      publisher: ' (the main server `overpass-api.de`; the earlier capture of 2026-06-01 used the mirror `overpass.kumi.systems`).',
      source: '; the way `aeroway=aerodrome` with `icao=KDLH` in the map box (`data/raw/aerodrome-osm-inputs.json`).',
      access:
        '. `out tags geom;`, never `out meta`. No key or account. Fetched through the updater (`node scripts/update.mjs --only aerodrome-osm`; `scripts/capture-areas.mjs` is a wrapper over it). A capture on 2026-11-30 found the same way with three of its 102 nodes moved (32.7 m at most), the baked Airport area changed by 0.09 percent (4.196 to 4.193 km2) and no station, label or lot fell on another area, so it was accepted and replaced the capture of 2026-06-01.',
      count: ', database snapshot 2026-11-30T22:09:06Z (the capture it replaced was of 2026-06-01).',
      fieldsKept: '. In detail: Tags and geometry for the single way (the Overpass header, which carries the database time, is dropped).',
      freshness: '. Database snapshot 2026-11-30T22:09:06Z.',
      terms: ' (the page shows "Airport outline: OpenStreetMap contributors (ODbL)").',
      inThisRepo: '; the manifest is `data/raw/aerodrome-osm-inputs.json`; registry assembly `finishAerodrome` (`scripts/lib/areas-capture.mjs`).',
    },
  },
  'elevation-terrarium': {
    whatItIsFor:
      'The ground the whole map stands on: the inner map (zoom 11) and the wider outer disc (zoom 9), plus the water test every other layer uses (a cell at or below 183.5 m plus 1 m is water).',
    unitOfRecord: 'One map pixel of elevation (Terrarium encoding).',
    fieldNotes:
      'Elevation in metres is `R * 256 + G + B / 256 - 32768`. Inner range 177.8 to 467.07 m; outer 113 to 594 m. `waterLevelM` is 183.5 (Lake Superior). On the outer crop only, a pixel more than 60 m from the median of its 3 by 3 neighbourhood is replaced by that median (93 pixels), because the zoom 9 tiles hold stray pits and spikes. The inner crop is never filtered.',
    joinKeys: "the grid itself: every baked layer carries a copy of the inner grid's identity (`zoom`, `originPx`, `width`, `height`) and the page refuses a file whose copy differs.",
    coverage: 'Inner: the map box. Outer: a disc about 69 km in radius round the map centre (west -93.05 to east -91.25, south 46.15 to north 47.39 for the square).',
    limits: 'About 52 m ground resolution at the inner grid; sand bars such as Sky Harbor read partly as lake. Not a survey and not lake bathymetry.',
    additions: {
      source: ' (`public/terrain/duluth.json`, `source`).',
      access:
        ". Fetched once through the data updater (`node scripts/update.mjs --only elevation-terrarium --force`, one request per tile) and pinned: the tile files are a git-ignored cache under `data/cache/terrain-tiles` that can be fetched again, and `data/raw/terrain-tiles-inputs.json` lists every tile's z, x, y, byte count and sha256. The tiles are those that cover the map box at zoom 11 (16 tiles) and the disc's square at zoom 9 (12 tiles). `scripts/build-terrain.mjs` reads only the pinned tiles and checks each against the manifest. Each tile's sha256 is also recorded in the sidecar.",
      count: '. Inner crop 875 by 745 pixels; outer crop 657 by 657 pixels (`public/terrain/duluth.json`, `public/terrain/duluth-outer.json`).',
      fieldsKept:
        '. In detail: Terrarium RGB pixels, lossless; sidecar fields `zoom`, `originPx`, `width`, `height`, `bounds`, `encoding`, `minElevM`, `maxElevM`, `waterLevelM`, `tiles` (with hashes), `outputSha256`, `source`, `attribution`; the outer sidecar adds `discRadiusInnerWidths` and `despike`.',
      freshness:
        '. All 28 tiles had the same sha256 as those the committed terrain was baked from, and the four baked files came out byte-identical. The sidecars record no vintage of the underlying elevation data. The bake reads only pinned tiles, so a re-bake does not change.',
      terms: ' (`public/terrain/duluth.json`, `attribution`).',
      inThisRepo:
        '; `npm run build:terrain` runs the bake; libraries `scripts/lib/terrain-tiles.mjs`, `scripts/lib/terrarium.mjs`, `scripts/lib/despike.mjs`; the page-side schemas are `TerrainJsonSchema` and `OuterTerrainJsonSchema`.',
    },
  },
  'canopy-lidar': {
    whatItIsFor: 'Tells the page where forest stands and how tall it is, so simulated trees and the forest-textured ground follow measured canopy.',
    unitOfRecord: "One elevation cell (the grid's pixel) with a cover share and a mean canopy height.",
    fieldNotes:
      "Cover is canopy first returns divided by all first returns in the cell; canopy is 3 to 60 m above ground; at least 3 first returns are needed; noise classes 7 and 18 are dropped; cells at or below 184.5 m are forced to cover 0 and height 0. The baked map is 3 by 3 box-smoothed. The outer map's cover is moved toward the inner map's near the inner map's edge (`blendSeam`, `scripts/lib/canopy-map.mjs`). One outer chunk has no ground (`noGroundChunks`).",
    joinKeys: 'the grid (one pixel per elevation cell).',
    coverage: 'Inner: the map box. Outer: only cells whose centre is outside the inner rectangle and within 0.88 of the disc radius.',
    limits:
      'Cover and mean height per 52 m cell (inner) or 210 m cell (outer), from a thinned point sample. Not a tree inventory; no species. The trees drawn are simulated from it. The header of `scripts/build-canopy-map.mjs` says 32 cover levels; the baked sidecar says 16, and the sidecar is the file the page reads.',
    additions: {
      source:
        'EPT resources `MN_FullState`, `USGS_LPC_WI_Bayfield_2016`, `WI_12County_10_B22` and `WI_12County_12_B22` under `https://s3-us-west-2.amazonaws.com/usgs-lidar-public/<name>/ept.json`; footprint index `https://raw.githubusercontent.com/hobuinc/usgs-lidar/master/boundaries/resources.geojson` (`data/raw/canopy-inputs.json`).',
      access:
        '. Captured by `scripts/build-canopy.mjs` through PDAL 2.10.2 (and GDAL); a thinned sample of points per chunk (EPT resolution 25 m inner, 80 m outer). No key or account. Manual only: the updater never runs it on a schedule (hundreds of megabytes through an external tool, and the archive can be reprocessed); its registry entry holds the reason, the command and what to check afterwards, and `node scripts/update.mjs --only canopy-lidar --force` is the one way it starts. The footprint index and the point count PDAL reports are parsed with strict schemas (`scripts/lib/canopy-reads.mjs`).',
      count:
        '; inner 875 by 745 cells (516,832 land cells, 99.92% with a lidar answer), outer 657 by 657 cells (195,956 land cells, 99.93%). Mean land cover 0.5496 inner and 0.6127 outer; mean canopy height 12.01 m inner and 15.3 m outer.',
      fieldsKept:
        '. In detail: Per cell in `data/raw/canopy-inner.png` and `canopy-outer.png`: R = cover x 255, G = mean canopy height in metres x 4, B = 255 with a lidar answer else 0. Baked maps: R = cover in 16 levels, G = height in 2 m steps, B = 0 (`public/terrain/duluth-canopy.json`, `encoding`).',
      freshness: '. The lidar collection dates are those of the named USGS projects (only `USGS_LPC_WI_Bayfield_2016` names a year); they are not recorded in this repository.',
      inThisRepo:
        '; baked sidecars `public/terrain/duluth-canopy.json` and `public/terrain/duluth-outer-canopy.json`; sha256 of `data/raw/canopy-inner.png` `d5777b43103ab060793aac0877988fbcd5a8e34a688aad6fd78c25f448493074`, of `data/raw/canopy-outer.png` `26bf1417b35bfce6e85e13a4abc39a2c3f069ade4ae290770cce066dd21d3502`; `npm run build:canopy` runs the capture and reduction; the page-side schema is `CanopyMapJsonSchema`.',
    },
  },
  'imagery-naip': {
    whatItIsFor: 'The aerial photo draped on the land (not on open water, which is painted from the elevation data).',
    unitOfRecord: 'One image (inner 1,750 by 1,490 pixels, about 26 m a pixel; outer 1,024 by 1,024).',
    fieldNotes:
      'The image mosaic has flight-line seams and black no-data blocks over open water and a faint tone seam between flight strips on land. The photo is sharper inside the inner map than outside.',
    joinKeys: 'the grid.',
    coverage: 'The inner map box and the outer square.',
    limits: 'Not dated in this repository; do not use to say what stood on a lot on a given day.',
    additions: {
      source: ' (`public/terrain/duluth-photo.json`, `requestUrl`).',
      access:
        ". Captured by `scripts/build-imagery.mjs --date YYYY-MM-DD`: one `exportImage` request per crop, Web Mercator box computed from the crop's grid, `format=jpg`, `compressionQuality=80`. The JPEG file is the bytes the server sent. No key or account. Manual only: the updater never runs it on a schedule (the mosaic can be re-flown, so a new download may not be identical); its registry entry holds the reason, the command and what to check afterwards, and its plan lists the two addresses (`scripts/lib/imagery.mjs`).",
      count: '2 images captured 2026-11-28 (inner 501,351 bytes, outer 194,255 bytes).',
      fieldsKept:
        ". In detail: The JPEG bytes; the sidecar's `source`, `requestUrl`, `width`, `height`, `bboxSR`, `bbox`, `grid`, `sha256`, `bytes`, `quality`, `capturedOn`, `licence`, `attribution`.",
      freshness: ". Captured 2026-11-28. The flight year of the imagery is not recorded in the sidecar. The service's mosaic can change; a changed hash stops the bake unless `--update`.",
      inThisRepo: '; `npm run build:imagery` runs the capture and bake; the page-side schema is `PhotoJsonSchema`.',
    },
  },
  'weather-nws': {
    whatItIsFor:
      'Air temperature and wind from airport stations, road-sensor stations and citizen stations that report through the Citizen Weather Observer Program and the Automatic Packet Reporting System (CWOP/APRS).',
    unitOfRecord: 'One latest observation of one station.',
    fieldNotes:
      'A provider `APRSWXNET` station is a citizen station (CWOP/APRS); a 4-character `K???` id is an airport ASOS/AWOS; `MN###` is a MnDOT road sensor (`nwsNetwork`, `src/data/sources/nws.ts`). A null temperature counts as "without temperature". An NWS id `K???` loses its K for the cross-source key (`KDLH` is `DLH`).',
    joinKeys: '`stationKey` (`canonicalStationKey`); NWS and IEM share one namespace.',
    coverage: 'The inner map box (one request per station is too costly beyond it).',
    limits: 'Citizen station readings are unverified (a sensor on a sunny wall reads high). Not a historical record: only the latest observation.',
    additions: {
      source: ', one request per station in the inventory (`src/data/sources/nws.ts`).',
      access: '. Live by the browser, at most 6 requests at once, no key; a 404 or a failed request counts as unreachable.',
      count: ', inside the inner map box. By `provider`: empty 6; APRSWXNET 8; MesoWest 8; OTHER-MTR 2; NOS-NWLON 1; ASOS-HFM 1; MARITIME 1; HADS 1.',
      fieldsKept:
        '. In detail: `properties.timestamp`, `properties.temperature` (`{ unitCode, value }`, unit `wmoUnit:degC`, value may be null), `properties.windSpeed`, `properties.windDirection`, `properties.windGust` (each `{ unitCode, value }`). Position, name and elevation come from the inventory, not the observation (`src/data/schemas.ts`, `NwsObservationSchema`, `NwsWindSchema`).',
      freshness: '. The inventory is dated 2026-11-29; a weekly workflow refreshes it.',
      inThisRepo:
        ' (the fetcher); schemas `src/data/schemas.ts`; inventory `src/data/inventory.json`; fixtures `test/fixtures/nws-observations.json`, `nws-observations-wind.json`, `nws-stations-page.json` (captured 2026-11-28).',
    },
  },
  'weather-iem': {
    whatItIsFor: 'Air and road-pavement temperature and wind from MnDOT and WisDOT road sensors, airport and river and fire-weather stations, including stations on the outer disc.',
    unitOfRecord: 'One current-conditions row of one station.',
    fieldNotes:
      "The feed carries no elevation. A pavement reading comes from the first non-null of `tsf0` to `tsf3`. A station id can exist in another state's network, so a row is used only when station and network both match the inventory. The Lake Superior National Estuarine Research Reserve station `PKBW3` is marked a research operator.",
    joinKeys: '`stationKey`; shared namespace with NWS (an IEM id passes through unchanged).',
    coverage:
      'The outer box (west -93.05, east -91.25, south 46.15, north 47.39) within 60 km of the map centre, kept only when the station carries an air temperature at capture time (`src/contract.ts:24`, `:36`).',
    limits: "Values are relayed from other networks and carry the Iowa service's latency. A pavement temperature is not an air temperature.",
    additions: {
      publisher: ', a research service that relays government station networks (README: "Government and research").',
      source: ' with one `station` parameter per inventory station (`src/data/sources/iem.ts`).',
      access: '. Live by the browser, one request for every station, no key.',
      count: ', of which 13 lie outside the inner map. By network: MN_RWIS 13; MN_DCP 7; MN_ASOS 4; WI_DCP 3; MN_COOP 2; WI_ASOS 2; WI_RWIS 1; WI_COOP 1.',
      fieldsKept:
        '. In detail: `station`, `name`, `network`, `lat`, `lon`, `utc_valid`, `tmpf` (air, degrees Fahrenheit), `tsf0` to `tsf3` (pavement, degrees Fahrenheit, road sensors only), `sknt` (wind speed, knots), `drct` (direction the wind blows from, degrees), `gust` (knots) (`IemRowSchema`, `IemWindSchema`).',
      inThisRepo: ' (the fetcher); schemas `src/data/schemas.ts`; inventory capture `scripts/capture-inventory.mjs`; fixtures `test/fixtures/iem-currents.json`, `iem-currents-wind.json`.',
    },
  },
  'weather-ambient': {
    whatItIsFor: 'Air temperature and wind from privately owned backyard stations that their owners made public.',
    unitOfRecord: 'One public device.',
    fieldNotes:
      'Some devices send an empty string for elevation; it reads as no elevation. A device with no temperature or no time counts as "without temperature". Ambient\'s per-station page answers 404 for every public slug (checked 2026-11-28), so a reading links to the network\'s home page.',
    joinKeys:
      '`stationKey` is `ambient:<_id>`. A station seen at the geocoded centre of Duluth, or at the same spot as another citizen station with a different name, is flagged "position not set" (`src/data/position.ts`).',
    coverage: 'The inner map box and, in the second request, the outer box.',
    limits: 'Citizen readings are unverified and owners can place a station anywhere. Not a calibrated network.',
    additions: {
      source: ' (`src/data/sources/ambient.ts`).',
      access: '. Live by the browser, no key. The inner box is asked every 5 minutes; a second, larger request for the outer box is asked about every 15 minutes (README).',
      count: 'About 100 stations in the inner map and more on the outer disc (README); the count varies with each reply.',
      fieldsKept:
        ". In detail: An allow-list only: `_id`, `info.name`, `info.slug`, `info.coords.coords.lat`, `info.coords.coords.lon`, `info.coords.elevation`, `lastData.tempf` (degrees Fahrenheit), `lastData.dateutc` (epoch milliseconds), and for wind `lastData.windspeedmph`, `lastData.winddir`, `lastData.windgustmph` (`AmbientDeviceSchema`, `AmbientWindSchema`). The device's MAC address and street address are stripped by the parse and never reach the page.",
      inThisRepo: ' (the fetcher); schemas `src/data/schemas.ts`; fixtures `test/fixtures/ambient-devices.json`, `ambient-devices-wind.json`.',
    },
  },
  'weather-coops': {
    whatItIsFor: 'Air and water temperature and wind at the Duluth harbor gauge.',
    unitOfRecord: 'One latest value of one product at one gauge.',
    fieldNotes:
      "Metric units: degrees Celsius and metres per second. Values arrive as text and may be empty. The gauge's cross-source key is its NWS location id `DULM5` (`COOPS_ALIASES`, `src/data/keys.ts`).",
    joinKeys: '`stationKey` `DULM5`.',
    coverage: 'One gauge in Duluth harbor.',
    limits: 'One point. The water reading is a harbor gauge, not the lake.',
    additions: {
      publisher: ', Tides and Currents.',
      source: ', products `air_temperature`, `water_temperature` and `wind` (`src/data/sources/coops.ts`).',
      access: '. Live by the browser, one request per gauge and product, no key.',
      count: '1 gauge (`9099064`, `COOPS_STATIONS`, `src/data/sources/coops.ts:14`), 3 products.',
      fieldsKept:
        '. In detail: `metadata.id`, `metadata.name`, `metadata.lat`, `metadata.lon` (text numbers), `data[].t` (GMT `YYYY-MM-DD HH:mm`), `data[].v` (text); for wind `data[].s`, `data[].d`, `data[].g`. A missing product answers an error envelope `{ error: { message } }`, kept apart from data (`CoopsResponseSchema`, `CoopsWindResponseSchema`).',
      inThisRepo: ' (the fetcher); schemas `src/data/schemas.ts`; fixtures `test/fixtures/coops-air.json`, `coops-water.json`, `coops-wind.json`.',
    },
  },
  'weather-usgs': {
    whatItIsFor: 'Water temperature (and air temperature where a gauge reports it) from active river gauges.',
    unitOfRecord: 'One time series (one site, one parameter); the last value is the reading.',
    fieldNotes:
      'Parameter `00010` is water temperature and `00020` is air temperature; the page takes the value as degrees Celsius without conversion (`src/data/sources/usgs.ts`). A value equal to `noDataValue` is dropped.',
    joinKeys: '`stationKey` `usgs:<site code>`.',
    coverage: 'The inner map box.',
    limits: "A river gauge's water temperature is not an air temperature. Few active gauges report temperature.",
    additions: {
      source: ' (`src/data/sources/usgs.ts`).',
      access: '. Live by the browser, one request, no key.',
      count: 'Varies with the active gauges in the box on the day; an empty list is a real answer, not an error.',
      fieldsKept:
        '. In detail: `sourceInfo.siteName`, `sourceInfo.siteCode[0]`, `sourceInfo.geoLocation.geogLocation.latitude` and `longitude`, `variable.variableCode[0]`, `variable.noDataValue`, `values[0].value[]` items `{ value, dateTime }` (`UsgsTimeSeriesSchema`).',
      inThisRepo: ' (the fetcher); schemas `src/data/schemas.ts`; fixture `test/fixtures/usgs-iv.json`.',
    },
  },
  'openmeteo-grid': {
    whatItIsFor: "The model-estimate layer over the inner map: a 13 by 11 grid of the weather model's 2 m air temperature and 10 m wind. A model estimate, not a measurement.",
    unitOfRecord: 'One grid point (a model cell).',
    fieldNotes:
      '`current.time` is GMT with no zone suffix. Wind is in metres per second. A response of other than 143 points is rejected, because the grid is rebuilt from request order. One bad wind cell makes the whole wind grid null.',
    joinKeys: 'none; by position.',
    coverage: 'The inner map box.',
    limits: 'A model estimate; always labelled as one. It does not know the shore breeze at a street.',
    additions: {
      publisher: ' (a weather model service).',
      source: ' (`src/data/openMeteo.ts`).',
      access:
        ". Live by the browser, one request, no key. Asked every hour while the Model layer is on (`MODEL_EVERY_MS`, `src/ui/refresh.ts:25`); the page counts the points it has asked for in the last 24 hours and skips the request past 9,000 (the provider's free limit is 10,000 points a day).",
      count: '; the page constant is `MODEL_GRID_POINTS` (`src/data/schemas.ts:325`), with edges on the map box.',
      fieldsKept:
        '. In detail: `latitude`, `longitude`, `elevation`, `current.time`, `current.temperature_2m`, `current.wind_speed_10m`, `current.wind_direction_10m`, `current.wind_gusts_10m` (`OpenMeteoPointSchema`).',
      terms: ' (README table; `src/ui/sources.ts`).',
      inThisRepo: ' (the fetcher and the budget); schemas `src/data/schemas.ts`; fixtures `test/fixtures/openmeteo-grid.json`, `openmeteo-grid-wind.json`.',
    },
  },
  'openmeteo-point': {
    whatItIsFor: "The model's temperature at the exact point a person clicks on bare ground, shown with the three nearest real measurements.",
    unitOfRecord: 'One point.',
    fieldNotes: "The model uses its own ground height, which can differ from the map's.",
    joinKeys: 'none; by position.',
    coverage: 'Anywhere.',
    limits: 'A model estimate, not a measurement.',
    additions: {
      source: ' (`src/data/openMeteo.ts`, `pointEstimateUrl`).',
      access: '. Live by the browser on a click, one point, no key; counts against the same daily budget.',
      count: '; one per click.',
      fieldsKept: ". In detail: `latitude`, `longitude`, `elevation` (the model's height, `modelElevM`), `current.time`, `current.temperature_2m` (`OpenMeteoPointSchema`).",
      inThisRepo: ' (`parsePointEstimate`); fixtures `test/fixtures/openmeteo-point.json`, `openmeteo-point-wind.json`.',
    },
  },
  'openmeteo-outer': {
    whatItIsFor:
      "The background of the continuous temperature field over the outer disc: a 17 by 17 grid of the model's 2 m air temperature, brought to the ground's height and pulled toward nearby stations. It also gives area estimates (`~`) where no station lies inside an area.",
    unitOfRecord: 'One grid point.',
    fieldNotes: '`current.time` is GMT with no zone suffix; every point must carry the same time or the response is rejected.',
    joinKeys: 'none; by position.',
    coverage: 'The outer box (west -93.05, east -91.25, south 46.15, north 47.39).',
    limits: 'A model estimate. The shading outside every named area is an estimate and is labelled as one.',
    additions: {
      source: ' (`src/data/outerModel.ts`).',
      access:
        '. Live by the browser, one request, no key. Asked about every 90 minutes while Areas is on (`OUTER_FIELD_EVERY_MS`, `src/ui/refresh.ts:26`); a failed request is retried after 5 minutes. The request URL stays under 7,500 characters (the provider refused a 9,148-character one with HTTP 414).',
      count: '; the page constant is `OUTER_GRID_POINTS` (`src/data/schemas.ts:337`), with edges on the outer box, about 8.5 km apart.',
      fieldsKept: '. In detail: The same point fields as `openmeteo-grid`; wind is not asked for.',
      inThisRepo: ' (the fetcher and the budget); schemas `src/data/schemas.ts`.',
    },
  },
  'station-inventory': {
    whatItIsFor: 'The list of stations the live NWS and IEM requests are driven by (ids, names, positions, elevations, providers), so the page asks only for stations that exist.',
    unitOfRecord: 'One station.',
    fieldNotes:
      'NWS keeps stations in the inner map. IEM keeps stations in the outer box within the outer disc and, outside the inner map, only those with an air temperature at capture time, so river gauges and dead stations stay out. A nonsense elevation (a buoy reports 1.037e+38) becomes null.',
    joinKeys: '`id` is the key the live feeds use; the cross-source key is `canonicalStationKey`.',
    coverage: 'The inner box for NWS; the outer box for IEM.',
    limits: 'A station that exists but is silent shows as unreachable. Key-gated networks are not in it (see "Not available or not used").',
    additions: {
      source:
        ': stations of `state=MN,WI` with `limit=500` from the first, and the networks MN_ASOS, MN_RWIS, MN_DCP, MN_COOP, WI_ASOS, WI_RWIS, WI_DCP and WI_COOP (`network=<network>`) from the second (`scripts/capture-inventory.mjs`).',
      access:
        ". Captured by `scripts/capture-inventory.mjs --date YYYY-MM-DD`, a wrapper over `node scripts/update.mjs --date YYYY-MM-DD --only station-inventory --force --no-bake` (the registry entry `station-inventory`, fetched through the updater's engine with its guard); refreshed every Monday by `.github/workflows/inventory.yml`, which refuses a change that loses more than 20 percent of a network's stations.",
      fieldsKept:
        '. In detail: NWS: `id`, `name`, `lat`, `lon`, `elevM`, `provider`. IEM: `id`, `network`, `name`, `lat`, `lon`. Plus `capturedOn`, `bounds`, `iemBounds` (`InventorySchema`, `src/data/schemas.ts:359`).',
      inThisRepo: '; parsed with `InventorySchema` in `src/data/schemas.ts`.',
    },
  },
};

/** The notes, parsed against the registry's keys at load. */
export const REGISTRY_NOTES = parseRegistryNotes(
  NOTES,
  loadRegistry().sources.map((s) => s.key),
);
