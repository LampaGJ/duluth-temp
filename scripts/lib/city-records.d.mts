/** Types for scripts/lib/city-records.mjs. */
import type { z } from 'zod';

export const CITY_PAGE_SIZE: 1000;

export interface CityRecord {
  CaseId: string;
  CaseNumber: string | null;
  CaseType: string | null;
  CaseStatus: string | null;
  MainParcel: string | null;
  AddressDisplay: string | null;
  Address: { FullAddress: string | null; AddressLine1: string | null; [key: string]: unknown } | null;
  [key: string]: unknown;
}

export type CitySource = 'inspections' | 'permits';
export interface CitySourceSpec {
  filterModule: number;
  criteria: string;
  sortBy: string;
  keywords: string[];
  record: z.ZodType<CityRecord>;
  keep: (type: string) => boolean;
  label: string;
}
export const CITY_SOURCES: Record<CitySource, CitySourceSpec>;

export const CityPageSchema: z.ZodType<{ Result: { EntityResults: { CaseId: string; [key: string]: unknown }[]; TotalPages: number; TotalFound: number } }>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the criteria and the body are free-form JSON of the city's search form, whose shape the script does not model
export function citySearchBody(criteria: Record<string, any>, source: CitySource, keyword: string, pageNumber: number): Record<string, any>;
export function cityRequestText(source: CitySource): string;
export function keepRecord(source: CitySource, rec: { CaseType: string | null }): boolean;
export function parseCityFile(source: CitySource, raw: unknown): CityRecord[];
export function uniqueCaseIds(records: { CaseId: string }[]): number;
export function recordCounts(records: { CaseType: string | null }[]): Record<string, number>;
/** The finish function of the `inspections-city` and `demolition-permits-city` registry sources (the city source is `source.request.citySource`). */
export const finishCityRecords: import('./update/assemble.mjs').FinishFunction;
