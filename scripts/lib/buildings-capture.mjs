// The pure steps of the Overture buildings capture, which used to be inline in scripts/capture-buildings.mjs (issue #58, item migrate-heavy-sources):
// the SQL DuckDB runs, the release it names, and the check of what it answered (every line a strict building row, the ids in order, enough rows). The data
// updater's engine runs the query (scripts/lib/update/runners.mjs) and `finishBuildings` is the assembly of the source (scripts/lib/update/assemble.mjs, the
// `finish` option): the pinned bytes are the query's own output, unchanged. No clock, no network, no file access.
import { z } from 'zod';
import { BuildingRowSchema } from './buildings.mjs';

/** The Overture release, pinned by name: the bytes of the answer should not change. A new release is a change to this constant, not a refresh. */
export const OVERTURE_RELEASE = '2026-11-18.0';
/** The licence of the buildings theme, as the baked sidecar records it (the updater's manifest carries the credit, not the licence). */
export const BUILDINGS_LICENCE = 'ODbL 1.0 (Open Database License)';
/** The scratch file DuckDB writes (`COPY ... TO`), relative to the repository root, where the child process runs. The runner reads it and removes it. */
export const BUILDINGS_TMP = 'data/cache/buildings-overture.ndjson.tmp';
/** Fewer rows than this for the map rectangle means the query was cut short or the release changed shape. */
export const MIN_ROWS = 50_000;

/**
 * The exact text DuckDB runs: the buildings theme of the release, the rows whose bounding box meets the rectangle, ordered by id.
 * ONLY THESE COLUMNS ARE SELECTED: id, height, num_floors, subtype, class, the first source's dataset name, and the geometry. Never `*`, never `names`, source
 * records or any free-text field: this repo is public and the cache must hold nothing that identifies a person. `box` is `{ west, east, south, north }`.
 */
export function buildingsSql(box, release = OVERTURE_RELEASE, output = BUILDINGS_TMP) {
  return `LOAD httpfs;
LOAD spatial;
SET s3_region='us-west-2';
COPY (
  SELECT id, height, num_floors, subtype, class, sources[1].dataset AS primary_source, ST_AsGeoJSON(geometry) AS geometry
  FROM read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=buildings/type=building/*', hive_partitioning=1)
  WHERE bbox.xmin <= ${box.east} AND bbox.xmax >= ${box.west} AND bbox.ymin <= ${box.north} AND bbox.ymax >= ${box.south}
  ORDER BY id
) TO '${output}' (FORMAT JSON);
`;
}

/**
 * Check a query's output, line by line, and return the number of rows. Throws a plain message (the line number first) when the text does not end with a
 * newline (it was cut short), a line is not JSON or not a strict building row, an id does not come after the one before it (the rows are not ordered by id,
 * or an id repeats), or fewer than `minRows` rows came back.
 */
export function parseBuildingLines(text, minRows = MIN_ROWS) {
  if (!text.endsWith('\n')) throw new Error('the query output does not end with a newline: it was cut short');
  const lines = text.slice(0, -1).split('\n');
  let previousId = null;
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
  }
  if (lines.length < minRows) throw new Error(`only ${lines.length} rows came back; expected at least ${minRows} for this rectangle. Nothing was kept.`);
  return lines.length;
}

/** The assembly `finish` function of a source with a floor of `minRows` rows (the real one is `finishBuildings`; a test passes a small floor). */
export const makeFinishBuildings = (minRows) => (answers) => {
  const text = answers[0];
  return { text, records: parseBuildingLines(text, minRows) };
};

/** The `finish` function the registry names for `buildings-overture` (scripts/lib/update/registry.mjs): the query output is pinned as it came, after the checks above. */
export const finishBuildings = makeFinishBuildings(MIN_ROWS);
