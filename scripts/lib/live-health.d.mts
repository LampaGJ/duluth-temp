/** Types for scripts/lib/live-health.mjs: the health pass over the live browser feeds. */
import type { Engine, FetchResult } from './update/engine.mjs';
import type { LiveFeed } from './live-feeds.mjs';

/** The page's own parsers and schemas the reading uses (scripts/lib/page-code.mjs loads them; the tests pass the modules they import). */
export interface PageParsers {
  nws: { parseNws(probes: readonly unknown[], now: Date): PageReport };
  iem: { parseIem(json: unknown, inventory: readonly unknown[], now: Date): PageReport };
  ambient: { parseAmbient(json: unknown, now: Date): PageReport };
  coops: { parseCoops(probes: readonly unknown[], now: Date): PageReport };
  usgs: { parseUsgs(json: unknown, now: Date): PageReport };
  openMeteo: { parseModelField(json: unknown, now: Date): PageField; parsePointEstimate(json: unknown, lat: number, lon: number): { validAt: string } };
  outer: { parseOuterField(json: unknown, now: Date): PageField };
  schemas: { NwsStationsPageSchema: PageSchema; NwsStationFeatureSchema: PageSchema };
  http: { describeError(e: unknown): string };
}
interface PageSchema {
  safeParse(value: unknown): { success: true; data: { features: unknown[] } } | { success: false; error: unknown };
}
export interface PageReport {
  status: 'ok' | 'error' | 'pending';
  error: string | null;
  counts: { stationsInArea: number; withoutTemperature: number; unreachable: number; expired: number; refused?: number };
  readings: { observedAt: string }[];
}
export interface PageField {
  cols: number;
  rows: number;
  validAt: string;
  tempC: number[];
}

export interface FeedRun {
  feed: LiveFeed;
  fetch: FetchResult | null;
  skipped: string | null;
}

export interface HealthEntry {
  key: string;
  requests: number;
  status: 'ok' | 'error' | 'stopped' | 'skipped' | 'pending';
  code?: string;
  records: number | null;
  refused: number | null;
  newest: string | null;
  ageMin: number | null;
  note: string;
}

export function runFeeds(options: { engine: Pick<Engine, 'fetchSource'>; feeds: readonly LiveFeed[] }): Promise<FeedRun[]>;
export function healthReport(options: { results: readonly FeedRun[]; page: PageParsers; inventory: { iem: readonly unknown[] }; instant: string }): HealthEntry[];
export function healthLines(entries: readonly HealthEntry[]): string[];
export function healthExitCode(entries: readonly HealthEntry[]): 0 | 3 | 4;
