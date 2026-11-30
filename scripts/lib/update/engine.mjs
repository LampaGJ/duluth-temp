// @pocTriage: not a throwaway. The fetch engine of the data updater (issue #58, item fetch-engine): it runs any request plan of ./plan.mjs politely,
// stages every completed batch with its sha256, journals it, and resumes a run from its journal. It knows no source: what to ask next is always the
// planner's answer (`nextStep`), and how to ask is always the host's declaration (./hosts.mjs).
//
// INJECTED, NEVER READ. The transport (`transport(request) -> { status, headers, body }`), the sleeper (`sleep(ms, why)`) and a monotonic clock (`now()`,
// milliseconds, used ONLY to keep a host's minimum interval) are arguments. This file reads no clock and no random source: waiting is not data, and no
// value of `now()` is written anywhere. Tests pass `fakeClock()` below, which records every wait; scripts/update.mjs passes the real ones.
//
// THE RULES (docs/specs/data-updater-spec.md, fetch-engine):
// - One request at a time. The engine is sequential across every host, which is stricter than "one at a time per host" (a host declaring
//   `concurrency` above one, the terrain tiles, is still asked one at a time here).
// - Never faster than the host's `minIntervalMs`, counted from the start of the previous request to that host.
// - Every request carries the project User-Agent (scripts/lib/capture.mjs) and the host's `headers`, then the request's own.
// - Retries: at most `retry.attempts` tries, `retry.waitMs` apart, the same wait every time (a fixed schedule, no jitter). Which failures are asked
//   again is the host's `transientStatuses` (`any-failure`: any non-200 answer or a transport error). A `Retry-After` in seconds on a 429 or 503 is
//   honoured once (capped at RETRY_AFTER_CAP_MS). 403 always stops; 429 stops unless that one Retry-After applies; any `stopStatuses` stops.
// - A 200 body that looks like a bot check (an HTML page where data was asked for, a challenge or captcha marker) stops the source.
// - A per-run request budget across all sources (`maxRequests`), the host's `budgetPerRun` and the source's own `budget` (hosts counting requests).
//   Reaching one stops the source cleanly; the result says what remains.
// - Staging: data/cache/.staging/<run key>/<source key>/NNNN.body, written to a temporary name and renamed, then one line appended to
//   journal.ndjson: { index, id, label, status, bytes, sha256, binary }. No timestamp. A second run with the same run key walks the plan again and
//   reuses every batch whose staged file exists and hashes to its journal line; the first batch that does not is asked again and the journal is cut
//   there.
//
// LIBRARIES CHECKED (the maintainer's rule: wire a library for a recurring concern first). Checked on 2026-11-30 with `npm view`:
// - p-retry 9.0.0: `randomize: false` and `factor: 1` give a fixed schedule, but it sleeps with its own timers (no injectable sleeper, so a test needs
//   fake timers), it retries thrown errors only (a status must be turned into a throw), and it has no Retry-After rule or journal hook.
// - p-queue 10.0.0 and p-throttle 8.1.1: `interval`/`intervalCap` pacing on real timers and the real clock; no injectable clock, so the per-host
//   interval cannot be asserted without fake timers, and neither knows retries.
// - bottleneck 2.19.5: `maxConcurrent: 1` and `minTime` fit, but it reads the real clock internally and has not been released since 2019.
// - undici 8.14.0 RetryAgent/RetryHandler: honours Retry-After, but it is a dispatcher for undici's own client (not an injected transport), and its
//   timers and clock are not injectable.
// None gives the fixed, journalled, injectable behaviour without fighting it, so the pacing and retry loop below is this project's thin piece (about
// sixty lines). No dependency is added.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { USER_AGENT } from '../capture.mjs';
import { answeringRequests, hostOf, isStaticKind, nextStep, planStatic } from './plan.mjs';

/** The longest `Retry-After` the engine waits for; a longer one stops the source as a refusal. */
export const RETRY_AFTER_CAP_MS = 300_000;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const pad = (i) => String(i).padStart(4, '0');
export const stagedName = (index) => `${pad(index)}.body`;
export const JOURNAL = 'journal.ndjson';

/**
 * One line of a staging journal.
 *
 * @displayName Updater staging journal line
 * @strategicPurpose An interrupted run resumes without asking a publisher again for what it already answered, and a staged file that changed on disk is never trusted.
 * @tacticalObjective Records, per completed batch, its index, the request identity, the label, the status, the byte count, the sha256 of the staged body and whether the body is binary; no timestamp.
 */
export const JournalLineSchema = z.strictObject({
  index: z.int().nonnegative(),
  id: z.string().regex(/^[0-9a-f]{64}$/),
  label: z.string(),
  status: z.int(),
  bytes: z.int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  binary: z.boolean(),
});

/** A body the planners should not read as text: images, archives, workbooks, protobuf. */
const BINARY_TYPE = /^(?:image\/|application\/(?:octet-stream|zip|pdf|x-protobuf|vnd\.openxmlformats|vnd\.ms-excel))/i;
/** An HTML page where data was asked for, or a challenge marker. Every source this engine runs asks for JSON, XML or bytes. */
const HTML_PAGE = /^\s*<(?:!doctype\s+html|html)[\s>]/i;
const CHALLENGE = /captcha|challenge-platform|cf-chl-|are you a robot|unusual traffic/i;

/** Whether a 200 text body looks like a bot check rather than data. Pure. */
export function looksLikeBotCheck(text) {
  return HTML_PAGE.test(text) || CHALLENGE.test(text.slice(0, 4096));
}

/** A `Retry-After` value in whole seconds as milliseconds, or null (absent, an HTTP date, or nonsense: a date needs a clock this file does not read). */
export function retryAfterMs(value) {
  if (typeof value !== 'string' || !/^\s*\d+\s*$/.test(value)) return null;
  return Number(value.trim()) * 1000;
}

/** Staging I/O under one root folder (data/cache/.staging in the CLI, a temporary folder in tests). Paths are relative to the root. */
export function nodeStagingIo(root) {
  const at = (rel) => join(root, rel);
  return {
    read(rel) {
      return existsSync(at(rel)) ? new Uint8Array(readFileSync(at(rel))) : null;
    },
    write(rel, bytes) {
      mkdirSync(dirname(at(rel)), { recursive: true });
      writeFileSync(`${at(rel)}.tmp`, bytes);
      renameSync(`${at(rel)}.tmp`, at(rel));
    },
    append(rel, text) {
      mkdirSync(dirname(at(rel)), { recursive: true });
      appendFileSync(at(rel), text);
    },
    remove(rel) {
      rmSync(at(rel), { recursive: true, force: true });
    },
    root,
  };
}

/** A fake sleeper and monotonic clock for tests: time moves only when `sleep` (or `tick`, a fixed cost per request) moves it; every wait is recorded. */
export function fakeClock({ requestCostMs = 0 } = {}) {
  let t = 0;
  const waits = [];
  return {
    waits,
    now: () => t,
    sleep: async (ms, why) => {
      waits.push({ ms, why });
      t += ms;
    },
    tick: () => {
      t += requestCostMs;
    },
  };
}

const decoder = new TextDecoder();
const lower = (headers) => Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));

/** Read a journal's lines; a line that does not parse ends what can be trusted. */
function readJournal(io, dir) {
  const bytes = io.read(`${dir}/${JOURNAL}`);
  if (bytes === null) return [];
  const out = [];
  for (const line of decoder.decode(bytes).split('\n')) {
    if (line.trim() === '') continue;
    let parsed;
    try {
      parsed = JournalLineSchema.safeParse(JSON.parse(line));
    } catch {
      break;
    }
    if (!parsed.success || parsed.data.index !== out.length) break;
    out.push(parsed.data);
  }
  return out;
}

const journalText = (lines) => lines.map((l) => `${JSON.stringify(l)}\n`).join('');

/**
 * The engine for one run. `fetchSource(source, { context })` runs one source's plan and returns
 * `{ key, status: 'complete' | 'stopped', stop: { code, message } | null, requests, hosts (requests per host name), reused, bytes, batches, responses, remaining }`.
 * Stop codes: `refused` (403, 429, a stop status), `bot-check`, `retries-exhausted`, `transport-error`, `status` (an answer the host does not retry),
 * `budget` (the run's), `host-budget`, `source-budget`, `plan` (the planner stopped or could not read an answer), `unknown-host`, `not-http`,
 * `engine-failed` (a query engine run threw or answered nothing).
 *
 * `runEngine({ engine, text, output, request }) -> Promise<{ body: Uint8Array }>` (injected, like the transport; ./runners.mjs has the real one) runs a query engine
 * (DuckDB) for a request whose method is `ENGINE`. It is staged as ONE batch like any answer: the body is written once the engine finished, and its sha256 is
 * journalled, so a failed run leaves nothing staged and a resumed run takes the staged output instead of running the query again. It counts as one request against
 * the run, the source and the source's first host. Without `runEngine` an engine request stops the source as `not-http`.
 */
export function createEngine({ registry, transport, sleep, now, io, runKey, maxRequests, userAgent = USER_AGENT, onRequestDone = () => {}, onBatch = () => {}, runEngine = null }) {
  if (typeof runKey !== 'string' || !/^[A-Za-z0-9._-]+$/.test(runKey)) throw new Error(`a run key is letters, digits, dot, dash and underscore, got ${JSON.stringify(runKey)}`);
  let made = 0;
  const lastStart = new Map();
  const perHost = new Map();

  async function pace(hostName, host) {
    const last = lastStart.get(hostName);
    if (last === undefined || host.minIntervalMs === 0) return;
    const wait = last + host.minIntervalMs - now();
    if (wait > 0) await sleep(wait, `interval ${hostName}`);
  }

  /** The stop that a spent budget gives (`{ code, detail }`), or null while the run, the host and the source may still ask. */
  function budgetStop(hostName, host, counters) {
    if (made >= maxRequests) return { code: 'budget', detail: `the run budget of ${maxRequests} requests is spent` };
    if (host.budgetUnit === 'requests' && (perHost.get(hostName) ?? 0) >= host.budgetPerRun)
      return { code: 'host-budget', detail: `the host ${hostName} budget of ${host.budgetPerRun} requests for a run is spent` };
    if (host.budgetUnit === 'requests' && counters.sourceRequests >= counters.sourceBudget) return { code: 'source-budget', detail: `the source budget of ${counters.sourceBudget} requests is spent` };
    return null;
  }

  /** Run one query engine request (see `runEngine` above). Returns `{ response }` or `{ stop: { code, detail } }`. */
  async function askEngine(req, source, hostName, counters) {
    const spent = budgetStop(hostName, registry.hosts[hostName], counters);
    if (spent) return { stop: spent };
    made++;
    counters.requests++;
    counters.sourceRequests++;
    perHost.set(hostName, (perHost.get(hostName) ?? 0) + 1);
    counters.hosts[hostName] = (counters.hosts[hostName] ?? 0) + 1;
    const engine = source.request.engine;
    let out;
    try {
      out = await runEngine({ engine, text: req.body, output: source.request.output ?? null, request: req });
    } catch (err) {
      onRequestDone();
      return { stop: { code: 'engine-failed', detail: `the ${engine} query failed: ${err instanceof Error ? err.message : String(err)}` } };
    }
    onRequestDone();
    const body = out?.body instanceof Uint8Array ? out.body : new Uint8Array(out?.body ?? []);
    if (body.length === 0) return { stop: { code: 'engine-failed', detail: `the ${engine} query answered nothing` } };
    return { response: { status: 200, body, binary: false, text: decoder.decode(body) } };
  }

  /** Ask one request with the host's retry rules. Returns `{ response }` or `{ stop: { code, detail } }`. */
  async function ask(req, hostName, host, counters) {
    let retryAfterUsed = false;
    for (let attempt = 1; ; attempt++) {
      const spent = budgetStop(hostName, host, counters);
      if (spent) return { stop: spent };
      await pace(hostName, host);
      lastStart.set(hostName, now());
      made++;
      counters.requests++;
      counters.sourceRequests++;
      perHost.set(hostName, (perHost.get(hostName) ?? 0) + 1);
      counters.hosts[hostName] = (counters.hosts[hostName] ?? 0) + 1;
      let res = null;
      let error = null;
      try {
        res = await transport({ method: req.method, url: req.url, headers: { 'User-Agent': userAgent, ...host.headers, ...req.headers }, body: req.body, request: req });
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      onRequestDone();
      const canRetry = attempt < host.retry.attempts;
      if (error !== null) {
        if (host.transientStatuses === 'any-failure' && canRetry) {
          await sleep(host.retry.waitMs, `retry ${attempt} of ${hostName} (${error})`);
          continue;
        }
        return { stop: { code: host.transientStatuses === 'any-failure' ? 'retries-exhausted' : 'transport-error', detail: `the request failed: ${error}` } };
      }
      const headers = lower(res.headers);
      const body = res.body instanceof Uint8Array ? res.body : new Uint8Array(res.body ?? []);
      const status = res.status;
      // `req.accept`: statuses the request's plan counts as an answer (a browser-live feed's `acceptStatuses`: NWS 404, CO-OPS 400); staged like a 200.
      if (status === 200 || (req.accept ?? []).includes(status)) {
        const binary = BINARY_TYPE.test(headers['content-type'] ?? '');
        const text = binary ? '' : decoder.decode(body);
        if (!binary && looksLikeBotCheck(text)) return { stop: { code: 'bot-check', detail: `the answer looks like a bot check, not data (${text.slice(0, 80).replace(/\s+/g, ' ')})` } };
        return { response: { status, body, binary, text } };
      }
      if (status === 403) return { stop: { code: 'refused', detail: `the host answered 403` } };
      const after = retryAfterMs(headers['retry-after']);
      if ((status === 429 || status === 503) && after !== null && !retryAfterUsed && after <= RETRY_AFTER_CAP_MS) {
        retryAfterUsed = true;
        attempt--;
        await sleep(after, `Retry-After of ${hostName} (status ${status})`);
        continue;
      }
      if (status === 429 || host.stopStatuses.includes(status)) return { stop: { code: 'refused', detail: `the host answered ${status}` } };
      const transient = host.transientStatuses === 'any-failure' || host.transientStatuses.includes(status);
      if (transient && canRetry) {
        await sleep(host.retry.waitMs, `retry ${attempt} of ${hostName} (status ${status})`);
        continue;
      }
      return { stop: { code: transient ? 'retries-exhausted' : 'status', detail: `the host answered ${status}${transient ? ` after ${attempt} attempts` : ''}` } };
    }
  }

  async function fetchSource(source, { context = {} } = {}) {
    const dir = `${runKey}/${source.key}`;
    const journal = readJournal(io, dir);
    let journalCut = false;
    const responses = [];
    const batches = [];
    const counters = { requests: 0, sourceRequests: 0, sourceBudget: source.budget, hosts: {} };
    let reused = 0;
    const planned = isStaticKind(source.kind) || source.fetchedWith !== null ? planStatic(source, { context }).length : null;
    const result = (status, stop, next) => ({
      key: source.key,
      status,
      stop,
      requests: counters.requests,
      hosts: counters.hosts,
      reused,
      bytes: batches.reduce((n, b) => n + b.bytes, 0),
      batches,
      responses,
      remaining: next === null ? null : { batches: planned === null ? null : planned - responses.length, next },
    });
    const where = (index, label) => `${source.key}: batch ${index} (${label})`;
    for (;;) {
      let step;
      try {
        step = nextStep(source, responses, { context });
      } catch (err) {
        const last = batches[batches.length - 1];
        return result(
          'stopped',
          { code: 'plan', message: `${where(last?.index ?? 0, last?.label ?? 'the plan')}: the plan could not read the answer: ${err instanceof Error ? err.message : String(err)}` },
          null,
        );
      }
      if (step.type === 'done') return result('complete', null, null);
      if (step.type === 'stop') {
        const last = batches[batches.length - 1];
        return result('stopped', { code: 'plan', message: `${where(last?.index ?? 0, last?.label ?? 'the plan')}: the plan stopped: ${step.reason}` }, null);
      }
      const req = step.request;
      const index = responses.length;
      const line = journal[index];
      // The requests that may answer this one: itself, or (an Overpass source with `request.rotate`) the same query to each of its servers.
      const variants = answeringRequests(source, req);
      const stagedFor = line === undefined ? undefined : variants.find((v) => v.id === line.id);
      if (!journalCut && stagedFor !== undefined) {
        const staged = io.read(`${dir}/${stagedName(index)}`);
        if (staged !== null && sha256(staged) === line.sha256) {
          responses.push({ request: stagedFor, status: line.status, text: line.binary ? '' : decoder.decode(staged) });
          batches.push({ ...line, reused: true });
          reused++;
          onBatch({ source: source.key, index, label: stagedFor.label, reused: true, planned });
          continue;
        }
      }
      if (!journalCut && journal.length > index) {
        // The journal disagrees from here on (another plan, or a staged file changed on disk): keep what came before and ask again from here.
        io.write(`${dir}/${JOURNAL}`, new TextEncoder().encode(journalText(journal.slice(0, index))));
        journalCut = true;
      }
      const isEngine = req.method === 'ENGINE';
      if (isEngine && typeof runEngine !== 'function')
        return result('stopped', { code: 'not-http', message: `${where(index, req.label)}: a query engine run is not an HTTP request; its own runner stages it` }, req.label);
      // An engine query counts against the first host its source names (the bucket DuckDB reads from); an HTTP request, against the host that serves its address.
      const hostName = isEngine ? (source.hosts[0] ?? null) : hostOf(registry, req.url);
      if (hostName === null) return result('stopped', { code: 'unknown-host', message: `${where(index, req.label)}: no registry host serves ${req.url}` }, req.label);
      // A rotating Overpass source moves to its next server only when a server's own tries are used up (`retries-exhausted`: any failure the host retries, a
      // timeout among them). A refusal (403, 429), a bot check, a spent budget or any other stop ends the source, so a server that says no is never followed by another.
      let asked;
      let used = req;
      const failed = [];
      for (const [k, candidate] of (isEngine ? [req] : variants).entries()) {
        const candidateHost = k === 0 ? hostName : hostOf(registry, candidate.url);
        if (candidateHost === null) return result('stopped', { code: 'unknown-host', message: `${where(index, candidate.label)}: no registry host serves ${candidate.url}` }, req.label);
        used = candidate;
        asked = isEngine ? await askEngine(candidate, source, candidateHost, counters) : await ask(candidate, candidateHost, registry.hosts[candidateHost], counters);
        if (!asked.stop) break;
        failed.push(`${candidate.url.replace(/^[a-z][a-z0-9+.-]*:\/\/([^/]+).*$/i, '$1')}: ${asked.stop.detail}`);
        if (asked.stop.code !== 'retries-exhausted') break;
      }
      if (asked.stop) return result('stopped', { code: asked.stop.code, message: `${where(index, req.label)}: ${failed.length > 1 ? failed.join('; then ') : asked.stop.detail}` }, req.label);
      const { body, binary, text, status } = asked.response;
      const entry = { index, id: used.id, label: used.label, status, bytes: body.length, sha256: sha256(body), binary };
      io.write(`${dir}/${stagedName(index)}`, body);
      io.append(`${dir}/${JOURNAL}`, `${JSON.stringify(entry)}\n`);
      responses.push({ request: used, status, text });
      batches.push({ ...entry, reused: false });
      onBatch({ source: source.key, index, label: used.label, reused: false, planned });
    }
  }

  return { fetchSource, requestsMade: () => made, runKey };
}

/** Read the staged batches of one source of a run, in order, checked against the journal: `{ request id, label, status, binary, bytes }` each. */
export function readStaged(io, runKey, sourceKey) {
  const dir = `${runKey}/${sourceKey}`;
  return readJournal(io, dir).map((line) => {
    const bytes = io.read(`${dir}/${stagedName(line.index)}`);
    if (bytes === null || sha256(bytes) !== line.sha256) throw new Error(`${sourceKey}: batch ${line.index} (${line.label}): the staged file is missing or does not match its journal hash`);
    return { ...line, body: bytes };
  });
}
