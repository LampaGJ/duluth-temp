/** Types for scripts/lib/inventory-capture.mjs: the parse and assembly of the station inventory. */
import type { Source } from './update/schema.mjs';

export const IEM_NETWORKS: readonly string[];
export function nwsStationsUrl(limit: number): string;
export function iemNetworkUrl(network: string): string;

export interface NwsInventoryStation {
  id: string;
  name: string;
  lat: number;
  lon: number;
  elevM: number | null;
  provider: string;
}
export interface IemInventoryStation {
  id: string;
  network: string;
  name: string;
  lat: number;
  lon: number;
}

export function nwsStations(pages: readonly unknown[]): { stations: NwsInventoryStation[]; seen: number };
export function iemStations(envelopes: Record<string, unknown>): { stations: IemInventoryStation[]; perNetwork: Record<string, { rows: number; kept: number }> };

export interface InventoryValue {
  capturedOn: string;
  bounds: { west: number; east: number; south: number; north: number };
  iemBounds?: { west: number; east: number; south: number; north: number };
  nws: NwsInventoryStation[];
  iem: IemInventoryStation[];
}
export function buildInventory(options: { capturedOn: string; nwsPages: readonly unknown[]; iemEnvelopes: Record<string, unknown> }): InventoryValue;
export function inventoryText(inventory: InventoryValue): string;
export function finishInventory(answers: readonly string[], context: { source: Source; date: string }): { text: string; records: number };
