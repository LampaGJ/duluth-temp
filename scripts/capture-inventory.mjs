// @manipulation capture-inventory
//   in:     NwsStationsPageSchema / NwsStationFeatureSchema, IemCurrentsSchema / IemRowSchema (src/data/schemas.ts)
//   out:    InventorySchema (src/data/schemas.ts), checked before the file is written
//   effect: reduces (keeps only stations inside the map bounds; drops nonsense elevations to null)
//
// Captures the station inventory inside the map area and writes src/data/inventory.json.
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

// Keep in step with MAP_BOUNDS in src/contract.ts (test/data/inventory.test.ts checks they match).
const BOUNDS = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };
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

const inside = (lat, lon) =>
  lon >= BOUNDS.west && lon <= BOUNDS.east && lat >= BOUNDS.south && lat <= BOUNDS.north;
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

const IemInventoryRow = IemRowSchema.pick({ station: true, name: true, network: true, lat: true, lon: true });

async function captureIem() {
  const kept = new Map();
  for (const network of IEM_NETWORKS) {
    const env = IemCurrentsSchema.parse(await getJson(`https://mesonet.agron.iastate.edu/api/1/currents.json?network=${network}`));
    let inArea = 0;
    for (const raw of env.data) {
      const r = IemInventoryRow.parse(raw);
      if (!inside(r.lat, r.lon)) continue;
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
const inventory = InventorySchema.parse({ capturedOn, bounds: BOUNDS, nws, iem });
writeFileSync(OUT, `${JSON.stringify(inventory, null, 2)}\n`);
console.log(`wrote ${OUT}: ${nws.length} NWS and ${iem.length} IEM stations`);
