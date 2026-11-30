#!/usr/bin/env node
// @manipulation build-property
//   in:     data/cache/parcels-stlouis.ndjson (the county lot capture; not committed; its sha256 is checked against data/raw/parcels-inputs.json first),
//           data/cache/rental-licences.json (the city's rental licence roster, when present; checked against data/raw/rental-licences-inputs.json),
//           data/cache/inspections.json, data/cache/demolition-permits.json (the city's inspection and wrecking permit records) and data/cache/tax-forfeit.json
//           (the county's tax forfeit, delinquent and projected-forfeiture lots): all three, each checked against its data/raw/*-inputs.json, or none (then no status is made),
//           public/terrain/duluth-buildings.bin + duluth-buildings.json (the building records, in file order; the sidecar is parsed with the page's BuildingsJsonSchema
//           and the bin is read with the page's decodeBuildings, and its sha256 is checked against the sidecar),
//           public/terrain/duluth.json (the inner elevation grid the positions refer to; parsed with the page's TerrainJsonSchema),
//           the cache interval in scripts/lib/cache-policy.mjs (PROPERTY_CACHE_MAX_AGE_DAYS)
//   out:    public/property/parcels.json (sidecar: counts, rental basis, credits, the cache block (interval and, per source, publisher, capture date and
//           the day the copy stops being fresh), the two other files with bytes and sha256, input and code hashes),
//           public/property/parcels-table.json (one columnar table of every lot, and the grouped owners; with the three status sources present, also the status columns
//           status, statusDate, statusNote, flags, forfeitYear, statuses, after all the older columns),
//           public/property/building-parcels.bin (one little-endian Uint32 per building record: the lot it stands on, or 0xffffffff);
//           the sidecar and the table are parsed with the page's own schemas (src/property/contract.ts) before either is written.
//           ALL THREE ARE A LOCAL CACHE OF PUBLIC RECORDS, git-ignored (.gitignore) and never committed: the table carries owner and taxpayer names,
//           mailing addresses and values. They are rebuilt on each machine by `npm run refresh:property`
//   effect: expands (every county feature becomes one table row; about 69,000 lots collapse into fewer owners by taxpayer name and mailing address; every building
//           record gains the index of the lot that holds its centre, or none)
// @pocTriage: not a throwaway. This is the committed, deterministic property bake, wired as `npm run build:property` in package.json.
//
//   node scripts/build-property.mjs
//
// THE CACHE. The county and city records are not replicated in this repository: the captures under data/cache and the three files above are kept
// for PROPERTY_CACHE_MAX_AGE_DAYS days, then read again from the source. This script reads only the cached captures and makes no request;
// `npm run refresh:property -- --date YYYY-MM-DD` (scripts/refresh-property.mjs) decides whether to capture again, and runs this bake after it does.
//
// OWNERS. Lots are grouped on the normalised mailing address of the taxpayer (TAX_ADD_L1..L4) when there is one, else on the normalised taxpayer name (TAX_NAME;
// OWNER_NAME when the taxpayer name is empty): "who gets the tax bill". Every merged spelling is kept in `aliases`. Rules and tests: scripts/lib/property.mjs,
// test/property-rules.test.ts.
//
// RENTAL MARK. With the roster present (`rentalBasis` roster) a lot is RENTAL_LICENSED when an ACTIVE licence matches its lot number, else its street address
// (only an address that one lot has); a residential lot with no homestead flag and no active licence is RENTAL_STAND_IN. Without the roster (`stand-in`) only
// the stand-in mark is made. An owner's rental totals count licensed lots on a roster basis, stand-in lots otherwise. Units are the county's NUM_UNITS; where
// that is 0 and the lot has an active licence, the licence type gives a floor (single family 1, duplex 2, multi dwelling 3), because the roster carries no unit count.
//
// STATUS. One designation per lot, first match wins: demolished (a finished wrecking permit or a Torn Down licence, unless the lot was rebuilt), condemned (the latest
// condemnation inspection is a Placard), vacant (an open vacant-building or board-up inspection, or a Vacant licence), county-held (tax forfeit), rental, homestead,
// unknown. Condemned and vacant are stand-ins read from inspection results: the city publishes neither list. The rules and their tests: scripts/lib/property-status.mjs,
// test/property-status.test.ts. The records are placed on lots by lot number, else by a street address only one lot has (the roster's own placing rule).
//
// BUILDINGS ON LOTS. A building's centre (the bin stores it to 1/8 pixel, about 6.5 m) is tested against the lot outlines with a uniform grid index; the
// smaller lot wins where outlines overlap. A centre in no lot is NO_PARCEL. The quantisation alone can put a house on a street sliver or its neighbour's lot.
//
// DETERMINISM. No clock, no Math.random, no network, code-unit sorts. The same cached captures give the same bytes.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { z } from 'zod';
import { assertPageCanRead, parseTerrainSidecar } from './lib/bake-gate.mjs';
import { PROPERTY_CACHE_MAX_AGE_DAYS, expiresOn } from './lib/cache-policy.mjs';
import { parseInputsManifest } from './lib/inputs-manifest.mjs';
import { parseCityFile } from './lib/city-records.mjs';
import { BuildingsJsonSchema, TerrainJsonSchema, decodeBuildings as pageDecodeBuildings } from './lib/page-schemas.mjs';
import {
  LICENCE_UNIT_FLOOR,
  ParcelRowSchema,
  buildLotIndex,
  findLot,
  groupOwners,
  licenceFields,
  lotBox,
  matchLicences,
  normaliseStreetAddress,
  parseRoster,
  rankOwners,
  siteAddress,
  standInRental,
} from './lib/property.mjs';
import { STATUSES, assignStatuses, buildForfeitMap, inspectionFields, permitFields } from './lib/property-status.mjs';
import { parseTaxForfeitFile, taxRecords } from './lib/tax-forfeit.mjs';
import { gridProjector } from './lib/vector.mjs';

// The contract is a page file with extension-less imports: page-schemas.mjs has registered the resolve hook, so it loads here the way the page loads it.
const { NO_PARCEL, PARCELS_FORMAT, PARCELS_VERSION, PARCEL_POSITION_QUANTUM, ParcelTableSchema, ParcelsJsonSchema, RENTAL_LICENSED, RENTAL_NONE, RENTAL_STAND_IN } = await import(
  '../src/property/contract.ts'
);

const here = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
const check = (schema, value, what) => {
  const parsed = schema.safeParse(value);
  if (!parsed.success) fail(`STOP: ${what} was not written: the page could not read it:\n${z.prettifyError(parsed.error)}`);
};
const money = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const natural = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0);
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const NO_CLASS = 'Not classified';

/** The shared pollable-progress helper (reports/.progress/build-property.json); a no-op where it is not installed, so the script still runs on another machine. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const p = (await loadProgress())('build-property', { total: 5, everyN: 1 });
const LOT_INDEX_CELL_PX = 2;

// ---- inputs ------------------------------------------------------------------------------------------------------------------

const parcelsManifest = parseInputsManifest(readFileSync(here('data/raw/parcels-inputs.json'), 'utf8'), 'data/raw/parcels-inputs.json', 'duluth-parcels-inputs');
if (!existsSync(here(parcelsManifest.file))) fail(`${parcelsManifest.file} is missing. Run: npm run capture:parcels -- --date YYYY-MM-DD`);
const parcelBytes = readFileSync(here(parcelsManifest.file));
if (sha256(parcelBytes) !== parcelsManifest.sha256 || parcelBytes.length !== parcelsManifest.bytes) {
  fail(`STOP: ${parcelsManifest.file} does not match data/raw/parcels-inputs.json (sha256 ${sha256(parcelBytes)}, manifest ${parcelsManifest.sha256}). Run npm run capture:parcels again, or restore the file.`);
}

const gridJson = parseTerrainSidecar(TerrainJsonSchema, readFileSync(here('public/terrain/duluth.json'), 'utf8'), 'public/terrain/duluth.json');
const grid = { zoom: gridJson.zoom, originPx: { x: gridJson.originPx.x, y: gridJson.originPx.y }, width: gridJson.width, height: gridJson.height };
const project = gridProjector(grid);

const buildingsSidecarText = readFileSync(here('public/terrain/duluth-buildings.json'), 'utf8');
const buildingsSidecar = BuildingsJsonSchema.parse(JSON.parse(buildingsSidecarText));
const buildingBytes = readFileSync(here(`public/terrain/${buildingsSidecar.bin.file}`));
if (sha256(buildingBytes) !== buildingsSidecar.bin.sha256) fail('public/terrain/duluth-buildings.bin does not match the sha256 in public/terrain/duluth-buildings.json');
const buildingRecords = buildingsSidecar.counts.total;
pageDecodeBuildings(buildingBytes.buffer.slice(buildingBytes.byteOffset, buildingBytes.byteOffset + buildingBytes.byteLength), buildingRecords);
for (const k of ['originPx', 'zoom', 'width', 'height']) {
  if (JSON.stringify(buildingsSidecar.grid[k]) !== JSON.stringify(grid[k])) fail(`the buildings sidecar's grid (${k}) differs from the elevation sidecar's`);
}

let roster = null;
let rosterManifest = null;
if (existsSync(here('data/cache/rental-licences.json'))) {
  if (!existsSync(here('data/raw/rental-licences-inputs.json'))) fail('data/cache/rental-licences.json exists but data/raw/rental-licences-inputs.json does not. Run: node scripts/capture-rental-licences.mjs --date YYYY-MM-DD --verify-only');
  rosterManifest = parseInputsManifest(readFileSync(here('data/raw/rental-licences-inputs.json'), 'utf8'), 'data/raw/rental-licences-inputs.json', 'duluth-rental-licences-inputs');
  const rosterBytes = readFileSync(here(rosterManifest.file));
  if (sha256(rosterBytes) !== rosterManifest.sha256) fail(`STOP: ${rosterManifest.file} does not match data/raw/rental-licences-inputs.json. Re-run the roster capture, or restore the file.`);
  roster = parseRoster(JSON.parse(rosterBytes.toString('utf8')));
}
const basis = roster === null ? 'stand-in' : 'roster';

/** One pinned cache: its manifest parsed and its bytes checked against the manifest's sha256; null when the manifest or the cache file is absent. */
function readPinned(manifestRel, format) {
  if (!existsSync(here(manifestRel))) return null;
  const manifest = parseInputsManifest(readFileSync(here(manifestRel), 'utf8'), manifestRel, format);
  if (!existsSync(here(manifest.file))) return null;
  const bytes = readFileSync(here(manifest.file));
  if (sha256(bytes) !== manifest.sha256) fail(`STOP: ${manifest.file} does not match ${manifestRel} (sha256 ${sha256(bytes)}, manifest ${manifest.sha256}). Run its capture again, or restore the file.`);
  return { manifest, bytes };
}
const inspectionsPinned = readPinned('data/raw/inspections-inputs.json', 'duluth-inspections-inputs');
const permitsPinned = readPinned('data/raw/demolition-permits-inputs.json', 'duluth-demolition-permits-inputs');
const taxPinned = readPinned('data/raw/tax-forfeit-inputs.json', 'duluth-tax-forfeit-inputs');
// The status needs all three sources: a status made from some of them would call a lot "unknown" that the missing source could have decided.
const haveStatus = inspectionsPinned !== null && permitsPinned !== null && taxPinned !== null;
if (!haveStatus) console.warn('the status sources are not all present (inspections, demolition permits, tax forfeit): no status columns are made. Run: npm run refresh:property -- --date YYYY-MM-DD');

// ---- lots --------------------------------------------------------------------------------------------------------------------

const rows = parcelBytes.toString('utf8').trimEnd().split('\n');
if (rows.length !== parcelsManifest.rows) fail(`the cache holds ${rows.length} rows, the manifest says ${parcelsManifest.rows}`);

const lots = [];
let noGeometry = 0;
let homesteadY = 0;
let homesteadOther = 0;
const useClassCounts = new Map();
rows.forEach((line, i) => {
  const parsed = ParcelRowSchema.safeParse(JSON.parse(line));
  if (!parsed.success) fail(`${parcelsManifest.file} line ${i + 1} is not a parcel row: ${z.prettifyError(parsed.error)}`);
  const a = parsed.data.attributes;
  const rings = (parsed.data.geometry?.rings ?? []).map((ring) => ring.map(([lon, lat]) => project(lon, lat)));
  if (rings.length === 0) noGeometry++;
  const homestead = text(a.HOMESTEAD);
  if (homestead === 'Y') homesteadY++;
  else if (homestead !== '') homesteadOther++;
  const useClass = text(a.USECLASS1);
  useClassCounts.set(useClass, (useClassCounts.get(useClass) ?? 0) + 1);
  const saleYear = /(\d{4})\s*$/.exec(text(a.SALE_DATE));
  lots.push({
    pin: text(a.COUNTY_PIN),
    addr: siteAddress(a),
    taxName: text(a.TAX_NAME),
    ownerName: text(a.OWNER_NAME),
    mail: [a.TAX_ADD_L1, a.TAX_ADD_L2, a.TAX_ADD_L3, a.TAX_ADD_L4].map(text),
    emvLand: money(a.EMV_LAND),
    emvBldg: money(a.EMV_BLDG),
    emvTotal: money(a.EMV_TOTAL),
    yearBuilt: natural(a.YEAR_BUILT),
    units: natural(a.NUM_UNITS),
    useClass: useClass === '' ? NO_CLASS : useClass,
    homestead: homestead !== '',
    saleYear: saleYear ? Number(saleYear[1]) : 0,
    saleValue: money(a.SALE_VALUE),
    finSqFt: natural(a.FIN_SQ_FT),
    rings,
    box: rings.length === 0 ? { cx: 0, cy: 0, hw: 0, hh: 0 } : lotBox(rings, (x, y) => [x, y]),
  });
});

p.tick(1, { step: 'lots read' });
// ---- the rental mark -----------------------------------------------------------------------------------------------------------

let match = null;
if (roster !== null) match = matchLicences(lots.map((l) => ({ pin: l.pin, addrKey: normaliseStreetAddress(l.addr) })), roster.licences);
const rental = lots.map((lot, i) => {
  const lic = match?.lotLicence[i] ?? null;
  if (lic?.active) return RENTAL_LICENSED;
  return standInRental(lot) ? RENTAL_STAND_IN : RENTAL_NONE;
});
// The roster has no unit count: where the county gives none, an active licence's type gives a floor.
lots.forEach((lot, i) => {
  const lic = match?.lotLicence[i] ?? null;
  if (lic?.active && lot.units === 0) lot.units = LICENCE_UNIT_FLOOR[lic.type] ?? 0;
});

// ---- the status ---------------------------------------------------------------------------------------------------------------

let statusResult = null;
let forfeitMap = null;
if (haveStatus) {
  const inspections = parseCityFile('inspections', JSON.parse(inspectionsPinned.bytes.toString('utf8'))).map(inspectionFields);
  const permits = parseCityFile('permits', JSON.parse(permitsPinned.bytes.toString('utf8'))).map(permitFields);
  const taxFile = parseTaxForfeitFile(JSON.parse(taxPinned.bytes.toString('utf8')));
  forfeitMap = buildForfeitMap(lots.map((l) => l.pin), taxFile.forfeited, taxRecords(taxFile));
  statusResult = assignStatuses({
    lots: lots.map((l, i) => ({ pin: l.pin, addrKey: normaliseStreetAddress(l.addr), yearBuilt: l.yearBuilt, emvBldg: l.emvBldg, homestead: l.homestead, rentalActive: match?.lotLicence[i]?.active === true })),
    inspections,
    permits,
    licences: roster?.licences ?? [],
    forfeit: forfeitMap.map,
    referenceYear: Number(parcelsManifest.capturedOn.slice(0, 4)),
  });
}

p.tick(2, { step: 'rental mark and status' });
// ---- owners --------------------------------------------------------------------------------------------------------------------

const groups = groupOwners(lots.map((l) => ({ taxName: l.taxName, ownerName: l.ownerName, mail: l.mail })));
const { owners, lotOwner } = rankOwners(groups, lots.map((l, i) => ({ units: l.units, value: l.emvTotal, rental: rental[i] })), basis);

p.tick(3, { step: 'owners' });
// ---- the table -----------------------------------------------------------------------------------------------------------------

const useClasses = [...useClassCounts.keys()].map((c) => (c === '' ? NO_CLASS : c)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const useClassIndex = new Map(useClasses.map((c, i) => [c, i]));
const table = {
  pin: lots.map((l) => l.pin),
  addr: lots.map((l) => l.addr),
  owner: Array.from(lotOwner),
  emvTotal: lots.map((l) => l.emvTotal),
  emvLand: lots.map((l) => l.emvLand),
  emvBldg: lots.map((l) => l.emvBldg),
  yearBuilt: lots.map((l) => l.yearBuilt),
  units: lots.map((l) => l.units),
  useClass: lots.map((l) => useClassIndex.get(l.useClass)),
  homestead: lots.map((l) => (l.homestead ? 1 : 0)),
  saleYear: lots.map((l) => l.saleYear),
  saleValue: lots.map((l) => l.saleValue),
  finSqFt: lots.map((l) => l.finSqFt),
  rental,
  cx: lots.map((l) => l.box.cx),
  cy: lots.map((l) => l.box.cy),
  hw: lots.map((l) => l.box.hw),
  hh: lots.map((l) => l.box.hh),
  useClasses,
  owners,
};
if (match !== null) {
  const statuses = [...new Set(match.lotLicence.filter((l) => l !== null).map((l) => l.status))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const licStatuses = ['', ...statuses.filter((s) => s !== '')];
  const statusIndex = new Map(licStatuses.map((s, i) => [s, i]));
  table.licType = match.lotLicence.map((l) => (l === null ? 0 : l.type));
  table.licStatus = match.lotLicence.map((l) => (l === null ? 0 : statusIndex.get(l.status) ?? 0));
  table.licHolder = match.lotLicence.map((l) => (l === null ? '' : l.holder));
  table.licStatuses = licStatuses;
}
if (statusResult !== null) {
  table.status = statusResult.lots.map((v) => v.index);
  table.statusDate = statusResult.lots.map((v) => v.year);
  table.statusNote = statusResult.lots.map((v) => v.note);
  table.flags = statusResult.lots.map((v) => v.flags);
  table.forfeitYear = statusResult.lots.map((v) => v.forfeitYear);
  table.statuses = [...STATUSES];
}
const tableBytes = Buffer.from(JSON.stringify(table));
check(ParcelTableSchema, JSON.parse(tableBytes.toString('utf8')), 'public/property/parcels-table.json');

p.tick(4, { step: 'table' });
// ---- buildings on lots ---------------------------------------------------------------------------------------------------------

const index = buildLotIndex(lots, LOT_INDEX_CELL_PX);
const view = new DataView(buildingBytes.buffer, buildingBytes.byteOffset, buildingBytes.byteLength);
const linkBytes = Buffer.alloc(buildingRecords * 4);
const linkView = new DataView(linkBytes.buffer, linkBytes.byteOffset, linkBytes.byteLength);
let linked = 0;
for (let i = 0; i < buildingRecords; i++) {
  // The record's first two fields: u16 x, u16 y, in 1/8 pixel of the inner grid (the same grid the lots are projected onto).
  const lot = findLot(index, view.getUint16(i * 8, true) / PARCEL_POSITION_QUANTUM, view.getUint16(i * 8 + 2, true) / PARCEL_POSITION_QUANTUM);
  if (lot >= 0) linked++;
  linkView.setUint32(i * 4, lot >= 0 ? lot : NO_PARCEL, true);
}

// ---- the sidecar ---------------------------------------------------------------------------------------------------------------

const codeFiles = [
  'scripts/build-property.mjs',
  'scripts/lib/property.mjs',
  'scripts/lib/property-status.mjs',
  'scripts/lib/city-records.mjs',
  'scripts/lib/tax-forfeit.mjs',
  'scripts/lib/cache-policy.mjs',
  'scripts/lib/vector.mjs',
  'src/geo.ts',
  'src/property/contract.ts',
];
const inputs = {
  [parcelsManifest.file]: parcelsManifest.sha256,
  [`public/terrain/${buildingsSidecar.bin.file}`]: buildingsSidecar.bin.sha256,
  'public/terrain/duluth.json': sha256(readFileSync(here('public/terrain/duluth.json'))),
};
if (rosterManifest !== null) inputs[rosterManifest.file] = rosterManifest.sha256;
if (haveStatus) for (const m of [inspectionsPinned.manifest, permitsPinned.manifest, taxPinned.manifest]) inputs[m.file] = m.sha256;
for (const f of codeFiles) inputs[f] = sha256(readFileSync(here(f)));

const counts = {
  parcels: lots.length,
  owners: owners.length,
  buildings: buildingRecords,
  buildingsLinked: linked,
  rentalLicensed: rental.filter((r) => r === RENTAL_LICENSED).length,
  rentalStandIn: rental.filter((r) => r === RENTAL_STAND_IN).length,
};
if (roster !== null) {
  Object.assign(counts, {
    licencesTotal: match.counts.total,
    licencesActive: match.counts.active,
    licencesMatchedByPin: match.counts.activeByPin,
    licencesMatchedByAddress: match.counts.activeByAddress,
    licencesUnmatched: match.counts.activeUnmatched,
  });
}
const credits = [
  `${parcelsManifest.credit}, captured ${parcelsManifest.capturedOn}. Lot outlines, owners (taxpayer name and mailing address) and values are the county's public record; the Wisconsin (Superior) side of the map is not covered.`,
  `Building footprints: ${buildingsSidecar.source.credit} (${buildingsSidecar.source.licence}).`,
];
if (rosterManifest !== null) credits.push(`${rosterManifest.credit}, captured ${rosterManifest.capturedOn}. A lot is marked as a licensed rental only when an active licence matches its lot number or its street address.`);
else credits.push('No rental licence roster was available: lots are marked as stand-in rentals (residential, no homestead flag), which is a guess, not a licence.');
if (haveStatus) {
  credits.push(
    `${inspectionsPinned.manifest.credit}, captured ${inspectionsPinned.manifest.capturedOn}; ${permitsPinned.manifest.credit}, captured ${permitsPinned.manifest.capturedOn}; ${taxPinned.manifest.credit}, captured ${taxPinned.manifest.capturedOn}. ` +
      'The status of a lot is read from these records: condemned and vacant are inspection results, not city lists (the city publishes neither).',
  );
}

// The sidecar says these files are a cache: one entry per captured source, with the day its copy stops being fresh (the policy's interval after the
// manifest's capture date). The publisher is the name the page prints ("from St. Louis County").
const cacheSources = [{ name: 'lot records', publisher: 'St. Louis County', manifest: parcelsManifest }];
if (rosterManifest !== null) cacheSources.push({ name: 'rental licences', publisher: 'City of Duluth', manifest: rosterManifest });
if (haveStatus) {
  cacheSources.push({ name: 'inspections', publisher: 'City of Duluth', manifest: inspectionsPinned.manifest });
  cacheSources.push({ name: 'demolition permits', publisher: 'City of Duluth', manifest: permitsPinned.manifest });
  cacheSources.push({ name: 'tax records', publisher: 'St. Louis County', manifest: taxPinned.manifest });
}
const cache = {
  maxAgeDays: PROPERTY_CACHE_MAX_AGE_DAYS,
  sources: cacheSources.map((s) => ({ name: s.name, publisher: s.publisher, capturedOn: s.manifest.capturedOn, expiresOn: expiresOn(s.manifest.capturedOn, PROPERTY_CACHE_MAX_AGE_DAYS) })),
};

const status =
  statusResult === null
    ? undefined
    : {
        statuses: [...STATUSES],
        perStatus: statusResult.perStatus,
        demolition: statusResult.demolition,
        flags: statusResult.flags,
        condemnedOrVacantAlsoLicensed: statusResult.condemnedOrVacantAlsoLicensed,
        sources: { ...statusResult.sources, forfeited: forfeitMap.counts.forfeited, taxMarked: forfeitMap.counts.tax },
      };

const sidecar = {
  format: PARCELS_FORMAT,
  version: PARCELS_VERSION,
  capturedOn: parcelsManifest.capturedOn,
  grid,
  quantum: PARCEL_POSITION_QUANTUM,
  rentalBasis: basis,
  counts,
  ...(status === undefined ? {} : { status }),
  table: { file: 'parcels-table.json', bytes: tableBytes.length, sha256: sha256(tableBytes) },
  buildings: { file: 'building-parcels.bin', bytes: linkBytes.length, sha256: sha256(linkBytes) },
  credits,
  inputs,
  cache,
};
const sidecarBytes = Buffer.from(`${JSON.stringify(sidecar, null, 2)}\n`);
try {
  assertPageCanRead(ParcelsJsonSchema, sidecarBytes.toString('utf8'), 'public/property/parcels.json');
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}

mkdirSync(here('public/property'), { recursive: true });
writeFileSync(here('public/property/parcels-table.json'), tableBytes);
writeFileSync(here('public/property/building-parcels.bin'), linkBytes);
writeFileSync(here('public/property/parcels.json'), sidecarBytes);

p.done({ lots: lots.length, owners: owners.length, linked });
// ---- the run's report (printed, not written) -------------------------------------------------------------------------------------

const gz = (b) => gzipSync(b, { level: 9 }).length;
const pct = (a, b) => `${((100 * a) / b).toFixed(1)}%`;
console.log(`rental basis: ${basis}`);
console.log(`lots ${lots.length} (no outline ${noGeometry}); owners ${owners.length}; homestead flag Y ${homesteadY}, other non-empty ${homesteadOther}`);
console.log(`buildings ${buildingRecords}; linked to a lot ${linked} (${pct(linked, buildingRecords)})`);
console.log(`rental licensed ${counts.rentalLicensed}, stand-in ${counts.rentalStandIn}`);
if (roster !== null) console.log(`roster: records ${roster.licences.length} (dropped ${roster.dropped}); counts ${JSON.stringify(match.counts)}`);
if (statusResult !== null) {
  console.log(`status per designation: ${STATUSES.map((s) => `${s} ${statusResult.perStatus[s]}`).join(', ')}`);
  console.log(`demolition: by permit ${statusResult.demolition.permit}, by licence only ${statusResult.demolition.licence}, rebuilt and not marked ${statusResult.demolition.rebuiltNotMarked} ${JSON.stringify(statusResult.demolition.rebuiltBy)}`);
  console.log(`flags ${JSON.stringify(statusResult.flags)}; condemned or vacant lots with an active rental licence ${statusResult.condemnedOrVacantAlsoLicensed}`);
  console.log(`status sources: ${JSON.stringify(status.sources)}`);
}
for (const [name, bytes] of [['parcels.json', sidecarBytes], ['parcels-table.json', tableBytes], ['building-parcels.bin', linkBytes]]) {
  console.log(`public/property/${name}: ${bytes.length} bytes, gzip ${gz(bytes)}, sha256 ${sha256(bytes)}`);
}
console.log('use classes (lots): ' + [...useClassCounts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([c, n]) => `${c || NO_CLASS}=${n}`).join('; '));

const topHolder = (ownerRank) => {
  const tally = new Map();
  groups.forEach((g, gi) => {
    if (lotOwner[g.members[0]] !== ownerRank) return;
    for (const m of g.members) {
      const lic = match?.lotLicence[m];
      if (lic?.active && lic.holder !== '') tally.set(lic.holder, (tally.get(lic.holder) ?? 0) + 1);
    }
  });
  const best = [...tally.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  return best ? `${best[0]} (${best[1]})` : '';
};
console.log('the 15 largest owners by rental lots (rank, name, rental lots, rental units, rental value, all lots, total value, spellings merged, most common licence holder):');
owners.slice(0, 15).forEach((o, r) => {
  console.log(`  ${r + 1}. ${o.name} | ${o.rentalParcels} | ${o.rentalUnits} | ${o.rentalValue} | ${o.parcels} | ${o.value} | ${o.aliases.length} | ${topHolder(r)}`);
});
const byAliases = owners.map((o, r) => ({ r, o })).sort((a, b) => b.o.aliases.length - a.o.aliases.length || a.r - b.r).slice(0, 8);
console.log('the owners that merged the most spellings (name, spellings, lots, mailing address):');
for (const { o } of byAliases) console.log(`  ${o.name} | ${o.aliases.length} | ${o.parcels} | ${o.mail}`);
