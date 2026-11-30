// The City of Duluth inspection and permit searches, as the city's licence and permit portal (Tyler EnerGov self service) answers them: the request body,
// the answer's schema and the client-side keep rule. Shared by scripts/capture-inspections.mjs, scripts/capture-demolition-permits.mjs and their tests.
// The portal and its headers are the ones the rental roster uses (scripts/lib/rental-roster.mjs). No clock, no Math.random, no I/O.
//
// The portal's type filter does not work, only the keyword does. So each source is read by a list of keywords, 1,000 a page (the page the portal's own export
// uses; the first capture used 500), the answers are de-duplicated
// by CaseId, and the records whose CaseType is one the status rule reads are kept here (`keepRecord`). The request body is the blank search model the
// portal returns from GET /energov/search/criteria with the keyword, the module and the paging set, and every type and status filter set to "none".
import { z } from 'zod';

export const CITY_PAGE_SIZE = 1000;

const Str = z.string().nullable();

/** The nine inspection types the status rule reads (scripts/lib/property-status.mjs). */
const INSPECTION_TYPES = new Set([
  'LS Condemnation Inspection',
  'LS Check Occupancy',
  'LS Condemnation Reinspection',
  'LS Vacant Building',
  'CS Demo Process Inspection',
  'LS Dilapidated Bldg',
  'LS Dilapidated Bldg Reinspection',
  'LS Board Up Reinspection',
  'LS Placard',
]);

const Address = z.looseObject({ FullAddress: Str, AddressLine1: Str }).nullable();
/**
 * One inspection record of the city's permit and inspection portal.
 *
 * @displayName City inspection record
 * @strategicPurpose The property status reads a placard or an open vacant-building result from these records, so a record without its key must fail the capture and not be skipped.
 * @tacticalObjective Requires `CaseId` and reads `CaseNumber`, `CaseType`, `CaseStatus`, `RequestDate`, `ScheduleDate`, `MainParcel`, `AddressDisplay` and `Address`; the portal's other keys are kept as they came.
 */
const InspectionRecord = z.looseObject({
  CaseId: z.string().min(1),
  CaseNumber: Str,
  CaseType: Str,
  CaseStatus: Str,
  RequestDate: Str,
  ScheduleDate: Str,
  MainParcel: Str,
  AddressDisplay: Str,
  Address,
});
/**
 * One wrecking or demolition permit record of the city's permit portal.
 *
 * @displayName City wrecking permit record
 * @strategicPurpose The property status marks a lot demolished only from a finished whole-building permit, so the fields that say what the permit is and how it ended must be present and checked.
 * @tacticalObjective Requires `CaseId` and reads `CaseNumber`, `CaseType`, `CaseStatus`, `ApplyDate`, `IssueDate`, `FinalDate`, `MainParcel`, `AddressDisplay` and `Address`; the portal's other keys are kept as they came.
 */
const PermitRecord = z.looseObject({
  CaseId: z.string().min(1),
  CaseNumber: Str,
  CaseType: Str,
  CaseStatus: Str,
  ApplyDate: Str,
  IssueDate: Str,
  FinalDate: Str,
  MainParcel: Str,
  AddressDisplay: Str,
  Address,
});

/**
 * The two sources. `filterModule` and `criteria` pick the portal's module and the block of the search model that carries its paging; `sortBy` is the
 * portal's own sort key for that module; `keywords` are read one after the other; `keep` is the client-side rule (the type filter is ignored by the server).
 */
export const CITY_SOURCES = {
  inspections: {
    filterModule: 4,
    criteria: 'InspectionCriteria',
    sortBy: 'InspectionNumber.keyword',
    keywords: ['condemnation', 'vacant', 'placard', 'secured', 'occupancy', 'demo', 'dilapidated', 'board'],
    record: InspectionRecord,
    keep: (type) => INSPECTION_TYPES.has(type),
    label: 'inspection',
  },
  permits: {
    filterModule: 2,
    criteria: 'PermitCriteria',
    sortBy: 'PermitNumber.keyword',
    keywords: ['wrecking', 'demolition'],
    record: PermitRecord,
    keep: (type) => /wrecking|demolish|demolition/i.test(type),
    label: 'permit',
  },
};

/**
 * One page of the portal's answer, for either source (each record keeps the keys it came with).
 *
 * @displayName City portal search page
 * @strategicPurpose The capture walks the portal page by page, and a page with no record list or no page count must stop the walk instead of looking like the last page.
 * @tacticalObjective Checks the envelope `Result.EntityResults` (each record needs a `CaseId`), `Result.TotalPages` and `Result.TotalFound`; the records are checked one by one with the source's own record schema.
 */
export const CityPageSchema = z.object({
  Result: z.object({
    EntityResults: z.array(z.looseObject({ CaseId: z.string().min(1) })),
    TotalPages: z.int().min(0),
    TotalFound: z.int().min(0),
  }),
});

/**
 * The search body for one keyword and one page: the blank model the portal returned, with SearchModule 1, the source's FilterModule, the keyword, and
 * the paging (in the model's criteria block and at the top). Every criteria key ending in TypeId or StatusId is set to "none". The model is not changed.
 */
export function citySearchBody(criteria, source, keyword, pageNumber) {
  const s = CITY_SOURCES[source];
  const body = structuredClone(criteria);
  body.Keyword = keyword;
  body.SearchModule = 1;
  body.FilterModule = s.filterModule;
  const block = body[s.criteria];
  for (const k of Object.keys(block)) if (k.endsWith('TypeId') || k.endsWith('StatusId')) block[k] = 'none';
  for (const target of [body, block]) {
    target.SortBy = s.sortBy;
    target.SortAscending = true;
    target.PageSize = CITY_PAGE_SIZE;
    target.PageNumber = pageNumber;
  }
  return body;
}

/** What the request says, in words, for the manifest. */
export function cityRequestText(source) {
  const s = CITY_SOURCES[source];
  return (
    `GET /energov/search/criteria for the blank search model, then POST /energov/search/search with SearchModule 1, FilterModule ${s.filterModule} (${s.label}s), ` +
    `the keywords ${s.keywords.join(', ')} one after the other, PageSize ${CITY_PAGE_SIZE}, SortBy ${s.sortBy} ascending, PageNumber 1..TotalPages (also inside ${s.criteria}), ` +
    `every type and status filter set to "none"; the server ignores the type filter, so the answers are de-duplicated by CaseId and the records whose CaseType the status rule reads are kept client-side`
  );
}

/** True for a record the status rule reads: the inspection's CaseType is one of the nine, or the permit's names a wrecking or demolition. */
export const keepRecord = (source, rec) => typeof rec.CaseType === 'string' && CITY_SOURCES[source].keep(rec.CaseType);

/** Parse a captured file's JSON (an array of portal records); throws, naming the first record that does not fit. */
export function parseCityFile(source, raw) {
  const parsed = z.array(CITY_SOURCES[source].record).safeParse(raw);
  if (!parsed.success) throw new Error(`the ${CITY_SOURCES[source].label} records do not fit their schema (a record does not fit):\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** The number of distinct CaseIds in a list of records. */
export const uniqueCaseIds = (records) => new Set(records.map((r) => r.CaseId)).size;

// ---- the capture's pure steps (scripts/capture-inspections.mjs and scripts/capture-demolition-permits.mjs, now wrappers over the updater; `finishCityRecords` is the registry's assembly) ----

/**
 * The registry's `finish` for `inspections-city` and `demolition-permits-city` (which of the two is `source.request.citySource`): it takes the answers of the
 * plan in order (the criteria, then every keyword's pages), parses each page with `CityPageSchema` (the records are loose on purpose: only `CaseId` is
 * required at this step), checks that each keyword's records equal the total the portal reported, de-duplicates by CaseId in the order first seen, keeps the
 * records of the source's types and parses those with the source's own record schema, then writes them as one compact JSON array: the bytes the capture
 * script wrote. The plan has already stopped on a page that is missing, a keyword that is too broad and a total that changed between pages.
 */
export function finishCityRecords(answers, { source }) {
  const { keywords, citySource } = source.request;
  const byId = new Map();
  let at = 1;
  for (const keyword of keywords) {
    let read = 0;
    let totalPages = 1;
    for (let page = 1; page <= totalPages; page++) {
      const label = `keyword "${keyword}" page ${page}`;
      const text = answers[at++];
      if (text === undefined) throw new Error(`${label} is missing from the answers`);
      let raw;
      try {
        raw = JSON.parse(text);
      } catch (err) {
        throw new Error(`${label} is not JSON (${err instanceof Error ? err.message : String(err)})`);
      }
      const parsed = CityPageSchema.safeParse(raw);
      if (!parsed.success) throw new Error(`${label} does not fit the portal's answer:\n${z.prettifyError(parsed.error)}`);
      const { EntityResults, TotalPages, TotalFound } = parsed.data.Result;
      totalPages = TotalPages;
      read += EntityResults.length;
      for (const r of EntityResults) if (!byId.has(r.CaseId)) byId.set(r.CaseId, r);
      if (page === totalPages && read !== TotalFound) throw new Error(`keyword "${keyword}" returned ${read} records, the portal reports ${TotalFound} found`);
      if (EntityResults.length === 0) break;
    }
  }
  if (at !== answers.length) throw new Error(`${answers.length - at} answers are left over after the last page of the last keyword`);
  const rows = parseCityFile(
    citySource,
    [...byId.values()].filter((r) => keepRecord(citySource, r)),
  );
  if (rows.length === 0) throw new Error('no record of a kept type came back');
  return { text: JSON.stringify(rows), records: rows.length };
}

/** Records per CaseType, the types in code-unit order (the manifest pins this, so the order is fixed). */
export function recordCounts(records) {
  const tally = new Map();
  for (const r of records) tally.set(r.CaseType ?? '', (tally.get(r.CaseType ?? '') ?? 0) + 1);
  return Object.fromEntries([...tally.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
}
