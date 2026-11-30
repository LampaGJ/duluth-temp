// The shared run of scripts/capture-inspections.mjs and scripts/capture-demolition-permits.mjs: read the city portal's search by keyword (or, with --verify-only,
// check the cache file already on disk), write the cache and its manifest. The two scripts carry the @manipulation headers and the usage text; this file
// holds the one flow so the two cannot drift apart. It reads no clock: the date is the `--date` argument.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { CITY_SOURCES, CityPageSchema, citySearchBody, cityRequestText, keepRecord, parseCityFile, recordCounts, uniqueCaseIds } from './city-records.mjs';
import { USER_AGENT, captureArgs, sha256 } from './capture.mjs';
import { parseInputsManifest, serialiseInputsManifest } from './inputs-manifest.mjs';
import { RETRY_WAIT_MS, afterAnswer } from './portal-retry.mjs';
import { ROSTER_BASE_URL, ROSTER_HEADERS } from './rental-roster.mjs';

const PAUSE_MS = 1200;
/** A keyword whose answer needs more pages than this is too broad to read politely: the capture stops and says so. */
const MAX_PAGES = 20;

const root = fileURLToPath(new URL('../..', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}

/**
 * `spec`: `{ source, format, cacheRel, manifestRel, sourceText, credit, licence, job, usage }`. Exits the process on any failure and writes nothing then.
 * One request at a time, at least 1.2 s apart; a 403, a 429, or an answer that is not the portal's JSON stops it at once; a passing failure (401, 408, 5xx) is asked once more after 30 s (./portal-retry.mjs).
 */
export async function runCityCapture(spec) {
  const { date, update } = captureArgs(process.argv.slice(2), spec.usage);
  const verifyOnly = process.argv.includes('--verify-only');
  const cachePath = join(root, spec.cacheRel);
  const manifestPath = join(root, spec.manifestRel);
  const tmpPath = `${cachePath}.tmp`;
  const fail = (message) => {
    if (existsSync(tmpPath)) rmSync(tmpPath);
    console.error(message);
    process.exit(1);
  };

  async function call(path, init, what) {
    for (let attempt = 1; ; attempt++) {
      let res;
      try {
        res = await fetch(`${ROSTER_BASE_URL}${path}`, { ...init, headers: { 'User-Agent': USER_AGENT, ...ROSTER_HEADERS }, signal: AbortSignal.timeout(120_000) });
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

  const { source } = spec;
  const keywords = CITY_SOURCES[source].keywords;
  let bytes;
  let rows;
  let provenance;

  if (verifyOnly) {
    if (!existsSync(cachePath)) fail(`${spec.cacheRel} is missing; nothing to verify`);
    bytes = readFileSync(cachePath);
    rows = parseCityFile(source, JSON.parse(bytes.toString('utf8')));
    const notKept = rows.filter((r) => !keepRecord(source, r)).length;
    if (notKept > 0) fail(`STOP: ${notKept} records in ${spec.cacheRel} are not of a kept ${CITY_SOURCES[source].label} type`);
    if (uniqueCaseIds(rows) !== rows.length) fail(`STOP: ${spec.cacheRel} holds ${rows.length} records but ${uniqueCaseIds(rows)} unique CaseIds`);
    provenance = 'pinned-existing';
    console.log(`verified ${rows.length} ${CITY_SOURCES[source].label} records in ${spec.cacheRel} (unique CaseIds ${uniqueCaseIds(rows)})`);
  } else {
    const criteria = z.object({ Result: z.record(z.string(), z.unknown()) }).parse(await call('/energov/search/criteria', { method: 'GET' }, 'the criteria request')).Result;
    const byId = new Map();
    const progress = await loadProgress();
    const p = progress(spec.job, { total: keywords.length, everyN: 1 });
    let requests = 0;
    for (const [k, keyword] of keywords.entries()) {
      let read = 0;
      let totalPages = 1;
      for (let page = 1; page <= totalPages; page++) {
        if (requests++ > 0) await sleep(PAUSE_MS);
        const answer = CityPageSchema.safeParse(
          await call('/energov/search/search', { method: 'POST', headers: {}, body: JSON.stringify(citySearchBody(criteria, source, keyword, page)) }, `keyword "${keyword}" page ${page}`),
        );
        if (!answer.success) fail(`STOP: keyword "${keyword}" page ${page} does not fit the portal's answer:\n${z.prettifyError(answer.error)}\nNothing was written.`);
        const { EntityResults, TotalPages, TotalFound } = answer.data.Result;
        if (TotalPages > MAX_PAGES) fail(`STOP: keyword "${keyword}" needs ${TotalPages} pages (more than ${MAX_PAGES}): too broad to read politely. Nothing was written.`);
        totalPages = TotalPages;
        read += EntityResults.length;
        for (const r of EntityResults) if (!byId.has(r.CaseId)) byId.set(r.CaseId, r);
        console.log(`"${keyword}" page ${page}/${totalPages}: ${EntityResults.length} records (${TotalFound} found), ${byId.size} distinct in all`);
        if (page === totalPages && read !== TotalFound) fail(`STOP: keyword "${keyword}" returned ${read} records, the portal reports ${TotalFound} found. Nothing was written.`);
        if (EntityResults.length === 0) break;
      }
      p.tick(k + 1, { distinct: byId.size });
    }
    rows = parseCityFile(
      source,
      [...byId.values()].filter((r) => keepRecord(source, r)),
    );
    if (rows.length === 0) fail('STOP: no record of a kept type came back. Nothing was written.');
    mkdirSync(join(root, 'data', 'cache'), { recursive: true });
    writeFileSync(tmpPath, JSON.stringify(rows));
    bytes = readFileSync(tmpPath);
    provenance = 'capture';
    p.done({ rows: rows.length });
  }

  const sha = sha256(bytes);
  console.log(`${rows.length} ${CITY_SOURCES[source].label} records, ${bytes.length} bytes, sha256 ${sha}`);
  if (existsSync(manifestPath)) {
    const committed = parseInputsManifest(readFileSync(manifestPath, 'utf8'), spec.manifestRel, spec.format);
    if (committed.sha256 !== sha && !update) {
      if (existsSync(tmpPath)) rmSync(tmpPath);
      console.error(`STOP: the records now have different bytes than ${spec.manifestRel} records (committed sha256 ${committed.sha256}, new ${sha}). Nothing was written. Pass --update to re-pin.`);
      process.exit(1);
    }
  }
  const manifest = {
    format: spec.format,
    version: 1,
    source: spec.sourceText,
    baseUrl: ROSTER_BASE_URL,
    provenance,
    request: cityRequestText(source),
    keywords,
    userAgent: USER_AGENT,
    capturedOn: date,
    file: spec.cacheRel,
    committed: false,
    rows: rows.length,
    uniqueCaseIds: uniqueCaseIds(rows),
    types: recordCounts(rows),
    bytes: bytes.length,
    sha256: sha,
    credit: spec.credit,
    licence: spec.licence,
  };
  const manifestText = serialiseInputsManifest(manifest, spec.manifestRel);
  if (provenance === 'capture') renameSync(tmpPath, cachePath);
  mkdirSync(join(root, 'data', 'raw'), { recursive: true });
  writeFileSync(manifestPath, manifestText);
  console.log(`wrote ${provenance === 'capture' ? `${spec.cacheRel} and ` : ''}${spec.manifestRel}`);
}
