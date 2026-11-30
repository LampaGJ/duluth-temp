import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { ForfeitFeatureSchema, TaxFeatureSchema } from '../scripts/lib/tax-forfeit.mjs';
import { codeHashes, type RecordSchema } from '../scripts/lib/update/assemble.mjs';
import { createEngine, fakeClock, nodeStagingIo, type EngineTransport, type TransportRequest, type TransportResponse } from '../scripts/lib/update/engine.mjs';
import { loadRegistry, parseRegistry, registryValue, sourceByKey, type Assembly, type Source } from '../scripts/lib/update/index.mjs';
import { updateViaEngine } from '../scripts/lib/update/run.mjs';

// Determinism as a test result (issue #58, item replay-tests): for every kind, a recorded response set (test/fixtures/update/recordings/, synthetic
// values, no party names) is run plan -> engine -> assembly twice, and the pinned file and manifest hash the same. Then the failures, the resume
// proof and the budget stop. No network: the transport reads the recording; the sleeper is fake and records every wait.

const repo = join(__dirname, '..');
const real = loadRegistry();
const readRepo = (p: string) => (existsSync(join(repo, p)) ? readFileSync(join(repo, p), 'utf8') : null);
const enc = (s: string) => new TextEncoder().encode(s);
const sha = (text: string) => createHash('sha256').update(enc(text)).digest('hex');

type Answer = { status: number; json?: unknown; text?: string; fixture?: string; base64?: string; contentType?: string };
type Recording = { note: string; answers: Record<string, Answer> };
const loadRecording = (name: string) => JSON.parse(readFileSync(join(repo, 'test/fixtures/update/recordings', `${name}.json`), 'utf8')) as Recording;

/** A transport that answers from a recording by request label; an unrecorded request answers 404. */
function reader(rec: Recording, log: TransportRequest[] = []): EngineTransport {
  return async (req): Promise<TransportResponse> => {
    log.push(req);
    const a = rec.answers[req.request.label];
    if (a === undefined) return { status: 404, headers: {}, body: enc('no recording') };
    const body =
      a.base64 !== undefined
        ? Uint8Array.from(atob(a.base64), (c) => c.charCodeAt(0))
        : enc(a.fixture !== undefined ? readFileSync(join(repo, 'test/fixtures/update', a.fixture), 'utf8') : a.json !== undefined ? JSON.stringify(a.json) : (a.text ?? ''));
    return { status: a.status, headers: { 'content-type': a.contentType ?? 'application/json' }, body };
  };
}

// ---- the synthetic sources, each shaped like a real one -----------------------------------------------------------------------------------

const Geo = z.strictObject({ type: z.literal('Feature'), properties: z.strictObject({ NAME: z.string(), MTFCC: z.string() }), geometry: z.unknown() });
const Lot = z.strictObject({ attributes: z.strictObject({ OBJECTID: z.int(), PRCL_NBR: z.string(), EMV_TOTAL: z.int() }) });
const Case = z.strictObject({ CaseId: z.string(), CaseType: z.string(), MainParcel: z.string().nullable(), AddressDisplay: z.string().nullable() });
const Element = z.strictObject({
  type: z.enum(['node', 'way']),
  id: z.int(),
  lat: z.number().optional(),
  lon: z.number().optional(),
  geometry: z.unknown().optional(),
  tags: z.record(z.string(), z.string()),
});
const Matter = z.strictObject({ MatterId: z.int(), MatterFile: z.string(), MatterTitle: z.string(), MatterTypeName: z.string(), MatterStatusName: z.string(), MatterIntroDate: z.string() });

const HERE = 'test/update-replay.test.ts';
const assembly = (over: Partial<Assembly> & Pick<Assembly, 'records'>): Assembly => ({ schema: { name: 'test schema', path: HERE }, fields: null, sortBy: [], shape: 'array', ...over });

function derive(baseKey: string, key: string, over: Partial<Source>): Source {
  const s = structuredClone(sourceByKey(real, baseKey));
  return { ...s, key, viaUpdater: true, outputs: [{ path: `data/cache/${key}.json`, store: 'cache' }], manifest: { path: `data/raw/${key}-inputs.json`, form: 'duluth-updater-inputs' }, ...over };
}

const tiger = sourceByKey(real, 'roads-rail-tiger');
const lots = sourceByKey(real, 'county-lots');
const insp = sourceByKey(real, 'inspections-city');
const terrain = sourceByKey(real, 'elevation-terrarium');
if (lots.request.kind !== 'counted-paged' || insp.request.kind !== 'keyword-fanout' || tiger.request.kind !== 'document' || terrain.request.kind !== 'tiles') throw new Error('kinds');

const SOURCES: Record<string, { source: Source; schema: RecordSchema }> = {
  document: {
    source: derive('roads-rail-tiger', 'document-replay', {
      request: { kind: 'document', requests: [1, 2].map((i) => ({ method: 'GET' as const, url: `https://tigerweb.geo.census.gov/synthetic/${i}/query?f=geojson`, body: null })) },
      assembly: assembly({ records: 'features', fields: ['NAME', 'MTFCC'], sortBy: ['NAME'] }),
    }),
    schema: Geo,
  },
  paged: {
    source: derive('tax-forfeit-county', 'paged-replay', {
      assembly: assembly({ records: 'features', schema: { name: 'ForfeitFeatureSchema', path: 'scripts/lib/tax-forfeit.mjs' }, sortBy: ['PRCL_NBR'], shape: 'groups' }),
    }),
    schema: { forfeited: ForfeitFeatureSchema, tax: TaxFeatureSchema },
  },
  'counted-paged': {
    source: derive('county-lots', 'county-lots-replay', {
      request: { ...lots.request, pageSize: 3 },
      assembly: assembly({ records: 'features', fields: ['OBJECTID', 'PRCL_NBR', 'EMV_TOTAL'], sortBy: ['OBJECTID'], shape: 'ndjson' }),
    }),
    schema: Lot,
  },
  'keyword-fanout': {
    source: derive('inspections-city', 'inspections-replay', {
      request: { ...insp.request, keywords: ['condemnation', 'vacant'] },
      assembly: assembly({ records: 'portal', fields: ['CaseId', 'CaseType', 'MainParcel'], sortBy: ['CaseId'] }),
    }),
    schema: Case,
  },
  overpass: { source: derive('places-osm', 'places-replay', { assembly: assembly({ records: 'overpass-elements', fields: ['type', 'id', 'tags'], sortBy: ['type', 'id'] }) }), schema: Element },
  chained: {
    source: derive('liquor-council-list', 'liquor-replay', { assembly: assembly({ records: 'json-array', fields: ['MatterId', 'MatterFile', 'MatterTitle'], sortBy: ['MatterId'] }) }),
    schema: Matter,
  },
  tiles: {
    source: derive('elevation-terrarium', 'tiles-replay', {
      request: { ...terrain.request, crops: [{ name: 'test', zoom: 12, originPx: { x: 1024, y: 2048 }, width: 512, height: 512 }] },
      assembly: assembly({ records: 'tiles', schema: null, sortBy: ['label'] }),
    }),
    schema: null,
  },
};

// Every synthetic source is a valid registry entry.
parseRegistry({ ...registryValue(), sources: [...registryValue().sources, ...Object.values(SOURCES).map((s) => s.source)] });

function newRoot() {
  const root = mkdtempSync(join(tmpdir(), 'update-replay-'));
  mkdirSync(join(root, 'data', 'cache'), { recursive: true });
  return root;
}

async function runOnce(source: Source, schema: RecordSchema, transport: EngineTransport, { root = newRoot(), runKey = 'replay', maxRequests = 100, clock = fakeClock() } = {}) {
  const io = nodeStagingIo(join(root, 'data/cache/.staging'));
  const engine = createEngine({ registry: real, transport, sleep: clock.sleep, now: clock.now, io, runKey, maxRequests });
  const outcome = await updateViaEngine({ engine, source, io, runKey, date: '2026-11-30', recordSchema: schema, code: codeHashes(source, readRepo), root });
  const file = (p: string) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : null);
  const pinned = file(source.outputs[0]?.path ?? '');
  const manifest = file(source.manifest?.path ?? '');
  return { outcome, root, clock, pinned, manifest, hashes: pinned && manifest ? [sha(pinned), sha(manifest)] : null };
}

describe('replay: every kind twice gives the same pinned bytes and manifest', () => {
  it('pins each kind, byte-identical on a second run', async () => {
    const results: Record<string, unknown> = {};
    for (const [kind, { source, schema }] of Object.entries(SOURCES)) {
      const a = await runOnce(source, schema, reader(loadRecording(kind)));
      const b = await runOnce(source, schema, reader(loadRecording(kind)));
      const m = a.manifest ? parseInputsManifest(a.manifest, kind, 'duluth-updater-inputs') : null;
      results[kind] = { outcome: a.outcome.outcome, error: a.outcome.error, same: a.hashes !== null && JSON.stringify(a.hashes) === JSON.stringify(b.hashes), records: m?.records, source: m?.source };
    }
    expect(results).toEqual({
      document: { outcome: 'pinned', error: null, same: true, records: 3, source: 'document-replay' },
      paged: { outcome: 'pinned', error: null, same: true, records: 5, source: 'paged-replay' },
      'counted-paged': { outcome: 'pinned', error: null, same: true, records: 5, source: 'county-lots-replay' },
      'keyword-fanout': { outcome: 'pinned', error: null, same: true, records: 2, source: 'inspections-replay' },
      overpass: { outcome: 'pinned', error: null, same: true, records: 3, source: 'places-replay' },
      chained: { outcome: 'pinned', error: null, same: true, records: 3, source: 'liquor-replay' },
      tiles: { outcome: 'pinned', error: null, same: true, records: 4, source: 'tiles-replay' },
    });
  });

  it('writes the records reduced, de-duplicated and in code-unit order, with fixed formatting', async () => {
    const fan = await runOnce(SOURCES['keyword-fanout']!.source, SOURCES['keyword-fanout']!.schema, reader(loadRecording('keyword-fanout')));
    expect(JSON.parse(fan.pinned ?? 'null')).toEqual([
      { CaseId: 'case-1', CaseType: 'LS Condemnation Inspection', MainParcel: '010-0000-00010' },
      { CaseId: 'case-2', CaseType: 'LS Condemnation Inspection', MainParcel: '010-0000-00020' },
    ]);
    const lotsRun = await runOnce(SOURCES['counted-paged']!.source, SOURCES['counted-paged']!.schema, reader(loadRecording('counted-paged')));
    expect((lotsRun.pinned ?? '').split('\n')[0]).toBe('{"OBJECTID":1,"PRCL_NBR":"010-0000-00010","EMV_TOTAL":100000}');
    const paged = await runOnce(SOURCES.paged!.source, SOURCES.paged!.schema, reader(loadRecording('paged')));
    expect(Object.keys(JSON.parse(paged.pinned ?? '{}') as object)).toEqual(['forfeited', 'tax']);
  });

  it('asks the fake sleeper for the host interval and the fixed retry schedule, and for nothing else', async () => {
    const rec = loadRecording('paged');
    const inner = reader(rec);
    let calls = 0;
    const flaky: EngineTransport = async (req) => (++calls === 2 ? { status: 502, headers: {}, body: enc('bad gateway') } : inner(req));
    const run = await runOnce(SOURCES.paged!.source, SOURCES.paged!.schema, flaky);
    expect(run.outcome.outcome).toBe('pinned');
    // stlouis-county: 1500 ms apart; a failed request asked once more after 10 s (src/lib/update/hosts.mjs).
    expect(run.clock.waits).toEqual([
      { ms: 1500, why: 'interval stlouis-county' },
      { ms: 10000, why: 'retry 1 of stlouis-county (status 502)' },
    ]);
  });
});

describe('replay: failures name the source, the batch and the field, and pin nothing', () => {
  const lotsCase = SOURCES['counted-paged']!;
  const variant = (edit: (r: Recording) => void) => {
    const r = loadRecording('counted-paged');
    edit(r);
    return reader(r);
  };
  const page2 = (r: Recording) => (r.answers['page 2']?.json as { features: { attributes: Record<string, unknown> }[] }).features;

  it('a renamed field', async () => {
    const run = await runOnce(
      lotsCase.source,
      lotsCase.schema,
      variant((r) => {
        const a = page2(r)[0]!.attributes;
        a.PARCEL_NUMBER = a.PRCL_NBR;
        delete a.PRCL_NBR;
      }),
    );
    expect(run.outcome.outcome).toBe('invalid');
    expect(run.outcome.error).toMatch(/^county-lots-replay: batch 2 \(page 2, record 1\): field .*attributes\.PRCL_NBR.*attributes\.PARCEL_NUMBER/);
    expect(run.pinned).toBe(null);
  });

  it('an extra attribute under a strict schema', async () => {
    const run = await runOnce(
      lotsCase.source,
      lotsCase.schema,
      variant((r) => {
        page2(r)[1]!.attributes.OWNER = 'x';
      }),
    );
    expect(run.outcome.error).toMatch(/^county-lots-replay: batch 2 \(page 2, record 2\): field attributes\.OWNER \(an attribute nobody asked for\)/);
  });

  it('a missing page: served empty, the id check fails on OBJECTID', async () => {
    const run = await runOnce(
      lotsCase.source,
      lotsCase.schema,
      variant((r) => {
        r.answers['page 2'] = { status: 200, json: { features: [] } };
      }),
    );
    expect(run.outcome.error).toMatch(/^county-lots-replay: batch 2 \(page 2\): field OBJECTID: 3 features came back, the service listed 5 ids/);
  });

  it('a missing page: not answered at all, the engine stops at that batch', async () => {
    const run = await runOnce(
      lotsCase.source,
      lotsCase.schema,
      variant((r) => {
        delete r.answers['page 2'];
      }),
    );
    expect(run.outcome.outcome).toBe('stopped');
    expect(run.outcome.error).toMatch(/^county-lots-replay: batch 2 \(page 2\): the host answered 404/);
  });

  it('a total that changes mid-run stops the portal source at the page that changed it', async () => {
    const roster = derive('rental-licences-city', 'roster-replay', { assembly: assembly({ records: 'portal', sortBy: ['CaseId'] }) });
    const run = await runOnce(roster, Case, reader(loadRecording('portal-total-change')));
    expect(run.outcome.outcome).toBe('stopped');
    expect(run.outcome.error).toMatch(/^roster-replay: batch 2 \(page 2\): the plan stopped: the total changed between pages: 2 found on 2 pages, then 3 on 2/);
  });

  it('leaves the previous pinned file and manifest untouched, and keeps the staging folder', async () => {
    const root = newRoot();
    mkdirSync(join(root, 'data/raw'), { recursive: true });
    writeFileSync(join(root, 'data/cache/county-lots-replay.json'), 'previous pin\n');
    writeFileSync(join(root, 'data/raw/county-lots-replay-inputs.json'), 'previous manifest\n');
    const run = await runOnce(
      lotsCase.source,
      lotsCase.schema,
      variant((r) => {
        page2(r)[1]!.attributes.OWNER = 'x';
      }),
      { root },
    );
    expect(run.outcome.outcome).toBe('invalid');
    expect([run.pinned, run.manifest]).toEqual(['previous pin\n', 'previous manifest\n']);
    expect(readdirSync(join(root, 'data/cache/.staging/replay/county-lots-replay')).sort()).toEqual(['0000.body', '0001.body', '0002.body', 'journal.ndjson']);
    expect(readdirSync(join(root, 'data/cache')).filter((f) => f.includes('update-')).length).toBe(0);
  });

  it('a guard refusal leaves the previous pinned file in place', async () => {
    const guarded = { ...lotsCase.source, guard: { maxLossShare: 0.2, noun: 'lots', collections: [{ name: 'lots', path: '$', key: ['OBJECTID'], groupBy: null, groupLabel: null }] } };
    const root = newRoot();
    const previous = Array.from({ length: 10 }, (_, i) => `${JSON.stringify({ OBJECTID: i + 1, PRCL_NBR: `010-0000-${String(i).padStart(5, '0')}`, EMV_TOTAL: 1 })}\n`).join('');
    writeFileSync(join(root, 'data/cache/county-lots-replay.json'), previous);
    const run = await runOnce(guarded, lotsCase.schema, reader(loadRecording('counted-paged')), { root });
    expect(run.outcome.outcome).toBe('refused');
    expect(run.outcome.error).toMatch(/lots lost 5 of 10 lots/);
    expect(run.pinned).toBe(previous);
  });
});

describe('replay: resume and budget', () => {
  const lotsCase = SOURCES['counted-paged']!;
  const tenBatches: Source = { ...lotsCase.source, request: { ...(lots.request as Extract<Source['request'], { kind: 'counted-paged' }>), pageSize: 1 } };
  /** An id list of 8, eight one-feature pages that say more follow, and an empty ninth page: ten batches. */
  const rec: Recording = {
    note: 'ten batches',
    answers: {
      'id list': { status: 200, json: { objectIds: [1, 2, 3, 4, 5, 6, 7, 8] } },
      ...Object.fromEntries(
        Array.from({ length: 8 }, (_, i) => [
          `page ${i + 1}`,
          { status: 200, json: { exceededTransferLimit: true, features: [{ attributes: { OBJECTID: i + 1, PRCL_NBR: `010-0000-0000${i + 1}`, EMV_TOTAL: 1000 * (i + 1) } }] } },
        ]),
      ),
      'page 9': { status: 200, json: { features: [] } },
    },
  };

  it('a ten-batch run cut after batch six resumes with exactly four requests and the same staged set and pinned bytes', async () => {
    const whole = await runOnce(tenBatches, lotsCase.schema, reader(rec), { runKey: 'resume' });
    expect(whole.outcome.fetch.requests).toBe(10);

    const root = newRoot();
    let calls = 0;
    const inner = reader(rec);
    const cut: EngineTransport = async (req) => {
      if (++calls >= 7) throw new Error('the connection dropped');
      return inner(req);
    };
    const first = await runOnce(tenBatches, lotsCase.schema, cut, { root, runKey: 'resume' });
    expect(first.outcome.outcome).toBe('stopped');
    expect(first.outcome.fetch.batches.length).toBe(6);
    const staged = readdirSync(join(root, 'data/cache/.staging/resume/county-lots-replay')).sort();
    expect(staged).toEqual(['0000.body', '0001.body', '0002.body', '0003.body', '0004.body', '0005.body', 'journal.ndjson']);

    const log: TransportRequest[] = [];
    const second = await runOnce(tenBatches, lotsCase.schema, reader(rec, log), { root, runKey: 'resume' });
    expect(log.map((r) => r.request.label)).toEqual(['page 6', 'page 7', 'page 8', 'page 9']);
    expect(second.outcome).toMatchObject({ outcome: 'pinned', fetch: { requests: 4, reused: 6 } });
    expect(second.outcome.fetch.batches.map((b) => b.sha256)).toEqual(whole.outcome.fetch.batches.map((b) => b.sha256));
    expect(second.hashes).toEqual(whole.hashes);
  });

  it('stops at the run budget, pins nothing and says what remains', async () => {
    const run = await runOnce(lotsCase.source, lotsCase.schema, reader(loadRecording('counted-paged')), { maxRequests: 2 });
    expect(run.outcome).toMatchObject({ outcome: 'stopped', fetch: { requests: 2, stop: { code: 'budget' }, remaining: { batches: null, next: 'page 2' } } });
    expect(run.pinned).toBe(null);
  });
});
