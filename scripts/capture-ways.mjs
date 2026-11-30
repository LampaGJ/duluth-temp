#!/usr/bin/env node
// @manipulation capture-ways
//   in:     three public answers for the map box west -92.45, east -91.85, south 46.60, north 46.95, all fetched through the fetch engine of the data updater
//           (scripts/update.mjs):
//           1. the City of Duluth trails layer (Parks / TrailsDuluthService, layer 14), one query, with ONLY the fields the bake reads (TRAIL_FIELDS in scripts/lib/ways.mjs)
//              (registry source trails-city);
//           2. the City of Duluth stream segments (TrakIT layer 1), pages of 1000 in a fixed order, with ONLY the fields the bake reads (STREAM_FIELDS)
//              (registry source streams-city);
//           3. OpenStreetMap through Overpass: every `highway` way and every `waterway` stream or river way (one request, `out tags geom;`, never `out meta`), asked of
//              the public map server first and, when both of its tries fail, of a second server (registry source ways-osm; streams-osm rides on the same answer)
//   out:    data/raw/ways-trails.json and data/raw/ways-streams.json (per feature the asked-for properties and the line parts, positions to six decimals),
//           data/cache/ways-osm.json (git-ignored cache, over 5 MB: per way the id, the tags in WAY_TAG_KEYS only and the node positions; sorted by id),
//           each with its `duluth-updater-inputs` manifest (data/raw/trails-city-inputs.json, data/raw/streams-city-inputs.json, data/raw/ways-osm-inputs.json, which
//           also names the server that answered), written by the updater
//   effect: reduces (every OpenStreetMap tag outside WAY_TAG_KEYS, the answer header and any meta are dropped; positions of the city layers are rounded
//           to six decimals; each answer is parsed with a strict Zod 4 schema first, so an attribute nobody reads fails the capture,
//           and nothing is written if any answer does not fit)
// @pocTriage: not a throwaway. A thin wrapper (issue #58, item migrate-light-sources): the three sources are registry sources fetched through the engine, so this
// script keeps its command line and its exit codes and runs `node scripts/update.mjs --only trails-city,streams-city,ways-osm --force --no-bake`. It has no paging
// loop, pause, retry rule or request of its own: those are the engine's and the host table's (scripts/lib/update/hosts.mjs).
//
//   node scripts/capture-ways.mjs --date YYYY-MM-DD [--update] [--only <source keys>]
//
// The date is required and goes into the manifests; this script never reads the clock. If a newly pinned file differs from the committed one the
// script STOPS before writing anything (exit 1) unless `--update` is passed. `--only` takes registry source keys among trails-city, streams-city and ways-osm.
// Never edit a pinned file by hand: change the lib or the registry and run it again.
import { runCapture } from './lib/update/wrapper.mjs';

const USAGE = 'usage: node scripts/capture-ways.mjs --date YYYY-MM-DD [--update] [--only <source keys>]';
const KEYS = ['trails-city', 'streams-city', 'ways-osm'];

process.exit(runCapture({ argv: process.argv.slice(2), usage: USAGE, keys: KEYS }));
