/** Types for scripts/lib/update/engine.mjs: the fetch engine of the data updater. */
import type { z } from 'zod';
import type { PlanContext, PlanRequest, PlanResponse } from './plan.mjs';
import type { Registry, Source } from './schema.mjs';

export const RETRY_AFTER_CAP_MS: number;
export const JOURNAL: string;
export function stagedName(index: number): string;

export interface JournalLine {
  index: number;
  id: string;
  label: string;
  status: number;
  bytes: number;
  sha256: string;
  binary: boolean;
}
export const JournalLineSchema: z.ZodType<JournalLine>;

/** What the engine hands the transport: the request with the User-Agent and the host headers merged in. */
export interface TransportRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
  request: PlanRequest;
}
export interface TransportResponse {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
}
export type EngineTransport = (request: TransportRequest) => Promise<TransportResponse>;
export type Sleeper = (ms: number, why: string) => Promise<void>;

export interface StagingIo {
  read(rel: string): Uint8Array | null;
  write(rel: string, bytes: Uint8Array): void;
  append(rel: string, text: string): void;
  remove(rel: string): void;
  root: string;
}
export function nodeStagingIo(root: string): StagingIo;

export interface FakeClock {
  waits: { ms: number; why: string }[];
  now: () => number;
  sleep: Sleeper;
  tick: () => void;
}
export function fakeClock(options?: { requestCostMs?: number }): FakeClock;

export function looksLikeBotCheck(text: string): boolean;
export function retryAfterMs(value: string | undefined): number | null;

export type StopCode =
  'refused' | 'bot-check' | 'retries-exhausted' | 'transport-error' | 'status' | 'budget' | 'host-budget' | 'source-budget' | 'plan' | 'unknown-host' | 'not-http' | 'engine-failed';

/** What the engine hands a query engine runner: the engine, its text (the SQL), the scratch file the engine writes its answer to (or null: standard output) and the plan request. */
export interface EngineQuery {
  engine: 'duckdb' | 'pdal';
  text: string;
  output: string | null;
  request: PlanRequest;
}
/** Runs one query engine and returns its answer as bytes; throws what the engine said when it fails (./runners.mjs). */
export type EngineRunner = (query: EngineQuery) => Promise<{ body: Uint8Array }>;

export interface FetchResult {
  key: string;
  status: 'complete' | 'stopped';
  stop: { code: StopCode; message: string } | null;
  /** HTTP requests made in this invocation (retries included). */
  requests: number;
  /** The same requests by host name (counts only). */
  hosts: Record<string, number>;
  /** Batches taken from staging instead of asked again. */
  reused: number;
  bytes: number;
  batches: (JournalLine & { reused: boolean })[];
  responses: PlanResponse[];
  /** For a stopped source: the next request's label and, for a static plan, how many batches are left. */
  remaining: { batches: number | null; next: string } | null;
}

export interface Engine {
  fetchSource(source: Source, options?: { context?: PlanContext }): Promise<FetchResult>;
  requestsMade(): number;
  runKey: string;
}

export function createEngine(options: {
  registry: Registry;
  transport: EngineTransport;
  sleep: Sleeper;
  now: () => number;
  io: StagingIo;
  runKey: string;
  maxRequests: number;
  userAgent?: string;
  onRequestDone?: () => void;
  /** Runs a query engine for an `ENGINE` request; without it such a request stops the source as `not-http`. */
  runEngine?: EngineRunner | null;
  onBatch?: (batch: { source: string; index: number; label: string; reused: boolean; planned: number | null }) => void;
}): Engine;

export function readStaged(io: StagingIo, runKey: string, sourceKey: string): (JournalLine & { body: Uint8Array })[];
