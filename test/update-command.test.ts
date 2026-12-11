import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROPERTY_CACHE_MAX_AGE_DAYS, REFRESH_SOURCES, planRefresh, sourceLine } from '../scripts/lib/cache-policy.mjs';
import { runKeyFor } from '../scripts/lib/update/assemble.mjs';
import { decideFreshness, loadRegistry, type DiskFacts } from '../scripts/lib/update/index.mjs';
import { buildReport, decisionLine, exitCodeFor, summaryText, type ReportSource } from '../scripts/lib/update/report.mjs';
import { onOrAfterInventory } from './helpers/run-date';

// The single entry point (issue #58, items update-command and run-report). The property decisions must read exactly as `npm run refresh:property`
// prints them, the command must read no clock, and no real source is fetched through the engine yet. No network: `--plan` makes no request.

const repo = join(__dirname, '..');
const registry = loadRegistry();
const property = registry.sources.filter((s) => s.refreshKey !== null);

describe('update decisions equal refresh:property decisions for the seven property sources', () => {
  it('prints the same line per source for missing, fresh, expired and forced copies, over several dates', () => {
    const scenarios: Array<{ date: string; captured: (string | null)[]; present: boolean[]; force: boolean }> = [
      { date: '2026-11-30', captured: ['2026-11-30', '2026-11-29', '2026-11-23', '2026-11-22', null, '2026-11-01', '2026-11-30'], present: [true, true, true, true, true, true, false], force: false },
      { date: '2026-12-07', captured: Array(7).fill('2026-11-30'), present: Array(7).fill(true), force: false },
      { date: '2026-12-08', captured: Array(7).fill('2026-11-30'), present: Array(7).fill(true), force: false },
      { date: '2026-12-01', captured: Array(7).fill('2026-11-30'), present: Array(7).fill(true), force: true },
    ];
    const mismatches: string[] = [];
    for (const sc of scenarios) {
      const facts = REFRESH_SOURCES.map((r, i) => ({ key: r.key, label: r.label, capturedOn: sc.captured[i] ?? null, cacheFilePresent: sc.present[i] ?? false }));
      const old = planRefresh({ today: sc.date, maxAgeDays: PROPERTY_CACHE_MAX_AGE_DAYS, force: sc.force, sources: facts, baked: 'current' }).sources.map(sourceLine);
      const disk: DiskFacts = { capturedOn: {}, present: {} };
      for (const s of registry.sources) for (const o of s.outputs) disk.present[o.path] = true;
      for (const s of property) {
        const i = REFRESH_SOURCES.findIndex((r) => r.key === s.refreshKey);
        disk.capturedOn[s.key] = facts[i]?.capturedOn ?? null;
        for (const o of s.outputs) disk.present[o.path] = facts[i]?.cacheFilePresent ?? false;
      }
      const decisions = decideFreshness(registry, disk, sc.date, { force: sc.force ? property.map((s) => s.key) : false });
      const now = REFRESH_SOURCES.map((r) => {
        const s = property.find((x) => x.refreshKey === r.key);
        const d = decisions.find((x) => x.key === s?.key);
        return s && d ? decisionLine(s, d) : 'missing';
      });
      now.forEach((line, i) => {
        if (line !== old[i]) mismatches.push(`${sc.date} ${REFRESH_SOURCES[i]?.key}: ${line} | ${old[i]}`);
      });
    }
    expect(mismatches).toEqual([]);
  });

  it('the two --plan commands print the same seven source lines on this disk, and make no request', () => {
    const run = (args: string[]) => spawnSync(process.execPath, args, { cwd: repo, encoding: 'utf8' });
    const date = onOrAfterInventory('2026-11-30');
    const a = run(['scripts/update.mjs', '--date', date, '--class', 'weekly', '--plan']);
    const b = run(['scripts/refresh-property.mjs', '--date', date, '--plan']);
    expect([a.status, b.status]).toEqual([0, 0]);
    expect(a.stdout.split('\n').slice(0, 7)).toEqual(b.stdout.split('\n').slice(0, 7));
  });

  it('exits 2 on a usage error', () => {
    const run = (args: string[]) => spawnSync(process.execPath, ['scripts/update.mjs', ...args], { cwd: repo, encoding: 'utf8' }).status;
    expect([
      run([]),
      run(['--date', '2026-02-30']),
      run(['--date', '2026-11-30', '--class', 'often']),
      run(['--date', '2026-11-30', '--only', 'no-such-source']),
      run(['--date', '2026-11-30', '--bogus']),
    ]).toEqual([2, 2, 2, 2, 2]);
  });
});

describe('migration state', () => {
  it('fetches a source through the engine only when its entry declares an assembly, a manifest and one output (the migrated ones are listed in their own tests); every other source delegates', () => {
    const engine = registry.sources.filter((s) => s.viaUpdater);
    // One output, or several only for a source whose `finish` function returns the further files (the lines and the census places).
    expect(engine.filter((s) => s.assembly === null || s.manifest === null || s.outputs.length < 1 || (s.outputs.length > 1 && s.assembly.finish === null)).map((s) => s.key)).toEqual([]);
    expect(engine.map((s) => s.key)).toContain('station-inventory');
    const delegated = registry.sources.filter((s) => !s.viaUpdater && s.fetchedWith === null && s.kind !== 'browser-live' && s.capture !== null);
    expect(delegated.length).toBeGreaterThan(0);
  });

  it('derives the run key from the date, the selected sources and their plan hashes', () => {
    const two = property.slice(0, 2);
    expect(runKeyFor('2026-11-30', two)).toBe(runKeyFor('2026-11-30', two));
    expect(runKeyFor('2026-11-30', two)).toMatch(/^2026-11-30-[0-9a-f]{12}$/);
    expect(new Set([runKeyFor('2026-11-30', two), runKeyFor('2026-12-01', two), runKeyFor('2026-11-30', property.slice(0, 1))]).size).toBe(3);
  });
});

describe('determinism hazards', () => {
  it('the updater code reads no clock and no random source, and sorts by no locale; performance.now appears only in the CLI', () => {
    const dir = join(repo, 'scripts/lib/update');
    const files = [
      ...readdirSync(dir)
        .filter((f) => f.endsWith('.mjs'))
        .map((f) => join('scripts/lib/update', f)),
      'scripts/update.mjs',
    ];
    const hits: string[] = [];
    for (const f of files) {
      const code = readFileSync(join(repo, f), 'utf8')
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('//'))
        .join('\n');
      for (const re of [/Date\.now\(/, /Math\.random\(/, /new Date\(\)/, /localeCompare\([^,)]*\)/, /process\.hrtime/]) if (re.test(code)) hits.push(`${f}: ${re.source}`);
      if (f !== 'scripts/update.mjs' && /performance\.now/.test(code)) hits.push(`${f}: performance.now`);
    }
    expect(hits).toEqual([]);
  });
});

describe('run report', () => {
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
    ...over,
  });

  it('is the same for the same facts, and names a stopped source, its reason and what remains', () => {
    const sources = [
      entry({ key: 'a' }),
      entry({
        key: 'b',
        outcome: 'stopped',
        changed: false,
        stop: { code: 'budget', message: 'b: batch 3 (page 3): the run budget of 3 requests is spent', remaining: { batches: 7, next: 'page 3' } },
      }),
      entry({ key: 'c', route: 'delegated', requests: null, delegated: { script: 'scripts/capture-tax-forfeit.mjs', args: ['--date', '2026-11-30', '--update'], exit: 0 } }),
    ];
    const make = () =>
      buildReport({
        runKey: 'k',
        date: '2026-11-30',
        selection: {},
        sources,
        bakes: [{ script: 'scripts/build-property.mjs', status: 'ran', outputs: [{ path: 'public/property/parcels.json', sha256: 'a'.repeat(64) }] }],
        generators: [],
        exitCode: exitCodeFor(sources),
      });
    expect(JSON.stringify(make())).toBe(JSON.stringify(make()));
    const text = summaryText(make());
    expect(text).toMatch(/exit 3/);
    expect(text).toMatch(/stopped \(budget\): b: batch 3 \(page 3\).*remaining: 7 batches, next page 3/);
    expect(text).toMatch(/c: delegated to scripts\/capture-tax-forfeit\.mjs/);
    expect(text).toMatch(/bake scripts\/build-property\.mjs: ran \(public\/property\/parcels\.json aaaaaaaaaaaa\)/);
    expect(make()).not.toHaveProperty('timing');
  });

  it('exit codes: 4 before 1 before 3 before 0', () => {
    const o = (outcome: string) => ({ outcome });
    expect([
      exitCodeFor([o('pinned')]),
      exitCodeFor([o('stopped')]),
      exitCodeFor([o('stopped'), o('refused')]),
      exitCodeFor([o('refused'), o('invalid')]),
      exitCodeFor([o('failed')]),
      exitCodeFor([], [{ status: 'failed' }]),
    ]).toEqual([0, 3, 1, 4, 4, 4]);
  });
});
