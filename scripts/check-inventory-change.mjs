// Not a manipulation: this check reads two inventory files and writes nothing, so it carries no @manipulation block.
//
// Says whether a fresh station capture may replace the committed one. It is a check a person runs by hand on two files: the scheduled
// workflow (.github/workflows/update.yml) does not call it, because the updater's own guard for `station-inventory` applies the same rule
// before it pins. The rule itself is in scripts/lib/inventory-diff.mjs (refuse when NWS or IEM loses more than 20 percent of its stations,
// or a network drops to zero).
//
//   node scripts/check-inventory-change.mjs <old.json> <new.json>
//
// Both files are parsed with InventorySchema (src/data/schemas.ts) before anything is compared.
// Prints a short summary whose first line is `counts: ...`. Exit 0 = accept, 1 = refuse, 2 = usage or parse error.
import { readFileSync } from 'node:fs';
import { InventorySchema } from '../src/data/schemas.ts';
import { diffInventory, formatDiff } from './lib/inventory-diff.mjs';

const [oldPath, newPath, ...extra] = process.argv.slice(2);
if (!oldPath || !newPath || extra.length > 0) {
  console.error('usage: node scripts/check-inventory-change.mjs <old.json> <new.json>');
  process.exit(2);
}

function load(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    console.error(`cannot read ${path}: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    console.error(`${path} is not JSON: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
  const parsed = InventorySchema.safeParse(json);
  if (!parsed.success) {
    console.error(`${path} does not match InventorySchema: ${parsed.error.message}`);
    process.exit(2);
  }
  return parsed.data;
}

const diff = diffInventory(load(oldPath), load(newPath));
console.log(formatDiff(diff));
process.exit(diff.verdict.accept ? 0 : 1);
