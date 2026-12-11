import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The one scheduled workflow (issue #58, item scheduled-update-workflow). Read as text with the whole-line comments stripped, as
// test/pages-workflow.test.ts reads the deploy, so a comment cannot satisfy a rule. The station inventory assertions moved here from
// test/data/inventory-diff.test.ts when .github/workflows/inventory.yml was folded into this workflow.

const repo = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(repo, rel), 'utf8');
const code = (text: string) =>
  text
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('#'))
    .join('\n');

const raw = read('.github/workflows/update.yml');
const update = code(raw);
const pages = code(read('.github/workflows/pages.yml'));
const lines = update.split('\n');
const at = (s: string) => update.indexOf(s);

const weekly = update.slice(at('\n  weekly:'), at('\n  quarterly:'));
const quarterly = update.slice(at('\n  quarterly:'));

/** Every `- name:` or `- uses:` step of a job, as its text. */
const stepsOf = (job: string) => job.split(/\n(?=\s{6}- )/).slice(1);
const stepNamed = (job: string, name: string) => stepsOf(job).find((s) => s.includes(name)) ?? '';

/** The cache blocks of a workflow: each `actions/cache/<kind>` step's path list, key and restore-keys, as exact lines. */
function cacheBlocks(text: string) {
  return stepsOf(text)
    .filter((s) => /uses: actions\/cache\/(restore|save)@/.test(s))
    .map((s) => {
      const kind = /actions\/cache\/(restore|save)@/.exec(s)?.[1] ?? '';
      const ls = s.split('\n');
      const listAfter = (head: RegExp) => {
        const i = ls.findIndex((l) => head.test(l));
        if (i < 0) return null;
        const indent = (ls[i]?.length ?? 0) - (ls[i]?.trimStart().length ?? 0);
        const out: string[] = [];
        for (const l of ls.slice(i + 1)) {
          if (l.trim() === '' || l.length - l.trimStart().length <= indent) break;
          out.push(l.trim());
        }
        return out;
      };
      return {
        kind,
        paths: listAfter(/^\s*path: \|\s*$/),
        key: ls.find((l) => /^\s*key: /.test(l))?.trim() ?? null,
        restoreKeys: listAfter(/^\s*restore-keys: \|\s*$/),
      };
    });
}

const headPages = code(execFileSync('git', ['show', 'HEAD:.github/workflows/pages.yml'], { cwd: repo, encoding: 'utf8' }));
const headRestore = cacheBlocks(headPages).find((b) => b.kind === 'restore');

// The list as it stood on 2026-11-30, the day an edit to it dropped every cache. A second, fixed copy, because HEAD moves when this lands (and the
// save step left pages.yml then, so only the restore of HEAD is compared).
const LIST_OF_2026_11_30 = [
  'data/cache/',
  'data/raw/parcels-inputs.json',
  'data/raw/rental-licences-inputs.json',
  'data/raw/inspections-inputs.json',
  'data/raw/demolition-permits-inputs.json',
  'data/raw/tax-forfeit-inputs.json',
  'data/raw/liquor-licences-inputs.json',
  'data/raw/places-inputs.json',
  'public/property/parcels.json',
  'public/property/parcels-table.json',
  'public/property/building-parcels.bin',
  'public/property/changes.json',
  'public/property/premises.json',
];

describe('the property cache: one path list, one key, in every workflow', () => {
  const all = [...cacheBlocks(update).map((b) => ({ ...b, file: 'update.yml' })), ...cacheBlocks(pages).map((b) => ({ ...b, file: 'pages.yml' }))];

  it('has one restore and one save in update.yml, and a restore only in pages.yml', () => {
    expect(all.map((b) => `${b.file} ${b.kind}`)).toEqual(['update.yml restore', 'update.yml save', 'pages.yml restore']);
  });

  it('uses a path list byte-identical to the list at HEAD, and to the list of 2026-11-30, in every block', () => {
    expect(headRestore?.paths).toEqual(LIST_OF_2026_11_30);
    expect(all.filter((b) => JSON.stringify(b.paths) !== JSON.stringify(headRestore?.paths)).map((b) => `${b.file} ${b.kind}`)).toEqual([]);
  });

  it('keeps the restore key, the restore prefix and the save key of HEAD', () => {
    for (const b of all.filter((x) => x.kind === 'restore')) {
      expect(b.key).toBe(headRestore?.key);
      expect(b.restoreKeys).toEqual(headRestore?.restoreKeys);
    }
    expect(headRestore?.key).toBe('key: property-records-${{ github.run_id }}');
    expect(headRestore?.restoreKeys).toEqual(['property-records-']);
    expect(all.find((b) => b.kind === 'save')?.key).toBe('key: property-records-${{ github.run_id }}-${{ github.run_attempt }}');
  });

  it('restores before the refresh and saves after it, whatever the refresh did', () => {
    expect(at('npm run refresh:property')).toBeGreaterThan(at('actions/cache/restore'));
    expect(at('actions/cache/save')).toBeGreaterThan(at('npm run refresh:property'));
    expect(stepNamed(weekly, 'Save the property cache')).toMatch(/if: \$\{\{ always\(\)/);
  });
});

describe('.github/workflows/update.yml: triggers and the job', () => {
  it('runs on one daily schedule at the minute the deploy used, and on demand with the class, only and force inputs', () => {
    const crons = [...update.matchAll(/cron:\s*'([^']*)'/g)].map((m) => m[1]);
    expect(crons).toEqual(['43 6 * * *']);
    expect(update).toMatch(/^\s*workflow_dispatch:\s*\n\s+inputs:/m);
    expect(update).toMatch(/\n\s+class:\n[^]*?default: weekly\n/);
    expect(update).toMatch(/\n\s+only:\n/);
    expect(update).toMatch(/\n\s+force:\n\s+description: [^\n]*\n\s+type: boolean\n\s+default: false\n/);
  });

  it('takes contents and actions write, its own concurrency group without cancelling, and runs on main only', () => {
    expect(update).toMatch(/^permissions:\s*\n\s+contents: write\s*\n\s+actions: write\s*\n/m);
    expect(update).not.toMatch(/\bpages: write|id-token/);
    expect(update).toMatch(/concurrency:\s*\n\s+group: update-data\s*\n\s+cancel-in-progress: false\s*\n/);
    expect(weekly).toMatch(/if: github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'schedule' \|\| inputs\.class == 'weekly'\)/);
    expect(quarterly).toMatch(/if: github\.ref == 'refs\/heads\/main' && github\.event_name == 'workflow_dispatch' && inputs\.class == 'quarterly'/);
  });

  it('gives the weekly job room for a cold refresh', () => {
    expect(Number(/timeout-minutes:\s*(\d+)/.exec(weekly)?.[1])).toBeGreaterThanOrEqual(30);
  });

  it('never lets a failure pass silently and never force-pushes', () => {
    expect(update).not.toMatch(/continue-on-error/);
    expect(update).not.toMatch(/\|\|\s*true/);
    expect(update).not.toMatch(/\bset \+e\b/);
    expect(update).not.toMatch(/git push [^\n]*(-f\b|--force)/);
    expect(update).not.toMatch(/\+HEAD:|\+refs\//);
  });

  it('uses the same action and Node versions as the Pages workflow', () => {
    for (const re of [/actions\/checkout@v\d+/, /actions\/setup-node@v\d+/, /node-version: \d+/, /actions\/cache\/restore@v\d+/]) {
      expect(re.exec(update)?.[0]).toBe(re.exec(pages)?.[0]);
    }
  });

  it('says at the top that the quarterly mode commits nothing, for a person to review', () => {
    const head = raw.slice(0, raw.indexOf('\non:'));
    expect(head).toMatch(/#[^\n]*QUARTERLY/);
    expect(head).toMatch(/does NOT commit or push/);
  });
});

describe('.github/workflows/update.yml: the property refresh (moved unchanged from the deploy)', () => {
  const step = stepNamed(weekly, 'Refresh the property records');

  it('runs the refresh with the date from the workflow shell, bounded, logged through tee, tested with if and else', () => {
    expect(step).toMatch(/timeout --kill-after=60 20m npm run refresh:property -- --date "\$\(date -u \+%F\)"[^\n]*\| tee "\$log"; then/);
    expect(step).toMatch(/set -o pipefail/);
    expect(step).toMatch(/::warning/);
    expect(step.slice(step.search(/^\s+else\s*$/m))).toMatch(/refresh failed[^]*\$GITHUB_STEP_SUMMARY/i);
  });
});

describe('.github/workflows/update.yml: the station inventory', () => {
  const capture = stepNamed(weekly, 'Update the station inventory');
  const diff = stepNamed(weekly, 'Decide whether the inventory file changed');
  const commit = stepNamed(weekly, 'Commit the inventory');

  it('goes through the updater freshness decision with the date, and forces only on a run started by hand with force', () => {
    expect(capture).toMatch(/npm run update -- --date "\$\(date -u \+%F\)" --only station-inventory --no-bake \$INVENTORY_FLAGS 2>&1 \| tee "\$RUNNER_TEMP\/inventory-update\.log"/);
    expect(capture).toMatch(/INVENTORY_FLAGS: \$\{\{ inputs\.force && '--force' \|\| '' \}\}/);
    expect(update).not.toMatch(/capture-inventory\.mjs/);
    expect(update).not.toMatch(/station-inventory[^\n]*--force|--force[^\n]*station-inventory/);
  });

  it('records the exit status of the updater and fails the step on 1, 3 or 4, so nothing is committed', () => {
    expect(capture).toMatch(/set -o pipefail/);
    expect(capture).toMatch(/echo "status=\$status" >> "\$GITHUB_OUTPUT"/);
    expect(capture).toMatch(/exit "\$status"/);
  });

  it('runs no second guard: the registry guard of the updater already accepted or refused the change', () => {
    expect(update).not.toMatch(/check-inventory-change/);
  });

  it('tells apart no change, a capture date that moved on, and a real change', () => {
    expect(diff).toMatch(/if git diff --quiet -- src\/data\/inventory\.json; then/);
    expect(diff).toMatch(/elif git diff --quiet -I'"capturedOn"' -- src\/data\/inventory\.json; then/);
    expect(diff).toMatch(/changed=false[^]*changed=true[^]*real=false[^]*changed=true[^]*real=true/);
  });

  it('tests a real change before it commits, and commits a moved capture date too, so the 7 day interval starts again', () => {
    expect(stepNamed(weekly, 'Test with the new inventory')).toMatch(/\n\s+if: steps\.diff\.outputs\.real == 'true'\n/);
    expect(commit).toMatch(/\n\s+if: steps\.diff\.outputs\.changed == 'true'\n/);
    expect(commit).toMatch(/Refresh station inventory: /);
    expect(commit).toMatch(/inventory-update\.log/);
  });

  it('rebuilds the generated dataset index after a changed inventory, before the tests, so the staleness gate sees both files', () => {
    const datasets = stepNamed(weekly, 'Rebuild the dataset index');
    expect(datasets).toMatch(/\n\s+if: steps\.diff\.outputs\.changed == 'true'\n/);
    expect(datasets).toMatch(/run: npm run build:datasets\n/);
    const w = (s: string) => weekly.indexOf(s);
    expect(w('npm run build:datasets')).toBeGreaterThan(w('--only station-inventory'));
    expect(w('npm test')).toBeGreaterThan(w('npm run build:datasets'));
  });

  it('stages only src/data/inventory.json and docs/datasets.md, by explicit path, and never force-pushes', () => {
    const adds = lines.filter((l) => /\bgit add\b/.test(l));
    expect(adds).toHaveLength(1);
    expect(adds[0]?.trim()).toBe('git add -- src/data/inventory.json docs/datasets.md');
    expect(update).not.toMatch(/git add (-A|--all|\.|-u|--update)(\s|$)/);
    expect(update).not.toMatch(/git commit [^\n]*(-a\b|--all)/);
    expect(update).toMatch(/git commit -F "\$RUNNER_TEMP\/inventory-message\.txt" -- src\/data\/inventory\.json docs\/datasets\.md\n/);
  });

  it('updates, tests, commits and pushes in that order, before the deploy starts', () => {
    const w = (s: string) => weekly.indexOf(s);
    expect(w('npm test')).toBeGreaterThan(w('--only station-inventory'));
    expect(w('git commit')).toBeGreaterThan(w('npm test'));
    expect(w('git push origin HEAD:main')).toBeGreaterThan(w('git commit'));
    expect(w('gh workflow run pages.yml --ref main')).toBeGreaterThan(w('git push'));
  });

  it('runs the inventory before the cache restore, so its tests and commit never see the restored manifests', () => {
    expect(at('actions/cache/restore')).toBeGreaterThan(at('git push origin HEAD:main'));
  });

  it('names a refused, stopped or failed inventory in the summary, keeps the property steps running, and ends the job failed', () => {
    const report = stepNamed(weekly, 'Report a station inventory that was not committed');
    expect(report).toMatch(/::warning[^\n]*station-inventory/);
    expect(report).toMatch(/STATUS: \$\{\{ steps\.capture\.outputs\.status \}\}/);
    for (const name of ['Restore the property cache', 'Refresh the property records', 'Decide whether the deploy is needed', 'Start the Pages workflow']) {
      expect(stepNamed(weekly, name)).toMatch(/if: \$\{\{ (!cancelled\(\)|always\(\))/);
    }
    expect(stepNamed(weekly, 'Fail the run when the station inventory was not committed')).toMatch(/exit 1/);
  });

  it('every git commit and git push sits in a step whose condition is a changed inventory file', () => {
    const offenders = stepsOf(update).filter((st) => /\bgit (commit|push)\b/.test(st) && !/\n\s+if: steps\.diff\.outputs\.changed == 'true'\n/.test(st));
    expect(offenders).toEqual([]);
  });
});

describe('.github/workflows/update.yml: starting the deploy', () => {
  const decide = stepNamed(weekly, 'Decide whether the deploy is needed');
  const start = stepNamed(weekly, 'Start the Pages workflow');

  it('starts the deploy with gh workflow run pages.yml, only when the decision says so', () => {
    expect(start).toMatch(/run: gh workflow run pages\.yml --ref main/);
    expect(start).toMatch(/if: \$\{\{ !cancelled\(\) && steps\.deploy\.outputs\.needed == 'true' \}\}/);
    expect(start).toMatch(/GH_TOKEN: \$\{\{ github\.token \}\}/);
  });

  it('decides from three facts: the baked property files changed, a real inventory change was committed, or a person started the run', () => {
    expect(decide).toMatch(/PROPERTY_CHANGED: \$\{\{ steps\.property\.outputs\.changed \}\}/);
    expect(decide).toMatch(/INVENTORY_COMMITTED: \$\{\{ steps\.commit\.outcome \}\}/);
    expect(decide).toMatch(/EVENT: \$\{\{ github\.event_name \}\}/);
    expect(decide).toMatch(/INVENTORY_REAL: \$\{\{ steps\.diff\.outputs\.real \}\}/);
    expect(decide).toMatch(
      /if \[ "\$PROPERTY_CHANGED" = "true" \] \|\| \{ \[ "\$INVENTORY_COMMITTED" = "success" \] && \[ "\$INVENTORY_REAL" = "true" \]; \} \|\| \[ "\$EVENT" = "workflow_dispatch" \]; then/,
    );
    expect(decide).toMatch(/echo "needed=true" >> "\$GITHUB_OUTPUT"[^]*else[^]*echo "needed=false" >> "\$GITHUB_OUTPUT"/);
  });

  it('fingerprints the baked files before the refresh and compares after it', () => {
    expect(at('property-before.txt')).toBeLessThan(at('npm run refresh:property'));
    expect(stepNamed(weekly, 'Decide whether the property records changed')).toMatch(/cmp -s "\$RUNNER_TEMP\/property-before\.txt" "\$RUNNER_TEMP\/property-after\.txt"/);
    expect(at('gh workflow run pages.yml')).toBeGreaterThan(at('actions/cache/save'));
  });
});

describe('.github/workflows/update.yml: the quarterly mode commits nothing', () => {
  it('has no git add, commit or push, no cache save and no deploy, and reads with contents read only', () => {
    expect(quarterly).not.toMatch(/\bgit (add|commit|push|stash|checkout|reset)\b/);
    expect(quarterly).not.toMatch(/actions\/cache\/save|gh workflow run/);
    expect(quarterly).toMatch(/permissions:\s*\n\s+contents: read\s*\n/);
  });

  it('runs the updater for the quarterly class with the date, uploads the report and lists the changed files', () => {
    expect(quarterly).toMatch(/npm run update -- --date "\$\(date -u \+%F\)" --class quarterly/);
    expect(quarterly).toMatch(/uses: actions\/upload-artifact@v\d+[^]*path: reports\/update\//);
    expect(quarterly).toMatch(/git status --short --/);
  });
});
