/** Types for scripts/lib/property-status.mjs, so the unit tests and the typed callers can import it. */

export type StatusName = 'demolished' | 'condemned' | 'vacant' | 'county-held' | 'rental' | 'homestead' | 'unknown';
export const STATUSES: readonly StatusName[];
export const FLAG_DELINQUENT: 1;
export const FLAG_PROJECTED_FORFEIT: 2;
export const FLAG_OLDER_DEMOLITION: 4;
export const FLAG_CONDEMNATION_CLOSED: 8;

export interface Inspection {
  id: string;
  number: string;
  type: string;
  status: string;
  requestDate: string;
  scheduleDate: string;
  pin?: string | undefined;
  address?: string | undefined;
}
export interface Permit {
  id: string;
  number: string;
  type: string;
  status: string;
  year: number;
  pin?: string | undefined;
  address?: string | undefined;
}
export interface StatusLicence {
  id: string;
  status: string;
  issued: string;
}
export function inspectionFields(rec: unknown): Inspection;
export function permitFields(rec: unknown): Permit;
export function isDemolitionPermit(p: { type: string; status: string }): boolean;
export function latestRecord<T extends { scheduleDate: string; requestDate: string; number: string }>(records: T[]): T | undefined;

export interface StatusFacts {
  yearBuilt: number;
  emvBldg: number;
  referenceYear: number;
  homestead: boolean;
  rentalActive: boolean;
  countyHeld: boolean;
  delinquent: boolean;
  forfeitYear: number;
  inspections: Pick<Inspection, 'id' | 'number' | 'type' | 'status' | 'requestDate' | 'scheduleDate'>[];
  permits: Pick<Permit, 'id' | 'number' | 'type' | 'status' | 'year'>[];
  licences: StatusLicence[];
}
export interface StatusVerdict {
  status: StatusName;
  index: number;
  year: number;
  note: string;
  flags: number;
  forfeitYear: number;
  branch: 'demolished-permit' | 'demolished-licence' | 'condemned' | 'vacant-inspection' | 'vacant-licence' | 'county-held' | 'rental' | 'homestead' | 'unknown';
  rebuilt: 'built' | 'rental' | 'homestead' | 'standing' | null;
}
export function decideStatus(facts: StatusFacts): StatusVerdict;

export interface PlaceCounts {
  read: number;
  byPin: number;
  byAddress: number;
  unmatched: number;
  noLotNumber: number;
}
export function placeRecords<T extends { pin?: string | undefined; address?: string | undefined }>(
  lots: { pin?: string; addrKey?: string }[],
  records: T[],
): { byLot: Map<number, T[]>; counts: PlaceCounts };

export interface TaxEntry {
  countyHeld: boolean;
  delinquent: boolean;
  forfeitYear: number;
}
export function buildForfeitMap(
  lotPins: string[],
  forfeited: { pin: string }[],
  tax: { pin: string; delinquent: boolean; projectedYear: number }[],
): { map: Map<string, TaxEntry>; counts: { forfeited: { read: number; matched: number }; tax: { read: number; matched: number } } };

export interface StatusLot {
  pin: string;
  addrKey: string;
  yearBuilt: number;
  emvBldg: number;
  homestead: boolean;
  rentalActive: boolean;
}
export interface StatusAssignment {
  lots: StatusVerdict[];
  perStatus: Record<StatusName, number>;
  demolition: { permit: number; licence: number; rebuiltNotMarked: number; rebuiltBy: { built: number; rental: number; homestead: number; standing: number } };
  flags: { delinquent: number; projectedForfeit: number; olderDemolition: number; condemnationClosed: number };
  condemnedOrVacantAlsoLicensed: number;
  sources: { inspections: PlaceCounts; permits: PlaceCounts; licences: PlaceCounts };
}
export function assignStatuses(input: {
  lots: StatusLot[];
  inspections: Inspection[];
  permits: Permit[];
  licences: { id: string; pin: string | undefined; address: string | undefined; status: string; issued: string }[];
  forfeit: Map<string, TaxEntry>;
  referenceYear: number;
}): StatusAssignment;
