import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { BUILDINGS_TMP, MIN_ROWS, OVERTURE_RELEASE, buildingsSql, makeFinishBuildings } from '../scripts/lib/buildings-capture.mjs';
import { codeHashes } from '../scripts/lib/update/assemble.mjs';
import { createEngine, fakeClock, nodeStagingIo, type EngineRunner } from '../scripts/lib/update/engine.mjs';
import { MAP_BOX, loadRegistry, sourceByKey, type Source } from '../scripts/lib/update/index.mjs';
import { createEngineRunner } from '../scripts/lib/update/runners.mjs';
import { updateViaEngine } from '../scripts/lib/update/run.mjs';

// The engine-query kind (issue #58, item migrate-heavy-sources): a query engine (DuckDB) runs as ONE staged batch whose output hash is journalled, and the
// Overture buildings capture goes through it. No network and no DuckDB: the runner is a function the test writes, or the real runner with a fake process.

const repo = join(__dirname, '..');
const real = loadRegistry();
const readRepo = (p: string) => (existsSync(join(repo, p)) ? readFileSync(join(repo, p), 'utf8') : null);
const source = sourceByKey(real, 'buildings-overture');
const enc = (s: string) => new TextEncoder().encode(s);
const sha = (b: Uint8Array | string) =>
  createHash('sha256')
    .update(typeof b === 'string' ? enc(b) : b)
    .digest('hex');

/** One DuckDB `COPY ... (FORMAT JSON)` line: the six selected columns and the GeoJSON geometry. */
const row = (id: string, over: Record<string, unknown> = {}) =>
  JSON.stringify({
    id,
    height: null,
    num_floors: null,
    subtype: null,
    class: null,
    primary_source: 'OpenStreetMap',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-92.1, 46.8],
          [-92.1, 46.81],
          [-92.09, 46.81],
          [-92.1, 46.8],
        ],
      ],
    },
    ...over,
  });
const SAMPLE = `${[row('a-1', { height: 7.5 }), row('a-2', { num_floors: 2 }), row('b-1', { subtype: 'residential', class: 'house' }), row('c-9')].join('\n')}\n`;

function newRoot() {
  const root = mkdtempSync(join(tmpdir(), 'engine-query-'));
  mkdirSync(join(root, 'data', 'cache'), { recursive: true });
  return root;
}

/** Run the buildings source through the engine with `runEngine` and a floor of `minRows` rows. */
async function runSource(runEngine: EngineRunner | undefined, { root = newRoot(), runKey = 'q', minRows = 3, src = source }: { root?: string; runKey?: string; minRows?: number; src?: Source } = {}) {
  const io = nodeStagingIo(join(root, 'data/cache/.staging'));
  const clock = fakeClock();
  const engine = createEngine({
    registry: real,
    transport: async () => ({ status: 500, headers: {}, body: new Uint8Array() }),
    sleep: clock.sleep,
    now: clock.now,
    io,
    runKey,
    maxRequests: 5,
    runEngine,
  });
  const outcome = await updateViaEngine({ engine, source: src, io, runKey, date: '2026-11-30', recordSchema: null, finish: makeFinishBuildings(minRows), code: codeHashes(src, readRepo), root });
  return { root, io, outcome };
}
const pinnedText = (root: string) => (existsSync(join(root, 'data/cache/buildings-overture.ndjson')) ? readFileSync(join(root, 'data/cache/buildings-overture.ndjson'), 'utf8') : null);

describe('the buildings entry of the registry', () => {
  it('is fetched through the engine as one DuckDB query, with the SQL, release and rectangle the capture script always used', () => {
    expect(source.viaUpdater).toBe(true);
    if (source.request.kind !== 'engine-query') throw new Error('engine-query');
    expect(source.request).toMatchObject({ engine: 'duckdb', output: BUILDINGS_TMP });
    expect(source.request.text).toBe(buildingsSql(MAP_BOX));
    expect(OVERTURE_RELEASE).toBe('2026-11-18.0');
    // The text the committed manifest recorded before the migration (data/raw/buildings-inputs.json at the commit before this one).
    expect(source.request.text).toBe(
      "LOAD httpfs;\nLOAD spatial;\nSET s3_region='us-west-2';\nCOPY (\n  SELECT id, height, num_floors, subtype, class, sources[1].dataset AS primary_source, ST_AsGeoJSON(geometry) AS geometry\n  FROM read_parquet('s3://overturemaps-us-west-2/release/2026-11-18.0/theme=buildings/type=building/*', hive_partitioning=1)\n  WHERE bbox.xmin <= -91.85 AND bbox.xmax >= -92.45 AND bbox.ymin <= 46.95 AND bbox.ymax >= 46.6\n  ORDER BY id\n) TO 'data/cache/buildings-overture.ndjson.tmp' (FORMAT JSON);\n",
    );
    expect(source.assembly?.finish).toEqual({ name: 'finishBuildings', path: 'scripts/lib/buildings-capture.mjs' });
    expect(MIN_ROWS).toBe(50_000);
  });
});

describe('an engine query through the engine', () => {
  it('runs the engine once, stages its output as one batch with the output hash journalled, and hands the runner the SQL and the scratch file', async () => {
    const calls: { engine: string; text: string; output: string | null }[] = [];
    const runner: EngineRunner = async (q) => {
      calls.push({ engine: q.engine, text: q.text, output: q.output });
      return { body: enc(SAMPLE) };
    };
    const r = await runSource(runner);
    expect(calls).toEqual([{ engine: 'duckdb', text: buildingsSql(MAP_BOX), output: BUILDINGS_TMP }]);
    expect(r.outcome.fetch).toMatchObject({ status: 'complete', requests: 1, reused: 0, batches: [{ index: 0, label: 'duckdb query', status: 200, bytes: enc(SAMPLE).length, sha256: sha(SAMPLE) }] });
  });

  it('a resumed run takes the staged output and does not run the query again', async () => {
    const root = newRoot();
    let runs = 0;
    const runner: EngineRunner = async () => {
      runs++;
      return { body: enc(SAMPLE) };
    };
    // The first run stages the answer but stops at assembly (a floor above the sample); the second run, same key, finds the staged batch.
    const first = await runSource(runner, { root, minRows: 99 });
    expect(first.outcome.outcome).toBe('invalid');
    const second = await runSource(runner, { root });
    expect(runs).toBe(1);
    expect(second.outcome).toMatchObject({ outcome: 'pinned', fetch: { requests: 0, reused: 1 } });
  });

  it('a failed query stages nothing and pins nothing, and names the engine and what it said', async () => {
    const root = newRoot();
    const r = await runSource(
      async () => {
        throw new Error('duckdb exited with status 1: IO Error: could not connect to s3');
      },
      { root },
    );
    expect(r.outcome.outcome).toBe('stopped');
    expect(r.outcome.fetch.stop).toMatchObject({ code: 'engine-failed' });
    expect(r.outcome.error).toMatch(/^buildings-overture: batch 0 \(duckdb query\): the duckdb query failed: duckdb exited with status 1: IO Error: could not connect to s3/);
    expect(r.io.read('q/buildings-overture/0000.body')).toBeNull();
    expect(pinnedText(root)).toBeNull();
    expect(existsSync(join(root, 'data/raw/buildings-inputs.json'))).toBe(false);
  });

  it('stops with the old reason when no runner is given, so a source is never run by a plan alone', async () => {
    const r = await runSource(undefined);
    expect(r.outcome.fetch.stop).toMatchObject({ code: 'not-http' });
  });

  it('counts the query as the one request of the source: a run budget of zero stops it before the query', async () => {
    const io = nodeStagingIo(join(newRoot(), 'data/cache/.staging'));
    const clock = fakeClock();
    let ran = false;
    const engine = createEngine({
      registry: real,
      transport: async () => ({ status: 500, headers: {}, body: new Uint8Array() }),
      sleep: clock.sleep,
      now: clock.now,
      io,
      runKey: 'b',
      maxRequests: 0,
      runEngine: async () => ((ran = true), { body: enc(SAMPLE) }),
    });
    const res = await engine.fetchSource(source);
    expect(res.stop).toMatchObject({ code: 'budget' });
    expect(ran).toBe(false);
  });
});

describe('offline proof: the engine path writes the bytes the capture script wrote from the same query output', () => {
  it('pins the query output byte for byte, with a manifest that names the plan, the count and the hash', async () => {
    const a = await runSource(async () => ({ body: enc(SAMPLE) }));
    const b = await runSource(async () => ({ body: enc(SAMPLE) }));
    // capture-buildings.mjs moved the query's output file into place unchanged: the pinned bytes ARE the query output.
    expect(pinnedText(a.root)).toBe(SAMPLE);
    expect(a.outcome).toMatchObject({ outcome: 'pinned', records: 4, bytes: enc(SAMPLE).length, sha256: sha(SAMPLE) });
    const manifest = parseInputsManifest(readFileSync(join(a.root, 'data/raw/buildings-inputs.json'), 'utf8'), 'manifest', 'duluth-updater-inputs');
    expect(manifest).toMatchObject({
      source: 'buildings-overture',
      file: 'data/cache/buildings-overture.ndjson',
      batches: 1,
      records: 4,
      bytes: enc(SAMPLE).length,
      sha256: sha(SAMPLE),
      capturedOn: '2026-11-30',
    });
    expect(readFileSync(join(b.root, 'data/raw/buildings-inputs.json'), 'utf8')).toBe(readFileSync(join(a.root, 'data/raw/buildings-inputs.json'), 'utf8'));
  });

  const bad = async (text: string, minRows = 3) => runSource(async () => ({ body: enc(text) }), { minRows });
  it('refuses an output that was cut short, naming the reason, and pins nothing', async () => {
    const r = await bad(SAMPLE.slice(0, -1));
    expect(r.outcome.outcome).toBe('invalid');
    expect(r.outcome.error).toMatch(/does not end with a newline: it was cut short/);
    expect(pinnedText(r.root)).toBeNull();
  });
  it('refuses a row with a column nobody asked for, and a line that is not JSON, with the line number', async () => {
    expect((await bad(`${row('a-1')}\n${row('a-2', { names: 'x' })}\n`, 1)).outcome.error).toMatch(/line 2 is not a building row/);
    expect((await bad(`${row('a-1')}\n{broken\n`, 1)).outcome.error).toMatch(/line 2 is not JSON/);
  });
  it('refuses rows that are not in id order, a repeated id and too few rows', async () => {
    expect((await bad(`${row('b-1')}\n${row('a-1')}\n`, 1)).outcome.error).toMatch(/line 2: id a-1 does not come after b-1/);
    expect((await bad(`${row('a-1')}\n${row('a-1')}\n`, 1)).outcome.error).toMatch(/line 2: id a-1 does not come after a-1/);
    expect((await bad(SAMPLE, 99)).outcome.error).toMatch(/only 4 rows came back; expected at least 99/);
  });
});

describe('the real engine runner', () => {
  const output = BUILDINGS_TMP;
  function harness(over: { fail?: string; writes?: string | null; stale?: boolean } = {}) {
    const files = new Map<string, Uint8Array>();
    if (over.stale) files.set(output, enc('left over from a failed run'));
    const calls: { file: string; args: string[]; cwd: string }[] = [];
    const runner = createEngineRunner({
      root: '/repo',
      exec: async (file, args, options) => {
        calls.push({ file, args, cwd: options.cwd });
        if (over.fail) throw Object.assign(new Error('Command failed'), { stderr: over.fail });
        if (over.writes !== null) files.set(output, enc(over.writes ?? SAMPLE));
        return { stdout: '', stderr: '' };
      },
      readFile: (rel) => files.get(rel) ?? null,
      removeFile: (rel) => void files.delete(rel),
    });
    return { runner, files, calls };
  }
  const query = { engine: 'duckdb' as const, text: 'SELECT 1;', output, request: undefined as never };

  it('runs duckdb with the SQL as its one command in the repository folder, returns the output file and removes it', async () => {
    const h = harness();
    const out = await h.runner(query);
    expect(h.calls).toEqual([{ file: 'duckdb', args: ['-c', 'SELECT 1;'], cwd: '/repo' }]);
    expect(new TextDecoder().decode(out.body)).toBe(SAMPLE);
    expect(h.files.has(output)).toBe(false);
  });

  it('removes a file left by an earlier failed run before it starts, so a partial output is never read as a whole one', async () => {
    const h = harness({ stale: true, writes: null });
    await expect(h.runner(query)).rejects.toThrow(/wrote no output file/);
    expect(h.files.has(output)).toBe(false);
  });

  it('throws what duckdb said when it fails, and leaves no partial file', async () => {
    const h = harness({ fail: 'IO Error: no network' });
    h.files.set(output, enc('partial'));
    await expect(h.runner(query)).rejects.toThrow(/duckdb failed: .*IO Error: no network/);
    expect(h.files.has(output)).toBe(false);
  });

  it('refuses an engine it has no command for', async () => {
    await expect(harness().runner({ ...query, engine: 'pdal' as const })).rejects.toThrow(/no runner for the pdal engine/);
  });
});
