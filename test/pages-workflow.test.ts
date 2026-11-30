import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The deploy builds the property layer's data (decision of 2026-11-30: publish all, data live). The workflow is read as text with the whole-line
// comments stripped, the way test/data/inventory-diff.test.ts reads the inventory workflow, so a comment cannot satisfy a rule.

const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');
const code = (text: string) =>
  text
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('#'))
    .join('\n');

const pages = code(read('.github/workflows/pages.yml'));
const inventory = code(read('.github/workflows/inventory.yml'));
const at = (s: string) => pages.indexOf(s);

const MANIFESTS = [
  'data/raw/parcels-inputs.json',
  'data/raw/rental-licences-inputs.json',
  'data/raw/inspections-inputs.json',
  'data/raw/demolition-permits-inputs.json',
  'data/raw/tax-forfeit-inputs.json',
  'data/raw/liquor-licences-inputs.json',
  'data/raw/places-inputs.json',
];
const BAKED = ['public/property/parcels.json', 'public/property/parcels-table.json', 'public/property/building-parcels.bin', 'public/property/changes.json', 'public/property/premises.json'];

describe('.github/workflows/pages.yml: the refresh step', () => {
  it('runs the property refresh with the date from the workflow shell, so the script reads no clock', () => {
    expect(pages).toMatch(/npm run refresh:property -- --date "\$\(date -u \+%F\)"/);
  });

  it('runs after the tests and before the site build', () => {
    expect(at('npm run refresh:property')).toBeGreaterThan(at('npm test'));
    expect(at('npm run build')).toBeGreaterThan(at('npm run refresh:property'));
  });

  it('tests the refresh result with an explicit if and else, never with continue-on-error or a swallowed exit', () => {
    expect(pages).not.toMatch(/continue-on-error/);
    expect(pages).not.toMatch(/\|\|\s*true/);
    expect(pages).not.toMatch(/\bset \+e\b/);
    expect(pages).toMatch(/if [^\n]*npm run refresh:property[^\n]*; then/);
    expect(pages).toMatch(/^\s+else\s*$/m);
  });

  it('shows the whole refresh output in the job log, and writes a warning and a summary line when the refresh fails', () => {
    expect(pages).toMatch(/npm run refresh:property[^\n]*\|\s*tee "\$log"/);
    expect(pages).toMatch(/set -o pipefail/);
    expect(pages).toMatch(/::warning/);
    const elseAt = pages.search(/^\s+else\s*$/m);
    const failure = pages.slice(elseAt);
    expect(failure).toContain('$GITHUB_STEP_SUMMARY');
    expect(failure).toMatch(/refresh failed/i);
  });

  it('bounds the refresh with its own deadline, so a hung publisher fails the refresh and not the whole deploy', () => {
    expect(pages).toMatch(/timeout [^\n]*npm run refresh:property/);
  });

  it('says in a comment that a deploy makes at most one refresh and most make no request', () => {
    const raw = read('.github/workflows/pages.yml');
    expect(raw).toMatch(/#[^\n]*no request/i);
  });
});

describe('.github/workflows/pages.yml: the property cache', () => {
  const restore = pages.slice(at('actions/cache/restore'), at('actions/cache/restore') + 1200);
  const save = pages.slice(at('actions/cache/save'), at('actions/cache/save') + 1200);

  it('restores the cache before the refresh and saves it after, with the actions/cache restore and save actions', () => {
    expect(pages).toMatch(/uses: actions\/cache\/restore@v\d+/);
    expect(pages).toMatch(/uses: actions\/cache\/save@v\d+/);
  });

  it('keeps data/cache, the seven source manifests and the baked files (premises.json included), in both the restore and the save', () => {
    for (const block of [restore, save]) {
      expect(block).toContain('data/cache/');
      for (const f of [...MANIFESTS, ...BAKED]) expect(block).toContain(f);
    }
  });

  it('uses a key that changes on every run and a restore prefix, so the newest cache comes back and a new one is saved', () => {
    expect(restore).toMatch(/key: property-records-\$\{\{ github\.run_id \}\}/);
    expect(restore).toMatch(/restore-keys: \|\s*\n\s+property-records-\s*\n/);
    expect(save).toMatch(/key: property-records-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
  });

  it('restores before the refresh and saves after it, both before the site build', () => {
    expect(at('actions/cache/restore')).toBeGreaterThan(at('npm test'));
    expect(at('npm run refresh:property')).toBeGreaterThan(at('actions/cache/restore'));
    expect(at('actions/cache/save')).toBeGreaterThan(at('npm run refresh:property'));
    expect(at('npm run build')).toBeGreaterThan(at('actions/cache/save'));
  });
});

describe('.github/workflows/pages.yml: the rest of the deploy', () => {
  it('lists the built property files by size into the job summary, after the build and before the upload', () => {
    expect(at('dist/property')).toBeGreaterThan(at('npm run build'));
    expect(at('uses: actions/upload-pages-artifact')).toBeGreaterThan(at('dist/property'));
    expect(pages).toMatch(/for f in dist\/property\/\*; do/);
    expect(pages).toMatch(/wc -c < "\$f"/);
    expect(pages).not.toMatch(/\bcat dist\/property|\bhead [^\n]*dist\/property|\bgrep [^\n]*dist\/property/);
  });

  it('runs on a schedule with an off-peak minute that is not the inventory workflow minute, as well as on push and on demand', () => {
    expect(pages).toMatch(/^\s*schedule:/m);
    expect(pages).toMatch(/^\s*workflow_dispatch:/m);
    expect(pages).toMatch(/^\s*push:/m);
    const cron = /cron:\s*'(\d+) (\d+) [^']*'/.exec(pages);
    expect(cron).not.toBeNull();
    expect(cron?.[1]).not.toBe('0');
    const inventoryCron = /cron:\s*'(\d+) (\d+) [^']*'/.exec(inventory);
    expect(`${cron?.[1]} ${cron?.[2]}`).not.toBe(`${inventoryCron?.[1]} ${inventoryCron?.[2]}`);
  });

  it('refreshes often enough for the 7 day rule: the cache counts as fresh through its seventh day, so a weekly run would refresh every second week', () => {
    // the cron's day-of-week field is every day: `* * *` after the hour
    expect(/cron:\s*'\d+ \d+ \* \* \*'/.test(pages)).toBe(true);
  });

  it('gives the job room for a full cold refresh', () => {
    const minutes = /timeout-minutes:\s*(\d+)/.exec(pages);
    expect(minutes).not.toBeNull();
    expect(Number(minutes?.[1])).toBeGreaterThanOrEqual(25);
  });

  it('never stages, commits or pushes anything, and keeps the read-only contents permission', () => {
    expect(pages).not.toMatch(/\bgit (add|commit|push|stash|checkout|reset)\b/);
    expect(pages).toMatch(/permissions:\s*\n\s+contents: read\s*\n/);
  });

  it('lints and checks the format right after the install, before the tests and so before the build', () => {
    expect(at('npm run lint')).toBeGreaterThan(at('npm ci'));
    expect(at('npm run format:check')).toBeGreaterThan(at('npm run lint'));
    expect(at('npm test')).toBeGreaterThan(at('npm run format:check'));
    expect(at('npm run build')).toBeGreaterThan(at('npm run format:check'));
  });

  it('keeps the existing build steps, in order, ahead of the deploy job', () => {
    for (const s of ['npm ci', 'npm test', 'npm run build', 'actions/configure-pages', 'actions/upload-pages-artifact', 'actions/deploy-pages']) expect(pages).toContain(s);
    expect(at('actions/deploy-pages')).toBeGreaterThan(at('actions/upload-pages-artifact'));
    expect(pages).toMatch(/deploy:\s*\n\s+needs: build/);
  });
});

describe('.gitignore: the records never enter git', () => {
  const ignore = read('.gitignore')
    .split('\n')
    .map((l) => l.trim());

  it('ignores the raw captures and every baked file that carries the records', () => {
    expect(ignore).toContain('data/cache/');
    for (const f of BAKED) expect(ignore).toContain(f);
  });
});
