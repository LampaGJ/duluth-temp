#!/usr/bin/env node
// @manipulation capture-airports
//   in:     one OpenStreetMap Overpass response: aeroway ways (runway, taxiway, apron, terminal, hangar) inside the map box west -92.45,
//           east -91.85, south 46.60, north 46.95, and building ways inside a small box round Duluth International (KDLH_BOX below)
//   out:    data/raw/airports-osm.json (per way: id, the tags in AIRPORT_TAG_KEYS only, and the node positions; sorted by id)
//           + data/raw/airports-inputs.json (query, server, date, bytes and sha256 of the received answer and of the pinned file, counts, credit, licence;
//           checked against the manifest schema in scripts/lib/inputs-manifest.mjs before either file is written)
//   effect: reduces (every tag outside AIRPORT_TAG_KEYS, the answer header and any meta are dropped before writing; ways left with no kept tag
//           are dropped; the answer is parsed with a Zod 4 schema first and the pinned file with a strict one, and nothing is written if either fails)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind `npm run build:airports`.
//
//   node scripts/capture-airports.mjs --date YYYY-MM-DD [--update]
//
// The aerodrome boundary polygons are NOT captured here (another layer draws the airport areas). Geometry and tags only: the query says
// `out tags geom;`, never `out meta`, so no user name, uid, changeset or timestamp is ever received.
//
// The date is required and goes into the manifest; this script never reads the clock. If the newly pinned file differs from the committed
// one the script STOPS before writing anything unless `--update` is passed. Overpass is flaky (502 and 504 are common): at most 3 attempts
// in all, alternating between the main server and one mirror, with a fixed 5 s wait between them, then the script stops with a plain message.
// Never edit the raw file by hand: change this script and run it again.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { captureArgs, comparePinned, fetchBytes, sha256 } from './lib/capture.mjs';
import { AIRPORT_TAG_KEYS, pinAirportAnswer, serialisePinned } from './lib/airports.mjs';
import { serialiseInputsManifest } from './lib/inputs-manifest.mjs';

const BOX = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };
/** Duluth International and its neighbours on the plateau: the buildings the bake may model or exclude. */
const KDLH_BOX = { west: -92.225, east: -92.165, south: 46.828, north: 46.858 };
const bbox = (b) => `${b.south},${b.west},${b.north},${b.east}`;
const OVERPASS_QUERY = `[out:json][timeout:120];
(
  way["aeroway"~"^(runway|taxiway|apron|terminal|hangar)$"](${bbox(BOX)});
  way["building"](${bbox(KDLH_BOX)});
);
out tags geom;
`;
const OVERPASS_SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const OVERPASS_ATTEMPTS = 3;
const OVERPASS_WAIT_MS = 5000;

const root = new URL('../data/raw/', import.meta.url);
const rawPath = (name) => fileURLToPath(new URL(name, root));
const USAGE = 'usage: node scripts/capture-airports.mjs --date YYYY-MM-DD [--update]';
const { date, update } = captureArgs(process.argv.slice(2), USAGE);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchOverpass() {
  const body = `data=${encodeURIComponent(OVERPASS_QUERY)}`;
  const failures = [];
  for (let attempt = 0; attempt < OVERPASS_ATTEMPTS; attempt++) {
    const server = OVERPASS_SERVERS[attempt % OVERPASS_SERVERS.length];
    try {
      const bytes = await fetchBytes(server, { method: 'POST', body, timeoutMs: 150000 });
      const pinned = pinAirportAnswer(bytes.toString('utf8'));
      return { bytes, server, pinned };
    } catch (err) {
      failures.push(`attempt ${attempt + 1} (${server}): ${err instanceof Error ? err.message : String(err)}`);
      console.warn(failures[failures.length - 1]);
      if (attempt + 1 < OVERPASS_ATTEMPTS) await sleep(OVERPASS_WAIT_MS);
    }
  }
  console.error(`STOP: Overpass did not give a complete answer in ${OVERPASS_ATTEMPTS} attempts. Nothing was written. Try again later.\n${failures.join('\n')}`);
  process.exit(1);
}

const { bytes: answerBytes, server, pinned } = await fetchOverpass();
const out = Buffer.from(serialisePinned(pinned));
const name = 'airports-osm.json';
const state = comparePinned(rawPath(name), out);
if (state.state === 'differs' && !update) {
  console.error(`differs: data/raw/${name} (committed sha256 ${state.committedSha256}, new ${sha256(out)})`);
  console.error('STOP: the newly pinned file differs from the committed one. Nothing was written. Look at the difference, then pass --update to re-pin.');
  process.exit(1);
}

const counts = {};
for (const e of pinned.elements) {
  const k = e.tags.aeroway ?? (e.tags.building ? 'building' : 'other');
  counts[k] = (counts[k] ?? 0) + 1;
}
const manifest = {
  format: 'duluth-airports-inputs',
  version: 1,
  capturedOn: date,
  box: BOX,
  buildingsBox: KDLH_BOX,
  userAgent: 'duluth-temp-map/0.1 (static demo)',
  server,
  query: OVERPASS_QUERY,
  keptTags: AIRPORT_TAG_KEYS,
  answer: { bytes: answerBytes.length, sha256: sha256(answerBytes), committed: false },
  file: `data/raw/${name}`,
  bytes: out.length,
  sha256: sha256(out),
  ways: pinned.elements.length,
  counts: Object.fromEntries(
    Object.keys(counts)
      .sort()
      .map((k) => [k, counts[k]]),
  ),
  credit: 'OpenStreetMap contributors',
  licence: 'ODbL',
};
// The manifest is checked against its schema before either file is written.
const manifestText = serialiseInputsManifest(manifest, 'data/raw/airports-inputs.json');
mkdirSync(fileURLToPath(root), { recursive: true });
writeFileSync(rawPath(name), out);
writeFileSync(rawPath('airports-inputs.json'), manifestText);
console.log(`wrote data/raw/${name} (${existsSync(rawPath(name)) ? state.state : 'new'}): ${out.length} bytes, ${pinned.elements.length} ways ${JSON.stringify(manifest.counts)}, from ${server}`);
console.log('wrote data/raw/airports-inputs.json');
