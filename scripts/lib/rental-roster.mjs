// The City of Duluth rental licence roster, as the city's licence portal (Tyler EnerGov self service) returns it: the request body, the answer's schema
// and the client-side filter. Shared by scripts/capture-rental-licences.mjs and its tests. No clock, no Math.random, no I/O.
//
// The portal's search takes a "blank search model" from GET /energov/search/criteria and a POST of that model to /energov/search/search with
// `SearchModule: 1` (licences), `FilterModule: 10`, 500 a page. The server ignores the licence-type filter, so every licence is read and the rental ones
// (CaseType starting with "Rental License") are kept here. The first-party field names of the portal are used as they are.
import { z } from 'zod';

export const ROSTER_BASE_URL = 'https://eplace.duluthmn.gov/energov_prod/selfservice/api';
export const ROSTER_PAGE_SIZE = 500;
/** The headers the portal's own page sends (the tenant is Duluth's production tenant). */
export const ROSTER_HEADERS = {
  tenantId: '1',
  tenantName: 'DuluthMN_PROD',
  'Tyler-TenantUrl': 'DuluthMN_PROD',
  'Tyler-Tenant-Culture': 'en-US',
  'Content-Type': 'application/json;charset=UTF-8',
};
/** What the request says, in words, for the manifest. */
export const ROSTER_REQUEST_TEXT =
  'GET /energov/search/criteria for the blank search model, then POST /energov/search/search with Keyword "", SearchModule 1, FilterModule 10, PageSize 500, SortBy LicenseNumber.keyword ascending, PageNumber 1..TotalPages (also inside LicenseCriteria), the licence type, class, status, company type and business type filters set to "none"; the server ignores the type filter, so the rental licences (CaseType starting with "Rental License") are kept client-side';

const Str = z.string().nullable();

/**
 * One licence record: the keys the property bake reads are required; the portal's other keys are kept as they came (the record is written unchanged).
 *
 * @displayName City rental licence record
 * @strategicPurpose The rental mark on the map comes from this roster, so a record that lacks the keys the bake reads must fail the capture and not become a lot with no licence.
 * @tacticalObjective Requires `CaseId` and reads `CaseType`, `CaseStatus`, `IssueDate`, `MainParcel`, `AddressDisplay`, `Address` and the company names of the holder; the portal's other keys are kept unchanged.
 */
export const RosterRecordSchema = z.looseObject({
  CaseId: z.string().min(1),
  CaseType: Str,
  CaseStatus: Str,
  IssueDate: Str,
  MainParcel: Str,
  AddressDisplay: Str,
  Address: z.looseObject({ FullAddress: Str, AddressLine1: Str }).nullable(),
  CompanyName: Str,
  HolderCompanyName: Str,
});

/**
 * One page of the portal's answer.
 *
 * @displayName City rental licence search page
 * @strategicPurpose The capture pages through the roster, and a page with no record list or no page count must stop the walk so a short roster is never mistaken for the whole one.
 * @tacticalObjective Checks `Result.EntityResults` (each record with the roster record schema), `Result.TotalPages` and `Result.TotalFound`.
 */
export const RosterPageSchema = z.object({
  Result: z.object({
    EntityResults: z.array(RosterRecordSchema),
    TotalPages: z.int().min(0),
    TotalFound: z.int().min(0),
  }),
});

/** The search body for page `pageNumber`: the criteria model the portal returned, with the fields the probe found necessary set. */
export function searchBody(criteria, pageNumber) {
  const body = structuredClone(criteria);
  body.Keyword = '';
  body.SearchModule = 1;
  body.FilterModule = 10;
  const lc = body.LicenseCriteria;
  for (const k of ['LicenseTypeId', 'LicenseClassId', 'LicenseStatusId', 'CompanyTypeId', 'BusinessTypeId']) lc[k] = 'none';
  for (const target of [body, lc]) {
    target.SortBy = 'LicenseNumber.keyword';
    target.SortAscending = true;
    target.PageSize = ROSTER_PAGE_SIZE;
    target.PageNumber = pageNumber;
  }
  return body;
}

/** True for a rental licence record. */
export const isRental = (rec) => typeof rec.CaseType === 'string' && rec.CaseType.startsWith('Rental License');

/** Parse the roster file's JSON (an array of licence records) with the strict-enough schema; throws, naming the first bad record, when one does not fit. */
export function parseRosterFile(raw) {
  const parsed = z.array(RosterRecordSchema).safeParse(raw);
  if (!parsed.success) throw new Error(`the rental roster does not fit its schema:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** The number of distinct CaseIds in a list of records. */
export const uniqueCaseIds = (records) => new Set(records.map((r) => r.CaseId)).size;
