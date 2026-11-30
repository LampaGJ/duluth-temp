#!/usr/bin/env node
// @manipulation capture-lines
//   in:     three US Census TIGERweb responses (primary roads, secondary roads, railroads) and one OpenStreetMap Overpass response (bridge ways: roads from
//           motorway to tertiary, and railways), all for the map box west -92.45, east -91.85, south 46.60, north 46.95, the TIGERweb ones with ONLY the
//           fields the bake reads (`outFields=NAME,RTTYP,MTFCC` for roads, `NAME,MTFCC` for railroads: TIGER_LINE_LAYERS in scripts/lib/geojson.mjs, which also
//           makes the response schema strict); one TIGERweb local-roads response (layer 8: Lake Avenue to the Aerial Lift Bridge, a small box round the bridge,
//           NAME and MTFCC only). All four registry requests of `roads-rail-tiger` and the one of `bridges-osm` go through the fetch engine of the data
//           updater (scripts/update.mjs), one request at a time, TIGERweb 1 s apart and Overpass as its host declares
//   out:    data/raw/lines-roads-primary.geojson, lines-roads-secondary.geojson, lines-rail.geojson, lines-streets-local.geojson (the response bytes, unchanged)
//           + data/raw/roads-rail-tiger-inputs.json, and data/raw/lines-bridges-osm.json (the response bytes, unchanged) + data/raw/bridges-osm-inputs.json:
//           one `duluth-updater-inputs` manifest per source (scripts/lib/inputs-manifest.mjs; each written with its files or not at all)
//   effect: preserves (the raw bytes are written exactly as received; each response is parsed with a strict Zod 4 schema first, so an attribute the bake
//           does not read fails the capture, and nothing is written if any response does not fit)
// @pocTriage: not a throwaway. A thin wrapper (issue #58, items migrate-light-sources and migrate-heavy-sources): the two sources are registry entries
// fetched through the engine, so this script keeps its command line and its exit codes and runs `node scripts/update.mjs --only roads-rail-tiger,bridges-osm
// --force --no-bake`. It has no paging loop, no pause and no retry rule of its own: those are the engine's and the host table's (scripts/lib/update/hosts.mjs).
//
//   node scripts/capture-lines.mjs --date YYYY-MM-DD [--update] [--only <source keys>]
//
// The date is required and goes into the manifests; nothing here reads the clock. The services can change without notice, so if any newly fetched file
// differs from the pinned one the capture STOPS before writing anything (exit 1) unless `--update` is passed. (An Overpass answer carries the time of its
// database snapshot in its header, so the bridges differ on every run: re-capturing them needs `--update`.) `--only` takes the registry source keys
// roads-rail-tiger (the four TIGERweb files together) and bridges-osm. Never edit a raw file by hand: change the lib or the registry and run it again.
import { runCapture } from './lib/update/wrapper.mjs';

const USAGE = 'usage: node scripts/capture-lines.mjs --date YYYY-MM-DD [--update] [--only <source keys>], a source key being roads-rail-tiger or bridges-osm';
const KEYS = ['roads-rail-tiger', 'bridges-osm'];

process.exit(runCapture({ argv: process.argv.slice(2), usage: USAGE, keys: KEYS }));
