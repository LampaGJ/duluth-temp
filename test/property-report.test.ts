import { describe, expect, it } from 'vitest';
import { reportLines, type BakeReport } from '../scripts/lib/property-report.mjs';

// The bake's printed report. The bake now runs in a public CI job, so its log is public: by default it prints counts, sizes and hashes only. The two
// named lists (the largest owners, the owners that merged the most spellings) appear only with the explicit local flag. Made-up names only.

const owner = (name: string, mail: string, aliases: string[], n: number) => ({ name, aliases, mail, parcels: n, units: n, value: n * 1000, rentalParcels: n, rentalUnits: n, rentalValue: n * 1000 });
const OWNERS = [
  owner('ZEBRA HOLDINGS LLC', '999 SECRET RD DULUTH MN 55800', ['ZEBRA HOLDINGS LLC', 'ZEBRA HLDGS', 'ZEBRA HOLDINGS L L C'], 12),
  owner('QUINCE PROPERTIES INC', 'PO BOX 4242 NOWHERE MN', ['QUINCE PROPERTIES INC'], 4),
];
const NAMES = ['ZEBRA', 'QUINCE', '999 SECRET', 'PO BOX 4242', 'MANAGER ZED'];

const report = (): BakeReport => ({
  basis: 'roster',
  lots: { rows: 40, lots: 36, pieces: 4, repeatedLotNumbers: 3, noGeometry: 0, homesteadY: 10, homesteadOther: 1, disagreeingLots: 2, disagreeingFields: { saleValue: 2 } },
  owners: OWNERS,
  buildings: { records: 50, linked: 45 },
  counts: { rentalLicensed: 5, rentalStandIn: 6 },
  roster: { records: 20, dropped: 1, counts: { total: 20, active: 18, activeByPin: 17, activeByAddress: 1, activeUnmatched: 0 } },
  status: {
    perStatus: { demolished: 1, condemned: 2, vacant: 3, 'county-held': 0, rental: 5, homestead: 10, unknown: 15 },
    demolition: { permit: 1, licence: 0, rebuiltNotMarked: 2, rebuiltBy: { built: 1, rental: 1, homestead: 0, standing: 0 } },
    flags: { delinquent: 1, projectedForfeit: 0, olderDemolition: 2, condemnationClosed: 1 },
    condemnedOrVacantAlsoLicensed: 0,
    sources: { inspections: { read: 5 } },
  },
  changesNote: 'changes: no earlier bake to compare with: no comparison, nothing appended',
  recent: { window: { from: '2026-09-01', to: '2026-11-30' }, counts: { placard: 1 }, kept: 1, skipped: { noDate: 0 } },
  files: [
    { name: 'parcels.json', bytes: 100, gzip: 60, sha256: 'a'.repeat(64) },
    { name: 'parcels-table.json', bytes: 1000, gzip: 300, sha256: 'b'.repeat(64) },
  ],
  useClasses: [
    ['Residential 1 unit', 30],
    ['Not classified', 6],
  ],
  topHolder: () => 'MANAGER ZED (3)',
});

describe('the bake report', () => {
  it('prints no owner name, mailing address, spelling or licence holder by default', () => {
    const text = reportLines(report(), { showOwners: false }).join('\n');
    expect(NAMES.filter((n) => text.includes(n))).toEqual([]);
  });
  it('prints no named list when the options are left out', () => {
    const text = reportLines(report()).join('\n');
    expect(NAMES.filter((n) => text.includes(n))).toEqual([]);
  });
  it('prints the counts: rows, lots, pieces, owners, matches, statuses, buildings and the files with their sizes and hashes', () => {
    const text = reportLines(report()).join('\n');
    expect(text).toContain('rows 40, lots 36 (distinct lot numbers), pieces 4');
    expect(text).toContain('owners 2');
    expect(text).toContain('rental licensed 5, stand-in 6');
    expect(text).toContain('condemned 2');
    expect(text).toContain('buildings 50; linked to a lot 45');
    expect(text).toContain(`public/property/parcels-table.json: 1000 bytes, gzip 300, sha256 ${'b'.repeat(64)}`);
    expect(text).toContain('Residential 1 unit=30');
  });
  it('says how many lots had pieces that disagree, by field name only', () => {
    expect(reportLines(report()).join('\n')).toContain('lots whose pieces disagree 2 {"saleValue":2}');
  });
  it('prints the two named lists only with the explicit flag', () => {
    const text = reportLines(report(), { showOwners: true }).join('\n');
    expect(NAMES.every((n) => text.includes(n))).toBe(true);
    expect(text).toContain('the 15 largest owners');
    expect(text).toContain('the owners that merged the most spellings');
  });
  it('does not call the licence-holder lookup when the flag is off', () => {
    let calls = 0;
    const r = {
      ...report(),
      topHolder: () => {
        calls++;
        return 'x';
      },
    };
    reportLines(r, { showOwners: false });
    expect(calls).toBe(0);
  });
});
