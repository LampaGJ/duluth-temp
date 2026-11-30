import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REFRESH_SOURCES } from '../scripts/lib/cache-policy.mjs';
import { createEngine, fakeClock, nodeStagingIo, type EngineTransport, type TransportResponse } from '../scripts/lib/update/engine.mjs';
import { loadRegistry } from '../scripts/lib/update/index.mjs';
import { PORTAL_HOST, PROPERTY_RUN_ORDER, engineSourceRunner, inRunOrder, refreshProperty, refreshReport, type RefreshItem, type RunOutcome } from '../scripts/lib/update/property-refresh.mjs';

// The property refresh through the updater (issue #58, stage 2, item P4): the run order, the failure rule of scripts/lib/update/property-refresh.mjs
// branch by branch, the lines the deploy workflow reads (its awk patterns, copied from .github/workflows/pages.yml), and no party name in the output or
// the report. No network: a stub runner, or the real engine with an injected transport and a fake clock. Every name here is synthetic.

const repo = join(__dirname, '..');
const real = loadRegistry();
const enc = (s: string) => new TextEncoder().encode(s);

const SEVEN: RefreshItem[] = REFRESH_SOURCES.map((r) => {
  const source = real.sources.find((s) => s.refreshKey === r.key);
  if (source === undefined) throw new Error(r.key);
  return { key: r.key, label: r.label, hosts: source.hosts, source };
});
const item = (key: string) => SEVEN.find((s) => s.key === key) as RefreshItem;

// ---- the workflow's patterns, as strings, applied the way awk applies them -----------------------------------------------------------------
const SUMMARY = '^[a-z ]+: (captured|no local cache)';
const STEP = '^== ';
const FIRST = '^STOP: ';
const summaryLines = (log: string[]) => log.filter((l) => new RegExp(SUMMARY).test(l)).map((l) => `- ${l}`);
const stepOf = (log: string[]) => {
  let s = '';
  for (const l of log) if (new RegExp(STEP).test(l)) s = l.slice(3); // awk substr($0, 4)
  return s;
};
const firstOf = (log: string[]) => log.find((l) => new RegExp(FIRST).test(l))?.slice(0, 300) ?? '';
it('the patterns copied here are the ones in .github/workflows/update.yml', () => {
  const pages = readFileSync(join(repo, '.github/workflows/update.yml'), 'utf8');
  expect([`/${SUMMARY}/`, `/${STEP}/`, `/${FIRST}/`].filter((p) => !pages.includes(p))).toEqual([]);
});

type Plan = Partial<Record<string, RunOutcome | (() => RunOutcome)>>;
async function run(plan: Plan, { due = SEVEN, usable = (_: RefreshItem): boolean => true, bakeStatus = 0, bakeReason = 'a source was refreshed' as string | null } = {}) {
  const log: string[] = [];
  const asked: string[] = [];
  let bakes = 0;
  const out = await refreshProperty({
    due,
    all: SEVEN,
    runOne: async (s) => {
      asked.push(s.key);
      const p = plan[s.key];
      return typeof p === 'function' ? p() : (p ?? { outcome: 'pinned', error: null, records: 3 });
    },
    hasUsablePin: usable,
    bakeReason,
    bake: () => {
      bakes++;
      return bakeStatus;
    },
    log: (l) => log.push(l),
  });
  return { ...out, log, asked, bakes };
}
const stop = (error: string): RunOutcome => ({ outcome: 'stopped', error, records: null });

describe('the run order', () => {
  it('names each of the seven once: county lots, tax, liquor, places, then the three portal sources last', () => {
    expect([...PROPERTY_RUN_ORDER].sort()).toEqual(REFRESH_SOURCES.map((r) => r.key).sort());
    expect(inRunOrder(SEVEN, (s) => s.key).map((s) => s.label)).toEqual(['lot records', 'tax records', 'liquor licences', 'named places', 'rental licences', 'inspections', 'demolition permits']);
    const portal = inRunOrder(SEVEN, (s) => s.key).map((s) => s.hosts.includes(PORTAL_HOST));
    expect(portal).toEqual([false, false, false, false, true, true, true]);
  });
  it('keeps other sources after the seven, in their own order', () => {
    const items = [
      { refreshKey: null, n: 'a' },
      { refreshKey: 'roster', n: 'r' },
      { refreshKey: null, n: 'b' },
      { refreshKey: 'parcels', n: 'p' },
    ];
    expect(inRunOrder(items).map((i) => i.n)).toEqual(['p', 'r', 'a', 'b']);
  });
});

describe('the failure rule', () => {
  it('all seven pin: a "== capture" line before each, the bake, exit 0', async () => {
    const r = await run({});
    expect(r.exitCode).toBe(0);
    expect(r.asked).toEqual(['parcels', 'tax', 'liquor', 'places', 'roster', 'inspections', 'permits']);
    expect(r.log.filter((l) => l.startsWith('== capture '))).toHaveLength(7);
    expect(r.bakes).toBe(1);
    expect(r.log.some((l) => l.startsWith('STOP: '))).toBe(false);
    expect(r.log.at(-1)).toBe('refreshed.');
  });
  it('a stopped county source prints one STOP line, the run goes on, the bake runs from the previous copy, exit 1', async () => {
    const r = await run({ tax: stop('request 3 (page 3): the host answered 429') });
    expect(r.asked).toEqual(['parcels', 'tax', 'liquor', 'places', 'roster', 'inspections', 'permits']);
    expect(r.log.filter((l) => l.startsWith('STOP: '))).toEqual(['STOP: tax records: request 3 (page 3): the host answered 429. The previous copy is kept.']);
    expect(r.bakes).toBe(1);
    expect(r.exitCode).toBe(1);
    expect(stepOf(r.log)).toMatch(/^capture tax records \(stopped/);
    expect(firstOf(r.log)).toMatch(/^STOP: tax records: /);
  });
  it('each stop kind (schema, completeness, guard, budget) is a stop', async () => {
    for (const outcome of ['invalid', 'refused', 'stopped'] as const) {
      const r = await run({ liquor: { outcome, error: `liquor ${outcome}`, records: null } });
      expect([r.exitCode, r.log.filter((l) => l.startsWith('STOP: liquor licences: ')).length]).toEqual([1, 1]);
    }
  });
  it('a runner that throws is a stop too, and the run goes on', async () => {
    const r = await run({
      parcels: () => {
        throw new Error('boom');
      },
    });
    expect(r.asked).toHaveLength(7);
    expect(firstOf(r.log)).toBe('STOP: lot records: boom. The previous copy is kept.');
  });
  it('a stopped portal source holds back the remaining portal sources, with a line that says so', async () => {
    const r = await run({ roster: stop('request 1 (criteria): the host answered 401 after 2 attempts') });
    expect(r.asked).toEqual(['parcels', 'tax', 'liquor', 'places', 'roster']);
    expect(r.log.filter((l) => l.startsWith('STOP: inspections: not asked: the city portal stopped rental licences')).length).toBe(1);
    expect(r.log.filter((l) => l.startsWith('STOP: demolition permits: not asked: ')).length).toBe(1);
    expect(firstOf(r.log)).toMatch(/^STOP: rental licences: .*401/);
    expect(stepOf(r.log)).toMatch(/^capture rental licences \(stopped: 3 of 7 sources/);
    expect(r.exitCode).toBe(1);
  });
  it('a stopped county source does not hold back the portal', async () => {
    const r = await run({ parcels: stop('x') });
    expect(r.asked).toContain('permits');
  });
  it('a source with no usable pinned file skips the bake', async () => {
    const r = await run({ roster: stop('the host answered 401 after 2 attempts') }, { usable: (s) => s.key !== 'roster' });
    expect(r.bakes).toBe(0);
    expect(r.baked).toBe('skipped');
    expect(r.log).toContain('STOP: the baked files were not rebuilt: rental licences has no local copy');
    expect(r.exitCode).toBe(1);
  });
  it('a failed bake is exit 1 and the last "== " line is the bake', async () => {
    const r = await run({}, { bakeStatus: 1 });
    expect([r.exitCode, r.baked]).toEqual([1, 'failed']);
    expect(stepOf(r.log)).toBe('build the baked files (a source was refreshed)');
    expect(firstOf(r.log)).toMatch(/^STOP: scripts\/build-property\.mjs did not finish \(exit 1\)/);
  });
  it('no bake wanted and nothing due: nothing runs, exit 0', async () => {
    const r = await run({}, { due: [], bakeReason: null });
    expect([r.exitCode, r.bakes, r.asked.length, r.baked]).toEqual([0, 0, 0, 'not wanted']);
  });
  it('the source lines the summary lists are not confused with the run lines', async () => {
    const r = await run({});
    expect(summaryLines(r.log)).toEqual([]);
    const lines = ['lot records: captured 2026-11-30, 0 days old, fresh until 2026-12-07', 'rental licences: no local cache: fetch from the source', ...r.log];
    expect(summaryLines(lines)).toEqual(['- lot records: captured 2026-11-30, 0 days old, fresh until 2026-12-07', '- rental licences: no local cache: fetch from the source']);
  });
});

// ---- the real engine, an injected transport, a fake clock --------------------------------------------------------------------------------
type Answer = { status: number; json?: unknown; text?: string; fixture?: string };
type Recording = { note: string; answers: Record<string, Answer | Answer[]> };
const loadRecording = (name: string) => JSON.parse(readFileSync(join(repo, 'test/fixtures/update/recordings', `${name}.json`), 'utf8')) as Recording;
function reader(rec: Recording, asked: string[]): EngineTransport {
  const seen = new Map<string, number>();
  return async (req): Promise<TransportResponse> => {
    asked.push(req.request.label);
    const entry = rec.answers[req.request.label];
    if (entry === undefined) return { status: 404, headers: {}, body: enc('no recording') };
    const n = seen.get(req.request.label) ?? 0;
    seen.set(req.request.label, n + 1);
    const a = Array.isArray(entry) ? (entry[Math.min(n, entry.length - 1)] as Answer) : entry;
    const body = a.fixture !== undefined ? readFileSync(join(repo, 'test/fixtures/update', a.fixture)) : enc(a.json !== undefined ? JSON.stringify(a.json) : (a.text ?? ''));
    return { status: a.status, headers: { 'content-type': 'application/json' }, body: new Uint8Array(body) };
  };
}
const always =
  (status: number, asked: string[]): EngineTransport =>
  async (req) => {
    asked.push(req.request.label);
    return { status, headers: {}, body: enc('{"Message":"denied"}') };
  };

async function engineRun(transport: EngineTransport, root: string, due: RefreshItem[]) {
  const io = nodeStagingIo(join(root, 'data/cache/.staging'));
  const clock = fakeClock();
  const runKey = 'refresh-test';
  const engine = createEngine({ registry: real, transport, sleep: clock.sleep, now: clock.now, io, runKey, maxRequests: 100 });
  const readText = (p: string) => (existsSync(join(repo, p)) ? readFileSync(join(repo, p), 'utf8') : null);
  const runner = engineSourceRunner({ engine, io, runKey, date: '2026-11-30', root, readText, codeRoot: repo });
  const log: string[] = [];
  const out = await refreshProperty({
    due,
    all: due,
    runOne: (s) => runner(s.source),
    hasUsablePin: (s) => existsSync(join(root, s.source.outputs[0]?.path ?? '-')),
    bakeReason: 'a source was refreshed',
    bake: () => 0,
    log: (l) => log.push(l),
  });
  const plan = due.map((d) => ({ key: d.key, label: d.label, action: 'fetch', reason: 'expired' }));
  const report = refreshReport({ runKey, date: '2026-11-30', plan, results: out.results, baked: out.baked, exitCode: out.exitCode, keyOf: (k) => item(k).source.key });
  return { ...out, log, report };
}
const scratch = (seed: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), 'refresh-property-'));
  for (const [p, text] of Object.entries(seed)) {
    mkdirSync(join(root, p, '..'), { recursive: true });
    writeFileSync(join(root, p), text);
  }
  return root;
};

describe('the failure rule with the real engine', () => {
  const rental = item('roster');
  const insp = item('inspections');
  const out = rental.source.outputs[0]?.path as string;
  const man = rental.source.manifest?.path as string;

  it('the portal answers 401 twice: one STOP line, the previous pinned file and manifest untouched, the other portal sources not asked, exit 1', async () => {
    const seed = { [out]: '[{"synthetic":"previous copy"}]', [man]: '{"format":"duluth-rental-licences-inputs","synthetic":true}' };
    const root = scratch(seed);
    const asked: string[] = [];
    const r = await engineRun(always(401, asked), root, [rental, insp]);
    expect(asked).toEqual(['criteria', 'criteria']);
    expect([readFileSync(join(root, out), 'utf8'), readFileSync(join(root, man), 'utf8')]).toEqual([seed[out], seed[man]]);
    expect(firstOf(r.log)).toMatch(/^STOP: rental licences: .*401/);
    expect(r.log.filter((l) => l.startsWith('STOP: inspections: not asked')).length).toBe(1);
    expect(stepOf(r.log)).toMatch(/^capture rental licences/);
    // The scratch holds no inspections copy, so the bake is skipped; rental keeps its previous copy and does not count as missing.
    expect(r.log).toContain('STOP: the baked files were not rebuilt: inspections has no local copy');
    expect([r.exitCode, r.baked]).toEqual([1, 'skipped']);
  });

  const NAMES = ['SYNTHETIC HOLDER', 'Example St', 'ZED QUARTZ HOLDINGS', '42 NOWHERE LANE'];
  const leaks = (r: { log: string[]; report: unknown }) => {
    const text = `${r.log.join('\n')}\n${JSON.stringify(r.report)}`;
    return NAMES.filter((n) => text.includes(n));
  };
  it('a pinned run prints and reports counts only, no holder name or address', async () => {
    const r = await engineRun(reader(loadRecording('portal-rental'), []), scratch({}), [rental]);
    expect(r.exitCode).toBe(0);
    expect(r.log).toContain('rental licences: pinned a new copy, 6 records');
    expect(leaks(r)).toEqual([]);
  });
  it('a schema failure on a record holding synthetic names prints and reports no name', async () => {
    const rec = loadRecording('portal-rental');
    const p1 = rec.answers['page 1'] as { json: { Result: { EntityResults: Record<string, unknown>[] } } };
    const first = p1.json.Result.EntityResults[0] as Record<string, unknown>;
    first.CompanyName = 4242;
    first.OwnerMailing = 'ZED QUARTZ HOLDINGS, 42 NOWHERE LANE';
    const r = await engineRun(reader(rec, []), scratch({}), [rental]);
    expect(r.exitCode).toBe(1);
    expect(firstOf(r.log)).toMatch(/^STOP: rental licences: /);
    expect(leaks(r)).toEqual([]);
  });
});
