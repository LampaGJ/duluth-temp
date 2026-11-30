/** Types for scripts/lib/update/schema.mjs: the shape of the data updater's source registry. */
import type { z } from 'zod';

export type SourceKind = 'document' | 'paged' | 'counted-paged' | 'keyword-fanout' | 'overpass' | 'tiles' | 'engine-query' | 'browser-live' | 'chained' | 'derived' | 'authored';
export type CadenceClass = 'now' | 'hourly' | 'daily' | 'weekly' | 'quarterly' | 'manual';
export const SOURCE_KINDS: readonly SourceKind[];
export const KIND_NOTES: Readonly<Record<'chained' | 'derived' | 'authored', string>>;
export const CADENCE_CLASSES: readonly CadenceClass[];

export type Pair = [string, string];

export interface Host {
  baseUrl: string;
  minIntervalMs: number;
  budgetPerRun: number;
  budgetUnit: 'requests' | 'points';
  stopStatuses: number[];
  transientStatuses: 'any-failure' | number[];
  retry: { attempts: number; waitMs: number };
  headers: Record<string, string>;
  concurrency: number;
  note: string | null;
}

export interface ArcgisQuery {
  name: string;
  url: string;
  params: Pair[];
  encoding: 'search-params' | 'raw';
  paging: 'offset' | 'next-link' | 'none';
  pagingAt: number | null;
}

export interface TileCrop {
  name: string;
  zoom: number;
  originPx: { x: number; y: number };
  width: number;
  height: number;
}

export type SourceRequest =
  | { kind: 'document'; requests: { method: 'GET' | 'POST'; url: string; body: string | null }[] }
  | { kind: 'paged'; pageSize: number; maxPages: number; stopRule: 'short-page' | 'no-transfer-limit'; queries: ArcgisQuery[] }
  | {
      kind: 'counted-paged';
      mode: 'arcgis-ids' | 'arcgis-count' | 'arcgis-id-ranges' | 'portal';
      url: string;
      params: Pair[];
      countParams: Pair[];
      encoding: 'search-params' | 'raw';
      idField: string;
      pageSize: number;
      maxPages: number;
      portal: { criteriaPath: string; searchPath: string; body: 'rental-roster'; keep: 'rental' } | null;
    }
  | {
      kind: 'keyword-fanout';
      url: string;
      criteriaPath: string;
      searchPath: string;
      citySource: 'inspections' | 'permits';
      filterModule: number;
      keywords: string[];
      pageSize: number;
      maxPagesPerKeyword: number;
    }
  | { kind: 'overpass'; servers: string[]; query: string; queryFrom: 'script' | 'lib' | 'authored'; timeoutMs: number; rotate?: boolean }
  | { kind: 'tiles'; urlTemplate: string; tileSize: number; crops: TileCrop[] }
  | { kind: 'engine-query'; engine: 'duckdb' | 'pdal'; text: string; output?: string | null }
  | {
      kind: 'browser-live';
      urls: string[];
      urlPattern: string;
      params: Pair[];
      perStation: 'nws' | 'iem' | null;
      points: number | null;
      everyMs: number | null;
      timeoutMs: number;
      /** Statuses besides 200 the page reads as an answer (NWS 404, CO-OPS 400); the engine stages them like a 200. */
      acceptStatuses: number[];
    }
  | { kind: 'chained'; chain: 'legistar-liquor'; firstUrl: string; lastUrl: string; maxTried: number; listLimit: number }
  | { kind: 'derived'; from: string[] }
  | { kind: 'authored'; file: string };

export type Freshness = { unit: 'days'; value: number } | { unit: 'minutes'; value: number } | { unit: 'manual' };

export interface Source {
  key: string;
  title: string;
  publisher: string;
  kind: SourceKind;
  cadence: CadenceClass;
  freshness: Freshness;
  hosts: string[];
  budget: number;
  request: SourceRequest;
  schemas: { name: string; path: string }[];
  fieldsKept: string[];
  outputs: { path: string; store: 'committed' | 'cache' }[];
  manifest: { path: string; form: string | null } | null;
  capture: string | null;
  bakes: string[];
  readBy: string[];
  fetchedWith: string | null;
  refreshKey: string | null;
  terms: string;
  credit: string;
  note: string | null;
  /** The bulk-route probe's result for this source: the route found, the decision and why. */
  bulkRoute: BulkRoute;
  /** True once the fetch engine fetches it; false: scripts/update.mjs delegates to `capture`. */
  viaUpdater: boolean;
  assembly: Assembly | null;
  guard: Guard | null;
  changeHook: { path: string; name: string; runBy: string } | null;
  /** A source a routine refresh must never run: why, the command a maintainer runs and what they check afterwards. */
  manual?: ManualRun | null;
  /** A source on hold for the maintainer's decision: never fetched by any run; null for every other source. */
  hold?: { reason: string } | null;
}

export interface BulkRoute {
  /** The day the probe ran (or, for `not-probed`, the day the registry was read), YYYY-MM-DD. */
  probedOn: string;
  /** The route in one sentence, or "none". */
  found: string;
  decision: 'adopted' | 'not-adopted' | 'none-found' | 'not-probed';
  reason: string;
}

export interface ManualRun {
  reason: string;
  command: string;
  check: string;
}

export interface Assembly {
  records: 'features' | 'portal' | 'overpass-elements' | 'json-array' | 'tiles';
  schema: { name: string; path: string } | null;
  fields: string[] | null;
  sortBy: string[];
  shape: 'array' | 'groups' | 'ndjson' | 'store';
  /** The pure function that writes the pinned text from the staged answers (see `Assembly` in schema.mjs); null or absent: the declarative rules. */
  finish?: { name: string; path: string } | null;
}

export interface GuardCollection {
  name: string;
  path: string;
  key: string[];
  groupBy: string | null;
  groupLabel: string | null;
}
export interface Guard {
  maxLossShare: number;
  noun: string;
  collections: GuardCollection[];
}

export interface Registry {
  hosts: Record<string, Host>;
  sources: Source[];
}

export const HostSchema: z.ZodType<Host>;
export const SourceSchema: z.ZodType<Source>;
export const RegistrySchema: z.ZodType<Registry>;
export function parseRegistry(value: unknown): Registry;
