// @manipulation capture-inventory
//   in:     NwsStationsPageSchema / NwsStationFeatureSchema, IemCurrentsSchema / IemRowSchema (src/data/schemas.ts)
//   out:    InventorySchema (src/data/schemas.ts), checked before the file is written
//   effect: reduces (keeps NWS stations inside the map bounds, IEM stations inside the outer box; drops nonsense elevations to null)
//
// Captures the station inventory and writes src/data/inventory.json. NWS keeps to the inner map (MAP_BOUNDS), because
// the page asks NWS once per station. IEM covers the outer box (OUTER_BOUNDS), because the page asks IEM for every
// station in one request; outside the inner map an IEM row is kept only within OUTER_DISC of the centre and when it
// carries an air temperature (`tmpf`) at capture time, so river gauges and dead stations stay out.
//
//   node scripts/capture-inventory.mjs --date 2026-11-28
//
// The date is required and is written into the file as `capturedOn`; this script never
// reads the clock, so the same responses always produce the same bytes. The output is a
// committed, dated capture: never edit it by hand, run this script again instead.
// Node strips the types from the schema file, so the script shares the browser's schemas.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  IemCurrentsSchema,
  IemRowSchema,
  InventorySchema,
  NwsStationFeatureSchema,
  NwsStationsPageSchema,
} from '../src/data/schemas.ts';
import { MAP_BOUNDS, OUTER_BOUNDS, OUTER_DISC } from '../src/contract.ts';

// One source of truth: the page's own boxes (test/data/inventory.test.ts checks the import and the written bounds).
const BOUNDS = { ...MAP_BOUNDS };
const IEM_BOUNDS = { ...OUTER_BOUNDS };
const USER_AGENT = 'duluth-temp-map/0.1 (static demo)';
const IEM_NETWORKS = [
  'MN_ASOS', 'MN_RWIS', 'MN_DCP', 'MN_COOP',
  'WI_ASOS', 'WI_RWIS', 'WI_DCP', 'WI_COOP',
];
const OUT = fileURLToPath(new URL('../src/data/inventory.json', import.meta.url));

const args = process.argv.slice(2);
const dateAt = args.indexOf('--date');
const capturedOn = dateAt >= 0 ? args[dateAt + 1] : undefined;
if (!capturedOn || !/^\d{4}-\d{2}-\d{2}$/.test(capturedOn)) {
  console.error('usage: node scripts/capture-inventory.mjs --date YYYY-MM-DD');
  process.exit(2);
}

const inBox = (b, lat, lon) => lon >= b.west && lon <= b.east && lat >= b.south && lat <= b.north;
const inside = (lat, lon) => inBox(BOUNDS, lat, lon);
/** Great-circle km (haversine), the same sum as `distanceKm` in src/data/util.ts. */
function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}
/** Inside the outer box and within OUTER_DISC of the centre (a box corner lies beyond the drawn disc). */
const inOuter = (lat, lon) => inBox(IEM_BOUNDS, lat, lon) && distanceKm(OUTER_DISC, { lat, lon }) <= OUTER_DISC.radiusKm;
/** One metre figure or null: a buoy reports 1.037e+38, so anything outside -100..9000 is nonsense. */
const cleanElevation = (v) => (typeof v === 'number' && v >= -100 && v <= 9000 ? v : null);
/** Code-unit order, never locale order, so the file is the same on every machine. */
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byIdThenNetwork = (a, b) => compare(a.id, b.id) || compare(a.network ?? '', b.network ?? '');

async function getJson(url) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      return await res.json();
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

async function captureNws() {
  const kept = new Map();
  let seen = 0;
  let url = 'https://api.weather.gov/stations?state=MN,WI&limit=500';
  while (url) {
    const page = NwsStationsPageSchema.parse(await getJson(url));
    if (page.features.length === 0) break;
    for (const raw of page.features) {
      const f = NwsStationFeatureSchema.parse(raw);
      seen += 1;
      const [lon, lat] = f.geometry.coordinates;
      if (!inside(lat, lon)) continue;
      const p = f.properties;
      kept.set(p.stationIdentifier, {
        id: p.stationIdentifier,
        name: p.name,
        lat,
        lon,
        elevM: cleanElevation(p.elevation?.value),
        provider: p.provider ?? '',
      });
    }
    url = page.pagination?.next;
  }
  console.log(`nws: ${seen} stations listed, ${kept.size} inside the map area`);
  return [...kept.values()].sort(byIdThenNetwork);
}

/**
 * The six IEM row fields the station inventory keeps, taken from the page's own row schema.
 *
 * @displayName IEM station row for the inventory
 * @strategicPurpose The inventory must hold only the id, name, network, position and air temperature of an IEM station, so the capture parses each row with the page's schema narrowed to those fields and a row that lost one of them is refused, not stored half empty.
 * @tacticalObjective Picks `station`, `name`, `network`, `lat`, `lon` and `tmpf` from `IemRowSchema`; `captureIem` parses every row of an IEM currents answer with it before the row is filtered by position.
 */
const IemInventoryRow = IemRowSchema.pick({ station: true, name: true, network: true, lat: true, lon: true, tmpf: true });

async function captureIem() {
  const kept = new Map();
  for (const network of IEM_NETWORKS) {
    const env = IemCurrentsSchema.parse(await getJson(`https://mesonet.agron.iastate.edu/api/1/currents.json?network=${network}`));
    let inArea = 0;
    for (const raw of env.data) {
      const r = IemInventoryRow.parse(raw);
      if (!inside(r.lat, r.lon) && (!inOuter(r.lat, r.lon) || r.tmpf === null)) continue;
      inArea += 1;
      kept.set(`${r.station}|${r.network}`, { id: r.station, network: r.network, name: r.name, lat: r.lat, lon: r.lon });
    }
    console.log(`iem ${network}: ${env.data.length} rows, ${inArea} inside the map area`);
  }
  return [...kept.values()].sort(byIdThenNetwork);
}

const [nws, iem] = await Promise.all([captureNws(), captureIem()]);
if (nws.length === 0 || iem.length === 0) {
  throw new Error(`refusing to write an empty inventory (nws ${nws.length}, iem ${iem.length})`);
}
const inventory = InventorySchema.parse({ capturedOn, bounds: BOUNDS, iemBounds: IEM_BOUNDS, nws, iem });
writeFileSync(OUT, `${JSON.stringify(inventory, null, 2)}\n`);
console.log(`wrote ${OUT}: ${nws.length} NWS and ${iem.length} IEM stations`);
