#!/usr/bin/env node
// @manipulation refresh-property
//   in:     the seven source manifests listed in REFRESH_SOURCES (scripts/lib/cache-policy.mjs: lot records, rental licences, inspections, demolition permits, tax
//           records, the council's liquor licences, the named OpenStreetMap places; their `capturedOn` and sha256, and the cache file each names; old form or
//           updater form, read through readPropertyPin in scripts/lib/property-manifests.mjs), the
//           baked property files in public/property (the four of BAKED below, and premises.json once the liquor cache is there; present or not) and the `inputs` hashes in the sidecar public/property/parcels.json, and the `--date` argument; the interval is PROPERTY_CACHE_MAX_AGE_DAYS in scripts/lib/cache-policy.mjs;
//           for each due source, the answers of its publisher through the updater's fetch engine (scripts/lib/update/engine.mjs)
//   out:    for each due source that completes: its pinned cache file and `duluth-updater-inputs` manifest (scripts/lib/update/run.mjs, all-or-nothing); then
//           the baked files, by running scripts/build-property.mjs as a child process; and reports/update/<run key>.json (git-ignored, counts only)
//   effect: preserves (it decides and delegates; every pinned byte is written and checked by scripts/lib/update/assemble.mjs, every baked byte by the bake)
// @pocTriage: not a throwaway. This is the committed command behind `npm run refresh:property`.
//
//   node scripts/refresh-property.mjs --date YYYY-MM-DD [--force] [--plan]
//
// WHY. The county lot records (owner and taxpayer names, mailing addresses, values), the city's rental licence roster, inspections and wrecking permits, and the
// county's tax records, the city council's liquor licence list and the named places of OpenStreetMap are public records that are not stored in this repository. They are a cached copy: fetched from the source, kept for N days, then fetched again. The cache files under
// data/cache and the baked files that carry names (public/property/parcels.json, parcels-table.json, building-parcels.bin, changes.json, premises.json) are git-ignored
// and are built by this command, locally or by the deploy workflow. N is one constant, scripts/lib/cache-policy.mjs, and it is a courtesy interval to the publishers.
//
// WHAT IT DOES. For each source it reads the manifest's capture date (either manifest form, so an old-form manifest that is fresh is NOT fetched again).
// A source whose cache file is missing, or whose date is more than N days before `--date`, is fetched again from its publisher THROUGH THE UPDATER
// ENGINE, in this process (the engine paces each host and applies its retry rules; the same path as `npm run update -- --class weekly`), in the order of
// PROPERTY_RUN_ORDER (scripts/lib/update/property-refresh.mjs): lot records, tax records, the council liquor list, named places, then the three city
// portal sources (rental licences, inspections, demolition permits) last. The bake runs when anything was due, when a baked file is missing, or when
// the baked files were made from older captures than the caches hold (the sidecar records the sha256 of each input). When every cache is fresh and the
// baked files are current it prints one line per source and makes NO request and runs no script.
//   --force  fetch all seven sources again whatever their age.
//   --plan   print what would run and run nothing.
//
// THE FAILURE RULE (scripts/lib/update/property-refresh.mjs, tested in test/refresh-property-run.test.ts). A source that stops (a refusal, a failed
// completeness check, a schema failure, a budget stop) prints one "STOP: <label>: <reason>" line, keeps its PREVIOUS pinned file and manifest
// untouched, and the run GOES ON with the remaining sources: each source is all-or-nothing and the deploy saves its cache whatever the exit status, so
// what pinned is kept. A stopped city portal source holds back the remaining portal sources (same host). Afterwards the bake runs when every one of the
// seven has a usable pinned file (new or previous); a source with none skips the bake with "STOP: the baked files were not rebuilt: <label> has no local
// copy". Exit 1 when any source stopped or the bake was skipped or failed, 2 on a usage error, 0 otherwise.
//
// LINES the deploy workflow (.github/workflows/pages.yml) reads: the per-source lines "<label>: captured ..." / "<label>: no local cache ..." (the
// summary), every "== " line (the last one is the step it names; after a stopped source the last one repeats that source's step), the first "STOP: "
// line, and the exit status. Nothing printed names a party: counts, labels and statuses only.
//
// CLOCK. The date is the argument: this script never reads the date. As in scripts/update.mjs, a timer (the sleeper between requests) and a monotonic
// clock (`performance.now()`, the host's minimum interval only) are created here and injected into the engine; neither enters a pinned file or manifest.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PROPERTY_CACHE_MAX_AGE_DAYS, REFRESH_SOURCES, bakedState, expiresOn, planRefresh, sourceLine } from './lib/cache-policy.mjs';
import { readPropertyPin } from './lib/property-manifests.mjs';
import { runKeyFor } from './lib/update/assemble.mjs';
import { createEngine, nodeStagingIo } from './lib/update/engine.mjs';
import { isStaticKind, loadRegistry, nextStep, planStatic } from './lib/update/index.mjs';
import { engineSourceRunner, inRunOrder, refreshProperty, refreshReport } from './lib/update/property-refresh.mjs';
import { nodeEngineRunner } from './lib/update/runners.mjs';

const USAGE = 'usage: node scripts/refresh-property.mjs --date YYYY-MM-DD [--force] [--plan]';
const root = fileURLToPath(new URL('..', import.meta.url));
const here = (rel) => join(root, rel);

const SOURCES = REFRESH_SOURCES;
const BAKE_SCRIPT = 'scripts/build-property.mjs';
const BAKED = ['public/property/parcels.json', 'public/property/parcels-table.json', 'public/property/building-parcels.bin', 'public/property/changes.json'];
/** Made only when the council's liquor list is in the cache (scripts/build-property.mjs), so it is expected only then. */
const BAKED_WITH_LIQUOR = 'public/property/premises.json';

function parseArgs(argv) {
  const at = argv.indexOf('--date');
  const date = at >= 0 ? argv[at + 1] : undefined;
  try {
    if (date === undefined) throw new Error('no date');
    expiresOn(date, 0); // throws unless a real YYYY-MM-DD day
  } catch {
    console.error(USAGE);
    process.exit(2);
  }
  return { date, force: argv.includes('--force'), dryRun: argv.includes('--plan') };
}

const { date, force, dryRun } = parseArgs(process.argv.slice(2));

/** The manifest of a source as pinned now, or null when there is none or it cannot be read. */
function pinOf(s) {
  if (!existsSync(here(s.manifest))) return null;
  return readPropertyPin(readFileSync(here(s.manifest), 'utf8'), s.key, { what: s.manifest });
}

const pinned = [];
const facts = SOURCES.map((s) => {
  const manifest = pinOf(s);
  if (manifest === null) return { key: s.key, label: s.label, capturedOn: null, cacheFilePresent: false };
  const cacheFilePresent = existsSync(here(manifest.file));
  if (cacheFilePresent) pinned.push({ file: manifest.file, sha256: manifest.sha256 });
  return { key: s.key, label: s.label, capturedOn: manifest.capturedOn, cacheFilePresent };
});

/** The `inputs` record the last bake wrote into the sidecar (file to sha256), or null when the sidecar is absent or does not say. */
function bakedInputs() {
  try {
    const inputs = JSON.parse(readFileSync(here('public/property/parcels.json'), 'utf8')).inputs;
    return inputs !== null && typeof inputs === 'object' && Object.values(inputs).every((v) => typeof v === 'string') ? inputs : null;
  } catch {
    return null;
  }
}
const liquorCached = facts.some((f) => f.key === 'liquor' && f.cacheFilePresent);
const expectedBaked = liquorCached ? [...BAKED, BAKED_WITH_LIQUOR] : BAKED;
const baked = bakedState({ filesPresent: expectedBaked.every((f) => existsSync(here(f))), bakedInputs: bakedInputs(), pinned });

let plan;
try {
  plan = planRefresh({ today: date, maxAgeDays: PROPERTY_CACHE_MAX_AGE_DAYS, force, sources: facts, baked });
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
}

for (const s of plan.sources) console.log(sourceLine(s));

const registry = loadRegistry();
const items = SOURCES.map((s) => {
  const source = registry.sources.find((r) => r.refreshKey === s.key);
  if (source === undefined || !source.viaUpdater) throw new Error(`the property source ${s.key} is not on the updater engine (scripts/lib/update/registry.mjs)`);
  return { key: s.key, label: s.label, hosts: source.hosts, source };
});
const fetchKeys = new Set(plan.sources.filter((s) => s.action === 'fetch').map((s) => s.key));
const due = inRunOrder(
  items.filter((i) => fetchKeys.has(i.key)),
  (i) => i.key,
);

if (due.length === 0 && !plan.bake) {
  console.log('nothing to refresh: every cache is within its interval and the baked files are current. No request was made.');
  process.exit(0);
}

if (dryRun) {
  console.log('--plan: nothing was run. It would run:');
  for (const { label, source } of due) {
    const reqs = isStaticKind(source.kind) ? planStatic(source, { date }) : [];
    const first = isStaticKind(source.kind) ? null : nextStep(source, []);
    console.log(`  capture ${label} through the engine (${source.key}): ${isStaticKind(source.kind) ? `${reqs.length} requests` : 'pages as the answers say'}`);
    for (const r of reqs) console.log(`    ${r.method} ${r.url}`);
    if (first?.type === 'request') console.log(`    first: ${first.request.method} ${first.request.url}`);
  }
  if (plan.bake) console.log(`  build the baked files (${plan.bakeReason}): node ${BAKE_SCRIPT}`);
  process.exit(0);
}

/** The shared pollable-progress helper (reports/.progress/refresh-property.json); a no-op where it is not installed. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const progress = (await loadProgress())('refresh-property', { total: due.length + 1, everyN: 1 });
let stepsDone = 0;

// ---- the injected clock and transport: created here only ----------------------------------------------------------------------------------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => performance.now();
const DEFAULT_TIMEOUT_MS = 120_000;
async function transport({ method, url, headers, body, request }) {
  const timeoutMs = registry.sources.find((s) => s.key === request.source)?.request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const res = await fetch(url, { method, headers, body: body ?? undefined, signal: AbortSignal.timeout(timeoutMs) });
  return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: new Uint8Array(await res.arrayBuffer()) };
}

const runKey = runKeyFor(
  date,
  due.map((i) => i.source),
);
const io = nodeStagingIo(here('data/cache/.staging'));
const engine = createEngine({
  registry,
  transport,
  sleep,
  now,
  io,
  runKey,
  maxRequests: Math.max(
    due.reduce((n, i) => n + i.source.budget, 0),
    1,
  ),
  runEngine: nodeEngineRunner(root),
});
const readText = (rel) => (existsSync(here(rel)) ? readFileSync(here(rel), 'utf8') : null);
const runner = engineSourceRunner({ engine, io, runKey, date, root, readText });

/** A source has a usable pinned file when its manifest reads (either form) and the cache file it names is on disk. */
function hasUsablePin(item) {
  try {
    const manifest = pinOf(SOURCES.find((s) => s.key === item.key));
    return manifest !== null && existsSync(here(manifest.file));
  } catch {
    return false;
  }
}

const out = await refreshProperty({
  due,
  all: items,
  runOne: async (i) => {
    const r = await runner(i.source);
    progress.tick(++stepsDone);
    return r;
  },
  hasUsablePin,
  bakeReason: plan.bakeReason,
  bake: () => spawnSync(process.execPath, [here(BAKE_SCRIPT)], { cwd: root, stdio: 'inherit' }).status ?? 1,
  log: (line) => console.log(line),
});
progress.done({ exitCode: out.exitCode });

const report = refreshReport({
  runKey,
  date,
  plan: plan.sources.map((s) => ({ ...s, line: sourceLine(s) })),
  results: out.results,
  baked: out.baked,
  exitCode: out.exitCode,
  keyOf: (k) => items.find((i) => i.key === k).source.key,
  selection: { force, plan: false },
});
mkdirSync(here('reports/update'), { recursive: true });
writeFileSync(here(`reports/update/${runKey}.json`), `${JSON.stringify(report, null, 2)}\n`);
process.exit(out.exitCode);
