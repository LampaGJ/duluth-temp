#!/usr/bin/env node
// @manipulation capture-neighborhoods
//   in:     one response from the City of Duluth ArcGIS Online service Neighborhoods_Duluth (31 polygons, GeoJSON, WGS84)
//   out:    data/raw/neighborhoods.geojson (the response bytes, unchanged) + data/raw/neighborhoods-inputs.json (url, date, bytes, sha256, feature count, credit, licence;
//           checked against the manifest schema in scripts/lib/inputs-manifest.mjs before either file is written)
//   effect: preserves (the raw bytes are written exactly as received; the response is parsed with a Zod 4 schema first, and nothing is written if it does not fit)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind `npm run build:neighborhoods`.
//
//   node scripts/capture-neighborhoods.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; this script never reads the clock. The service can change without notice, so
// if the newly fetched bytes differ from the committed file the script STOPS before writing anything unless `--update` is passed.
// Never edit data/raw/neighborhoods.geojson by hand: change this script and run it again.
//
// ONLY TWO FIELDS ARE ASKED FOR (`outFields=NAME,ID`), the two the bake reads. The layer also carries edit-tracking attributes
// (`created_user`, `last_edited_user`, dates) that hold account names and a person's email address; this repo is public, so they are
// never requested, and the schema in scripts/lib/geojson.mjs refuses a response whose properties hold anything else.

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { captureArgs, comparePinned, fetchBytes, sha256 } from './lib/capture.mjs';
import { parseNeighborhoodsGeoJson } from './lib/geojson.mjs';
import { serialiseInputsManifest } from './lib/inputs-manifest.mjs';

const URL_SOURCE =
  'https://services.arcgis.com/DgKyOSWnVuXUe0Jp/arcgis/rest/services/Neighborhoods_Duluth/FeatureServer/0/query?where=1%3D1&outFields=NAME,ID&outSR=4326&f=geojson';
const CREDIT = 'City of Duluth Planning Division';
// The licence field of the ArcGIS Online item reads "CC BY-NC-ND"; recorded as found.
const LICENCE = 'CC BY-NC-ND';

const root = new URL('../data/raw/', import.meta.url);
const rawPath = fileURLToPath(new URL('neighborhoods.geojson', root));
const manifestPath = fileURLToPath(new URL('neighborhoods-inputs.json', root));

const { date, update } = captureArgs(process.argv.slice(2), 'usage: node scripts/capture-neighborhoods.mjs --date YYYY-MM-DD [--update]');

const bytes = await fetchBytes(URL_SOURCE);
const parsed = parseNeighborhoodsGeoJson(bytes.toString('utf8'));
const sha = sha256(bytes);
console.log(`fetched ${bytes.length} bytes, sha256 ${sha}, ${parsed.features.length} neighborhoods`);

const pinned = comparePinned(rawPath, bytes);
if (pinned.state === 'differs' && !update) {
  console.error(
    `STOP: the service now answers with different bytes than data/raw/neighborhoods.geojson (committed sha256 ${pinned.committedSha256}, fetched ${sha}). ` +
      'Nothing was written. Look at the difference, then pass --update to re-pin.',
  );
  process.exit(1);
}

const manifest = {
  format: 'duluth-neighborhoods-inputs',
  version: 1,
  url: URL_SOURCE,
  capturedOn: date,
  file: 'data/raw/neighborhoods.geojson',
  bytes: bytes.length,
  sha256: sha,
  features: parsed.features.length,
  credit: CREDIT,
  licence: LICENCE,
  userAgent: 'duluth-temp-map/0.1 (static demo)',
};
// The manifest is checked against its schema before either file is written.
const manifestText = serialiseInputsManifest(manifest, 'data/raw/neighborhoods-inputs.json');
mkdirSync(fileURLToPath(root), { recursive: true });
writeFileSync(rawPath, bytes);
writeFileSync(manifestPath, manifestText);
console.log(`wrote data/raw/neighborhoods.geojson (${pinned.state}) and data/raw/neighborhoods-inputs.json`);
