#!/usr/bin/env node
// @manipulation capture-openspace
//   in:     four ArcGIS REST layers, each queried for the map box west -92.45, east -91.85, south 46.60, north 46.95 in pages (read only, one request at a time
//           with a pause, stop after two refusals): the City of Duluth park boundaries (ParkBoundaryService layer 0), the St. Louis County right-of-way polygons
//           that are Active (Cadastral layer 11) and Vacated (layer 17), and the county road centerlines (Open_Data layer 18); ONLY the fields the bake reads
//           (`outFields`: OPEN_SPACE_LAYERS in scripts/lib/openspace-capture.mjs, which also makes the response schema strict)
//   out:    data/raw/openspace-parks.geojson, openspace-row-active.geojson, openspace-row-vacated.geojson, openspace-centrelines.geojson (a file over 5 MB goes to
//           the git-ignored data/cache/ instead) + data/raw/openspace-pins.json (per file: url, date, bytes, sha256, feature count, credit, licence; checked against
//           the manifest schema in scripts/lib/inputs-manifest.mjs before any file is written)
//   effect: preserves (every feature is kept as received, in the server's order, in one FeatureCollection per layer; each page is parsed with a strict Zod 4 schema first,
//           the pages must add up to the layer's own count of the box, and nothing is written if any layer does not fit)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind `npm run build:openspace` (property proof of concept, issue #55).
//
//   node scripts/capture-openspace.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; this script never reads the clock. The services can change without notice, so if a newly fetched file
// differs from the pinned one the script STOPS before writing anything unless `--update` is passed. The layers hold editor accounts and edit dates (the parks
// layer has `created_user` and `last_edited_user`); this repository is public, so they are never requested, and the schema refuses an answer that carries one.
// Never edit a raw file by hand: change this script and run it again.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { captureArgs, comparePinned, fetchBytes, sha256, USER_AGENT } from './lib/capture.mjs';
import { serialiseInputsManifest } from './lib/inputs-manifest.mjs';
import { BOX, OPEN_SPACE_LAYERS, openSpaceBaseUrl, openSpaceCountUrl, openSpacePageUrl, parseOpenSpaceCount, parseOpenSpacePage, serialiseOpenSpace } from './lib/openspace-capture.mjs';

/** A pinned file over this many bytes is a local cache (data/cache, git-ignored) with its hash in the manifest, like the buildings capture. */
const COMMIT_LIMIT_BYTES = 5_000_000;
const PAUSE_MS = 1500;
const MAX_REFUSALS = 2;
const MAX_PAGES = 12;

const dataDir = (sub) => fileURLToPath(new URL(`../data/${sub}/`, import.meta.url));
const { date, update } = captureArgs(process.argv.slice(2), 'usage: node scripts/capture-openspace.mjs --date YYYY-MM-DD [--update]');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The shared pollable-progress helper (reports/.progress/capture-openspace.json); a no-op where it is not installed, so the script still runs on another machine. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const progress = await loadProgress();
const keys = Object.keys(OPEN_SPACE_LAYERS);
const p = progress('capture-openspace', { total: keys.length, everyN: 1 });

let refusals = 0;
/** One request: a pause first, then the bytes. A refusal (any non-2xx answer or a timeout) is counted; the second one stops the whole capture. */
async function ask(url) {
  await sleep(PAUSE_MS);
  try {
    return await fetchBytes(url);
  } catch (err) {
    refusals++;
    console.error(`refused (${refusals} of ${MAX_REFUSALS}): ${err instanceof Error ? err.message : String(err)}`);
    if (refusals >= MAX_REFUSALS) {
      console.error('STOP: the service refused twice. Nothing was written. Try again later.');
      process.exit(1);
    }
    await sleep(10_000);
    return ask(url);
  }
}

const fetched = [];
for (const key of keys) {
  const spec = OPEN_SPACE_LAYERS[key];
  const expected = parseOpenSpaceCount((await ask(openSpaceCountUrl(key))).toString('utf8'), key);
  const features = [];
  let pages = 0;
  for (let offset = 0; ; offset += spec.page) {
    if (++pages > MAX_PAGES) throw new Error(`${spec.label}: more than ${MAX_PAGES} pages; something is wrong`);
    const page = parseOpenSpacePage((await ask(openSpacePageUrl(key, offset))).toString('utf8'), key);
    features.push(...page.features);
    if (!page.more || page.features.length === 0) break;
  }
  if (features.length !== expected) {
    console.error(`STOP: ${spec.label}: the server counts ${expected} features in the box and the pages hold ${features.length}. Nothing was written.`);
    process.exit(1);
  }
  const bytes = serialiseOpenSpace(features);
  const where = bytes.length > COMMIT_LIMIT_BYTES ? 'cache' : 'raw';
  fetched.push({ key, spec, bytes, features: features.length, where, path: `data/${where}/${spec.file}` });
  console.log(`fetched ${key}: ${features.length} features in ${pages} page(s), ${bytes.length} bytes -> data/${where}/`);
  p.tick(fetched.length, { layer: key, features: features.length });
}

const states = fetched.map((f) => ({ f, pinned: comparePinned(fileURLToPath(new URL(`../${f.path}`, import.meta.url)), f.bytes) }));
const differing = states.filter((s) => s.pinned.state === 'differs');
if (differing.length > 0 && !update) {
  for (const { f, pinned } of differing) console.error(`differs: ${f.path} (pinned sha256 ${pinned.committedSha256}, fetched ${sha256(f.bytes)})`);
  console.error('STOP: newly fetched bytes differ from the pinned files. Nothing was written. Look at the difference, then pass --update to re-pin.');
  process.exit(1);
}

const manifest = {
  format: 'duluth-openspace-inputs',
  version: 1,
  capturedOn: date,
  box: BOX,
  userAgent: USER_AGENT,
  files: fetched.map((f) => ({
    file: f.path,
    description: `${f.spec.label}; paged, ${f.spec.page} features per request, in layer order`,
    url: openSpaceBaseUrl(f.key),
    bytes: f.bytes.length,
    sha256: sha256(f.bytes),
    features: f.features,
    credit: f.spec.credit,
    licence: 'public data published by the agency named in the credit; no licence text is stated by the service',
  })),
};
// The manifest is checked against its schema before any file is written.
const manifestText = serialiseInputsManifest(manifest, 'data/raw/openspace-pins.json');
mkdirSync(dataDir('raw'), { recursive: true });
mkdirSync(dataDir('cache'), { recursive: true });
for (const f of fetched) writeFileSync(fileURLToPath(new URL(`../${f.path}`, import.meta.url)), f.bytes);
writeFileSync(`${dataDir('raw')}openspace-pins.json`, manifestText);
for (const s of states) console.log(`wrote ${s.f.path} (${s.pinned.state})`);
console.log('wrote data/raw/openspace-pins.json');
p.done({ files: fetched.length });
