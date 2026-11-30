/** Types for scripts/lib/rental-roster.mjs. */
import type { z } from 'zod';

export const ROSTER_BASE_URL: string;
export const ROSTER_PAGE_SIZE: 1000;
export const ROSTER_HEADERS: Record<string, string>;
export const ROSTER_REQUEST_TEXT: string;

export interface RosterRecord {
  CaseId: string;
  CaseType: string | null;
  CaseStatus: string | null;
  IssueDate: string | null;
  MainParcel: string | null;
  AddressDisplay: string | null;
  Address: { FullAddress: string | null; AddressLine1: string | null; [key: string]: unknown } | null;
  CompanyName: string | null;
  HolderCompanyName: string | null;
  [key: string]: unknown;
}
export const RosterRecordSchema: z.ZodType<RosterRecord>;
export const RosterPageSchema: z.ZodType<{ Result: { EntityResults: RosterRecord[]; TotalPages: number; TotalFound: number } }>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the criteria and the body are free-form JSON of the roster's search form, whose shape the script does not model
export function searchBody(criteria: Record<string, any>, pageNumber: number): Record<string, any>;
export function isRental(rec: { CaseType: string | null }): boolean;
export function parseRosterFile(raw: unknown): RosterRecord[];
export function uniqueCaseIds(records: { CaseId: string }[]): number;
/** The finish function of the `rental-licences-city` registry source: the rental licences as one compact JSON array (the pinned text) and their count. */
export const finishRentalLicences: import('./update/assemble.mjs').FinishFunction;
