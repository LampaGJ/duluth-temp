#!/usr/bin/env node
// @manipulation update
//   in:     the source registry (scripts/lib/update/registry.mjs), every source manifest it names and the presence of every output (the freshness facts),
//           the `--date` argument (and `--instant`); for a source the registry marks `viaUpdater`, the answers of its publisher through the fetch engine
//   out:    for a `viaUpdater` source: its pinned file and `duluth-updater-inputs` manifest (scripts/lib/update/run.mjs); for every other due source,
//           whatever its own capture script writes (run as a child process with --date and --update, as scripts/refresh-property.mjs runs them); then the
//           bakes that read a changed source, in graph order, then the generated documents; and reports/update/<run key>.json (git-ignored)
//   effect: preserves (it decides and delegates; every pinned byte is written and checked by scripts/lib/update/assemble.mjs or by the script that owns it)
// @pocTriage: not a throwaway. The single entry point of the data updater (issue #58, item update-command): `npm run update -- --date YYYY-MM-DD`.
//
//   node scripts/update.mjs --date YYYY-MM-DD [--class <cadence>] [--only key,key] [--plan] [--force] [--resume <run key>] [--max-requests N] [--no-bake]
//                           [--instant <ISO time>] [--hold-changes] [--refresh-fixtures] [--only-wind]
//
// `--class now` is the live browser feeds (scripts/lib/live-command.mjs): with `--instant <ISO time>` it runs a HEALTH PASS, one request per feed through the
// engine, each answer read with the page's own parser, and pins nothing; with `--refresh-fixtures` it writes the test fixtures (`--only-wind`: the wind ones).
//
// `--hold-changes` is the capture scripts' rule without `--update`: for a source fetched through the engine, bytes that differ from an existing pinned
// file are refused (exit 1) and nothing is written. The thin capture scripts (scripts/lib/update/wrapper.mjs) pass it unless they got `--update`.
//
// ORDER per source: decide due, plan, fetch, assemble and pin, hooks; then the bakes for the union of changed sources in graph order; then the generated
// documents. EXIT: 0 done or nothing due; 1 a guard refused a change; 2 usage; 3 stopped by a publisher or a budget with work remaining; 4 a schema or
// completeness failure (also a failed delegated capture or bake).
//
// MIGRATION. A source whose registry entry has `viaUpdater` true is fetched through the engine; every other due source is DELEGATED to its capture
// script exactly as refresh-property.mjs does, and the report says "delegated". A source fetched with another (`fetchedWith`) makes no request of its
// own and is neither. The live site keeps running the existing capture scripts, which for a migrated source are thin wrappers over this command.
//
// CLOCK. This script reads no date: the date is an argument. The two things that need time are created HERE and injected: the sleeper (a timer) that
// waits between requests, and a monotonic clock (`performance.now()`) the engine uses only to keep a host's minimum interval and this file uses only for
// the report's `timing` block. Neither value enters a staged file, a journal, a manifest or a pinned file.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { codeHashes, runKeyFor } from './lib/update/assemble.mjs';
import { createEngine, nodeStagingIo } from './lib/update/engine.mjs';
import { CADENCE_CLASSES, bakesFor, buildGraph, dayMs, decideFreshness, diskFacts, isStaticKind, loadRegistry, nextStep, planStatic, readBakeSources } from './lib/update/index.mjs';
import { buildReport, decisionLine, exitCodeFor, summaryText } from './lib/update/report.mjs';
import { nodeEngineRunner } from './lib/update/runners.mjs';
import { updateViaEngine } from './lib/update/run.mjs';
import { heldBackBy, inRunOrder } from './lib/update/property-refresh.mjs';

const USAGE =
  'usage: node scripts/update.mjs --date YYYY-MM-DD [--class now|hourly|daily|weekly|quarterly|manual] [--only key,key] [--plan] [--force] [--resume <run key>] [--max-requests N] [--no-bake] [--instant <ISO time>] [--hold-changes] [--refresh-fixtures] [--only-wind]';
const root = fileURLToPath(new URL('..', import.meta.url));
const here = (rel) => join(root, rel);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const t0 = performance.now();

const usage = (why) => {
  console.error(`${why}\n${USAGE}`);
  process.exit(2);
};

function parseArgs(argv) {
  const out = {
    date: null,
    cadence: null,
    only: null,
    plan: false,
    force: false,
    resume: null,
    maxRequests: null,
    noBake: false,
    instant: null,
    holdChanges: false,
    refreshFixtures: false,
    onlyWind: false,
  };
  const valueFlags = { '--date': 'date', '--class': 'cadence', '--only': 'only', '--resume': 'resume', '--max-requests': 'maxRequests', '--instant': 'instant' };
  const boolFlags = { '--plan': 'plan', '--force': 'force', '--no-bake': 'noBake', '--hold-changes': 'holdChanges', '--refresh-fixtures': 'refreshFixtures', '--only-wind': 'onlyWind' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a in boolFlags) out[boolFlags[a]] = true;
    else if (a in valueFlags) {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) usage(`${a} needs a value`);
      out[valueFlags[a]] = v;
    } else usage(`unknown argument ${JSON.stringify(a)}`);
  }
  if (out.date === null) usage('--date is required');
  try {
    dayMs(out.date);
  } catch (err) {
    usage(err instanceof Error ? err.message : String(err));
  }
  if (out.cadence !== null && !CADENCE_CLASSES.includes(out.cadence)) usage(`--class is one of ${CADENCE_CLASSES.join(', ')}`);
  if (out.only !== null) out.only = out.only.split(',').filter((k) => k !== '');
  if (out.maxRequests !== null) {
    if (!/^\d+$/.test(out.maxRequests) || Number(out.maxRequests) < 1) usage('--max-requests is a whole number, 1 or more');
    out.maxRequests = Number(out.maxRequests);
  }
  if (out.resume !== null && !/^[A-Za-z0-9._-]+$/.test(out.resume)) usage('--resume takes a run key (letters, digits, dot, dash, underscore)');
  if (out.refreshFixtures && out.cadence !== 'now') usage('--refresh-fixtures is part of the live feeds: it needs --class now');
  if (out.onlyWind && !out.refreshFixtures) usage('--only-wind goes with --refresh-fixtures');
  return out;
}

const args = parseArgs(process.argv.slice(2));
const registry = loadRegistry();
const known = new Set(registry.sources.map((s) => s.key));
const unknown = (args.only ?? []).filter((k) => !known.has(k));
if (unknown.length > 0) usage(`--only names no source ${unknown.join(', ')}`);

// The live browser feeds (`--class now`): a health pass, or the refresh of the test fixtures. They have no pinned file, no freshness interval and no bake, so
// this runs before the decisions below. The clock, the sleeper and the transport are created here (the lib reads none); the sleeper and the monotonic clock
// only space the requests and time the report.
if (args.cadence === 'now') {
  const { LiveUsageError, runLiveCommand } = await import('./lib/live-command.mjs');
  const { loadPageCode } = await import('./lib/page-code.mjs');
  const liveTransport = async ({ method, url, headers, body, request }) => {
    const timeoutMs = registry.sources.find((s) => s.key === request.source)?.request.timeoutMs ?? 20_000;
    const res = await fetch(url, { method, headers, body: body ?? undefined, signal: AbortSignal.timeout(timeoutMs) });
    return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: new Uint8Array(await res.arrayBuffer()) };
  };
  const deps = {
    transport: liveTransport,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => performance.now(),
    elapsedMs: () => performance.now() - t0,
    loadPage: () => loadPageCode(root),
  };
  try {
    const out = await runLiveCommand({ args, root, registry, deps });
    for (const line of out.lines) console.log(line);
    process.exit(out.exitCode);
  } catch (err) {
    if (err instanceof LiveUsageError) usage(err.message);
    throw err;
  }
}
const selected = registry.sources.filter((s) => (args.cadence === null || s.cadence === args.cadence) && (args.only === null || args.only.includes(s.key)));

const readText = (rel) => (existsSync(here(rel)) ? readFileSync(here(rel), 'utf8') : null);
let decisions;
try {
  const disk = diskFacts(registry, { readText, exists: (rel) => existsSync(here(rel)) });
  // `--force` reaches a manual source (the imagery, the lidar canopy) only when `--only` names it: forcing "everything" never runs one.
  const forceKeys = selected.filter((s) => s.manual === null || (args.only ?? []).includes(s.key)).map((s) => s.key);
  decisions = decideFreshness(registry, disk, args.date, { instant: args.instant, force: args.force ? forceKeys : false });
} catch (err) {
  usage(err instanceof Error ? err.message : String(err));
}
const decisionOf = new Map(decisions.map((d) => [d.key, d]));

/** How a due source is fetched: through the engine, by its own capture script, or not at all (live feeds, derived and authored data). */
const routeOf = (s) => (s.viaUpdater ? 'engine' : s.fetchedWith !== null ? 'none' : s.capture !== null && s.kind !== 'browser-live' ? 'delegated' : 'none');
const due = selected.filter((s) => decisionOf.get(s.key).due);
const runKey = args.resume ?? runKeyFor(args.date, due);

const graph = buildGraph(registry, readBakeSources(root));
const entries = selected.map((s) => {
  const d = decisionOf.get(s.key);
  return {
    key: s.key,
    line: decisionLine(s, d),
    state: d.state,
    due: d.due,
    reason: d.reason,
    route: routeOf(s),
    outcome: d.due ? null : 'not due',
    requests: null,
    reused: null,
    bytes: null,
    records: null,
    changed: false,
    changes: null,
    guard: null,
    stop: null,
    error: null,
    delegated: null,
  };
});
const entryOf = new Map(entries.map((e) => [e.key, e]));
for (const e of entries) console.log(e.line);

// The manual sources among the selection (the imagery and the lidar canopy): never run by a routine refresh. Their reason, the command a maintainer runs and what to
// check afterwards are printed and go into the report; `--force` alone refuses them, and `--only <key> --force` runs one as its capture script, without `--update`.
const named = (s) => (args.only ?? []).includes(s.key);
const manualSources = selected.filter((s) => s.manual !== null).map((s) => ({ key: s.key, ...s.manual, named: named(s) }));
const reportOf = (fields) => buildReport({ ...fields, manualSources });
if (manualSources.length > 0) {
  console.log('\nmanual sources (never run by a routine refresh):');
  for (const m of manualSources) {
    const s = registry.sources.find((x) => x.key === m.key);
    console.log(`- ${m.key}: ${m.reason}`);
    console.log(`  run by hand: ${m.command}`);
    console.log(`  check afterwards: ${m.check}`);
    for (const r of isStaticKind(s.kind) ? planStatic(s, { date: args.date }) : []) if (r.method === 'GET') console.log(`  a manual run would fetch: GET ${r.url}`);
    if (args.force && !m.named) console.log(`  refused: ${m.key} is a manual source, so --force alone does not run it. To run it: node scripts/update.mjs --date YYYY-MM-DD --only ${m.key} --force`);
  }
  console.log('');
}

/** One delegated step per capture script (two sources fetched together share a script). */
const delegatedSteps = [];
for (const s of due) {
  if (routeOf(s) !== 'delegated') continue;
  if (delegatedSteps.some((st) => st.script === s.capture)) {
    delegatedSteps.find((st) => st.script === s.capture).keys.push(s.key);
    continue;
  }
  // `--update` only for a capture that takes it (capture-inventory.mjs takes the date alone).
  // A manual source never gets it: its script must still STOP when the answer differs from the pinned one.
  const takesUpdate = s.manual === null && (readText(s.capture) ?? '').includes('--update');
  delegatedSteps.push({ script: s.capture, args: ['--date', args.date, ...(takesUpdate ? ['--update'] : [])], keys: [s.key], label: s.title });
}
// A capture that also serves sources through the engine says in its usage line that `--only` takes `<source keys>` and fetches just the delegated ones
// (scripts/capture-ways.mjs); other captures use `--only` for their own purposes and are never handed one.
for (const st of delegatedSteps) if ((readText(st.script) ?? '').includes('--only <source keys>')) st.args.push('--only', st.keys.join(','));
// The seven property sources run in the refresh order (county first, the city portal last) and a stopped portal source holds back the other portal
// sources, the same rule as npm run refresh:property (scripts/lib/update/property-refresh.mjs), so the two commands take the same decisions in the same order.
const engineSources = inRunOrder(due.filter((s) => routeOf(s) === 'engine'));

const writeReport = (report, timing) => {
  mkdirSync(here('reports/update'), { recursive: true });
  writeFileSync(here(`reports/update/${runKey}.json`), `${JSON.stringify({ ...report, timing }, null, 2)}\n`);
  const text = summaryText(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${text}`);
  return text;
};
const selection = { class: args.cadence, only: args.only, force: args.force, plan: args.plan, noBake: args.noBake, resume: args.resume, maxRequests: args.maxRequests, instant: args.instant };

if (due.length === 0) {
  console.log('nothing is due: every selected source is within its interval. No request was made.');
  writeReport(reportOf({ runKey, date: args.date, selection, sources: entries, bakes: [], generators: [], exitCode: 0 }), { durationMs: Math.round(performance.now() - t0) });
  process.exit(0);
}

if (args.plan) {
  const { bakes, generators } = bakesFor(
    graph,
    due.map((s) => s.key),
  );
  console.log(`--plan (run key ${runKey}): nothing was run. It would run:`);
  for (const s of engineSources) {
    const reqs = isStaticKind(s.kind) ? planStatic(s, { date: args.date }) : [];
    const first = isStaticKind(s.kind) ? null : nextStep(s, []);
    console.log(`  fetch ${s.key} through the engine: ${isStaticKind(s.kind) ? `${reqs.length} requests` : 'pages as the answers say'}`);
    for (const r of reqs) console.log(`    ${r.method} ${r.url}`);
    if (first?.type === 'request') console.log(`    first: ${first.request.method} ${first.request.url}`);
  }
  for (const st of delegatedSteps) console.log(`  delegated ${st.keys.join(', ')}: node ${[st.script, ...st.args].join(' ')}`);
  if (!args.noBake) {
    for (const b of bakes) console.log(`  bake (if a source changes): node ${b}`);
    for (const g of generators) console.log(`  generate (if a bake runs): node ${g}`);
  }
  const report = reportOf({ runKey, date: args.date, selection, sources: entries, bakes: [], generators: [], exitCode: 0 });
  writeReport(report, { durationMs: Math.round(performance.now() - t0) });
  process.exit(0);
}

/** The shared pollable-progress helper (reports/.progress/update.json); a no-op where it is not installed. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const plannedBatches = engineSources.reduce((n, s) => n + (isStaticKind(s.kind) ? planStatic(s, { date: args.date }).length : 0), 0) + delegatedSteps.length;
const progress = (await loadProgress())('update', { total: plannedBatches || undefined, everyN: 1 });
let batchesDone = 0;

// ---- the injected clock and transport: created here only ----------------------------------------------------------------------------------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => performance.now();
const DEFAULT_TIMEOUT_MS = 120_000;
async function transport({ method, url, headers, body, request }) {
  const timeoutMs = registry.sources.find((s) => s.key === request.source)?.request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const res = await fetch(url, { method, headers, body: body ?? undefined, signal: AbortSignal.timeout(timeoutMs) });
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: new Uint8Array(await res.arrayBuffer()) };
}

const timing = { sources: {} };
const io = nodeStagingIo(here('data/cache/.staging'));
const defaultBudget = engineSources.reduce((n, s) => n + s.budget, 0);
const engine = createEngine({
  registry,
  transport,
  sleep,
  now,
  io,
  runKey,
  maxRequests: args.maxRequests ?? Math.max(defaultBudget, 1),
  onBatch: () => progress.tick(++batchesDone),
  runEngine: nodeEngineRunner(root),
});

const changedKeys = [];
const stoppedSources = [];
for (const s of engineSources) {
  const started = performance.now();
  const e = entryOf.get(s.key);
  const by = heldBackBy(s, stoppedSources);
  if (by !== null) {
    Object.assign(e, { outcome: 'stopped', requests: 0, reused: 0, error: `${s.key}: not asked: the city portal stopped ${by} earlier in this run` });
    stoppedSources.push({ hosts: s.hosts, label: s.key });
    continue;
  }
  const schemaRef = s.assembly.schema;
  const finishRef = s.assembly.finish;
  const finish = finishRef ? (await import(pathToFileURL(here(finishRef.path)).href))[finishRef.name] : null;
  const recordSchema = schemaRef === null || finishRef ? null : (await import(pathToFileURL(here(schemaRef.path)).href))[schemaRef.name];
  const out = await updateViaEngine({ engine, source: s, io, runKey, date: args.date, recordSchema, finish, holdChanged: args.holdChanges, code: codeHashes(s, readText), root });
  Object.assign(e, {
    outcome: out.outcome,
    requests: out.fetch.requests,
    reused: out.fetch.reused,
    bytes: out.bytes ?? out.fetch.bytes,
    records: out.records,
    changed: out.changed,
    changes: out.guard ? out.guard.collections : null,
    guard: out.guard ? { accept: out.guard.accept, reasons: out.guard.reasons } : null,
    stop: out.fetch.stop ? { ...out.fetch.stop, remaining: out.fetch.remaining } : null,
    error: out.error,
  });
  if (out.changed) changedKeys.push(s.key);
  if (out.outcome !== 'pinned' && out.outcome !== 'unchanged') stoppedSources.push({ hosts: s.hosts, label: s.key });
  timing.sources[s.key] = { durationMs: Math.round(performance.now() - started) };
}

for (const st of delegatedSteps) {
  const started = performance.now();
  const manifests = st.keys.map((k) => registry.sources.find((s) => s.key === k).manifest?.path).filter((p) => p !== undefined);
  const hashOf = () => manifests.map((p) => (existsSync(here(p)) ? sha256(readFileSync(here(p))) : null));
  const before = hashOf();
  console.log(`\n== delegated: node ${[st.script, ...st.args].join(' ')}`);
  const run = spawnSync(process.execPath, [here(st.script), ...st.args], { cwd: root, stdio: 'inherit' });
  const changed = JSON.stringify(hashOf()) !== JSON.stringify(before);
  for (const k of st.keys) {
    Object.assign(entryOf.get(k), {
      outcome: run.status === 0 ? (changed ? 'pinned' : 'unchanged') : 'failed',
      changed: run.status === 0 && changed,
      delegated: { script: st.script, args: st.args, exit: run.status },
      error: run.status === 0 ? null : `${st.script} did not finish (exit ${run.status ?? run.signal})`,
    });
    if (run.status === 0 && changed) changedKeys.push(k);
  }
  progress.tick(++batchesDone);
  timing.sources[st.keys.join(',')] = { durationMs: Math.round(performance.now() - started) };
}

const bakes = [];
const generators = [];
if (!args.noBake && changedKeys.length > 0) {
  const plan = bakesFor(graph, changedKeys);
  let failed = false;
  for (const script of plan.bakes) {
    if (failed) {
      bakes.push({ script, status: 'not run', outputs: [] });
      continue;
    }
    console.log(`\n== bake: node ${script}`);
    const run = spawnSync(process.execPath, [here(script)], { cwd: root, stdio: 'inherit' });
    failed = run.status !== 0;
    const outputs = (graph.bakes[script]?.outputs ?? []).map((p) => ({ path: p, sha256: existsSync(here(p)) ? sha256(readFileSync(here(p))) : null }));
    bakes.push({ script, status: failed ? 'failed' : 'ran', outputs });
  }
  for (const script of plan.generators) {
    if (failed) {
      generators.push({ script, status: 'not run' });
      continue;
    }
    const run = spawnSync(process.execPath, [here(script)], { cwd: root, stdio: 'inherit' });
    generators.push({ script, status: run.status === 0 ? 'ran' : 'failed' });
  }
}

const exitCode = exitCodeFor(entries, [...bakes, ...generators]);
progress.done({ exitCode });
const text = writeReport(reportOf({ runKey, date: args.date, selection, sources: entries, bakes, generators, exitCode }), { ...timing, durationMs: Math.round(performance.now() - t0) });
console.log(`\n${text}report: reports/update/${runKey}.json`);
process.exit(exitCode);
