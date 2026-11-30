#!/usr/bin/env node
// @pocTriage: demo aid for issue 56; makes a modified copy of the baked lot table under a scratch folder to exercise change detection; never writes into data/cache or public/property
//
//   node scripts/simulate-property-change.mjs --out <scratch folder> [--date YYYY-MM-DD]
//
// Reads the baked lot table (public/property/parcels-table.json), applies the fixed edits of `simulateSecondCapture` (scripts/lib/property-changes.mjs: three status
// flips, a licence withdrawn and one gone, a homestead flag cleared, a value raised 25%, a taxpayer swapped, a delinquent mark, a lot removed, a lot added), prints
// the changes `diffLotTables` finds between the real table and the copy, and writes into the scratch folder
//   parcels-table.json   the modified copy of the table,
//   changes.json         a changes file built from that diff the way the bake builds one (as if the second capture had been detected on `--date`, one week
//                        after a pretend earlier capture); its dated source records are those of the real public/property/changes.json when it exists.
// To look at the page with these changes, copy that changes.json to public/property/changes.json by hand and bake again afterwards (`npm run build:property`)
// to put the real file back. This script never does either. `--date` defaults to the newest capture date of public/property/parcels.json (so the page accepts
// the file as belonging to its property files). No clock, no network.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expiresOn } from './lib/cache-policy.mjs';
import './lib/page-schemas.mjs';
import { buildChangesJson, diffLotTables, newestCapture, planHistoryAppend, runKeyOf, selectRecent, simulateSecondCapture } from './lib/property-changes.mjs';

const { ChangesJsonSchema, HistoryLineSchema, ParcelTableSchema, ParcelsJsonSchema, parseChangesJson } = await import('../src/property/contract.ts');

const USAGE = 'usage: node scripts/simulate-property-change.mjs --out <scratch folder> [--date YYYY-MM-DD]';
const root = fileURLToPath(new URL('..', import.meta.url));
const here = (rel) => join(root, rel);
const stop = (message, code = 2) => {
  console.error(message);
  process.exit(code);
};

const arg = (name) => {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
};
const outArg = arg('--out');
if (outArg === undefined || outArg.startsWith('--')) stop(USAGE);

// Never into the cache or the baked files: resolve the folder (through any symlink of an existing parent) and compare it with the two folders it must not touch.
const out = resolve(outArg);
const realParent = (p) => (existsSync(p) ? realpathSync(p) : join(realParent(dirname(p)), p.slice(dirname(p).length + 1)));
const realOut = realParent(out);
for (const forbidden of ['data/cache', 'public/property']) {
  const rel = relative(realpathSync(here(forbidden)), realOut);
  const inside = rel === '' || !(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel));
  if (inside) stop(`refused: ${outArg} is inside ${forbidden}, which this script never writes to. Give a scratch folder elsewhere.`);
}

const tablePath = here('public/property/parcels-table.json');
const sidecarPath = here('public/property/parcels.json');
if (!existsSync(tablePath) || !existsSync(sidecarPath)) stop('the baked property files are not there. Run: npm run build:property', 1);
const table = ParcelTableSchema.parse(JSON.parse(readFileSync(tablePath, 'utf8')));
const sidecar = ParcelsJsonSchema.parse(JSON.parse(readFileSync(sidecarPath, 'utf8')));
const capturedOn = arg('--date') ?? newestCapture(sidecar.cache?.sources ?? [{ name: 'lot records', capturedOn: sidecar.capturedOn }]);
try {
  expiresOn(capturedOn, 0); // throws unless a real day written YYYY-MM-DD
} catch {
  stop(`--date must be a real day written YYYY-MM-DD, got ${capturedOn}`);
}
// The pretend earlier capture is a week before.
const previousCapturedOn = (() => {
  const [y, mo, d] = capturedOn.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d - 7)).toISOString().slice(0, 10);
})();

const sim = simulateSecondCapture(table);
const records = diffLotTables(table, sim.table, capturedOn);

// The dated source records come from the real changes file when there is one; the simulation only replaces the detected changes.
const realChangesPath = here('public/property/changes.json');
const realChanges = existsSync(realChangesPath) ? parseChangesJson(JSON.parse(readFileSync(realChangesPath, 'utf8'))) : null;
const selection = realChanges
  ? { window: realChanges.recentWindow, counts: realChanges.recentCounts, skipped: realChanges.recentSkipped, recent: realChanges.recent }
  : selectRecent({ capturedOn, lots: [], inspections: [], permits: [], licences: [] });
const key = runKeyOf({ simulated: 'previous' }, { simulated: 'next' });
const history = planHistoryAppend({ existing: [], key, previousCapturedOn, capturedOn, records }).map((l) => HistoryLineSchema.parse(l));
const changes = buildChangesJson({ history, capturedOn, selection });
const parsed = ChangesJsonSchema.safeParse(changes);
if (!parsed.success) stop('the simulated changes file does not fit the page schema', 1);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'parcels-table.json'), JSON.stringify(sim.table));
writeFileSync(join(out, 'changes.json'), `${JSON.stringify(changes, null, 2)}\n`);

console.log(`simulated second capture: ${capturedOn} (pretend earlier capture ${previousCapturedOn}); planted ${JSON.stringify(sim.planted)}`);
console.log(`diffLotTables found ${records.length} changes:`);
for (const r of records) console.log(`  ${r.kind} | ${r.pin} | ${r.addr || '(no address)'} | ${r.from} -> ${r.to} | ${r.note}`);
const found = Object.fromEntries(Object.keys(sim.planted).map((k) => [k, records.filter((r) => r.kind === k).length]));
const same = JSON.stringify(found) === JSON.stringify(sim.planted);
console.log(`found per kind ${JSON.stringify(found)}: ${same ? 'matches what was planted' : 'DIFFERS from what was planted'}`);
console.log(`wrote ${join(out, 'parcels-table.json')} and ${join(out, 'changes.json')}`);
if (!same) process.exit(1);
