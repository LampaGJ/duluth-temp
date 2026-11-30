/** Types for scripts/lib/liquor-match.mjs, so the unit tests and the typed callers can import it. */
import type { LiquorLicence } from './liquor-licences.mjs';
import type { Matter } from './liquor-licences.mjs';
import type { Place } from './places.mjs';
import type { LotIndex } from './property.mjs';

export const NEAREST_LOT_METRES: 25;

export function nameTokens(raw: string, options?: { loose?: boolean }): string[];
export function nameKey(raw: string, options?: { loose?: boolean }): string;
export function placeNameKeys(place: Place): string[];

export function addressKey(raw: string): string;
export function looseAddressKey(key: string): string;
export interface AddressIndex {
  strict: Map<string, number[]>;
  loose: Map<string, number[]>;
}
export function buildAddressIndex(entries: readonly { addr: string; lot: number }[]): AddressIndex;
export interface AddressLookup {
  lot: number;
  how: 'exact' | 'loose' | 'shared' | 'none';
}
export function lookupAddress(index: AddressIndex, raw: string): AddressLookup;
export function lotsAtAddress(index: AddressIndex, raw: string): number[];
export function placeAddress(place: Place): string;
export function titleAddress(title: string): string;

export interface PlaceToLotContext {
  /** `buildLotIndex` over every row of the lot table (outlines in grid pixels). */
  index: LotIndex;
  project: (lon: number, lat: number) => [number, number];
  metresPerPixel: number;
  primaryOf: ArrayLike<number>;
  eligible: (primaryRow: number) => boolean;
}
export function placeToLot(place: Place, ctx: PlaceToLotContext): { lot: number; near: boolean } | null;

export type MatchMethod = 'address' | 'place-name' | 'matter-address' | 'ambiguous' | 'unmatched';
export interface PremisesMatch {
  row: number;
  method: MatchMethod;
  /** The lot's primary row in the lot table; -1 unless the method placed the licence. */
  lot: number;
  /** True when the place's point was on no lot and the nearest lot within 25 m was taken. */
  near: boolean;
  place: { type: 'node' | 'way'; id: number } | null;
  pass: 'exact' | 'loose' | 'tokens' | null;
  via: 'trade name' | 'licensee name' | null;
  /** For `ambiguous`: how many places (or lots) it could not choose between. */
  candidates: number;
  matter: { id: number; file: string } | null;
}
export function matchPremises(input: {
  licences: readonly Pick<LiquorLicence, 'category' | 'licensee' | 'tradeName' | 'addressNote' | 'row'>[];
  places: readonly Place[];
  matters: readonly Matter[];
  lookupAddress: (text: string) => AddressLookup;
  /** Every lot that has the address (optional; defaults to the one lot `lookupAddress` finds). */
  lotsAt?: (text: string) => number[];
  placeLot: (place: Place) => { lot: number; near: boolean } | null;
}): PremisesMatch[];
export function councilMatterLots(matters: readonly Pick<Matter, 'title'>[], premises: readonly { tradeName: string; licensee: string; lot: number }[]): number[];
