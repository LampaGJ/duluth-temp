// @pocTriage: not a throwaway. The shared body of the thin capture scripts (issue #58, item migrate-light-sources): a capture script whose sources the
// updater now fetches keeps its command line and its exit codes and hands the work to `scripts/update.mjs`, so `npm run capture:openspace` and
// `npm run capture:ways` still do what they did while the engine owns the paging, the pacing and the retry rules (the host table, scripts/lib/update/hosts.mjs).
// No clock, no network of its own, no file write: it builds an argument list and runs one child process.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const UPDATE_SCRIPT = fileURLToPath(new URL('../../update.mjs', import.meta.url));
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The arguments of a capture script: `--date YYYY-MM-DD` (required), `--update`, and `--only key,key` (a subset of `keys`, the script's own registry
 * keys; default all of them, always returned in the script's order). Returns `{ date, update, only }`, or `{ error }` for what the old scripts refused:
 * a missing or malformed date, an unknown argument, an empty or unknown key.
 */
export function parseWrapperArgs(argv, keys) {
  let date = null;
  let update = false;
  let only = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--update') update = true;
    else if (a === '--date' || a === '--only') {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) return { error: `${a} needs a value` };
      if (a === '--date') date = v;
      else only = v.split(',');
    } else return { error: `unknown argument ${JSON.stringify(a)}` };
  }
  if (date === null || !DAY.test(date)) return { error: '--date YYYY-MM-DD is required' };
  if (only !== null) {
    const bad = only.filter((k) => !keys.includes(k));
    if (bad.length > 0 || only.length === 0)
      return { error: `--only names ${bad.length > 0 ? `no source of this script: ${bad.map((k) => JSON.stringify(k)).join(', ')}` : 'no source'} (this script: ${keys.join(', ')})` };
  }
  return { date, update, only: only === null ? [...keys] : keys.filter((k) => only.includes(k)) };
}

/**
 * The argument list for scripts/update.mjs: a forced run (a capture script always fetched), no bakes (a capture script never baked), and the hold rule
 * unless `--update` was given: bytes that differ from the pinned file are refused, as the old scripts stopped without `--update`.
 */
export function updaterArgs({ date, keys, update }) {
  return ['--date', date, '--only', keys.join(','), '--force', '--no-bake', ...(update ? [] : ['--hold-changes'])];
}

/** The old scripts' exit codes: 0 done, 2 a usage error, 1 for everything they stopped on (the updater's 1, 3 and 4, or no status at all). */
export const exitFor = (status) => (status === 0 ? 0 : status === 2 ? 2 : 1);

/** Run the updater for `keys` with this script's arguments, its output passing straight through; returns the script's exit code. */
export function runUpdater({ date, keys, update }) {
  const run = spawnSync(process.execPath, [UPDATE_SCRIPT, ...updaterArgs({ date, keys, update })], { stdio: 'inherit' });
  return exitFor(run.status);
}

/**
 * The whole body of a thin capture script: parse its arguments (printing `usage` and returning 2 on a bad one), run the updater for the sources asked
 * for and return the exit code. `keys` are the registry keys the script serves, in its order.
 */
export function runCapture({ argv, usage, keys }) {
  const args = parseWrapperArgs(argv, keys);
  if ('error' in args) {
    console.error(`${args.error}\n${usage}`);
    return 2;
  }
  return runUpdater({ date: args.date, keys: args.only, update: args.update });
}
