#!/usr/bin/env node
// @manipulation capture-openspace
//   in:     four ArcGIS REST layers, each queried for the map box west -92.45, east -91.85, south 46.60, north 46.95 in pages (read only, one request at a time
//           with a pause, through the fetch engine of the data updater, scripts/update.mjs): the City of Duluth park boundaries (ParkBoundaryService layer 0),
//           the St. Louis County right-of-way polygons that are Active (Cadastral layer 11) and Vacated (layer 17), and the county road centerlines (Open_Data
//           layer 18); ONLY the fields the bake reads (`outFields`: OPEN_SPACE_LAYERS in scripts/lib/openspace-capture.mjs, which also makes the response schema strict)
//   out:    data/raw/openspace-parks.geojson, data/raw/openspace-row-active.geojson, data/raw/openspace-row-vacated.geojson, data/raw/openspace-centrelines.geojson
//           + one `duluth-updater-inputs` manifest per layer: data/raw/parks-city-inputs.json, data/raw/row-active-county-inputs.json,
//           data/raw/row-vacated-county-inputs.json, data/raw/road-centrelines-county-inputs.json (scripts/lib/inputs-manifest.mjs; each written with its file or not at all)
//   effect: preserves (every feature is kept as received, in the server's order, in one FeatureCollection per layer; each page is parsed with a strict Zod 4 schema first,
//           the pages must add up to the layer's own count of the box, and nothing is written if any layer does not fit)
// @pocTriage: not a throwaway. A thin wrapper (issue #58, item migrate-light-sources): the four layers are registry sources fetched through the engine, so this
// script keeps its command line and its exit codes and runs `node scripts/update.mjs --only parks-city,row-active-county,row-vacated-county,road-centrelines-county
// --force --no-bake`. It has no paging loop, no pause and no retry rule of its own: those are the engine's and the host table's (scripts/lib/update/hosts.mjs).
//
//   node scripts/capture-openspace.mjs --date YYYY-MM-DD [--update] [--only <source keys>]
//
// The date is required and goes into the manifests; nothing here reads the clock. The services can change without notice, so if a newly fetched file differs
// from the pinned one the capture STOPS before writing anything (exit 1) unless `--update` is passed. `--only` takes registry source keys among the four above.
// The layers hold editor accounts and edit dates (the parks layer has `created_user` and `last_edited_user`); this repository is public, so they are never
// requested, and the schema refuses an answer that carries one. Never edit a raw file by hand: change the lib or the registry and run it again.
import { runCapture } from './lib/update/wrapper.mjs';

const USAGE = 'usage: node scripts/capture-openspace.mjs --date YYYY-MM-DD [--update] [--only <source keys>]';
const KEYS = ['parks-city', 'row-active-county', 'row-vacated-county', 'road-centrelines-county'];

process.exit(runCapture({ argv: process.argv.slice(2), usage: USAGE, keys: KEYS }));
