#!/usr/bin/env node
// @manipulation capture-terrain-tiles
//   in:     the data updater's registry entry `elevation-terrarium` (scripts/lib/update/registry.mjs): the Terrarium elevation tiles on the public AWS Open Data
//           bucket (s3.amazonaws.com/elevation-tiles-prod), the 16 tiles that cover the map box at zoom 11 and the 12 that cover the disc square at zoom 9
//   out:    the tile files under data/cache/terrain-tiles (git-ignored) and data/raw/terrain-tiles-inputs.json (every tile's z/x/y, bytes and sha256); both are
//           written by scripts/update.mjs through the fetch engine, never by this script
//   effect: preserves (this script only starts `node scripts/update.mjs --only elevation-terrarium --force --no-bake`; the tiles are kept as the bucket sends them)
// @pocTriage: not a throwaway. The thin entry point `npm run capture:terrain-tiles`, the same name pattern as every other capture. It does no request of its own.
//
//   node scripts/capture-terrain-tiles.mjs --date YYYY-MM-DD [--update]
//
// Run it by hand, and only when the elevation should be re-read from the bucket: the terrain bake (`npm run build:terrain`) reads the pinned tiles and its
// output must stay byte-identical. As with the other captures, a tile that now differs from the pinned manifest stops the run before anything is written
// (exit 1) unless `--update` is passed; after a fetch, compare the manifest with git before you bake. Exit codes are those of the capture scripts.
import { runCapture } from './lib/update/wrapper.mjs';

process.exit(runCapture({ argv: process.argv.slice(2), usage: 'usage: node scripts/capture-terrain-tiles.mjs --date YYYY-MM-DD [--update]', keys: ['elevation-terrarium'] }));
