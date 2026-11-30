// @manipulation capture-inventory
//   in:     the station-inventory source of the data updater (registry entry `station-inventory`): the NWS station list and the IEM current rows, fetched through
//           the updater's engine (scripts/update.mjs, scripts/lib/update/run.mjs)
//   out:    src/data/inventory.json (InventorySchema, src/data/schemas.ts), which holds its own capture date as `capturedOn`
//   effect: reduces (scripts/lib/inventory-capture.mjs keeps NWS stations inside the map bounds and IEM stations inside the outer box; the registry guard refuses a
//           capture that loses more than 20 percent of a network's stations or empties one)
//
// A thin wrapper over the updater since the station inventory became one of its sources: the same arguments and the same exit codes as before.
//
//   node scripts/capture-inventory.mjs --date 2026-11-28
//
// The date is required and is written into the file as `capturedOn`; this script never reads the clock, so the same responses always produce the same bytes.
// The output is a committed, dated capture: never edit it by hand, run this script again instead. It is `node scripts/update.mjs --date <date> --only
// station-inventory --force --no-bake`: the pacing, the retries, the stop rules, the strict parse and the guard are the updater's.
//
// EXIT: 0 written (or the same bytes again); 2 usage; 1 anything else (the updater's own exit code, 1 guard refused, 3 stopped, 4 invalid, is printed above).
// Node strips the types from the schema file, so the script shares the browser's schemas.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MAP_BOUNDS, OUTER_BOUNDS } from '../src/contract.ts';
import { InventorySchema } from '../src/data/schemas.ts';
import { dayMs } from './lib/update/due.mjs';

const OUT = fileURLToPath(new URL('../src/data/inventory.json', import.meta.url));
const UPDATE = fileURLToPath(new URL('./update.mjs', import.meta.url));
const USAGE = 'usage: node scripts/capture-inventory.mjs --date YYYY-MM-DD';

const args = process.argv.slice(2);
const dateAt = args.indexOf('--date');
const capturedOn = dateAt >= 0 ? args[dateAt + 1] : undefined;
const usage = () => {
  console.error(USAGE);
  process.exit(2);
};
if (!capturedOn || !/^\d{4}-\d{2}-\d{2}$/.test(capturedOn)) usage();
try {
  dayMs(capturedOn);
} catch {
  usage();
}

const run = spawnSync(process.execPath, [UPDATE, '--date', capturedOn, '--only', 'station-inventory', '--force', '--no-bake'], { stdio: 'inherit' });
if (run.status !== 0) {
  console.error(`the updater did not pin the station inventory (exit ${run.status ?? run.signal}); ${OUT} is as it was`);
  process.exit(1);
}

// The written file is parsed again, and its two boxes must be the page's own (test/data/inventory.test.ts checks the same on the committed file).
const written = InventorySchema.parse(JSON.parse(readFileSync(OUT, 'utf8')));
const sameBox = (a, b) => a !== undefined && a.west === b.west && a.east === b.east && a.south === b.south && a.north === b.north;
if (!sameBox(written.bounds, MAP_BOUNDS) || !sameBox(written.iemBounds, OUTER_BOUNDS)) throw new Error(`${OUT} was not captured for the page's boxes (MAP_BOUNDS and OUTER_BOUNDS of src/contract.ts)`);
console.log(`wrote ${OUT}: ${written.nws.length} NWS and ${written.iem.length} IEM stations`);
