#!/usr/bin/env node
// @manipulation capture-ways
//   in:     three public answers for the map box west -92.45, east -91.85, south 46.60, north 46.95:
//           1. the City of Duluth trails layer (Parks / TrailsDuluthService, layer 14), one query, with ONLY the fields the bake reads (TRAIL_FIELDS in scripts/lib/ways.mjs),
//              fetched through the fetch engine of the data updater (scripts/update.mjs, registry source trails-city);
//           2. the City of Duluth stream segments (TrakIT layer 1), pages of 1000 in a fixed order, with ONLY the fields the bake reads (STREAM_FIELDS), fetched
//              through the engine (registry source streams-city);
//           3. OpenStreetMap through Overpass: every `highway` way and every `waterway` stream or river way (one request, `out tags geom;`, never `out meta`),
//              still fetched by this script (registry source ways-osm, `viaUpdater` false: its three real runs through the engine on 2026-11-30 each stopped on an Overpass 502)
//   out:    data/raw/ways-trails.json and data/raw/ways-streams.json (per feature the asked-for properties and the line parts, positions to six decimals),
//           each with its `duluth-updater-inputs` manifest (data/raw/trails-city-inputs.json, data/raw/streams-city-inputs.json), written by the updater;
//           data/cache/ways-osm.json (git-ignored cache, over 5 MB: per way the id, the tags in WAY_TAG_KEYS only and the node positions; sorted by id)
//           + data/raw/ways-inputs.json (the pin of that file: server and query, bytes, sha256, way count, credit, licence; checked against
//           the manifest schema in scripts/lib/inputs-manifest.mjs before any file is written)
//   effect: reduces (every OpenStreetMap tag outside WAY_TAG_KEYS, the answer header and any meta are dropped; positions of the city layers are rounded
//           to six decimals; each answer is parsed with a strict Zod 4 schema first, so an attribute nobody reads fails the capture,
//           and nothing is written if any answer does not fit)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind `npm run build:ways`. The two city layers are registry sources the updater
// fetches (issue #58, item migrate-light-sources), so for them this script is a thin wrapper that runs `node scripts/update.mjs --only trails-city,streams-city
// --force --no-bake`: no paging loop, pause or retry rule of its own for them. Only the Overpass request below is still this script's own.
//
//   node scripts/capture-ways.mjs --date YYYY-MM-DD [--update] [--only <source keys>]
//
// The date is required and goes into the manifests; this script never reads the clock. If a newly pinned file differs from the committed one the
// script STOPS before writing anything (exit 1) unless `--update` is passed. `--only` takes registry source keys among trails-city, streams-city and ways-osm.
// The Overpass request is made once, a refused one (HTTP 429, 502 or 504, or any non-2xx answer) is tried once more after 60 s, and a second refusal stops the
// script with a plain message. Never edit a pinned file by hand: change this script and run it again.
//
// Order: the city layers first (through the updater), then Overpass. A city layer already pinned stays pinned when the Overpass request then stops.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { comparePinned, fetchBytes, sha256 } from './lib/capture.mjs';
import { serialiseInputsManifest } from './lib/inputs-manifest.mjs';
import { exitFor, parseWrapperArgs, runUpdater } from './lib/update/wrapper.mjs';
import { pinOverpassWays, serialisePinnedWays, waysQuery } from './lib/ways.mjs';

const BOX = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };
const OVERPASS_SERVER = 'https://overpass-api.de/api/interpreter';
const OVERPASS_QUERY = waysQuery();
const OVERPASS_WAIT_MS = 60000;
const OSM_CREDIT = 'OpenStreetMap contributors';
const OSM_LICENCE = 'ODbL';

const USAGE = 'usage: node scripts/capture-ways.mjs --date YYYY-MM-DD [--update] [--only <source keys>]';
const KEYS = ['trails-city', 'streams-city', 'ways-osm'];
const args = parseWrapperArgs(process.argv.slice(2), KEYS);
if ('error' in args) {
  console.error(`${args.error}\n${USAGE}`);
  process.exit(2);
}
const { date, update, only } = args;

// 1 and 2. The city's trails and streams: registry sources, fetched by the updater.
const city = only.filter((k) => k !== 'ways-osm');
if (city.length > 0) {
  const status = runUpdater({ date, keys: city, update });
  if (status !== 0) process.exit(exitFor(status));
}
if (!only.includes('ways-osm')) process.exit(0);

// 3. OpenStreetMap (one request). KEPT for the one source still off the engine: `sleep` and `fetchTwice` below are the last retry loop in a capture script. They go
// when `ways-osm` is flipped to `viaUpdater` in its registry entry (scripts/lib/update/registry.mjs) and this script becomes a thin wrapper like its siblings.
const dataRoot = new URL('../data/', import.meta.url);
const pathOf = (rel) => fileURLToPath(new URL(rel, dataRoot));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The shared pollable-progress helper (reports/.progress/capture-ways.json); a no-op where it is not installed, so the script still runs on another machine. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const p = (await loadProgress())('capture-ways', { total: 1, everyN: 1 });

/** One request, tried at most twice: a refusal waits `waitMs` and tries again once; a second refusal stops the script. */
async function fetchTwice(what, url, options, waitMs) {
  const failures = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await fetchBytes(url, options);
    } catch (err) {
      failures.push(`attempt ${attempt + 1}: ${err instanceof Error ? err.message : String(err)}`);
      console.warn(`${what}: ${failures[failures.length - 1]}`);
      if (attempt === 0) await sleep(waitMs);
    }
  }
  console.error(`STOP: ${what} refused twice. Nothing was written. Try again later.\n${failures.join('\n')}`);
  process.exit(1);
}

const osmBody = `data=${encodeURIComponent(OVERPASS_QUERY)}`;
const osmBytes = await fetchTwice('Overpass', OVERPASS_SERVER, { method: 'POST', body: osmBody, timeoutMs: 240000 }, OVERPASS_WAIT_MS);
const osmText = osmBytes.toString('utf8');
const osm = pinOverpassWays(osmText);
const snapshot = JSON.parse(osmText).osm3s?.timestamp_osm_base;
console.log(`fetched Overpass: ${osmBytes.length} bytes, ${osm.elements.length} ways kept`);
p.tick(1, { file: 'ways-osm' });

const osmOut = { name: 'cache/ways-osm.json', bytes: Buffer.from(serialisePinnedWays(osm)), features: osm.elements.length };
const state = comparePinned(pathOf(osmOut.name), osmOut.bytes);
if (state.state === 'differs' && !update) {
  console.error(`differs: data/${osmOut.name} (committed sha256 ${state.committedSha256}, new ${sha256(osmOut.bytes)})`);
  console.error('STOP: a newly pinned file differs from the committed one. Nothing was written. Look at the difference, then pass --update to re-pin.');
  process.exit(1);
}

const manifest = {
  format: 'duluth-ways-inputs',
  version: 1,
  capturedOn: date,
  box: BOX,
  userAgent: 'duluth-temp-map/0.1 (static demo)',
  files: [
    {
      file: `data/${osmOut.name}`,
      description: 'OpenStreetMap highway ways and stream and river ways via Overpass, reduced to the tags the bake reads (a git-ignored cache)',
      server: OVERPASS_SERVER,
      query: OVERPASS_QUERY,
      ...(snapshot ? { databaseSnapshot: snapshot } : {}),
      bytes: osmOut.bytes.length,
      sha256: sha256(osmOut.bytes),
      features: osmOut.features,
      credit: OSM_CREDIT,
      licence: OSM_LICENCE,
    },
  ],
};
// The manifest is checked against its schema before any file is written.
const manifestText = serialiseInputsManifest(manifest, 'data/raw/ways-inputs.json');
mkdirSync(pathOf('cache/'), { recursive: true });
mkdirSync(pathOf('raw/'), { recursive: true });
writeFileSync(pathOf(osmOut.name), osmOut.bytes);
writeFileSync(pathOf('raw/ways-inputs.json'), manifestText);
console.log(`wrote data/${osmOut.name} (${state.state}): ${osmOut.bytes.length} bytes, ${osmOut.features} features`);
console.log('wrote data/raw/ways-inputs.json');
p.done({ files: 1 });
