// @manipulation inventory-capture
//   in:     the NWS station list pages and the IEM `currents` answers, one per network (NwsStationsPageSchema / NwsStationFeatureSchema, IemCurrentsSchema /
//           IemRowSchema in src/data/schemas.ts), as the station-inventory source of the data updater stages them
//   out:    the text of src/data/inventory.json (InventorySchema, src/data/schemas.ts, checked before the text is made)
//   effect: reduces (keeps NWS stations inside the map bounds, IEM stations inside the outer box; drops nonsense elevations to null)
// @pocTriage: not a throwaway. The parse and assembly of the station inventory, moved out of scripts/capture-inventory.mjs unchanged so the updater's
// engine path (scripts/lib/update/run.mjs, the registry entry `station-inventory`) and the capture script's old path are one set of pure functions. No
// network, no clock, no file access: the same answers and the same date give the same bytes.
//
// NWS keeps to the inner map (MAP_BOUNDS), because the page asks NWS once per station. IEM covers the outer box (OUTER_BOUNDS), because the page asks IEM for
// every station in one request; outside the inner map an IEM row is kept only within OUTER_DISC of the centre and when it carries an air temperature
// (`tmpf`) at capture time, so river gauges and dead stations stay out. Node strips the types from the schema file, so this file shares the browser's schemas.
import { MAP_BOUNDS, OUTER_BOUNDS, OUTER_DISC } from '../../src/contract.ts';
import { IemCurrentsSchema, IemRowSchema, InventorySchema, NwsStationFeatureSchema, NwsStationsPageSchema } from '../../src/data/schemas.ts';

// One source of truth: the page's own boxes (test/data/inventory.test.ts checks the import and the written bounds).
const BOUNDS = { ...MAP_BOUNDS };
const IEM_BOUNDS = { ...OUTER_BOUNDS };

/** The IEM networks the inventory covers, in the order the registry asks them (scripts/lib/update/registry.mjs, `station-inventory`). */
export const IEM_NETWORKS = Object.freeze(['MN_ASOS', 'MN_RWIS', 'MN_DCP', 'MN_COOP', 'WI_ASOS', 'WI_RWIS', 'WI_DCP', 'WI_COOP']);

/** The first page of the NWS station list: `limit` stations of Minnesota and Wisconsin a page (the capture asks 500; the fixtures and the health pass ask 3). */
export const nwsStationsUrl = (limit) => `https://api.weather.gov/stations?state=MN,WI&limit=${limit}`;
/** One IEM network's current rows. */
export const iemNetworkUrl = (network) => `https://mesonet.agron.iastate.edu/api/1/currents.json?network=${network}`;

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

/**
 * The NWS stations inside the map, from the station list pages in order (each page is a parsed JSON answer). A page with no features ends the walk. Each
 * page is parsed with NwsStationsPageSchema and each feature with NwsStationFeatureSchema; a malformed one throws.
 */
export function nwsStations(pages) {
  const kept = new Map();
  let seen = 0;
  for (const answer of pages) {
    const page = NwsStationsPageSchema.parse(answer);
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
  }
  return { stations: [...kept.values()].sort(byIdThenNetwork), seen };
}

/**
 * The six IEM row fields the station inventory keeps, taken from the page's own row schema.
 *
 * @displayName IEM station row for the inventory
 * @strategicPurpose The inventory must hold only the id, name, network, position and air temperature of an IEM station, so the capture parses each row with the page's schema narrowed to those fields and a row that lost one of them is refused, not stored half empty.
 * @tacticalObjective Picks `station`, `name`, `network`, `lat`, `lon` and `tmpf` from `IemRowSchema`; `iemStations` parses every row of an IEM currents answer with it before the row is filtered by position.
 */
const IemInventoryRow = IemRowSchema.pick({ station: true, name: true, network: true, lat: true, lon: true, tmpf: true });

/** The IEM stations to keep, from the `currents` answer of each network (`{ [network]: parsed answer }`). Returns the stations and, per network, the rows seen and kept. */
export function iemStations(envelopes) {
  const kept = new Map();
  const perNetwork = {};
  for (const [network, answer] of Object.entries(envelopes)) {
    const env = IemCurrentsSchema.parse(answer);
    let inArea = 0;
    for (const raw of env.data) {
      const r = IemInventoryRow.parse(raw);
      if (!inside(r.lat, r.lon) && (!inOuter(r.lat, r.lon) || r.tmpf === null)) continue;
      inArea += 1;
      kept.set(`${r.station}|${r.network}`, { id: r.station, network: r.network, name: r.name, lat: r.lat, lon: r.lon });
    }
    perNetwork[network] = { rows: env.data.length, kept: inArea };
  }
  return { stations: [...kept.values()].sort(byIdThenNetwork), perNetwork };
}

/**
 * The inventory (parsed with InventorySchema, which also fixes the key order of the file) from the station list pages and the IEM answers. Refuses an empty
 * NWS or IEM list: a feed that answered nothing must not empty the map.
 */
export function buildInventory({ capturedOn, nwsPages, iemEnvelopes }) {
  const nws = nwsStations(nwsPages).stations;
  const iem = iemStations(iemEnvelopes).stations;
  if (nws.length === 0 || iem.length === 0) {
    throw new Error(`refusing to write an empty inventory (nws ${nws.length}, iem ${iem.length})`);
  }
  return InventorySchema.parse({ capturedOn, bounds: BOUNDS, iemBounds: IEM_BOUNDS, nws, iem });
}

/** The file's text: two-space JSON and a final newline, as scripts/capture-inventory.mjs always wrote it. */
export const inventoryText = (inventory) => `${JSON.stringify(inventory, null, 2)}\n`;

const parseAnswer = (text, what) => {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${what}: the answer is not JSON (${String(text).slice(0, 80)})`);
  }
};

/**
 * The `finish` function of the registry entry `station-inventory` (see `Assembly` in scripts/lib/update/schema.mjs): the staged answers' texts in plan
 * order (the station list pages, then one answer per IEM network in the registry's order) become the text of src/data/inventory.json and its record count.
 * The capture date goes into the file as `capturedOn`.
 */
export function finishInventory(answers, { source, date }) {
  const networks = source.request.queries.slice(1).map((q) => q.name);
  if (answers.length <= networks.length) throw new Error(`${answers.length} answers is too few: the plan has ${networks.length} network answers and at least one station list page`);
  const split = answers.length - networks.length;
  const nwsPages = answers.slice(0, split).map((t, i) => parseAnswer(t, `station list page ${i + 1}`));
  const iemEnvelopes = Object.fromEntries(networks.map((n, i) => [n, parseAnswer(answers[split + i], `IEM network ${n}`)]));
  const inventory = buildInventory({ capturedOn: date, nwsPages, iemEnvelopes });
  return { text: inventoryText(inventory), records: inventory.nws.length + inventory.iem.length };
}
