#!/usr/bin/env node
// @manipulation capture-tax-forfeit
//   in:     the St. Louis County (MN) "Parcels" layer, layer 7 of the county's Open_Data MapServer, read with the layer's query operation only (GET, paged by OBJECTID,
//           2,000 a page, no geometry): query one, the Duluth lots (lot numbers starting 010-) whose Ownership is Tax Forfeit, two fields (PRCL_NBR, Ownership); query
//           two, the Duluth lots marked delinquent or with a projected forfeiture year, three fields (PRCL_NBR, DELINQUENT, PRJ_FORF_YR)
//   out:    data/cache/tax-forfeit.json ({ forfeited: [...], tax: [...] }, each record as the service returned it, in OBJECTID order; a local cache of a public record,
//           NOT committed: see .gitignore, kept for the interval in scripts/lib/cache-policy.mjs, then read again)
//           + data/raw/tax-forfeit-inputs.json (service URL, the exact queries, the fields asked for, capture date, record counts, bytes, sha256, credit; checked against
//           the manifest schema in scripts/lib/inputs-manifest.mjs before the cache is moved into place)
//   effect: preserves (every feature is written as the service returned it; each is parsed with the strict schemas in scripts/lib/tax-forfeit.mjs first, so an attribute
//           nobody asked for, or a geometry, fails the capture, and nothing is kept if a feature does not fit)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind the county-held mark of `npm run build:property`.
//
//   node scripts/capture-tax-forfeit.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; this script never reads the clock. The county can edit its data at any time, so if the new sha256 differs from the
// committed manifest the script STOPS before writing anything unless `--update` is passed.
//
// THE CACHE. The county's records are not replicated in this repository: `npm run refresh:property -- --date YYYY-MM-DD` (scripts/refresh-property.mjs) runs this with
// --update only when the cache is missing or older than PROPERTY_CACHE_MAX_AGE_DAYS, and then runs the bake. The manifest holds no lot number, name or address.
//
// POLITENESS. One request at a time, 1.5 s between requests. A page that fails (an error answer, a timeout) is tried once more after 10 s; the second failure stops the
// whole capture and nothing is written. A 403 or 429 stops it at once. About three requests in all (the forfeited lots are about 3,700, two pages).

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { USER_AGENT, captureArgs, fetchBytes, sha256 } from './lib/capture.mjs';
import { parseInputsManifest, serialiseInputsManifest } from './lib/inputs-manifest.mjs';
import {
  FORFEIT_FIELDS,
  FORFEIT_LAYER_URL,
  FORFEIT_PAGE_SIZE,
  FORFEIT_WHERE,
  FeaturePageSchema,
  ForfeitFeatureSchema,
  TAX_FIELDS,
  TAX_WHERE,
  TaxFeatureSchema,
  forfeitQuery,
  parseTaxForfeitFile,
  taxQuery,
} from './lib/tax-forfeit.mjs';

const PAUSE_MS = 1500;
const RETRY_WAIT_MS = 10_000;
const MIN_FORFEITED = 500;
const CACHE_REL = 'data/cache/tax-forfeit.json';
const MANIFEST_REL = 'data/raw/tax-forfeit-inputs.json';
const CREDIT = 'St. Louis County, MN - Enterprise GIS (Open Data service, Parcels layer)';
const LICENCE = 'not stated on the layer; published by the county as Open Data';

const root = fileURLToPath(new URL('..', import.meta.url));
const cachePath = join(root, CACHE_REL);
const manifestPath = join(root, MANIFEST_REL);
const tmpPath = `${cachePath}.tmp`;

const { date, update } = captureArgs(process.argv.slice(2), 'usage: node scripts/capture-tax-forfeit.mjs --date YYYY-MM-DD [--update]');

/** The shared pollable-progress helper (reports/.progress/capture-tax-forfeit.json); a no-op where it is not installed. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const p = (await loadProgress())('capture-tax-forfeit', { total: 2, everyN: 1 });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fail = (message) => {
  if (existsSync(tmpPath)) rmSync(tmpPath);
  console.error(message);
  process.exit(1);
};

/** One GET of the layer's query operation. Two tries at most; a 403 or 429, or a second failure, stops the capture. */
async function ask(params, what) {
  const url = `${FORFEIT_LAYER_URL}/query?${new URLSearchParams(params).toString()}`;
  let last = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const json = JSON.parse((await fetchBytes(url, { timeoutMs: 120_000 })).toString('utf8'));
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

let requests = 0;
/** Every page of one query, each feature parsed with `schema`; returns the attributes in the order served. */
async function readAll(makeQuery, schema, name) {
  const out = [];
  for (let page = 0; ; page++) {
    if (requests++ > 0) await sleep(PAUSE_MS);
    const json = FeaturePageSchema.safeParse(await ask(makeQuery(page * FORFEIT_PAGE_SIZE), `${name} page ${page + 1}`));
    if (!json.success) fail(`STOP: ${name} page ${page + 1} is not a feature page:\n${z.prettifyError(json.error)}\nNothing was written.`);
    const { features, exceededTransferLimit } = json.data;
    for (const f of features) {
      const parsed = schema.safeParse(f);
      if (!parsed.success) fail(`STOP: ${name} feature ${out.length + 1} does not fit its strict schema:\n${z.prettifyError(parsed.error)}\nNothing was written.`);
      out.push(parsed.data.attributes);
    }
    console.log(`${name} page ${page + 1}: ${features.length} lots, ${out.length} in all`);
    if (features.length === 0 || (features.length < FORFEIT_PAGE_SIZE && exceededTransferLimit !== true)) break;
  }
  return out;
}

mkdirSync(join(root, 'data', 'cache'), { recursive: true });
if (existsSync(tmpPath)) rmSync(tmpPath);

const forfeited = await readAll(forfeitQuery, ForfeitFeatureSchema, 'tax forfeit lots');
if (forfeited.length < MIN_FORFEITED) fail(`STOP: only ${forfeited.length} tax forfeit lots came back; expected at least ${MIN_FORFEITED}. Nothing was written.`);
p.tick(1, { forfeited: forfeited.length });
const tax = await readAll(taxQuery, TaxFeatureSchema, 'delinquent or projected-forfeiture lots');
p.done({ forfeited: forfeited.length, tax: tax.length });

const body = JSON.stringify({ forfeited, tax });
parseTaxForfeitFile(JSON.parse(body));
writeFileSync(tmpPath, body);
const bytes = readFileSync(tmpPath);
const sha = sha256(bytes);
console.log(`${forfeited.length} forfeited, ${tax.length} delinquent or projected, ${bytes.length} bytes, sha256 ${sha}`);

if (existsSync(manifestPath)) {
  const committed = parseInputsManifest(readFileSync(manifestPath, 'utf8'), MANIFEST_REL, 'duluth-tax-forfeit-inputs');
  if (committed.sha256 !== sha && !update) {
    rmSync(tmpPath);
    console.error(
      `STOP: the county now returns different bytes than ${MANIFEST_REL} records (committed sha256 ${committed.sha256}, new ${sha}). Nothing was written. Look at the difference, then pass --update to re-pin.`,
    );
    process.exit(1);
  }
}
const asSent = (query) =>
  Object.entries(query)
    .filter(([k]) => k !== 'resultOffset' && k !== 'resultRecordCount')
    .map(([k, v]) => `${k}=${v}`)
    .join(' & ');
const manifest = {
  format: 'duluth-tax-forfeit-inputs',
  version: 1,
  source: 'St. Louis County, MN: Parcels (Open_Data MapServer, layer 7), tax forfeit, delinquent and projected-forfeiture lots in Duluth',
  url: FORFEIT_LAYER_URL,
  queries: [asSent(forfeitQuery(0)), asSent(taxQuery(0))],
  outFields: [...new Set([...FORFEIT_FIELDS, ...TAX_FIELDS])],
  pageSize: FORFEIT_PAGE_SIZE,
  userAgent: USER_AGENT,
  capturedOn: date,
  file: CACHE_REL,
  committed: false,
  forfeited: forfeited.length,
  taxMarked: tax.length,
  bytes: bytes.length,
  sha256: sha,
  credit: CREDIT,
  licence: LICENCE,
};
const manifestText = serialiseInputsManifest(manifest, MANIFEST_REL);
renameSync(tmpPath, cachePath);
mkdirSync(join(root, 'data', 'raw'), { recursive: true });
writeFileSync(manifestPath, manifestText);
console.log(`wrote ${CACHE_REL} and ${MANIFEST_REL} (where: ${FORFEIT_WHERE} ; ${TAX_WHERE})`);
