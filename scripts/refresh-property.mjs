#!/usr/bin/env node
// @manipulation refresh-property
//   in:     the seven source manifests listed in REFRESH_SOURCES (scripts/lib/cache-policy.mjs: lot records, rental licences, inspections, demolition permits, tax
//           records, the council's liquor licences, the named OpenStreetMap places; their `capturedOn` and sha256, and the cache file each names), the
//           baked property files in public/property (the four of BAKED below, and premises.json once the liquor cache is there; present or not) and the `inputs` hashes in the sidecar public/property/parcels.json, and the `--date` argument; the interval is PROPERTY_CACHE_MAX_AGE_DAYS in scripts/lib/cache-policy.mjs
//   out:    nothing of its own. It starts the existing scripts as child processes, in this order, only for the steps the policy asks for:
//           scripts/capture-parcels.mjs, scripts/capture-rental-licences.mjs, scripts/capture-inspections.mjs, scripts/capture-demolition-permits.mjs,
//           scripts/capture-tax-forfeit.mjs, scripts/capture-liquor-licences.mjs, scripts/capture-places.mjs (each with --date and --update), then scripts/build-property.mjs
//   effect: preserves (it decides and delegates; every byte written is written, and checked, by the script that owns it)
// @pocTriage: not a throwaway. This is the committed command behind `npm run refresh:property`.
//
//   node scripts/refresh-property.mjs --date YYYY-MM-DD [--force] [--plan]
//
// WHY. The county lot records (owner and taxpayer names, mailing addresses, values), the city's rental licence roster, inspections and wrecking permits, and the
// county's tax records, the city council's liquor licence list and the named places of OpenStreetMap are public records that are not stored in this repository. They are a cached copy: fetched from the source, kept for N days, then fetched again. The cache files under
// data/cache and the baked files that carry names (public/property/parcels.json, parcels-table.json, building-parcels.bin, changes.json, premises.json) are git-ignored
// and are built by this command, locally or by the deploy workflow. N is one constant, scripts/lib/cache-policy.mjs, and it is a courtesy interval to the publishers.
//
// WHAT IT DOES. For each source it reads the manifest's capture date. A source whose cache file is missing, or whose date is more than N days
// before `--date`, is captured again from its publisher (the capture scripts are polite: one request at a time, a pause between requests). The
// bake runs when anything was captured, when a baked file is missing, or when the baked files were made from older captures than the caches now
// hold (the sidecar records the sha256 of each input; this covers a run that captured and then failed to bake). When every cache is fresh and the
// baked files are current it prints one line per source and makes NO request and runs no script.
//   --force  capture all seven sources again whatever their age.
//   --plan   print what would run and run nothing.
//
// The date is the argument, as in every other script here: this script never reads the clock. Pass the real date of today.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROPERTY_CACHE_MAX_AGE_DAYS, REFRESH_SOURCES, bakedState, expiresOn, planRefresh, sourceLine } from './lib/cache-policy.mjs';
import { parseInputsManifest } from './lib/inputs-manifest.mjs';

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

const pinned = [];
const facts = SOURCES.map((s) => {
  if (!existsSync(here(s.manifest))) return { key: s.key, label: s.label, capturedOn: null, cacheFilePresent: false };
  const manifest = parseInputsManifest(readFileSync(here(s.manifest), 'utf8'), s.manifest, s.format);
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

const steps = [
  ...plan.sources.filter((s) => s.action === 'fetch').map((s) => ({ what: `capture ${s.label}`, script: SOURCES.find((x) => x.key === s.key).script, args: ['--date', date, '--update'] })),
  ...(plan.bake ? [{ what: `build the baked files (${plan.bakeReason})`, script: BAKE_SCRIPT, args: [] }] : []),
];

if (steps.length === 0) {
  console.log('nothing to refresh: every cache is within its interval and the baked files are current. No request was made.');
  process.exit(0);
}

if (dryRun) {
  console.log('--plan: nothing was run. It would run:');
  for (const st of steps) console.log(`  ${st.what}: node ${[st.script, ...st.args].join(' ')}`);
  process.exit(0);
}

for (const st of steps) {
  console.log(`\n== ${st.what}`);
  const run = spawnSync(process.execPath, [here(st.script), ...st.args], { cwd: root, stdio: 'inherit' });
  if (run.status !== 0) {
    console.error(`STOP: ${st.script} did not finish (exit ${run.status ?? run.signal}). The later steps were not run; run this command again to continue.`);
    process.exit(1);
  }
}
console.log('\nrefreshed.');
