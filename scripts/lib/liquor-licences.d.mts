/** Types for scripts/lib/liquor-licences.mjs, so the unit tests and the typed callers can import it. */
import type { z } from 'zod';

export const LEGISTAR_BASE: string;
export const LEGISTAR_FILE_HOST: string;
export const MATTERS_SINCE: string;
export const MATTER_FIELDS: readonly string[];
export const ATTACHMENT_FIELDS: readonly string[];
export const MATTERS_LIMIT: number;
export const LIQUOR_FORMAT: 'duluth-liquor-licences';

export function renewalSearchUrl(): string;
export function attachmentsUrl(matterId: number): string;
export function mattersSinceUrl(): string;
export function normaliseTitle(s: string): string;

/** A council matter as the cache keeps it. */
export interface Matter {
  id: number;
  file: string;
  /** The day the matter was introduced, YYYY-MM-DD. */
  date: string;
  /** The title on one line. */
  title: string;
  type: string;
  status: string;
}
export const MatterSchema: z.ZodType<Matter>;
export function parseMatters(text: string): Matter[];
export function pickRenewalMatter(matters: readonly Matter[]): Matter | null;

export interface Attachment {
  id: number;
  name: string;
  url: string;
}
export function parseAttachments(text: string): Attachment[];
export function pickWorkbook(attachments: readonly Attachment[]): Attachment | null;

export function readZip(bytes: Uint8Array, options?: { maxEntryBytes?: number }): Map<string, Uint8Array>;
export interface SheetRow {
  row: number;
  cells: Record<string, string>;
}
export function sheetRows(bytes: Uint8Array): SheetRow[];

export interface LiquorLicence {
  category: string;
  licensee: string;
  /** The trade name (the sheet's DBA column); '' when the row has none. */
  tradeName: string;
  /** The sheet's address column; '' when the row has none. Some are a full street address, some only a street name or a district. */
  addressNote: string;
  /** The row of the sheet it was read from. */
  row: number;
}
export function licencesFromRows(rows: readonly SheetRow[]): { licences: LiquorLicence[]; categories: string[] };
export function parseWorkbook(bytes: Uint8Array): { licences: LiquorLicence[]; categories: string[] };

export interface LiquorFile {
  format: 'duluth-liquor-licences';
  version: 1;
  matter: { id: number; file: string; date: string; title: string };
  attachment: { id: number; name: string };
  categories: string[];
  licences: LiquorLicence[];
  mattersSince: string;
  matters: Matter[];
}
export const LiquorFileSchema: z.ZodType<LiquorFile>;
export function serialiseLiquorFile(file: LiquorFile): string;
export function parseLiquorFile(text: string): LiquorFile;

export const MIN_LICENCES: 50;
/** The chain of a liquor plan's answers: the renewal matter and its workbook attachment, and where the workbook's and the liquor matters' answers are. */
export function readRenewalChain(answers: readonly string[], maxTried: number): { matter: Matter; attachment: Attachment; workbookAt: number; mattersAt: number };
/** The finish function of the `liquor-council-list` registry source, with `minLicences` as its floor. */
export function makeFinishLiquor(options: { minLicences: number }): import('./update/assemble.mjs').FinishFunction;
export const finishLiquor: import('./update/assemble.mjs').FinishFunction;
