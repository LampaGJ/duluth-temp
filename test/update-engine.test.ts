import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEngine, fakeClock, nodeStagingIo, type EngineTransport } from '../scripts/lib/update/engine.mjs';
import { loadRegistry, parseRegistry, registryValue, type Registry, type Source } from '../scripts/lib/update/index.mjs';

// The fetch engine of the data updater (issue #58, item fetch-engine). No network: the transport is a function the test writes, the sleeper is fake
// and records every wait, and the monotonic clock only moves when the fake sleeper sleeps (plus a fixed cost per request).

const real = loadRegistry();

/** A registry of the real hosts plus one synthetic host and one ten-page synthetic document source on it. */
function testRegistry(over: { minIntervalMs?: number; retry?: { attempts: number; waitMs: number }; transient?: 'any-failure' | number[]; pages?: number; budget?: number } = {}): {
  registry: Registry;
  source: Source;
} {
  const value = registryValue();
  const pages = over.pages ?? 10;
  value.hosts['example-test'] = {
    baseUrl: 'https://example.test',
    minIntervalMs: over.minIntervalMs ?? 1000,
    budgetPerRun: 100,
    budgetUnit: 'requests',
    stopStatuses: [403, 429],
    transientStatuses: over.transient ?? 'any-failure',
    retry: over.retry ?? { attempts: 2, waitMs: 5000 },
    headers: { 'X-Test': 'yes' },
    concurrency: 1,
    note: null,
  };
  const base = (value.sources as Source[]).find((s) => s.key === 'roads-rail-tiger') as Source;
  const source = {
    ...structuredClone(base),
    key: 'ten-pages-test',
    hosts: ['example-test'],
    budget: over.budget ?? 20,
    request: { kind: 'document', requests: Array.from({ length: pages }, (_, i) => ({ method: 'GET', url: `https://example.test/page/${i + 1}`, body: null })) },
  };
  value.sources.push(source);
  const registry = parseRegistry(value);
  return { registry, source: registry.sources.find((s) => s.key === 'ten-pages-test') as Source };
}

const body = (text: string) => new TextEncoder().encode(text);
const okPage = (url: string) => ({ status: 200, headers: { 'content-type': 'application/json' }, body: body(JSON.stringify({ features: [{ properties: { url } }] })) });

function tempRoot() {
  return mkdtempSync(join(tmpdir(), 'update-engine-'));
}

describe('fetch engine', () => {
  it('runs a static plan one request at a time, paced by the host interval, with the User-Agent and the host headers', async () => {
    const { registry, source } = testRegistry();
    const clock = fakeClock({ requestCostMs: 100 });
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const transport: EngineTransport = async (req) => {
      seen.push({ url: req.url, headers: req.headers });
      return okPage(req.url);
    };
    const engine = createEngine({ registry, transport, sleep: clock.sleep, now: clock.now, io: nodeStagingIo(tempRoot()), runKey: 'run-a', maxRequests: 100, onRequestDone: clock.tick });
    const result = await engine.fetchSource(source);
    expect(result.status).toBe('complete');
    expect(result.requests).toBe(10);
    expect(seen.length).toBe(10);
    expect(seen.filter((s) => s.headers['User-Agent'] !== 'duluth-temp-map/0.1 (static demo)' || s.headers['X-Test'] !== 'yes').length).toBe(0);
    // Each request after the first waits for what is left of the 1000 ms interval after the 100 ms the previous request took.
    expect(clock.waits).toEqual(Array.from({ length: 9 }, () => ({ ms: 900, why: 'interval example-test' })));
  });

  it('retries on the fixed schedule of the host and stages nothing for a failed attempt', async () => {
    const { registry, source } = testRegistry({ pages: 2 });
    const clock = fakeClock({ requestCostMs: 0 });
    let calls = 0;
    const transport: EngineTransport = async (req) => {
      calls++;
      if (calls === 2) return { status: 502, headers: {}, body: body('bad gateway') };
      return okPage(req.url);
    };
    const root = tempRoot();
    const engine = createEngine({ registry, transport, sleep: clock.sleep, now: clock.now, io: nodeStagingIo(root), runKey: 'run-b', maxRequests: 100 });
    const result = await engine.fetchSource(source);
    expect(result.status).toBe('complete');
    expect(clock.waits).toEqual([
      { ms: 1000, why: 'interval example-test' },
      { ms: 5000, why: 'retry 1 of example-test (status 502)' },
    ]);
    expect(readdirSync(join(root, 'run-b', 'ten-pages-test')).sort()).toEqual(['0000.body', '0001.body', 'journal.ndjson']);
  });

  it('stops at once on 403, names the reason and says what remains', async () => {
    const { registry, source } = testRegistry({ pages: 4 });
    const clock = fakeClock();
    let calls = 0;
    const transport: EngineTransport = async (req) => (++calls === 2 ? { status: 403, headers: {}, body: body('no') } : okPage(req.url));
    const engine = createEngine({ registry, transport, sleep: clock.sleep, now: clock.now, io: nodeStagingIo(tempRoot()), runKey: 'r', maxRequests: 100 });
    const result = await engine.fetchSource(source);
    expect(result).toMatchObject({ status: 'stopped', stop: { code: 'refused' }, requests: 2, remaining: { batches: 3, next: 'document 2 of 4' } });
    expect(result.stop?.message).toMatch(/ten-pages-test: batch 1 \(document 2 of 4\): .*403/);
  });

  it('honours a Retry-After once, then stops on a second 429', async () => {
    const { registry, source } = testRegistry({ pages: 1 });
    const clock = fakeClock();
    const transport: EngineTransport = async () => ({ status: 429, headers: { 'retry-after': '7' }, body: body('slow down') });
    const engine = createEngine({ registry, transport, sleep: clock.sleep, now: clock.now, io: nodeStagingIo(tempRoot()), runKey: 'r', maxRequests: 100 });
    const result = await engine.fetchSource(source);
    expect(result.status).toBe('stopped');
    expect(result.stop?.code).toBe('refused');
    expect(clock.waits).toEqual([{ ms: 7000, why: 'Retry-After of example-test (status 429)' }]);
  });

  it('stops on a body that looks like a bot check', async () => {
    const { registry, source } = testRegistry({ pages: 1 });
    const clock = fakeClock();
    const transport: EngineTransport = async () => ({ status: 200, headers: { 'content-type': 'text/html' }, body: body('<!DOCTYPE html><title>Just a moment</title> challenge-platform') });
    const engine = createEngine({ registry, transport, sleep: clock.sleep, now: clock.now, io: nodeStagingIo(tempRoot()), runKey: 'r', maxRequests: 100 });
    const result = await engine.fetchSource(source);
    expect(result.stop?.code).toBe('bot-check');
  });

  it('writes a journal with no timestamp: batch index, request identity, status, bytes, hash', async () => {
    const { registry, source } = testRegistry({ pages: 2 });
    const clock = fakeClock();
    const root = tempRoot();
    const engine = createEngine({ registry, transport: async (r) => okPage(r.url), sleep: clock.sleep, now: clock.now, io: nodeStagingIo(root), runKey: 'j', maxRequests: 100 });
    await engine.fetchSource(source);
    const lines = readFileSync(join(root, 'j', 'ten-pages-test', 'journal.ndjson'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.map((l) => Object.keys(l))).toEqual([
      ['index', 'id', 'label', 'status', 'bytes', 'sha256', 'binary'],
      ['index', 'id', 'label', 'status', 'bytes', 'sha256', 'binary'],
    ]);
    expect(readFileSync(join(root, 'j', 'ten-pages-test', 'journal.ndjson'), 'utf8')).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });

  it('resumes a ten-batch run interrupted after batch six with exactly four requests and the same staged set', async () => {
    const { registry, source } = testRegistry({ pages: 10 });
    const fresh = tempRoot();
    const whole = createEngine({ registry, transport: async (r) => okPage(r.url), sleep: fakeClock().sleep, now: fakeClock().now, io: nodeStagingIo(fresh), runKey: 'k', maxRequests: 100 });
    const uninterrupted = await whole.fetchSource(source);
    expect(uninterrupted.requests).toBe(10);

    const root = tempRoot();
    let calls = 0;
    const breaking: EngineTransport = async (r) => {
      if (++calls === 7) throw new Error('the connection dropped');
      return okPage(r.url);
    };
    const noRetry = testRegistry({ pages: 10, retry: { attempts: 1, waitMs: 0 } });
    const first = await createEngine({
      registry: noRetry.registry,
      transport: breaking,
      sleep: fakeClock().sleep,
      now: fakeClock().now,
      io: nodeStagingIo(root),
      runKey: 'k',
      maxRequests: 100,
    }).fetchSource(noRetry.source);
    expect(first.status).toBe('stopped');
    expect(first.requests).toBe(7);
    let resumed = 0;
    const second = await createEngine({
      registry: noRetry.registry,
      transport: async (r) => {
        resumed++;
        return okPage(r.url);
      },
      sleep: fakeClock().sleep,
      now: fakeClock().now,
      io: nodeStagingIo(root),
      runKey: 'k',
      maxRequests: 100,
    }).fetchSource(noRetry.source);
    expect(resumed).toBe(4);
    expect(second).toMatchObject({ status: 'complete', requests: 4, reused: 6 });
    expect(second.batches.map((b) => b.sha256)).toEqual(uninterrupted.batches.map((b) => b.sha256));
    const files = (dir: string) =>
      readdirSync(dir)
        .sort()
        .map((f) => [f, readFileSync(join(dir, f), 'utf8')]);
    expect(files(join(root, 'k', 'ten-pages-test'))).toEqual(files(join(fresh, 'k', 'ten-pages-test')));
  });

  it('stops cleanly at the run budget and reports what remains', async () => {
    const { registry, source } = testRegistry({ pages: 10 });
    const engine = createEngine({ registry, transport: async (r) => okPage(r.url), sleep: fakeClock().sleep, now: fakeClock().now, io: nodeStagingIo(tempRoot()), runKey: 'b', maxRequests: 3 });
    const result = await engine.fetchSource(source);
    expect(result).toMatchObject({ status: 'stopped', stop: { code: 'budget' }, requests: 3, remaining: { batches: 7, next: 'document 4 of 10' } });
    expect(engine.requestsMade()).toBe(3);
    const after = await engine.fetchSource(source);
    expect(after).toMatchObject({ status: 'stopped', stop: { code: 'budget' }, requests: 0 });
  });

  it('knows no source: a real registry source with an unknown host stops with a named reason', async () => {
    const s = structuredClone(real.sources.find((x) => x.key === 'roads-rail-tiger') as Source);
    if (s.request.kind !== 'document') throw new Error('document');
    s.request.requests = [{ method: 'GET', url: 'https://nowhere.test/x', body: null }];
    const engine = createEngine({ registry: real, transport: async () => okPage('x'), sleep: fakeClock().sleep, now: fakeClock().now, io: nodeStagingIo(tempRoot()), runKey: 'u', maxRequests: 5 });
    expect((await engine.fetchSource(s)).stop?.code).toBe('unknown-host');
  });
});

// An Overpass source with `request.rotate` asks its second server once the first server's tries are used up (issue #58, ways-osm). The two Overpass hosts are
// the real ones of the registry; the transport is the test's own.
describe('an Overpass source that rotates its servers', () => {
  const MAIN = 'https://overpass-api.de/api/interpreter';
  const KUMI = 'https://overpass.kumi.systems/api/interpreter';
  const answer = body(JSON.stringify({ elements: [{ type: 'way', id: 1 }] }));
  const ok = { status: 200, headers: { 'content-type': 'application/json' }, body: answer };
  const fail = (status: number, headers: Record<string, string> = {}) => ({ status, headers, body: body('no') });

  /** The bridges entry (two servers, both hosts, budget 3) with the rotation switched on or off. */
  function overpass(rotate: boolean): Source {
    const s = structuredClone(real.sources.find((x) => x.key === 'bridges-osm') as Source);
    if (s.request.kind !== 'overpass') throw new Error('overpass');
    if (rotate) s.request.rotate = true;
    else delete s.request.rotate;
    return s;
  }

  /** One run against a server table: the answer each server gives to each of its tries, in order (the last one repeats). */
  async function run(rotate: boolean, table: Record<string, (ReturnType<typeof fail> | null)[]>, over: { io?: ReturnType<typeof nodeStagingIo>; runKey?: string } = {}) {
    const urls: string[] = [];
    const tries: Record<string, number> = {};
    const transport: EngineTransport = async (req) => {
      urls.push(req.url);
      const list = table[req.url] ?? [fail(404)];
      const i = tries[req.url] ?? 0;
      tries[req.url] = i + 1;
      const answered = list[Math.min(i, list.length - 1)];
      if (answered === null || answered === undefined) throw new Error('the request timed out');
      return answered;
    };
    const clock = fakeClock();
    const engine = createEngine({ registry: real, transport, sleep: clock.sleep, now: clock.now, io: over.io ?? nodeStagingIo(tempRoot()), runKey: over.runKey ?? 'rot', maxRequests: 100 });
    const result = await engine.fetchSource(overpass(rotate));
    return { result, urls, clock };
  }

  it('asks the second server after the first server answered 502 on both of its tries, and pins what the second answers', async () => {
    const { result, urls, clock } = await run(true, { [MAIN]: [fail(502)], [KUMI]: [ok] });
    expect(urls).toEqual([MAIN, MAIN, KUMI]);
    expect(result).toMatchObject({ status: 'complete', stop: null, requests: 3, hosts: { 'overpass-main': 2, 'overpass-kumi': 1 } });
    expect(result.batches.map((b) => b.label)).toEqual(['overpass attempt 2']);
    expect(result.responses.map((r) => r.request.url)).toEqual([KUMI]);
    // The first server's own retry rule (one more try after 60 s) runs first, and the second server is not asked sooner than its own 5 s interval allows.
    expect(clock.waits.filter((w) => w.why.startsWith('retry'))).toEqual([{ ms: 60_000, why: 'retry 1 of overpass-main (status 502)' }]);
  });

  it('moves on after a transport error (a timeout) as after a 502, and after a 504 on the first try followed by a 200 stays on the first server', async () => {
    const timeout = await run(true, { [MAIN]: [null], [KUMI]: [ok] });
    expect(timeout.urls).toEqual([MAIN, MAIN, KUMI]);
    expect(timeout.result.status).toBe('complete');
    const same = await run(true, { [MAIN]: [fail(504), ok], [KUMI]: [ok] });
    expect(same.urls).toEqual([MAIN, MAIN]);
    expect(same.result).toMatchObject({ status: 'complete', requests: 2 });
    expect(same.result.batches.map((b) => b.label)).toEqual(['overpass attempt 1']);
  });

  it('ends the source on a 429 or a 403 from the first server, with no request to the second', async () => {
    for (const status of [429, 403]) {
      const { result, urls } = await run(true, { [MAIN]: [fail(status)], [KUMI]: [ok] });
      expect(urls).toEqual([MAIN]);
      expect(result).toMatchObject({ status: 'stopped', stop: { code: 'refused' }, requests: 1 });
    }
  });

  it('ends the source on a bot check from the first server, with no request to the second', async () => {
    const page = { status: 200, headers: {}, body: body('<html><body>captcha</body></html>') };
    const { result, urls } = await run(true, { [MAIN]: [page], [KUMI]: [ok] });
    expect(urls).toEqual([MAIN]);
    expect(result).toMatchObject({ status: 'stopped', stop: { code: 'bot-check' } });
  });

  it('ends the source on a refusal from the second server, and says what each server answered when both failed', async () => {
    const refused = await run(true, { [MAIN]: [fail(502)], [KUMI]: [fail(429)] });
    expect(refused.urls).toEqual([MAIN, MAIN, KUMI]);
    expect(refused.result).toMatchObject({ status: 'stopped', stop: { code: 'refused' }, requests: 3 });
    const both = await run(true, { [MAIN]: [fail(502)], [KUMI]: [fail(504)] });
    expect(both.result).toMatchObject({ status: 'stopped', stop: { code: 'retries-exhausted' }, requests: 3 });
    expect(both.result.stop?.message).toMatch(/overpass-api\.de.*502.*overpass\.kumi\.systems.*504/);
  });

  it('leaves a source without the option on its first server: two 502 answers stop it, as before', async () => {
    const { result, urls } = await run(false, { [MAIN]: [fail(502)], [KUMI]: [ok] });
    expect(urls).toEqual([MAIN, MAIN]);
    expect(result).toMatchObject({ status: 'stopped', stop: { code: 'retries-exhausted' }, requests: 2 });
  });

  it('resumes a run whose answer came from the second server with no request at all', async () => {
    const io = nodeStagingIo(tempRoot());
    const first = await run(true, { [MAIN]: [fail(502)], [KUMI]: [ok] }, { io, runKey: 'again' });
    expect(first.result.status).toBe('complete');
    const second = await run(true, {}, { io, runKey: 'again' });
    expect(second.urls).toEqual([]);
    expect(second.result).toMatchObject({ status: 'complete', requests: 0, reused: 1 });
    expect(second.result.responses.map((r) => r.request.url)).toEqual([KUMI]);
    expect(second.result.batches.map((b) => b.sha256)).toEqual(first.result.batches.map((b) => b.sha256));
  });

  it('stops at the source budget before it asks a server the budget does not cover', async () => {
    const urls: string[] = [];
    const s = overpass(true);
    s.budget = 2;
    const clock = fakeClock();
    const engine = createEngine({
      registry: real,
      transport: async (req) => {
        urls.push(req.url);
        return fail(502);
      },
      sleep: clock.sleep,
      now: clock.now,
      io: nodeStagingIo(tempRoot()),
      runKey: 'budget',
      maxRequests: 100,
    });
    const result = await engine.fetchSource(s);
    expect(urls).toEqual([MAIN, MAIN]);
    expect(result.stop?.code).toBe('source-budget');
  });
});
