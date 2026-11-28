// The committed station inventory (a dated capture made by scripts/capture-inventory.mjs).
// It is read as a foreign file: parsed once, on first use, so a bad file becomes a failed
// source report instead of a crash at import time.
import raw from './inventory.json';
import { InventorySchema, type Inventory } from './schemas';

let parsed: Inventory | undefined;

export function getInventory(): Inventory {
  parsed ??= InventorySchema.parse(raw);
  return parsed;
}
