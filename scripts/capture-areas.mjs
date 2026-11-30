#!/usr/bin/env node
// @manipulation capture-areas
//   in:     three US Census TIGERweb responses (incorporated places, census designated places, county subdivisions: NAME and GEOID only),
//           one OpenStreetMap Overpass response (the aerodrome way of Duluth International Airport, ICAO KDLH, tags and geometry only),
//           all for the map box west -92.45, east -91.85, south 46.60, north 46.95, and one City of Superior and Douglas County, Wisconsin GIS
//           response (the 9 official neighborhoods of Superior: OBJECTID and NBRHOOD only),
//           and one more OpenStreetMap Overpass response (streets-osm): exactly the named highway ways that the district definition
//           data/authored/areas-v3.json uses in its `cross` vertices, inside STREET_BOX, tags and geometry only
//   out:    data/raw/areas-towns-places.geojson, areas-towns-cdp.geojson, areas-towns-cousub.geojson, areas-superior-neighborhoods.geojson (the
//           response bytes, unchanged), data/raw/areas-airport-osm.json and data/raw/areas-streets-osm.json (the answers' elements only; see below)
//           + data/raw/areas-inputs.json (per file: url or query, date, bytes, sha256, feature count, credit, licence; checked against the manifest
//           schema in scripts/lib/inputs-manifest.mjs before any file is written)
//   effect: preserves for the TIGERweb and Superior files (written exactly as received, parsed with a Zod 4 schema first); reduces for the airport file (the
//           Overpass header, which carries the database snapshot time, is dropped, and the time goes in the manifest as `databaseSnapshot`); reduces for the
//           street file (the header likewise, and every tag but `name` and `highway`, which `out tags` sends along; ways sorted by id)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind `npm run build:neighborhoods`.
//
//   node scripts/capture-areas.mjs --date YYYY-MM-DD [--update] [--only <name>]
//
// `--only <name>` fetches one file (towns-places, towns-cdp, towns-cousub, airport-osm, superior-neighborhoods, streets-osm) and rewrites only its entry in the
// manifest (with its own `capturedOn`); every other raw file and entry stays byte for byte as it was, and no other service is asked.
//
// The date is required and goes into the manifest; this script never reads the clock. The services can change without notice, so if any
// newly fetched file differs from the committed one the script STOPS before writing anything unless `--update` is passed. Overpass is
// flaky: at most 3 attempts, alternating between the main server and one mirror, 5 s apart. Never edit a raw file by hand.
//
// ONLY THE FIELDS THE BAKE READS ARE ASKED FOR: `outFields=NAME,GEOID` for TIGERweb; for the airport, `out tags geom;` (never `out meta`, which
// would carry the user, uid, changeset and timestamp of every edit). The schemas in scripts/lib/geojson.mjs refuse any other attribute or tag.
// The Superior layer is asked for `outFields=OBJECTID,NBRHOOD` only, as WGS84 GeoJSON (the layer is in a county projection), by a read-only query: the
// service advertises editing, and no request here ever uses it. Its server publishes no robots.txt (404) and no licence; the credit is the
// City of Superior and Douglas County, Wisconsin GIS. The layer holds 9 rows, so one request is the whole answer.
// The street capture (streets-osm) asks ONE query for every street name the district definition uses, so a new name in a new definition
// version means a re-capture; the capture stops when any of those names is missing from the answer. The street file keeps per way only its
// id, `name`, `highway` and geometry (the schema of the written file is strict).
// The list is derived from DISTRICT_FILE every run, never typed here. The PINNED street capture (entry `data/raw/areas-streets-osm.json` of
// data/raw/areas-inputs.json, taken 2026-11-30) was taken with the longer list of the earlier definition: 67 names, one more than the 66 that
// areas-v3.json yields now, "North 17th Avenue West". That file is not re-captured for this, so its committed `query` still names the street and
// it holds that street's ways, which the bake never resolves; a fresh capture would ask for 66 names and drop them. test/areas-capture.test.ts
// pins the difference, so a new definition version shows up there before it shows up in a capture.
// The TIGERweb geometry is generalised by the server (`maxAllowableOffset` 0.00005 degrees, about 5 m, five decimals): the bake simplifies
// to 12 m anyway, and the committed files stay small.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { captureArgs, comparePinned, fetchBytes, sha256 } from './lib/capture.mjs';
import { parseAirportFile, parseOverpassAirport, parseSuperiorNeighborhoods, parseTigerAreas, reducedAirportText } from './lib/areas.mjs';
import { definitionStreetNames, missingStreetNames, parseDistrictDefinition, parseOverpassStreets, parseStreetFile, reducedStreetElements, streetQuery } from './lib/districts.mjs';
import { parseInputsManifest, serialiseInputsManifest } from './lib/inputs-manifest.mjs';

const BOX = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };
/** The district definition whose street names the street capture asks for. */
const DISTRICT_FILE = 'data/authored/areas-v3.json';
/** Around every district, from RiverWest in the south-west to the Airpark in the north and the Medical District in the east, with a margin. */
const STREET_BOX = { west: -92.215, east: -92.08, south: 46.7, north: 46.845 };
const TIGER_BASE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Places_CouSub_ConCity_SubMCD/MapServer';
const tigerUrl = (layer) =>
  `${TIGER_BASE}/${layer}/query?geometry=${BOX.west},${BOX.south},${BOX.east},${BOX.north}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=NAME,GEOID&outSR=4326&maxAllowableOffset=0.00005&geometryPrecision=5&f=geojson`;

const SUPERIOR_URL =
  'https://portal.superiordcgis.org/server/rest/services/Superior_Neighborhoods/FeatureServer/2/query?where=1%3D1&outFields=OBJECTID,NBRHOOD&outSR=4326&orderByFields=OBJECTID&f=geojson';

const OVERPASS_SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const OVERPASS_ATTEMPTS = 3;
const OVERPASS_WAIT_MS = 5000;
const OVERPASS_QUERY = `[out:json][timeout:90];
way["aeroway"="aerodrome"]["icao"="KDLH"](${BOX.south},${BOX.west},${BOX.north},${BOX.east});
out tags geom;
`;

const TIGER_CREDIT = 'US Census Bureau TIGERweb';
const TIGER_LICENCE = 'public domain';
const OSM_CREDIT = 'OpenStreetMap contributors';
const OSM_LICENCE = 'ODbL';
const SUPERIOR_CREDIT = 'City of Superior and Douglas County, Wisconsin GIS';
const SUPERIOR_LICENCE = 'none published';

const root = new URL('../data/raw/', import.meta.url);
const rawPath = (name) => fileURLToPath(new URL(name, root));
const USAGE = 'usage: node scripts/capture-areas.mjs --date YYYY-MM-DD [--update] [--only towns-places|towns-cdp|towns-cousub|airport-osm|superior-neighborhoods|streets-osm]';
const { date, update } = captureArgs(process.argv.slice(2), USAGE);
const onlyAt = process.argv.indexOf('--only');
const only = onlyAt >= 0 ? process.argv[onlyAt + 1] : null;
const NAMES = ['towns-places', 'towns-cdp', 'towns-cousub', 'airport-osm', 'superior-neighborhoods', 'streets-osm'];
if (onlyAt >= 0 && !NAMES.includes(only ?? '')) {
  console.error(USAGE);
  process.exit(2);
}
const wanted = (name) => only === null || `areas-${only}` === name.replace(/\.(geojson|json)$/, '');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One Overpass query with the retries described above; `parse` checks the body. */
async function fetchOverpass(query, parse) {
  const body = `data=${encodeURIComponent(query)}`;
  const failures = [];
  for (let attempt = 0; attempt < OVERPASS_ATTEMPTS; attempt++) {
    const server = OVERPASS_SERVERS[attempt % OVERPASS_SERVERS.length];
    try {
      const bytes = await fetchBytes(server, { method: 'POST', body, timeoutMs: 180000 });
      return { parsed: parse(bytes.toString('utf8')), server };
    } catch (err) {
      failures.push(`attempt ${attempt + 1} (${server}): ${err instanceof Error ? err.message : String(err)}`);
      console.warn(failures[failures.length - 1]);
      if (attempt + 1 < OVERPASS_ATTEMPTS) await sleep(OVERPASS_WAIT_MS);
    }
  }
  console.error(`STOP: Overpass did not give a complete answer in ${OVERPASS_ATTEMPTS} attempts. Nothing was written. Try again later.\n${failures.join('\n')}`);
  process.exit(1);
}

const files = [];
for (const [name, layer, label] of [
  ['areas-towns-places.geojson', 4, 'TIGERweb incorporated places (layer 4)'],
  ['areas-towns-cdp.geojson', 5, 'TIGERweb census designated places (layer 5)'],
  ['areas-towns-cousub.geojson', 1, 'TIGERweb county subdivisions: townships and Wisconsin towns (layer 1)'],
]) {
  if (!wanted(name)) continue;
  const url = tigerUrl(layer);
  const bytes = await fetchBytes(url);
  const parsed = parseTigerAreas(bytes.toString('utf8'));
  files.push({ name, label, source: { url }, bytes, features: parsed.features.length, credit: TIGER_CREDIT, licence: TIGER_LICENCE });
  console.log(`fetched ${name}: ${bytes.length} bytes, ${parsed.features.length} features`);
}

if (wanted('areas-airport-osm.json')) {
  const { parsed: airport, server } = await fetchOverpass(OVERPASS_QUERY, parseOverpassAirport);
  const airportBytes = Buffer.from(reducedAirportText(airport.elements));
  parseAirportFile(airportBytes.toString('utf8')); // what is written reads back
  files.push({
    name: 'areas-airport-osm.json',
    label: 'OpenStreetMap aerodrome way of Duluth International Airport via Overpass (elements only)',
    source: { server, query: OVERPASS_QUERY, databaseSnapshot: airport.databaseSnapshot },
    bytes: airportBytes,
    features: airport.elements.length,
    credit: OSM_CREDIT,
    licence: OSM_LICENCE,
  });
  console.log(`fetched areas-airport-osm.json: ${airportBytes.length} bytes, ${airport.elements[0]?.geometry.length} nodes, from ${server}`);
}

if (wanted('areas-superior-neighborhoods.geojson')) {
  const bytes = await fetchBytes(SUPERIOR_URL);
  const parsed = parseSuperiorNeighborhoods(bytes.toString('utf8'));
  files.push({
    name: 'areas-superior-neighborhoods.geojson',
    label: 'City of Superior and Douglas County, Wisconsin GIS: the 9 official neighborhoods of Superior (OBJECTID and NBRHOOD only)',
    source: { url: SUPERIOR_URL },
    bytes,
    features: parsed.features.length,
    credit: SUPERIOR_CREDIT,
    licence: SUPERIOR_LICENCE,
  });
  console.log(`fetched areas-superior-neighborhoods.geojson: ${bytes.length} bytes, ${parsed.features.length} features`);
}

if (wanted('areas-streets-osm.json')) {
  const definition = parseDistrictDefinition(readFileSync(fileURLToPath(new URL(`../${DISTRICT_FILE}`, import.meta.url)), 'utf8'));
  const names = definitionStreetNames(definition);
  const query = streetQuery(names, STREET_BOX);
  const { parsed: streets, server } = await fetchOverpass(query, parseOverpassStreets);
  const missing = missingStreetNames(names, streets.elements);
  if (missing.length > 0) {
    console.error(`STOP: the street answer has no way named ${missing.map((n) => JSON.stringify(n)).join(', ')} (used in ${DISTRICT_FILE}). Nothing was written.`);
    process.exit(1);
  }
  const streetBytes = Buffer.from(reducedStreetElements(streets.elements));
  parseStreetFile(streetBytes.toString('utf8')); // what is written reads back
  files.push({
    name: 'areas-streets-osm.json',
    label: `OpenStreetMap named highway ways used by the district outlines of ${DISTRICT_FILE}, via Overpass (id, name and highway tags, geometry)`,
    source: { server, query, box: STREET_BOX, databaseSnapshot: streets.databaseSnapshot },
    bytes: streetBytes,
    features: streets.elements.length,
    credit: OSM_CREDIT,
    licence: OSM_LICENCE,
  });
  console.log(`fetched areas-streets-osm.json: ${streetBytes.length} bytes, ${streets.elements.length} ways for ${names.length} names, from ${server}`);
}

const states = files.map((f) => ({ f, pinned: comparePinned(rawPath(f.name), f.bytes) }));
const differing = states.filter((s) => s.pinned.state === 'differs');
if (differing.length > 0 && !update) {
  for (const { f, pinned } of differing) console.error(`differs: data/raw/${f.name} (committed sha256 ${pinned.committedSha256}, fetched ${sha256(f.bytes)})`);
  console.error('STOP: newly fetched bytes differ from the committed files. Nothing was written. Look at the difference, then pass --update to re-pin.');
  process.exit(1);
}

const entryOf = (f) => ({
  file: `data/raw/${f.name}`,
  description: f.label,
  ...f.source,
  ...(only !== null ? { capturedOn: date } : {}),
  bytes: f.bytes.length,
  sha256: sha256(f.bytes),
  features: f.features,
  credit: f.credit,
  licence: f.licence,
});
let manifest;
const manifestPath = rawPath('areas-inputs.json');
if (only !== null && existsSync(manifestPath)) {
  // One file captured: every other entry is kept exactly as it was, in its place; a new file goes at the end.
  manifest = parseInputsManifest(readFileSync(manifestPath, 'utf8'), 'data/raw/areas-inputs.json', 'duluth-areas-inputs');
  for (const f of files) {
    const at = manifest.files.findIndex((e) => e.file === `data/raw/${f.name}`);
    if (at >= 0) manifest.files[at] = entryOf(f);
    else manifest.files.push(entryOf(f));
  }
} else {
  manifest = { format: 'duluth-areas-inputs', version: 1, capturedOn: date, box: BOX, userAgent: 'duluth-temp-map/0.1 (static demo)', files: files.map(entryOf) };
}
// The manifest is checked against its schema before any file is written.
const manifestText = serialiseInputsManifest(manifest, 'data/raw/areas-inputs.json');
mkdirSync(fileURLToPath(root), { recursive: true });
for (const f of files) writeFileSync(rawPath(f.name), f.bytes);
writeFileSync(manifestPath, manifestText);
for (const s of states) console.log(`wrote data/raw/${s.f.name} (${s.pinned.state})`);
console.log('wrote data/raw/areas-inputs.json');
