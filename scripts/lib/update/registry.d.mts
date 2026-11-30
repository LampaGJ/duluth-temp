/** Types for scripts/lib/update/registry.mjs: the parsed source registry. */
import type { Pair, Registry, Source } from './schema.mjs';

export const MAP_BOX: Readonly<{ west: number; east: number; south: number; north: number }>;
export const INTERVAL_DAYS: Readonly<{ property: number; stationInventory: number; ways: number; rare: number }>;
export const PARCEL_ID_QUERY_KEYS: readonly string[];
export function rawQuery(url: string): { url: string; params: Pair[] };
export function registryValue(): { hosts: Registry['hosts']; sources: unknown[] };
export function loadRegistry(): Registry;
export function sourceByKey(registry: Registry, key: string): Source;
