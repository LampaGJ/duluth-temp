#!/usr/bin/env node
// @manipulation capture-buildings
//   in:     the Overture Maps buildings theme, release 2026-11-18.0 (public Parquet on S3, read through DuckDB with no account),
//           the rows whose bounding box meets the map rectangle (west -92.45, east -91.85, south 46.60, north 46.95); the registry source `buildings-overture`
//           (scripts/lib/update/registry.mjs) that the data updater's fetch engine runs as one DuckDB query (SQL in scripts/lib/buildings-capture.mjs)
//   out:    data/cache/buildings-overture.ndjson (one building per line, ordered by id; large and NOT committed: see .gitignore)
//           + data/raw/buildings-inputs.json (a `duluth-updater-inputs` manifest: the plan hash, capture date, row count, bytes, sha256, credit; checked against the
//           manifest schema in scripts/lib/inputs-manifest.mjs before the cache is moved into place); both are written by scripts/update.mjs, not by this script
//   effect: preserves (every selected column of every row is written as the query returns it, byte for byte; each line is parsed with a Zod 4 schema first,
//           and nothing is kept if a row does not fit, the ids are not in order, or there are fewer than 50,000 rows)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind `npm run build:buildings`. The source is fetched through the updater (issue #58, item
// migrate-heavy-sources), so this script is a thin wrapper that runs `node scripts/update.mjs --only buildings-overture --force --no-bake` (with `--hold-changes`
// unless `--update`): no query, parse or pin of its own.
//
//   node scripts/capture-buildings.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; this script never reads the clock. The release is pinned by name in the SQL, so the bytes should not change;
// if the new sha256 differs from the pinned file the run STOPS before writing anything (exit 1) unless `--update` is passed. The query reads for about two
// minutes (DuckDB streams the Parquet footers and the matching row groups from S3) and needs the `duckdb` command.
//
// ONLY THESE COLUMNS ARE SELECTED: id, height, num_floors, subtype, class, the first source's dataset name, and the geometry. Never `*`,
// never `names`, source records or any free-text field: this repo is public and the cache must hold nothing that identifies a person.
// The strict schema in scripts/lib/buildings.mjs refuses a row with any other key.
//
// Progress: `reports/.progress/update.json` (the updater's heartbeat, through the shared helper in ~/.claude/lib/progress.mjs, when it exists on this machine).

import { runCapture } from './lib/update/wrapper.mjs';

process.exit(runCapture({ argv: process.argv.slice(2), usage: 'usage: node scripts/capture-buildings.mjs --date YYYY-MM-DD [--update]', keys: ['buildings-overture'] }));
