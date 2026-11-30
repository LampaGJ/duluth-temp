/** Types for scripts/lib/tax-forfeit.mjs. */
import type { z } from 'zod';

export const FORFEIT_LAYER_URL: string;
export const FORFEIT_PAGE_SIZE: 2000;
export const FORFEIT_WHERE: string;
export const FORFEIT_FIELDS: string[];
export const TAX_WHERE: string;
export const TAX_FIELDS: string[];

export function forfeitQuery(offset: number): Record<string, string>;
export function taxQuery(offset: number): Record<string, string>;

export interface ForfeitAttributes {
  PRCL_NBR: string;
  Ownership: 'Tax Forfeit';
}
export interface TaxAttributes {
  PRCL_NBR: string;
  DELINQUENT: string | null;
  PRJ_FORF_YR: number | null;
}
export const ForfeitFeatureSchema: z.ZodType<{ attributes: ForfeitAttributes }>;
export const TaxFeatureSchema: z.ZodType<{ attributes: TaxAttributes }>;
export const FeaturePageSchema: z.ZodType<{ features: unknown[]; exceededTransferLimit?: boolean }>;
export const TaxForfeitFileSchema: z.ZodType<{ forfeited: ForfeitAttributes[]; tax: TaxAttributes[] }>;

export interface ParsedTaxForfeit {
  forfeited: { pin: string }[];
  tax: TaxAttributes[];
}
export function parseTaxForfeitFile(raw: unknown): ParsedTaxForfeit;
export function taxRecords(parsed: ParsedTaxForfeit): { pin: string; delinquent: boolean; projectedYear: number }[];

export const MIN_FORFEITED: 500;
export function parseTaxPage<T extends object>(text: string, schema: z.ZodType<{ attributes: T }>, label: string): { attributes: T[]; count: number; more: boolean };
export function serialiseTaxForfeit(file: { forfeited: ForfeitAttributes[]; tax: TaxAttributes[] }): string;
/** The finish function of the `tax-forfeit-county` registry source, with `minForfeited` as its floor. */
export function makeFinishTaxForfeit(options: { minForfeited: number }): import('./update/assemble.mjs').FinishFunction;
export const finishTaxForfeit: import('./update/assemble.mjs').FinishFunction;
