#!/usr/bin/env node
// @manipulation capture-buildings
//   in:     the Overture Maps buildings theme, release 2026-11-18.0 (public Parquet on S3, read through DuckDB with no account),
//           the rows whose bounding box meets the map rectangle (west -92.45, east -91.85, south 46.60, north 46.95)
//   out:    data/cache/buildings-overture.ndjson (one building per line, ordered by id; large and NOT committed: see .gitignore)
//           + data/raw/buildings-inputs.json (release, the exact SQL, DuckDB version, capture date, row count, bytes, sha256, credit, licence; checked
//           against the manifest schema in scripts/lib/inputs-manifest.mjs before the cache is moved into place)
//   effect: preserves (every selected column of every row is written as the query returns it; each line is parsed with a Zod 4 schema first,
//           and nothing is kept if a row does not fit, the ids are not in order, or there are fewer than 50,000 rows)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind `npm run build:buildings`.
//
//   node scripts/capture-buildings.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; this script never reads the clock. The release is pinned by name in the SQL, so the
// bytes should not change; if the new sha256 differs from the committed manifest the script STOPS before writing anything unless
// `--update` is passed. The query reads for about two minutes (DuckDB streams the Parquet footers and the matching row groups from S3).
//
// ONLY THESE COLUMNS ARE SELECTED: id, height, num_floors, subtype, class, the first source's dataset name, and the geometry. Never `*`,
// never `names`, source records or any free-text field: this repo is public and the cache must hold nothing that identifies a person.
// The strict schema in scripts/lib/buildings.mjs refuses a row with any other key.
//
// Progress: `reports/.progress/capture-buildings.json` (the shared helper in ~/.claude/lib/progress.mjs, when it exists on this machine).

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { captureArgs, sha256 } from './lib/capture.mjs';
import { BuildingRowSchema } from './lib/buildings.mjs';
import { parseInputsManifest, serialiseInputsManifest } from './lib/inputs-manifest.mjs';

const RELEASE = '2026-11-18.0';
const BOX = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };
const MIN_ROWS = 50_000;
const CACHE_REL = 'data/cache/buildings-overture.ndjson';
const TMP_REL = `${CACHE_REL}.tmp`;
const CREDIT = 'Overture Maps Foundation; OpenStreetMap contributors; Microsoft (ML building footprints)';
const LICENCE = 'ODbL 1.0 (Open Database License)';

/** The exact text DuckDB runs. The output path is relative to the repository root, where the child process runs. */
const SQL = `LOAD httpfs;
LOAD spatial;
SET s3_region='us-west-2';
COPY (
  SELECT id, height, num_floors, subtype, class, sources[1].dataset AS primary_source, ST_AsGeoJSON(geometry) AS geometry
  FROM read_parquet('s3://overturemaps-us-west-2/release/${RELEASE}/theme=buildings/type=building/*', hive_partitioning=1)
  WHERE bbox.xmin <= ${BOX.east} AND bbox.xmax >= ${BOX.west} AND bbox.ymin <= ${BOX.north} AND bbox.ymax >= ${BOX.south}
  ORDER BY id
) TO '${TMP_REL}' (FORMAT JSON);
`;

const root = fileURLToPath(new URL('..', import.meta.url));
const manifestPath = join(root, 'data', 'raw', 'buildings-inputs.json');
const cachePath = join(root, CACHE_REL);
const tmpPath = join(root, TMP_REL);

const { date, update } = captureArgs(process.argv.slice(2), 'usage: node scripts/capture-buildings.mjs --date YYYY-MM-DD [--update]');

/** The shared pollable-progress helper; a no-op where it is not installed, so the script still runs on another machine. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const progress = await loadProgress();
const p = progress('capture-buildings', { total: 3, everyN: 1 });

function run(args) {
  const res = spawnSync('duckdb', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (res.error) throw new Error(`could not run duckdb: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`duckdb exited with status ${res.status}: ${res.stderr}`);
  return res.stdout;
}

const duckdbVersion = run(['--version']).trim();
mkdirSync(join(root, 'data', 'cache'), { recursive: true });
if (existsSync(tmpPath)) rmSync(tmpPath);

console.log(`running DuckDB ${duckdbVersion} on release ${RELEASE} (about two minutes)`);
p.tick(1, { step: 'query' });
run(['-c', SQL]);

// ---- parse every line at the boundary ----------------------------------------------------------------------------------------
p.tick(2, { step: 'parse' });
const bytes = readFileSync(tmpPath);
const text = bytes.toString('utf8');
if (!text.endsWith('\n')) throw new Error('the query output does not end with a newline: it was cut short');
const lines = text.slice(0, -1).split('\n');
let previousId = null;
let rowCount = 0;
for (let i = 0; i < lines.length; i++) {
  let raw;
  try {
    raw = JSON.parse(lines[i]);
  } catch (err) {
    throw new Error(`line ${i + 1} is not JSON: ${err.message}`);
  }
  const parsed = BuildingRowSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`line ${i + 1} is not a building row: ${z.prettifyError(parsed.error)}`);
  const id = parsed.data.id;
  if (previousId !== null && !(previousId < id)) throw new Error(`line ${i + 1}: id ${id} does not come after ${previousId}; the rows are not ordered by id, or an id repeats`);
  previousId = id;
  rowCount++;
}
if (rowCount < MIN_ROWS) throw new Error(`only ${rowCount} rows came back; expected at least ${MIN_ROWS} for this rectangle. Nothing was kept.`);
const sha = sha256(bytes);
console.log(`${rowCount} rows, ${bytes.length} bytes, sha256 ${sha}`);

// ---- pin ---------------------------------------------------------------------------------------------------------------------
if (existsSync(manifestPath)) {
  const committed = parseInputsManifest(readFileSync(manifestPath, 'utf8'), 'data/raw/buildings-inputs.json', 'duluth-buildings-inputs');
  if (committed.sha256 !== sha && !update) {
    rmSync(tmpPath);
    console.error(
      `STOP: the query now returns different bytes than data/raw/buildings-inputs.json records (committed sha256 ${committed.sha256}, new ${sha}). ` +
        'Nothing was written. Look at the difference, then pass --update to re-pin.',
    );
    process.exit(1);
  }
}
const manifest = {
  format: 'duluth-buildings-inputs',
  version: 1,
  source: 'Overture Maps buildings theme',
  release: RELEASE,
  box: BOX,
  sql: SQL,
  duckdbVersion,
  capturedOn: date,
  file: CACHE_REL,
  committed: false,
  rows: rowCount,
  bytes: bytes.length,
  sha256: sha,
  credit: CREDIT,
  licence: LICENCE,
};
// The manifest is checked against its schema before the cache is moved into place or the manifest written.
const manifestText = serialiseInputsManifest(manifest, 'data/raw/buildings-inputs.json');
renameSync(tmpPath, cachePath);
mkdirSync(join(root, 'data', 'raw'), { recursive: true });
writeFileSync(manifestPath, manifestText);
p.done({ rows: rowCount });
console.log(`wrote ${CACHE_REL} and data/raw/buildings-inputs.json`);
