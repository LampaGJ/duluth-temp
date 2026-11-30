import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ChangesJsonSchema } from '../src/property/contract';

// The demo script of issue #56 (scripts/simulate-property-change.mjs), run for real against the baked table. It needs the baked property files, so
// the whole file is skipped where the cache is absent (a clean checkout).

const root = join(__dirname, '..');
const script = join(root, 'scripts/simulate-property-change.mjs');
const present = ['public/property/parcels-table.json', 'public/property/parcels.json'].every((f) => existsSync(join(root, f)));
const scratch: string[] = [];
afterAll(() => {
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});
const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });

describe.skipIf(!present)('simulate-property-change', { timeout: 60_000 }, () => {
  it('writes a modified table and a valid changes file to the folder it is given, and its diff finds what it planted', () => {
    const out = mkdtempSync(join(tmpdir(), 'simulate-property-'));
    scratch.push(out);
    const r = run('--out', out);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('matches what was planted');
    const changes = ChangesJsonSchema.parse(JSON.parse(readFileSync(join(out, 'changes.json'), 'utf8')));
    expect(changes.latest).toHaveLength(11);
    expect(changes.counts).toEqual({ status: 3, licence: 2, homestead: 1, tax: 1, owner: 1, value: 1, lot: 2, premises: 0 });
    expect(changes.generatedFrom.previousCapturedOn).not.toBeNull();
    expect(existsSync(join(out, 'parcels-table.json'))).toBe(true);
  });
  it('refuses a folder inside data/cache or public/property, and writes nothing there', () => {
    const inCache = run('--out', 'data/cache/simulate-refused');
    const inBaked = run('--out', 'public/property/simulate-refused');
    expect([inCache.status, inBaked.status]).toEqual([2, 2]);
    expect(existsSync(join(root, 'data/cache/simulate-refused'))).toBe(false);
    expect(existsSync(join(root, 'public/property/simulate-refused'))).toBe(false);
  });
  it('does not change the baked files', () => {
    const hash = () =>
      createHash('sha256')
        .update(readFileSync(join(root, 'public/property/parcels-table.json')))
        .digest('hex');
    const before = hash();
    const out = mkdtempSync(join(tmpdir(), 'simulate-property-'));
    scratch.push(out);
    run('--out', out);
    expect(hash()).toBe(before);
  });
  it('says how to use it when no folder is given', () => {
    const r = run();
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('--out');
  });
});
