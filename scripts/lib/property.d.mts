/** Types for scripts/lib/property.mjs, so the unit tests and the typed callers can import it. */
import type { z } from 'zod';

export type Pt = [number, number];

export const PARCELS_LAYER_URL: string;
export const PARCEL_OUT_FIELDS: string[];

export interface ParcelAttributes {
  OBJECTID: number;
  COUNTY_PIN: string | null;
  ANUMBERPRE: string | null;
  ANUMBER: number | null;
  ANUMBERSUF: string | null;
  ST_PRE_DIR: string | null;
  ST_NAME: string | null;
  ST_POS_TYP: string | null;
  ST_POS_DIR: string | null;
  ZIP: number | null;
  OWNER_NAME: string | null;
  TAX_NAME: string | null;
  TAX_ADD_L1: string | null;
  TAX_ADD_L2: string | null;
  TAX_ADD_L3: string | null;
  TAX_ADD_L4: string | null;
  HOMESTEAD: string | null;
  EMV_LAND: number | null;
  EMV_BLDG: number | null;
  EMV_TOTAL: number | null;
  YEAR_BUILT: number | null;
  NUM_UNITS: number | null;
  USECLASS1: string | null;
  SALE_DATE: string | null;
  SALE_VALUE: number | null;
  FIN_SQ_FT: number | null;
}
export interface ParcelRow {
  attributes: ParcelAttributes;
  geometry: { rings: Pt[][] } | null;
}
export const ParcelRowSchema: z.ZodType<ParcelRow>;

export const PARCEL_MIN_ROWS: 50000;
/** The feature ids of an id-only answer, ascending. */
export function parseParcelIdList(text: string): number[];
/** The features of one page, each parsed with the strict row schema, in the order served. */
export function parseParcelPage(text: string, label: string): ParcelRow[];
export function serialiseParcels(rows: readonly ParcelRow[]): string;
/** The finish function of the `county-lots` registry source, with `minRows` as its floor. */
export function makeFinishParcels(options: { minRows: number }): import('./update/assemble.mjs').FinishFunction;
export const finishParcels: import('./update/assemble.mjs').FinishFunction;

export function siteAddress(a: Partial<ParcelAttributes>): string;
export function normaliseName(raw: string | null | undefined): string;
export function normaliseMail(lines: (string | null | undefined)[]): string;
export function normaliseStreetAddress(raw: string | null | undefined): string;

export interface OwnerLot {
  taxName: string | null;
  ownerName: string | null;
  mail: (string | null)[];
  /** 1 for a further map feature of a lot number counted on another row; it joins its owner but adds to no count. */
  piece?: 0 | 1;
}
export interface OwnerGroup {
  key: string;
  name: string;
  aliases: string[];
  mail: string;
  members: number[];
}
export function groupOwners(lots: OwnerLot[]): OwnerGroup[];

export interface RankedOwner {
  name: string;
  aliases: string[];
  mail: string;
  parcels: number;
  units: number;
  value: number;
  rentalParcels: number;
  rentalUnits: number;
  rentalValue: number;
}
export function rankOwners(
  groups: OwnerGroup[],
  lots: { units: number; value: number; rental: number; piece?: 0 | 1 }[],
  basis: 'roster' | 'stand-in',
): { owners: RankedOwner[]; lotOwner: Uint32Array };

export const LOT_RECORD_FIELDS: string[];
export interface LotPieces {
  /** Per row: 0 primary row of its lot number, 1 a further piece of it. */
  piece: Uint8Array;
  /** Per row: the index of its lot's primary row. */
  primaryOf: Uint32Array;
  /** The primary rows' indices, in row order. */
  primaries: Uint32Array;
  /** Per row: the position of its lot's primary row in `primaries`. */
  slotOf: Uint32Array;
  lots: number;
  features: number;
  piecesOfRepeatedLots: number;
  repeatedLotNumbers: number;
}
export function lotPieces(rows: { pin: string; value: number; objectId: number }[]): LotPieces;
export function expandFromPrimaries<T>(pieces: LotPieces, perPrimary: readonly T[]): T[];
export function pieceDisagreements(rows: Record<string, unknown>[], primaryOf: ArrayLike<number>, fields?: string[]): { lots: number; byField: Record<string, number> };
export function copyPrimaryRecords(rows: Record<string, unknown>[], primaryOf: ArrayLike<number>, fields?: string[]): void;

export const RESIDENTIAL_CLASSES: Set<string>;
export function isResidentialClass(useClass: string): boolean;
export function standInRental(lot: { useClass: string; homestead: boolean }): boolean;

export const ACTIVE_STATUSES: Set<string>;
export const LICENCE_UNIT_FLOOR: number[];
export interface Licence {
  id: string;
  pin: string | undefined;
  address: string | undefined;
  type: number;
  status: string;
  issued: string;
  holder: string;
}
export function licenceFields(rec: unknown): Licence;
export function parseRoster(raw: unknown): { licences: Licence[]; dropped: number };
export interface LotLookup {
  byPin: Map<string, number>;
  byAddress: Map<string, number[]>;
}
export function buildLotLookup(lots: { pin?: string; addrKey?: string }[]): LotLookup;
export function locateLot(lookup: LotLookup, rec: { pin?: string | undefined; address?: string | undefined }): { lot: number; how: 'pin' | 'address' | '' };
export interface MatchedLicence extends Licence {
  active: boolean;
}
export function matchLicences(
  lots: { pin: string; addrKey: string }[],
  licences: Licence[],
): { lotLicence: (MatchedLicence | null)[]; counts: { total: number; active: number; activeByPin: number; activeByAddress: number; activeUnmatched: number } };

export const POSITION_QUANTUM: 8;
export function lotBox(rings: number[][][], project: (lon: number, lat: number) => Pt): { cx: number; cy: number; hw: number; hh: number };
export interface LotIndex {
  lots: { rings: number[][][] }[];
  [key: string]: unknown;
}
export function buildLotIndex(lots: { rings: number[][][] }[], cell: number): LotIndex;
export function findLot(index: LotIndex, x: number, y: number): number;
