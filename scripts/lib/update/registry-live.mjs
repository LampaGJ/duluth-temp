// @pocTriage: not a throwaway. The live browser feeds of the data updater's source registry (issue #58): the eight `browser-live` entries.
// This file imports nothing, on purpose: scripts/build-live-config.mjs generates the browser's own module (src/data/liveConfig.generated.ts) from these
// values, and the page must not pull in any script-only code. test/update-registry.test.ts checks every address and cadence here against the page's own
// code, and test/live-config.test.ts checks that the generated module is current and that every constant the page reads equals the value here.

const MIN = 60_000;
/** src/data/http.ts REQUEST_TIMEOUT_MS. */
const TIMEOUT_MS = 20_000;
/** src/ui/refresh.ts SNAPSHOT_EVERY_MS: the station feeds. */
const SNAPSHOT_EVERY_MS = 5 * MIN;

/** The two Open-Meteo grids the page asks for, in columns and rows (src/data/openMeteo.ts GRID_COLS and GRID_ROWS; src/data/outerModel.ts OUTER_GRID_COLS and OUTER_GRID_ROWS). */
const MODEL_GRID = Object.freeze({ cols: 13, rows: 11 });
const OUTER_GRID = Object.freeze({ cols: 17, rows: 17 });

/**
 * The numbers of the live feeds that are not one feed's own: the model provider's limits, the page's point budget and the slower timers. The generated
 * browser module (scripts/build-live-config.mjs) carries them, and src/ui/refresh.ts, src/data/outerModel.ts and src/data/snapshot.ts read them from it.
 * - `dailyPointLimit` and `hourlyPointLimit`: what Open-Meteo's free tier allows; a grid request counts one point per grid point.
 * - `windowMs`, `modelPointCap`, `priorityPointCap`: the rolling window the page counts points over and the two caps it keeps under the limit (the model layer
 *   stops at the first, the outer grid and a clicked point at the second).
 * - `outerRetryMs`: after a failed outer grid request the next try comes this much later. `outerUrlLimit`: the longest request address sent.
 * - `ambientOuterEveryMs`: how often the outer Ambient box (about 1 MB) is asked for.
 */
export const LIVE_LIMITS = Object.freeze({
  openMeteo: Object.freeze({
    dailyPointLimit: 10_000,
    hourlyPointLimit: 5_000,
    windowMs: 24 * 60 * MIN,
    modelPointCap: 9_000,
    priorityPointCap: 9_500,
    outerRetryMs: 5 * MIN,
    outerUrlLimit: 7_500,
    modelGrid: MODEL_GRID,
    outerGrid: OUTER_GRID,
  }),
  ambientOuterEveryMs: 15 * MIN,
});

/** The bulk-route probe's result for a live feed (issue #59; `BulkRoute` in ./schema.mjs): the day of the probe, the route found, the decision, why. */
const route = (decision, found, reason) => ({ probedOn: '2026-11-30', found, decision, reason });

const weather = (over) => ({
  publisher: '',
  kind: 'browser-live',
  cadence: 'now',
  freshness: { unit: 'minutes', value: 5 },
  schemas: [],
  fieldsKept: [],
  outputs: [],
  manifest: null,
  capture: null,
  bakes: [],
  fetchedWith: null,
  refreshKey: null,
  terms: 'not recorded in this repository',
  note: null,
  ...over,
});

export const LIVE_SOURCES = Object.freeze([
  weather({
    key: 'weather-nws',
    bulkRoute: route(
      'none-found',
      'none: the zone route returns a time series, not the latest reading of each station, so no batch route replaces the one request per station (28 a refresh)',
      'the page could skip the 17 stations IEM also serves, but it keeps every reading and shows the NWS reading first, so dropping it changes what a visitor sees',
    ),
    title: 'National Weather Service stations',
    publisher: 'National Weather Service (NOAA)',
    hosts: ['nws'],
    budget: 80,
    request: {
      kind: 'browser-live',
      urls: [],
      urlPattern: 'https://api.weather.gov/stations/{id}/observations/latest',
      params: [],
      perStation: 'nws',
      acceptStatuses: [404],
      points: null,
      everyMs: SNAPSHOT_EVERY_MS,
      timeoutMs: TIMEOUT_MS,
    },
    schemas: [
      { name: 'NwsObservationSchema', path: 'src/data/schemas.ts' },
      { name: 'NwsWindSchema', path: 'src/data/schemas.ts' },
    ],
    fieldsKept: ['temperature', 'windSpeed', 'windDirection', 'windGust', 'timestamp'],
    readBy: ['src/data/sources/nws.ts'],
    credit: 'National Weather Service',
  }),
  weather({
    key: 'weather-iem',
    bulkRoute: route(
      'not-probed',
      'none needed: the page already asks for every inventory station in one request (the registry was read, the probe did not query this call)',
      'one request for many stations is the bulk route',
    ),
    title: 'Iowa Environmental Mesonet',
    publisher: 'Iowa Environmental Mesonet (mesonet.agron.iastate.edu)',
    hosts: ['iem'],
    budget: 1,
    request: {
      kind: 'browser-live',
      urls: [],
      urlPattern: 'https://mesonet.agron.iastate.edu/api/1/currents.json?station={id}&station={id}...',
      params: [],
      perStation: 'iem',
      points: null,
      everyMs: SNAPSHOT_EVERY_MS,
      timeoutMs: TIMEOUT_MS,
    },
    schemas: [
      { name: 'IemCurrentsSchema', path: 'src/data/schemas.ts' },
      { name: 'IemRowSchema', path: 'src/data/schemas.ts' },
      { name: 'IemWindSchema', path: 'src/data/schemas.ts' },
    ],
    fieldsKept: ['station', 'network', 'name', 'lat', 'lon', 'utc_valid', 'tmpf', 'tsf0', 'tsf1', 'tsf2', 'tsf3', 'sknt', 'drct', 'gust'],
    readBy: ['src/data/sources/iem.ts'],
    credit: 'Iowa Environmental Mesonet',
  }),
  weather({
    key: 'weather-ambient',
    bulkRoute: route('none-found', 'none needed: one call already returns many stations', 'nothing to batch'),
    title: 'Ambient Weather Network',
    publisher: 'Ambient Weather Network (stations owned by private individuals)',
    hosts: ['ambient'],
    budget: 2,
    request: {
      kind: 'browser-live',
      urls: [
        'https://lightning.ambientweather.net/devices?%24publicBox%5B0%5D%5B0%5D=-92.45&%24publicBox%5B0%5D%5B1%5D=46.6&%24publicBox%5B1%5D%5B0%5D=-91.85&%24publicBox%5B1%5D%5B1%5D=46.95&%24limit=500',
      ],
      urlPattern: 'https://lightning.ambientweather.net/devices?$publicBox=<box>&$limit=500',
      params: [],
      perStation: null,
      points: null,
      everyMs: SNAPSHOT_EVERY_MS,
      timeoutMs: TIMEOUT_MS,
    },
    schemas: [
      { name: 'AmbientResponseSchema', path: 'src/data/schemas.ts' },
      { name: 'AmbientDeviceSchema', path: 'src/data/schemas.ts' },
      { name: 'AmbientWindSchema', path: 'src/data/schemas.ts' },
    ],
    fieldsKept: [
      '_id',
      'info.name',
      'info.slug',
      'info.coords.coords.lat',
      'info.coords.coords.lon',
      'info.coords.elevation',
      'lastData.tempf',
      'lastData.dateutc',
      'lastData.windspeedmph',
      'lastData.winddir',
      'lastData.windgustmph',
    ],
    readBy: ['src/data/sources/ambient.ts'],
    credit: 'Ambient Weather Network',
    note: 'the outer-area read (fetchAmbientOuter) asks the same host with the outer box',
  }),
  weather({
    key: 'weather-coops',
    bulkRoute: route('none-found', 'none: the data API takes one product and one station in each call', 'the 3 requests stay'),
    title: 'NOAA CO-OPS harbor gauge',
    publisher: 'NOAA, Center for Operational Oceanographic Products and Services (CO-OPS)',
    hosts: ['coops'],
    budget: 3,
    request: {
      kind: 'browser-live',
      urls: [
        'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?date=latest&station=9099064&product=air_temperature&units=metric&time_zone=gmt&format=json&application=duluth-temp-map',
        'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?date=latest&station=9099064&product=water_temperature&units=metric&time_zone=gmt&format=json&application=duluth-temp-map',
        'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?date=latest&station=9099064&product=wind&units=metric&time_zone=gmt&format=json&application=duluth-temp-map',
      ],
      urlPattern: 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?date=latest&station={id}&product={product}&units=metric&time_zone=gmt&format=json&application=duluth-temp-map',
      acceptStatuses: [400],
      params: [],
      perStation: null,
      points: null,
      everyMs: SNAPSHOT_EVERY_MS,
      timeoutMs: TIMEOUT_MS,
    },
    schemas: [
      { name: 'CoopsResponseSchema', path: 'src/data/schemas.ts' },
      { name: 'CoopsWindResponseSchema', path: 'src/data/schemas.ts' },
    ],
    fieldsKept: ['metadata.id', 'metadata.name', 'metadata.lat', 'metadata.lon', 'data.t', 'data.v', 'data.s', 'data.d', 'data.g'],
    readBy: ['src/data/sources/coops.ts'],
    credit: 'NOAA CO-OPS',
  }),
  weather({
    key: 'weather-usgs',
    bulkRoute: route('none-found', 'none needed: one call already returns many stations', 'nothing to batch'),
    title: 'USGS water services',
    publisher: 'US Geological Survey, Water Services (National Water Information System)',
    hosts: ['usgs-water'],
    budget: 1,
    request: {
      kind: 'browser-live',
      urls: ['https://waterservices.usgs.gov/nwis/iv/?format=json&bBox=-92.45,46.6,-91.85,46.95&parameterCd=00010,00020&siteStatus=active'],
      urlPattern: 'https://waterservices.usgs.gov/nwis/iv/?format=json&bBox=<west>,<south>,<east>,<north>&parameterCd=00010,00020&siteStatus=active',
      params: [],
      perStation: null,
      points: null,
      everyMs: SNAPSHOT_EVERY_MS,
      timeoutMs: TIMEOUT_MS,
    },
    schemas: [
      { name: 'UsgsResponseSchema', path: 'src/data/schemas.ts' },
      { name: 'UsgsTimeSeriesSchema', path: 'src/data/schemas.ts' },
    ],
    fieldsKept: [
      'sourceInfo.siteName',
      'sourceInfo.siteCode',
      'sourceInfo.geoLocation.geogLocation.latitude',
      'sourceInfo.geoLocation.geogLocation.longitude',
      'variable.variableCode',
      'variable.noDataValue',
      'values.value.value',
      'values.value.dateTime',
    ],
    readBy: ['src/data/sources/usgs.ts'],
    credit: 'USGS Water Services',
  }),
  weather({
    key: 'openmeteo-grid',
    bulkRoute: route('none-found', 'none needed: one call already returns many grid points', 'nothing to batch'),
    title: 'Open-Meteo model grid (inner)',
    publisher: 'Open-Meteo',
    cadence: 'hourly',
    freshness: { unit: 'minutes', value: 60 },
    hosts: ['open-meteo'],
    budget: MODEL_GRID.cols * MODEL_GRID.rows,
    request: {
      kind: 'browser-live',
      urls: [],
      urlPattern: 'https://api.open-meteo.com/v1/forecast?latitude=<143 values>&longitude=<143 values>&current=...&wind_speed_unit=ms',
      params: [
        ['current', 'temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m'],
        ['wind_speed_unit', 'ms'],
      ],
      perStation: null,
      points: MODEL_GRID.cols * MODEL_GRID.rows,
      everyMs: 60 * MIN,
      timeoutMs: TIMEOUT_MS,
    },
    schemas: [{ name: 'OpenMeteoGridSchema', path: 'src/data/schemas.ts' }],
    fieldsKept: ['temperature_2m', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'],
    readBy: ['src/data/openMeteo.ts', 'src/ui/refresh.ts'],
    terms: 'CC BY 4.0',
    credit: 'Model estimate: Open-Meteo (CC BY 4.0)',
  }),
  weather({
    key: 'openmeteo-point',
    bulkRoute: route('none-found', 'none needed: a click asks for one point, in one call', 'nothing to batch'),
    title: 'Open-Meteo point estimate',
    publisher: 'Open-Meteo',
    freshness: { unit: 'minutes', value: 0 },
    hosts: ['open-meteo'],
    budget: 1,
    request: {
      kind: 'browser-live',
      urls: [],
      urlPattern: 'https://api.open-meteo.com/v1/forecast?latitude=<lat>&longitude=<lon>&current=temperature_2m',
      params: [['current', 'temperature_2m']],
      perStation: null,
      points: 1,
      everyMs: null,
      timeoutMs: TIMEOUT_MS,
    },
    schemas: [{ name: 'OpenMeteoPointSchema', path: 'src/data/schemas.ts' }],
    fieldsKept: ['temperature_2m'],
    readBy: ['src/data/openMeteo.ts'],
    terms: 'CC BY 4.0',
    credit: 'Model estimate: Open-Meteo (CC BY 4.0)',
    note: 'asked on demand, one point per click, inside the page point budget',
  }),
  weather({
    key: 'openmeteo-outer',
    bulkRoute: route('none-found', 'none needed: one call already returns many grid points', 'nothing to batch'),
    title: 'Open-Meteo outer grid',
    publisher: 'Open-Meteo',
    cadence: 'hourly',
    freshness: { unit: 'minutes', value: 90 },
    hosts: ['open-meteo'],
    budget: OUTER_GRID.cols * OUTER_GRID.rows,
    request: {
      kind: 'browser-live',
      urls: [],
      urlPattern: 'https://api.open-meteo.com/v1/forecast?latitude=<289 values>&longitude=<289 values>&current=temperature_2m',
      params: [['current', 'temperature_2m']],
      perStation: null,
      points: OUTER_GRID.cols * OUTER_GRID.rows,
      everyMs: 90 * MIN,
      timeoutMs: TIMEOUT_MS,
    },
    schemas: [{ name: 'OpenMeteoOuterGridSchema', path: 'src/data/schemas.ts' }],
    fieldsKept: ['temperature_2m'],
    readBy: ['src/data/outerModel.ts', 'src/ui/refresh.ts'],
    terms: 'CC BY 4.0',
    credit: 'Model estimate: Open-Meteo (CC BY 4.0)',
    note: 'after a failed request the next try comes OUTER_FIELD_RETRY_MS (5 minutes) later',
  }),
]);
