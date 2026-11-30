import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { NO_PARCEL, RENTAL_LICENSED, RENTAL_STAND_IN, parcelAt, parseParcelTable, parseParcelsJson, type ParcelTable, type ParcelsJson } from '../src/property/contract';
import { PROPERTY_CACHE_MAX_AGE_DAYS, expiresOn } from '../scripts/lib/cache-policy.mjs';
import { parseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';

// The three derived files of scripts/build-property.mjs, read the way the page reads them (the contract's own schemas). They are a git-ignored local
// cache of public records (.gitignore), built by `npm run refresh:property`: a clean checkout and CI do not have them, and then this suite is skipped
// under a title that says so. Where they exist it runs in full.

const root = join(__dirname, '..');
const CACHE_FILES = ['public/property/parcels.json', 'public/property/parcels-table.json', 'public/property/building-parcels.bin'];
const cachePresent = CACHE_FILES.every((f) => existsSync(join(root, f)));
const title = cachePresent
  ? 'the local property cache (the derived files of the bake)'
  : 'the local property cache is not built here, so its checks are skipped (run npm run refresh:property to build it)';

const bytesOf = (rel: string) => readFileSync(join(root, rel));
const textOf = (rel: string) => readFileSync(join(root, rel), 'utf8');
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe.skipIf(!cachePresent)(title, () => {
  let tableBytes: Uint8Array;
  let linkBytes: Uint8Array;
  let sidecar: ParcelsJson;
  let table: ParcelTable;
  let buildingsSidecar: { grid: unknown; counts: { total: number } };

  beforeAll(() => {
    tableBytes = bytesOf('public/property/parcels-table.json');
    linkBytes = bytesOf('public/property/building-parcels.bin');
    sidecar = parseParcelsJson(JSON.parse(textOf('public/property/parcels.json')));
    table = parseParcelTable(JSON.parse(textOf('public/property/parcels-table.json')));
    buildingsSidecar = JSON.parse(textOf('public/terrain/duluth-buildings.json'));
  });

  it('match the names, sizes and sha256 the sidecar records', () => {
    expect(sidecar.table.file).toBe('parcels-table.json');
    expect(sidecar.table.bytes).toBe(tableBytes.length);
    expect(sidecar.table.sha256).toBe(sha(tableBytes));
    expect(sidecar.buildings.file).toBe('building-parcels.bin');
    expect(sidecar.buildings.bytes).toBe(linkBytes.length);
    expect(sidecar.buildings.sha256).toBe(sha(linkBytes));
  });

  it('are cut for the grid the buildings are cut for', () => {
    expect(sidecar.grid).toEqual(buildingsSidecar.grid);
  });

  it('hold a table whose columns all have one entry per lot', () => {
    const n = table.pin.length;
    const wrong = Object.entries(table).filter(([k, v]) => Array.isArray(v) && !['useClasses', 'owners', 'licStatuses', 'statuses', 'liquorCategories'].includes(k) && v.length !== n);
    expect(wrong.map(([k]) => k)).toEqual([]);
    expect(sidecar.counts.parcels).toBe(n);
    expect(sidecar.counts.owners).toBe(table.owners.length);
  });

  it('hold 4 bytes per building record, each an index below the lot count or NO_PARCEL', () => {
    expect(linkBytes.length).toBe(buildingsSidecar.counts.total * 4);
    expect(sidecar.counts.buildings).toBe(buildingsSidecar.counts.total);
    const view = new DataView(linkBytes.buffer, linkBytes.byteOffset, linkBytes.byteLength);
    let bad = 0;
    let linked = 0;
    for (let i = 0; i < linkBytes.length / 4; i++) {
      const v = view.getUint32(i * 4, true);
      if (v === NO_PARCEL) continue;
      linked++;
      if (v >= table.pin.length) bad++;
    }
    expect(bad).toBe(0);
    expect(linked).toBe(sidecar.counts.buildingsLinked);
    expect(linked).toBeGreaterThan(0);
  });

  // One lot number can be several map features (rows). Every count and total is over lots: the primary row of each lot number (`piece` 0).
  const lotRows = () => table.pin.map((_, i) => i).filter((i) => table.piece?.[i] !== 1);

  it('have one primary row per distinct lot number, the pieces carrying the lot record, and the sidecar counting lots, features and pieces', () => {
    const piece = table.piece;
    expect(piece).toBeDefined();
    if (piece === undefined) return;
    const primaryOfPin = new Map<string, number>();
    let twoPrimaries = 0;
    let noPrimary = 0;
    table.pin.forEach((pin, i) => {
      if (piece[i] !== 0 || pin === '') return;
      if (primaryOfPin.has(pin)) twoPrimaries++;
      primaryOfPin.set(pin, i);
    });
    // Every piece names a lot number that has a primary row, and shares its owner, values, mark and use class (the pieces keep the lot's full record).
    let differing = 0;
    let largerThanPrimary = 0;
    table.pin.forEach((pin, i) => {
      if (piece[i] !== 1) return;
      const p = primaryOfPin.get(pin);
      if (p === undefined) {
        noPrimary++;
        return;
      }
      if ((table.emvTotal[i] as number) > (table.emvTotal[p] as number)) largerThanPrimary++;
      for (const col of ['owner', 'emvTotal', 'emvLand', 'emvBldg', 'yearBuilt', 'units', 'useClass', 'homestead', 'saleYear', 'saleValue', 'finSqFt', 'rental', 'addr'] as const)
        if (table[col][i] !== table[col][p]) differing++;
      for (const col of ['licType', 'licStatus', 'licHolder', 'status', 'statusDate', 'statusNote', 'flags', 'forfeitYear'] as const)
        if (table[col] !== undefined && table[col][i] !== table[col][p]) differing++;
    });
    expect([twoPrimaries, noPrimary, differing, largerThanPrimary]).toEqual([0, 0, 0, 0]);
    expect(new Set(table.pin.filter((p) => p !== '')).size + table.pin.filter((p) => p === '').length).toBe(lotRows().length);
    expect(sidecar.counts.lots).toBe(lotRows().length);
    expect(sidecar.counts.features).toBe(table.pin.length);
    expect(sidecar.counts.piecesOfRepeatedLots).toBe(table.pin.length - lotRows().length);
  });

  it('count the rental marks the sidecar says, over lots', () => {
    const rows = lotRows();
    expect(rows.filter((i) => table.rental[i] === RENTAL_LICENSED).length).toBe(sidecar.counts.rentalLicensed);
    expect(rows.filter((i) => table.rental[i] === RENTAL_STAND_IN).length).toBe(sidecar.counts.rentalStandIn);
  });

  it('sort the owners by rental lots, rental units, then value, largest first, and total every lot once', () => {
    let outOfOrder = 0;
    let parcels = 0;
    for (let i = 0; i < table.owners.length; i++) {
      const o = table.owners[i]!;
      parcels += o.parcels;
      const p = table.owners[i - 1];
      if (p && (o.rentalParcels > p.rentalParcels || (o.rentalParcels === p.rentalParcels && (o.rentalUnits > p.rentalUnits || (o.rentalUnits === p.rentalUnits && o.value > p.value))))) outOfOrder++;
    }
    expect(outOfOrder).toBe(0);
    // Each owner's `parcels` counts lots (distinct lot numbers), so the owners together hold the lots, not the map pieces.
    expect(parcels).toBe(lotRows().length);
  });

  it('give an owner the display name among its spellings', () => {
    let missing = 0;
    for (const o of table.owners) if (!o.aliases.includes(o.name)) missing++;
    expect(missing).toBe(0);
  });

  it('read a lot out of the table by index, and an index past the end as null', () => {
    const lot = parcelAt(table, 0);
    expect(lot?.pin).toBe(table.pin[0]);
    expect(parcelAt(table, table.pin.length)).toBeNull();
  });

  it('carry the licence columns on a roster basis, a licensed lot having a licence type and a status', () => {
    if (sidecar.rentalBasis !== 'roster') return;
    expect(table.licType).toBeDefined();
    let licensedWithoutLicence = 0;
    for (let i = 0; i < table.pin.length; i++) if (table.rental[i] === RENTAL_LICENSED && ((table.licType?.[i] ?? 0) === 0 || (table.licStatus?.[i] ?? 0) === 0)) licensedWithoutLicence++;
    expect(licensedWithoutLicence).toBe(0);
    expect(sidecar.counts.licencesActive).toBeGreaterThanOrEqual(sidecar.counts.rentalLicensed);
    expect((sidecar.counts.licencesMatchedByPin ?? 0) + (sidecar.counts.licencesMatchedByAddress ?? 0) + (sidecar.counts.licencesUnmatched ?? 0)).toBe(sidecar.counts.licencesActive);
  });

  it('record the capture the bake read, and say the Wisconsin side is not covered', () => {
    const manifest = parseInputsManifest(textOf('data/raw/parcels-inputs.json'), 'data/raw/parcels-inputs.json', 'duluth-parcels-inputs');
    expect(sidecar.inputs?.[manifest.file]).toBe(manifest.sha256);
    expect(sidecar.capturedOn).toBe(manifest.capturedOn);
    expect(sidecar.credits.some((c) => c.includes('Superior'))).toBe(true);
  });

  it('say they are a cache: the policy interval, and for each source the manifest capture date and the day it stops being fresh', () => {
    const lots = parseInputsManifest(textOf('data/raw/parcels-inputs.json'), 'data/raw/parcels-inputs.json', 'duluth-parcels-inputs');
    const licences = parseInputsManifest(textOf('data/raw/rental-licences-inputs.json'), 'data/raw/rental-licences-inputs.json', 'duluth-rental-licences-inputs');
    const inspections = parseInputsManifest(textOf('data/raw/inspections-inputs.json'), 'data/raw/inspections-inputs.json', 'duluth-inspections-inputs');
    const permits = parseInputsManifest(textOf('data/raw/demolition-permits-inputs.json'), 'data/raw/demolition-permits-inputs.json', 'duluth-demolition-permits-inputs');
    const tax = parseInputsManifest(textOf('data/raw/tax-forfeit-inputs.json'), 'data/raw/tax-forfeit-inputs.json', 'duluth-tax-forfeit-inputs');
    const liquor = parseInputsManifest(textOf('data/raw/liquor-licences-inputs.json'), 'data/raw/liquor-licences-inputs.json', 'duluth-liquor-licences-inputs');
    const places = parseInputsManifest(textOf('data/raw/places-inputs.json'), 'data/raw/places-inputs.json', 'duluth-places-inputs');
    expect(sidecar.cache?.maxAgeDays).toBe(PROPERTY_CACHE_MAX_AGE_DAYS);
    const entry = (name: string, publisher: string, capturedOn: string) => ({ name, publisher, capturedOn, expiresOn: expiresOn(capturedOn, PROPERTY_CACHE_MAX_AGE_DAYS) });
    const expected = [
      entry('lot records', 'St. Louis County', lots.capturedOn),
      ...(sidecar.rentalBasis === 'roster' ? [entry('rental licences', 'City of Duluth', licences.capturedOn)] : []),
      ...(sidecar.status !== undefined
        ? [entry('inspections', 'City of Duluth', inspections.capturedOn), entry('demolition permits', 'City of Duluth', permits.capturedOn), entry('tax records', 'St. Louis County', tax.capturedOn)]
        : []),
      ...(sidecar.liquor !== undefined ? [entry('liquor licences', 'City of Duluth', liquor.capturedOn)] : []),
      ...(sidecar.credits.some((c) => c.includes('OpenStreetMap contributors')) ? [entry('named places', 'OpenStreetMap contributors', places.capturedOn)] : []),
    ];
    expect(sidecar.cache?.sources).toEqual(expected);
  });
  it('carry the status columns with one entry per lot, and the seven designations in rule order', () => {
    if (sidecar.status === undefined) return;
    expect(table.statuses).toEqual(['demolished', 'condemned', 'vacant', 'county-held', 'rental', 'homestead', 'unknown']);
    expect(table.status?.length).toBe(table.pin.length);
    expect(table.statusDate?.length).toBe(table.pin.length);
    expect(table.statusNote?.length).toBe(table.pin.length);
    expect(table.flags?.length).toBe(table.pin.length);
    expect(table.forfeitYear?.length).toBe(table.pin.length);
  });

  it('count the lots per designation the sidecar says, and the flags and the demolition branches that agree with the table', () => {
    const block = sidecar.status;
    if (block === undefined || table.status === undefined || table.statuses === undefined || table.flags === undefined) return;
    const rows = lotRows();
    const { status, statuses, flags } = table;
    const per = new Map<string, number>();
    for (const i of rows) per.set(statuses[status[i] as number] ?? '', (per.get(statuses[status[i] as number] ?? '') ?? 0) + 1);
    const wrong = statuses.filter((name) => (per.get(name) ?? 0) !== (block.perStatus[name] ?? 0));
    expect(wrong).toEqual([]);
    expect(Object.values(block.perStatus).reduce((a, b) => a + b, 0)).toBe(rows.length);
    expect(rows.filter((i) => ((flags[i] as number) & 1) !== 0).length).toBe(block.flags.delinquent);
    expect(rows.filter((i) => ((flags[i] as number) & 2) !== 0).length).toBe(block.flags.projectedForfeit);
    expect(rows.filter((i) => ((flags[i] as number) & 4) !== 0).length).toBe(block.flags.olderDemolition);
    expect(rows.filter((i) => ((flags[i] as number) & 8) !== 0).length).toBe(block.flags.condemnationClosed);
    expect(block.demolition.permit + block.demolition.licence).toBe(block.perStatus.demolished);
    const { built, rental, homestead, standing } = block.demolition.rebuiltBy;
    expect(built + rental + homestead + standing).toBe(block.demolition.rebuiltNotMarked);
  });

  it('agree with themselves where a lot has a year, a note or a flag: a condemned lot names a year, a condemned or vacant lot a note, a flag 2 a forfeiture year', () => {
    if (table.status === undefined || table.statusDate === undefined || table.statusNote === undefined || table.flags === undefined || table.forfeitYear === undefined) return;
    let yearlessCondemned = 0;
    let noteless = 0;
    let projectedWithoutYear = 0;
    let yearWithoutFlag = 0;
    for (let i = 0; i < table.pin.length; i++) {
      const s = table.status[i];
      // Condemned lots are decided by an inspection with a date; a vacant lot can be decided by a licence record with no issue date, so it has a note but maybe no year.
      if (s === 1 && (table.statusDate[i] ?? 0) === 0) yearlessCondemned++;
      if ((s === 1 || s === 2) && (table.statusNote[i] ?? '') === '') noteless++;
      if (((table.flags[i] ?? 0) & 2) !== 0 && (table.forfeitYear[i] ?? 0) === 0) projectedWithoutYear++;
      if ((table.forfeitYear[i] ?? 0) > 0 && ((table.flags[i] ?? 0) & 2) === 0) yearWithoutFlag++;
    }
    expect([yearlessCondemned, noteless, projectedWithoutYear, yearWithoutFlag]).toEqual([0, 0, 0, 0]);
  });

  it('keep the older columns where the older bake had them: the building link has the same length, the rental marks still count as the sidecar says', () => {
    expect(lotRows().filter((i) => table.rental[i] === RENTAL_LICENSED).length).toBe(sidecar.counts.rentalLicensed);
    expect(sidecar.status === undefined || sidecar.status.condemnedOrVacantAlsoLicensed <= (sidecar.status.perStatus.condemned ?? 0) + (sidecar.status.perStatus.vacant ?? 0)).toBe(true);
  });
});
