import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { bakesFor, buildGraph, CADENCE_CLASSES, decideFreshness, loadRegistry, readBakeSources, type DiskFacts } from '../scripts/lib/update/index.mjs';
import { estimateRun, estimateSource, explainLines, formatDuration, lastCapture, nearestKeys, shorten, sourceStatus, statusLines } from '../scripts/lib/update/operator.mjs';
import { buildReport, summaryText, type ReportSource } from '../scripts/lib/update/report.mjs';
import { onOrAfterInventory } from './helpers/run-date';

// The operator commands of the updater (issue #58, item operator-ergonomics): --status, --explain and the estimates of --plan. Pure functions over the
// registry, the decisions and manifest text passed in; no request, no clock. The CLI tests run the real script with --plan, --status and --explain only.

const repo = join(__dirname, '..');
const registry = loadRegistry();
const graph = buildGraph(registry, readBakeSources(repo));
const byKey = (key: string) => {
  const s = registry.sources.find((x) => x.key === key);
  if (!s) throw new Error(`no source ${key}`);
  return s;
};

/** Every source captured on `day` with every output present. */
const disk = (day: string | null): DiskFacts => {
  const d: DiskFacts = { capturedOn: {}, present: {} };
  for (const s of registry.sources) {
    d.capturedOn[s.key] = s.manifest === null ? null : day;
    for (const o of s.outputs) d.present[o.path] = day !== null;
  }
  return d;
};
const decisions = (day: string, today: string) => decideFreshness(registry, disk(day), today);
const decisionOf = (key: string, day: string, today: string) => {
  const d = decisions(day, today).find((x) => x.key === key);
  if (!d) throw new Error(`no decision ${key}`);
  return d;
};

describe('--status', () => {
  it('prints one line per source, grouped by cadence class in registry order', () => {
    const lines = statusLines(registry, decisions('2026-11-30', '2026-11-30'));
    expect(lines.length).toBe(registry.sources.length);
    const classes = lines.map((l) => l.split(/\s+/)[0]);
    const order = classes.map((c) => CADENCE_CLASSES.indexOf(c as (typeof CADENCE_CLASSES)[number]));
    expect(order.filter((v, i) => i > 0 && v < (order[i - 1] ?? 0)).length).toBe(0);
    expect(order.includes(-1)).toBe(false);
    const weekly = lines.filter((l) => l.startsWith('weekly')).map((l) => l.split(/\s+/)[1]);
    expect(weekly).toEqual(registry.sources.filter((s) => s.cadence === 'weekly').map((s) => s.key));
  });

  it('says fresh until a day while fresh, and due since the day after it ran out', () => {
    expect(sourceStatus(byKey('county-lots'), decisionOf('county-lots', '2026-11-30', '2026-12-07'))).toBe('fresh until 2026-12-07');
    expect(sourceStatus(byKey('county-lots'), decisionOf('county-lots', '2026-11-30', '2026-12-08'))).toBe('due since 2026-12-08');
    expect(sourceStatus(byKey('county-lots'), decisionOf('county-lots', '2026-11-30', '2026-12-20'))).toBe('due since 2026-12-08');
  });

  it('says what a source with no capture, a manual, a live, a derived and an authored source are', () => {
    const none = decideFreshness(registry, disk(null), '2026-11-30');
    const of = (k: string) =>
      sourceStatus(
        byKey(k),
        none.find((d) => d.key === k)!,
      );
    expect(of('county-lots')).toBe('due (no capture recorded)');
    expect(of('elevation-terrarium')).toBe('manual');
    expect(of('weather-nws')).toBe('live');
    expect(of('property-table-derived')).toMatch(/^derived/);
    expect(of('districts-authored-v3')).toMatch(/^authored/);
  });

  it('marks a source still on its old path with the reason from the registry note, and a shared source with its owner', () => {
    const ds = decisions('2026-11-30', '2026-11-30');
    const of = (k: string) =>
      sourceStatus(
        byKey(k),
        ds.find((d) => d.key === k)!,
      );
    // Every fetched source is on the engine now, so the mark is read from a copy of ways-osm that is not.
    const old = { ...byKey('ways-osm'), viaUpdater: false, note: 'a reason from the registry note' };
    expect(
      sourceStatus(
        old,
        ds.find((d) => d.key === 'ways-osm')!,
      ),
    ).toBe('not migrated: a reason from the registry note');
    expect(of('ways-osm')).toBe('fresh until 2027-02-28');
    expect(of('aerodrome-osm')).toBe('fresh until 2027-02-28');
    expect(of('streams-osm')).toMatch(/^with ways-osm: /);
  });
});

describe('--explain', () => {
  it('suggests the nearest keys for a mistyped one, and none for nonsense', () => {
    const keys = registry.sources.map((s) => s.key);
    expect(nearestKeys(keys, 'county-lot')[0]).toBe('county-lots');
    expect(nearestKeys(keys, 'lots')).toContain('county-lots');
    expect(nearestKeys(keys, 'tax-forfeit')).toContain('tax-forfeit-county');
    expect(nearestKeys(keys, 'zzzzzzzzzzzzzzzz')).toEqual([]);
  });

  it('shortens a long value and keeps a short one', () => {
    expect(shorten('abc', 10)).toBe('abc');
    const long = `https://example.org/${'x'.repeat(300)}`;
    const out = shorten(long, 60);
    expect(out.length).toBeLessThan(100);
    expect(out).toContain(`${long.length} characters`);
    expect(out.startsWith('https://example.org/')).toBe(true);
  });

  const manifest = JSON.stringify({
    format: 'duluth-updater-inputs',
    version: 1,
    source: 'county-lots',
    planSha256: 'a'.repeat(64),
    requestsSha256: 'b'.repeat(64),
    capturedOn: '2026-11-30',
    file: 'data/cache/parcels-stlouis.ndjson',
    batches: 36,
    records: 69214,
    bytes: 55038869,
    sha256: 'c'.repeat(64),
    code: { planner: 'd'.repeat(64), schema: 'e'.repeat(64), assembler: 'f'.repeat(64) },
    credit: 'Example County',
  });
  const readText = (path: string) => (path === 'data/raw/parcels-inputs.json' ? manifest : null);

  it('reads the last capture of an updater manifest through the existing reader: date, batches, records, bytes, hash', () => {
    const last = lastCapture(byKey('county-lots'), readText, registry);
    expect(last).toMatchObject({ capturedOn: '2026-11-30', batches: 36, records: 69214, bytes: 55038869, sha256: 'c'.repeat(64) });
    expect(lastCapture(byKey('county-lots'), () => null, registry)).toBeNull();
    expect(lastCapture(byKey('county-lots'), () => '{"format":"nope"}', registry)).toMatchObject({ error: expect.stringContaining('county-lots') });
  });

  it('explains a source in plain words: publisher, host rules, first request, completeness, pins, last capture, freshness, bakes', () => {
    const s = byKey('county-lots');
    const text = explainLines({ registry, graph, source: s, decision: decisionOf('county-lots', '2026-11-30', '2026-12-01'), last: lastCapture(s, readText, registry), date: '2026-12-01' }).join('\n');
    expect(text).toContain(s.publisher);
    expect(text).toContain('stlouis-county');
    expect(text).toContain('1500 ms');
    expect(text).toContain('403, 429');
    expect(text).toMatch(/first request: GET https:\/\/gis\.stlouiscountymn\.gov/);
    expect(text).toMatch(/completeness: .*id/);
    expect(text).toContain('data/cache/parcels-stlouis.ndjson (cache');
    expect(text).toContain('data/raw/parcels-inputs.json');
    expect(text).toMatch(/last capture: 2026-11-30, 69214 records, 36 batches, 55038869 bytes, sha256 c{64}/);
    expect(text).toContain('fresh until 2026-12-07');
    expect(text).toContain('scripts/build-property.mjs');
    expect(text).toContain('public/property/');
    // counts and hashes only: the explain text never holds a record
    expect(text.split('\n').filter((l) => l.length > 400)).toEqual([]);
  });

  it('says a source has no request, no manifest and so on, instead of printing nothing', () => {
    for (const key of ['property-table-derived', 'weather-nws', 'imagery-naip', 'districts-authored-v3']) {
      const s = byKey(key);
      const lines = explainLines({ registry, graph, source: s, decision: decisionOf(key, '2026-11-30', '2026-12-01'), last: null, date: '2026-12-01' });
      expect(lines[0]).toContain(key);
      expect(lines.join('\n')).toMatch(/last capture: /);
    }
  });

  it('prints the guard and the change hook of a source that has them', () => {
    const guarded = registry.sources.filter((s) => s.guard !== null || s.changeHook !== null);
    expect(guarded.length).toBeGreaterThan(0);
    const miss: string[] = [];
    for (const s of guarded) {
      const text = explainLines({ registry, graph, source: s, decision: decisionOf(s.key, '2026-11-30', '2026-12-01'), last: null, date: '2026-12-01' }).join('\n');
      if (s.guard !== null && !text.includes(`guard: refuses a capture that loses more than ${Math.round(s.guard.maxLossShare * 100)}%`)) miss.push(`${s.key} guard`);
      if (s.changeHook !== null && !text.includes(`change hook: ${s.changeHook.name}`)) miss.push(`${s.key} hook`);
    }
    expect(miss).toEqual([]);
  });
});

describe('--plan estimates', () => {
  const last = (batches: number | null, bytes: number) => ({ form: 'updater', capturedOn: '2026-11-30', batches, records: 10, bytes, sha256: 'a'.repeat(64), files: [] });

  it('counts the requests of a static kind exactly', () => {
    const s = byKey('neighborhoods-city');
    const e = estimateSource(registry, s, '2026-12-08', null);
    expect(e).toMatchObject({ requests: 1, exact: true, byHost: { 'arcgis-online': 1 } });
    const tiles = estimateSource(registry, byKey('elevation-terrarium'), '2026-12-08', null);
    expect(tiles.exact).toBe(true);
    expect(tiles.requests).toBe(28);
  });

  it('estimates a dynamic kind from the batches of the last run, with its pinned size', () => {
    const s = byKey('county-lots');
    const e = estimateSource(registry, s, '2026-12-08', last(36, 5_000_000));
    expect(e).toMatchObject({ requests: 36, exact: false, bytes: 5_000_000, byHost: { 'stlouis-county': 36 } });
    expect(e.text).toContain('about 36 requests, from the last run');
    expect(e.text).toContain('5000000 bytes');
  });

  it('says at least one request when there is no earlier run to read, and never invents a count', () => {
    const e = estimateSource(registry, byKey('county-lots'), '2026-12-08', null);
    expect(e).toMatchObject({ requests: 1, exact: false, bytes: null });
    expect(e.text).toContain('at least 1 request');
    expect(e.text).toContain('no earlier run');
    expect(estimateSource(registry, byKey('county-lots'), '2026-12-08', last(null, 10)).text).toContain('no earlier run');
  });

  it('totals the duration per host from the minimum interval times the request count, and says at least', () => {
    const run = estimateRun(registry, [byKey('county-lots'), byKey('tax-forfeit-county')], '2026-12-08', (s) => (s.key === 'county-lots' ? last(36, 100) : last(4, 50)));
    expect(run.hosts['stlouis-county']).toMatchObject({ requests: 40, minMs: 40 * 1500, estimated: true });
    expect(run.total).toMatchObject({ requests: 40, minMs: 60_000, bytes: 150 });
    expect(run.lines.join('\n')).toContain('stlouis-county: 40 requests, at least 1 min');
    expect(run.lines.join('\n')).toMatch(/run: 40 requests/);
  });

  it('formats a duration in plain units', () => {
    expect([formatDuration(0), formatDuration(900), formatDuration(1500), formatDuration(60_000), formatDuration(3_723_000)]).toEqual(['0 s', '1 s', '2 s', '1 min', '1 h 2 min']);
  });
});

describe('run report: requests per host', () => {
  const entry = (over: Partial<ReportSource>): ReportSource => ({
    key: 'x',
    line: 'x',
    state: 'due',
    due: true,
    reason: 'expired',
    route: 'engine',
    outcome: 'pinned',
    requests: 3,
    reused: 0,
    bytes: 10,
    records: 2,
    changed: true,
    changes: null,
    guard: null,
    stop: null,
    error: null,
    delegated: null,
    hosts: { 'host-a': 2, 'host-b': 1 },
    ...over,
  });

  it('totals the requests made per host, as counts only, in code-unit order', () => {
    const report = buildReport({
      runKey: 'k',
      date: '2026-11-30',
      selection: {},
      sources: [entry({ key: 'a' }), entry({ key: 'b', hosts: { 'host-a': 4 }, requests: 4 }), entry({ key: 'c', route: 'delegated', requests: null, hosts: null })],
      bakes: [],
      generators: [],
      exitCode: 0,
    });
    expect(report.totals.hosts).toEqual({ 'host-a': 6, 'host-b': 1 });
    expect(Object.keys(report.totals.hosts)).toEqual(['host-a', 'host-b']);
    const text = summaryText(report);
    expect(text).toContain('requests per host: host-a 6, host-b 1');
  });

  it('prints no per-host line when nothing was requested, and holds numbers only', () => {
    const report = buildReport({ runKey: 'k', date: '2026-11-30', selection: {}, sources: [entry({ outcome: 'unchanged', requests: 0, hosts: {} })], bakes: [], generators: [], exitCode: 0 });
    expect(summaryText(report)).not.toContain('requests per host');
    const values = Object.values(report.totals.hosts);
    expect(values.filter((v) => typeof v !== 'number')).toEqual([]);
  });
});

describe('the command line', () => {
  const run = (args: string[]) => spawnSync(process.execPath, ['scripts/update.mjs', ...args], { cwd: repo, encoding: 'utf8' });
  // The real files hold the committed station inventory, whose capture date the scheduled workflow moves forward: see test/helpers/run-date.ts.
  const DAY = onOrAfterInventory('2026-11-30');
  const PLAN_DAY = onOrAfterInventory('2026-12-08');

  it('--status needs a date, makes no request and prints one line per source', () => {
    expect(run(['--status']).status).toBe(2);
    const out = run(['--status', '--date', DAY]);
    expect(out.status).toBe(0);
    expect(out.stdout.trimEnd().split('\n').length).toBe(registry.sources.length);
    expect(out.stdout).toMatch(/^weekly +county-lots /m);
    // A source whose pinned file is committed reads the same in a clean checkout. `ways-osm` pins a git-ignored cache file (data/cache/ways-osm.json),
    // so its line says "fresh until ..." beside the cache and "due (no capture recorded)" in a checkout without it: only its presence is asserted here.
    // Fresh until 2027-02-28 by its committed capture; due from the next day once the inventory capture date moves past that.
    expect(out.stdout).toMatch(/^quarterly +aerodrome-osm .*(fresh until 2027-02-28|due since 2027-03-01)/m);
    expect(out.stdout).toMatch(/^quarterly +ways-osm /m);
  });

  it('--explain prints a source, exits 2 with suggestions for an unknown key, and works without a date', () => {
    const ok = run(['--explain', 'county-lots', '--date', DAY]);
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain('county-lots');
    expect(ok.stdout).toMatch(/^last capture: /m);
    expect(ok.stdout).toMatch(/^freshness: /m);
    const noDate = run(['--explain', 'county-lots']);
    expect(noDate.status).toBe(0);
    expect(noDate.stdout).toMatch(/^freshness: not decided/m);
    const bad = run(['--explain', 'county-lot', '--date', DAY]);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('county-lots');
  });

  it('--plan prints a request count, the bytes of the last capture and a duration per due source, a total per host and one for the run', () => {
    const out = run(['--date', PLAN_DAY, '--class', 'weekly', '--plan']);
    expect(out.status).toBe(0);
    expect(out.stdout).not.toContain('pages as the answers say');
    expect(out.stdout).toMatch(/fetch county-lots through the engine: about \d+ requests, from the last run/);
    expect(out.stdout).toMatch(/at least \d+/);
    expect(out.stdout).toMatch(/per host:\n(?:\s+.*\n)*?\s+stlouis-county: \d+ requests, at least /);
    expect(out.stdout).toMatch(/\n\s+run: \d+ requests/);
  });

  it('a mistyped flag combination is a usage error', () => {
    expect([run(['--explain']).status, run(['--status', '--explain', 'county-lots', '--date', DAY]).status, run(['--status', '--plan', '--date', DAY]).status]).toEqual([2, 2, 2]);
  });
});

describe('the registry has what --explain reads', () => {
  it('every source with a manifest can be read by lastCapture where the manifest is on disk, or says why not', () => {
    const readText = (p: string) => (existsSync(join(repo, p)) ? readFileSync(join(repo, p), 'utf8') : null);
    const broken: string[] = [];
    for (const s of registry.sources) {
      const last = lastCapture(s, readText, registry);
      if (last !== null && 'error' in last) broken.push(`${s.key}: ${last.error}`);
    }
    expect(broken).toEqual([]);
  });

  it('bakes named by the graph exist for every source an explain lists', () => {
    const missing: string[] = [];
    for (const s of registry.sources) {
      if (s.fetchedWith !== null || s.bakes.length === 0) continue;
      const { bakes } = bakesFor(graph, [s.key]);
      for (const b of s.bakes) if (!bakes.includes(b) && graph.bakes[b]?.manual !== true) missing.push(`${s.key}: ${b}`);
    }
    expect(missing).toEqual([]);
  });
});

// The hold mechanism is tested on a SYNTHETIC held source, never on a real one: no source of the real registry is held (the aerodrome was, until the fresh capture of
// 2026-11-30 was accepted). The pure parts run on a clone of the registry with one entry held; the command line runs from a copy of the scripts whose registry holds that entry.
describe('a held source', () => {
  const HELD = 'airports-osm';
  const REASON = 'held for a test: a fresh capture would shift a baked area';
  const heldRegistry = structuredClone(registry);
  const heldEntry = heldRegistry.sources.find((s) => s.key === HELD)!;
  heldEntry.hold = { reason: REASON };
  const heldByKey = (key: string) => heldRegistry.sources.find((s) => s.key === key)!;

  // A copy of what scripts/update.mjs needs (the scripts, the page code the registry imports, the authored district file, the manifests), with the hold added to the entry.
  const copy = mkdtempSync(join(tmpdir(), 'duluth-held-'));
  const copyTree = (from: string, to: string, keep: (name: string) => boolean = () => true) => {
    mkdirSync(to, { recursive: true });
    for (const e of readdirSync(from, { withFileTypes: true })) {
      if (e.isDirectory()) copyTree(join(from, e.name), join(to, e.name), keep);
      else if (keep(e.name)) writeFileSync(join(to, e.name), readFileSync(join(from, e.name)));
    }
  };
  for (const dir of ['scripts', 'src', 'data/authored']) copyTree(join(repo, dir), join(copy, dir));
  copyTree(join(repo, 'data/raw'), join(copy, 'data/raw'), (n) => n.endsWith('-inputs.json'));
  copyTree(join(repo, 'public/terrain'), join(copy, 'public/terrain'), (n) => n === 'duluth.json' || n === 'duluth-outer.json');
  spawnSync('ln', ['-s', join(repo, 'node_modules'), join(copy, 'node_modules')], { cwd: copy, encoding: 'utf8' });
  const registryPath = join(copy, 'scripts/lib/update/registry.mjs');
  const marker = `key: '${HELD}',`;
  const registryText = readFileSync(registryPath, 'utf8');
  if (registryText.split(marker).length !== 2) throw new Error(`the registry holds ${marker} other than once`);
  writeFileSync(registryPath, registryText.replace(marker, `${marker}\n    hold: { reason: ${JSON.stringify(REASON)} },`));
  afterAll(() => rmSync(copy, { recursive: true, force: true }));
  const run = (args: string[]) => spawnSync(process.execPath, [join(copy, 'scripts/update.mjs'), ...args], { cwd: copy, encoding: 'utf8' });
  // The copy holds the committed station inventory too (src/), so its dates follow the inventory capture date: see test/helpers/run-date.ts.
  const DAY = onOrAfterInventory('2026-11-30');
  const LATER = onOrAfterInventory('2027-03-15');

  it('is declared by an explicit `hold` field of its registry entry, and no source of the real registry carries one', () => {
    expect(registry.sources.filter((s) => s.hold).map((s) => s.key)).toEqual([]);
    expect(registry.sources.every((s) => s.hold === null)).toBe(true);
    expect(run(['--status', '--only', HELD, '--date', DAY]).stdout).toContain(REASON);
  });

  it('is never due, whatever the date, however it is forced, and says held with its reason', () => {
    const states: string[] = [];
    for (const force of [false, true, [HELD]]) {
      const d = decideFreshness(heldRegistry, disk('2026-01-01'), '2027-03-15', { force }).find((x) => x.key === HELD)!;
      states.push(`${d.state}/${d.due}/${d.reason}`);
      expect(sourceStatus(heldByKey(HELD), d)).toBe(`held: ${REASON}`);
    }
    expect(states).toEqual(['held/false/null', 'held/false/null', 'held/false/null']);
  });

  it('plans no fetch and no delegated command for it in a quarterly run that is past its interval, and still exits 0', () => {
    const out = run(['--date', LATER, '--class', 'quarterly', '--plan']);
    expect(out.status).toBe(0);
    expect(out.stdout).toContain(`${HELD}: held: ${REASON}`);
    expect(out.stdout).toMatch(new RegExp(`held ${HELD}: .*no fetch, no delegated command`));
    expect(out.stdout).not.toMatch(new RegExp(`delegated [^\\n]*${HELD}`));
    expect(out.stdout).not.toContain(`--only ${HELD}`);
    expect(out.stdout).toMatch(/ways-osm/);
  });

  it('refuses --only naming it, with and without --force, exit 2, and says the hold is lifted in the registry', () => {
    for (const extra of [[], ['--force']]) {
      const out = run(['--only', HELD, '--date', LATER, '--plan', ...extra]);
      expect(out.status).toBe(2);
      expect(out.stderr).toContain(`${HELD} is held`);
      expect(out.stderr).toContain(REASON);
      expect(out.stderr).toContain('--force does not override a hold');
      expect(out.stderr).toContain('registry');
    }
  });

  it('is read-only friendly: --status and --explain show the hold', () => {
    expect(run(['--status', '--date', DAY]).stdout).toMatch(new RegExp(`^quarterly +${HELD} .*held: ${REASON.slice(0, 30)}`, 'm'));
    const explain = run(['--explain', HELD, '--date', DAY]);
    expect(explain.status).toBe(0);
    expect(explain.stdout).toMatch(/^hold: /m);
    expect(explain.stdout).toContain(REASON);
    expect(run(['--status', '--only', HELD, '--date', DAY]).status).toBe(0);
  });

  it('is recorded in the run report as held, not failed or stopped, and does not change the exit code', () => {
    const entry = (over: Partial<ReportSource>): ReportSource => ({
      key: 'x',
      line: 'x',
      state: 'due',
      due: true,
      reason: 'expired',
      route: 'engine',
      outcome: 'pinned',
      requests: 1,
      reused: 0,
      bytes: 1,
      records: 1,
      changed: true,
      changes: null,
      guard: null,
      stop: null,
      error: null,
      delegated: null,
      ...over,
    });
    const held = entry({ key: HELD, state: 'held', due: false, reason: null, route: 'none', outcome: 'held', requests: null, reused: null, bytes: null, records: null, changed: false });
    const report = buildReport({ runKey: 'k', date: '2027-03-15', selection: {}, sources: [entry({ key: 'a' }), held], bakes: [], generators: [], exitCode: 0 });
    expect(report.totals.held).toEqual([HELD]);
    expect(summaryText(report)).toContain(`held (never run by a class run): ${HELD}`);
    expect(report.exitCode).toBe(0);
    // the real command writes the same record (the plan writes the report too)
    const out = run(['--date', LATER, '--class', 'quarterly', '--plan']);
    const key = /--plan \(run key ([^)]+)\)/.exec(out.stdout)?.[1];
    const written = JSON.parse(readFileSync(join(copy, 'reports/update', `${key}.json`), 'utf8')) as {
      exitCode: number;
      sources: { key: string; outcome: string; state: string }[];
      totals: { held: string[] };
    };
    expect(written.sources.find((s) => s.key === HELD)).toMatchObject({ state: 'held', outcome: 'held' });
    expect(written.totals.held).toEqual([HELD]);
    expect(written.exitCode).toBe(0);
  });

  it('gives a source on its old path a not-migrated reason from the facts, read from its own note, or the capture script that still fetches it', () => {
    const note = 'the server answered HTTP 502 on 2026-11-30, so its capture script still fetches it';
    const old = { ...byKey('ways-osm'), viaUpdater: false, note };
    const d = decisionOf('ways-osm', '2026-11-30', '2026-11-30');
    expect(sourceStatus(old, d)).toBe(`not migrated: ${note}`);
    expect(sourceStatus({ ...old, note: null }, d)).toBe('not migrated: scripts/capture-ways.mjs still fetches it');
  });
});
