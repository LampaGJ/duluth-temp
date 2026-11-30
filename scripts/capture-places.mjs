#!/usr/bin/env node
// @manipulation capture-places
//   in:     OpenStreetMap through Overpass, one request for the map box west -92.45, east -91.85, south 46.60, north 46.95: every named node and way that is a
//           bar, pub, restaurant, cafe, fast food place, nightclub, biergarten, theatre, cinema, casino or social club (`amenity`), an alcohol, convenience, supermarket,
//           wine or beverages shop (`shop`), a brewery, distillery, winery or cidery (`craft`), anything with a `club` tag, a hotel or motel (`tourism`), or a bowling
//           alley or golf course (`leisure`) (scripts/lib/places.mjs PLACE_QUALIFIERS); `out tags center;`, never `out meta`
//   out:    data/cache/places-osm.json (git-ignored cache: per place the type, id, the tag that qualified it, name, alt_name, old_name, brand, addr:housenumber,
//           addr:street and the position or centre; nodes before ways, each by id) + data/raw/places-inputs.json (the server, the query as sent, the database
//           snapshot, counts, bytes, sha256, credit and licence; checked against the manifest schema in scripts/lib/inputs-manifest.mjs before anything is written)
//   effect: reduces (every OpenStreetMap tag outside the kept six and the qualifying one, the answer header and any meta are dropped; each element is parsed with a
//           strict Zod 4 schema first, so an attribute nobody asked for fails the capture, and nothing is written if the answer does not fit)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind the named places of `npm run build:property`.
//
//   node scripts/capture-places.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; this script never reads the clock. If the newly pinned file differs from the pinned one the script STOPS before
// writing anything unless `--update` is passed (`npm run refresh:property` passes it). One request, the User-Agent of scripts/lib/capture.mjs. An Overpass busy
// answer (HTTP 429, 502, 503 or 504, or any non-2xx answer) is waited out ONCE, for 60 s; a second refusal stops the script with a plain message.
//
// Terms: OpenStreetMap data is ODbL; the page credits "(c) OpenStreetMap contributors" (docs/datasets.md, places-osm).

import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { USER_AGENT, captureArgs, comparePinned, fetchBytes, sha256 } from './lib/capture.mjs';
import { serialiseInputsManifest } from './lib/inputs-manifest.mjs';
import { PLACES_BOX, pinOverpassPlaces, placesQuery, serialisePlaces } from './lib/places.mjs';

const OVERPASS_SERVER = 'https://overpass-api.de/api/interpreter';
const OVERPASS_WAIT_MS = 60_000;
const CACHE_REL = 'data/cache/places-osm.json';
const MANIFEST_REL = 'data/raw/places-inputs.json';

const root = fileURLToPath(new URL('..', import.meta.url));
const cachePath = join(root, CACHE_REL);
const manifestPath = join(root, MANIFEST_REL);
const tmpPath = `${cachePath}.tmp`;

const { date, update } = captureArgs(process.argv.slice(2), 'usage: node scripts/capture-places.mjs --date YYYY-MM-DD [--update]');

/** The shared pollable-progress helper (reports/.progress/capture-places.json); a no-op where it is not installed. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const p = (await loadProgress())('capture-places', { total: 2, everyN: 1 });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fail = (message) => {
  if (existsSync(tmpPath)) rmSync(tmpPath);
  console.error(message);
  process.exit(1);
};

const query = placesQuery(PLACES_BOX);
const body = `data=${encodeURIComponent(query)}`;

/** The one request, tried at most twice: a refusal (busy, timeout or any non-2xx answer) waits 60 s and tries again once; a second refusal stops the script. */
async function ask() {
  const failures = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await fetchBytes(OVERPASS_SERVER, { method: 'POST', body, timeoutMs: 240_000 });
    } catch (err) {
      failures.push(`attempt ${attempt + 1}: ${err instanceof Error ? err.message : String(err)}`);
      console.warn(`Overpass: ${failures[failures.length - 1]}`);
      if (attempt === 0) await sleep(OVERPASS_WAIT_MS);
    }
  }
  return fail(`STOP: Overpass refused twice. Nothing was written. Try again later.\n${failures.join('\n')}`);
}

const answerBytes = await ask();
const answerText = answerBytes.toString('utf8');
let pinned;
try {
  pinned = pinOverpassPlaces(answerText);
} catch (err) {
  fail(`STOP: the Overpass answer could not be pinned: ${err instanceof Error ? err.message : String(err)}\nNothing was written.`);
}
const snapshot = JSON.parse(answerText).osm3s?.timestamp_osm_base;
console.log(`fetched Overpass: ${answerBytes.length} bytes, ${pinned.places.length} named places kept (${pinned.places.filter((x) => x.type === 'way').length} ways)`);
p.tick(1, { step: 'overpass' });

const cacheBytes = Buffer.from(serialisePlaces(pinned));
const state = comparePinned(cachePath, cacheBytes);
if (state.state === 'differs' && !update) {
  fail(
    `STOP: the newly pinned places differ from the pinned cache (pinned sha256 ${state.committedSha256}, new ${sha256(cacheBytes)}). Nothing was written. Look at the difference, then pass --update to re-pin.`,
  );
}

const manifestText = serialiseInputsManifest(
  {
    format: 'duluth-places-inputs',
    version: 1,
    source: 'OpenStreetMap contributors, through the Overpass API: named bars, restaurants, shops, hotels, breweries and similar places in the map box',
    server: OVERPASS_SERVER,
    query,
    box: PLACES_BOX,
    ...(snapshot ? { databaseSnapshot: snapshot } : {}),
    userAgent: USER_AGENT,
    capturedOn: date,
    file: CACHE_REL,
    committed: false,
    places: pinned.places.length,
    ways: pinned.places.filter((x) => x.type === 'way').length,
    bytes: cacheBytes.length,
    sha256: sha256(cacheBytes),
    credit: 'OpenStreetMap contributors',
    licence: 'ODbL',
  },
  MANIFEST_REL,
);

mkdirSync(join(root, 'data', 'cache'), { recursive: true });
mkdirSync(join(root, 'data', 'raw'), { recursive: true });
writeFileSync(tmpPath, cacheBytes);
renameSync(tmpPath, cachePath);
writeFileSync(manifestPath, manifestText);
console.log(`wrote ${CACHE_REL} (${state.state}): ${cacheBytes.length} bytes, ${pinned.places.length} places`);
console.log(`wrote ${MANIFEST_REL}`);
p.done({ places: pinned.places.length });
