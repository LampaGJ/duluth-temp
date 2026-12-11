import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadRegistry, parseRegistry, registryValue, sourceByKey } from '../scripts/lib/update/index.mjs';
import { buildReport, summaryText } from '../scripts/lib/update/report.mjs';
import { onOrAfterInventory } from './helpers/run-date';

// The two sources that must never be refreshed by a routine run (issue #58, item migrate-heavy-sources): the NAIP aerial photo, which can be re-flown, and the
// lidar canopy, which is hundreds of megabytes through an external tool. Each carries its reason, the exact command and what to check afterwards; the update
// command runs one only for `--only <key> --force`, and lists them as manual sources. `--plan` makes no request.

const repo = join(__dirname, '..');
const registry = loadRegistry();
const MANUAL = ['canopy-lidar', 'imagery-naip'];
const RUN_DATE = onOrAfterInventory('2026-11-30');

function update(args: string[]) {
  const run = spawnSync(process.execPath, ['scripts/update.mjs', '--date', RUN_DATE, ...args], { cwd: repo, encoding: 'utf8' });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

describe('the manual sources in the registry', () => {
  it('are exactly the imagery and the canopy, each with a reason, the command a maintainer runs and what to check afterwards', () => {
    expect(registry.sources.filter((s) => s.manual).map((s) => s.key)).toEqual(MANUAL);
    for (const key of MANUAL) {
      const m = sourceByKey(registry, key).manual;
      expect(m?.reason.length).toBeGreaterThan(80);
      expect(m?.check.length).toBeGreaterThan(80);
      expect(m?.command).toMatch(/^npm run build:(imagery|canopy) -- --date YYYY-MM-DD/);
      expect(sourceByKey(registry, key).cadence).toBe('manual');
    }
    expect(sourceByKey(registry, 'imagery-naip').manual?.reason).toMatch(/re-flown|mosaic/i);
    expect(sourceByKey(registry, 'canopy-lidar').manual?.reason).toMatch(/pdal|external tool/i);
  });

  it('cannot be declared on a source whose cadence is not manual', () => {
    const value = registryValue();
    const sources = value.sources as { cadence: string }[];
    const routine = sources.find((s) => s.cadence !== 'manual');
    const withManual = sources.map((s) => (s === routine ? { ...s, manual: { reason: 'r', command: 'c', check: 'k' } } : s));
    expect(() => parseRegistry({ ...value, sources: withManual })).toThrow(/only a source with the manual cadence carries a manual run/);
  });
});

describe('the update command and the manual sources', () => {
  it('does not run them for --force alone: it lists them as manual sources with the reason and the exact command', () => {
    const { status, out } = update(['--force', '--plan']);
    expect(status).toBe(0);
    expect(out).toContain('manual sources');
    for (const key of MANUAL) {
      expect(out).toMatch(new RegExp(`refused: ${key} is a manual source`));
      expect(out).not.toMatch(new RegExp(`delegated .*${key}`));
    }
    expect(out).toContain(`node scripts/update.mjs --date YYYY-MM-DD --only imagery-naip --force`);
    expect(out).not.toMatch(/node scripts\/build-(imagery|canopy)\.mjs/);
  });

  it('prints the reason, the command, the check and the addresses a manual run would fetch, for --only without --force, and runs nothing', () => {
    const { status, out } = update(['--only', 'imagery-naip', '--plan']);
    expect(status).toBe(0);
    expect(out).toContain('manual sources');
    expect(out).toMatch(/imagery-naip: .*re-flown|mosaic/i);
    expect(out).toContain('npm run build:imagery -- --date YYYY-MM-DD');
    expect(out).toMatch(/check afterwards: /);
    expect(out).toMatch(/GET https:\/\/imagery\.nationalmap\.gov\/arcgis\/rest\/services\/USGSNAIPPlus\/ImageServer\/exportImage\?bbox=/);
    expect(out).not.toMatch(/delegated imagery-naip/);
  });

  it('plans a named and forced manual source as its bake script with the date and without --update, so a changed answer still stops the bake', () => {
    const { status, out } = update(['--only', 'canopy-lidar', '--force', '--plan']);
    expect(status).toBe(0);
    // The step line is exactly the script and the date: no `--update` (the reason text may say when a maintainer adds it by hand).
    expect(out.split('\n').filter((l) => l.includes('delegated canopy-lidar'))).toEqual([`  delegated canopy-lidar: node scripts/build-canopy.mjs --date ${RUN_DATE}`]);
    expect(out).toContain('manual sources');
  });

  it('lists them in the report of a run', () => {
    const report = buildReport({
      runKey: 'k',
      date: '2026-11-30',
      selection: {},
      sources: [],
      bakes: [],
      generators: [],
      exitCode: 0,
      manualSources: MANUAL.map((key) => ({ key, ...(sourceByKey(registry, key).manual as NonNullable<ReturnType<typeof sourceByKey>['manual']>), named: false })),
    });
    expect(report.manualSources.map((m) => m.key)).toEqual(MANUAL);
    const text = summaryText(report);
    expect(text).toContain('manual sources (never run by a routine refresh):');
    expect(text).toContain('- imagery-naip: ');
    expect(text).toContain('- canopy-lidar: ');
  });

  it('keeps a report without manual sources as it was', () => {
    const report = buildReport({ runKey: 'k', date: '2026-11-30', selection: {}, sources: [], bakes: [], generators: [], exitCode: 0 });
    expect(report.manualSources).toEqual([]);
    expect(summaryText(report)).not.toContain('manual sources');
  });
});
