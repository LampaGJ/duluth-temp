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
  changesNote: string;
  recent: { window: { from: string; to: string }; counts: Record<string, number>; kept: number; skipped: Record<string, number> };
  files: { name: string; bytes: number; gzip: number; sha256: string }[];
  useClasses: [string, number][];
  /** The most common licence holder of the owner at this rank; called only when `showOwners` is true. */
  topHolder: (rank: number) => string;
}
export function reportLines(r: BakeReport, options?: { showOwners?: boolean }): string[];
