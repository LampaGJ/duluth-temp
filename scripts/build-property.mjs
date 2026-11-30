#!/usr/bin/env node
// @manipulation build-property
//   in:     data/cache/parcels-stlouis.ndjson (the county lot capture; not committed; its sha256 is checked against data/raw/parcels-inputs.json first),
//           data/cache/rental-licences.json (the city's rental licence roster, when present; checked against data/raw/rental-licences-inputs.json),
//           data/cache/inspections.json, data/cache/demolition-permits.json (the city's inspection and wrecking permit records) and data/cache/tax-forfeit.json
//           (the county's tax forfeit, delinquent and projected-forfeiture lots): all three, each checked against its data/raw/*-inputs.json, or none (then no status is made),
//           public/terrain/duluth-buildings.bin + duluth-buildings.json (the building records, in file order; the sidecar is parsed with the page's BuildingsJsonSchema
//           and the bin is read with the page's decodeBuildings, and its sha256 is checked against the sidecar),
//           data/cache/liquor-licences.json (the city council's yearly liquor licence list and its liquor-titled matters) and data/cache/places-osm.json (the named
//           OpenStreetMap places that can hold a licence): both optional, each checked against its data/raw/*-inputs.json; with the liquor list absent no liquor column,
//           premises file or liquor count is made,
//           public/terrain/duluth.json (the inner elevation grid the positions refer to; parsed with the page's TerrainJsonSchema),
//           the cache interval in scripts/lib/cache-policy.mjs (PROPERTY_CACHE_MAX_AGE_DAYS),
//           the baked files of the previous bake (public/property/parcels.json and parcels-table.json, when present; the table's sha256 is checked against the
//           sidecar) and data/cache/property-history.jsonl (the detected changes so far, when present; every line parsed with the contract's HistoryLineSchema)
//   out:    data/cache/property-history.jsonl (APPENDED, never rewritten: one `run` line and one `change` line per change when the new captures are newer than
//           the baked files being replaced; see CHANGES below),
//           public/property/changes.json (git-ignored: the detected changes of the newest comparison, the last 2,000 across all comparisons, and the dated
//           source records of the 90 days before the newest capture; validated with the page's ChangesJsonSchema before it is written),
//           public/property/parcels.json (sidecar: counts, rental basis, credits, the cache block (interval and, per source, publisher, capture date and
//           the day the copy stops being fresh), the two other files with bytes and sha256, input and code hashes),
//           public/property/parcels-table.json (one columnar table of every lot, and the grouped owners; with the three status sources present, also the status columns
//           status, statusDate, statusNote, flags, forfeitYear, statuses, after all the older columns),
//           public/property/building-parcels.bin (one little-endian Uint32 per building record: the lot it stands on, or 0xffffffff);
//           public/property/premises.json (git-ignored, only with the liquor list: one record per licence of the council's list with its category, trade name, licensee, the
//           lot it was placed on or -1, how, and the point; and in the table the optional columns liquor, liquorTypes, liquorCategories);
//           the sidecar, the table and the premises file are parsed with the page's own schemas (src/property/contract.ts) before any is written.
//           ALL FIVE ARE BUILT FROM PUBLIC RECORDS, git-ignored (.gitignore) and not stored in this repository: the table carries owner and taxpayer names,
//           mailing addresses and values. They are built by `npm run refresh:property`, locally or by the deploy workflow
//   effect: expands (every county feature becomes one table row; a lot number on several features keeps one primary row and marks the others as pieces, and every
//           count and total is over lots; about 68,000 lots collapse into fewer owners by taxpayer name and mailing address; every building record gains the index of the
//           lot that holds its centre, or none)
// @pocTriage: not a throwaway. This is the committed, deterministic property bake, wired as `npm run build:property` in package.json.
//
//   node scripts/build-property.mjs [--show-owners]
//
// THE LOG IS PUBLIC. The bake runs in a public CI job, so its printed report is counts, sizes and hashes only (scripts/lib/property-report.mjs): no owner name,
// mailing address or licence holder. `--show-owners` adds the largest owners and the owners that merged the most spellings, for a person at a terminal.
//
// LOTS AND PIECES. The county publishes some lots as several map features (pieces) with the same lot number and the same attributes. For each distinct lot number
// one row is primary (the largest EMV_TOTAL; a tie goes to the lowest OBJECTID) and the others are pieces (`piece` 1 in the table). Every piece takes its
// primary row's full record (a click on any piece opens the same record), keeps its own outline, and counts for nothing: owner totals, the rental counts, the
// licence and status counts, the flag counts and the sidecar's `lots` are over primary rows. Licences and records are placed on lots by the primary rows only,
// so a street address that two pieces share is one lot's address, not two lots'. Rules and tests: scripts/lib/property.mjs `lotPieces`, test/property-pieces.test.ts.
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
// CHANGES (issue #56). Before the baked files are overwritten, when the previous baked table is there and its sidecar's capture dates differ from the new
// ones, the two tables are compared (scripts/lib/property-changes.mjs) and the records are appended to data/cache/property-history.jsonl, dated with the
// newest capture date of the new sources (a date from the manifests, never the clock). The comparison's run key (previous and new data input hashes) is stored
// in every line, so the same comparison run again appends nothing. changes.json is then a pure function of the history file and the new inputs: the same
// inputs give the same bytes. With no earlier capture it carries empty lists and `previousCapturedOn` null. Its `recent` list is NOT a change list: it holds
// dated entries the source records already carry (a placard, an open vacant-building result, a finished demolition, a licence issued or ended).
//
// LIQUOR LICENCES (issue #57). The council's list has a licensee, a trade name and, on a few rows, an address note: no lot number. Each licence is placed on a lot (the lot's
// PRIMARY row) by the rules of scripts/lib/liquor-match.mjs, in this order: its own address note (`address`), the name of a named OpenStreetMap place whose point is on a
// lot (`place-name`; a point on no lot takes the nearest lot within 25 m, flagged), a council matter that names the business and a street address (`matter-address`);
// otherwise `ambiguous` (several places or lots, none chosen) or `unmatched`. Only City of Duluth lots (lot numbers starting 010-) can hold a licence. Every piece of a lot
// carries the lot's count and category mask in the table. The method of each licence is kept in premises.json, so the page never shows a guess as a fact. Capacity
// (occupant load) is published nowhere as data and is not built.
//
// BUILDINGS ON LOTS. A building's centre (the bin stores it to 1/8 pixel, about 6.5 m) is tested against the lot outlines with a uniform grid index; the
// smaller lot wins where outlines overlap. A centre in no lot is NO_PARCEL. The quantisation alone can put a house on a street sliver or its neighbour's lot.
//
// DETERMINISM. No clock, no Math.random, no network, code-unit sorts. The same cached captures give the same bytes.

import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { z } from 'zod';
import { assertPageCanRead, parseTerrainSidecar } from './lib/bake-gate.mjs';
import { PROPERTY_CACHE_MAX_AGE_DAYS, expiresOn } from './lib/cache-policy.mjs';
import { readPropertyPin } from './lib/property-manifests.mjs';
import { parseCityFile } from './lib/city-records.mjs';
import {
  buildChangesJson,
  capturesDiffer,
  comparableSources,
  diffLotTables,
  diffPremises,
  historyText,
  newestCapture,
  parseHistory,
  planHistoryAppend,
  runKeyOf,
  selectRecent,
  sortChanges,
} from './lib/property-changes.mjs';
import { parseLiquorFile } from './lib/liquor-licences.mjs';
import { buildAddressIndex, councilMatterLots, lookupAddress, lotsAtAddress, matchPremises, placeToLot } from './lib/liquor-match.mjs';
import { parsePlacesFile } from './lib/places.mjs';
import { BuildingsJsonSchema, TerrainJsonSchema, decodeBuildings as pageDecodeBuildings } from './lib/page-schemas.mjs';
import {
  LICENCE_UNIT_FLOOR,
  ParcelRowSchema,
  buildLotIndex,
  copyPrimaryRecords,
  expandFromPrimaries,
  findLot,
  groupOwners,
  lotBox,
  lotPieces,
  matchLicences,
  normaliseStreetAddress,
  parseRoster,
  pieceDisagreements,
  rankOwners,
  siteAddress,
  standInRental,
} from './lib/property.mjs';
import { STATUSES, assignStatuses, buildForfeitMap, inspectionFields, permitFields } from './lib/property-status.mjs';
import { reportLines } from './lib/property-report.mjs';
import { parseTaxForfeitFile, taxRecords } from './lib/tax-forfeit.mjs';
import { gridProjector, metresPerPixel } from './lib/vector.mjs';

// The contract is a page file with extension-less imports: page-schemas.mjs has registered the resolve hook, so it loads here the way the page loads it.
const {
  ChangesJsonSchema,
  HistoryLineSchema,
  NO_PARCEL,
  PARCELS_FORMAT,
  PARCELS_VERSION,
  PARCEL_POSITION_QUANTUM,
  PREMISES_FORMAT,
  PREMISES_VERSION,
  ParcelTableSchema,
  ParcelsJsonSchema,
  PremisesJsonSchema,
  RENTAL_LICENSED,
  RENTAL_NONE,
  RENTAL_STAND_IN,
} = await import('../src/property/contract.ts');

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
/** Local use only: print the largest owners and the most merged spellings (names and mailing addresses). The bake's log is public, so the default prints counts. */
const SHOW_OWNERS = process.argv.includes('--show-owners');
/** Local use only: list the liquor licences that could not be placed (business names). */
const SHOW_PREMISES = process.argv.includes('--show-premises');
/** Only a City of Duluth lot can hold a licence of the City of Duluth's council: Duluth lot numbers start 010-. */
const DULUTH_LOT_PREFIX = '010-';

/** The shared pollable-progress helper (reports/.progress/build-property.json); a no-op where it is not installed, so the script still runs on another machine. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const p = (await loadProgress())('build-property', { total: 5, everyN: 1 });
const LOT_INDEX_CELL_PX = 2;

// ---- inputs ------------------------------------------------------------------------------------------------------------------

// Each of the seven source manifests is read through readPropertyPin (scripts/lib/property-manifests.mjs): the old per-capture form or the updater form,
// one view, so the same cache bakes to the same files whichever form pins it.
const parcelsManifest = readPropertyPin(readFileSync(here('data/raw/parcels-inputs.json'), 'utf8'), 'parcels', { what: 'data/raw/parcels-inputs.json' });
if (!existsSync(here(parcelsManifest.file))) fail(`${parcelsManifest.file} is missing. Run: npm run capture:parcels -- --date YYYY-MM-DD`);
const parcelBytes = readFileSync(here(parcelsManifest.file));
if (sha256(parcelBytes) !== parcelsManifest.sha256 || parcelBytes.length !== parcelsManifest.bytes) {
  fail(
    `STOP: ${parcelsManifest.file} does not match data/raw/parcels-inputs.json (sha256 ${sha256(parcelBytes)}, manifest ${parcelsManifest.sha256}). Run npm run capture:parcels again, or restore the file.`,
  );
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
/** The portal's raw roster records (the dated entries of `changes.json` read their dates); empty without a roster. */
let rosterRaw = [];
if (existsSync(here('data/cache/rental-licences.json'))) {
  if (!existsSync(here('data/raw/rental-licences-inputs.json')))
    fail('data/cache/rental-licences.json exists but data/raw/rental-licences-inputs.json does not. Run: node scripts/capture-rental-licences.mjs --date YYYY-MM-DD --verify-only');
  rosterManifest = readPropertyPin(readFileSync(here('data/raw/rental-licences-inputs.json'), 'utf8'), 'roster', { what: 'data/raw/rental-licences-inputs.json' });
  const rosterBytes = readFileSync(here(rosterManifest.file));
  if (sha256(rosterBytes) !== rosterManifest.sha256) fail(`STOP: ${rosterManifest.file} does not match data/raw/rental-licences-inputs.json. Re-run the roster capture, or restore the file.`);
  rosterRaw = JSON.parse(rosterBytes.toString('utf8'));
  roster = parseRoster(rosterRaw);
}
const basis = roster === null ? 'stand-in' : 'roster';

/** One pinned cache: its manifest parsed and its bytes checked against the manifest's sha256; null when the manifest or the cache file is absent. */
function readPinned(manifestRel, sourceKey) {
  if (!existsSync(here(manifestRel))) return null;
  const manifest = readPropertyPin(readFileSync(here(manifestRel), 'utf8'), sourceKey, { what: manifestRel });
  if (!existsSync(here(manifest.file))) return null;
  const bytes = readFileSync(here(manifest.file));
  if (sha256(bytes) !== manifest.sha256)
    fail(`STOP: ${manifest.file} does not match ${manifestRel} (sha256 ${sha256(bytes)}, manifest ${manifest.sha256}). Run its capture again, or restore the file.`);
  return { manifest, bytes };
}
const inspectionsPinned = readPinned('data/raw/inspections-inputs.json', 'inspections');
const permitsPinned = readPinned('data/raw/demolition-permits-inputs.json', 'permits');
const taxPinned = readPinned('data/raw/tax-forfeit-inputs.json', 'tax');
// The status needs all three sources: a status made from some of them would call a lot "unknown" that the missing source could have decided.
const haveStatus = inspectionsPinned !== null && permitsPinned !== null && taxPinned !== null;
if (!haveStatus) console.warn('the status sources are not all present (inspections, demolition permits, tax forfeit): no status columns are made. Run: npm run refresh:property -- --date YYYY-MM-DD');

// ---- lots --------------------------------------------------------------------------------------------------------------------

const rows = parcelBytes.toString('utf8').trimEnd().split('\n');
if (rows.length !== parcelsManifest.records) fail(`the cache holds ${rows.length} rows, the manifest says ${parcelsManifest.records}`);

const lots = [];
rows.forEach((line, i) => {
  const parsed = ParcelRowSchema.safeParse(JSON.parse(line));
  if (!parsed.success) fail(`${parcelsManifest.file} line ${i + 1} is not a parcel row: ${z.prettifyError(parsed.error)}`);
  const a = parsed.data.attributes;
  const rings = (parsed.data.geometry?.rings ?? []).map((ring) => ring.map(([lon, lat]) => project(lon, lat)));
  const homestead = text(a.HOMESTEAD);
  const useClass = text(a.USECLASS1);
  const saleYear = /(\d{4})\s*$/.exec(text(a.SALE_DATE));
  lots.push({
    objectId: a.OBJECTID,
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
    homesteadFlag: homestead,
    saleYear: saleYear ? Number(saleYear[1]) : 0,
    saleValue: money(a.SALE_VALUE),
    finSqFt: natural(a.FIN_SQ_FT),
    rings,
    box: rings.length === 0 ? { cx: 0, cy: 0, hw: 0, hh: 0 } : lotBox(rings, (x, y) => [x, y]),
  });
});

// ---- lots and pieces -------------------------------------------------------------------------------------------------------------

// One lot number can be several map features. One row per lot number is primary (the largest EMV_TOTAL, a tie to the lowest OBJECTID); the others are pieces. The
// pieces take the primary row's record (their outline stays their own), and everything below that counts or places records works on the primary rows only.
const pieces = lotPieces(lots.map((l) => ({ pin: l.pin, value: l.emvTotal, objectId: l.objectId })));
const disagreement = pieceDisagreements(lots, pieces.primaryOf);
copyPrimaryRecords(lots, pieces.primaryOf);
const primaryLots = Array.from(pieces.primaries, (i) => lots[i]);

p.tick(1, { step: 'lots read' });
// ---- the rental mark -----------------------------------------------------------------------------------------------------------

// A licence is matched to a lot (a primary row), then shared by the lot's pieces.
let match = null;
let lotLicence = null;
if (roster !== null) {
  match = matchLicences(
    primaryLots.map((l) => ({ pin: l.pin, addrKey: normaliseStreetAddress(l.addr) })),
    roster.licences,
  );
  lotLicence = expandFromPrimaries(pieces, match.lotLicence);
}
const rental = lots.map((lot, i) => {
  const lic = lotLicence?.[i] ?? null;
  if (lic?.active) return RENTAL_LICENSED;
  return standInRental(lot) ? RENTAL_STAND_IN : RENTAL_NONE;
});
// The roster has no unit count: where the county gives none, an active licence's type gives a floor.
lots.forEach((lot, i) => {
  const lic = lotLicence?.[i] ?? null;
  if (lic?.active && lot.units === 0) lot.units = LICENCE_UNIT_FLOOR[lic.type] ?? 0;
});

// ---- the status ---------------------------------------------------------------------------------------------------------------

let statusResult = null;
let forfeitMap = null;
/** The city's raw inspection and permit records (kept for the dated entries of `changes.json`); empty without the status sources. */
let rawInspections = [];
let rawPermits = [];
if (haveStatus) {
  rawInspections = parseCityFile('inspections', JSON.parse(inspectionsPinned.bytes.toString('utf8')));
  rawPermits = parseCityFile('permits', JSON.parse(permitsPinned.bytes.toString('utf8')));
  const inspections = rawInspections.map(inspectionFields);
  const permits = rawPermits.map(permitFields);
  const taxFile = parseTaxForfeitFile(JSON.parse(taxPinned.bytes.toString('utf8')));
  // The status is decided once per lot (the primary rows) and shared by the lot's pieces; every status count is therefore a count of lots.
  forfeitMap = buildForfeitMap(
    primaryLots.map((l) => l.pin),
    taxFile.forfeited,
    taxRecords(taxFile),
  );
  const decided = assignStatuses({
    lots: primaryLots.map((l, k) => ({
      pin: l.pin,
      addrKey: normaliseStreetAddress(l.addr),
      yearBuilt: l.yearBuilt,
      emvBldg: l.emvBldg,
      homestead: l.homestead,
      rentalActive: match?.lotLicence[k]?.active === true,
    })),
    inspections,
    permits,
    licences: roster?.licences ?? [],
    forfeit: forfeitMap.map,
    referenceYear: Number(parcelsManifest.capturedOn.slice(0, 4)),
  });
  statusResult = { ...decided, lots: expandFromPrimaries(pieces, decided.lots) };
}

p.tick(2, { step: 'rental mark and status' });
// ---- the liquor licences -------------------------------------------------------------------------------------------------------

// The lot outlines in a uniform grid: the liquor placing here and the buildings below both read it (the smaller lot wins where outlines overlap).
const index = buildLotIndex(lots, LOT_INDEX_CELL_PX);
const liquorPinned = readPinned('data/raw/liquor-licences-inputs.json', 'liquor');
const placesPinned = readPinned('data/raw/places-inputs.json', 'places');
let liquor = null;
if (liquorPinned === null) {
  console.warn("the council's liquor licence list is not in the cache: no liquor columns and no premises file are made. Run: npm run refresh:property -- --date YYYY-MM-DD");
} else {
  const file = parseLiquorFile(liquorPinned.bytes.toString('utf8'));
  const placesFile = placesPinned === null ? null : parsePlacesFile(placesPinned.bytes.toString('utf8'));
  if (placesFile === null) console.warn('the named OpenStreetMap places are not in the cache: licences are placed by address note and council matter only');
  const isDuluthLot = (row) => lots[row].pin.startsWith(DULUTH_LOT_PREFIX);
  const addressIndex = buildAddressIndex(Array.from(pieces.primaries, (row) => ({ addr: lots[row].addr, lot: row })).filter((e) => isDuluthLot(e.lot)));
  const mpp = metresPerPixel(grid);
  const results = matchPremises({
    licences: file.licences,
    places: placesFile?.places ?? [],
    matters: file.matters,
    lookupAddress: (text) => lookupAddress(addressIndex, text),
    lotsAt: (text) => lotsAtAddress(addressIndex, text),
    placeLot: (place) => placeToLot(place, { index, project, metresPerPixel: mpp, primaryOf: pieces.primaryOf, eligible: isDuluthLot }),
  });
  liquor = { file, places: placesFile, results };
}
/** Per primary lot row: the licences placed on it and the bit mask of their categories (bit i for category i of the council's list). */
const liquorByLot = new Map();
if (liquor !== null) {
  liquor.results.forEach((r, i) => {
    if (r.lot < 0) return;
    const e = liquorByLot.get(r.lot) ?? { count: 0, mask: 0 };
    e.count++;
    e.mask |= 1 << liquor.file.categories.indexOf(liquor.file.licences[i].category);
    liquorByLot.set(r.lot, e);
  });
}
// ---- owners --------------------------------------------------------------------------------------------------------------------

const groups = groupOwners(lots.map((l, i) => ({ taxName: l.taxName, ownerName: l.ownerName, mail: l.mail, piece: pieces.piece[i] })));
const { owners, lotOwner } = rankOwners(
  groups,
  lots.map((l, i) => ({ units: l.units, value: l.emvTotal, rental: rental[i], piece: pieces.piece[i] })),
  basis,
);

p.tick(3, { step: 'owners' });
// ---- the table -----------------------------------------------------------------------------------------------------------------

// Counted over lots (primary rows); a piece takes its lot's class, so the set of classes is the same over every row.
const useClassCounts = new Map();
for (const l of primaryLots) useClassCounts.set(l.useClass, (useClassCounts.get(l.useClass) ?? 0) + 1);
const useClasses = [...useClassCounts.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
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
if (lotLicence !== null) {
  const statuses = [...new Set(lotLicence.filter((l) => l !== null).map((l) => l.status))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const licStatuses = ['', ...statuses.filter((s) => s !== '')];
  const statusIndex = new Map(licStatuses.map((s, i) => [s, i]));
  table.licType = lotLicence.map((l) => (l === null ? 0 : l.type));
  table.licStatus = lotLicence.map((l) => (l === null ? 0 : (statusIndex.get(l.status) ?? 0)));
  table.licHolder = lotLicence.map((l) => (l === null ? '' : l.holder));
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
// 0 for the primary row of a lot number, 1 for a further piece of it; the last column, after all the older ones.
table.piece = Array.from(pieces.piece);
// The liquor columns (after `piece`): every row carries its lot's count and category mask, a piece the same as its primary row.
if (liquor !== null) {
  table.liquor = lots.map((_, i) => liquorByLot.get(pieces.primaryOf[i])?.count ?? 0);
  table.liquorTypes = lots.map((_, i) => liquorByLot.get(pieces.primaryOf[i])?.mask ?? 0);
  table.liquorCategories = liquor.file.categories;
}
const tableBytes = Buffer.from(JSON.stringify(table));
check(ParcelTableSchema, JSON.parse(tableBytes.toString('utf8')), 'public/property/parcels-table.json');

p.tick(4, { step: 'table' });
// ---- buildings on lots ---------------------------------------------------------------------------------------------------------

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
  'scripts/lib/property-changes.mjs',
  'scripts/lib/property-report.mjs',
  'scripts/lib/city-records.mjs',
  'scripts/lib/tax-forfeit.mjs',
  'scripts/lib/cache-policy.mjs',
  'scripts/lib/vector.mjs',
  'scripts/lib/liquor-match.mjs',
  'scripts/lib/liquor-licences.mjs',
  'scripts/lib/places.mjs',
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
if (liquorPinned !== null) inputs[liquorPinned.manifest.file] = liquorPinned.manifest.sha256;
if (placesPinned !== null) inputs[placesPinned.manifest.file] = placesPinned.manifest.sha256;
for (const f of codeFiles) inputs[f] = sha256(readFileSync(here(f)));

// `parcels` stays the number of rows (map features) for older readers; `lots` is the number of distinct lot numbers, and every other count is over lots.
const lotRental = Array.from(pieces.primaries, (i) => rental[i]);
const counts = {
  parcels: lots.length,
  owners: owners.length,
  buildings: buildingRecords,
  buildingsLinked: linked,
  rentalLicensed: lotRental.filter((r) => r === RENTAL_LICENSED).length,
  rentalStandIn: lotRental.filter((r) => r === RENTAL_STAND_IN).length,
  lots: pieces.lots,
  features: pieces.features,
  piecesOfRepeatedLots: pieces.piecesOfRepeatedLots,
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
if (rosterManifest !== null)
  credits.push(`${rosterManifest.credit}, captured ${rosterManifest.capturedOn}. A lot is marked as a licensed rental only when an active licence matches its lot number or its street address.`);
else credits.push('No rental licence roster was available: lots are marked as stand-in rentals (residential, no homestead flag), which is a guess, not a licence.');
if (haveStatus) {
  credits.push(
    `${inspectionsPinned.manifest.credit}, captured ${inspectionsPinned.manifest.capturedOn}; ${permitsPinned.manifest.credit}, captured ${permitsPinned.manifest.capturedOn}; ${taxPinned.manifest.credit}, captured ${taxPinned.manifest.capturedOn}. ` +
      'The status of a lot is read from these records: condemned and vacant are inspection results, not city lists (the city publishes neither).',
  );
}

if (liquor !== null) {
  const m = liquorPinned.manifest;
  credits.push(
    `${m.credit}, captured ${m.capturedOn}: the yearly liquor licence renewal list (council file ${liquor.file.matter.file}, ${liquor.file.matter.date}). The list has no lot number: a licence is put on a lot by its own address note, by the name of a place on OpenStreetMap or by a council matter, and a placement can be wrong.`,
  );
}
if (placesPinned !== null) credits.push('© OpenStreetMap contributors (ODbL): the named places used to put liquor licences on lots.');

// The sidecar says these files are a cache: one entry per captured source, with the day its copy stops being fresh (the policy's interval after the
// manifest's capture date). The publisher is the name the page prints ("from St. Louis County").
const cacheSources = [{ name: 'lot records', publisher: 'St. Louis County', manifest: parcelsManifest }];
if (rosterManifest !== null) cacheSources.push({ name: 'rental licences', publisher: 'City of Duluth', manifest: rosterManifest });
if (haveStatus) {
  cacheSources.push({ name: 'inspections', publisher: 'City of Duluth', manifest: inspectionsPinned.manifest });
  cacheSources.push({ name: 'demolition permits', publisher: 'City of Duluth', manifest: permitsPinned.manifest });
  cacheSources.push({ name: 'tax records', publisher: 'St. Louis County', manifest: taxPinned.manifest });
}
if (liquorPinned !== null) cacheSources.push({ name: 'liquor licences', publisher: 'City of Duluth', manifest: liquorPinned.manifest });
if (placesPinned !== null) cacheSources.push({ name: 'named places', publisher: 'OpenStreetMap contributors', manifest: placesPinned.manifest });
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

// The premises file: one record per licence of the council's list, in its order. The point is the named place's position for a place-name match, else the lot's centre.
let premisesJson = null;
let premisesBytes = null;
let liquorCounts = null;
if (liquor !== null) {
  const { file, places, results } = liquor;
  const placeAt = new Map((places?.places ?? []).map((pl) => [`${pl.type}/${pl.id}`, pl]));
  const q = (v) => Math.round(v * PARCEL_POSITION_QUANTUM) + 0;
  premisesJson = {
    format: PREMISES_FORMAT,
    version: PREMISES_VERSION,
    matter: { file: file.matter.file, date: file.matter.date },
    categories: file.categories,
    licences: file.licences.map((l, i) => {
      const r = results[i];
      let point = null;
      if (r.lot >= 0) {
        const place = r.place === null ? undefined : placeAt.get(`${r.place.type}/${r.place.id}`);
        if (place === undefined) point = [lots[r.lot].box.cx, lots[r.lot].box.cy];
        else {
          const [x, y] = project(place.lon, place.lat);
          point = [q(x), q(y)];
        }
      }
      return { category: file.categories.indexOf(l.category), trade: l.tradeName, licensee: l.licensee, lot: r.lot, method: r.method, near: r.near ? 1 : 0, point };
    }),
  };
  check(PremisesJsonSchema, premisesJson, 'public/property/premises.json');
  premisesBytes = Buffer.from(`${JSON.stringify(premisesJson)}\n`);
  const by = (m) => results.filter((r) => r.method === m).length;
  liquorCounts = {
    licences: file.licences.length,
    byMethod: { address: by('address'), 'place-name': by('place-name'), 'matter-address': by('matter-address') },
    ambiguous: by('ambiguous'),
    unmatched: by('unmatched'),
    lots: liquorByLot.size,
    nearestLot: results.filter((r) => r.near).length,
    places: places?.places.length ?? 0,
    councilMatters: file.matters.length,
    matter: { file: file.matter.file, date: file.matter.date },
  };
}

const sidecar = {
  format: PARCELS_FORMAT,
  version: PARCELS_VERSION,
  capturedOn: parcelsManifest.capturedOn,
  grid,
  quantum: PARCEL_POSITION_QUANTUM,
  rentalBasis: basis,
  counts,
  ...(status === undefined ? {} : { status }),
  ...(liquorCounts === null ? {} : { liquor: liquorCounts }),
  table: { file: 'parcels-table.json', bytes: tableBytes.length, sha256: sha256(tableBytes) },
  buildings: { file: 'building-parcels.bin', bytes: linkBytes.length, sha256: sha256(linkBytes) },
  ...(premisesBytes === null ? {} : { premises: { file: 'premises.json', bytes: premisesBytes.length, sha256: sha256(premisesBytes) } }),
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

// ---- the changes ---------------------------------------------------------------------------------------------------------------------

const HISTORY_FILE = 'data/cache/property-history.jsonl';
const parseHistoryLine = (raw) => HistoryLineSchema.parse(raw);
const capturedNewest = newestCapture(cache.sources);
const historyExisting = existsSync(here(HISTORY_FILE)) ? parseHistory(readFileSync(here(HISTORY_FILE), 'utf8'), parseHistoryLine) : [];

/** The previous bake's table and sidecar (read before they are overwritten), or null with the reason when they cannot be compared. */
function readPrevious() {
  const sidecarFile = here('public/property/parcels.json');
  const tableFile = here('public/property/parcels-table.json');
  if (!existsSync(sidecarFile) || !existsSync(tableFile)) return { previous: null, why: 'there is no earlier bake to compare with' };
  const sidecarParsed = ParcelsJsonSchema.safeParse(JSON.parse(readFileSync(sidecarFile, 'utf8')));
  if (!sidecarParsed.success) return { previous: null, why: 'the earlier sidecar does not fit the page schema' };
  const previousTableBytes = readFileSync(tableFile);
  if (sha256(previousTableBytes) !== sidecarParsed.data.table.sha256) return { previous: null, why: 'the earlier table does not match its sidecar' };
  const tableParsed = ParcelTableSchema.safeParse(JSON.parse(previousTableBytes.toString('utf8')));
  if (!tableParsed.success) return { previous: null, why: 'the earlier table does not fit the page schema' };
  // The earlier premises file, when that bake had one (its sha256 checked against its sidecar): the liquor licences are compared only when both bakes have one.
  let premises = null;
  const ref = sidecarParsed.data.premises;
  if (ref !== undefined && existsSync(here(`public/property/${ref.file}`))) {
    const bytes = readFileSync(here(`public/property/${ref.file}`));
    const parsed = sha256(bytes) === ref.sha256 ? PremisesJsonSchema.safeParse(JSON.parse(bytes.toString('utf8'))) : null;
    if (parsed?.success) premises = parsed.data;
  }
  return { previous: { sidecar: sidecarParsed.data, table: tableParsed.data, premises }, why: '' };
}
const { previous, why: noPreviousWhy } = readPrevious();
const previousSources = previous === null ? [] : (previous.sidecar.cache?.sources ?? [{ name: 'lot records', capturedOn: previous.sidecar.capturedOn }]);
let appended = [];
let changesNote = `changes: ${noPreviousWhy || 'the new captures carry the same dates as the baked files they replace'}: no comparison, nothing appended`;
// A source added since the earlier bake (the liquor list and the named places came after the first five) is not a changed capture: only the sources both bakes have are compared.
if (previous !== null && capturesDiffer(previousSources, comparableSources(previousSources, cache.sources))) {
  const previousNewest = newestCapture(previousSources);
  if (capturedNewest < previousNewest) {
    changesNote = `changes: the new captures (${capturedNewest}) are older than the baked files (${previousNewest}): no comparison, nothing appended`;
  } else {
    const records = diffLotTables(previous.table, table, capturedNewest);
    if (previous.premises !== null && premisesJson !== null) {
      records.push(...diffPremises({ previous: { table: previous.table, premises: previous.premises }, next: { table, premises: premisesJson }, detectedOn: capturedNewest }));
      sortChanges(records);
    }
    appended = planHistoryAppend({ existing: historyExisting, key: runKeyOf(previous.sidecar.inputs, inputs), previousCapturedOn: previousNewest, capturedOn: capturedNewest, records });
    changesNote =
      appended.length === 0
        ? `changes: this comparison (${previousNewest} to ${capturedNewest}) is already in the history: nothing appended`
        : `changes: compared with the capture of ${previousNewest}: ${records.length} records appended (${JSON.stringify(Object.fromEntries([...new Set(records.map((r) => r.kind))].sort().map((k) => [k, records.filter((r) => r.kind === k).length])))})`;
  }
}
/** The council's liquor-titled matters for the dated list: a lot only when the title names the trade name of a licence that was placed on one. */
function councilRecords() {
  if (liquor === null) return [];
  const named = liquor.file.licences.map((l, i) => ({ tradeName: l.tradeName, licensee: l.licensee, lot: liquor.results[i].lot }));
  const lotOf = councilMatterLots(liquor.file.matters, named);
  return liquor.file.matters.map((m, i) => {
    const lot = lotOf[i];
    return { id: m.id, file: m.file, date: m.date, title: m.title, pin: lot >= 0 ? lots[lot].pin : '', addr: lot >= 0 ? lots[lot].addr : '' };
  });
}
const recentSelection = selectRecent({
  capturedOn: capturedNewest,
  lots: primaryLots.map((l) => ({ pin: l.pin, addr: l.addr })),
  inspections: rawInspections,
  permits: rawPermits,
  licences: rosterRaw,
  council: councilRecords(),
});
const changesJson = buildChangesJson({ history: [...historyExisting, ...appended], capturedOn: capturedNewest, selection: recentSelection });
const changesBytes = Buffer.from(`${JSON.stringify(changesJson, null, 2)}\n`);
check(ChangesJsonSchema, JSON.parse(changesBytes.toString('utf8')), 'public/property/changes.json');
const appendedText = historyText(appended, parseHistoryLine);

mkdirSync(here('public/property'), { recursive: true });
// The history is appended before the baked files are replaced: a run that stops between the two is repeated with the same run key and appends nothing twice.
if (appendedText !== '') appendFileSync(here(HISTORY_FILE), appendedText);
writeFileSync(here('public/property/changes.json'), changesBytes);
writeFileSync(here('public/property/parcels-table.json'), tableBytes);
writeFileSync(here('public/property/building-parcels.bin'), linkBytes);
writeFileSync(here('public/property/parcels.json'), sidecarBytes);
// The premises file exists only with the council's list; an older one is removed so the page never reads a file the sidecar does not name.
if (premisesBytes !== null) writeFileSync(here('public/property/premises.json'), premisesBytes);
else if (existsSync(here('public/property/premises.json'))) rmSync(here('public/property/premises.json'));

p.done({ lots: pieces.lots, owners: owners.length, linked });
// ---- the run's report (printed, not written) -------------------------------------------------------------------------------------

// Counts, sizes and hashes only: the log of a CI run is public. The named lists need `--show-owners` (scripts/lib/property-report.mjs).
const gz = (b) => gzipSync(b, { level: 9 }).length;
/** The licence holder most often named on the active licences of the lots of one owner (by rank); only called with `--show-owners`. */
const topHolder = (ownerRank) => {
  const tally = new Map();
  groups.forEach((g) => {
    if (lotOwner[g.members[0]] !== ownerRank) return;
    for (const m of g.members) {
      if (pieces.piece[m] === 1) continue;
      const lic = lotLicence?.[m];
      if (lic?.active && lic.holder !== '') tally.set(lic.holder, (tally.get(lic.holder) ?? 0) + 1);
    }
  });
  const best = [...tally.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  return best ? `${best[0]} (${best[1]})` : '';
};
const lines = reportLines(
  {
    basis,
    lots: {
      rows: lots.length,
      lots: pieces.lots,
      pieces: pieces.piecesOfRepeatedLots,
      repeatedLotNumbers: pieces.repeatedLotNumbers,
      noGeometry: primaryLots.filter((l) => l.rings.length === 0).length,
      homesteadY: primaryLots.filter((l) => l.homesteadFlag === 'Y').length,
      homesteadOther: primaryLots.filter((l) => l.homesteadFlag !== '' && l.homesteadFlag !== 'Y').length,
      disagreeingLots: disagreement.lots,
      disagreeingFields: disagreement.byField,
    },
    owners,
    buildings: { records: buildingRecords, linked },
    counts,
    roster: roster === null ? null : { records: roster.licences.length, dropped: roster.dropped, counts: match.counts },
    status:
      statusResult === null
        ? null
        : {
            perStatus: Object.fromEntries(STATUSES.map((s) => [s, statusResult.perStatus[s]])),
            demolition: statusResult.demolition,
            flags: statusResult.flags,
            condemnedOrVacantAlsoLicensed: statusResult.condemnedOrVacantAlsoLicensed,
            sources: status.sources,
          },
    liquor:
      liquor === null
        ? null
        : {
            ...liquorCounts,
            perCategory: liquor.file.categories.map((c) => [
              c,
              liquor.file.licences.filter((l) => l.category === c).length,
              liquor.file.licences.filter((l, i) => l.category === c && liquor.results[i].lot >= 0).length,
            ]),
            matched: liquor.file.licences.flatMap((l, i) => {
              const r = liquor.results[i];
              if (r.lot < 0) return [];
              const place = r.place === null ? undefined : liquor.places?.places.find((x) => x.type === r.place.type && x.id === r.place.id);
              return [
                {
                  method: r.method,
                  pass: r.pass ?? '',
                  via: r.via ?? '',
                  trade: l.tradeName,
                  placeName: place === undefined ? '' : `${place.name} (${place.type}/${place.id})`,
                  where: lots[r.lot].addr,
                  near: r.near,
                },
              ];
            }),
            notPlaced: liquor.file.licences.flatMap((l, i) =>
              liquor.results[i].lot >= 0 ? [] : [{ method: liquor.results[i].method, category: l.category, trade: l.tradeName, licensee: l.licensee }],
            ),
          },
    changesNote,
    recent: { window: recentSelection.window, counts: recentSelection.counts, kept: recentSelection.recent.length, skipped: recentSelection.skipped },
    files: [
      ['parcels.json', sidecarBytes],
      ['parcels-table.json', tableBytes],
      ['building-parcels.bin', linkBytes],
      ['changes.json', changesBytes],
      ...(premisesBytes === null ? [] : [['premises.json', premisesBytes]]),
    ].map(([name, bytes]) => ({ name, bytes: bytes.length, gzip: gz(bytes), sha256: sha256(bytes) })),
    useClasses: [...useClassCounts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
    topHolder,
  },
  { showOwners: SHOW_OWNERS, showPremises: SHOW_PREMISES },
);
for (const line of lines) console.log(line);
