// @pocTriage: not a throwaway. What the updater asks of the live browser feeds when it is not the page asking (issue #58, item now-data-through-registry):
// the addresses of the health pass (one request per feed) and of the fixture refresh (every request scripts/capture-fixtures.mjs used to make), as derived
// registry sources the fetch engine can run. Pure: no network, no clock, no file access.
//
// Every address comes from the page's own builders (`page`, below), never retyped: the station list address from scripts/lib/inventory-capture.mjs, the others
// from src/data/sources/*.ts, src/data/openMeteo.ts and src/data/outerModel.ts. The page's code is loaded by scripts/lib/page-code.mjs (through Vite, because it
// imports its own files without an extension); the tests pass the modules they import.
//
// `page` is `{ nws: { nwsObservationUrl, nwsNetwork }, iem: { iemUrl }, ambient: { ambientUrl }, coops: { COOPS_STATIONS, coopsUrl }, usgs: { usgsUrl },
// openMeteo: { modelFieldUrl, pointEstimateUrl }, outer: { outerFieldUrl } }`.
import { nwsStationsUrl } from './inventory-capture.mjs';

/** How many NWS stations the health pass asks: the station list answers once and then three stations, not all of the inventory. */
export const HEALTH_NWS_STATIONS = 3;
/** The page size of the station list the health pass and the fixtures ask (the capture of the inventory asks 500). */
export const LIST_LIMIT = 3;
/** The point of the one-point Open-Meteo request of the health pass and of the point fixtures (the middle of Duluth). */
export const HEALTH_POINT = Object.freeze({ lat: 46.7867, lon: -92.1005 });

const liveSource = (registry, key) => {
  const s = registry.sources.find((x) => x.key === key);
  if (!s || s.request.kind !== 'browser-live') throw new Error(`the registry has no browser-live source ${key}`);
  return s;
};

/** A registry source asked for exactly `urls`, in order (the address of each is the engine's request; `budget` is their number, so nothing is asked twice). */
const derive = (source, urls) => ({ ...source, budget: Math.max(urls.length, 1), request: { ...source.request, urls, perStation: null } });

/** One feed: its key, the derived source the engine runs, and `asks`: for each address, what it is (so the answer can be read back). */
const feed = (registry, key, asks) =>
  Object.freeze({
    key,
    source: derive(
      liveSource(registry, key),
      asks.map((a) => a.url),
    ),
    asks,
  });

/** The stations the health pass asks: the first three airport stations (their ids are four letters, `nwsNetwork` calls them ASOS/AWOS) of the inventory, else the first three. */
export function pickNwsStations(stations, page, count = HEALTH_NWS_STATIONS) {
  const airports = stations.filter((s) => page.nws.nwsNetwork(s.id, s.provider).network === 'ASOS/AWOS');
  return (airports.length >= count ? airports : stations).slice(0, count);
}

/** The point request of the fixtures: the page's one-point address with the wind variables of the grid request, because the point fixtures hold wind. */
function fixturePointUrl(page) {
  const prefix = page.openMeteo.pointEstimateUrl(HEALTH_POINT.lat, HEALTH_POINT.lon).split('&current=')[0];
  const grid = page.openMeteo.modelFieldUrl();
  return `${prefix}${grid.slice(grid.indexOf('&current='))}`;
}

/**
 * The feeds of a run, in the order they are asked. `mode` `health`: one request per feed (the station list and three stations for NWS; all three CO-OPS products;
 * the model grid, one point and the outer grid for Open-Meteo). `mode` `fixtures`: what scripts/capture-fixtures.mjs asked (the station list, every inventory
 * station, no outer grid, and the point with wind).
 */
export function liveFeeds({ registry, page, inventory, mode }) {
  if (mode !== 'health' && mode !== 'fixtures') throw new Error(`a run of the live feeds is a health pass or a fixture refresh, not ${JSON.stringify(mode)}`);
  const health = mode === 'health';
  const stations = health ? pickNwsStations(inventory.nws, page) : inventory.nws;
  const coopsJobs = (health ? page.coops.COOPS_STATIONS : page.coops.COOPS_STATIONS.slice(0, 1)).flatMap((station) =>
    (health && !station.hasWind ? ['air', 'water'] : ['air', 'water', 'wind']).map((product) => ({ station, product })),
  );
  const feeds = [
    feed(registry, 'weather-nws', [{ role: 'list', url: nwsStationsUrl(LIST_LIMIT) }, ...stations.map((station) => ({ role: 'station', station, url: page.nws.nwsObservationUrl(station.id) }))]),
    feed(registry, 'weather-iem', [{ role: 'currents', url: page.iem.iemUrl(inventory.iem) }]),
    feed(registry, 'weather-ambient', [{ role: 'devices', url: page.ambient.ambientUrl() }]),
    feed(
      registry,
      'weather-coops',
      coopsJobs.map((job) => ({ role: 'product', ...job, url: page.coops.coopsUrl(job.station.id, job.product) })),
    ),
    feed(registry, 'weather-usgs', [{ role: 'iv', url: page.usgs.usgsUrl() }]),
    feed(registry, 'openmeteo-grid', [{ role: 'grid', url: page.openMeteo.modelFieldUrl() }]),
    feed(registry, 'openmeteo-point', [{ role: 'point', url: health ? page.openMeteo.pointEstimateUrl(HEALTH_POINT.lat, HEALTH_POINT.lon) : fixturePointUrl(page) }]),
  ];
  if (health) feeds.push(feed(registry, 'openmeteo-outer', [{ role: 'outer', url: page.outer.outerFieldUrl() }]));
  return feeds;
}

/** The number of requests a run of these feeds may make: one per address. */
export const requestCount = (feeds) => feeds.reduce((n, f) => n + f.asks.length, 0);
