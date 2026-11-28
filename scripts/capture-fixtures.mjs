// @manipulation capture-fixtures
//   in:     one real response per feed (NWS, IEM, Ambient, CO-OPS, USGS, Open-Meteo) and src/data/inventory.json
//   out:    trimmed copies in test/fixtures/, each read by the tests through the same schemas as the live code
//   effect: reduces (keeps a few records and only the fields the schemas read; nothing is edited by hand)
//
// Fetches one real response per feed and writes trimmed fixtures to test/fixtures/.
//
//   node scripts/capture-fixtures.mjs --date 2026-11-28
//
// The date is required and goes into test/fixtures/manifest.json; this script never reads the clock.
// The trimming below is the only thing that changes a response. Never edit a fixture by hand:
// change this script and run it again.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { InventorySchema } from '../src/data/schemas.ts';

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

const written = [];
const write = (name, value) => {
  writeFileSync(fileURLToPath(new URL(name, FIXTURES)), `${JSON.stringify(value, null, 2)}\n`);
  written.push(name);
  console.log(`wrote test/fixtures/${name}`);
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
  write('ambient-devices.json', {
    data: body.data.slice(0, 6).map((d) => ({
      _id: d._id,
      info: {
        name: d.info.name,
        slug: d.info.slug,
        coords: { coords: pick(d.info.coords.coords, ['lat', 'lon']), elevation: d.info.coords.elevation },
      },
      lastData: pick(d.lastData ?? {}, ['tempf', 'dateutc']),
    })),
  });
}

// --- CO-OPS ------------------------------------------------------------------------------
for (const [file, product] of [['coops-air.json', 'air_temperature'], ['coops-water.json', 'water_temperature']]) {
  const url =
    'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?date=latest&station=9099064' +
    `&product=${product}&units=metric&time_zone=gmt&format=json&application=duluth-temp-map`;
  write(file, await getJson(url));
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
  const trim = (p) => ({
    latitude: p.latitude,
    longitude: p.longitude,
    elevation: p.elevation,
    current: pick(p.current, ['time', 'temperature_2m']),
  });
  const grid = await getJson(
    `https://api.open-meteo.com/v1/forecast?latitude=${lats.join(',')}&longitude=${lons.join(',')}&current=temperature_2m`,
  );
  write('openmeteo-grid.json', grid.map(trim));
  const point = await getJson(
    'https://api.open-meteo.com/v1/forecast?latitude=46.7867&longitude=-92.1005&current=temperature_2m',
  );
  write('openmeteo-point.json', trim(point));
}

write('manifest.json', {
  capturedOn,
  note: 'Written by scripts/capture-fixtures.mjs. Never edit by hand; run the script again.',
  files: [...written, 'manifest.json'],
});
