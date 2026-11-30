import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The deploy publishes the property layer's data (decision of 2026-11-30: publish all, data live) from the cache the update workflow saves
// (test/update-workflow.test.ts). The workflow is read as text with the whole-line comments stripped, so a comment cannot satisfy a rule.

const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');
const code = (text: string) =>
  text
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('#'))
    .join('\n');

const pages = code(read('.github/workflows/pages.yml'));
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

describe('.github/workflows/pages.yml: the deploy restores the property cache and never refreshes it', () => {
  const restore = pages.slice(at('actions/cache/restore'), at('actions/cache/restore') + 1200);

  it('has no refresh step, no cache save and no request of its own', () => {
    expect(pages).not.toMatch(/refresh:property|scripts\/update\.mjs|npm run update|capture-/);
    expect(pages).not.toMatch(/actions\/cache\/save|actions\/cache@/);
    expect(pages).toMatch(/uses: actions\/cache\/restore@v\d+/);
  });

  it('keeps data/cache, the seven source manifests and the baked files (premises.json included) in the restore', () => {
    expect(restore).toContain('data/cache/');
    expect([...MANIFESTS, ...BAKED].filter((f) => !restore.includes(f))).toEqual([]);
  });

  it('uses the key that changes on every run and the restore prefix, so the newest cache comes back', () => {
    expect(restore).toMatch(/key: property-records-\$\{\{ github\.run_id \}\}/);
    expect(restore).toMatch(/restore-keys: \|\s*\n\s+property-records-\s*\n/);
  });

  it('restores after the tests and before the site build', () => {
    expect(at('actions/cache/restore')).toBeGreaterThan(at('npm test'));
    expect(at('npm run build')).toBeGreaterThan(at('actions/cache/restore'));
  });

  it('goes on without a cache, and says in the summary that the records are absent until the next update run', () => {
    const missing = pages.slice(at("steps.cache.outputs.cache-matched-key == ''"), at('npm run build'));
    expect(missing).toMatch(/::warning/);
    expect(missing).toMatch(/\$GITHUB_STEP_SUMMARY/);
    expect(missing).toMatch(/absent until the next run of the update workflow/);
    expect(pages).not.toMatch(/continue-on-error/);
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

  it('runs on push and on demand, and has no schedule (the update workflow owns the schedule and starts this deploy)', () => {
    expect(pages).not.toMatch(/^\s*schedule:/m);
    expect(pages).not.toMatch(/cron:/);
    expect(pages).toMatch(/^\s*workflow_dispatch:/m);
    expect(pages).toMatch(/^\s*push:\s*\n\s+branches: \[main\]/m);
  });

  it('keeps its concurrency group', () => {
    expect(pages).toMatch(/concurrency:\s*\n\s+group: pages\s*\n/);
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
