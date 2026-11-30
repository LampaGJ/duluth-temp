import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { format, resolveConfig } from 'prettier';
import { describe, expect, it } from 'vitest';
import { LIVE_CONFIG } from '../src/data/liveConfig.generated';
import { GENERATED_PATH, liveConfigValue, renderLiveConfig } from '../scripts/lib/live-config.mjs';
import { LIVE_LIMITS, LIVE_SOURCES } from '../scripts/lib/update/registry-live.mjs';
import { HOSTS } from '../scripts/lib/update/hosts.mjs';
import { loadRegistry } from '../scripts/lib/update/index.mjs';
import { GRID_COLS, GRID_ROWS } from '../src/data/openMeteo';
import { OUTER_GRID_COLS, OUTER_GRID_ROWS, OUTER_GRID_POINTS, OUTER_URL_LIMIT } from '../src/data/outerModel';
import { MODEL_GRID_POINTS } from '../src/data/schemas';
import { REQUEST_TIMEOUT_MS } from '../src/data/http';
import { AMBIENT_OUTER_EVERY_MS } from '../src/data/snapshot';
import {
  BUDGET_WINDOW_MS,
  MODEL_EVERY_MS,
  MODEL_POINT_CAP,
  OUTER_FIELD_EVERY_MS,
  OUTER_FIELD_RETRY_MS,
  PRIORITY_POINT_CAP,
  PROVIDER_DAILY_POINTS,
  PROVIDER_HOURLY_POINTS,
  SNAPSHOT_EVERY_MS,
} from '../src/ui/refresh';

// The browser's refresh timing, timeouts and point budget come from a module generated out of the registry's live entries (issue #58, item
// now-data-through-registry). The page never imports the registry; this file is what keeps the two from drifting. No network.

const root = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const live = (key: string) => {
  const s = LIVE_SOURCES.find((x) => x.key === key) as { key: string; budget: number; request: { everyMs: number | null; timeoutMs: number; points: number | null } } | undefined;
  if (!s) throw new Error(`no live source ${key}`);
  return s;
};
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

describe('the generated browser module', () => {
  it('is exactly what the generator writes from the registry (a stale module fails here)', () => {
    expect(read(GENERATED_PATH)).toBe(renderLiveConfig(LIVE_SOURCES, LIVE_LIMITS));
  });

  it('is already formatted, so `npm run format` never rewrites it', async () => {
    const text = read(GENERATED_PATH);
    const options = (await resolveConfig(join(root, GENERATED_PATH))) ?? {};
    expect(await format(text, { ...options, filepath: join(root, GENERATED_PATH) })).toBe(text);
  });

  it('says how to regenerate it, and imports nothing (the page must not pull in script code)', () => {
    const text = read(GENERATED_PATH);
    expect(text).toMatch(/npm run build:live-config/);
    expect(text).not.toMatch(/^import /m);
  });

  it('holds every live feed of the registry with its cadence, timeout and budget', () => {
    expect(Object.keys(LIVE_CONFIG.feeds).sort()).toEqual(LIVE_SOURCES.map((s) => s.key as string).sort());
    const wrong = LIVE_SOURCES.filter((s) => {
      const f = (LIVE_CONFIG.feeds as Record<string, { key: string; everyMs: number | null; timeoutMs: number; budget: number; points: number | null }>)[s.key as string];
      const e = live(s.key as string);
      return !f || f.key !== s.key || f.everyMs !== e.request.everyMs || f.timeoutMs !== e.request.timeoutMs || f.budget !== e.budget || f.points !== e.request.points;
    });
    expect(wrong.map((s) => s.key)).toEqual([]);
  });

  it('is imported by no script-side code and imports no script code: no file of src/ names scripts/ or the registry', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(rel);
        else if (/\.(ts|js)$/.test(entry.name)) files.push(rel);
      }
    };
    walk('src');
    const hits = files.filter((f) => /from '[^']*(?:scripts\/|registry)[^']*'/.test(read(f)));
    expect(hits).toEqual([]);
  });
});

describe('every constant the page reads equals the registry value it comes from', () => {
  it('the timers: station feeds, model grid, outer grid, outer retry and the outer Ambient box', () => {
    for (const key of ['weather-nws', 'weather-iem', 'weather-ambient', 'weather-coops', 'weather-usgs']) expect(live(key).request.everyMs).toBe(SNAPSHOT_EVERY_MS);
    expect(live('openmeteo-grid').request.everyMs).toBe(MODEL_EVERY_MS);
    expect(live('openmeteo-outer').request.everyMs).toBe(OUTER_FIELD_EVERY_MS);
    expect(OUTER_FIELD_RETRY_MS).toBe(LIVE_LIMITS.openMeteo.outerRetryMs);
    expect(AMBIENT_OUTER_EVERY_MS).toBe(LIVE_LIMITS.ambientOuterEveryMs);
  });

  it('the request timeout is the timeout of every feed the page reads through fetchJson', () => {
    expect(LIVE_SOURCES.filter((s) => live(s.key as string).request.timeoutMs !== REQUEST_TIMEOUT_MS).map((s) => s.key)).toEqual([]);
  });

  it('the point budget: the provider limits, the window and the two caps', () => {
    expect(PROVIDER_DAILY_POINTS).toBe(LIVE_LIMITS.openMeteo.dailyPointLimit);
    expect(PROVIDER_HOURLY_POINTS).toBe(LIVE_LIMITS.openMeteo.hourlyPointLimit);
    expect(BUDGET_WINDOW_MS).toBe(LIVE_LIMITS.openMeteo.windowMs);
    expect(MODEL_POINT_CAP).toBe(LIVE_LIMITS.openMeteo.modelPointCap);
    expect(PRIORITY_POINT_CAP).toBe(LIVE_LIMITS.openMeteo.priorityPointCap);
    expect(OUTER_URL_LIMIT).toBe(LIVE_LIMITS.openMeteo.outerUrlLimit);
  });

  it('the grid sizes: columns, rows and the point counts of both grids, and the points each feed asks', () => {
    expect([GRID_COLS, GRID_ROWS]).toEqual([LIVE_LIMITS.openMeteo.modelGrid.cols, LIVE_LIMITS.openMeteo.modelGrid.rows]);
    expect([OUTER_GRID_COLS, OUTER_GRID_ROWS]).toEqual([LIVE_LIMITS.openMeteo.outerGrid.cols, LIVE_LIMITS.openMeteo.outerGrid.rows]);
    expect(MODEL_GRID_POINTS).toBe(live('openmeteo-grid').request.points);
    expect(OUTER_GRID_POINTS).toBe(live('openmeteo-outer').request.points);
    expect(live('openmeteo-grid').budget).toBe(MODEL_GRID_POINTS);
    expect(live('openmeteo-outer').budget).toBe(OUTER_GRID_POINTS);
  });

  it('the Open-Meteo host budget of the hosts table is the model layer cap', () => {
    expect(HOSTS['open-meteo']?.budgetPerRun).toBe(MODEL_POINT_CAP);
    expect(loadRegistry().hosts['open-meteo']?.budgetPerRun).toBe(MODEL_POINT_CAP);
  });

  it('the values the page used before this change are unchanged', () => {
    expect([
      SNAPSHOT_EVERY_MS,
      MODEL_EVERY_MS,
      OUTER_FIELD_EVERY_MS,
      OUTER_FIELD_RETRY_MS,
      AMBIENT_OUTER_EVERY_MS,
      REQUEST_TIMEOUT_MS,
      BUDGET_WINDOW_MS,
      MODEL_POINT_CAP,
      PRIORITY_POINT_CAP,
      OUTER_URL_LIMIT,
      MODEL_GRID_POINTS,
      OUTER_GRID_POINTS,
    ]).toEqual([300_000, 3_600_000, 5_400_000, 300_000, 900_000, 20_000, 86_400_000, 9_000, 9_500, 7_500, 143, 289]);
  });
});

describe('the generator', () => {
  it('is deterministic: the same registry gives the same text twice', () => {
    expect(renderLiveConfig(LIVE_SOURCES, LIVE_LIMITS)).toBe(renderLiveConfig(clone(LIVE_SOURCES), clone(LIVE_LIMITS)));
  });

  it('refuses station feeds that disagree on cadence, because the page refreshes them on one timer', () => {
    const sources = clone(LIVE_SOURCES) as typeof LIVE_SOURCES;
    (sources.find((s) => s.key === 'weather-usgs') as unknown as { request: { everyMs: number } }).request.everyMs = 600_000;
    expect(() => liveConfigValue(sources, LIVE_LIMITS)).toThrow(/weather-usgs[\s\S]*cadence/);
  });

  it('refuses feeds that disagree on the request timeout, because the page has one', () => {
    const sources = clone(LIVE_SOURCES) as typeof LIVE_SOURCES;
    (sources.find((s) => s.key === 'weather-coops') as unknown as { request: { timeoutMs: number } }).request.timeoutMs = 5_000;
    expect(() => liveConfigValue(sources, LIVE_LIMITS)).toThrow(/weather-coops[\s\S]*timeout/);
  });

  it('refuses a grid whose points differ from its columns times rows', () => {
    const limits = clone(LIVE_LIMITS);
    limits.openMeteo.outerGrid.rows = 18;
    expect(() => liveConfigValue(LIVE_SOURCES, limits)).toThrow(/openmeteo-outer[\s\S]*289/);
  });

  it('refuses a registry with a missing live feed', () => {
    expect(() =>
      liveConfigValue(
        LIVE_SOURCES.filter((s) => s.key !== 'openmeteo-outer'),
        LIVE_LIMITS,
      ),
    ).toThrow(/openmeteo-outer/);
  });

  it('check mode exits 0 on the committed module and 1 on a stale one, and writes nothing', () => {
    const run = (args: string[]) => spawnSync(process.execPath, ['scripts/build-live-config.mjs', ...args], { cwd: root, encoding: 'utf8' });
    expect(run(['--check']).status).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'live-config-'));
    const stale = join(dir, 'stale.ts');
    writeFileSync(stale, `${read(GENERATED_PATH)}// edited by hand\n`);
    const out = run(['--check', '--out', stale]);
    expect(out.status).toBe(1);
    expect(out.stderr).toMatch(/stale|differs/);
    expect(readFileSync(stale, 'utf8')).toMatch(/edited by hand/);
  });

  it('write mode regenerates the module byte for byte', () => {
    const dir = mkdtempSync(join(tmpdir(), 'live-config-'));
    const target = join(dir, 'out.ts');
    const run = spawnSync(process.execPath, ['scripts/build-live-config.mjs', '--out', target], { cwd: root, encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect(readFileSync(target, 'utf8')).toBe(read(GENERATED_PATH));
  });
});
