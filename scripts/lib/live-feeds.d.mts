/** Types for scripts/lib/live-feeds.mjs: what the updater asks of the live browser feeds. */
import type { Registry, Source } from './update/schema.mjs';

/** The parts of the page's own code the addresses come from (see scripts/lib/page-code.mjs). */
export interface PageUrls {
  nws: { nwsObservationUrl(stationId: string): string; nwsNetwork(id: string, provider: string): { network: string; operator: string } };
  iem: { iemUrl(stations: readonly { id: string }[]): string };
  ambient: { ambientUrl(): string };
  coops: {
    COOPS_STATIONS: readonly { id: string; hasWind: boolean }[];
    coopsUrl(stationId: string, product: 'air' | 'water' | 'wind'): string;
  };
  usgs: { usgsUrl(): string };
  openMeteo: { modelFieldUrl(): string; pointEstimateUrl(lat: number, lon: number): string };
  outer: { outerFieldUrl(): string };
}

export interface InventoryStationLike {
  id: string;
  provider: string;
}

export interface FeedAsk {
  role: 'list' | 'station' | 'currents' | 'devices' | 'product' | 'iv' | 'grid' | 'point' | 'outer';
  url: string;
  station?: { id: string; provider?: string; hasWind?: boolean };
  product?: 'air' | 'water' | 'wind';
}

export interface LiveFeed {
  key: string;
  source: Source;
  asks: readonly FeedAsk[];
}

export const HEALTH_NWS_STATIONS: number;
export const LIST_LIMIT: number;
export const HEALTH_POINT: { readonly lat: number; readonly lon: number };
export function pickNwsStations<T extends InventoryStationLike>(stations: readonly T[], page: Pick<PageUrls, 'nws'>, count?: number): T[];
export function liveFeeds(options: { registry: Registry; page: PageUrls; inventory: { nws: InventoryStationLike[]; iem: { id: string }[] }; mode: 'health' | 'fixtures' }): LiveFeed[];
export function requestCount(feeds: readonly LiveFeed[]): number;
