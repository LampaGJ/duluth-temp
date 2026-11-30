/** Types for scripts/lib/fixtures-assemble.mjs: the trimming of the live-feed test fixtures, and their atomic pin. */
import type { FixtureManifest } from './fixtures.mjs';
import type { InventoryValue } from './inventory-capture.mjs';
import type { LiveFeed } from './live-feeds.mjs';

export interface FixtureAnswers {
  nwsList: { features: { geometry: { coordinates: [number, number] }; properties: Record<string, unknown> }[]; pagination?: { next?: string | null } | null };
  nwsStations: { station: { id: string; provider?: string }; body: unknown }[];
  iem: { data: Record<string, unknown>[] };
  ambient: { data: Record<string, unknown>[] };
  coops: { air: unknown; water: unknown; wind: unknown };
  usgs: unknown;
  omGrid: Record<string, unknown>[];
  omPoint: Record<string, unknown>;
}

export interface AssembledFixtures {
  files: { name: string; text: string }[];
  manifest: FixtureManifest;
  manifestText: string;
  warnings: string[];
}

export const FIXTURES_DIR: string;
export function assembleFixtures(options: {
  inventory: Pick<InventoryValue, 'nws' | 'iem'>;
  answers: FixtureAnswers;
  date: string;
  onlyWind?: boolean;
  previousManifestText?: string | null;
}): AssembledFixtures;
export function fixtureAnswers(
  results: readonly { feed: LiveFeed; fetch: { status: string; stop: { code: string; message: string } | null; responses: { status: number; text: string }[] } | null }[],
): FixtureAnswers;
export function pinFixtures(root: string, assembled: AssembledFixtures): string[];
