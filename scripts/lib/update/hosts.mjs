// @pocTriage: not a throwaway. The hosts table of the data updater's source registry (issue #58): each publisher host's courtesy rules, declared once.
// Pure data. The values follow what today's capture scripts do (cited per host); where two scripts on one host differ, the slower pace is kept and the
// difference is written in `note`.
import { RETRY_WAIT_MS as PORTAL_RETRY_WAIT_MS, MAX_ATTEMPTS as PORTAL_ATTEMPTS, TRANSIENT_STATUSES } from '../portal-retry.mjs';
import { ROSTER_HEADERS } from '../rental-roster.mjs';
import { LIVE_LIMITS } from './registry-live.mjs';

/** Every host stops at once on a refusal: 403 Forbidden and 429 Too Many Requests are never asked again. */
const REFUSALS = Object.freeze([403, 429]);

/** One request at a time per host, unless `concurrency` says otherwise (the terrain tiles: four, as scripts/build-terrain.mjs does today). */
const host = (over) => ({ budgetUnit: 'requests', stopStatuses: [...REFUSALS], headers: {}, concurrency: 1, note: null, ...over });

export const HOSTS = Object.freeze({
  // scripts/capture-parcels.mjs and scripts/capture-tax-forfeit.mjs: 1.5 s apart, a failed request asked once more after 10 s. capture-openspace.mjs: 1.5 s.
  'stlouis-county': host({
    baseUrl: 'https://gis.stlouiscountymn.gov',
    minIntervalMs: 1500,
    budgetPerRun: 80,
    transientStatuses: 'any-failure',
    retry: { attempts: 2, waitMs: 10_000 },
    note: 'the open-space layers now go through the engine, which asks a failed request once more and then stops that source (the old capture-openspace.mjs counted a second failure across all four layers, MAX_REFUSALS 2); the parcel and tax captures allow one repeat per request',
  }),
  // scripts/lib/city-capture.mjs and scripts/capture-rental-licences.mjs: 1.2 s apart, the tenant headers, scripts/lib/portal-retry.mjs.
  'duluth-portal': host({
    baseUrl: 'https://eplace.duluthmn.gov',
    minIntervalMs: 2000,
    budgetPerRun: 60,
    transientStatuses: [...TRANSIENT_STATUSES],
    retry: { attempts: PORTAL_ATTEMPTS, waitMs: PORTAL_RETRY_WAIT_MS },
    headers: { ...ROSTER_HEADERS },
    note: 'an answer that is not the portal JSON (a bot check, an error page) stops the source at once; 2 s apart (the old scripts used 1.2 s) because the portal was queried heavily on 2026-11-30 and answered 401 once',
  }),
  // capture-openspace.mjs (parks, 1.5 s, retry after 10 s) and capture-ways.mjs (trails, one request, retry after 5 s).
  'arcgis-utility': host({
    baseUrl: 'https://utility.arcgis.com',
    minIntervalMs: 1500,
    budgetPerRun: 20,
    transientStatuses: 'any-failure',
    retry: { attempts: 2, waitMs: 10_000 },
    note: 'the parks pages and the trails request go through the engine and wait 10 s before their one repeat (the old capture-ways.mjs waited 5 s for the trails)',
  }),
  // The city stream pages (streams-city, through the engine): 3 s apart, one repeat after 5 s, as capture-ways.mjs did.
  'duluth-maps': host({ baseUrl: 'https://maps.duluthmn.gov', minIntervalMs: 3000, budgetPerRun: 10, transientStatuses: 'any-failure', retry: { attempts: 2, waitMs: 5000 } }),
  // capture-lines.mjs and capture-areas.mjs went back to back, no repeat (fetchBytes throws and the capture stops); through the engine: 1 s apart, no repeat.
  tigerweb: host({
    baseUrl: 'https://tigerweb.geo.census.gov',
    minIntervalMs: 1000,
    budgetPerRun: 10,
    transientStatuses: [],
    retry: { attempts: 1, waitMs: 0 },
    note: 'the old captures asked the TIGERweb layers back to back with no pause; the engine waits 1 s between requests and does not ask a failed request again',
  }),
  // capture-lines.mjs, capture-areas.mjs, capture-airports.mjs: three attempts rotating the two servers, 5 s apart; capture-ways.mjs and capture-places.mjs: two attempts on this server, 60 s apart.
  'overpass-main': host({
    baseUrl: 'https://overpass-api.de',
    minIntervalMs: 5000,
    budgetPerRun: 12,
    transientStatuses: 'any-failure',
    retry: { attempts: 2, waitMs: 60_000 },
    note: 'a partial answer (a `remark`) counts as a failed attempt; the old line, area and airport captures rotated to overpass-kumi with 5 s between attempts, and through the engine the bridges, airports, aerodrome and district streets ask this server only, once more after the 60 s wait',
  }),
  'overpass-kumi': host({ baseUrl: 'https://overpass.kumi.systems', minIntervalMs: 5000, budgetPerRun: 6, transientStatuses: 'any-failure', retry: { attempts: 1, waitMs: 5000 } }),
  // capture-neighborhoods.mjs: one request, no repeat.
  'arcgis-online': host({ baseUrl: 'https://services.arcgis.com', minIntervalMs: 0, budgetPerRun: 3, transientStatuses: [], retry: { attempts: 1, waitMs: 0 } }),
  // capture-areas.mjs: one request, no repeat.
  'superior-gis': host({ baseUrl: 'https://portal.superiordcgis.org', minIntervalMs: 0, budgetPerRun: 3, transientStatuses: [], retry: { attempts: 1, waitMs: 0 } }),
  // capture-liquor-licences.mjs: 1.3 s apart across both council hosts, one repeat after 10 s.
  'legistar-api': host({ baseUrl: 'https://webapi.legistar.com', minIntervalMs: 1300, budgetPerRun: 12, transientStatuses: 'any-failure', retry: { attempts: 2, waitMs: 10_000 } }),
  'legistar-files': host({ baseUrl: 'https://duluth-mn.legistar1.com', minIntervalMs: 1300, budgetPerRun: 4, transientStatuses: 'any-failure', retry: { attempts: 2, waitMs: 10_000 } }),
  // capture-buildings.mjs: one DuckDB query over the public Parquet release; DuckDB does its own reads.
  'overture-s3': host({
    baseUrl: 's3://overturemaps-us-west-2',
    minIntervalMs: 0,
    budgetPerRun: 1,
    transientStatuses: [],
    retry: { attempts: 1, waitMs: 0 },
    note: 'one engine query; the request count inside DuckDB is not ours to pace',
  }),
  // build-terrain.mjs: the elevation tiles, four at a time (CONCURRENCY 4).
  'terrarium-s3': host({ baseUrl: 'https://s3.amazonaws.com', minIntervalMs: 0, budgetPerRun: 60, transientStatuses: 'any-failure', retry: { attempts: 3, waitMs: 0 }, concurrency: 4 }),
  // build-imagery.mjs: one exportImage request per crop.
  naip: host({ baseUrl: 'https://imagery.nationalmap.gov', minIntervalMs: 0, budgetPerRun: 4, transientStatuses: [], retry: { attempts: 1, waitMs: 0 } }),
  // build-canopy.mjs: the EPT resources through PDAL, and the footprint index once.
  'usgs-lidar': host({
    baseUrl: 'https://s3-us-west-2.amazonaws.com',
    minIntervalMs: 0,
    budgetPerRun: 1,
    transientStatuses: [],
    retry: { attempts: 1, waitMs: 0 },
    note: 'PDAL reads the point tiles itself',
  }),
  'github-raw': host({ baseUrl: 'https://raw.githubusercontent.com', minIntervalMs: 0, budgetPerRun: 1, transientStatuses: [], retry: { attempts: 1, waitMs: 0 } }),
  // scripts/capture-inventory.mjs (three attempts, no wait) and the page (src/data/sources/*.ts, src/data/http.ts: one try, 20 s timeout).
  nws: host({ baseUrl: 'https://api.weather.gov', minIntervalMs: 0, budgetPerRun: 80, transientStatuses: 'any-failure', retry: { attempts: 3, waitMs: 0 } }),
  iem: host({ baseUrl: 'https://mesonet.agron.iastate.edu', minIntervalMs: 0, budgetPerRun: 12, transientStatuses: 'any-failure', retry: { attempts: 3, waitMs: 0 } }),
  ambient: host({ baseUrl: 'https://lightning.ambientweather.net', minIntervalMs: 0, budgetPerRun: 4, transientStatuses: [], retry: { attempts: 1, waitMs: 0 } }),
  coops: host({ baseUrl: 'https://api.tidesandcurrents.noaa.gov', minIntervalMs: 0, budgetPerRun: 6, transientStatuses: [], retry: { attempts: 1, waitMs: 0 } }),
  'usgs-water': host({ baseUrl: 'https://waterservices.usgs.gov', minIntervalMs: 0, budgetPerRun: 4, transientStatuses: [], retry: { attempts: 1, waitMs: 0 } }),
  // src/ui/refresh.ts: the model provider counts points, not requests; MODEL_POINT_CAP of a rolling 24 hours.
  'open-meteo': host({
    baseUrl: 'https://api.open-meteo.com',
    minIntervalMs: 0,
    budgetPerRun: LIVE_LIMITS.openMeteo.modelPointCap,
    budgetUnit: 'points',
    transientStatuses: [],
    retry: { attempts: 1, waitMs: 0 },
    note: 'the budget is MODEL_POINT_CAP of src/ui/refresh.ts over a rolling 24 hours; a clicked point may use up to PRIORITY_POINT_CAP',
  }),
});
