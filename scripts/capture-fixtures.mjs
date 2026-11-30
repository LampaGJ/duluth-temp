// @manipulation capture-fixtures
//   in:     one real response per feed (NWS, IEM, Ambient, CO-OPS air, water and wind, USGS, Open-Meteo) and src/data/inventory.json, fetched through the data updater's
//           engine (scripts/update.mjs --class now --refresh-fixtures)
//   out:    trimmed copies in test/fixtures/, each read by the tests through the same schemas as the live code, and test/fixtures/manifest.json, moved into place together
//   effect: reduces (scripts/lib/fixtures-assemble.mjs keeps a few records and only the fields the schemas read; nothing is edited by hand)
//
// A thin wrapper over the updater since the live feeds became part of it: the same arguments and the same exit codes as before.
//
//   node scripts/capture-fixtures.mjs --date 2026-11-28
//   node scripts/capture-fixtures.mjs --date 2026-11-28 --only-wind
//
// Wind lives in its own fixtures (`*-wind.json`), so adding wind never shifts the values the temperature tests pin. `--only-wind` fetches every feed again but writes
// only the wind fixtures, leaving the temperature fixtures byte for byte as they are (a full run re-captures all of them, and the tests that pin their values then
// need the new numbers).
//
// The date is required and goes into test/fixtures/manifest.json; this script never reads the clock. The trimming (scripts/lib/fixtures-assemble.mjs) is the only
// thing that changes a response. Never edit a fixture by hand: change that file and run this script again.
//
// Each fixture is parsed with the page's own raw schema for its feed (scripts/lib/fixtures.mjs, which imports src/data/schemas.ts) the moment it is made, and nothing is
// written until every fixture and the manifest have passed: a response the page could not read stops the run with a message that names the fixture, the path inside it
// and the keys that arrived, and no fixture is saved. It is `node scripts/update.mjs --date <date> --class now --refresh-fixtures [--only-wind]`.
//
// EXIT: 0 written; 2 usage; 1 anything else (the updater's own exit code, 3 stopped by a publisher, 4 an answer the page could not read, is printed above).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dayMs } from './lib/update/due.mjs';

const UPDATE = fileURLToPath(new URL('./update.mjs', import.meta.url));
const USAGE = 'usage: node scripts/capture-fixtures.mjs --date YYYY-MM-DD [--only-wind]';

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

const run = spawnSync(process.execPath, [UPDATE, '--date', capturedOn, '--class', 'now', '--refresh-fixtures', ...(args.includes('--only-wind') ? ['--only-wind'] : [])], { stdio: 'inherit' });
if (run.status !== 0) {
  console.error(`the updater did not write the fixtures (exit ${run.status ?? run.signal}); test/fixtures is as it was`);
  process.exit(1);
}
