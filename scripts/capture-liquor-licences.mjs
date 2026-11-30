#!/usr/bin/env node
// @manipulation capture-liquor-licences
//   in:     the City of Duluth council's public Legistar web API (https://webapi.legistar.com/v1/duluth-mn), read with GET only and asking for named fields only:
//           1. the matters whose title holds "LIQUOR LICENSE RENEWALS", newest first (the yearly renewal resolution is found by its title, never by a fixed id);
//           2. the attachments of that matter (the workbook is the .xlsx on the Legistar file host);
//           3. the workbook itself (about 18 kB: an .xlsx, read here with a small zip and XML reader, scripts/lib/liquor-licences.mjs);
//           4. the matters whose title holds "LIQUOR", introduced since 2025-01-01 (new applications, transfers, temporary licences, expansions)
//   out:    data/cache/liquor-licences.json (git-ignored local cache: the renewal matter, one record per licence (category, licensee, trade name, address note, sheet row)
//           and the liquor-titled matters (id, file number, day, title, type, status)) + data/raw/liquor-licences-inputs.json (the matter's file number and day, the
//           workbook's address, size and sha256, counts, the cache's size and sha256, credit; no licensee, trade name or address; checked against the manifest schema
//           in scripts/lib/inputs-manifest.mjs before anything is written)
//   effect: reduces (the matter record is cut to six fields by the request and by a strict schema, so the staff e-mail address Legistar keeps on a matter is never read;
//           the workbook is cut to the three columns it holds; its document properties, which name a staff member and a folder, are never read)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind the liquor licences of `npm run build:property`.
//
//   node scripts/capture-liquor-licences.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; this script never reads the clock. The council posts a new list each June and the matter list moves every
// week, so a new capture differs from the pinned one: the script STOPS before writing unless `--update` is passed (`npm run refresh:property` passes it).
//
// WHAT IS NOT HERE. The city's licence portal holds no liquor licences; the State of Minnesota's lookup answers an automated search with a bot check and is
// never touched. Capacity (occupant load) is published nowhere as data. See docs/datasets.md, "Not available or not used".
//
// POLITENESS. One request at a time, at least 1.3 s apart, the User-Agent of scripts/lib/capture.mjs. A 403 or 429 stops the capture at once; any other failure is
// tried once more after 10 s, and a second failure stops it. About four requests in all.

import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { USER_AGENT, captureArgs, comparePinned, fetchBytes, sha256 } from './lib/capture.mjs';
import { serialiseInputsManifest } from './lib/inputs-manifest.mjs';
import {
  LEGISTAR_BASE,
  MATTERS_LIMIT,
  MATTERS_SINCE,
  attachmentsUrl,
  mattersSinceUrl,
  parseAttachments,
  parseMatters,
  parseWorkbook,
  pickRenewalMatter,
  pickWorkbook,
  renewalSearchUrl,
  serialiseLiquorFile,
} from './lib/liquor-licences.mjs';

const PAUSE_MS = 1300;
const RETRY_WAIT_MS = 10_000;
const MIN_LICENCES = 50;
const MAX_WORKBOOKS_TRIED = 3;
const CACHE_REL = 'data/cache/liquor-licences.json';
const MANIFEST_REL = 'data/raw/liquor-licences-inputs.json';

const root = fileURLToPath(new URL('..', import.meta.url));
const cachePath = join(root, CACHE_REL);
const manifestPath = join(root, MANIFEST_REL);
const tmpPath = `${cachePath}.tmp`;

const { date, update } = captureArgs(process.argv.slice(2), 'usage: node scripts/capture-liquor-licences.mjs --date YYYY-MM-DD [--update]');

/** The shared pollable-progress helper (reports/.progress/capture-liquor-licences.json); a no-op where it is not installed. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const p = (await loadProgress())('capture-liquor-licences', { total: 4, everyN: 1 });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fail = (message) => {
  if (existsSync(tmpPath)) rmSync(tmpPath);
  console.error(message);
  process.exit(1);
};

let requests = 0;
/** One request, politely: a pause before every request but the first; a 403 or 429 stops the capture; any other failure is tried once more. */
async function ask(url, what) {
  let last = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (requests++ > 0) await sleep(PAUSE_MS);
    try {
      return await fetchBytes(url);
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
      if (/HTTP (403|429)/.test(last)) fail(`STOP: the council's service refused ${what} (${last}). Nothing was written. Do not retry from here; report it.`);
      console.warn(`${what}: attempt ${attempt} failed: ${last}`);
      if (attempt < 2) await sleep(RETRY_WAIT_MS);
    }
  }
  return fail(`STOP: ${what} failed twice (${last}). Nothing was written.`);
}

// 1 and 2. The renewal resolution and its workbook.
const remaining = parseMatters((await ask(renewalSearchUrl(), 'the renewal search')).toString('utf8'));
let matter = null;
let workbook = null;
for (let tried = 0; tried < MAX_WORKBOOKS_TRIED; tried++) {
  matter = pickRenewalMatter(remaining);
  if (matter === null) break;
  remaining.splice(remaining.indexOf(matter), 1);
  const attachments = parseAttachments((await ask(attachmentsUrl(matter.id), `the attachments of matter ${matter.id}`)).toString('utf8'));
  workbook = pickWorkbook(attachments);
  if (workbook !== null) break;
  console.warn(`matter ${matter.id} (${matter.file}) has no .xlsx attachment; trying the next newest`);
}
if (matter === null || workbook === null) fail('STOP: no liquor licence renewal resolution with a workbook was found. Nothing was written.');
console.log(`renewal matter ${matter.id}, file ${matter.file}, ${matter.date}: attachment ${workbook.id}`);
p.tick(1, { step: 'renewal matter' });

// 3. The workbook.
const workbookBytes = await ask(workbook.url, 'the workbook');
let parsed;
try {
  parsed = parseWorkbook(new Uint8Array(workbookBytes.buffer, workbookBytes.byteOffset, workbookBytes.byteLength));
} catch (err) {
  fail(`STOP: the workbook could not be read: ${err instanceof Error ? err.message : String(err)}\nNothing was written.`);
}
if (parsed.licences.length < MIN_LICENCES) fail(`STOP: only ${parsed.licences.length} licences were read from the workbook; expected at least ${MIN_LICENCES}. Nothing was written.`);
console.log(`read ${parsed.licences.length} licences in ${parsed.categories.length} categories from ${workbookBytes.length} bytes`);
p.tick(2, { step: 'workbook' });

// 4. The liquor-titled matters since the fixed day.
const matters = parseMatters((await ask(mattersSinceUrl(), 'the liquor matters')).toString('utf8'));
if (matters.length >= MATTERS_LIMIT) fail(`STOP: the service answered ${matters.length} matters, its limit; the list may be cut short. Nothing was written.`);
console.log(`read ${matters.length} liquor-titled matters since ${MATTERS_SINCE}`);
p.tick(3, { step: 'matters' });

const cacheText = serialiseLiquorFile({
  format: 'duluth-liquor-licences',
  version: 1,
  matter: { id: matter.id, file: matter.file, date: matter.date, title: matter.title },
  attachment: { id: workbook.id, name: workbook.name },
  categories: parsed.categories,
  licences: parsed.licences,
  mattersSince: MATTERS_SINCE,
  matters,
});
const cacheBytes = Buffer.from(cacheText);

const pinned = comparePinned(cachePath, cacheBytes);
if (pinned.state === 'differs' && !update) {
  fail(
    `STOP: the newly read list differs from the pinned cache (pinned sha256 ${pinned.committedSha256}, new ${sha256(cacheBytes)}). Nothing was written. Look at the difference, then pass --update to re-pin.`,
  );
}

const manifestText = serialiseInputsManifest(
  {
    format: 'duluth-liquor-licences-inputs',
    version: 1,
    source: "City of Duluth city council, Legistar web API: the yearly liquor licence renewal resolution, its attached list of licences, and the council's liquor-titled matters",
    baseUrl: LEGISTAR_BASE,
    userAgent: USER_AGENT,
    capturedOn: date,
    file: CACHE_REL,
    committed: false,
    matter: { id: matter.id, file: matter.file, date: matter.date },
    workbook: { url: workbook.url, bytes: workbookBytes.length, sha256: sha256(workbookBytes) },
    licences: parsed.licences.length,
    matters: matters.length,
    mattersSince: MATTERS_SINCE,
    bytes: cacheBytes.length,
    sha256: sha256(cacheBytes),
    credit: 'City of Duluth city council (Legistar)',
    licence: 'public record published by the city council; no licence text is stated by the service',
  },
  MANIFEST_REL,
);

mkdirSync(join(root, 'data', 'cache'), { recursive: true });
mkdirSync(join(root, 'data', 'raw'), { recursive: true });
writeFileSync(tmpPath, cacheBytes);
renameSync(tmpPath, cachePath);
writeFileSync(manifestPath, manifestText);
console.log(`wrote ${CACHE_REL} (${pinned.state}): ${cacheBytes.length} bytes, ${parsed.licences.length} licences, ${matters.length} matters`);
console.log(`wrote ${MANIFEST_REL}`);
p.done({ licences: parsed.licences.length, matters: matters.length });
