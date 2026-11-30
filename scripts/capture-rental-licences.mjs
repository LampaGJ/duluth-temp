#!/usr/bin/env node
// @manipulation capture-rental-licences
//   in:     the City of Duluth licence portal (Tyler EnerGov self service, eplace.duluthmn.gov): its search of all licences, 500 a page, read with the
//           portal's own search request (see scripts/lib/rental-roster.mjs); the rental licences (CaseType starting with "Rental License") are kept
//   out:    data/cache/rental-licences.json (an array of the portal's licence records as returned, in the order returned; a local cache of a public
//           record, NOT committed: see .gitignore, kept for the interval in scripts/lib/cache-policy.mjs, then read again)
//           + data/raw/rental-licences-inputs.json (portal, request, capture date, row count, unique CaseIds, bytes, sha256, credit; checked against the
//           manifest schema in scripts/lib/inputs-manifest.mjs before anything is written)
//   effect: preserves (a record is written as the portal returned it; every record is parsed with the schema in scripts/lib/rental-roster.mjs first, the
//           unique CaseId count over ALL answers must equal the portal's own TotalFound, and nothing is kept if it does not)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind the roster read by `npm run build:property`.
//
//   node scripts/capture-rental-licences.mjs --date YYYY-MM-DD [--update]
//   node scripts/capture-rental-licences.mjs --date YYYY-MM-DD --verify-only
//
// `--verify-only` does not touch the network: it parses the roster file already in data/cache with the same schema, checks that every record is a
// rental licence with a unique CaseId, and pins it in data/raw/rental-licences-inputs.json (provenance `pinned-existing`; the portal's TotalFound is
// then not known). The file already in the cache was written by an earlier probe of the same request.
//
// The date is required and goes into the manifest; this script never reads the clock. If a new capture differs from the committed manifest the script
// STOPS before writing anything unless `--update` is passed.
//
// THE CACHE. The city's licence roster is not stored in this repository: this capture is a cached copy, built at a courtesy interval, locally or by the deploy workflow. `npm run
// refresh:property -- --date YYYY-MM-DD` (scripts/refresh-property.mjs) runs it, with `--update`, only when the cache is missing or older than
// PROPERTY_CACHE_MAX_AGE_DAYS, and then runs the bake. The manifest holds no licence holder, address or parcel number.
//
// POLITENESS. One request at a time, at least 1.2 s apart. It stops at once on a 403, a 429, or an answer that is not the portal's JSON (a bot
// check or an error page), and nothing is written. A passing failure (401, 408, 5xx) is asked once more after a fixed 30 s wait, then it stops
// too (scripts/lib/portal-retry.mjs). The portal serves no robots.txt rule that covers its API.
//
// Progress: `reports/.progress/capture-rental-licences.json` (the shared helper in ~/.claude/lib/progress.mjs, when it exists on this machine).

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { USER_AGENT, captureArgs, sha256 } from './lib/capture.mjs';
import { parseInputsManifest, serialiseInputsManifest } from './lib/inputs-manifest.mjs';
import { RETRY_WAIT_MS, afterAnswer } from './lib/portal-retry.mjs';
import { ROSTER_BASE_URL, ROSTER_HEADERS, ROSTER_REQUEST_TEXT, RosterPageSchema, isRental, parseRosterFile, searchBody, uniqueCaseIds } from './lib/rental-roster.mjs';

const PAUSE_MS = 1200;
const CACHE_REL = 'data/cache/rental-licences.json';
const MANIFEST_REL = 'data/raw/rental-licences-inputs.json';
const CREDIT = 'City of Duluth, MN (licence portal, rental licences)';
const LICENCE = 'not stated by the portal; public records of the city';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifestPath = join(root, MANIFEST_REL);
const cachePath = join(root, CACHE_REL);
const tmpPath = `${cachePath}.tmp`;

const { date, update } = captureArgs(process.argv.slice(2), 'usage: node scripts/capture-rental-licences.mjs --date YYYY-MM-DD [--update | --verify-only]');
const verifyOnly = process.argv.includes('--verify-only');

const fail = (message) => {
  if (existsSync(tmpPath)) rmSync(tmpPath);
  console.error(message);
  process.exit(1);
};

async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const progress = await loadProgress();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One request; a passing failure is asked once more (scripts/lib/portal-retry.mjs); anything else but a 200 with JSON stops the capture. */
async function call(path, init, what) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(`${ROSTER_BASE_URL}${path}`, { ...init, headers: { 'User-Agent': USER_AGENT, ...ROSTER_HEADERS, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(120_000) });
    } catch (err) {
      return fail(`STOP: ${what} failed (${err instanceof Error ? err.message : String(err)}). Nothing was written.`);
    }
    const next = afterAnswer(res.status, attempt);
    if (next === 'retry') {
      console.log(`the portal answered ${res.status} to ${what}; waiting ${RETRY_WAIT_MS / 1000} s and asking once more`);
      await sleep(RETRY_WAIT_MS);
      continue;
    }
    if (next === 'stop')
      return fail(`STOP: the portal answered ${res.status} to ${what}${res.status === 403 || res.status === 429 ? ' (a refusal: do not retry from here)' : ''}. Nothing was written.`);
    const body = await res.text();
    try {
      return JSON.parse(body);
    } catch {
      return fail(`STOP: the portal's answer to ${what} is not JSON (a bot check or an error page?): ${body.slice(0, 120)}. Nothing was written.`);
    }
  }
}

let bytes;
let rows;
let totalFound;
let provenance;

if (verifyOnly) {
  if (!existsSync(cachePath)) fail(`${CACHE_REL} is missing; nothing to verify`);
  bytes = readFileSync(cachePath);
  rows = parseRosterFile(JSON.parse(bytes.toString('utf8')));
  const notRental = rows.filter((r) => !isRental(r)).length;
  if (notRental > 0) fail(`STOP: ${notRental} records in ${CACHE_REL} are not rental licences`);
  if (uniqueCaseIds(rows) !== rows.length) fail(`STOP: ${CACHE_REL} holds ${rows.length} records but ${uniqueCaseIds(rows)} unique CaseIds`);
  provenance = 'pinned-existing';
  console.log(`verified ${rows.length} rental licence records in ${CACHE_REL} (unique CaseIds ${uniqueCaseIds(rows)})`);
} else {
  const criteria = z.object({ Result: z.record(z.string(), z.unknown()) }).parse(await call('/energov/search/criteria', { method: 'GET' }, 'the criteria request')).Result;
  const all = [];
  const p = progress('capture-rental-licences', { total: 16, everyN: 1 });
  let totalPages = 1;
  for (let page = 1; page <= totalPages; page++) {
    if (page > 1) await sleep(PAUSE_MS);
    const answer = RosterPageSchema.safeParse(await call('/energov/search/search', { method: 'POST', body: JSON.stringify(searchBody(criteria, page)) }, `page ${page}`));
    if (!answer.success) fail(`STOP: page ${page} does not fit the roster schema:\n${z.prettifyError(answer.error)}\nNothing was written.`);
    const { EntityResults, TotalPages, TotalFound } = answer.data.Result;
    totalPages = TotalPages;
    totalFound = TotalFound;
    all.push(...EntityResults);
    p.tick(page, { rows: all.length });
    console.log(`page ${page}/${totalPages}: ${EntityResults.length} records, ${all.length} in all`);
    if (EntityResults.length === 0) break;
  }
  if (uniqueCaseIds(all) !== totalFound) fail(`STOP: ${uniqueCaseIds(all)} unique CaseIds came back, the portal reports ${totalFound} found. Nothing was written.`);
  rows = all.filter(isRental);
  if (rows.length === 0) fail('STOP: no rental licence came back. Nothing was written.');
  writeFileSync(tmpPath, JSON.stringify(rows));
  bytes = readFileSync(tmpPath);
  provenance = 'capture';
  p.done({ rows: rows.length });
}

const sha = sha256(bytes);
console.log(`${rows.length} rental licence records, ${bytes.length} bytes, sha256 ${sha}`);

if (existsSync(manifestPath)) {
  const committed = parseInputsManifest(readFileSync(manifestPath, 'utf8'), MANIFEST_REL, 'duluth-rental-licences-inputs');
  if (committed.sha256 !== sha && !update) {
    if (existsSync(tmpPath)) rmSync(tmpPath);
    console.error(`STOP: the roster now has different bytes than ${MANIFEST_REL} records (committed sha256 ${committed.sha256}, new ${sha}). Nothing was written. Pass --update to re-pin.`);
    process.exit(1);
  }
}
const manifest = {
  format: 'duluth-rental-licences-inputs',
  version: 1,
  source: 'City of Duluth licence portal (Tyler EnerGov self service): rental licences',
  baseUrl: ROSTER_BASE_URL,
  provenance,
  request: ROSTER_REQUEST_TEXT,
  userAgent: USER_AGENT,
  capturedOn: date,
  file: CACHE_REL,
  committed: false,
  ...(totalFound === undefined ? {} : { totalFound }),
  rows: rows.length,
  uniqueCaseIds: uniqueCaseIds(rows),
  bytes: bytes.length,
  sha256: sha,
  credit: CREDIT,
  licence: LICENCE,
};
const manifestText = serialiseInputsManifest(manifest, MANIFEST_REL);
if (provenance === 'capture') renameSync(tmpPath, cachePath);
mkdirSync(join(root, 'data', 'raw'), { recursive: true });
writeFileSync(manifestPath, manifestText);
console.log(`wrote ${provenance === 'capture' ? `${CACHE_REL} and ` : ''}${MANIFEST_REL}`);
