/** Types for scripts/lib/update/plan.mjs: the pure request planners. */
import type { Registry, Source, SourceKind, TileCrop } from './schema.mjs';

export interface PlanRequest {
  /** sha256 of method, URL, the headers that matter and the body. */
  id: string;
  source: string;
  label: string;
  /** `ENGINE` for a query engine run (DuckDB, PDAL): not an HTTP request. */
  method: 'GET' | 'POST' | 'ENGINE';
  url: string;
  headers: Record<string, string>;
  body: string | null;
  /** Statuses besides 200 that count as an answer to this request (a browser-live feed's `acceptStatuses`); absent when there are none. Not part of `id`. */
  accept?: number[];
}

/** What the engine hands back for one request: the status and the body as text ('' for a binary body). */
export interface PlanResponse {
  request: PlanRequest;
  status: number;
  text: string;
}

export type PlanStep = { type: 'request'; request: PlanRequest } | { type: 'done' } | { type: 'stop'; reason: string };

/** `inventory`: the parsed src/data/inventory.json, for the per-station live feeds. */
export interface PlanContext {
  inventory?: { nws: { id: string }[]; iem: { id: string }[] };
}

export function isStaticKind(kind: SourceKind): boolean;
export function requestId(request: { method: string; url: string; headers?: Record<string, string>; body?: string | null }): string;
export function hostOf(registry: Registry, url: string): string | null;
export function queryUrl(url: string, pairs: [string, string][], encoding: 'search-params' | 'raw'): string;
export function tilesFor(crop: TileCrop, tileSize: number): { z: number; x: number; y: number }[];
export function overpassRequest(source: Source, attempt?: number): PlanRequest;
export function answeringRequests(source: Source, planned: PlanRequest): PlanRequest[];
export function planStatic(source: Source, options?: { date?: string | null; context?: PlanContext }): PlanRequest[];
export function nextStep(source: Source, responses: readonly PlanResponse[], options?: { context?: PlanContext }): PlanStep;
export function keptRecords(source: Source, responses: readonly PlanResponse[]): unknown[];
export function completeness(source: Source, responses: readonly PlanResponse[], options?: { context?: PlanContext }): { complete: boolean; reason: string };
