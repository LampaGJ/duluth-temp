#!/usr/bin/env node
// @manipulation build-openspace
//   in:     the pinned captures of scripts/capture-openspace.mjs (data/raw/openspace-parks.geojson, openspace-row-active.geojson, openspace-row-vacated.geojson,
//           openspace-centrelines.geojson; each sha256 checked against its updater manifest: data/raw/parks-city-inputs.json, data/raw/row-active-county-inputs.json,
//           data/raw/row-vacated-county-inputs.json, data/raw/road-centrelines-county-inputs.json), the pinned TIGER road lines of the lines capture
//           (data/raw/lines-roads-primary.geojson and lines-roads-secondary.geojson; sha256 checked against its updater manifest data/raw/roads-rail-tiger-inputs.json), the pinned OpenStreetMap ways of
//           the ways capture (data/cache/ways-osm.json, only when it is there; its sha256 is checked against data/raw/ways-inputs.json and the choice goes into the output header),
//           and public/terrain/duluth.json (the inner elevation grid: zoom, originPx, width, height)
//           (the manifests are parsed with their schemas, scripts/lib/inputs-manifest.mjs; each capture with the strict schema it was written under, scripts/lib/openspace-capture.mjs)
//   out:    public/property/parks.json (the City's park boundaries) and public/property/paper-lanes.json (the paper lanes this script derives), both in inner-grid pixel space as
//           integers of 1/16 pixel (parks) and 1/64 pixel (lanes); each is parsed with the page's own schema (src/scene/openSpaceData.ts) before it is written, and nothing is
//           written if the page could not read it
//   effect: reduces for the parks (clip to the grid, Douglas-Peucker at 3 m, then rounding; rings under 3 points dropped); reduces for the lanes: about 5,000 active right-of-way
//           parts become the few hundred that have no built road (the rule and its verdicts: scripts/lib/openspace.mjs; the counts of every verdict go into the header)
// @pocTriage: not a throwaway. This is the committed, deterministic open-space bake, wired as `npm run build:openspace` in package.json; nothing further to promote.
//
//   node scripts/build-openspace.mjs
//
// PIXEL SPACE. x east and y south, in pixels of the inner elevation grid measured from the crop's north-west corner, the projection being `lonLatToGlobalPx` of src/geo.ts,
// the same as the neighborhoods bake. The neighborhoods store 1/8 pixel (about 6.5 m); a paper lane is only 5 to 20 m wide, so a lane would wobble by its own width at that
// quantum: the lanes are stored at 1/64 pixel (about 0.8 m) and the parks at 1/16 (about 3.3 m), each file saying its own `quantum`. The rule runs in metres on the same plane
// (pixels times `metresPerPixel`), before any clipping or simplification.
//
// DETERMINISM. No clock, no Math.random, no network. The same pinned inputs give the same bytes.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { clipRingToRect } from './lib/areas.mjs';
import { assertPageCanRead, parseTerrainSidecar } from './lib/bake-gate.mjs';
import { parseTigerLines } from './lib/geojson.mjs';
import { parseInputsManifest } from './lib/inputs-manifest.mjs';
import { OPEN_SPACE_LAYERS, SOURCE_OF_LAYER, parseOpenSpaceFile } from './lib/openspace-capture.mjs';
import { PAPER_LANE_DEFAULTS, classifyRowType, findPaperLanes } from './lib/openspace.mjs';
import { TerrainJsonSchema } from './lib/page-schemas.mjs';
import { readSourcePin } from './lib/update/pinned.mjs';
import { gridProjector, metresPerPixel, simplifyRing } from './lib/vector.mjs';

// page-schemas.mjs registered the hook that lets Node read the page's extensionless imports, so the schemas of the files this script writes load from src/.
const { ParksJsonSchema, PaperLanesJsonSchema } = await import(pathToFileURL(fileURLToPath(new URL('../src/scene/openSpaceData.ts', import.meta.url))).href);

const here = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The shared pollable-progress helper (reports/.progress/build-openspace.json); a no-op where it is not installed, so the script still runs on another machine. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const STAGES = 5;
const stage = (await loadProgress())('build-openspace', { total: STAGES, everyN: 1 });

const PARK_QUANTUM = 16;
const LANE_QUANTUM = 64;
const PARK_SIMPLIFY_M = 3;
const LANE_SIMPLIFY_M = 0.4;
/** Whether a right-of-way with no usable ROW_TYPE (no type at all, or only "row") is a candidate. It is not: nothing says what the ground was for (see the report). */
const INCLUDE_UNSPECIFIED = false;
const MAX_BYTES = { parks: 260_000, lanes: 700_000 };

/** The words the legend shows with the layer. */
const NOTE =
  'Derived, not recorded: stretches of public right-of-way that St. Louis County lists as active and in which no built road was found (no road centreline within 6 m, from the county ' +
  'centrelines, Census roads and, where the map has them, OpenStreetMap roads, service roads and alleys). It means "no built road found here". It is not a survey and not legal advice on ' +
  'access. Vacated right-of-way is left out, and so are polygons that hold a road for part of their length and strips lying beside a road.';

/** Read a pinned input and stop when it no longer matches the manifest entry that pins it. */
function pinned(file, entry) {
  const bytes = readFileSync(here(file));
  if (sha256(bytes) !== entry.sha256 || bytes.length !== entry.bytes) {
    console.error(`STOP: ${file} does not match its manifest (sha256 ${sha256(bytes)}, manifest ${entry.sha256}). Re-run the capture, or restore the file.`);
    process.exit(1);
  }
  return bytes;
}

// ---- the grid and the pinned inputs -----------------------------------------------------------------------------------------------

const gridJson = parseTerrainSidecar(TerrainJsonSchema, readFileSync(here('public/terrain/duluth.json'), 'utf8'), 'public/terrain/duluth.json');
const grid = { zoom: gridJson.zoom, originPx: { x: gridJson.originPx.x, y: gridJson.originPx.y }, width: gridJson.width, height: gridJson.height };
const project = gridProjector(grid);
const mPerPx = metresPerPixel(grid);
/** [lon, lat] to pixels of the grid. */
const toPx = ([lon, lat]) => project(lon, lat);
/** [lon, lat] to metres on the grid's plane. */
const toM = (p) => {
  const [x, y] = toPx(p);
  return [x * mPerPx, y * mPerPx];
};

const sources = [];
/** The layer's pin: its source's updater manifest (scripts/lib/update/pinned.mjs), and the layer's features, checked against it. */
function openSpace(key) {
  const entry = readSourcePin(SOURCE_OF_LAYER[key], { readText: (rel) => (existsSync(here(rel)) ? readFileSync(here(rel), 'utf8') : null) });
  if (!entry.file.endsWith(`/${OPEN_SPACE_LAYERS[key].file}`)) throw new Error(`${entry.file} is not the file of the ${key} layer (${OPEN_SPACE_LAYERS[key].file})`);
  const features = parseOpenSpaceFile(pinned(entry.file, entry).toString('utf8'), key);
  sources.push({ file: entry.file, sha256: entry.sha256, capturedOn: entry.capturedOn, credit: entry.credit, licence: entry.licence });
  return features;
}
const parksFeatures = openSpace('parks');
const rowFeatures = openSpace('rowActive');
const vacatedFeatures = openSpace('rowVacated');
const centreFeatures = openSpace('centrelines');

const polygonsOf = (geometry) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates);
const linesOf = (geometry) => (geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates);

// ---- the built roads --------------------------------------------------------------------------------------------------------------

/** The built road centrelines in metres, and where each came from (for the header and the report). */
const builtLines = [];
const builtBy = {};
for (const f of centreFeatures) {
  // A "Virtual" line is an addressing aid with no road under it, and the one "Shoreline" is a water-access line: neither is a built road.
  if (f.properties.FeatureType !== 'Thoroughfare') continue;
  for (const l of linesOf(f.geometry)) builtLines.push(l.map(toM));
  builtBy.countyCentrelines = (builtBy.countyCentrelines ?? 0) + 1;
}
{
  // The roads of the lines capture: the pin of the registry source roads-rail-tiger (its updater manifest, scripts/lib/update/pinned.mjs).
  const pin = readSourcePin('roads-rail-tiger', { readText: (rel) => (existsSync(here(rel)) ? readFileSync(here(rel), 'utf8') : null) });
  for (const [file, layer, name] of [
    ['data/raw/lines-roads-primary.geojson', 2, 'tigerPrimary'],
    ['data/raw/lines-roads-secondary.geojson', 6, 'tigerSecondary'],
  ]) {
    const entry = pin.files.find((e) => e.file === file);
    if (!entry) throw new Error(`data/raw/roads-rail-tiger-inputs.json has no entry for ${file}`);
    const fc = parseTigerLines(pinned(file, entry).toString('utf8'), layer);
    for (const f of fc.features) for (const l of linesOf(f.geometry)) builtLines.push(l.map(toM));
    builtBy[name] = fc.features.length;
    sources.push({ file: entry.file, sha256: entry.sha256, capturedOn: pin.capturedOn, credit: pin.credit, licence: pin.licence });
  }
}
// OpenStreetMap: every drivable way, and every service road (an alley that exists is not a paper lane). Used only when the ways capture is pinned.
const OSM_BUILT = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
  'unclassified',
  'residential',
  'living_street',
  'service',
]);
let osmUsed = false;
if (existsSync(here('data/cache/ways-osm.json')) && existsSync(here('data/raw/ways-inputs.json'))) {
  const { parseWaysPinned } = await import('./lib/ways.mjs');
  const manifest = parseInputsManifest(readFileSync(here('data/raw/ways-inputs.json'), 'utf8'), 'data/raw/ways-inputs.json', 'duluth-ways-inputs');
  const entry = manifest.files.find((e) => e.file === 'data/cache/ways-osm.json');
  if (entry) {
    const ways = parseWaysPinned(pinned(entry.file, entry).toString('utf8')).elements;
    let n = 0;
    for (const w of ways) {
      if (!OSM_BUILT.has(w.tags.highway ?? '')) continue;
      if (typeof w.tags.tunnel === 'string' && w.tags.tunnel !== 'no') continue;
      builtLines.push(w.geometry.map(toM));
      n++;
    }
    builtBy.osmWays = n;
    osmUsed = true;
    sources.push({ file: entry.file, sha256: entry.sha256, capturedOn: entry.capturedOn ?? manifest.capturedOn, credit: entry.credit, licence: entry.licence });
  }
}

stage.tick(1, { stage: 'built roads read', lines: builtLines.length });

// ---- the right-of-way parts --------------------------------------------------------------------------------------------------------

const ringsM = (poly) => poly.filter((r) => r.length >= 4).map((r) => r.map(toM));
const rows = [];
let degenerateParts = 0;
for (const f of rowFeatures) {
  const cls = classifyRowType(f.properties.ROW_TYPE);
  for (const poly of polygonsOf(f.geometry)) {
    if ((poly[0]?.length ?? 0) < 4) {
      degenerateParts++;
      continue;
    }
    rows.push({ id: rows.length + 1, class: cls, fileNum: f.properties.FILE_NUM, juris: f.properties.ROAD_JURIS, rings: ringsM(poly) });
  }
}
const vacated = [];
for (const f of vacatedFeatures) for (const poly of polygonsOf(f.geometry)) if ((poly[0]?.length ?? 0) >= 4) vacated.push(ringsM(poly));

stage.tick(2, { stage: 'right-of-way read', parts: rows.length });
const found = findPaperLanes(rows, builtLines, vacated, { includeUnspecified: INCLUDE_UNSPECIFIED });
stage.tick(3, { stage: 'rule applied', paper: found.counts.paper });
const typeCounts = new Map();
for (const f of rowFeatures) {
  const t = (f.properties.ROW_TYPE ?? '').toLowerCase().replace(/\s+/g, ' ').trim() || '(none)';
  typeCounts.set(t, (typeCounts.get(t) ?? 0) + 1);
}

// ---- store ------------------------------------------------------------------------------------------------------------------------

/** Pixels to a stored ring: clipped to the grid, simplified, rounded to 1/quantum pixel, consecutive repeats removed. Null under three points. */
function storeRing(px, tolPx, quantum) {
  const clipped = clipRingToRect(px, grid.width, grid.height);
  if (clipped.length < 3) return null;
  const q = simplifyRing(clipped, tolPx).map(([x, y]) => [Math.round(x * quantum) + 0, Math.round(y * quantum) + 0]);
  const out = [];
  for (const p of q) {
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return out.length >= 3 ? out.flat() : null;
}

const round = (v, places) => Math.round(v * 10 ** places) / 10 ** places;

// Parks.
const parks = [];
let parksOutside = 0;
parksFeatures.forEach((f, i) => {
  const polygons = [];
  for (const poly of polygonsOf(f.geometry)) {
    const [outer, ...holes] = poly.filter((r) => r.length >= 4).map((r) => storeRing(r.slice(0, -1).map(toPx), PARK_SIMPLIFY_M / mPerPx, PARK_QUANTUM));
    if (!outer) continue;
    polygons.push([outer, ...holes.filter((h) => h !== null)]);
  }
  if (polygons.length === 0) {
    parksOutside++;
    return;
  }
  const text = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
  parks.push({
    id: i + 1,
    name: f.properties.PARK_NAME.trim(),
    type: text(f.properties.PARK_TYPE),
    district: text(f.properties.DISTRICT),
    acres: typeof f.properties.ACRES === 'number' ? round(f.properties.ACRES, 2) : null,
    polygons,
  });
});

// Paper lanes.
const lanes = [];
let lanesDropped = 0;
let holesDropped = 0;
for (const l of found.lanes) {
  const ring = storeRing(
    l.rings[0].map(([x, y]) => [x / mPerPx, y / mPerPx]),
    LANE_SIMPLIFY_M / mPerPx,
    LANE_QUANTUM,
  );
  if (!ring) {
    lanesDropped++;
    continue;
  }
  holesDropped += l.rings.length - 1;
  const [a, b] = l.axis;
  const axis = [a[0] / mPerPx, a[1] / mPerPx, b[0] / mPerPx, b[1] / mPerPx].map((v) => Math.round(v * LANE_QUANTUM) + 0);
  lanes.push({
    id: l.id,
    class: l.class,
    fileNum: typeof l.fileNum === 'string' && l.fileNum.trim() !== '' ? l.fileNum.trim() : null,
    ring,
    axis,
    lengthM: round(l.lengthM, 1),
    widthM: round(l.widthM, 1),
  });
}

// ---- write ------------------------------------------------------------------------------------------------------------------------

const code = {};
for (const p of [
  'scripts/build-openspace.mjs',
  'scripts/lib/openspace.mjs',
  'scripts/lib/openspace-capture.mjs',
  'scripts/lib/vector.mjs',
  'scripts/lib/areas.mjs',
  'scripts/lib/geojson.mjs',
  'src/geo.ts',
])
  code[p] = sha256(readFileSync(here(p)));
const parkSources = sources.filter((s) => s.file.endsWith('openspace-parks.geojson'));

const pointsOf = (rings) => rings.reduce((s, r) => s + r.length / 2, 0);
const parkRings = parks.reduce((s, p) => s + p.polygons.reduce((t, poly) => t + poly.length, 0), 0);
const parkPoints = parks.reduce((s, p) => s + p.polygons.reduce((t, poly) => t + pointsOf(poly), 0), 0);
const parkHeader = {
  format: 'duluth-parks',
  version: 1,
  grid,
  quantum: PARK_QUANTUM,
  sources: parkSources,
  code,
  counts: { parks: parks.length, polygons: parks.reduce((s, p) => s + p.polygons.length, 0), rings: parkRings, points: parkPoints },
};
const parkText = `${JSON.stringify(parkHeader).slice(0, -1)},"parks":[\n${parks.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`;

const byClass = {};
for (const l of lanes) byClass[l.class] = (byClass[l.class] ?? 0) + 1;
const c = found.counts;
const laneHeader = {
  format: 'duluth-paper-lanes',
  version: 1,
  grid,
  quantum: LANE_QUANTUM,
  rule: {
    tolM: PAPER_LANE_DEFAULTS.tolM,
    minAreaM2: PAPER_LANE_DEFAULTS.minAreaM2,
    minWidthM: PAPER_LANE_DEFAULTS.minWidthM,
    vacatedShare: PAPER_LANE_DEFAULTS.vacatedShare,
    builtShare: PAPER_LANE_DEFAULTS.builtShare,
    edgeReachM: PAPER_LANE_DEFAULTS.edgeReachM,
    edgeReachStreetM: PAPER_LANE_DEFAULTS.edgeReachStreetM,
    edgeShare: PAPER_LANE_DEFAULTS.edgeShare,
    includeUnspecified: INCLUDE_UNSPECIFIED,
  },
  note: NOTE,
  sources: sources.filter((s) => !s.file.endsWith('openspace-parks.geojson')),
  code,
  counts: {
    lanes: lanes.length,
    byClass,
    points: lanes.reduce((s, l) => s + l.ring.length / 2, 0),
    activeParts: c.rows,
    excluded: c.excluded,
    sliver: c.sliver,
    vacated: c.vacated,
    built: c.built,
    partlyBuilt: c.partlyBuilt,
    strip: c.strip,
    touching: c.touching,
  },
};
const laneText = `${JSON.stringify(laneHeader).slice(0, -1)},"lanes":[\n${lanes.map((l) => JSON.stringify(l)).join(',\n')}\n]}\n`;

for (const [what, text, schema, limit] of [
  ['public/property/parks.json', parkText, ParksJsonSchema, MAX_BYTES.parks],
  ['public/property/paper-lanes.json', laneText, PaperLanesJsonSchema, MAX_BYTES.lanes],
]) {
  const size = Buffer.byteLength(text);
  if (size > limit) {
    console.error(`STOP: ${what} would be ${size} bytes, over the ${limit} byte budget. Raise the simplification only after reporting it.`);
    process.exit(1);
  }
  // The page's own schema parses what is about to be written; a defect stops the bake here, before any file changes.
  assertPageCanRead(schema, text, what);
}
mkdirSync(here('public/property'), { recursive: true });
writeFileSync(here('public/property/parks.json'), parkText);
writeFileSync(here('public/property/paper-lanes.json'), laneText);
stage.done({ parks: parks.length, lanes: lanes.length });

const laneLengthKm = lanes.reduce((s, l) => s + l.lengthM, 0) / 1000;
console.log(`wrote public/property/parks.json: ${Buffer.byteLength(parkText)} bytes, sha256 ${sha256(Buffer.from(parkText))}`);
console.log(`  ${parks.length} parks (${parkParts()} polygons, ${parkPoints} points), ${parksOutside} outside the grid`);
console.log(`wrote public/property/paper-lanes.json: ${Buffer.byteLength(laneText)} bytes, sha256 ${sha256(Buffer.from(laneText))}`);
console.log(
  `  ${lanes.length} lanes (${JSON.stringify(byClass)}), ${laneHeader.counts.points} points, ${round(laneLengthKm, 1)} km long in all; ${lanesDropped} dropped by clipping, ${holesDropped} holes left out`,
);
console.log(
  `  right-of-way parts ${c.rows} (+${degenerateParts} degenerate outer rings dropped): excluded ${c.excluded} ${JSON.stringify(c.excludedByClass)}, sliver ${c.sliver}, vacated ${c.vacated}, built ${c.built}, partly built ${c.partlyBuilt}, strip beside a road ${c.strip}, paper ${c.paper} (touching ${c.touching})`,
);
console.log(`  built-road evidence: ${JSON.stringify(builtBy)} (${builtLines.length} lines); OpenStreetMap ${osmUsed ? 'used' : 'not pinned yet, not used'}`);
const top = [...typeCounts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 40);
console.log(`  top 40 ROW_TYPE spellings (active): ${top.map(([t, n]) => `${JSON.stringify(t)} ${n}=${classifyRowType(t === '(none)' ? null : t)}`).join('; ')}`);

function parkParts() {
  return parkHeader.counts.polygons;
}
