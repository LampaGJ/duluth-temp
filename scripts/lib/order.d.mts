/** Types for scripts/lib/order.mjs, so the unit tests can import it. */
export interface ChunkRecord {
  grid: string;
  chunk: { x0: number; y0: number };
  resource: string;
}
export function compareCodeUnits(a: string, b: string): -1 | 0 | 1;
export function chunkKey(c: ChunkRecord): string;
export function byChunk(a: ChunkRecord, b: ChunkRecord): -1 | 0 | 1;
