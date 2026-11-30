#!/usr/bin/env node
// @manipulation capture-lines
//   in:     three US Census TIGERweb responses (primary roads, secondary roads, railroads) and one OpenStreetMap Overpass response
//           (bridge ways: roads from motorway to tertiary, and railways), all for the map box west -92.45, east -91.85, south 46.60, north 46.95,
//           the TIGERweb ones with ONLY the fields the bake reads (`outFields=NAME,RTTYP,MTFCC` for roads, `NAME,MTFCC` for railroads: TIGER_LINE_LAYERS
//           in scripts/lib/geojson.mjs, which also makes the response schema strict);
//           one TIGERweb local-roads response (layer 8: Lake Avenue to the Aerial Lift Bridge, a small box round the bridge, NAME and MTFCC only)
//   out:    data/raw/lines-roads-primary.geojson, lines-roads-secondary.geojson, lines-rail.geojson, lines-bridges-osm.json,
//           lines-streets-local.geojson (the response bytes, unchanged)
//           + data/raw/lines-inputs.json (per file: url or query, date, bytes, sha256, feature count, credit, licence; checked against
//           the manifest schema in scripts/lib/inputs-manifest.mjs before it is written)
//   effect: preserves (the raw bytes are written exactly as received; each response is parsed with a strict Zod 4 schema first, so an attribute the bake
//           does not read fails the capture, and nothing is written if any response does not fit)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind `npm run build:lines`.
//
//   node scripts/capture-lines.mjs --date YYYY-MM-DD [--update] [--only <name>[,<name>...]]
//
// `--only <name>[,<name>...]` fetches the named files (roads-primary, roads-secondary, rail, bridges-osm, streets-local) and rewrites only their
// entries in the manifest, so the other pinned captures are not fetched again and stay byte-identical. Those entries then carry their own `capturedOn`.
//
// The date is required and goes into the manifest; this script never reads the clock. The services can change without notice, so if
// any newly fetched file differs from the committed one the script STOPS before writing anything unless `--update` is passed. (An
// Overpass answer carries the time of its database snapshot in its header, so it differs on every run: re-capturing needs `--update`.)
// Overpass is flaky (502 and 504 are common): at most 3 attempts in all, alternating between the main server and one mirror, with a
// fixed 5 s wait between them, then the script stops with a plain message. Never edit a raw file by hand: change this script and run it again.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { captureArgs, comparePinned, fetchBytes, sha256 } from './lib/capture.mjs';
import { parseOverpassBridges, parseTigerLines, tigerLinesUrl } from './lib/geojson.mjs';
import { serialiseInputsManifest, parseInputsManifest } from './lib/inputs-manifest.mjs';
import { STREET_NAMES, parseTigerStreets } from './lib/lines.mjs';

const BOX = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };
const TIGER_BASE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer';

// Lake Avenue: the local-roads layer (8, "Local Roads"), a small box round the Aerial Lift Bridge (46.7790, -92.0929), the two TIGER
// names of Lake Avenue (downtown to Canal Park, and over the bridge onto Park Point), and ONLY the fields the bake reads: never outFields=*.
const STREET_BOX = { west: -92.105, east: -92.081, south: 46.767, north: 46.791 };
const streetsUrl = () => {
  const where = `NAME IN (${STREET_NAMES.map((n) => `'${n}'`).join(',')})`;
  return `${TIGER_BASE}/8/query?where=${encodeURIComponent(where)}&geometry=${STREET_BOX.west},${STREET_BOX.south},${STREET_BOX.east},${STREET_BOX.north}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=NAME,MTFCC&outSR=4326&f=geojson`;
};

const OVERPASS_SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const OVERPASS_ATTEMPTS = 3;
const OVERPASS_WAIT_MS = 5000;
const bboxText = `${BOX.south},${BOX.west},${BOX.north},${BOX.east}`;
const OVERPASS_QUERY = `[out:json][timeout:90];
(
  way["bridge"]["bridge"!="no"]["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|secondary|tertiary)$"](${bboxText});
  way["bridge"]["bridge"!="no"]["railway"~"^(rail|narrow_gauge|preserved)$"](${bboxText});
);
out geom tags;
`;

const TIGER_CREDIT = 'US Census Bureau TIGER/Line';
const TIGER_LICENCE = 'public domain';
const OSM_CREDIT = 'OpenStreetMap contributors';
const OSM_LICENCE = 'ODbL';

const root = new URL('../data/raw/', import.meta.url);
const rawPath = (name) => fileURLToPath(new URL(name, root));

const USAGE = 'usage: node scripts/capture-lines.mjs --date YYYY-MM-DD [--update] [--only <name>[,<name>...]], a name being roads-primary, roads-secondary, rail, bridges-osm or streets-local';
const { date, update } = captureArgs(process.argv.slice(2), USAGE);
const onlyAt = process.argv.indexOf('--only');
const NAMES = ['roads-primary', 'roads-secondary', 'rail', 'bridges-osm', 'streets-local'];
const only = onlyAt >= 0 ? (process.argv[onlyAt + 1] ?? '').split(',') : null;
if (only !== null && !only.every((n) => NAMES.includes(n))) {
  console.error(USAGE);
  process.exit(2);
}
const wanted = (name) => only === null || only.includes(name.replace(/^lines-/, '').replace(/\.(geojson|json)$/, ''));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The shared pollable-progress helper (reports/.progress/capture-lines.json); a no-op where it is not installed, so the script still runs on another machine. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const progress = await loadProgress();
const WANTED_FILES = ['lines-roads-primary.geojson', 'lines-roads-secondary.geojson', 'lines-rail.geojson', 'lines-bridges-osm.json', 'lines-streets-local.geojson'].filter(wanted);
const p = progress('capture-lines', { total: WANTED_FILES.length, everyN: 1 });
let fetched = 0;

async function fetchOverpass() {
  const body = `data=${encodeURIComponent(OVERPASS_QUERY)}`;
  const failures = [];
  for (let attempt = 0; attempt < OVERPASS_ATTEMPTS; attempt++) {
    const server = OVERPASS_SERVERS[attempt % OVERPASS_SERVERS.length];
    try {
      const bytes = await fetchBytes(server, { method: 'POST', body, timeoutMs: 120000 });
      parseOverpassBridges(bytes.toString('utf8')); // a partial answer (a `remark`) counts as a failed attempt
      return { bytes, server };
    } catch (err) {
      failures.push(`attempt ${attempt + 1} (${server}): ${err instanceof Error ? err.message : String(err)}`);
      console.warn(failures[failures.length - 1]);
      if (attempt + 1 < OVERPASS_ATTEMPTS) await sleep(OVERPASS_WAIT_MS);
    }
  }
  console.error(`STOP: Overpass did not give a complete answer in ${OVERPASS_ATTEMPTS} attempts. Nothing was written. Try again later.\n${failures.join('\n')}`);
  process.exit(1);
}

const files = [];
for (const [name, layer, label] of [
  ['lines-roads-primary.geojson', 2, 'TIGERweb primary roads (layer 2)'],
  ['lines-roads-secondary.geojson', 6, 'TIGERweb secondary roads (layer 6)'],
  ['lines-rail.geojson', 9, 'TIGERweb railroads (layer 9)'],
]) {
  if (!wanted(name)) continue;
  const url = tigerLinesUrl(layer, BOX);
  const bytes = await fetchBytes(url);
  const parsed = parseTigerLines(bytes.toString('utf8'), layer);
  files.push({ name, label, source: { url }, bytes, features: parsed.features.length, credit: TIGER_CREDIT, licence: TIGER_LICENCE });
  console.log(`fetched ${name}: ${bytes.length} bytes, ${parsed.features.length} features`);
  p.tick(++fetched, { file: name });
}
if (wanted('lines-bridges-osm.json')) {
  const { bytes, server } = await fetchOverpass();
  const parsed = parseOverpassBridges(bytes.toString('utf8'));
  files.push({
    name: 'lines-bridges-osm.json',
    label: 'OpenStreetMap bridge ways via Overpass',
    source: { server, query: OVERPASS_QUERY },
    bytes,
    features: parsed.elements.length,
    credit: OSM_CREDIT,
    licence: OSM_LICENCE,
  });
  console.log(`fetched lines-bridges-osm.json: ${bytes.length} bytes, ${parsed.elements.length} ways, from ${server}`);
  p.tick(++fetched, { file: 'lines-bridges-osm.json' });
}

if (wanted('lines-streets-local.geojson')) {
  const url = streetsUrl();
  const bytes = await fetchBytes(url);
  const parsed = parseTigerStreets(bytes.toString('utf8'));
  files.push({
    name: 'lines-streets-local.geojson',
    label: 'TIGERweb local roads (layer 8): Lake Avenue to the Aerial Lift Bridge',
    source: { url },
    bytes,
    features: parsed.features.length,
    credit: TIGER_CREDIT,
    licence: TIGER_LICENCE,
  });
  console.log(`fetched lines-streets-local.geojson: ${bytes.length} bytes, ${parsed.features.length} features`);
  p.tick(++fetched, { file: 'lines-streets-local.geojson' });
}

const states = files.map((f) => ({ f, pinned: comparePinned(rawPath(f.name), f.bytes) }));
const differing = states.filter((s) => s.pinned.state === 'differs');
if (differing.length > 0 && !update) {
  for (const { f, pinned } of differing) {
    console.error(`differs: data/raw/${f.name} (committed sha256 ${pinned.committedSha256}, fetched ${sha256(f.bytes)})`);
  }
  console.error('STOP: newly fetched bytes differ from the committed files. Nothing was written. Look at the difference, then pass --update to re-pin.');
  process.exit(1);
}

const entryOf = (f) => ({
  file: `data/raw/${f.name}`,
  description: f.label,
  ...f.source,
  ...(only !== null ? { capturedOn: date } : {}),
  bytes: f.bytes.length,
  sha256: sha256(f.bytes),
  features: f.features,
  credit: f.credit,
  licence: f.licence,
});
let manifest;
const manifestPath = rawPath('lines-inputs.json');
if (only !== null && existsSync(manifestPath)) {
  // One file re-captured: every other entry is kept exactly as it was, in its place; a new file goes at the end.
  manifest = parseInputsManifest(readFileSync(manifestPath, 'utf8'), 'data/raw/lines-inputs.json', 'duluth-lines-inputs');
  for (const f of files) {
    const at = manifest.files.findIndex((e) => e.file === `data/raw/${f.name}`);
    if (at >= 0) manifest.files[at] = entryOf(f);
    else manifest.files.push(entryOf(f));
  }
} else {
  manifest = { format: 'duluth-lines-inputs', version: 1, capturedOn: date, box: BOX, userAgent: 'duluth-temp-map/0.1 (static demo)', files: files.map(entryOf) };
}
// The manifest is checked against its schema before any file is written.
const manifestText = serialiseInputsManifest(manifest, 'data/raw/lines-inputs.json');
mkdirSync(fileURLToPath(root), { recursive: true });
for (const f of files) writeFileSync(rawPath(f.name), f.bytes);
writeFileSync(manifestPath, manifestText);
for (const s of states) console.log(`wrote data/raw/${s.f.name} (${s.pinned.state})`);
console.log('wrote data/raw/lines-inputs.json');
p.done({ files: files.length });
