import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The scheduled update workflow re-captures the station inventory every week and commits it, so the capture date in src/data/inventory.json moves forward
// on its own. The updater refuses a run date before a committed capture date (scripts/lib/update/due.mjs), so a test that runs scripts/update.mjs on the
// real files with a fixed date starts failing the day a newer inventory is tested, which is what stopped the workflow from 2026-12-07. A test that runs
// the script on the real files passes its date through `onOrAfterInventory`: the fixed date while it is later than the inventory capture, the capture
// date once the inventory has moved past it. No clock is read.

const repo = join(__dirname, '..', '..');

/** The capture date of the committed station inventory, YYYY-MM-DD. */
export const INVENTORY_CAPTURED_ON: string = (JSON.parse(readFileSync(join(repo, 'src/data/inventory.json'), 'utf8')) as { capturedOn: string }).capturedOn;

/** `date`, or the inventory capture date when that is later (both YYYY-MM-DD, so the strings compare as dates). */
export const onOrAfterInventory = (date: string): string => (date > INVENTORY_CAPTURED_ON ? date : INVENTORY_CAPTURED_ON);
