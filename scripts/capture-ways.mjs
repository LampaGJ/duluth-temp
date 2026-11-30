#!/usr/bin/env node
// @manipulation capture-ways
//   in:     three public answers for the map box west -92.45, east -91.85, south 46.60, north 46.95:
//           1. OpenStreetMap through Overpass: every `highway` way and every `waterway` stream or river way (one request, `out tags geom;`, never `out meta`);
//           2. the City of Duluth trails layer (Parks / TrailsDuluthService, layer 14), one query, with ONLY the fields the bake reads (TRAIL_FIELDS in scripts/lib/ways.mjs);
//           3. the City of Duluth stream segments (TrakIT layer 1), three pages of 1000 in a fixed order, with ONLY the fields the bake reads (STREAM_FIELDS)
//   out:    data/cache/ways-osm.json (git-ignored cache, over 5 MB: per way the id, the tags in WAY_TAG_KEYS only and the node positions; sorted by id),
//           data/raw/ways-trails.json and data/raw/ways-streams.json (per feature the asked-for properties and the line parts, positions to six decimals)
//           + data/raw/ways-inputs.json (per file: url or server and query, bytes, sha256, feature count, credit, licence; checked against
//           the manifest schema in scripts/lib/inputs-manifest.mjs before any file is written)
//   effect: reduces (every OpenStreetMap tag outside WAY_TAG_KEYS, the answer header and any meta are dropped; positions of the city layers are rounded
//           to six decimals; each answer is parsed with a strict Zod 4 schema first, so an attribute nobody reads fails the capture,
//           and nothing is written if any answer does not fit)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind `npm run build:ways`.
//
//   node scripts/capture-ways.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; this script never reads the clock. If a newly pinned file differs from the committed one the
// script STOPS before writing anything unless `--update` is passed. One request at a time, a 3 s pause between the city's pages, the User-Agent
// of scripts/lib/capture.mjs. A refused request (HTTP 429, 502 or 504 from Overpass, or any non-2xx answer) is tried once more after a wait
// (60 s for Overpass, 5 s for the city servers); a second refusal stops the script with a plain message. Never edit a pinned file by hand:
// change this script and run it again.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { captureArgs, comparePinned, fetchBytes, sha256 } from './lib/capture.mjs';
import { serialiseInputsManifest } from './lib/inputs-manifest.mjs';
import { PAGE_SIZE, pinOverpassWays, pinStreams, pinTrails, serialisePinnedFeatures, serialisePinnedWays, streamsUrl, trailsUrl } from './lib/ways.mjs';

const BOX = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };
const bboxText = `${BOX.south},${BOX.west},${BOX.north},${BOX.east}`;
const OVERPASS_SERVER = 'https://overpass-api.de/api/interpreter';
const OVERPASS_QUERY = `[out:json][timeout:180];
(
  way["highway"](${bboxText});
  way["waterway"~"^(stream|river)$"](${bboxText});
);
out tags geom;
`;
const OVERPASS_WAIT_MS = 60000;
const CITY_WAIT_MS = 5000;
const PAGE_PAUSE_MS = 3000;
const MAX_PAGES = 5;

const OSM_CREDIT = 'OpenStreetMap contributors';
const OSM_LICENCE = 'ODbL';
const CITY_CREDIT = 'City of Duluth';
const CITY_LICENCE = 'no licence stated by the service';

const dataRoot = new URL('../data/', import.meta.url);
const pathOf = (rel) => fileURLToPath(new URL(rel, dataRoot));
const USAGE = 'usage: node scripts/capture-ways.mjs --date YYYY-MM-DD [--update]';
const { date, update } = captureArgs(process.argv.slice(2), USAGE);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The shared pollable-progress helper (reports/.progress/capture-ways.json); a no-op where it is not installed, so the script still runs on another machine. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const progress = await loadProgress();
const p = progress('capture-ways', { total: 3, everyN: 1 });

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

// 1. The city's trails (one query).
const trailBytes = await fetchTwice('the trails layer', trailsUrl(), {}, CITY_WAIT_MS);
const trails = pinTrails(trailBytes.toString('utf8'));
console.log(`fetched the trails: ${trailBytes.length} bytes, ${trails.features.length} features`);
p.tick(1, { file: 'ways-trails' });

// 2. The city's streams (pages, in a fixed order).
const pageTexts = [];
for (let page = 0; page < MAX_PAGES; page++) {
  await sleep(PAGE_PAUSE_MS);
  const bytes = await fetchTwice(`the streams layer (page ${page + 1})`, streamsUrl(page * PAGE_SIZE), {}, CITY_WAIT_MS);
  const text = bytes.toString('utf8');
  pageTexts.push(text);
  console.log(`fetched streams page ${page + 1}: ${bytes.length} bytes`);
  if (JSON.parse(text).exceededTransferLimit !== true) break;
}
const streams = pinStreams(pageTexts);
console.log(`pinned the streams: ${streams.features.length} features`);
p.tick(2, { file: 'ways-streams' });

// 3. OpenStreetMap (one request).
const osmBody = `data=${encodeURIComponent(OVERPASS_QUERY)}`;
const osmBytes = await fetchTwice('Overpass', OVERPASS_SERVER, { method: 'POST', body: osmBody, timeoutMs: 240000 }, OVERPASS_WAIT_MS);
const osmText = osmBytes.toString('utf8');
const osm = pinOverpassWays(osmText);
const snapshot = JSON.parse(osmText).osm3s?.timestamp_osm_base;
console.log(`fetched Overpass: ${osmBytes.length} bytes, ${osm.elements.length} ways kept`);
p.tick(3, { file: 'ways-osm' });

const outputs = [
  { name: 'cache/ways-osm.json', bytes: Buffer.from(serialisePinnedWays(osm)), features: osm.elements.length },
  { name: 'raw/ways-trails.json', bytes: Buffer.from(serialisePinnedFeatures(trails)), features: trails.features.length },
  { name: 'raw/ways-streams.json', bytes: Buffer.from(serialisePinnedFeatures(streams)), features: streams.features.length },
];
const states = outputs.map((o) => ({ o, pinned: comparePinned(pathOf(o.name), o.bytes) }));
const differing = states.filter((s) => s.pinned.state === 'differs');
if (differing.length > 0 && !update) {
  for (const { o, pinned } of differing) console.error(`differs: data/${o.name} (committed sha256 ${pinned.committedSha256}, new ${sha256(o.bytes)})`);
  console.error('STOP: a newly pinned file differs from the committed one. Nothing was written. Look at the difference, then pass --update to re-pin.');
  process.exit(1);
}

const entry = (o, rest) => ({ file: `data/${o.name}`, bytes: o.bytes.length, sha256: sha256(o.bytes), features: o.features, ...rest });
const [osmOut, trailsOut, streamsOut] = outputs;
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
    {
      ...entry(trailsOut, {}),
      description: 'City of Duluth trails (Parks / TrailsDuluthService, layer 14), the use flags and the name only, positions to six decimals',
      url: trailsUrl(),
      credit: CITY_CREDIT,
      licence: CITY_LICENCE,
    },
    {
      ...entry(streamsOut, {}),
      description: 'City of Duluth stream segments (TrakIT, layer 1), the name and the trout flag only, three pages of 1000, positions to six decimals',
      url: streamsUrl(0),
      credit: CITY_CREDIT,
      licence: CITY_LICENCE,
    },
  ],
};
// The manifest is checked against its schema before any file is written.
const manifestText = serialiseInputsManifest(manifest, 'data/raw/ways-inputs.json');
mkdirSync(pathOf('cache/'), { recursive: true });
mkdirSync(pathOf('raw/'), { recursive: true });
for (const o of outputs) writeFileSync(pathOf(o.name), o.bytes);
writeFileSync(pathOf('raw/ways-inputs.json'), manifestText);
for (const s of states) console.log(`wrote data/${s.o.name} (${s.pinned.state}): ${s.o.bytes.length} bytes, ${s.o.features} features`);
console.log('wrote data/raw/ways-inputs.json');
p.done({ files: outputs.length });
