/** Types for scripts/lib/live-command.mjs: the `--class now` half of scripts/update.mjs. */
import type { EngineTransport, Sleeper } from './update/engine.mjs';
import type { PageParsers } from './live-health.mjs';
import type { PageUrls } from './live-feeds.mjs';
import type { Registry } from './update/schema.mjs';

export class LiveUsageError extends Error {}

/** The page's own address builders and parsers (see scripts/lib/page-code.mjs), with the inventory schema the command parses src/data/inventory.json with. */
export type LivePage = PageUrls &
  PageParsers & {
    schemas: { InventorySchema: { parse(value: unknown): { nws: { id: string; provider: string }[]; iem: { id: string }[] } } };
  };

export interface LiveArgs {
  date: string;
  cadence: string | null;
  only: string[] | null;
  instant: string | null;
  plan: boolean;
  maxRequests: number | null;
  refreshFixtures: boolean;
  onlyWind: boolean;
}

export function runLiveCommand(options: {
  args: LiveArgs;
  root: string;
  registry: Registry;
  deps: { transport: EngineTransport; sleep: Sleeper; now: () => number; elapsedMs: () => number; loadPage: () => Promise<{ page: LivePage; close: () => Promise<void> | void }> };
}): Promise<{ exitCode: number; lines: string[] }>;
