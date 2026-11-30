/** Types for scripts/lib/property-report.mjs, so the unit test and the bake can import it. */
export interface ReportOwner {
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
/** The liquor part of the report (issue #57): counts, and the licences that were not placed (printed only with the local flag). */
export interface LiquorReport {
  matter: { file: string; date: string };
  licences: number;
  byMethod: { address: number; 'place-name': number; 'matter-address': number };
  ambiguous: number;
  unmatched: number;
  nearestLot: number;
  lots: number;
  places: number;
  councilMatters: number;
  /** `[category, licences, placed]`. */
  perCategory: [string, number, number][];
  notPlaced: { method: string; category: string; trade: string; licensee: string }[];
  /** The placed licences with the evidence: the method, the matching pass, the name used, the named place (for a place-name match) and the lot's address. */
  matched?: { method: string; pass: string; via: string; trade: string; placeName: string; where: string; near: boolean }[];
}
export interface BakeReport {
  basis: string;
  lots: {
    rows: number;
    lots: number;
    pieces: number;
    repeatedLotNumbers: number;
    noGeometry: number;
    homesteadY: number;
    homesteadOther: number;
    disagreeingLots: number;
    disagreeingFields: Record<string, number>;
  };
  owners: ReportOwner[];
  buildings: { records: number; linked: number };
  counts: { rentalLicensed: number; rentalStandIn: number };
  roster: { records: number; dropped: number; counts: Record<string, number> } | null;
  status: {
    perStatus: Record<string, number>;
    demolition: { permit: number; licence: number; rebuiltNotMarked: number; rebuiltBy: Record<string, number> };
    flags: Record<string, number>;
    condemnedOrVacantAlsoLicensed: number;
    sources: Record<string, unknown>;
  } | null;
  /** Null when the bake had no council liquor list; left out by a caller that predates the liquor layer. */
  liquor?: LiquorReport | null;
  changesNote: string;
  recent: { window: { from: string; to: string }; counts: Record<string, number>; kept: number; skipped: Record<string, number> };
  files: { name: string; bytes: number; gzip: number; sha256: string }[];
  useClasses: [string, number][];
  /** The most common licence holder of the owner at this rank; called only when `showOwners` is true. */
  topHolder: (rank: number) => string;
}
export function reportLines(r: BakeReport, options?: { showOwners?: boolean; showPremises?: boolean }): string[];
