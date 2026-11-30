// @pocTriage: not a throwaway. The property refresh through the data updater (issue #58, stage 2, item P4): the run order of the seven property sources,
// the failure rule, the bake decision and the lines the deploy workflow reads. scripts/refresh-property.mjs and scripts/update.mjs both use it, so
// `npm run refresh:property` and `npm run update -- --class weekly` take the same decisions in the same order. Nothing here reads a clock or the
// network: the source runner, the pin check and the bake are injected (production: `engineSourceRunner` below, over ./run.mjs and ./engine.mjs).
//
// THE FAILURE RULE (refreshProperty below).
//   1. The due sources run one at a time, in PROPERTY_RUN_ORDER: lot records, tax records, the council liquor list, named places, then the three city
//      portal sources (rental licences, inspections, demolition permits) LAST. Before each one: a "== capture <label>" line.
//   2. A source that stops (a publisher refusal, a budget stop, a failed completeness check, a schema failure, a guard refusal) prints ONE line
//      "STOP: <label>: <reason>". It wrote nothing (./run.mjs pins all-or-nothing), so its PREVIOUS pinned file and manifest stay as they were, and the
//      run GOES ON with the next source: each source is all-or-nothing and the workflow saves whatever was pinned, so going on loses nothing.
//   3. Once a PORTAL source (host duluth-portal) stops, the remaining portal sources are not asked in this run (same host: do not keep asking a host
//      that just refused): each prints "STOP: <label>: not asked: ...".
//   4. After the sources: when the bake is wanted (bakeReason, today's rule of scripts/lib/cache-policy.mjs planRefresh: a source was due, a baked file
//      is missing, or the baked files are older than the caches) and every one of the seven has a usable pinned file (new or previous), the bake runs.
//      A source with NO usable pinned file skips the bake: "STOP: the baked files were not rebuilt: <label> has no local copy".
//   5. Exit 1 when any source stopped, or the bake was skipped or failed; 0 otherwise. When a source stopped, the last "== " line repeats the first
//      failed step, so the workflow's "Stopped at" (the last "== " line) and "First error" (the first "STOP: " line) both name it.
// Every printed line carries counts and labels only, never a record value: a stop reason is the engine's or the assembly's message (request labels,
// statuses, counts), and the test test/refresh-property-run.test.ts feeds synthetic holder names through it to check that.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { codeHashes } from './assemble.mjs';
import { buildReport } from './report.mjs';
import { updateViaEngine } from './run.mjs';

/** The run order of the seven, by registry `refreshKey`: the county and the other hosts first, the city portal sources last. */
export const PROPERTY_RUN_ORDER = Object.freeze(['parcels', 'tax', 'liquor', 'places', 'roster', 'inspections', 'permits']);

/** The host whose stop holds back the other sources on it for the rest of the run. */
export const PORTAL_HOST = 'duluth-portal';

/**
 * `items` reordered for a run: the property sources (a `refreshKey` in PROPERTY_RUN_ORDER) in that order, every other item after them in its own order.
 * `refreshKeyOf(item)` gives an item's refresh key or null.
 */
export function inRunOrder(items, refreshKeyOf = (i) => i.refreshKey ?? null) {
  const rank = (i) => {
    const k = refreshKeyOf(i);
    const at = k === null ? -1 : PROPERTY_RUN_ORDER.indexOf(k);
    return at < 0 ? PROPERTY_RUN_ORDER.length : at;
  };
  return items
    .map((item, index) => ({ item, index, rank: rank(item) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((x) => x.item);
}

const OK = new Set(['pinned', 'unchanged']);

/** Whether `source` is held back by an earlier stop on a host it shares: returns the label of that earlier stopped source, or null. */
export function heldBackBy(source, stopped) {
  if (!(source.hosts ?? []).includes(PORTAL_HOST)) return null;
  const earlier = stopped.find((s) => (s.hosts ?? []).includes(PORTAL_HOST));
  return earlier === undefined ? null : earlier.label;
}

/** One line from an error message: the first line, at most 240 characters. */
const oneLine = (text) =>
  String(text ?? 'no reason given')
    .split('\n')[0]
    .slice(0, 240);

/**
 * Run the property refresh. `due`: the sources to fetch, `{ key, label, hosts }` (any order; run in PROPERTY_RUN_ORDER). `all`: the seven, same shape.
 * `runOne(source)` -> `{ outcome, error, records }` (./run.mjs outcomes). `hasUsablePin(source)` -> boolean, read AFTER the sources ran. `bakeReason`:
 * the reason today's rule gives for a bake, or null. `bake()` -> its exit status. `log(line)` prints one line.
 * Returns `{ exitCode, results, baked: 'ran' | 'failed' | 'skipped' | 'not wanted' }`.
 */
export async function refreshProperty({ due, all, runOne, hasUsablePin, bakeReason, bake, log }) {
  const results = [];
  const stopped = [];
  let lastStep = null;
  const step = (what) => {
    log('');
    log(`== ${what}`);
    lastStep = what;
  };
  for (const source of inRunOrder(due, (s) => s.key)) {
    step(`capture ${source.label}`);
    const by = heldBackBy(source, stopped);
    if (by !== null) {
      log(`STOP: ${source.label}: not asked: the city portal stopped ${by} earlier in this run, so its other sources wait for the next run. The previous copy is kept.`);
      results.push({ key: source.key, label: source.label, outcome: 'held back', error: `held back after ${by} stopped` });
      stopped.push(source);
      continue;
    }
    let out;
    try {
      out = await runOne(source);
    } catch (err) {
      out = { outcome: 'failed', error: err instanceof Error ? err.message : String(err), records: null };
    }
    results.push({ key: source.key, label: source.label, outcome: out.outcome, error: out.error ?? null, detail: out });
    if (OK.has(out.outcome)) {
      log(`${source.label}: ${out.outcome === 'pinned' ? 'pinned a new copy' : 'unchanged, the capture date moved on'}${typeof out.records === 'number' ? `, ${out.records} records` : ''}`);
    } else {
      log(`STOP: ${source.label}: ${oneLine(out.error)}. The previous copy is kept.`);
      stopped.push(source);
    }
  }
  const firstFailedStep = stopped.length === 0 ? null : `capture ${stopped[0].label}`;
  let baked = 'not wanted';
  if (bakeReason !== null) {
    const missing = all.filter((s) => !hasUsablePin(s));
    if (missing.length > 0) {
      baked = 'skipped';
      log(`STOP: the baked files were not rebuilt: ${missing.map((s) => s.label).join(', ')} ${missing.length === 1 ? 'has' : 'have'} no local copy`);
    } else {
      step(`build the baked files (${bakeReason})`);
      const status = bake();
      baked = status === 0 ? 'ran' : 'failed';
      if (status !== 0) log(`STOP: scripts/build-property.mjs did not finish (exit ${status}). The baked files from the last good build are kept where they were.`);
    }
  }
  if (firstFailedStep !== null) {
    if (lastStep !== firstFailedStep && baked !== 'failed') step(`${firstFailedStep} (stopped: ${stopped.length} of ${due.length} sources did not refresh; the others kept what they pinned)`);
  }
  const exitCode = stopped.length > 0 || baked === 'skipped' || baked === 'failed' ? 1 : 0;
  if (exitCode === 0) {
    log('');
    log('refreshed.');
  }
  return { exitCode, results, baked };
}

/**
 * The run report of a refresh, in the updater's form (./report.mjs `buildReport`), for reports/update/<run key>.json. Counts, statuses and messages
 * only: a source entry carries no record. `plan`: the planRefresh sources (`{ key, label, action, reason }`); `results`: refreshProperty's.
 */
export function refreshReport({ runKey, date, plan, results, baked, exitCode, keyOf = (k) => k, selection = {} }) {
  const byKey = new Map(results.map((r) => [r.key, r]));
  const sources = plan.map((p) => {
    const r = byKey.get(p.key);
    const d = r?.detail ?? null;
    return {
      key: keyOf(p.key),
      line: p.line ?? null,
      state: p.action === 'fetch' ? 'due' : 'fresh',
      due: p.action === 'fetch',
      reason: p.reason,
      route: 'engine',
      outcome: r === undefined ? 'not due' : r.outcome,
      requests: d?.fetch?.requests ?? null,
      reused: d?.fetch?.reused ?? null,
      bytes: d?.bytes ?? d?.fetch?.bytes ?? null,
      records: d?.records ?? null,
      changed: d?.changed ?? false,
      changes: d?.guard ? d.guard.collections : null,
      guard: d?.guard ? { accept: d.guard.accept, reasons: d.guard.reasons } : null,
      stop: d?.fetch?.stop ?? null,
      error: r?.error ?? null,
      delegated: null,
    };
  });
  const bakes = baked === 'not wanted' ? [] : [{ script: 'scripts/build-property.mjs', status: baked === 'skipped' ? 'not run' : baked, outputs: [] }];
  return buildReport({ runKey, date, selection: { command: 'refresh:property', ...selection }, sources, bakes, generators: [], exitCode });
}

/**
 * The production source runner: one registry source through the engine (./run.mjs `updateViaEngine`), its finish function or record schema imported
 * the way scripts/update.mjs imports it, `--update` semantics (a changed capture is pinned). `engine`, `io` and `runKey` come from the caller, which
 * creates the engine with the injected transport, sleeper and clock. Returns the ./run.mjs outcome.
 */
export function engineSourceRunner({ engine, io, runKey, date, root, readText, codeRoot = root }) {
  return async (source) => {
    const ref = source.assembly.finish;
    const schemaRef = source.assembly.schema;
    const load = async (path) => import(pathToFileURL(join(codeRoot, path)).href);
    const finish = ref ? (await load(ref.path))[ref.name] : null;
    const recordSchema = schemaRef === null || ref ? null : (await load(schemaRef.path))[schemaRef.name];
    return updateViaEngine({ engine, source, io, runKey, date, recordSchema, finish, holdChanged: false, code: codeHashes(source, readText), root });
  };
}
