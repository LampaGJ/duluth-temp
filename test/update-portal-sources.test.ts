import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { VERIFY_SPECS, verifyCachedRecords } from '../scripts/lib/city-capture.mjs';
import { CITY_SOURCES, CityPageSchema, keepRecord, parseCityFile, type CityRecord, type CitySource } from '../scripts/lib/city-records.mjs';
import { parseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { MAX_ATTEMPTS, RETRY_WAIT_MS, TRANSIENT_STATUSES } from '../scripts/lib/portal-retry.mjs';
import { PROPERTY_OLD_FORMS, readPropertyPin } from '../scripts/lib/property-manifests.mjs';
import { RosterPageSchema, isRental, uniqueCaseIds, type RosterRecord } from '../scripts/lib/rental-roster.mjs';
import { codeHashes, type FinishFunction } from '../scripts/lib/update/assemble.mjs';
import { createEngine, fakeClock, nodeStagingIo, type EngineTransport, type TransportRequest, type TransportResponse } from '../scripts/lib/update/engine.mjs';
import { loadRegistry, sourceByKey, type Source } from '../scripts/lib/update/index.mjs';
import { updateViaEngine } from '../scripts/lib/update/run.mjs';
import { parseWrapperArgs } from '../scripts/lib/update/wrapper.mjs';

// The three city portal sources that moved onto the updater engine (issue #58, stage 2, item migrate-portal-sources): the rental licences, the
// inspections and the demolition permits. No network: the transport answers from a synthetic recording in the portal's own response shape
// (test/fixtures/update/recordings/portal-*.json), the sleeper is fake. Every holder, parcel number and address in the recordings is invented.

const repo = join(__dirname, '..');
const real = loadRegistry();
const readRepo = (p: string) => (existsSync(join(repo, p)) ? readFileSync(join(repo, p), 'utf8') : null);
const enc = (s: string) => new TextEncoder().encode(s);
const sha = (text: string) => createHash('sha256').update(enc(text)).digest('hex');

type Answer = { status: number; json?: unknown; text?: string; fixture?: string; type?: string };
/** An answer, or a list of answers given one after the other to the same request (the last one repeats). */
type Recording = { note: string; answers: Record<string, Answer | Answer[]> };

/** A transport that answers from a recording by request label; an unrecorded request answers 404 (the portal has no such page). */
function reader(rec: Recording, log: TransportRequest[] = []): EngineTransport {
  const seen = new Map<string, number>();
  return async (req): Promise<TransportResponse> => {
    log.push(req);
    const label = req.request.label;
    const entry = rec.answers[label];
    if (entry === undefined) return { status: 404, headers: {}, body: enc('no recording') };
    const n = seen.get(label) ?? 0;
    seen.set(label, n + 1);
    const a = Array.isArray(entry) ? (entry[Math.min(n, entry.length - 1)] as Answer) : entry;
    const body = a.fixture !== undefined ? readFileSync(join(repo, 'test/fixtures/update', a.fixture)) : enc(a.json !== undefined ? JSON.stringify(a.json) : (a.text ?? ''));
    return { status: a.status, headers: { 'content-type': a.type ?? 'application/json' }, body: new Uint8Array(body) };
  };
}

const loadRecording = (name: string) => JSON.parse(readFileSync(join(repo, 'test/fixtures/update/recordings', `${name}.json`), 'utf8')) as Recording;
const answerText = (rec: Recording, label: string) => {
  const a = rec.answers[label];
  if (a === undefined || Array.isArray(a)) throw new Error(`no single recorded answer ${label}`);
  return a.text ?? JSON.stringify(a.json);
};

/** A fresh scratch root, with `seed` files (path to text) already in it: the pinned files of an earlier capture. */
const newRoot = (seed: Record<string, string> = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'update-portal-'));
  mkdirSync(join(root, 'data', 'cache'), { recursive: true });
  mkdirSync(join(root, 'data', 'raw'), { recursive: true });
  for (const [path, text] of Object.entries(seed)) writeFileSync(join(root, path), text);
  return root;
};

async function runOnce(source: Source, transport: EngineTransport, finish: FinishFunction, { root = newRoot() }: { root?: string } = {}) {
  const io = nodeStagingIo(join(root, 'data/cache/.staging'));
  const clock = fakeClock();
  const runKey = 'portal';
  const engine = createEngine({ registry: real, transport, sleep: clock.sleep, now: clock.now, io, runKey, maxRequests: 100 });
  const outcome = await updateViaEngine({ engine, source, io, runKey, date: '2026-11-30', recordSchema: null, finish, holdChanged: false, code: codeHashes(source, readRepo), root });
  const file = (p: string) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : null);
  return { outcome, root, pinned: file(source.outputs[0]?.path ?? ''), manifest: file(source.manifest?.path ?? ''), clock };
}

/** The function the registry entry names, imported the way scripts/update.mjs imports it. */
async function finishOf(source: Source): Promise<FinishFunction> {
  const ref = source.assembly?.finish;
  if (!ref) throw new Error(`${source.key} declares no finish function`);
  const mod = (await import(/* @vite-ignore */ pathToFileURL(join(repo, ref.path)).href)) as Record<string, FinishFunction>;
  const fn = mod[ref.name];
  if (typeof fn !== 'function') throw new Error(`${ref.path} exports no ${ref.name}`);
  return fn;
}

const KEYS = ['rental-licences-city', 'inspections-city', 'demolition-permits-city'] as const;
type Key = (typeof KEYS)[number];
const OLD_FORM: Record<Key, string> = {
  'rental-licences-city': 'duluth-rental-licences-inputs',
  'inspections-city': 'duluth-inspections-inputs',
  'demolition-permits-city': 'duluth-demolition-permits-inputs',
};

// ---- what the old capture scripts wrote from the same recorded answers ---------------------------------------------------------------------

/** capture-rental-licences.mjs, transcribed: every page parsed with the roster schema, the unique CaseIds checked against TotalFound, the rental ones written as one compact JSON array. */
function oldRental(rec: Recording): string {
  const all: RosterRecord[] = [];
  let totalPages = 1;
  let totalFound = -1;
  for (let page = 1; page <= totalPages; page++) {
    const answer = RosterPageSchema.safeParse(JSON.parse(answerText(rec, `page ${page}`)));
    if (!answer.success) throw new Error(`page ${page} does not fit the roster schema`);
    const { EntityResults, TotalPages, TotalFound } = answer.data.Result;
    totalPages = TotalPages;
    totalFound = TotalFound;
    all.push(...EntityResults);
    if (EntityResults.length === 0) break;
  }
  if (uniqueCaseIds(all) !== totalFound) throw new Error(`${uniqueCaseIds(all)} unique CaseIds came back, the portal reports ${totalFound} found`);
  const rows = all.filter(isRental);
  if (rows.length === 0) throw new Error('no rental licence came back');
  return JSON.stringify(rows);
}

/** scripts/lib/city-capture.mjs (runCityCapture), transcribed: each keyword read page by page, de-duplicated by CaseId, the kept types parsed with the source's record schema, one compact JSON array. */
function oldCity(source: CitySource, rec: Recording): string {
  const byId = new Map<string, CityRecord | { CaseId: string }>();
  for (const keyword of CITY_SOURCES[source].keywords) {
    let read = 0;
    let totalPages = 1;
    for (let page = 1; page <= totalPages; page++) {
      const answer = CityPageSchema.parse(JSON.parse(answerText(rec, `"${keyword}" page ${page}`)));
      const { EntityResults, TotalPages, TotalFound } = answer.Result;
      totalPages = TotalPages;
      read += EntityResults.length;
      for (const r of EntityResults) if (!byId.has(r.CaseId)) byId.set(r.CaseId, r);
      if (page === totalPages && read !== TotalFound) throw new Error(`keyword "${keyword}" returned ${read} records, the portal reports ${TotalFound} found`);
      if (EntityResults.length === 0) break;
    }
  }
  const rows = parseCityFile(
    source,
    [...byId.values()].filter((r) => keepRecord(source, r as CityRecord)),
  );
  if (rows.length === 0) throw new Error('no record of a kept type came back');
  return JSON.stringify(rows);
}

type Case = { key: Key; recording: string; old: (r: Recording) => string; records: number; first: string; mid: string; last: string };
const CASES: Case[] = [
  { key: 'rental-licences-city', recording: 'portal-rental', old: oldRental, records: 6, first: 'page 1', mid: 'page 2', last: 'page 3' },
  { key: 'inspections-city', recording: 'portal-inspections', old: (r) => oldCity('inspections', r), records: 9, first: '"condemnation" page 1', mid: '"vacant" page 2', last: '"board" page 1' },
  { key: 'demolition-permits-city', recording: 'portal-permits', old: (r) => oldCity('permits', r), records: 4, first: '"wrecking" page 1', mid: '"wrecking" page 1', last: '"demolition" page 1' },
];
const caseOf = (key: Key) => CASES.find((c) => c.key === key) as Case;

type Page = { Result: { EntityResults: Record<string, unknown>[]; TotalPages: number; TotalFound: number } };
const single = (r: Recording, label: string) => {
  const a = r.answers[label];
  if (a === undefined || Array.isArray(a)) throw new Error(`no single recorded answer ${label}`);
  return a;
};
const page = (r: Recording, label: string) => single(r, label).json as Page;
const records = (r: Recording, label: string) => page(r, label).Result.EntityResults;

/** Run a case on its recording after `change` edited it. */
async function edit(c: Case, change: (r: Recording) => void, root?: string) {
  const rec = loadRecording(c.recording);
  change(rec);
  const source = sourceByKey(real, c.key);
  const log: TransportRequest[] = [];
  const run = await runOnce(source, reader(rec, log), await finishOf(source), root === undefined ? {} : { root });
  return { ...run, log };
}
const none = (run: { pinned: string | null; manifest: string | null }) => expect([run.pinned, run.manifest]).toEqual([null, null]);

describe('the three sources are registered as migrated, on the one portal host, in the files the deploy caches', () => {
  it('declares viaUpdater with a finish function that exists, and keeps each manifest and cache path it had', async () => {
    const wrong: string[] = [];
    const paths: Record<string, string[]> = {};
    for (const key of KEYS) {
      const s = sourceByKey(real, key);
      if (!s.viaUpdater) wrong.push(`${key}: viaUpdater`);
      if (s.assembly?.finish === null || s.assembly?.finish === undefined) wrong.push(`${key}: no finish`);
      await finishOf(s).catch((err: unknown) => wrong.push(`${key}: ${String(err)}`));
      paths[key] = [s.manifest?.path ?? '', ...s.outputs.map((o) => `${o.store}:${o.path}`)];
    }
    expect(wrong).toEqual([]);
    expect(paths).toEqual({
      'rental-licences-city': ['data/raw/rental-licences-inputs.json', 'cache:data/cache/rental-licences.json'],
      'inspections-city': ['data/raw/inspections-inputs.json', 'cache:data/cache/inspections.json'],
      'demolition-permits-city': ['data/raw/demolition-permits-inputs.json', 'cache:data/cache/demolition-permits.json'],
    });
  });

  it('names the updater form for each manifest, which the real runs of 2026-11-30 wrote, and keeps the old form readable and named for the refresh list and --verify-only', () => {
    expect(KEYS.map((k) => sourceByKey(real, k).manifest?.form)).toEqual(KEYS.map(() => 'duluth-updater-inputs'));
    expect(KEYS.map((k) => PROPERTY_OLD_FORMS[k])).toEqual(KEYS.map((k) => OLD_FORM[k]));
    // Where the manifest is on disk, its form is the one the registry names.
    const onDisk = KEYS.map((k) => {
      const text = readRepo(sourceByKey(real, k).manifest?.path ?? '');
      return text === null ? null : (JSON.parse(text) as { format: string }).format;
    });
    expect(onDisk.filter((f) => f !== null && f !== 'duluth-updater-inputs')).toEqual([]);
  });

  it('points all three at the one duluth-portal host entry, which carries the portal-retry policy and the roster headers', () => {
    const portal = real.hosts['duluth-portal'];
    expect(KEYS.map((k) => sourceByKey(real, k).hosts)).toEqual([['duluth-portal'], ['duluth-portal'], ['duluth-portal']]);
    expect([portal?.transientStatuses, portal?.retry.attempts, portal?.retry.waitMs]).toEqual([TRANSIENT_STATUSES, MAX_ATTEMPTS, RETRY_WAIT_MS]);
    expect([portal?.retry.attempts, portal?.retry.waitMs, portal?.minIntervalMs]).toEqual([2, 30_000, 2000]);
    expect(Object.keys(real.hosts).filter((h) => real.hosts[h]?.baseUrl === portal?.baseUrl)).toEqual(['duluth-portal']);
  });

  it('gives each keyword search a run budget that covers its page cap, and stays inside the portal host budget (the real permits run needed more than 7)', () => {
    const rows = (['inspections-city', 'demolition-permits-city'] as const).map((k) => {
      const s = sourceByKey(real, k);
      if (s.request.kind !== 'keyword-fanout') throw new Error(`${k} is keyword-fanout`);
      return [k, s.budget >= 1 + s.request.maxPagesPerKeyword, s.budget <= (real.hosts['duluth-portal']?.budgetPerRun ?? 0)];
    });
    expect(rows).toEqual([
      ['inspections-city', true, true],
      ['demolition-permits-city', true, true],
    ]);
  });

  it('leaves no pause, retry or fetch of its own in the libraries the three captures shared', () => {
    const offenders: string[] = [];
    for (const file of ['scripts/lib/city-capture.mjs', 'scripts/lib/city-records.mjs', 'scripts/lib/rental-roster.mjs']) {
      const code = (readRepo(file) ?? '')
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*') && !l.trimStart().startsWith('/**'))
        .join('\n');
      for (const re of [/\bPAUSE_MS\b/, /\bafterAnswer\b/, /\bRETRY_WAIT_MS\b/, /\bsleep\b/, /\bfetch\(/, /AbortSignal\.timeout/]) if (re.test(code)) offenders.push(`${file}: ${re.source}`);
    }
    expect(offenders).toEqual([]);
  });
});

describe('the engine path writes the bytes the capture scripts wrote from the same recorded answers', () => {
  it('pins each of the three sources byte for byte, twice, with the capture date', async () => {
    const results: Record<string, unknown> = {};
    for (const c of CASES) {
      const source = sourceByKey(real, c.key);
      const rec = loadRecording(c.recording);
      const finish = await finishOf(source);
      const a = await runOnce(source, reader(rec), finish);
      const b = await runOnce(source, reader(rec), finish);
      const expected = c.old(rec);
      results[c.key] = {
        outcome: a.outcome.outcome,
        error: a.outcome.error,
        sameAsScript: a.pinned === expected,
        sameTwice: a.pinned === b.pinned && a.manifest === b.manifest,
        sha: a.outcome.sha256 === sha(expected),
        records: a.outcome.records,
      };
    }
    const good = (records: number) => ({ outcome: 'pinned', error: null, sameAsScript: true, sameTwice: true, sha: true, records });
    expect(results).toEqual(Object.fromEntries(CASES.map((c) => [c.key, good(c.records)])));
  });

  it('writes the formats the scripts wrote: one compact JSON array, the keys in the order the schema returns them, the licence holders and parcels only in the cache file', async () => {
    const out = Object.fromEntries(await Promise.all(CASES.map(async (c) => [c.key, (await edit(c, () => undefined)).pinned ?? ''])));
    const rental = out['rental-licences-city'] as string;
    // the schema's keys come first (CaseId, CaseType ...), the portal's other keys after them; not the order the portal sent
    expect(rental.startsWith('[{"CaseId":"rl-case-0001","CaseType":"Rental License - Long Term","CaseStatus":"Active","IssueDate":"2099-01-02T00:00:00"')).toBe(true);
    expect(rental.endsWith('}]') && !rental.includes('\n')).toBe(true);
    expect(JSON.parse(rental).map((r: { CaseId: string }) => r.CaseId)).toEqual(['rl-case-0001', 'rl-case-0003', 'rl-case-0004', 'rl-case-0006', 'rl-case-0007', 'rl-case-0009']);
    // first seen, not sorted: the keyword order and the order inside each answer
    const ins = JSON.parse(out['inspections-city'] as string).map((r: { CaseId: string }) => r.CaseId);
    expect(ins).toEqual(['in-case-0001', 'in-case-0010', 'in-case-0002', 'in-case-0003', 'in-case-0005', 'in-case-0006', 'in-case-0007', 'in-case-0011', 'in-case-0009']);
    const permits = JSON.parse(out['demolition-permits-city'] as string).map((r: { CaseId: string }) => r.CaseId);
    expect(permits).toEqual(['pm-case-0001', 'pm-case-0002', 'pm-case-0003', 'pm-case-0005']);
  });

  it('keeps an attribute nobody asked for, as the portal schemas do (the records are loose on purpose), and the old scripts did the same', async () => {
    const seen: Record<string, unknown> = {};
    for (const c of CASES) {
      const rec = loadRecording(c.recording);
      const target = records(rec, c.first)[0] as Record<string, unknown>;
      target.SomeNewPortalField = 'kept as returned';
      const source = sourceByKey(real, c.key);
      const run = await runOnce(source, reader(rec), await finishOf(source));
      seen[c.key] = { sameAsScript: run.pinned === c.old(rec), kept: (run.pinned ?? '').includes('"SomeNewPortalField":"kept as returned"') };
    }
    expect(seen).toEqual(Object.fromEntries(CASES.map((c) => [c.key, { sameAsScript: true, kept: true }])));
  });

  it('does not parse a record the keep rule drops with the strict record schema (a renamed field on a pool inspection changes nothing), as the old capture did not', async () => {
    const c = caseOf('inspections-city');
    const rec = loadRecording(c.recording);
    const pool = records(rec, '"vacant" page 1').find((r) => r.CaseType === 'Pool Inspection') as Record<string, unknown>;
    pool.Status = pool.CaseStatus;
    delete pool.CaseStatus;
    const run = await runOnce(sourceByKey(real, c.key), reader(rec), await finishOf(sourceByKey(real, c.key)));
    expect([run.outcome.outcome, run.pinned === c.old(rec)]).toEqual(['pinned', true]);
  });
});

describe('a changed or incomplete answer stops the source, naming it, and pins nothing', () => {
  it('rental: unique CaseIds that do not equal the reported total', async () => {
    const run = await edit(caseOf('rental-licences-city'), (r) => {
      records(r, 'page 2')[0] = structuredClone(records(r, 'page 1')[0]) as Record<string, unknown>;
    });
    expect(run.outcome.outcome).toBe('invalid');
    expect(run.outcome.error).toMatch(/^rental-licences-city: batch 3 \(page 3\): field TotalFound: 8 unique CaseIds came back, the portal reports 9 found/);
    none(run);
  });

  it('keywords: a keyword whose records are not the total the portal reports', async () => {
    const seen: Record<string, string> = {};
    for (const c of CASES.slice(1)) {
      const run = await edit(c, (r) => {
        page(r, c.first).Result.TotalFound += 1;
      });
      expect(run.outcome.outcome).toBe('invalid');
      seen[c.key] = run.outcome.error ?? '';
      none(run);
    }
    expect(seen['inspections-city']).toMatch(/^inspections-city: batch 9 \("board" page 1\): field TotalFound: keyword "condemnation" returned 2 records, the portal reports 3 found/);
    expect(seen['demolition-permits-city']).toMatch(/^demolition-permits-city: batch 2 \("demolition" page 1\): field TotalFound: keyword "wrecking" returned 3 records, the portal reports 4 found/);
  });

  it('a total that changes between pages stops the source at that page (the roster, a keyword of two pages, and a permit keyword cut in two)', async () => {
    const roster = await edit(caseOf('rental-licences-city'), (r) => {
      page(r, 'page 2').Result.TotalFound = 10;
    });
    expect(roster.outcome.outcome).toBe('stopped');
    expect(roster.outcome.error).toMatch(/^rental-licences-city: batch 2 \(page 2\): the plan stopped: the total changed between pages: 9 found on 3 pages, then 10 on 3/);
    const keyword = await edit(caseOf('inspections-city'), (r) => {
      page(r, '"vacant" page 2').Result.TotalFound = 4;
    });
    expect(keyword.outcome.outcome).toBe('stopped');
    expect(keyword.outcome.error).toMatch(/^inspections-city: batch 3 \("vacant" page 2\): the plan stopped: the total of "vacant" changed between pages: 3, then 4/);
    const permits = await edit(caseOf('demolition-permits-city'), (r) => {
      const [p1, p2, p4] = records(r, '"wrecking" page 1') as [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>];
      r.answers['"wrecking" page 1'] = { status: 200, json: { Result: { EntityResults: [p1, p2], TotalPages: 2, TotalFound: 3 } } };
      r.answers['"wrecking" page 2'] = { status: 200, json: { Result: { EntityResults: [p4], TotalPages: 2, TotalFound: 4 } } };
    });
    expect(permits.outcome.outcome).toBe('stopped');
    expect(permits.outcome.error).toMatch(/^demolition-permits-city: batch 2 \("wrecking" page 2\): the plan stopped: the total of "wrecking" changed between pages: 3, then 4/);
    for (const run of [roster, keyword, permits]) none(run);
  });

  it('a missing page stops the source at that page', async () => {
    const seen: Record<string, unknown> = {};
    for (const c of CASES) {
      const run = await edit(c, (r) => {
        delete r.answers[c.mid];
      });
      seen[c.key] = [run.outcome.outcome, run.outcome.error?.replace(/batch \d+ /, 'batch N ')];
      none(run);
    }
    expect(seen).toEqual({
      'rental-licences-city': ['stopped', 'rental-licences-city: batch N (page 2): the host answered 404'],
      'inspections-city': ['stopped', 'inspections-city: batch N ("vacant" page 2): the host answered 404'],
      'demolition-permits-city': ['stopped', 'demolition-permits-city: batch N ("wrecking" page 1): the host answered 404'],
    });
  });

  it('a renamed field in a kept record fails the record schema, naming the source and the field', async () => {
    const rental = await edit(caseOf('rental-licences-city'), (r) => {
      const rec = records(r, 'page 2')[0] as Record<string, unknown>;
      rec.Status = rec.CaseStatus;
      delete rec.CaseStatus;
    });
    expect(rental.outcome.outcome).toBe('invalid');
    expect(rental.outcome.error).toMatch(/^rental-licences-city: batch 3 \(page 3\): field \(answers\): page 2 does not fit the roster schema:[\s\S]*CaseStatus/);
    const inspection = await edit(caseOf('inspections-city'), (r) => {
      const rec = records(r, '"condemnation" page 1')[0] as Record<string, unknown>;
      rec.Number = rec.CaseNumber;
      delete rec.CaseNumber;
    });
    expect(inspection.outcome.outcome).toBe('invalid');
    expect(inspection.outcome.error).toMatch(/^inspections-city: batch 9 \("board" page 1\): field \(answers\): the inspection records do not fit their schema[\s\S]*CaseNumber/);
    const permit = await edit(caseOf('demolition-permits-city'), (r) => {
      const rec = records(r, '"wrecking" page 1')[0] as Record<string, unknown>;
      rec.Final = rec.FinalDate;
      delete rec.FinalDate;
    });
    expect(permit.outcome.outcome).toBe('invalid');
    expect(permit.outcome.error).toMatch(/^demolition-permits-city: batch 2 \("demolition" page 1\): field \(answers\): the permit records do not fit their schema[\s\S]*FinalDate/);
    for (const run of [rental, inspection, permit]) none(run);
  });

  it('a renamed CaseId, and an answer with no record list, stop the source naming it', async () => {
    const noId = await edit(caseOf('rental-licences-city'), (r) => {
      const rec = records(r, 'page 1')[0] as Record<string, unknown>;
      rec.Id = rec.CaseId;
      delete rec.CaseId;
    });
    expect(noId.outcome.outcome).toBe('invalid');
    expect(noId.outcome.error).toMatch(/^rental-licences-city: batch 3 \(page 3\): field \(answers\): page 1 does not fit the roster schema:[\s\S]*Result\.EntityResults\[0\]\.CaseId/);
    const noList = await edit(caseOf('inspections-city'), (r) => {
      single(r, '"placard" page 1').json = { Result: { TotalPages: 1, TotalFound: 1 } };
    });
    expect(noList.outcome.outcome).toBe('stopped');
    expect(noList.outcome.error).toMatch(/^inspections-city: batch \d+ \("placard" page 1\): the plan stopped: "placard" page 1 does not fit the portal answer/);
    for (const run of [noId, noList]) none(run);
  });

  it('a keyword that returns the whole module is too broad to read politely, and the source stops before it asks for more', async () => {
    const seen: Record<string, unknown> = {};
    for (const c of CASES.slice(1)) {
      const run = await edit(c, (r) => {
        const p = page(r, c.first);
        p.Result.TotalPages = 21;
        p.Result.TotalFound = 10_500;
      });
      seen[c.key] = [run.outcome.outcome, run.outcome.error?.replace(/batch \d+ /, 'batch N '), run.log.length];
      none(run);
    }
    expect(seen).toEqual({
      'inspections-city': ['stopped', 'inspections-city: batch N ("condemnation" page 1): the plan stopped: "condemnation" needs 21 pages (more than 10): too broad to read politely', 2],
      'demolition-permits-city': ['stopped', 'demolition-permits-city: batch N ("wrecking" page 1): the plan stopped: "wrecking" needs 21 pages (more than 10): too broad to read politely', 2],
    });
  });

  it('an answer that is not the portal JSON (a bot check page) stops the source', async () => {
    const seen: Record<string, unknown> = {};
    for (const c of CASES) {
      const run = await edit(c, (r) => {
        r.answers[c.mid] = { status: 200, text: '<html><body>Please verify you are human (captcha)</body></html>', type: 'text/html' };
      });
      seen[c.key] = [run.outcome.outcome, new RegExp(`^${c.key}: `).test(run.outcome.error ?? '')];
      none(run);
    }
    expect(seen).toEqual(Object.fromEntries(CASES.map((c) => [c.key, ['stopped', true]])));
  });
});

describe('the portal answer policy of the host entry: one repeat after 30 s for a passing failure, never for a refusal', () => {
  const waits = (run: { clock: { waits: { ms: number; why?: string }[] } }) => run.clock.waits.filter((w) => w.ms === RETRY_WAIT_MS);

  it('a 401 on the last page, answered 200 on the one allowed repeat: the run completes, with the bytes of a clean run and one 30-second wait', async () => {
    const seen: Record<string, unknown> = {};
    for (const c of CASES) {
      const clean = await edit(c, () => undefined);
      const run = await edit(c, (r) => {
        r.answers[c.last] = [{ status: 401, text: 'unauthorised' }, single(r, c.last)];
      });
      seen[c.key] = {
        outcome: run.outcome.outcome,
        sameBytes: run.pinned === clean.pinned && run.pinned === c.old(loadRecording(c.recording)),
        waits: waits(run).map((w) => w.why),
        asked: run.log.filter((q) => q.request.label === c.last).length,
      };
    }
    expect(seen).toEqual(Object.fromEntries(CASES.map((c) => [c.key, { outcome: 'pinned', sameBytes: true, waits: ['retry 1 of duluth-portal (status 401)'], asked: 2 }])));
  });

  it('a 401 twice: the source stops, nothing is pinned, and the file pinned before is untouched', async () => {
    const seen: Record<string, unknown> = {};
    for (const c of CASES) {
      const source = sourceByKey(real, c.key);
      const before = { [source.outputs[0]?.path ?? '']: 'the previous pinned file', [source.manifest?.path ?? '']: 'the previous manifest' };
      const root = newRoot(before);
      const run = await edit(
        c,
        (r) => {
          r.answers[c.last] = { status: 401, text: 'unauthorised' };
        },
        root,
      );
      seen[c.key] = {
        outcome: run.outcome.outcome,
        error: run.outcome.error?.replace(/batch \d+ /, 'batch N '),
        pinned: run.pinned,
        manifest: run.manifest,
        waits: waits(run).length,
        asked: run.log.filter((q) => q.request.label === c.last).length,
      };
    }
    expect(seen).toEqual(
      Object.fromEntries(
        CASES.map((c) => [
          c.key,
          {
            outcome: 'stopped',
            error: `${c.key}: batch N (${c.last}): the host answered 401 after 2 attempts`,
            pinned: 'the previous pinned file',
            manifest: 'the previous manifest',
            waits: 1,
            asked: 2,
          },
        ]),
      ),
    );
  });

  it('a 403 stops at once: no repeat, no wait, nothing pinned', async () => {
    const seen: Record<string, unknown> = {};
    for (const c of CASES) {
      const run = await edit(c, (r) => {
        r.answers[c.last] = { status: 403, text: 'forbidden' };
      });
      seen[c.key] = { outcome: run.outcome.outcome, asked: run.log.filter((q) => q.request.label === c.last).length, waits: waits(run).length, none: run.pinned === null && run.manifest === null };
    }
    expect(seen).toEqual(Object.fromEntries(CASES.map((c) => [c.key, { outcome: 'stopped', asked: 1, waits: 0, none: true }])));
  });

  it('a 429 is never asked again either', async () => {
    const run = await edit(caseOf('rental-licences-city'), (r) => {
      r.answers['page 2'] = { status: 429, text: 'slow down' };
    });
    expect([run.outcome.outcome, run.log.filter((q) => q.request.label === 'page 2').length, waits(run).length]).toEqual(['stopped', 1, 0]);
  });
});

describe('the manifest the engine writes is read back by the property readers', () => {
  it('gives the capture date, hash, size and record count of the pinned file, for each of the three, from a scratch directory', async () => {
    const seen: Record<string, unknown> = {};
    for (const c of CASES) {
      const root = newRoot();
      mkdirSync(join(root, 'data/raw'), { recursive: true });
      const run = await edit(c, () => undefined, root);
      const pin = readPropertyPin(run.manifest ?? '', c.key);
      seen[c.key] = { ...pin, matches: pin.sha256 === sha(run.pinned ?? '') && pin.bytes === enc(run.pinned ?? '').length };
    }
    const reg = (k: string) => sourceByKey(real, k);
    expect(seen).toEqual(
      Object.fromEntries(
        CASES.map((c) => [
          c.key,
          {
            form: 'updater',
            file: reg(c.key).outputs[0]!.path,
            capturedOn: '2026-11-30',
            sha256: sha(c.old(loadRecording(c.recording))),
            bytes: enc(c.old(loadRecording(c.recording))).length,
            records: c.records,
            credit: reg(c.key).credit,
            licence: reg(c.key).terms,
            sourceText: null,
            matches: true,
          },
        ]),
      ),
    );
    const root = newRoot();
    const m = parseInputsManifest((await edit(caseOf('inspections-city'), () => undefined, root)).manifest ?? '', 'manifest', 'duluth-updater-inputs');
    expect(m).toMatchObject({ source: 'inspections-city', file: 'data/cache/inspections.json', code: { schema: sha(readRepo('scripts/lib/city-records.mjs') ?? '') } });
  });
});

describe('--verify-only still parses the cache file on disk, offline, and pins it in the old-form manifest', () => {
  const FORMS = Object.entries(VERIFY_SPECS).map(([key, spec]) => ({ key: key as Key, spec }));

  it('has one verify specification per source, agreeing with the registry on the paths, the credit and the terms, and naming the old form it writes (the registry names the updater form)', () => {
    const seen = FORMS.map(({ key, spec }) => {
      const s = sourceByKey(real, key);
      return [
        key,
        spec.cacheRel === s.outputs[0]?.path,
        spec.manifestRel === s.manifest?.path,
        spec.format === OLD_FORM[key] && s.manifest?.form === 'duluth-updater-inputs',
        spec.credit === s.credit,
        spec.licence === s.terms,
      ];
    });
    expect(seen).toEqual(KEYS.map((k) => [k, true, true, true, true, true]));
  });

  it('writes the manifest the old capture wrote (provenance pinned-existing), leaves the cache bytes alone, and does it again with the same bytes', async () => {
    const seen: Record<string, unknown> = {};
    for (const c of CASES) {
      const spec = VERIFY_SPECS[c.key];
      const cache = c.old(loadRecording(c.recording));
      const root = newRoot({ [spec.cacheRel]: cache });
      mkdirSync(join(root, 'data/raw'), { recursive: true });
      const logs: string[] = [];
      const code = verifyCachedRecords({ root, date: '2026-11-30', update: false, spec, log: (m: string) => logs.push(m), error: (m: string) => logs.push(m) });
      const manifest = readFileSync(join(root, spec.manifestRel), 'utf8');
      const again = verifyCachedRecords({ root, date: '2026-11-30', update: false, spec, log: () => undefined, error: () => undefined });
      const parsed = parseInputsManifest(manifest, spec.manifestRel, spec.format) as unknown as Record<string, unknown>;
      seen[c.key] = {
        code,
        again,
        cacheUntouched: readFileSync(join(root, spec.cacheRel), 'utf8') === cache,
        sameManifest: readFileSync(join(root, spec.manifestRel), 'utf8') === manifest,
        provenance: parsed.provenance,
        rows: parsed.rows,
        uniqueCaseIds: parsed.uniqueCaseIds,
        bytes: parsed.bytes,
        sha256: parsed.sha256,
        capturedOn: parsed.capturedOn,
        readBack: readPropertyPin(manifest, c.key).records,
        said: logs.filter((l) => l.startsWith('verified')).length,
      };
    }
    expect(seen).toEqual(
      Object.fromEntries(
        CASES.map((c) => {
          const cache = c.old(loadRecording(c.recording));
          return [
            c.key,
            {
              code: 0,
              again: 0,
              cacheUntouched: true,
              sameManifest: true,
              provenance: 'pinned-existing',
              rows: c.records,
              uniqueCaseIds: c.records,
              bytes: enc(cache).length,
              sha256: sha(cache),
              capturedOn: '2026-11-30',
              readBack: c.records,
              said: 1,
            },
          ];
        }),
      ),
    );
  });

  it('refuses to overwrite an updater-form manifest, with or without --update, and writes nothing', async () => {
    const out: Record<string, unknown> = {};
    for (const c of CASES) {
      const spec = VERIFY_SPECS[c.key];
      const cache = c.old(loadRecording(c.recording));
      const root = newRoot({ [spec.cacheRel]: cache });
      const pinned = await edit(c, () => undefined, root); // an engine run writes the updater-form manifest of the same bytes
      expect(JSON.parse(pinned.manifest ?? '').format).toBe('duluth-updater-inputs');
      const before = readFileSync(join(root, spec.manifestRel), 'utf8');
      const messages: string[] = [];
      const codes = [false, true].map((update) => verifyCachedRecords({ root, date: '2026-12-01', update, spec, log: () => undefined, error: (m: string) => messages.push(m) }));
      out[c.key] = {
        codes,
        manifestUntouched: readFileSync(join(root, spec.manifestRel), 'utf8') === before,
        cacheUntouched: readFileSync(join(root, spec.cacheRel), 'utf8') === cache,
        said: messages.map((m) => m.startsWith(`STOP: ${spec.manifestRel} is the manifest the updater wrote, and --verify-only writes the old form. Nothing was written.`)),
        namesTheUpdater: messages.every((m) => m.includes(`node scripts/update.mjs --date 2026-12-01 --only ${c.key} --force`)),
      };
    }
    expect(out).toEqual(Object.fromEntries(CASES.map((c) => [c.key, { codes: [1, 1], manifestUntouched: true, cacheUntouched: true, said: [true, true], namesTheUpdater: true }])));
  });

  it('stops, writing nothing, when the cache differs from the pinned manifest and --update was not given; re-pins with --update', () => {
    const c = caseOf('inspections-city');
    const spec = VERIFY_SPECS[c.key];
    const cache = c.old(loadRecording(c.recording));
    const root = newRoot({ [spec.cacheRel]: cache });
    const quiet = { log: () => undefined, error: () => undefined };
    // a first verify pins the old-form manifest of these bytes
    expect(verifyCachedRecords({ root, date: '2026-12-01', update: false, spec, ...quiet })).toBe(0);
    expect(JSON.parse(readFileSync(join(root, spec.manifestRel), 'utf8')).format).toBe(spec.format);
    // a changed cache file: refused without --update, the manifest as it was
    const changed = JSON.stringify(JSON.parse(cache).slice(1));
    writeFileSync(join(root, spec.cacheRel), changed);
    const before = readFileSync(join(root, spec.manifestRel), 'utf8');
    const messages: string[] = [];
    expect(verifyCachedRecords({ root, date: '2026-12-02', update: false, spec, log: () => undefined, error: (m: string) => messages.push(m) })).toBe(1);
    expect(messages.join('\n')).toMatch(/^STOP: the records now have different bytes than data\/raw\/inspections-inputs\.json records/);
    expect(readFileSync(join(root, spec.manifestRel), 'utf8')).toBe(before);
    expect(verifyCachedRecords({ root, date: '2026-12-02', update: true, spec, ...quiet })).toBe(0);
    expect(JSON.parse(readFileSync(join(root, spec.manifestRel), 'utf8'))).toMatchObject({ capturedOn: '2026-12-02', rows: 8, sha256: sha(changed) });
  });

  it('refuses a cache that is missing, holds a record of another type, repeats a CaseId or does not fit the schema, naming the file', () => {
    const quiet = { log: () => undefined };
    const out: Record<string, string[]> = {};
    for (const c of CASES) {
      const spec = VERIFY_SPECS[c.key];
      const rows = JSON.parse(c.old(loadRecording(c.recording))) as Record<string, unknown>[];
      const run = (text: string | null) => {
        const root = newRoot(text === null ? {} : { [spec.cacheRel]: text });
        const messages: string[] = [];
        const code = verifyCachedRecords({ root, date: '2026-11-30', update: false, spec, ...quiet, error: (m: string) => messages.push(m) });
        return `${code}: ${messages.join(' ').slice(0, 160)}`;
      };
      const other = rows.map((r, i) => (i === 0 ? { ...r, CaseType: 'Something Else' } : r));
      const repeated = [...rows, rows[0]];
      const broken = rows.map((r, i) => (i === 0 ? { ...r, CaseStatus: 5 } : r));
      out[c.key] = [run(null), run(JSON.stringify(other)), run(JSON.stringify(repeated)), run(JSON.stringify(broken))];
    }
    for (const c of CASES) {
      const spec = VERIFY_SPECS[c.key];
      const lines = out[c.key] as string[];
      expect(lines[0], c.key).toBe(`1: ${spec.cacheRel} is missing; nothing to verify`);
      expect(lines[1], c.key).toMatch(new RegExp(`^1: STOP: 1 records in ${spec.cacheRel.replace(/\./g, '\\.')} are not `));
      expect(lines[2], c.key).toMatch(new RegExp(`^1: STOP: ${spec.cacheRel.replace(/\./g, '\\.')} holds ${c.records + 1} records but ${c.records} unique CaseIds`));
      expect(lines[3], c.key).toMatch(/^1: .*(does not fit|do not fit)/);
    }
  });
});

describe('the capture scripts are thin wrappers over the updater', () => {
  const SCRIPTS: Record<string, string[]> = {
    'scripts/capture-rental-licences.mjs': ['rental-licences-city'],
    'scripts/capture-inspections.mjs': ['inspections-city'],
    'scripts/capture-demolition-permits.mjs': ['demolition-permits-city'],
  };

  it('read the arguments the old scripts took, and refuse what they refused', () => {
    for (const [script, keys] of Object.entries(SCRIPTS)) {
      expect(parseWrapperArgs(['--date', '2026-11-30'], keys), script).toEqual({ date: '2026-11-30', update: false, only: keys });
      expect(parseWrapperArgs(['--date', '2026-11-30', '--update'], keys), script).toEqual({ date: '2026-11-30', update: true, only: keys });
      for (const argv of [[], ['--date', '30 Nov'], ['--date', '2026-11-30', '--only', 'no-such-key'], ['--date', '2026-11-30', '--bogus']])
        expect(parseWrapperArgs(argv, keys), `${script} ${argv.join(' ')}`).toMatchObject({ error: expect.any(String) });
    }
  });

  it('name exactly their own registry source key (the one they hand the updater with --only), and each takes --verify-only offline', () => {
    const missing = Object.entries(SCRIPTS).filter(([script, keys]) => !(readRepo(script) ?? '').includes(`const KEYS = ${JSON.stringify(keys).replace(/"/g, "'").replace(/,/g, ', ')};`));
    expect(missing.map(([s]) => s)).toEqual([]);
    const without = Object.keys(SCRIPTS).filter((s) => !/argv\.includes\('--verify-only'\)/.test(readRepo(s) ?? '') || !/verifyPortalCache\(/.test(readRepo(s) ?? ''));
    expect(without).toEqual([]);
  });

  it('keep no paging loop, no retry loop, no pause and no fetch of their own', () => {
    const offenders: string[] = [];
    for (const script of Object.keys(SCRIPTS)) {
      const code = (readRepo(script) ?? '')
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('//'))
        .join('\n');
      for (const re of [/\bfetchBytes\b/, /\bfetch\(/, /for \(let (page|attempt|offset)/, /\bsleep\b/, /\bPAUSE_MS\b/, /\bafterAnswer\b/, /writeFileSync|renameSync/])
        if (re.test(code)) offenders.push(`${script}: ${re.source}`);
    }
    expect(offenders).toEqual([]);
  });
});

// ---- the page of 1,000 (issue #59: the bulk-route probe found the search call accepts a larger page; the portal export itself uses 1,000) ----------------------

const PAGE = 1000;
const synthetic = {
  rental: (n: number) => ({
    CaseId: `syn-rl-${String(n).padStart(5, '0')}`,
    CaseType: 'Rental License - Long Term',
    CaseStatus: 'Active',
    IssueDate: '2099-01-02T00:00:00',
    MainParcel: `010-0000-${String(n).padStart(5, '0')}`,
    AddressDisplay: `${n} Example St`,
    Address: { FullAddress: `${n} Example St`, AddressLine1: `${n} Example St` },
    CompanyName: 'SYNTHETIC HOLDER',
    HolderCompanyName: 'SYNTHETIC HOLDER',
  }),
  inspection: (n: number) => ({
    CaseId: `syn-in-${String(n).padStart(5, '0')}`,
    CaseNumber: `SYN-IN-${n}`,
    CaseType: 'LS Condemnation Inspection',
    CaseStatus: 'Open',
    RequestDate: '2099-01-02T00:00:00',
    ScheduleDate: null,
    MainParcel: `010-0000-${String(n).padStart(5, '0')}`,
    AddressDisplay: `${n} Example St`,
    Address: { FullAddress: `${n} Example St`, AddressLine1: `${n} Example St` },
  }),
};
const pageJson = (rows: unknown[], totalPages: number, totalFound: number) => ({ status: 200, json: { Result: { EntityResults: rows, TotalPages: totalPages, TotalFound: totalFound } } });
const criteriaAnswer = () => single(loadRecording('portal-rental'), 'criteria');
/** `total` synthetic records served in pages of `served` rows, announcing `announcedPages` pages: a portal that gives what was asked has served = 1000 and announcedPages = ceil(total / 1000). */
function rentalAtSize(total: number, served: number, announcedPages: number): Recording {
  const answers: Recording['answers'] = { criteria: criteriaAnswer() };
  const rows = Array.from({ length: total }, (_, i) => synthetic.rental(i + 1));
  for (let p = 1; p <= Math.max(announcedPages, Math.ceil(total / served)); p++) answers[`page ${p}`] = pageJson(rows.slice((p - 1) * served, p * served), announcedPages, total);
  return { note: 'synthetic: invented licence holders and addresses only', answers };
}
/** The inspection source's first keyword holds `total` records in pages of `served`; every other keyword is empty. */
function inspectionsAtSize(total: number, served: number, announcedPages: number): Recording {
  const answers: Recording['answers'] = { criteria: criteriaAnswer() };
  const rows = Array.from({ length: total }, (_, i) => synthetic.inspection(i + 1));
  const keywords = CITY_SOURCES.inspections.keywords;
  for (const [k, keyword] of keywords.entries()) {
    if (k > 0) answers[`"${keyword}" page 1`] = pageJson([], 1, 0);
    else for (let p = 1; p <= Math.max(announcedPages, Math.ceil(total / served)); p++) answers[`"${keyword}" page ${p}`] = pageJson(rows.slice((p - 1) * served, p * served), announcedPages, total);
  }
  return { note: 'synthetic: invented inspections and addresses only', answers };
}
const searchBodies = (log: TransportRequest[]) => log.filter((q) => q.request.method === 'POST').map((q) => JSON.parse(q.request.body ?? '{}') as Record<string, unknown>);

describe('the page of 1,000', () => {
  it('is the page size of the three registry entries and of every search body they send, at the top of the body and inside its criteria block', async () => {
    const seen: Record<string, unknown> = {};
    for (const c of CASES) {
      const s = sourceByKey(real, c.key);
      const log: TransportRequest[] = [];
      await runOnce(s, reader(loadRecording(c.recording), log), await finishOf(s));
      const bodies = searchBodies(log);
      const block = c.key === 'rental-licences-city' ? 'LicenseCriteria' : c.key === 'inspections-city' ? 'InspectionCriteria' : 'PermitCriteria';
      seen[c.key] = [
        s.request.kind === 'counted-paged' || s.request.kind === 'keyword-fanout' ? s.request.pageSize : null,
        bodies.length > 0,
        bodies.filter((b) => b.PageSize !== PAGE || (b[block] as { PageSize?: number })?.PageSize !== PAGE).length,
      ];
    }
    expect(seen).toEqual(Object.fromEntries(CASES.map((c) => [c.key, [PAGE, true, 0]])));
  });

  it('gives each source a run budget that covers its page cap and stays inside the portal host budget, and the page cap keeps the record ceiling of the page of 500', () => {
    const host = real.hosts['duluth-portal']?.budgetPerRun ?? 0;
    const rental = sourceByKey(real, 'rental-licences-city');
    if (rental.request.kind !== 'counted-paged') throw new Error('rental is counted-paged');
    expect([rental.budget >= 1 + rental.request.maxPages, rental.budget <= host, rental.request.maxPages * rental.request.pageSize]).toEqual([true, true, 15_000]);
    for (const key of ['inspections-city', 'demolition-permits-city'] as const) {
      const s = sourceByKey(real, key);
      if (s.request.kind !== 'keyword-fanout') throw new Error(`${key} is keyword-fanout`);
      expect([key, s.budget >= 1 + s.request.maxPagesPerKeyword, s.budget <= host, s.request.maxPagesPerKeyword * s.request.pageSize]).toEqual([key, true, true, 10_000]);
    }
  });

  it('reads a roster of 2,300 licences in 3 pages and pins every one of them (the criteria call and 3 searches: 4 requests)', async () => {
    const source = sourceByKey(real, 'rental-licences-city');
    const log: TransportRequest[] = [];
    const run = await runOnce(source, reader(rentalAtSize(2300, PAGE, 3), log), await finishOf(source));
    expect([run.outcome.outcome, run.outcome.error, run.outcome.records, log.length]).toEqual(['pinned', null, 2300, 4]);
    expect(JSON.parse(run.pinned ?? '[]').length).toBe(2300);
    expect(JSON.parse(run.pinned ?? '[]')[0]).toMatchObject({ CompanyName: 'SYNTHETIC HOLDER', AddressDisplay: '1 Example St' });
  });

  it('reads an inspection keyword of 1,350 records in 2 pages', async () => {
    const source = sourceByKey(real, 'inspections-city');
    const log: TransportRequest[] = [];
    const run = await runOnce(source, reader(inspectionsAtSize(1350, PAGE, 2), log), await finishOf(source));
    expect([run.outcome.outcome, run.outcome.error, run.outcome.records]).toEqual(['pinned', null, 1350]);
    expect(log.length).toBe(1 + 2 + (CITY_SOURCES.inspections.keywords.length - 1));
  });
});

describe('a portal that silently caps the page below what was asked (asked 1,000, served 500, 1,200 found)', () => {
  it('stops as incomplete, pinning nothing, when it still announces the pages of 1,000 (2 pages of 500 hold 1,000 of the 1,200)', async () => {
    const source = sourceByKey(real, 'rental-licences-city');
    const run = await runOnce(source, reader(rentalAtSize(1200, 500, 2)), await finishOf(source));
    expect(run.outcome.outcome).not.toBe('pinned');
    expect(run.outcome.error ?? '').toMatch(/1000 unique CaseIds came back, the portal reports 1200 found/);
    none(run);
  });

  it('keeps paging to completeness when it announces the pages of 500 it really serves (3 pages: 500, 500, 200), and pins all 1,200', async () => {
    const source = sourceByKey(real, 'rental-licences-city');
    const run = await runOnce(source, reader(rentalAtSize(1200, 500, 3)), await finishOf(source));
    expect([run.outcome.outcome, run.outcome.records]).toEqual(['pinned', 1200]);
    expect(JSON.parse(run.pinned ?? '[]').length).toBe(1200);
  });

  it('stops an inspection keyword as incomplete in the same way, and keeps paging when the pages are announced as served', async () => {
    const source = sourceByKey(real, 'inspections-city');
    const short = await runOnce(source, reader(inspectionsAtSize(1200, 500, 2)), await finishOf(source));
    expect(short.outcome.outcome).not.toBe('pinned');
    expect(short.outcome.error ?? '').toMatch(/keyword "condemnation" returned 1000 records, the portal reports 1200 found/);
    none(short);
    const whole = await runOnce(source, reader(inspectionsAtSize(1200, 500, 3)), await finishOf(source));
    expect([whole.outcome.outcome, whole.outcome.records]).toEqual(['pinned', 1200]);
  });
});
