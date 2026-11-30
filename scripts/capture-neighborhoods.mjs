#!/usr/bin/env node
// @manipulation capture-neighborhoods
//   in:     one response from the City of Duluth ArcGIS Online service Neighborhoods_Duluth (31 polygons, GeoJSON, WGS84), through the fetch engine of the
//           data updater (scripts/update.mjs, registry source neighborhoods-city)
//   out:    data/raw/neighborhoods.geojson (the response bytes, unchanged) + data/raw/neighborhoods-city-inputs.json (a `duluth-updater-inputs` manifest:
//           date, bytes, sha256, feature count, credit; scripts/lib/inputs-manifest.mjs; written with the file or not at all)
//   effect: preserves (the raw bytes are written exactly as received; the response is parsed with a Zod 4 schema first, and nothing is written if it does not fit)
// @pocTriage: not a throwaway. A thin wrapper (issue #58, item migrate-light-sources): the layer is a registry source fetched through the engine, so this
// script keeps its command line and its exit codes and runs `node scripts/update.mjs --only neighborhoods-city --force --no-bake`. It has no request of its own.
//
//   node scripts/capture-neighborhoods.mjs --date YYYY-MM-DD [--update] [--only <source keys>]
//
// The date is required and goes into the manifest; nothing here reads the clock. The service can change without notice, so if the newly fetched bytes differ
// from the pinned file the capture STOPS before writing anything (exit 1) unless `--update` is passed. Never edit data/raw/neighborhoods.geojson by hand.
//
// ONLY TWO FIELDS ARE ASKED FOR (`outFields=NAME,ID`), the two the bake reads. The layer also carries edit-tracking attributes (`created_user`,
// `last_edited_user`, dates) that hold account names and a person's email address; this repo is public, so they are never requested, and the schema in
// scripts/lib/geojson.mjs refuses a response whose properties hold anything else.
import { runCapture } from './lib/update/wrapper.mjs';

const USAGE = 'usage: node scripts/capture-neighborhoods.mjs --date YYYY-MM-DD [--update] [--only <source keys>]';
const KEYS = ['neighborhoods-city'];

process.exit(runCapture({ argv: process.argv.slice(2), usage: USAGE, keys: KEYS }));
