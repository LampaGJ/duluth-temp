#!/usr/bin/env node
// @manipulation capture-parcels
//   in:     the St. Louis County (MN) "Parcels State Standard" layer, MapServer/6 of the county's Open_Data service, every lot that meets the map rectangle
//           (west -92.45, east -91.85, south 46.60, north 46.95), read with the layer's query operation only (GET, paged by OBJECTID, 2,000 a page)
//   out:    data/cache/parcels-stlouis.ndjson (one county feature per line, in OBJECTID order: the attributes below and the lot outline in lon, lat;
//           a local cache of a public record, NOT committed: see .gitignore, kept for the interval in scripts/lib/cache-policy.mjs, then read again)
//           + data/raw/parcels-inputs.json (service URL, the exact query, the fields asked for, capture date, row count, bytes, sha256, credit; checked
//           against the manifest schema in scripts/lib/inputs-manifest.mjs before the cache is moved into place)
//   effect: preserves (every feature is written as the service returned it; each one is parsed with the strict schema in scripts/lib/property.mjs first,
//           and nothing is kept if a feature does not fit, the OBJECTIDs are not strictly increasing, or the OBJECTIDs differ from the service's own id list)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind `npm run build:property`.
//
//   node scripts/capture-parcels.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; this script never reads the clock. The county can edit its data at any time, so if the new
// sha256 differs from the committed manifest the script STOPS before writing anything unless `--update` is passed.
//
// THE CACHE. The county's lot records are not stored in this repository: this capture is a cached copy, built by `npm run refresh:property` (locally or by
// the deploy workflow) at a courtesy interval. Do not run it by hand
// to "check" the data: `npm run refresh:property -- --date YYYY-MM-DD` (scripts/refresh-property.mjs) runs it, with `--update`, only when the cache
// is missing or older than PROPERTY_CACHE_MAX_AGE_DAYS, and then runs the bake. The manifest below holds no name, address or value.
//
// ONLY THE FIELDS IN PARCEL_OUT_FIELDS (scripts/lib/property.mjs) are requested: never `*`, and none of the county's editing fields. This is a
// proof of concept: the owner and mailing fields are kept on purpose (issue #55), so the cache is never committed and the manifest names no party.
//
// POLITENESS. One request at a time, 1.5 s between requests (the host serves no robots.txt: a 404). A page that fails (a refusal, an error answer, a
// timeout) is tried once more after 10 s; the second failure stops the whole capture and nothing is written. A 403 or 429 stops it at once.
// Only the layer's query operation is called: no edit endpoint is ever used.
//
// SCOPE. The Superior (Wisconsin) side of the map is out of scope here: the county data ends at the state line.
//
// Progress: `reports/.progress/capture-parcels.json` (the shared helper in ~/.claude/lib/progress.mjs, when it exists on this machine).

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { USER_AGENT, captureArgs, fetchBytes, sha256 } from './lib/capture.mjs';
import { parseInputsManifest, serialiseInputsManifest } from './lib/inputs-manifest.mjs';
import { PARCELS_LAYER_URL, PARCEL_OUT_FIELDS, ParcelRowSchema } from './lib/property.mjs';

const BOX = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };
const PAGE_SIZE = 2000;
const PAUSE_MS = 1500;
const RETRY_WAIT_MS = 10_000;
const MIN_ROWS = 50_000;
const CACHE_REL = 'data/cache/parcels-stlouis.ndjson';
const TMP_REL = `${CACHE_REL}.tmp`;
const CREDIT = 'St. Louis County, MN - Enterprise GIS (Open Data service, Parcels State Standard layer)';
const LICENCE = 'not stated on the layer (its copyright text is empty); published by the county as Open Data';

/** The query's fixed parameters, one `name=value` each (the manifest records exactly these; the paging parameters are added per page). */
const FIXED = [
  ['where', '1=1'],
  ['geometry', `${BOX.west},${BOX.south},${BOX.east},${BOX.north}`],
  ['geometryType', 'esriGeometryEnvelope'],
  ['inSR', '4326'],
  ['spatialRel', 'esriSpatialRelIntersects'],
  ['outFields', PARCEL_OUT_FIELDS.join(',')],
  ['returnGeometry', 'true'],
  ['outSR', '4326'],
  ['geometryPrecision', '6'],
  ['orderByFields', 'OBJECTID'],
  ['f', 'json'],
];

const root = fileURLToPath(new URL('..', import.meta.url));
const manifestPath = join(root, 'data', 'raw', 'parcels-inputs.json');
const cachePath = join(root, CACHE_REL);
const tmpPath = join(root, TMP_REL);

const { date, update } = captureArgs(process.argv.slice(2), 'usage: node scripts/capture-parcels.mjs --date YYYY-MM-DD [--update]');

async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const progress = await loadProgress();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fail = (message) => {
  if (existsSync(tmpPath)) rmSync(tmpPath);
  console.error(message);
  process.exit(1);
};

/** One GET of the layer's query operation. Two tries at most; a 403 or 429, or a second failure, stops the capture. */
async function ask(params, what) {
  const url = `${PARCELS_LAYER_URL}/query?${new URLSearchParams(params).toString()}`;
  let last = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const bytes = await fetchBytes(url, { timeoutMs: 120_000 });
      const json = JSON.parse(bytes.toString('utf8'));
      if (json.error) throw new Error(`the service answered with an error: ${JSON.stringify(json.error).slice(0, 200)}`);
      return json;
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
      if (/HTTP (403|429)/.test(last)) fail(`STOP: the county service refused ${what} (${last}). Nothing was written. Do not retry from here; report it.`);
      console.warn(`${what}: attempt ${attempt} failed: ${last}`);
      if (attempt < 2) await sleep(RETRY_WAIT_MS);
    }
  }
  return fail(`STOP: ${what} failed twice (${last}). Nothing was written.`);
}

mkdirSync(join(root, 'data', 'cache'), { recursive: true });
if (existsSync(tmpPath)) rmSync(tmpPath);

// ---- the service's own list of ids, then the pages ------------------------------------------------------------------------------
// `returnCountOnly` says 69,215 for this rectangle while `returnIdsOnly` lists 69,214 distinct ids (checked on the capture date): the count is one
// higher than the features the service will return. The id list is what the pages are checked against, id by id.
const idsAnswer = await ask(Object.fromEntries([...FIXED.filter(([k]) => ['where', 'geometry', 'geometryType', 'inSR', 'spatialRel', 'f'].includes(k)), ['returnIdsOnly', 'true']]), 'the id list');
/**
 * The county service's list of feature ids inside the map rectangle, ascending.
 *
 * @displayName County lot id list
 * @strategicPurpose The id list is what every captured page is checked against, id by id, because the service's own count query reports one feature more than it will return.
 * @tacticalObjective Parses the answer of the id-only query as `{ objectIds: positive integers }` and sorts the ids ascending; any other shape stops the capture.
 */
const ids = z
  .object({ objectIds: z.array(z.int().positive()) })
  .parse(idsAnswer)
  .objectIds.slice()
  .sort((a, b) => a - b);
/**
 * The number of features the capture must write.
 *
 * @displayName County lot expected count
 * @strategicPurpose A capture that writes fewer or more rows than the service lists is a truncated or duplicated copy and must not reach the cache.
 * @tacticalObjective Holds the length of the id list; the page loop and the final row count are compared with it.
 */
const expected = ids.length;
console.log(`the service lists ${expected} lots in the rectangle`);
const pages = Math.ceil(expected / PAGE_SIZE);
const p = progress('capture-parcels', { total: pages, everyN: 1 });

const lines = [];
let previousId = 0;
for (let page = 0; ; page++) {
  await sleep(PAUSE_MS);
  const json = await ask(Object.fromEntries([...FIXED, ['resultOffset', String(page * PAGE_SIZE)], ['resultRecordCount', String(PAGE_SIZE)]]), `page ${page + 1} of ${pages}`);
  const features = json.features;
  if (!Array.isArray(features)) fail(`page ${page + 1} has no features array (keys: ${Object.keys(json).join(', ')})`);
  for (const f of features) {
    // The service also echoes `fieldAliases` and `fields` beside the features; only each feature is kept, and only as the strict schema allows.
    const parsed = ParcelRowSchema.safeParse(f);
    if (!parsed.success) fail(`feature ${lines.length + 1} (OBJECTID ${f?.attributes?.OBJECTID}) is not a parcel row: ${z.prettifyError(parsed.error)}`);
    const id = parsed.data.attributes.OBJECTID;
    if (!(id > previousId)) fail(`OBJECTID ${id} does not come after ${previousId}: the rows are not ordered, or an id repeats`);
    previousId = id;
    lines.push(JSON.stringify(parsed.data));
  }
  p.tick(page + 1, { rows: lines.length });
  console.log(`page ${page + 1}/${pages}: ${features.length} lots, ${lines.length} in all`);
  if (features.length === 0 || (features.length < PAGE_SIZE && json.exceededTransferLimit !== true)) break;
}

if (lines.length !== expected) fail(`STOP: ${lines.length} lots came back, the service listed ${expected} ids. The data changed while it was read, or a page was cut short. Nothing was written.`);
if (!lines.every((line, i) => JSON.parse(line).attributes.OBJECTID === ids[i])) fail('STOP: the OBJECTIDs that came back are not the ones the service listed. Nothing was written.');
if (lines.length < MIN_ROWS) fail(`STOP: only ${lines.length} rows came back; expected at least ${MIN_ROWS} for this rectangle. Nothing was written.`);

writeFileSync(tmpPath, `${lines.join('\n')}\n`);
const bytes = readFileSync(tmpPath);
const sha = sha256(bytes);
console.log(`${lines.length} rows, ${bytes.length} bytes, sha256 ${sha}`);

// ---- pin -----------------------------------------------------------------------------------------------------------------------
if (existsSync(manifestPath)) {
  const committed = parseInputsManifest(readFileSync(manifestPath, 'utf8'), 'data/raw/parcels-inputs.json', 'duluth-parcels-inputs');
  if (committed.sha256 !== sha && !update) {
    rmSync(tmpPath);
    console.error(
      `STOP: the county now returns different bytes than data/raw/parcels-inputs.json records (committed sha256 ${committed.sha256}, new ${sha}). ` +
        'Nothing was written. Look at the difference, then pass --update to re-pin.',
    );
    process.exit(1);
  }
}
const manifest = {
  format: 'duluth-parcels-inputs',
  version: 1,
  source: 'St. Louis County, MN: Parcels State Standard (Open_Data MapServer, layer 6)',
  url: PARCELS_LAYER_URL,
  box: BOX,
  query: FIXED.map(([k, v]) => `${k}=${v}`),
  outFields: PARCEL_OUT_FIELDS,
  pageSize: PAGE_SIZE,
  userAgent: USER_AGENT,
  capturedOn: date,
  file: CACHE_REL,
  committed: false,
  rows: lines.length,
  bytes: bytes.length,
  sha256: sha,
  credit: CREDIT,
  licence: LICENCE,
};
const manifestText = serialiseInputsManifest(manifest, 'data/raw/parcels-inputs.json');
renameSync(tmpPath, cachePath);
mkdirSync(join(root, 'data', 'raw'), { recursive: true });
writeFileSync(manifestPath, manifestText);
p.done({ rows: lines.length });
console.log(`wrote ${CACHE_REL} and data/raw/parcels-inputs.json`);
