import { describe, expect, it } from 'vitest';
import { reportLines, type BakeReport } from '../scripts/lib/property-report.mjs';

// The liquor part of the bake's printed report (issue #57). The log is public, so by default it prints counts only; the business names that were not placed
// (they are public business names, but the log is not the place for a list) appear only with the explicit local flag.

const base = (): BakeReport => ({
  basis: 'roster',
  lots: { rows: 4, lots: 4, pieces: 0, repeatedLotNumbers: 0, noGeometry: 0, homesteadY: 0, homesteadOther: 0, disagreeingLots: 0, disagreeingFields: {} },
  owners: [],
  buildings: { records: 1, linked: 1 },
  counts: { rentalLicensed: 0, rentalStandIn: 0 },
  roster: null,
  status: null,
  changesNote: 'changes: none',
  recent: { window: { from: '2026-09-01', to: '2026-11-30' }, counts: {}, kept: 0, skipped: {} },
  files: [{ name: 'premises.json', bytes: 900, gzip: 300, sha256: 'd'.repeat(64) }],
  useClasses: [],
  topHolder: () => '',
});

const liquor = () => ({
  matter: { file: '99-0001R', date: '2099-06-05' },
  licences: 10,
  byMethod: { address: 2, 'place-name': 5, 'matter-address': 1 },
  ambiguous: 1,
  unmatched: 1,
  nearestLot: 2,
  lots: 7,
  places: 400,
  councilMatters: 62,
  perCategory: [
    ['On Sale Intoxicating', 6, 5],
    ['Off Sale', 4, 3],
  ] as [string, number, number][],
  matched: [{ method: 'place-name', pass: 'tokens', via: 'trade name', trade: 'Alpine Bar', placeName: 'Alpine Bar Tap', where: '1 MAIN ST', near: true }],
  notPlaced: [
    { method: 'ambiguous', category: 'Off Sale', trade: 'Zed Chain Store', licensee: 'Zed Chain LLC' },
    { method: 'unmatched', category: 'On Sale Intoxicating', trade: 'Quiet Corner', licensee: 'Quiet Corner Inc' },
  ],
});

describe('the bake report: liquor licences', () => {
  it('prints counts by method, category and the sources, and no business name, by default', () => {
    const text = reportLines({ ...base(), liquor: liquor() }).join('\n');
    expect(text).toContain('liquor licences 10 (council list 99-0001R, 2099-06-05): placed 8 (address 2, place-name 5, matter-address 1; 2 by the nearest lot), ambiguous 1, unmatched 1');
    expect(text).toContain('lots with a licence 7; named places read 400; council matters read 62');
    expect(text).toContain('liquor per category (placed of licences): On Sale Intoxicating 5 of 6; Off Sale 3 of 4');
    expect(text).toContain('public/property/premises.json: 900 bytes, gzip 300');
    expect(['Zed Chain', 'Quiet Corner'].filter((n) => text.includes(n))).toEqual([]);
  });

  it('lists the licences that were not placed, by trade name, only with the local flag', () => {
    const text = reportLines({ ...base(), liquor: liquor() }, { showPremises: true }).join('\n');
    expect(text).toContain('ambiguous | Off Sale | Zed Chain Store | Zed Chain LLC');
    expect(text).toContain('unmatched | On Sale Intoxicating | Quiet Corner | Quiet Corner Inc');
  });

  it('lists the placed licences with the evidence (method, pass, name used, place, lot address) only with the local flag', () => {
    const on = reportLines({ ...base(), liquor: liquor() }, { showPremises: true }).join('\n');
    expect(on).toContain('place-name | tokens | trade name | Alpine Bar | Alpine Bar Tap | 1 MAIN ST | near');
    expect(reportLines({ ...base(), liquor: liquor() }).join('\n')).not.toContain('Alpine Bar Tap');
  });

  it('says there is no liquor list when the bake had none, and prints nothing else about it', () => {
    const text = reportLines({ ...base(), liquor: null }).join('\n');
    expect(text).toContain('liquor licences: no council list in the cache (nothing was placed)');
  });

  it('leaves the older report untouched for a caller that passes no liquor field', () => {
    const text = reportLines(base()).join('\n');
    expect(text).not.toMatch(/liquor/);
  });
});
