/** Types for scripts/lib/inventory-diff.mjs, so the unit tests can import it. */
export const MAX_LOSS_FRACTION: number;

/** The parts of a parsed Inventory (InventorySchema, src/data/schemas.ts) the comparison reads. */
export interface InventoryLike {
  nws: Array<{ id: string }>;
  iem: Array<{ id: string; network: string }>;
}

export interface NetworkChange {
  before: number;
  after: number;
  /** Station keys, in code-unit order. An IEM key is `id|network`. */
  added: string[];
  removed: string[];
}

export interface InventoryDiff {
  networks: { nws: NetworkChange; iem: NetworkChange };
  /** Per IEM network name (MN_ASOS, ...), for every name in either inventory. */
  iemNetworks: Record<string, NetworkChange>;
  verdict: { accept: boolean; reasons: string[] };
}

export function diffInventory(oldInv: InventoryLike, newInv: InventoryLike, options?: { maxLossFraction?: number }): InventoryDiff;
export function formatDiff(diff: InventoryDiff): string;
