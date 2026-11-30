#!/usr/bin/env node
// @manipulation build-buildings
//   in:     data/cache/buildings-overture.ndjson (the cached Overture Maps capture; not committed; its sha256 is checked against data/raw/buildings-inputs.json first),
//           public/terrain/duluth.json + duluth.png (the inner elevation grid: zoom, originPx, width, height, waterLevelM, and the Terrarium heights for the water test),
//           data/raw/airports-osm.json (the footprints of the modelled airport buildings, scripts/lib/airports.mjs `MODELS`; checked against its updater manifest data/raw/airports-osm-inputs.json)
//           (both manifests are parsed with their schemas, scripts/lib/inputs-manifest.mjs; the sidecar with the page's TerrainJsonSchema, scripts/lib/bake-gate.mjs)
//   out:    public/terrain/duluth-buildings.bin (8-byte building records, largest first) + public/terrain/duluth-buildings.json (layout, counts, percentiles, prefix table, source, code hashes;
//           the sidecar is parsed with the page's own BuildingsJsonSchema and the records are read by the page's own decodeBuildings before either is written, and nothing is written if the page could not read them)
//   effect: reduces (about 98,000 footprints become one record each: the largest part of a MultiPolygon, a rectangle of the same area; footprints under the minimum area,
//           centres outside the grid and centres on open water are dropped, and so are the boxes whose centre lies under a modelled airport building
//           (inside its footprint or within MODEL_MARGIN_M of it), so the model and a box never draw in one place; the counts of each are recorded)
// @pocTriage: not a throwaway. This is the committed, deterministic buildings bake, wired as `npm run build:buildings` in package.json; nothing further to promote.
//
//   node scripts/build-buildings.mjs [--min-area 40]
//
// RECORD (8 bytes, little-endian): u16 x, u16 y (the rectangle's centre in pixels of the inner elevation grid, x east and y south, times 8), u8 widthQ, u8 depthQ
// (side lengths: round(sqrt(metres) x 12), clamped to 255, the longer side is the width), u8 angleQ (direction of the width axis, clockwise from east, in steps of
// 180 / 256 degrees) and u8 heightQ (round(metres x 2)).
//
// FOOTPRINT. Each footprint is projected to grid pixels and measured in metres at the grid's centre-latitude scale (`metresPerPixel`, the figure the page uses for its
// world units; Web Mercator stretches by under 0.5% across this map). Its minimum-area bounding rectangle is found over the convex hull, then both sides are scaled by one
// factor so that width x depth equals the footprint area (an L-shaped building is not overstated). A MultiPolygon uses its largest part.
//
// HEIGHT. The Overture `height` when it is at least 2.5 m (modelled, not surveyed); else `num_floors` x 3.2 m; else 4, 6 or 9 m by footprint area (under 150 m2, up to
// 1,000 m2, over). Clamped to 2.5 .. 120 m. The sidecar counts the buildings that took each path.
//
// ORDER. Largest first by height x sqrt(area), ties by id, so the page can draw a prefix of the file as a level of detail. The sidecar's `prefix` table says, for the
// top 2,000, 10,000, 30,000 and all, how many records there are and the smallest footprint and height in each.
//
// WATER. The same test as scripts/lib/lines.mjs: a cell at or below the water level plus 1 m. A building whose centre is on water is still kept when a cell within one cell
// of it is land (a pier); the sidecar counts those.
//
// BUDGETS. At most 110,000 records and 880,000 bytes. Over either, the footprint minimum is raised in steps of 5 m2 (never above 80 m2) and the run says so.
//
// DETERMINISM. No clock, no Math.random, no network. The same cached capture gives the same bytes.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { z } from 'zod';
import { globalPxToLonLat } from '../src/geo.ts';
import {
  BUILDING_RECORD_BYTES,
  BUILDINGS_LAYOUT_VERSION,
  BuildingRowSchema,
  HEIGHT_SCALE,
  ANGLE_STEPS,
  MAX_BIN_BYTES,
  MAX_MIN_FOOTPRINT_M2,
  MAX_RECORDS,
  MIN_FOOTPRINT_M2,
  POSITION_QUANTUM,
  SIZE_SCALE,
  decodeRecord,
  dropReason,
  footprintOf,
  heightFor,
  orderByImportance,
  packBuildings,
  percentile,
  prefixTable,
  underModel,
} from './lib/buildings.mjs';
import { modelRings, parseAirportsPinned } from './lib/airports.mjs';
import { assertPageCanRead, parseTerrainSidecar } from './lib/bake-gate.mjs';
import { BUILDINGS_LICENCE, OVERTURE_RELEASE } from './lib/buildings-capture.mjs';
import { parseInputsManifest } from './lib/inputs-manifest.mjs';
import { makeIsWater } from './lib/lines.mjs';
import { BuildingsJsonSchema, TerrainJsonSchema, decodeBuildings as pageDecodeBuildings } from './lib/page-schemas.mjs';
import { terrariumMetres } from './lib/terrarium.mjs';
import { readSourcePin } from './lib/update/pinned.mjs';
import { gridProjector, metresPerPixel } from './lib/vector.mjs';

const PREFIX_THRESHOLDS = [2000, 10_000, 30_000];
const WATER_MARGIN_M = 1;
const MIN_AREA_STEP_M2 = 5;
/** A box centred this close outside a modelled airport building's outline is left out too (a footprint traced a little differently). */
const MODEL_MARGIN_M = 4;

const here = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const round = (v, places) => Math.round(v * 10 ** places) / 10 ** places;
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

function parseArgs(argv) {
  const at = argv.indexOf('--min-area');
  if (at === -1) return { minArea: MIN_FOOTPRINT_M2 };
  const v = Number(argv[at + 1]);
  if (!(v >= MIN_FOOTPRINT_M2 && v <= MAX_MIN_FOOTPRINT_M2)) fail(`--min-area must be ${MIN_FOOTPRINT_M2} to ${MAX_MIN_FOOTPRINT_M2} (square metres)`);
  return { minArea: v };
}
const { minArea: startMinArea } = parseArgs(process.argv.slice(2));

// ---- inputs ------------------------------------------------------------------------------------------------------------------

// The pin of the data updater (`duluth-updater-inputs`, scripts/lib/update/assemble.mjs): the file, its count, bytes and sha256, the capture date and the credit. The
// release and the licence are not in it: they are the constants of scripts/lib/buildings-capture.mjs, the SQL's own.
const manifest = parseInputsManifest(readFileSync(here('data/raw/buildings-inputs.json'), 'utf8'), 'data/raw/buildings-inputs.json', 'duluth-updater-inputs');
const cachePath = here(manifest.file);
if (!existsSync(cachePath)) fail(`${manifest.file} is missing. Run: npm run capture:buildings -- --date YYYY-MM-DD`);
const cacheBytes = readFileSync(cachePath);
if (sha256(cacheBytes) !== manifest.sha256 || cacheBytes.length !== manifest.bytes) {
  fail(`STOP: ${manifest.file} does not match data/raw/buildings-inputs.json (sha256 ${sha256(cacheBytes)}, manifest ${manifest.sha256}). Run npm run capture:buildings again, or restore the file.`);
}

const gridJson = parseTerrainSidecar(TerrainJsonSchema, readFileSync(here('public/terrain/duluth.json'), 'utf8'), 'public/terrain/duluth.json');
const grid = { zoom: gridJson.zoom, originPx: { x: gridJson.originPx.x, y: gridJson.originPx.y }, width: gridJson.width, height: gridJson.height };
if (typeof gridJson.waterLevelM !== 'number') fail('the inner elevation sidecar has no waterLevelM');
const pngBytes = readFileSync(here('public/terrain/duluth.png'));
if (sha256(pngBytes) !== gridJson.outputSha256) fail('public/terrain/duluth.png does not match the outputSha256 in public/terrain/duluth.json');
const png = PNG.sync.read(pngBytes);
if (png.width !== grid.width || png.height !== grid.height) fail(`duluth.png is ${png.width}x${png.height}, its sidecar says ${grid.width}x${grid.height}`);
const heights = new Float32Array(grid.width * grid.height);
for (let i = 0; i < heights.length; i++) heights[i] = terrariumMetres(png.data[4 * i], png.data[4 * i + 1], png.data[4 * i + 2]);
const isWater = makeIsWater(heights, grid.width, grid.height, gridJson.waterLevelM, WATER_MARGIN_M);

const project = gridProjector(grid);
const mPerPx = metresPerPixel(grid);

// The modelled airport buildings' footprints, in grid pixels: no generic box is kept under one.
const airportsManifest = readSourcePin('airports-osm', { readText: (rel) => (existsSync(here(rel)) ? readFileSync(here(rel), 'utf8') : null) });
const airportsBytes = readFileSync(here(airportsManifest.file));
if (sha256(airportsBytes) !== airportsManifest.sha256) fail(`STOP: ${airportsManifest.file} does not match data/raw/airports-osm-inputs.json. Re-run capture:airports, or restore the file.`);
const modelPx = modelRings(parseAirportsPinned(airportsBytes.toString('utf8'))).map((m) => m.ring.map(([lon, lat]) => project(lon, lat)));

// ---- footprints (computed once; the drop rules and the budget loop reuse them) --------------------------------------------------

const lines = cacheBytes.toString('utf8').trimEnd().split('\n');
const buildings = [];
for (let i = 0; i < lines.length; i++) {
  const parsed = BuildingRowSchema.safeParse(JSON.parse(lines[i]));
  if (!parsed.success) fail(`${manifest.file} line ${i + 1} is not a building row: ${z.prettifyError(parsed.error)}`);
  const row = parsed.data;
  const f = footprintOf(row.geometry, project, mPerPx);
  const h = heightFor({ height: row.height, numFloors: row.num_floors, areaM2: f.areaM2 });
  buildings.push({ id: row.id, ...f, heightM: h.metres, heightPath: h.path });
}
if (buildings.length !== manifest.records) fail(`the cache holds ${buildings.length} rows, the manifest says ${manifest.records}`);

// ---- drop rules, ordering, budgets -----------------------------------------------------------------------------------------------

function select(minAreaM2) {
  const dropped = { tooSmall: 0, outsideGrid: 0, onWater: 0, underAirportModel: 0 };
  let keptOnPier = 0;
  const kept = [];
  for (const b of buildings) {
    const d = dropReason({ areaM2: b.areaM2, cx: b.cxPx, cy: b.cyPx }, { width: grid.width, height: grid.height, minAreaM2, isWater });
    if (d.reason !== null) {
      dropped[d.reason]++;
      continue;
    }
    if (underModel(b.cxPx, b.cyPx, modelPx, MODEL_MARGIN_M / mPerPx)) {
      dropped.underAirportModel++;
      continue;
    }
    if (d.pier) keptOnPier++;
    kept.push(b);
  }
  return { kept: orderByImportance(kept), dropped, keptOnPier };
}

let minAreaM2 = startMinArea;
let chosen = select(minAreaM2);
while (chosen.kept.length > MAX_RECORDS || chosen.kept.length * BUILDING_RECORD_BYTES > MAX_BIN_BYTES) {
  const over = `${chosen.kept.length} records (${chosen.kept.length * BUILDING_RECORD_BYTES} bytes) at a minimum footprint of ${minAreaM2} m2`;
  if (minAreaM2 >= MAX_MIN_FOOTPRINT_M2)
    fail(
      `STOP: ${over} is over the budget of ${MAX_RECORDS} records and ${MAX_BIN_BYTES} bytes, and the minimum footprint is already at its limit of ${MAX_MIN_FOOTPRINT_M2} m2. Report this; do not raise the budget silently.`,
    );
  console.log(`over budget: ${over}; raising the minimum footprint by ${MIN_AREA_STEP_M2} m2`);
  minAreaM2 = Math.min(MAX_MIN_FOOTPRINT_M2, minAreaM2 + MIN_AREA_STEP_M2);
  chosen = select(minAreaM2);
}
const { kept, dropped, keptOnPier } = chosen;
if (kept.length === 0) fail('STOP: no building is left after the drop rules');

const byHeightPath = { height: 0, floors: 0, default: 0 };
for (const b of kept) byHeightPath[b.heightPath]++;

// A centre inside the grid can round up to the grid's own edge (874.95 px x 8 = 6999.6 -> 7000): keep it on the last step inside.
const maxXQ = grid.width * POSITION_QUANTUM - 1;
const maxYQ = grid.height * POSITION_QUANTUM - 1;
const records = kept.map((b) => ({
  xQ: Math.min(maxXQ, Math.round(b.cxPx * POSITION_QUANTUM)),
  yQ: Math.min(maxYQ, Math.round(b.cyPx * POSITION_QUANTUM)),
  widthM: b.widthM,
  depthM: b.depthM,
  angleDeg: b.angleDeg,
  heightM: b.heightM,
}));
const bin = packBuildings(records);

const stats = (values) => {
  const sorted = Float64Array.from(values).sort();
  return { p50: round(percentile(sorted, 50), 1), p90: round(percentile(sorted, 90), 1), p99: round(percentile(sorted, 99), 1), max: round(sorted[sorted.length - 1], 1) };
};
const prefix = prefixTable(kept, [...PREFIX_THRESHOLDS, kept.length]).map((r) => ({ count: r.count, minAreaM2: round(r.minAreaM2, 1), minHeightM: round(r.minHeightM, 1) }));

const code = {};
for (const p of ['scripts/build-buildings.mjs', 'scripts/lib/buildings.mjs', 'scripts/lib/vector.mjs', 'scripts/lib/lines.mjs', 'scripts/lib/terrarium.mjs', 'scripts/lib/airports.mjs', 'src/geo.ts'])
  code[p] = sha256(readFileSync(here(p)));

const header = {
  format: 'duluth-buildings',
  version: BUILDINGS_LAYOUT_VERSION,
  record: { bytes: BUILDING_RECORD_BYTES, layout: ['u16 x', 'u16 y', 'u8 widthQ', 'u8 depthQ', 'u8 angleQ', 'u8 heightQ'] },
  encoding: { positionQuantum: POSITION_QUANTUM, sizeScale: SIZE_SCALE, angleSteps: ANGLE_STEPS, heightScale: HEIGHT_SCALE },
  grid,
  quantum: POSITION_QUANTUM,
  params: { minFootprintM2: minAreaM2, waterMarginM: WATER_MARGIN_M, maxRecords: MAX_RECORDS, maxBinBytes: MAX_BIN_BYTES, order: 'heightM x sqrt(areaM2) descending, ties by id' },
  counts: { input: buildings.length, total: kept.length, byHeightPath, dropped, keptOnPier },
  stats: { heightM: stats(kept.map((b) => b.heightM)), areaM2: stats(kept.map((b) => b.areaM2)) },
  prefix,
  source: { release: OVERTURE_RELEASE, capturedOn: manifest.capturedOn, rawSha256: manifest.sha256, rows: manifest.records, credit: manifest.credit, licence: BUILDINGS_LICENCE },
  airportModels: { file: airportsManifest.file, rawSha256: airportsManifest.sha256, models: modelPx.length, marginM: MODEL_MARGIN_M },
  code,
  bin: { file: 'duluth-buildings.bin', bytes: bin.length, sha256: sha256(bin) },
};

const jsonBytes = Buffer.from(`${JSON.stringify(header, null, 2)}\n`);
// The page's own schema parses the sidecar about to be written, and the page's own decoder reads the records about to be written
// (it refuses a length that is not count x 8 bytes); a defect stops the bake here, before either file changes.
try {
  assertPageCanRead(BuildingsJsonSchema, jsonBytes.toString('utf8'), 'public/terrain/duluth-buildings.json');
  pageDecodeBuildings(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength), kept.length);
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}
writeFileSync(here('public/terrain/duluth-buildings.bin'), bin);
writeFileSync(here('public/terrain/duluth-buildings.json'), jsonBytes);

console.log(`wrote public/terrain/duluth-buildings.bin: ${bin.length} bytes, sha256 ${header.bin.sha256}`);
console.log(`wrote public/terrain/duluth-buildings.json: ${jsonBytes.length} bytes, sha256 ${sha256(jsonBytes)}`);
console.log(
  `${kept.length} records from ${buildings.length} footprints (minimum footprint ${minAreaM2} m2); height paths ${JSON.stringify(byHeightPath)}; dropped ${JSON.stringify(dropped)}; kept on a pier ${keptOnPier}`,
);
console.log(`height m ${JSON.stringify(header.stats.heightM)}; area m2 ${JSON.stringify(header.stats.areaM2)}`);
console.log(`prefix ${JSON.stringify(prefix)}`);
console.log('the ten most important buildings (centre lon, lat; width x depth m; height m):');
const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
for (let i = 0; i < Math.min(10, kept.length); i++) {
  const r = decodeRecord(view, i * BUILDING_RECORD_BYTES);
  const ll = globalPxToLonLat(grid.originPx.x + r.xQ / POSITION_QUANTUM, grid.originPx.y + r.yQ / POSITION_QUANTUM, grid.zoom);
  console.log(`  ${i + 1}. ${ll.lon.toFixed(5)}, ${ll.lat.toFixed(5)}  ${r.widthM.toFixed(0)} x ${r.depthM.toFixed(0)} m  ${r.heightM.toFixed(1)} m`);
}
