#!/usr/bin/env node
// @manipulation build-airports
//   in:     data/raw/airports-osm.json (OpenStreetMap via Overpass, pinned by scripts/capture-airports.mjs), checked against its updater manifest
//           data/raw/airports-osm-inputs.json first; public/terrain/duluth.json (the inner elevation grid: zoom, originPx, width, height)
//           (the manifest is parsed with its schema through scripts/lib/update/pinned.mjs; the sidecar with the page's TerrainJsonSchema, scripts/lib/bake-gate.mjs)
//   out:    public/terrain/duluth-airports.json (runways, taxiways, aprons and the modelled Duluth International buildings, in inner-grid pixel
//           space, 1/64 pixel integers; parsed with the page's own AirportsJsonSchema before it is written, and nothing is written if the page could not read it)
//   effect: reduces (features farther than AIRPORT_REACH_KM from Duluth International, Sky Harbor and Bong are dropped, and so are unpaved runways
//           and aprons that are not closed rings; a runway keeps only its two end nodes; taxiways and aprons are simplified with Douglas-Peucker at
//           1.5 m; every kept coordinate is rounded to 1/64 pixel)
// @pocTriage: not a throwaway. This is the committed, deterministic airport bake, wired as `npm run build:airports` in package.json.
//
//   node scripts/build-airports.mjs
//
// PIXEL SPACE. As scripts/build-lines.mjs: x east, y south, pixels of the inner elevation grid from its north-west corner, projected with
// `lonLatToGlobalPx` of src/geo.ts; stored as integers of 1/64 pixel (AIRPORT_QUANTUM) in flat [x0, y0, x1, y1, ...] arrays. A ring has no
// repeated closing point.
//
// RUNWAYS. A runway is drawn straight between its first and last node, `width` metres wide (else DEFAULT_RUNWAY_WIDTH_M), with the painted
// number of each end from its `ref` (`ends`: [number at the first point, number at the last]; scripts/lib/airports.mjs `runwayNumbers`).
//
// MODELS. The ways listed in scripts/lib/airports.mjs `MODELS`, their footprints unsimplified; scripts/build-buildings.mjs reads the same
// list to leave out the generic boxes under them.
//
// DETERMINISM. No clock, no Math.random, no network. The same inputs give the same bytes.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  AIRPORTS,
  AIRPORT_QUANTUM,
  AIRPORT_REACH_KM,
  DEFAULT_RUNWAY_WIDTH_M,
  assignAirport,
  bearingDeg,
  isPaved,
  modelRings,
  parseAirportsPinned,
  parseWidthM,
  quantiseLine,
  quantiseRing,
  runwayNumbers,
} from './lib/airports.mjs';
import { assertPageCanRead, parseTerrainSidecar } from './lib/bake-gate.mjs';
import { AirportsJsonSchema, TerrainJsonSchema } from './lib/page-schemas.mjs';
import { readSourcePin } from './lib/update/pinned.mjs';
import { distanceToSegment, gridProjector, metresPerPixel, simplifyPolyline, simplifyRing } from './lib/vector.mjs';

const SIMPLIFY_M = 1.5;
const MAX_BYTES = 120_000;

const here = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const round = (v, places) => Math.round(v * 10 ** places) / 10 ** places;
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

// ---- inputs ------------------------------------------------------------------------------------------------------------------

const manifest = readSourcePin('airports-osm', { readText: (rel) => (existsSync(here(rel)) ? readFileSync(here(rel), 'utf8') : null) });
const rawBytes = readFileSync(here(manifest.file));
if (sha256(rawBytes) !== manifest.sha256 || rawBytes.length !== manifest.bytes) {
  fail(`STOP: ${manifest.file} does not match data/raw/airports-osm-inputs.json (sha256 ${sha256(rawBytes)}, manifest ${manifest.sha256}). Re-run capture:airports, or restore the file.`);
}
const pinned = parseAirportsPinned(rawBytes.toString('utf8'));

const gridJson = parseTerrainSidecar(TerrainJsonSchema, readFileSync(here('public/terrain/duluth.json'), 'utf8'), 'public/terrain/duluth.json');
const grid = { zoom: gridJson.zoom, originPx: { x: gridJson.originPx.x, y: gridJson.originPx.y }, width: gridJson.width, height: gridJson.height };
const project = gridProjector(grid);
const mPerPx = metresPerPixel(grid);
const tolPx = SIMPLIFY_M / mPerPx;
const inGrid = (pts) => pts.every(([x, y]) => x >= 0 && x <= grid.width && y >= 0 && y <= grid.height);
const centroidLonLat = (g) => {
  let lon = 0;
  let lat = 0;
  for (const [a, b] of g) {
    lon += a;
    lat += b;
  }
  return [lon / g.length, lat / g.length];
};
const closed = (g) => g.length >= 4 && g[0][0] === g[g.length - 1][0] && g[0][1] === g[g.length - 1][1];

// ---- ground ------------------------------------------------------------------------------------------------------------------

const runways = [];
const taxiways = [];
const aprons = [];
const dropped = { farAway: 0, unpaved: 0, openApron: 0, outsideGrid: 0, unreadableRef: 0 };
const notes = [];
for (const e of pinned.elements) {
  const kind = e.tags.aeroway;
  if (kind !== 'runway' && kind !== 'taxiway' && kind !== 'apron') continue;
  const [clon, clat] = centroidLonLat(e.geometry);
  const airport = assignAirport(clon, clat);
  if (airport === null) {
    dropped.farAway++;
    continue;
  }
  const px = e.geometry.map(([lon, lat]) => project(lon, lat));
  if (!inGrid(px)) {
    dropped.outsideGrid++;
    continue;
  }
  if (kind === 'runway') {
    if (!isPaved(e.tags.surface)) {
      dropped.unpaved++;
      continue;
    }
    const a = e.geometry[0];
    const b = e.geometry[e.geometry.length - 1];
    const ends = runwayNumbers(e.tags.ref, bearingDeg(a[0], a[1], b[0], b[1]));
    if (ends === null) dropped.unreadableRef++;
    const pa = px[0];
    const pb = px[px.length - 1];
    let worst = 0;
    for (const p of px) worst = Math.max(worst, distanceToSegment(p, pa, pb));
    notes.push(
      `runway ${airport} ${e.tags.ref ?? '?'} way ${e.id}: ${round(Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) * mPerPx, 0)} m, its nodes stray at most ${round(worst * mPerPx, 1)} m from the straight line`,
    );
    runways.push({
      airport,
      way: e.id,
      ref: e.tags.ref ?? null,
      surface: e.tags.surface ?? null,
      widthM: parseWidthM(e.tags.width, DEFAULT_RUNWAY_WIDTH_M),
      ends: ends ?? [0, 0],
      points: quantiseLine([pa, pb]),
    });
  } else if (kind === 'taxiway') {
    const fallback = AIRPORTS.find((x) => x.key === airport).taxiwayWidthM;
    const points = quantiseLine(simplifyPolyline(px, tolPx));
    if (points.length < 4) continue;
    taxiways.push({ airport, way: e.id, widthM: parseWidthM(e.tags.width, fallback), points });
  } else {
    if (!closed(e.geometry)) {
      dropped.openApron++;
      continue;
    }
    const ring = quantiseRing(simplifyRing(px, tolPx));
    if (ring.length < 6) continue;
    aprons.push({ airport, way: e.id, ring });
  }
}
const byAirport = (list) => {
  const order = AIRPORTS.map((a) => a.key);
  return list.sort((p, q) => order.indexOf(p.airport) - order.indexOf(q.airport) || p.way - q.way);
};
byAirport(runways);
byAirport(taxiways);
byAirport(aprons);

// ---- models ------------------------------------------------------------------------------------------------------------------

const models = modelRings(pinned).map(({ model, name, ring }) => {
  const px = ring.map(([lon, lat]) => project(lon, lat));
  if (!inGrid(px)) fail(`STOP: modelled building way ${model.way} lies outside the grid`);
  return { kind: model.kind, way: model.way, name, heightM: model.heightM, ring: quantiseRing(px) };
});

// ---- the file ----------------------------------------------------------------------------------------------------------------

const code = {};
for (const p of ['scripts/build-airports.mjs', 'scripts/lib/airports.mjs', 'scripts/lib/vector.mjs', 'src/geo.ts']) code[p] = sha256(readFileSync(here(p)));
const countPoints = (list, key) => list.reduce((s, l) => s + l[key].length / 2, 0);
const header = {
  format: 'duluth-airports',
  version: 1,
  grid,
  quantum: AIRPORT_QUANTUM,
  params: { simplifyM: SIMPLIFY_M, reachKm: AIRPORT_REACH_KM, defaultRunwayWidthM: DEFAULT_RUNWAY_WIDTH_M },
  sources: [{ id: 'osm-airports', query: manifest.query, capturedOn: manifest.capturedOn, rawSha256: manifest.sha256, credit: 'OpenStreetMap contributors', licence: manifest.licence }],
  code,
  airports: AIRPORTS.map((a) => ({ key: a.key, name: a.name })),
  counts: {
    runways: runways.length,
    taxiways: taxiways.length,
    aprons: aprons.length,
    models: models.length,
    points: countPoints(runways, 'points') + countPoints(taxiways, 'points') + countPoints(aprons, 'ring') + countPoints(models, 'ring'),
    dropped,
  },
};
const block = (key, list) => `"${key}":[\n${list.map((x) => JSON.stringify(x)).join(',\n')}\n]`;
const bytes = Buffer.from(`${JSON.stringify(header).slice(0, -1)},${block('runways', runways)},${block('taxiways', taxiways)},${block('aprons', aprons)},${block('models', models)}}\n`);
if (bytes.length > MAX_BYTES) fail(`STOP: the file would be ${bytes.length} bytes, over the ${MAX_BYTES} byte budget. Report before raising it.`);
// The page's own schema parses what is about to be written; a defect stops the bake here, before the file changes.
try {
  assertPageCanRead(AirportsJsonSchema, bytes.toString('utf8'), 'public/terrain/duluth-airports.json');
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}
writeFileSync(here('public/terrain/duluth-airports.json'), bytes);

console.log(`wrote public/terrain/duluth-airports.json: ${bytes.length} bytes, sha256 ${sha256(bytes)}`);
console.log(`counts ${JSON.stringify(header.counts)}`);
for (const n of notes) console.log(`  ${n}`);
for (const r of runways) console.log(`  ${r.airport} runway ${r.ref} ends ${r.ends.join('/')} width ${r.widthM} m`);
for (const m of models) console.log(`  model ${m.kind} way ${m.way} ${m.name ?? ''} ${m.heightM} m, ${m.ring.length / 2} corners`);
