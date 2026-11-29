#!/usr/bin/env node
// @manipulation capture-areas
//   in:     three US Census TIGERweb responses (incorporated places, census designated places, county subdivisions: NAME and GEOID only)
//           and one OpenStreetMap Overpass response (the aerodrome way of Duluth International Airport, ICAO KDLH, tags and geometry only),
//           all for the map box west -92.45, east -91.85, south 46.60, north 46.95
//   out:    data/raw/areas-towns-places.geojson, areas-towns-cdp.geojson, areas-towns-cousub.geojson (the response bytes, unchanged),
//           data/raw/areas-airport-osm.json (the answer's elements only; see below) + data/raw/areas-inputs.json (per file: url or query, date,
//           bytes, sha256, feature count, credit, licence)
//   effect: preserves for the TIGERweb files (written exactly as received, parsed with a Zod 4 schema first); reduces for the airport file (the
//           Overpass header, which carries the database snapshot time, is dropped, and the time goes in the manifest as `databaseSnapshot`)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind `npm run build:neighborhoods`.
//
//   node scripts/capture-areas.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; this script never reads the clock. The services can change without notice, so if any
// newly fetched file differs from the committed one the script STOPS before writing anything unless `--update` is passed. Overpass is
// flaky: at most 3 attempts, alternating between the main server and one mirror, 5 s apart. Never edit a raw file by hand.
//
// ONLY THE FIELDS THE BAKE READS ARE ASKED FOR: `outFields=NAME,GEOID` for TIGERweb; for the airport, `out tags geom;` (never `out meta`, which
// would carry the user, uid, changeset and timestamp of every edit). The schemas in scripts/lib/geojson.mjs refuse any other attribute or tag.
// The TIGERweb geometry is generalised by the server (`maxAllowableOffset` 0.00005 degrees, about 5 m, five decimals): the bake simplifies
// to 12 m anyway, and the committed files stay small.

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { captureArgs, comparePinned, fetchBytes, sha256 } from './lib/capture.mjs';
import { parseAirportFile, parseOverpassAirport, parseTigerAreas, reducedAirportText } from './lib/areas.mjs';

const BOX = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };
const TIGER_BASE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Places_CouSub_ConCity_SubMCD/MapServer';
const tigerUrl = (layer) =>
  `${TIGER_BASE}/${layer}/query?geometry=${BOX.west},${BOX.south},${BOX.east},${BOX.north}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=NAME,GEOID&outSR=4326&maxAllowableOffset=0.00005&geometryPrecision=5&f=geojson`;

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

const root = new URL('../data/raw/', import.meta.url);
const rawPath = (name) => fileURLToPath(new URL(name, root));
const { date, update } = captureArgs(process.argv.slice(2), 'usage: node scripts/capture-areas.mjs --date YYYY-MM-DD [--update]');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchAirport() {
  const body = `data=${encodeURIComponent(OVERPASS_QUERY)}`;
  const failures = [];
  for (let attempt = 0; attempt < OVERPASS_ATTEMPTS; attempt++) {
    const server = OVERPASS_SERVERS[attempt % OVERPASS_SERVERS.length];
    try {
      const bytes = await fetchBytes(server, { method: 'POST', body, timeoutMs: 120000 });
      return { parsed: parseOverpassAirport(bytes.toString('utf8')), server };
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
  const url = tigerUrl(layer);
  const bytes = await fetchBytes(url);
  const parsed = parseTigerAreas(bytes.toString('utf8'));
  files.push({ name, label, source: { url }, bytes, features: parsed.features.length, credit: TIGER_CREDIT, licence: TIGER_LICENCE });
  console.log(`fetched ${name}: ${bytes.length} bytes, ${parsed.features.length} features`);
}

const { parsed: airport, server } = await fetchAirport();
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

const states = files.map((f) => ({ f, pinned: comparePinned(rawPath(f.name), f.bytes) }));
const differing = states.filter((s) => s.pinned.state === 'differs');
if (differing.length > 0 && !update) {
  for (const { f, pinned } of differing) console.error(`differs: data/raw/${f.name} (committed sha256 ${pinned.committedSha256}, fetched ${sha256(f.bytes)})`);
  console.error('STOP: newly fetched bytes differ from the committed files. Nothing was written. Look at the difference, then pass --update to re-pin.');
  process.exit(1);
}

mkdirSync(fileURLToPath(root), { recursive: true });
for (const f of files) writeFileSync(rawPath(f.name), f.bytes);
const manifest = {
  format: 'duluth-areas-inputs',
  version: 1,
  capturedOn: date,
  box: BOX,
  userAgent: 'duluth-temp-map/0.1 (static demo)',
  files: files.map((f) => ({
    file: `data/raw/${f.name}`,
    description: f.label,
    ...f.source,
    bytes: f.bytes.length,
    sha256: sha256(f.bytes),
    features: f.features,
    credit: f.credit,
    licence: f.licence,
  })),
};
writeFileSync(rawPath('areas-inputs.json'), `${JSON.stringify(manifest, null, 2)}\n`);
for (const s of states) console.log(`wrote data/raw/${s.f.name} (${s.pinned.state})`);
console.log('wrote data/raw/areas-inputs.json');
