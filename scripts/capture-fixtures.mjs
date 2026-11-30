// @manipulation capture-fixtures
//   in:     one real response per feed (NWS, IEM, Ambient, CO-OPS air, water and wind, USGS, Open-Meteo) and src/data/inventory.json
//   out:    trimmed copies in test/fixtures/, each read by the tests through the same schemas as the live code
//   effect: reduces (keeps a few records and only the fields the schemas read; nothing is edited by hand)
//
// Fetches one real response per feed and writes trimmed fixtures to test/fixtures/.
//
//   node scripts/capture-fixtures.mjs --date 2026-11-28
//   node scripts/capture-fixtures.mjs --date 2026-11-28 --only-wind
//
// Wind lives in its own fixtures (`*-wind.json`), so adding wind never shifts the values the temperature
// tests pin. `--only-wind` fetches every feed again but writes only the wind fixtures, leaving the
// temperature fixtures byte for byte as they are (a full run re-captures all of them, and the tests that pin
// their values then need the new numbers).
//
// The date is required and goes into test/fixtures/manifest.json; this script never reads the clock.
// The trimming below is the only thing that changes a response. Never edit a fixture by hand:
// change this script and run it again.
//
// Each fixture is parsed with the page's own raw schema for its feed (scripts/lib/fixtures.mjs, which imports src/data/schemas.ts) the moment
// it is made, and nothing is written until every fixture and the manifest have passed: a response the page could not read stops the run with a
// message that names the fixture, the path inside it and the keys that arrived, and no fixture is saved.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { InventorySchema } from '../src/data/schemas.ts';
import { assertFixtureManifest, assertFixtureReadable, parseFixtureManifest } from './lib/fixtures.mjs';

// Keep in step with MAP_BOUNDS in src/contract.ts and the grid in src/data/openMeteo.ts.
const BOUNDS = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };
const GRID = { cols: 13, rows: 11 };
const USER_AGENT = 'duluth-temp-map/0.1 (static demo)';
const FIXTURES = new URL('../test/fixtures/', import.meta.url);
const INVENTORY = new URL('../src/data/inventory.json', import.meta.url);

const args = process.argv.slice(2);
const dateAt = args.indexOf('--date');
const capturedOn = dateAt >= 0 ? args[dateAt + 1] : undefined;
if (!capturedOn || !/^\d{4}-\d{2}-\d{2}$/.test(capturedOn)) {
  console.error('usage: node scripts/capture-fixtures.mjs --date YYYY-MM-DD');
  process.exit(2);
}

const onlyWind = args.includes('--only-wind');
const written = [];
/** The files to write, in order, once every one has passed its schema. */
const pending = [];
/** Check one fixture against the page schema for its feed, and queue it. With --only-wind, only the files marked `wind` are queued. */
const write = (name, value, { wind = false } = {}) => {
  written.push(name);
  if (onlyWind && !wind) return;
  assertFixtureReadable(name, value);
  pending.push({ name, text: `${JSON.stringify(value, null, 2)}\n` });
};

async function getJson(url, { allow = [] } = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(20000) });
  if (res.status === 404 && allow.includes(404)) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
}

/** Run `fn` over `items`, at most `limit` at once, keeping the result order. */
async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]]));
const inventory = InventorySchema.parse(JSON.parse(readFileSync(INVENTORY, 'utf8')));

// --- NWS ---------------------------------------------------------------------------------
{
  const page = await getJson('https://api.weather.gov/stations?state=MN,WI&limit=3');
  write('nws-stations-page.json', {
    features: page.features.slice(0, 3).map((f) => ({
      geometry: { coordinates: f.geometry.coordinates },
      properties: {
        stationIdentifier: f.properties.stationIdentifier,
        name: f.properties.name,
        elevation: { value: f.properties.elevation?.value ?? null },
        provider: f.properties.provider ?? '',
      },
    })),
    pagination: { next: page.pagination?.next ?? null },
  });

  const latest = await pool(inventory.nws, 6, async (s) => {
    const body = await getJson(`https://api.weather.gov/stations/${s.id}/observations/latest`, { allow: [404] });
    return body ? { station: s, body } : null;
  });
  const trim = (body) => ({
    properties: {
      timestamp: body.properties.timestamp,
      temperature: pick(body.properties.temperature, ['unitCode', 'value']),
    },
  });
  // The wind variant also keeps windSpeed, windDirection and windGust, each { unitCode, value }. The unit code
  // stays because it says km/h or m/s.
  const trimWind = (body) => ({
    properties: {
      ...trim(body).properties,
      windSpeed: pick(body.properties.windSpeed ?? {}, ['unitCode', 'value']),
      windDirection: pick(body.properties.windDirection ?? {}, ['unitCode', 'value']),
      windGust: pick(body.properties.windGust ?? {}, ['unitCode', 'value']),
    },
  });
  const found = latest.filter(Boolean);
  const withTemp = found.filter((x) => typeof x.body.properties.temperature?.value === 'number');
  const nullTemp = found.filter((x) => x.body.properties.temperature && x.body.properties.temperature.value === null);
  const chosen = [
    withTemp.find((x) => x.station.id === 'KDLH') ?? withTemp[0],
    withTemp.find((x) => x.station.provider === 'APRSWXNET'),
    nullTemp[0],
  ].filter(Boolean);
  if (!nullTemp[0]) console.warn('warning: no NWS station had a null temperature today; the fixture has none');
  write('nws-observations.json', {
    observations: Object.fromEntries(chosen.map((x) => [x.station.id, trim(x.body)])),
  });
  const hasSpeed = (x) => typeof x.body.properties.windSpeed?.value === 'number';
  const hasGust = (x) => typeof x.body.properties.windGust?.value === 'number';
  const noSpeed = found.filter((x) => !hasSpeed(x));
  const windChosen = [
    withTemp.find((x) => x.station.id === 'KDLH') ?? withTemp[0],
    withTemp.find((x) => hasSpeed(x) && hasGust(x) && x.station.id !== 'KDLH'),
    withTemp.find((x) => hasSpeed(x) && !hasGust(x) && x.station.provider === 'APRSWXNET'),
    noSpeed[0],
  ].filter(Boolean);
  if (!noSpeed[0]) console.warn('warning: every NWS station reported a wind speed today; the wind fixture has no empty one');
  write(
    'nws-observations-wind.json',
    { observations: Object.fromEntries([...new Map(windChosen.map((x) => [x.station.id, x])).values()].map((x) => [x.station.id, trimWind(x.body)])) },
    { wind: true },
  );
}

// --- IEM ---------------------------------------------------------------------------------
{
  const url = new URL('https://mesonet.agron.iastate.edu/api/1/currents.json');
  for (const s of inventory.iem) url.searchParams.append('station', s.id);
  const env = await getJson(url.href);
  const inInventory = (r) => inventory.iem.some((s) => s.id === r.station && s.network === r.network);
  const rows = env.data.filter(inInventory);
  const chosen = [
    rows.find((r) => r.station === 'DLH'),
    rows.find((r) => r.network === 'MN_RWIS' && typeof r.tsf0 === 'number'),
    rows.find((r) => r.station === 'DULM5'),
    rows.find((r) => r.station === 'PKBW3'),
  ].filter(Boolean);
  for (const r of rows) if (chosen.length < 4 && !chosen.includes(r)) chosen.push(r);
  write('iem-currents.json', {
    data: chosen.map((r) =>
      pick(r, ['station', 'name', 'network', 'lat', 'lon', 'utc_valid', 'tmpf', 'tsf0', 'tsf1', 'tsf2', 'tsf3']),
    ),
  });
  // The wind variant also keeps sknt (knots), drct (degrees the wind blows from) and gust (knots).
  const windRows = [
    ...chosen,
    ...rows.filter((r) => !chosen.includes(r) && typeof r.sknt === 'number' && typeof r.gust === 'number').slice(0, 1),
  ];
  write(
    'iem-currents-wind.json',
    {
      data: windRows.map((r) =>
        pick(r, ['station', 'name', 'network', 'lat', 'lon', 'utc_valid', 'tmpf', 'tsf0', 'tsf1', 'tsf2', 'tsf3', 'sknt', 'drct', 'gust']),
      ),
    },
    { wind: true },
  );
}

// --- Ambient -----------------------------------------------------------------------------
{
  const q = new URLSearchParams();
  q.set('$publicBox[0][0]', String(BOUNDS.west));
  q.set('$publicBox[0][1]', String(BOUNDS.south));
  q.set('$publicBox[1][0]', String(BOUNDS.east));
  q.set('$publicBox[1][1]', String(BOUNDS.north));
  q.set('$limit', '500');
  const body = await getJson(`https://lightning.ambientweather.net/devices?${q}`);
  // An allow-list: the MAC address and the street address are never copied.
  const shape = (d, lastDataKeys) => ({
    _id: d._id,
    info: {
      name: d.info.name,
      slug: d.info.slug,
      coords: { coords: pick(d.info.coords.coords, ['lat', 'lon']), elevation: d.info.coords.elevation },
    },
    lastData: pick(d.lastData ?? {}, lastDataKeys),
  });
  const firstSix = body.data.slice(0, 6);
  write('ambient-devices.json', { data: firstSix.map((d) => shape(d, ['tempf', 'dateutc'])) });
  // The wind variant also keeps windspeedmph, winddir and windgustmph. It holds the same six devices, with
  // one device that reports wind in place of the last if none of the six does.
  const hasWind = (d) => typeof d.lastData?.windspeedmph === 'number';
  const windDevices = firstSix.some(hasWind) ? firstSix : [...firstSix.slice(0, 5), body.data.find(hasWind)].filter(Boolean);
  write(
    'ambient-devices-wind.json',
    { data: windDevices.map((d) => shape(d, ['tempf', 'dateutc', 'windspeedmph', 'winddir', 'windgustmph'])) },
    { wind: true },
  );
}

// --- CO-OPS ------------------------------------------------------------------------------
// The wind product answers speed `s`, direction `d`, gust `g` (metric units: m/s, degrees).
for (const [file, product, wind] of [
  ['coops-air.json', 'air_temperature', false],
  ['coops-water.json', 'water_temperature', false],
  ['coops-wind.json', 'wind', true],
]) {
  const url =
    'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?date=latest&station=9099064' +
    `&product=${product}&units=metric&time_zone=gmt&format=json&application=duluth-temp-map`;
  write(file, await getJson(url), { wind });
}

// --- USGS --------------------------------------------------------------------------------
{
  const { west, south, east, north } = BOUNDS;
  const url =
    `https://waterservices.usgs.gov/nwis/iv/?format=json&bBox=${west},${south},${east},${north}` +
    '&parameterCd=00010,00020&siteStatus=active';
  const body = await getJson(url);
  write('usgs-iv.json', {
    value: {
      timeSeries: body.value.timeSeries.map((ts) => ({
        sourceInfo: {
          siteName: ts.sourceInfo.siteName,
          siteCode: ts.sourceInfo.siteCode.map((c) => pick(c, ['value', 'network', 'agencyCode'])),
          geoLocation: { geogLocation: pick(ts.sourceInfo.geoLocation.geogLocation, ['latitude', 'longitude']) },
        },
        variable: {
          variableCode: ts.variable.variableCode.map((c) => pick(c, ['value'])),
          noDataValue: ts.variable.noDataValue,
        },
        values: ts.values.map((v) => ({ value: v.value.slice(-3).map((x) => pick(x, ['value', 'dateTime'])) })),
      })),
    },
  });
}

// --- Open-Meteo --------------------------------------------------------------------------
{
  const round4 = (n) => Math.round(n * 1e4) / 1e4;
  const lats = [];
  const lons = [];
  for (let r = 0; r < GRID.rows; r++) {
    for (let c = 0; c < GRID.cols; c++) {
      lats.push(round4(BOUNDS.south + (r * (BOUNDS.north - BOUNDS.south)) / (GRID.rows - 1)));
      lons.push(round4(BOUNDS.west + (c * (BOUNDS.east - BOUNDS.west)) / (GRID.cols - 1)));
    }
  }
  const trim = (p, keys) => ({
    latitude: p.latitude,
    longitude: p.longitude,
    elevation: p.elevation,
    current: pick(p.current, keys),
  });
  const TEMP = ['time', 'temperature_2m'];
  const WIND = [...TEMP, 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'];
  // wind_speed_unit=ms is explicit: the default would be km/h. The temperature fixtures keep their temperature-only
  // shape; the wind fixtures hold the wind variables too.
  const CURRENT = 'temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=ms';
  const grid = await getJson(
    `https://api.open-meteo.com/v1/forecast?latitude=${lats.join(',')}&longitude=${lons.join(',')}&current=${CURRENT}`,
  );
  write('openmeteo-grid.json', grid.map((p) => trim(p, TEMP)));
  write('openmeteo-grid-wind.json', grid.map((p) => trim(p, WIND)), { wind: true });
  const point = await getJson(
    `https://api.open-meteo.com/v1/forecast?latitude=46.7867&longitude=-92.1005&current=${CURRENT}`,
  );
  write('openmeteo-point.json', trim(point, TEMP));
  write('openmeteo-point-wind.json', trim(point, WIND), { wind: true });
}

// A full run re-captures every file, so every file shares one date. An --only-wind run keeps the date of the
// temperature fixtures it did not touch and records its own date as `windCapturedOn`.
// The manifest it reads is parsed with its schema: one without a `capturedOn` date stops the run, and a full run (without --only-wind) rewrites it.
const previous = onlyWind ? parseFixtureManifest(readFileSync(new URL('manifest.json', FIXTURES), 'utf8')) : null;
const manifest = {
  capturedOn: previous === null ? capturedOn : previous.capturedOn,
  windCapturedOn: capturedOn,
  note: 'Written by scripts/capture-fixtures.mjs. Never edit by hand; run the script again.',
  files: [...written, 'manifest.json'],
};
assertFixtureManifest(manifest);
for (const { name, text } of pending) {
  writeFileSync(fileURLToPath(new URL(name, FIXTURES)), text);
  console.log(`wrote test/fixtures/${name}`);
}
writeFileSync(fileURLToPath(new URL('manifest.json', FIXTURES)), `${JSON.stringify(manifest, null, 2)}\n`);
console.log('wrote test/fixtures/manifest.json');
