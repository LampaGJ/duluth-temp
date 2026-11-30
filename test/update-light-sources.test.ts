import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { codeHashes, type FinishFunction } from '../scripts/lib/update/assemble.mjs';
import { createEngine, fakeClock, nodeStagingIo, type EngineTransport, type TransportRequest, type TransportResponse } from '../scripts/lib/update/engine.mjs';
import { loadRegistry, sourceByKey, type Source } from '../scripts/lib/update/index.mjs';
import { parseOpenSpaceCount, parseOpenSpacePage, serialiseOpenSpace, type OpenSpaceFeature, type OpenSpaceKey } from '../scripts/lib/openspace-capture.mjs';
import { pinOverpassWays, pinStreams, pinTrails, serialisePinnedFeatures, serialisePinnedWays, streamsUrl, trailsUrl, waysQuery } from '../scripts/lib/ways.mjs';
import { updateViaEngine } from '../scripts/lib/update/run.mjs';
import { readSourcePin } from '../scripts/lib/update/pinned.mjs';
import { exitFor, parseWrapperArgs, updaterArgs } from '../scripts/lib/update/wrapper.mjs';

// The light map-service sources on the updater (issue #58, item migrate-light-sources). First the one assembly option this migration adds, `finish`;
// the eight sources follow in the later blocks. No network: the transport reads a recording, the sleeper is fake.

const repo = join(__dirname, '..');
const real = loadRegistry();
const readRepo = (p: string) => (existsSync(join(repo, p)) ? readFileSync(join(repo, p), 'utf8') : null);
const enc = (s: string) => new TextEncoder().encode(s);
const sha = (text: string) => createHash('sha256').update(enc(text)).digest('hex');

type Answer = { status: number; json?: unknown; text?: string };
type Recording = { note: string; answers: Record<string, Answer> };

/** A transport that answers from a recording by request label; an unrecorded request answers 404. */
function reader(rec: Recording, log: TransportRequest[] = []): EngineTransport {
  return async (req): Promise<TransportResponse> => {
    log.push(req);
    const a = rec.answers[req.request.label];
    if (a === undefined) return { status: 404, headers: {}, body: enc('no recording') };
    return { status: a.status, headers: { 'content-type': 'application/json' }, body: enc(a.json !== undefined ? JSON.stringify(a.json) : (a.text ?? '')) };
  };
}

function newRoot() {
  const root = mkdtempSync(join(tmpdir(), 'update-light-'));
  mkdirSync(join(root, 'data', 'cache'), { recursive: true });
  return root;
}

async function runOnce(
  source: Source,
  transport: EngineTransport,
  { root = newRoot(), runKey = 'light', finish = null, holdChanged = false }: { root?: string; runKey?: string; finish?: FinishFunction | null; holdChanged?: boolean } = {},
) {
  const io = nodeStagingIo(join(root, 'data/cache/.staging'));
  const clock = fakeClock();
  const engine = createEngine({ registry: real, transport, sleep: clock.sleep, now: clock.now, io, runKey, maxRequests: 100 });
  const outcome = await updateViaEngine({ engine, source, io, runKey, date: '2026-11-30', recordSchema: null, finish, holdChanged, code: codeHashes(source, readRepo), root });
  const file = (p: string) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : null);
  return { outcome, root, clock, pinned: file(source.outputs[0]?.path ?? ''), manifest: file(source.manifest?.path ?? '') };
}

/** A registry source of a real key, made a migrated one that writes under a scratch root. */
function migrated(key: string, over: Partial<Source>): Source {
  const s = structuredClone(sourceByKey(real, key));
  return { ...s, viaUpdater: true, outputs: [{ path: `data/cache/${key}-test.json`, store: 'cache' }], manifest: { path: `data/raw/${key}-test-inputs.json`, form: 'duluth-updater-inputs' }, ...over };
}

describe('holding a changed capture until it is asked for (the capture scripts --update rule)', () => {
  const source = migrated('trails-city', {
    assembly: {
      records: 'features',
      schema: { name: 'PinnedTrails', path: 'scripts/lib/ways.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishForTest', path: 'scripts/lib/ways.mjs' },
    },
  });
  const rec: Recording = { note: 'one document', answers: { 'document 1 of 1': { status: 200, json: { type: 'FeatureCollection', features: [] } } } };
  const finish: FinishFunction = () => ({ text: 'new bytes\n', records: 1 });
  const seed = (text: string) => {
    const root = newRoot();
    mkdirSync(join(root, 'data/raw'), { recursive: true });
    writeFileSync(join(root, 'data/cache/trails-city-test.json'), text);
    return root;
  };

  it('refuses a capture that differs from the pinned file, writes nothing and keeps the staging folder', async () => {
    const root = seed('old bytes\n');
    const run = await runOnce(source, reader(rec), { root, finish, holdChanged: true });
    expect(run.outcome.outcome).toBe('refused');
    expect(run.outcome.error).toMatch(/^trails-city: the new capture differs from the pinned file \(pinned sha256 [0-9a-f]{64}, fetched [0-9a-f]{64}\); nothing was written\. .*--update/);
    expect([run.pinned, run.manifest]).toEqual(['old bytes\n', null]);
    expect(existsSync(join(root, 'data/cache/.staging/light/trails-city/0000.body'))).toBe(true);
  });

  it('pins an identical capture (the manifest date moves on), a first capture, and any capture when it is not held', async () => {
    const same = await runOnce(source, reader(rec), { root: seed('new bytes\n'), finish, holdChanged: true });
    expect(same.outcome.outcome).toBe('unchanged');
    expect(same.manifest).not.toBe(null);
    const first = await runOnce(source, reader(rec), { finish, holdChanged: true });
    expect(first.outcome.outcome).toBe('pinned');
    const free = await runOnce(source, reader(rec), { root: seed('old bytes\n'), finish, holdChanged: false });
    expect([free.outcome.outcome, free.pinned]).toEqual(['pinned', 'new bytes\n']);
  });
});

describe('the finish assembly option', () => {
  const finishAssembly = {
    records: 'features' as const,
    schema: { name: 'PinnedTrails', path: 'scripts/lib/ways.mjs' },
    fields: null,
    sortBy: [],
    shape: 'array' as const,
    finish: { name: 'finishForTest', path: 'scripts/lib/ways.mjs' },
  };
  const source = migrated('trails-city', { assembly: finishAssembly });
  const rec: Recording = { note: 'one document', answers: { 'document 1 of 1': { status: 200, json: { type: 'FeatureCollection', features: [] } } } };

  it('pins exactly the text the function returns, counts the records it reports, and writes a valid manifest', async () => {
    const seen: string[][] = [];
    const finish: FinishFunction = (answers) => {
      seen.push([...answers]);
      return { text: 'one pinned file\n', records: 7 };
    };
    const run = await runOnce(source, reader(rec), { finish });
    expect(run.outcome).toMatchObject({ outcome: 'pinned', error: null, records: 7 });
    expect(run.pinned).toBe('one pinned file\n');
    expect(seen).toEqual([[JSON.stringify(rec.answers['document 1 of 1']?.json)]]);
    const m = parseInputsManifest(run.manifest ?? '', 'manifest', 'duluth-updater-inputs');
    expect(m).toMatchObject({ source: 'trails-city', capturedOn: '2026-11-30', records: 7, bytes: 16, sha256: sha('one pinned file\n') });
    // The manifest records the hash of the file that holds the function, as it records the schema file of every other source.
    expect(m).toMatchObject({ code: { schema: sha(readRepo('scripts/lib/ways.mjs') ?? '') } });
  });

  it('is byte-identical on a second run, and says nothing about records when the function throws', async () => {
    const finish: FinishFunction = () => ({ text: 'same\n', records: 1 });
    const a = await runOnce(source, reader(rec), { finish });
    const b = await runOnce(source, reader(rec), { finish });
    expect([a.pinned, a.manifest]).toEqual([b.pinned, b.manifest]);
  });

  it('a function that throws stops the source naming the source and the batch, and pins nothing', async () => {
    const finish: FinishFunction = () => {
      throw new Error('the trails answer is not what the script expects');
    };
    const run = await runOnce(source, reader(rec), { finish });
    expect(run.outcome.outcome).toBe('invalid');
    expect(run.outcome.error).toMatch(/^trails-city: batch 0 \(document 1 of 1\): field \(answers\): .*the trails answer is not what the script expects/);
    expect([run.pinned, run.manifest]).toEqual([null, null]);
  });

  it('a declared function that was not supplied, and a function that returns no text, are failures and not an empty pin', async () => {
    const missing = await runOnce(source, reader(rec), { finish: null });
    expect(missing.outcome.outcome).toBe('invalid');
    expect(missing.outcome.error).toMatch(/trails-city: .*finish.*finishForTest/);
    const bad = await runOnce(source, reader(rec), { finish: (() => ({ text: '', records: 1 })) as FinishFunction });
    expect(bad.outcome.outcome).toBe('invalid');
    expect(bad.pinned).toBe(null);
  });
});

// ---- the eight sources: the engine path writes the bytes the capture script wrote ------------------------------------------------------------------

type Light = { key: string; recording: string; layer?: OpenSpaceKey };
const LIGHT: Light[] = [
  { key: 'row-active-county', recording: 'openspace-row-active', layer: 'rowActive' },
  { key: 'road-centrelines-county', recording: 'openspace-centrelines', layer: 'centrelines' },
  { key: 'parks-city', recording: 'openspace-parks', layer: 'parks' },
  { key: 'row-vacated-county', recording: 'openspace-row-vacated', layer: 'rowVacated' },
  { key: 'trails-city', recording: 'ways-trails' },
  { key: 'streams-city', recording: 'ways-streams' },
  { key: 'ways-osm', recording: 'ways-osm' },
];
const loadRecording = (name: string) => JSON.parse(readFileSync(join(repo, 'test/fixtures/update/recordings', `${name}.json`), 'utf8')) as Recording;
const answerText = (rec: Recording, label: string) => {
  const a = rec.answers[label];
  if (a === undefined) throw new Error(`no recorded answer ${label}`);
  return JSON.stringify(a.json);
};

/** The source the test runs: the real registry entry, its pages made small so a recording of a few records walks several pages. */
function lightSource(key: string): Source {
  const s = structuredClone(sourceByKey(real, key));
  if (s.request.kind === 'counted-paged') s.request.pageSize = 3;
  if (s.request.kind === 'paged') s.request.pageSize = 2;
  return s;
}

/** The function the registry entry names, imported the way scripts/update.mjs imports it. */
async function finishOf(source: Source): Promise<FinishFunction> {
  const ref = source.assembly?.finish;
  if (!ref) throw new Error(`${source.key} declares no finish function`);
  const mod = (await import(/* @vite-ignore */ pathToFileURL(join(repo, ref.path)).href)) as Record<string, FinishFunction>;
  const fn = mod[ref.name];
  if (typeof fn !== 'function') throw new Error(`${ref.path} exports no ${ref.name}`);
  return fn;
}

/**
 * What the old capture scripts wrote from the same recorded answers, by their own lib functions and their own control flow: the open-space script
 * parsed each page, stopped on the first page that did not say there was more, and wrote one FeatureCollection; the ways script pinned the answers.
 */
function oldBytes(l: Light, rec: Recording): string {
  if (l.layer !== undefined) {
    const expected = parseOpenSpaceCount(answerText(rec, 'count'), l.layer);
    const features: OpenSpaceFeature[] = [];
    for (let page = 1; ; page++) {
      const p = parseOpenSpacePage(answerText(rec, `page ${page}`), l.layer);
      features.push(...p.features);
      if (!p.more || p.features.length === 0) break;
    }
    expect(features.length).toBe(expected);
    return serialiseOpenSpace(features).toString('utf8');
  }
  if (l.key === 'trails-city') return serialisePinnedFeatures(pinTrails(answerText(rec, 'document 1 of 1')));
  if (l.key === 'streams-city') return serialisePinnedFeatures(pinStreams([answerText(rec, 'streams page 1'), answerText(rec, 'streams page 2')]));
  return serialisePinnedWays(pinOverpassWays(answerText(rec, 'overpass attempt 1')));
}

describe('the sources are registered as migrated, with the one assembly option', () => {
  it('declares viaUpdater, an updater manifest of its own and a finish function that exists, for the seven sources the real runs pinned', async () => {
    const wrong: string[] = [];
    for (const l of LIGHT) {
      const s = sourceByKey(real, l.key);
      if (!s.viaUpdater) wrong.push(`${l.key}: viaUpdater`);
      if (s.manifest?.form !== 'duluth-updater-inputs' || s.manifest.path !== `data/raw/${l.key}-inputs.json`) wrong.push(`${l.key}: manifest ${s.manifest?.path}`);
      await finishOf(s).catch((err: unknown) => wrong.push(`${l.key}: ${String(err)}`));
    }
    expect(wrong).toEqual([]);
  });

  it('asks ways-osm of both Overpass servers, in turn, with the long timeout and a budget that covers the first server tries and one on the second', () => {
    const s = sourceByKey(real, 'ways-osm');
    expect(s.request).toMatchObject({
      kind: 'overpass',
      servers: ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'],
      rotate: true,
      timeoutMs: 240_000,
    });
    expect(s.hosts).toEqual(['overpass-main', 'overpass-kumi']);
    // The first server is asked twice (its host retries once after 60 s), then the second once.
    expect(s.budget).toBe(real.hosts['overpass-main']!.retry.attempts + real.hosts['overpass-kumi']!.retry.attempts);
    expect([s.viaUpdater, s.manifest?.path, s.manifest?.form, s.outputs.map((o) => o.path)]).toEqual([true, 'data/raw/ways-osm-inputs.json', 'duluth-updater-inputs', ['data/cache/ways-osm.json']]);
  });

  it('keeps streams-osm as the entry that rides on the ways-osm answer: no request, no engine run of its own, the manifest of ways-osm', () => {
    const s = sourceByKey(real, 'streams-osm');
    expect([s.fetchedWith, s.viaUpdater, s.manifest?.path, s.manifest?.form]).toEqual(['ways-osm', false, 'data/raw/ways-osm-inputs.json', 'duluth-updater-inputs']);
  });
});

describe('the engine path writes the same bytes as the capture scripts from the same recorded answers', () => {
  it('pins each of the seven fetched sources byte for byte, twice', async () => {
    const results: Record<string, unknown> = {};
    for (const l of LIGHT) {
      const source = lightSource(l.key);
      const rec = loadRecording(l.recording);
      const finish = await finishOf(source);
      const a = await runOnce(source, reader(rec), { finish });
      const b = await runOnce(source, reader(rec), { finish });
      const expected = oldBytes(l, rec);
      results[l.key] = {
        outcome: a.outcome.outcome,
        error: a.outcome.error,
        sameAsScript: a.pinned === expected,
        sameTwice: a.pinned === b.pinned && a.manifest === b.manifest,
        sha: a.outcome.sha256 === sha(expected),
      };
    }
    const good = { outcome: 'pinned', error: null, sameAsScript: true, sameTwice: true, sha: true };
    expect(results).toEqual(Object.fromEntries(LIGHT.map((l) => [l.key, good])));
  });

  it('writes the capture formats: a compact FeatureCollection with the schema key order, a header line then one record per line', async () => {
    const run = async (key: string, recording: string) => (await runOnce(lightSource(key), reader(loadRecording(recording)), { finish: await finishOf(lightSource(key)) })).pinned ?? '';
    const rowActive = await run('row-active-county', 'openspace-row-active');
    expect(
      rowActive.startsWith(
        '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"ROAD_JURIS":"County","ROW_STATUS":"Active","ROW_TYPE":"platted road","FILE_NUM":"S-1"},"geometry":{"type":"Polygon"',
      ),
    ).toBe(true);
    expect(rowActive.endsWith('}\n') && rowActive.split('\n').length === 2).toBe(true);
    const trails = (await run('trails-city', 'ways-trails')).split('\n');
    expect(trails[0]).toBe('{"format":"duluth-ways-trails","version":1,"features":[');
    expect(trails[1]).toBe(
      '{"properties":{"Name":"Example Ridge Trail","Hiking":"Y","MountainBiking":"N","XCountrySkiing":"Y"},"parts":[[[-92.099905,46.81523],[-92.099904,46.815233],[-92.0998,46.81522]]]},',
    );
    expect(trails.slice(-3)).toEqual([expect.stringMatching(/^\{"properties":\{"Name":null/), ']}', '']);
    const ways = (await run('ways-osm', 'ways-osm')).split('\n');
    // Sorted by id, only the kept tags in code-unit order, the building and the untagged way dropped, positions as [lon, lat].
    expect(ways).toEqual([
      '{"format":"duluth-ways-osm","version":1,"elements":[',
      '{"id":12,"tags":{"bicycle":"no","footway":"sidewalk","highway":"footway"},"geometry":[[-92.2,46.8],[-92.195,46.805],[-92.19,46.81]]},',
      '{"id":55,"tags":{"name":"Sample Brook","tunnel":"culvert","waterway":"stream"},"geometry":[[-92.3,46.9],[-92.29,46.91]]},',
      '{"id":300,"tags":{"highway":"residential","name":"Example Street","surface":"asphalt"},"geometry":[[-92.1,46.7],[-92.09,46.71]]}',
      ']}',
      '',
    ]);
  });

  it('records no timestamp: the pinned file and the manifest carry the date argument and nothing from the answer header', async () => {
    const run = await runOnce(lightSource('ways-osm'), reader(loadRecording('ways-osm')), { finish: await finishOf(lightSource('ways-osm')) });
    expect(`${run.pinned}${run.manifest}`).not.toMatch(/timestamp|osm3s|2026-11-30T/);
    expect(parseInputsManifest(run.manifest ?? '', 'manifest', 'duluth-updater-inputs')).toMatchObject({
      source: 'ways-osm',
      capturedOn: '2026-11-30',
      file: 'data/cache/ways-osm.json',
      credit: 'OpenStreetMap contributors',
    });
  });
});

describe('ways-osm through the two Overpass servers', () => {
  const MAIN = 'https://overpass-api.de/api/interpreter';
  const KUMI = 'https://overpass.kumi.systems/api/interpreter';
  const rec = loadRecording('ways-osm');
  // The recording holds the answer by request label: the first server is "overpass attempt 1", the second "overpass attempt 2".
  const both: Recording = { note: rec.note, answers: { 'overpass attempt 1': rec.answers['overpass attempt 1']!, 'overpass attempt 2': rec.answers['overpass attempt 1']! } };
  const expected = serialisePinnedWays(pinOverpassWays(answerText(rec, 'overpass attempt 1')));

  /** A transport where the first server answers `first` and the second answers from the recording. */
  const server =
    (first: number | 'recording', log: TransportRequest[]): EngineTransport =>
    async (req) => {
      if (req.url === MAIN && first !== 'recording') {
        log.push(req);
        return { status: first, headers: {}, body: enc('bad gateway') };
      }
      return reader(both, log)(req);
    };

  it('pins the same bytes whichever server answered, and the manifest names that server', async () => {
    const source = lightSource('ways-osm');
    const finish = await finishOf(source);
    const fromMain = await runOnce(source, server('recording', []), { finish });
    const log: TransportRequest[] = [];
    const fromKumi = await runOnce(source, server(502, log), { finish });
    expect(log.map((r) => r.url)).toEqual([MAIN, MAIN, KUMI]);
    expect([fromMain.pinned, fromKumi.pinned]).toEqual([expected, expected]);
    expect([fromMain.outcome.outcome, fromKumi.outcome.outcome]).toEqual(['pinned', 'pinned']);
    const m = (text: string | null) => parseInputsManifest(text ?? '', 'manifest', 'duluth-updater-inputs');
    expect([m(fromMain.manifest).answeredBy, m(fromKumi.manifest).answeredBy]).toEqual([[MAIN], [KUMI]]);
    expect(m(fromKumi.manifest).sha256).toBe(sha(expected));
    // The request list the manifest hashes is the answered requests, so the two manifests differ by that hash alone (and the server line).
    expect(m(fromKumi.manifest).requestsSha256).not.toBe(m(fromMain.manifest).requestsSha256);
    expect(m(fromKumi.manifest).planSha256).toBe(m(fromMain.manifest).planSha256);
  });

  it('writes no answeredBy line for a source that asks one server only', async () => {
    const run = await runOnce(lightSource('trails-city'), reader(loadRecording('ways-trails')), { finish: await finishOf(lightSource('trails-city')) });
    expect(run.manifest).not.toMatch(/answeredBy/);
  });

  it('stops on a 429 from the first server, asks the second nothing, and pins nothing', async () => {
    const log: TransportRequest[] = [];
    const run = await runOnce(lightSource('ways-osm'), server(429, log), { finish: await finishOf(lightSource('ways-osm')) });
    expect(log.map((r) => r.url)).toEqual([MAIN]);
    expect(run.outcome.outcome).toBe('stopped');
    expect(run.outcome.error).toMatch(/^ways-osm: batch 0 \(overpass attempt 1\): the host answered 429/);
    expect([run.pinned, run.manifest]).toEqual([null, null]);
  });
});

describe('a changed answer stops the source, naming it, and pins nothing', () => {
  const edit = async (key: string, recording: string, change: (r: Recording) => void) => {
    const rec = loadRecording(recording);
    change(rec);
    const source = lightSource(key);
    return runOnce(source, reader(rec), { finish: await finishOf(source) });
  };
  const features = (r: Recording, label: string) => (r.answers[label]?.json as { features: { properties: Record<string, unknown> }[] }).features;

  it('an attribute nobody asked for (an editor field) fails the open-space capture', async () => {
    const run = await edit('row-active-county', 'openspace-row-active', (r) => {
      features(r, 'page 2')[0]!.properties.last_edited_user = 'someone';
    });
    expect(run.outcome.outcome).toBe('invalid');
    expect(run.outcome.error).toMatch(/^row-active-county: batch 2 \(page 2\): field \(answers\): [\s\S]*Unrecognized key: "last_edited_user"/);
    expect([run.pinned, run.manifest]).toEqual([null, null]);
  });

  it('a renamed field fails the city streams capture', async () => {
    const run = await edit('streams-city', 'ways-streams', (r) => {
      const p = features(r, 'streams page 2')[0]!.properties;
      p.STREAM_NAME = p.STRM_NAME;
      delete p.STRM_NAME;
    });
    expect(run.outcome.outcome).toBe('invalid');
    expect(run.outcome.error).toMatch(/^streams-city: batch 1 \(streams page 2\): field \(answers\): [\s\S]*STRM_NAME[\s\S]*STREAM_NAME/);
  });

  it('a page the server does not answer stops the engine at that batch, and an Overpass remark (a partial answer) is refused', async () => {
    const missing = await edit('row-active-county', 'openspace-row-active', (r) => {
      delete r.answers['page 2'];
    });
    expect(missing.outcome).toMatchObject({ outcome: 'stopped' });
    expect(missing.outcome.error).toMatch(/^row-active-county: batch 2 \(page 2\): the host answered 404/);
    const partial = await edit('ways-osm', 'ways-osm', (r) => {
      (r.answers['overpass attempt 1']?.json as Record<string, unknown>).remark = 'runtime error: Query timed out';
    });
    expect(partial.outcome.outcome).toBe('invalid');
    expect(partial.outcome.error).toMatch(/^ways-osm: batch 0 \(overpass attempt 1\): field elements: the answer is partial/);
  });

  it('a count that disagrees with the pages stops the capture, as the script did', async () => {
    const run = await edit('row-active-county', 'openspace-row-active', (r) => {
      r.answers.count = { status: 200, json: { count: 6 } };
    });
    expect(run.outcome.outcome).toBe('invalid');
    expect(run.outcome.error).toMatch(/^row-active-county: batch 2 \(page 2\): field OBJECTID: 5 features came back, the service counted 6/);
  });
});

describe('a server whose page limit is below the page size asked for still gives every record', () => {
  // The old open-space and ways scripts moved the offset on by the page size they ASKED (resultRecordCount); a server that cuts a page short would
  // have lost the records in between. The plan moves on by what came back.
  const rec = loadRecording('openspace-row-active');
  const all = [...(rec.answers['page 1']?.json as { features: unknown[] }).features, ...(rec.answers['page 2']?.json as { features: unknown[] }).features];

  it('asks the offsets 0, 2 and 4 of a server that answers two records at most, and pins the five records in order', async () => {
    const source = lightSource('row-active-county');
    if (source.request.kind !== 'counted-paged') throw new Error('counted-paged');
    source.request.pageSize = 5;
    const log: TransportRequest[] = [];
    const limit = 2;
    const server: EngineTransport = async (req) => {
      log.push(req);
      const url = new URL(req.url);
      if (url.searchParams.get('returnCountOnly') === 'true') return { status: 200, headers: {}, body: enc(JSON.stringify({ count: all.length })) };
      const offset = Number(url.searchParams.get('resultOffset'));
      const asked = Number(url.searchParams.get('resultRecordCount'));
      const features = all.slice(offset, offset + Math.min(asked, limit));
      const more = offset + features.length < all.length;
      return { status: 200, headers: {}, body: enc(JSON.stringify({ type: 'FeatureCollection', features, ...(more ? { exceededTransferLimit: true } : {}) })) };
    };
    const run = await runOnce(source, server, { finish: await finishOf(source) });
    expect(log.map((r) => new URL(r.url).searchParams.get('resultOffset'))).toEqual([null, '0', '2', '4']);
    expect(run.outcome).toMatchObject({ outcome: 'pinned', error: null, records: 5 });
    expect(run.pinned).toBe(oldBytes({ key: 'row-active-county', recording: 'openspace-row-active', layer: 'rowActive' }, rec));
  });
});

describe('the pin the bakes read for a migrated source', () => {
  const readText = (rel: string) => readRepo(rel);

  it('is the updater manifest of the source, with the licence from the registry and the address the capture sent, for all six migrated sources', () => {
    const pins = Object.fromEntries(
      ['parks-city', 'row-active-county', 'row-vacated-county', 'road-centrelines-county', 'trails-city', 'streams-city'].map((k) => [k, readSourcePin(k, { readText })]),
    );
    expect(Object.values(pins).map((p) => p.file)).toEqual([
      'data/raw/openspace-parks.geojson',
      'data/raw/openspace-row-active.geojson',
      'data/raw/openspace-row-vacated.geojson',
      'data/raw/openspace-centrelines.geojson',
      'data/raw/ways-trails.json',
      'data/raw/ways-streams.json',
    ]);
    // Each pin is of the file that is on disk, byte for byte.
    const wrong = Object.values(pins).filter((p) => sha(readRepo(p.file) ?? '') !== p.sha256 || enc(readRepo(p.file) ?? '').length !== p.bytes);
    expect(wrong.map((p) => p.file)).toEqual([]);
    expect(pins['trails-city']).toMatchObject({ url: trailsUrl(), licence: 'no licence stated by the service', credit: 'City of Duluth', capturedOn: '2026-11-30' });
    expect(pins['streams-city']?.url).toBe(streamsUrl(0));
    expect(pins['parks-city']).toMatchObject({
      licence: 'public data published by the agency named in the credit; no licence text is stated by the service',
      credit: 'City of Duluth, Parks and Recreation (ParkBoundaryService)',
    });
  });

  it('gives the OpenStreetMap ways the query as sent and the licence of the registry, so the bakes keep the header they wrote from the old manifest', () => {
    const pin = readSourcePin('ways-osm', { readText: (rel) => (rel === 'data/raw/ways-osm-inputs.json' ? readRepo(rel) : null) });
    expect(pin).toMatchObject({ source: 'ways-osm', file: 'data/cache/ways-osm.json', licence: 'ODbL', credit: 'OpenStreetMap contributors', query: waysQuery() });
    expect(pin.files[0]).toMatchObject({ file: 'data/cache/ways-osm.json', query: waysQuery() });
    expect(readRepo('data/raw/ways-osm-inputs.json')).toMatch(/"answeredBy": \[\s*"https:\/\/overpass(-api\.de|\.kumi\.systems)\/api\/interpreter"\s*\]/);
  });

  it('refuses a source the updater does not pin, a missing manifest and a manifest of another source', () => {
    expect(() => readSourcePin('streams-osm', { readText })).toThrow(/streams-osm.*not a source the updater pins/);
    expect(() => readSourcePin('trails-city', { readText: () => null })).toThrow(/trails-city.*data\/raw\/trails-city-inputs\.json.*missing/);
    expect(() => readSourcePin('trails-city', { readText: (rel) => (rel === 'data/raw/trails-city-inputs.json' ? readRepo('data/raw/streams-city-inputs.json') : null) })).toThrow(
      /streams-city manifest/,
    );
  });
});

describe('the capture scripts are thin wrappers over the updater', () => {
  const OWN = ['trails-city', 'streams-city', 'ways-osm'];

  it('read the arguments the old scripts took, and refuse what they refused', () => {
    expect(parseWrapperArgs(['--date', '2026-11-30'], OWN)).toEqual({ date: '2026-11-30', update: false, only: OWN });
    expect(parseWrapperArgs(['--date', '2026-11-30', '--update', '--only', 'streams-city,trails-city'], OWN)).toEqual({ date: '2026-11-30', update: true, only: ['trails-city', 'streams-city'] });
    for (const argv of [[], ['--date'], ['--date', '30 Nov'], ['--date', '2026-11-30', '--only', 'no-such-key'], ['--date', '2026-11-30', '--only', ''], ['--date', '2026-11-30', '--bogus']])
      expect(parseWrapperArgs(argv, OWN)).toMatchObject({ error: expect.any(String) });
  });

  it('hand the updater the date, the keys, a forced run without bakes, and the hold rule unless --update was given', () => {
    expect(updaterArgs({ date: '2026-11-30', keys: ['a', 'b'], update: false })).toEqual(['--date', '2026-11-30', '--only', 'a,b', '--force', '--no-bake', '--hold-changes']);
    expect(updaterArgs({ date: '2026-11-30', keys: ['a'], update: true })).toEqual(['--date', '2026-11-30', '--only', 'a', '--force', '--no-bake']);
  });

  it('keep the old exit codes: 0 done, 2 usage, 1 for everything the script stopped on (a refusal, a stop, a bad answer)', () => {
    expect([0, 1, 2, 3, 4, null].map((s) => exitFor(s))).toEqual([0, 1, 2, 1, 1, 1]);
  });

  it('are the only code that fetches an open-space layer, a trail or a stream: no paging loop, no retry loop, no fetch of their own', () => {
    const offenders: string[] = [];
    for (const script of ['scripts/capture-openspace.mjs', 'scripts/capture-ways.mjs']) {
      const code = (readRepo(script) ?? '')
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('//'))
        .join('\n');
      for (const re of [
        /\bresultOffset\b/,
        /\bMAX_PAGES\b/,
        /for \(let offset/,
        /refusals/,
        /openSpacePageUrl|openSpaceCountUrl|trailsUrl\(|streamsUrl\(/,
        /fetchTwice|fetchBytes|\bsleep\b|overpass-api|waysQuery|serialisePinnedWays/,
      ])
        if (re.test(code)) offenders.push(`${script}: ${re.source}`);
    }
    expect(offenders).toEqual([]);
  });

  it('name their own source keys in their usage line, which is how scripts/update.mjs knows to hand them --only', () => {
    expect(readRepo('scripts/capture-ways.mjs')).toContain('--only <source keys>');
    expect(readRepo('scripts/capture-openspace.mjs')).toContain('--only <source keys>');
  });
});
