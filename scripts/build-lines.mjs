#!/usr/bin/env node
// @manipulation build-lines
//   in:     the four pinned captures data/raw/lines-roads-primary.geojson, lines-roads-secondary.geojson, lines-rail.geojson (US Census TIGERweb) and
//           lines-bridges-osm.json (OpenStreetMap via Overpass) and lines-streets-local.geojson (TIGERweb local roads: Lake Avenue), checked against the updater manifests
//           data/raw/roads-rail-tiger-inputs.json (the four TIGERweb files) and data/raw/bridges-osm-inputs.json first; public/terrain/duluth.json and
//           duluth.png (the inner elevation grid and its Terrarium heights, for the water test)
//           (the manifests are parsed with their schema through scripts/lib/update/pinned.mjs; each TIGER file with the strict schema of its layer, scripts/lib/geojson.mjs;
//           the sidecar with the page's TerrainJsonSchema, scripts/lib/bake-gate.mjs)
//   out:    public/terrain/duluth-lines.json (interstates, US and state highways, Lake Avenue as class "street", railroads by operator, and bridges, in inner-grid pixel space, 1/8 pixel integers;
//           parsed with the page's own LinesJsonSchema before it is written, and nothing is written if the page could not read it)
//   effect: reduces (county and municipal roads are dropped; lines are clipped to the grid, joined where two meet end to end, simplified with Douglas-Peucker
//           at 10 m for roads and bridges and at RAIL_TOLERANCES_M for rail, and rounded to 1/8 pixel; where two kept routes run on identical geometry only
//           the higher class is kept)
// @pocTriage: not a throwaway. This is the committed, deterministic line bake, wired as `npm run build:lines` in package.json; nothing further to promote.
//
//   node scripts/build-lines.mjs
//
// PIXEL SPACE. Same as scripts/build-neighborhoods.mjs: x east, y south, pixels of the inner elevation grid from its north-west corner,
// projected with `lonLatToGlobalPx` of src/geo.ts, stored as integers of 1/8 pixel in flat [x0, y0, x1, y1, ...] arrays. Lines are cut at
// the grid's edge (0 to width, 0 to height), which is the crop the terrain covers.
//
// WATER. A cell of the inner grid is water when its Terrarium height is at or below `waterLevelM` plus 1 m. For each road and rail polyline,
// `water` lists `[a, b]` vertex index pairs (flat) of the stretches over water, found on the full-detail line (a segment is wet when at least
// half of the points sampled along it are) and kept as vertices through simplification, so the page can skip the ribbon there and let a bridge
// deck stand in. A bridge is `overWater` when any of its vertices sits on a water cell.
//
// ROUTES. TIGER type I, U and S roads are kept: "I-35", "US 53", "MN 61" (scripts/lib/lines.mjs `parseRoute`; a state route number is mapped to
// its state by a committed table, and an unknown number stops the bake). Segments of one route that meet end to end are joined where exactly two
// meet. Where two kept routes have identical geometry (I-535 and US 53 over the Blatnik Bridge) the interstate, then the US highway, keeps it.
//
// DETERMINISM. No clock, no Math.random, no network. The same inputs give the same bytes. The output is refused when it passes MAX_BYTES; rail
// is then simplified harder first (RAIL_TOLERANCES_M, in order), and the script says which tolerance it used.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { assertPageCanRead, parseTerrainSidecar } from './lib/bake-gate.mjs';
import { parseOverpassBridges, parseTigerLines } from './lib/geojson.mjs';
import { LinesJsonSchema, TerrainJsonSchema } from './lib/page-schemas.mjs';
import { readSourcePin } from './lib/update/pinned.mjs';
import { STREET_REF, chainBridges, finishLine, makeIsWater, parseRoute, parseTigerStreets, pickLandmarks, railOperator } from './lib/lines.mjs';
import { terrariumMetres } from './lib/terrarium.mjs';
import { clipPolyline, gridProjector, mergeTouching, metresPerPixel, polylineLength } from './lib/vector.mjs';

const MAX_BYTES = 350_000;
const ROAD_TOLERANCE_M = 10;
const BRIDGE_TOLERANCE_M = 10;
const RAIL_TOLERANCES_M = [10, 14, 20, 30];
const WATER_MARGIN_M = 1;
const JOIN_SNAP_PX = 0.02;
const CLASS_ORDER = { interstate: 0, us: 1, state: 2, street: 3 };
const OPERATOR_ORDER = ['BNSF', 'CN', 'CPKC', 'UP', 'North Shore Scenic', 'other'];

const here = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const round = (v, places) => Math.round(v * 10 ** places) / 10 ** places;

// ---- inputs ------------------------------------------------------------------------------------------------------------------

// The pins of the two registry sources the updater fetches (scripts/lib/update/pinned.mjs): each file is checked against its source's updater manifest.
const readText = (rel) => (existsSync(here(rel)) ? readFileSync(here(rel), 'utf8') : null);
const pins = ['roads-rail-tiger', 'bridges-osm'].map((key) => readSourcePin(key, { readText }));
const entries = pins.flatMap((pin) => pin.files.map((f) => ({ ...f, pin })));
const rawText = {};
for (const entry of entries) {
  const bytes = readFileSync(here(entry.file));
  if (sha256(bytes) !== entry.sha256 || bytes.length !== entry.bytes) {
    console.error(`STOP: ${entry.file} does not match data/raw/${entry.pin.source}-inputs.json (sha256 ${sha256(bytes)}, manifest ${entry.sha256}). Re-run capture:lines, or restore the file.`);
    process.exit(1);
  }
  rawText[entry.file] = bytes.toString('utf8');
}
const entryFor = (file) => entries.find((f) => f.file === `data/raw/${file}`);
const primary = parseTigerLines(rawText['data/raw/lines-roads-primary.geojson'], 2);
const secondary = parseTigerLines(rawText['data/raw/lines-roads-secondary.geojson'], 6);
const rail = parseTigerLines(rawText['data/raw/lines-rail.geojson'], 9);
const osm = parseOverpassBridges(rawText['data/raw/lines-bridges-osm.json']);
const streets = parseTigerStreets(rawText['data/raw/lines-streets-local.geojson']);

const gridJson = parseTerrainSidecar(TerrainJsonSchema, readFileSync(here('public/terrain/duluth.json'), 'utf8'), 'public/terrain/duluth.json');
const grid = { zoom: gridJson.zoom, originPx: { x: gridJson.originPx.x, y: gridJson.originPx.y }, width: gridJson.width, height: gridJson.height };
const pngBytes = readFileSync(here('public/terrain/duluth.png'));
const png = PNG.sync.read(pngBytes);
if (png.width !== grid.width || png.height !== grid.height) throw new Error(`duluth.png is ${png.width}x${png.height}, the grid is ${grid.width}x${grid.height}`);
const heights = new Float32Array(grid.width * grid.height);
for (let i = 0; i < heights.length; i++) heights[i] = terrariumMetres(png.data[4 * i], png.data[4 * i + 1], png.data[4 * i + 2]);
const isWater = makeIsWater(heights, grid.width, grid.height, gridJson.waterLevelM, WATER_MARGIN_M);

const project = gridProjector(grid);
const mPerPx = metresPerPixel(grid);
const kmPerPx = mPerPx / 1000;
const parts = (geometry) => (geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates);

// ---- roads ---------------------------------------------------------------------------------------------------------------------

// First pass: every kept segment, keyed by its geometry (either direction) so a stretch shared by two routes is kept once, by the higher class.
const geometryKey = (coords) => {
  const fwd = JSON.stringify(coords);
  const rev = JSON.stringify([...coords].reverse());
  return fwd < rev ? fwd : rev;
};
const candidates = [];
for (const [layer, collection] of [
  ['primary', primary],
  ['secondary', secondary],
]) {
  for (const f of collection.features) {
    const route = parseRoute(f.properties.NAME, f.properties.RTTYP);
    if (!route) continue;
    for (const coords of parts(f.geometry)) candidates.push({ layer, route, coords, name: f.properties.NAME });
  }
}
const best = new Map();
let sharedDropped = 0;
const sharedNotes = [];
for (const c of candidates) {
  const key = geometryKey(c.coords);
  const have = best.get(key);
  if (!have) {
    best.set(key, c);
    continue;
  }
  sharedDropped++;
  const keep = CLASS_ORDER[c.route.cls] < CLASS_ORDER[have.route.cls] ? c : have;
  const lose = keep === c ? have : c;
  best.set(key, keep);
  sharedNotes.push(`${lose.route.ref} (${lose.layer}) shares geometry with ${keep.route.ref} (${keep.layer}): kept as ${keep.route.ref}`);
}

const roadPieces = new Map(); // ref -> { cls, lines }
for (const c of best.values()) {
  const px = c.coords.map(([lon, lat]) => project(lon, lat));
  const entry = roadPieces.get(c.route.ref) ?? { cls: c.route.cls, lines: [] };
  entry.lines.push(...clipPolyline(px, grid.width, grid.height));
  roadPieces.set(c.route.ref, entry);
}

const roads = [];
const roadKm = new Map();
const routeCentroid = new Map();
const refOrder = [...roadPieces.keys()].sort((a, b) => CLASS_ORDER[roadPieces.get(a).cls] - CLASS_ORDER[roadPieces.get(b).cls] || a.localeCompare(b, 'en', { numeric: true }));
for (const ref of refOrder) {
  const { cls, lines } = roadPieces.get(ref);
  for (const dense of mergeTouching(lines, JOIN_SNAP_PX)) {
    const { points, water } = finishLine(dense, ROAD_TOLERANCE_M / mPerPx, isWater);
    if (points.length < 4) continue;
    roads.push({ ref, class: cls, points, water });
    roadKm.set(ref, (roadKm.get(ref) ?? 0) + polylineLength(dense) * kmPerPx);
    const c = routeCentroid.get(ref) ?? { x: 0, y: 0, n: 0 };
    for (const [x, y] of dense) {
      c.x += x;
      c.y += y;
      c.n++;
    }
    routeCentroid.set(ref, c);
  }
}

// Lake Avenue (a local street, so `parseRoute` drops it): its TIGER segments joined end to end, one road of class "street", after the routes.
{
  const lines = [];
  for (const f of streets.features)
    for (const coords of parts(f.geometry))
      lines.push(
        ...clipPolyline(
          coords.map(([lon, lat]) => project(lon, lat)),
          grid.width,
          grid.height,
        ),
      );
  let km = 0;
  for (const dense of mergeTouching(lines, JOIN_SNAP_PX)) {
    const { points, water } = finishLine(dense, ROAD_TOLERANCE_M / mPerPx, isWater);
    if (points.length < 4) continue;
    roads.push({ ref: STREET_REF, class: 'street', points, water });
    km += polylineLength(dense) * kmPerPx;
  }
  roadPieces.set(STREET_REF, { cls: 'street', lines });
  refOrder.push(STREET_REF);
  roadKm.set(STREET_REF, km);
}

// ---- rails ---------------------------------------------------------------------------------------------------------------------

const railPieces = new Map(); // operator -> lines
for (const f of rail.features) {
  const op = railOperator(f.properties.NAME);
  const lines = railPieces.get(op) ?? [];
  for (const coords of parts(f.geometry))
    lines.push(
      ...clipPolyline(
        coords.map(([lon, lat]) => project(lon, lat)),
        grid.width,
        grid.height,
      ),
    );
  railPieces.set(op, lines);
}
const railDense = [];
const railKm = new Map();
for (const op of OPERATOR_ORDER) {
  for (const dense of mergeTouching(railPieces.get(op) ?? [], JOIN_SNAP_PX)) {
    railDense.push({ operator: op, dense });
    railKm.set(op, (railKm.get(op) ?? 0) + polylineLength(dense) * kmPerPx);
  }
}
const finishRails = (tolM) =>
  railDense
    .map(({ operator, dense }) => ({ operator, ...finishLine(dense, tolM / mPerPx, isWater) }))
    .filter((r) => r.points.length >= 4)
    .map((r) => ({ operator: r.operator, points: r.points, water: r.water }));

// ---- bridges -------------------------------------------------------------------------------------------------------------------

const bridges = [];
let bridgePiecesDropped = 0;
for (const chain of chainBridges(osm.elements, project)) {
  for (const dense of clipPolyline(chain.points, grid.width, grid.height)) {
    const { points } = finishLine(dense, BRIDGE_TOLERANCE_M / mPerPx, null);
    if (points.length < 4) {
      bridgePiecesDropped++;
      continue;
    }
    bridges.push({
      kind: chain.kind,
      name: chain.name,
      movable: chain.movable,
      lengthKm: round(polylineLength(dense) * kmPerPx, 3),
      overWater: dense.some(([x, y]) => isWater(x, y)),
      wayIds: chain.wayIds,
      points,
    });
  }
}
const landmarks = pickLandmarks(bridges);
for (const [key, list] of landmarks) for (const i of list) bridges[i].landmark = key;
// `landmark` goes after `overWater` in the file.
const bridgesOut = bridges.map((b) => {
  const { kind, name, movable, lengthKm, overWater, landmark, wayIds, points } = b;
  return { kind, name, movable, lengthKm, overWater, ...(landmark ? { landmark } : {}), ways: wayIds, points };
});

// ---- the file ------------------------------------------------------------------------------------------------------------------

const code = {};
for (const p of ['scripts/build-lines.mjs', 'scripts/lib/vector.mjs', 'scripts/lib/lines.mjs', 'scripts/lib/geojson.mjs', 'scripts/lib/terrarium.mjs', 'src/geo.ts'])
  code[p] = sha256(readFileSync(here(p)));

const sources = [
  ['tiger-roads-primary', 'lines-roads-primary.geojson', 'US Census Bureau TIGER/Line, public domain'],
  ['tiger-roads-secondary', 'lines-roads-secondary.geojson', 'US Census Bureau TIGER/Line, public domain'],
  ['tiger-rail', 'lines-rail.geojson', 'US Census Bureau TIGER/Line, public domain'],
  ['osm-bridges', 'lines-bridges-osm.json', 'OpenStreetMap contributors, ODbL'],
  ['tiger-streets-local', 'lines-streets-local.geojson', 'US Census Bureau TIGER/Line, public domain'],
].map(([id, file, credit]) => {
  const e = entryFor(file);
  return { id, ...(e.query ? { query: e.query } : { url: e.url }), capturedOn: e.pin.capturedOn, rawSha256: e.sha256, credit, licence: e.pin.licence };
});

function assemble(rails, tolM) {
  const countPoints = (list) => list.reduce((s, l) => s + l.points.length / 2, 0);
  const header = {
    format: 'duluth-lines',
    version: 1,
    grid,
    quantum: 8,
    terrain: { file: 'public/terrain/duluth.png', sha256: sha256(pngBytes), waterLevelM: gridJson.waterLevelM, waterMarginM: WATER_MARGIN_M },
    tolerancesM: { road: ROAD_TOLERANCE_M, rail: tolM, bridge: BRIDGE_TOLERANCE_M },
    sources,
    code,
    counts: {
      roads: roads.length,
      rails: rails.length,
      bridges: bridgesOut.length,
      bridgesOverWater: bridgesOut.filter((b) => b.overWater).length,
      points: countPoints(roads) + countPoints(rails) + countPoints(bridgesOut),
    },
  };
  const block = (key, list) => `"${key}":[\n${list.map((x) => JSON.stringify(x)).join(',\n')}\n]`;
  const text = `${JSON.stringify(header).slice(0, -1)},${block('roads', roads)},${block('rails', rails)},${block('bridges', bridgesOut)}}\n`;
  return { bytes: Buffer.from(text), counts: header.counts };
}

let used = null;
for (const tolM of RAIL_TOLERANCES_M) {
  const rails = finishRails(tolM);
  const out = assemble(rails, tolM);
  used = { tolM, rails, ...out };
  if (out.bytes.length <= MAX_BYTES) break;
  console.warn(`rail at ${tolM} m gives ${out.bytes.length} bytes, over ${MAX_BYTES}; trying a coarser tolerance`);
}
if (used.bytes.length > MAX_BYTES) {
  console.error(`STOP: the file would be ${used.bytes.length} bytes, over the ${MAX_BYTES} byte budget even with rail at ${used.tolM} m. Report before raising a tolerance.`);
  process.exit(1);
}
// The page's own schema parses what is about to be written; a defect stops the bake here, before the file changes.
assertPageCanRead(LinesJsonSchema, used.bytes.toString('utf8'), 'public/terrain/duluth-lines.json');
writeFileSync(here('public/terrain/duluth-lines.json'), used.bytes);

// ---- report ---------------------------------------------------------------------------------------------------------------------

const lonLatOfPx = (x, y) => {
  // The page's inverse projection, written out: the centroid is only for this report.
  const n = 256 * 2 ** grid.zoom;
  const gx = x + grid.originPx.x;
  const gy = y + grid.originPx.y;
  return [(gx / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI];
};
console.log(`wrote public/terrain/duluth-lines.json: ${used.bytes.length} bytes, sha256 ${sha256(used.bytes)}`);
console.log(`counts ${JSON.stringify(used.counts)}; rail tolerance ${used.tolM} m; ${sharedDropped} shared segments dropped; ${bridgePiecesDropped} bridge pieces dropped as too short`);
for (const n of sharedNotes) console.log(`  shared: ${n}`);
console.log('roads (route, class, km inside the grid, centroid lon/lat):');
for (const ref of refOrder) {
  const c = routeCentroid.get(ref);
  const [lon, lat] = c ? lonLatOfPx(c.x / c.n, c.y / c.n) : [NaN, NaN];
  console.log(`  ${ref.padEnd(8)} ${roadPieces.get(ref).cls.padEnd(10)} ${round(roadKm.get(ref) ?? 0, 2)} km  (${lon.toFixed(3)}, ${lat.toFixed(3)})`);
}
console.log('rails (operator, km inside the grid):');
for (const op of OPERATOR_ORDER) console.log(`  ${op.padEnd(20)} ${round(railKm.get(op) ?? 0, 2)} km`);
console.log('bridges over water:');
for (const b of bridgesOut.filter((x) => x.overWater))
  console.log(`  ${b.kind} ${String(b.name).padEnd(40)} ${String(b.lengthKm).padStart(6)} km ${b.movable ? 'movable ' : ''}${b.landmark ? `landmark=${b.landmark} ` : ''}ways=${b.ways.join(',')}`);
console.log(`landmarks: ${[...landmarks].map(([k, v]) => `${k} x${v.length}`).join(', ') || 'none'}`);
