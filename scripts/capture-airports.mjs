#!/usr/bin/env node
// @manipulation capture-airports
//   in:     one OpenStreetMap Overpass response: aeroway ways (runway, taxiway, apron, terminal, hangar) inside the map box west -92.45, east -91.85,
//           south 46.60, north 46.95, and building ways inside a small box round Duluth International (KDLH_BOX in scripts/lib/airports-capture.mjs), through
//           the fetch engine of the data updater (scripts/update.mjs, registry source airports-osm)
//   out:    data/raw/airports-osm.json (per way: id, the tags in AIRPORT_TAG_KEYS only, and the node positions; sorted by id)
//           + data/raw/airports-osm-inputs.json (a `duluth-updater-inputs` manifest: date, bytes, sha256, way count, credit; scripts/lib/inputs-manifest.mjs;
//           written with the file or not at all)
//   effect: reduces (every tag outside AIRPORT_TAG_KEYS, the answer header and any meta are dropped before writing; ways left with no kept tag are dropped;
//           the answer is parsed with a Zod 4 schema first and the pinned file with a strict one, and nothing is written if either fails)
// @pocTriage: not a throwaway. A thin wrapper (issue #58, item migrate-heavy-sources): the airports are a registry source fetched through the engine, so this
// script keeps its command line and its exit codes and runs `node scripts/update.mjs --only airports-osm --force --no-bake`. It has no retry loop of its own:
// the repeat after a refused request and its wait are the host table's (scripts/lib/update/hosts.mjs).
//
//   node scripts/capture-airports.mjs --date YYYY-MM-DD [--update] [--only <source keys>]
//
// The aerodrome boundary polygons are NOT captured here (the areas capture does that). Geometry and tags only: the query says `out tags geom;`, never
// `out meta`, so no user name, uid, changeset or timestamp is ever received. The date is required and goes into the manifest; nothing here reads the clock.
// If the newly pinned file differs from the committed one the capture STOPS before writing anything (exit 1) unless `--update` is passed. Never edit the raw
// file by hand: change the lib or the registry and run it again.
import { runCapture } from './lib/update/wrapper.mjs';

const USAGE = 'usage: node scripts/capture-airports.mjs --date YYYY-MM-DD [--update] [--only <source keys>]';
const KEYS = ['airports-osm'];

process.exit(runCapture({ argv: process.argv.slice(2), usage: USAGE, keys: KEYS }));
