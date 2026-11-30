import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { storeSha256, tilePath } from '../scripts/lib/terrain-tiles.mjs';
import { codeHashes } from '../scripts/lib/update/assemble.mjs';
import { createEngine, fakeClock, nodeStagingIo, type EngineTransport, type TransportRequest, type TransportResponse } from '../scripts/lib/update/engine.mjs';
import { loadRegistry, parseRegistry, registryValue, sourceByKey, type Source } from '../scripts/lib/update/index.mjs';
import { updateViaEngine } from '../scripts/lib/update/run.mjs';
import { fakePng } from './helpers/fake-png';

// The tile store (issue #58, item migrate-heavy-sources): a tiles source whose pinned form is a folder of files plus a committed manifest, fetched
// through the engine one tile per batch. No network: the transport answers from tiles built here; the sleeper is fake.

const repo = join(__dirname, '..');
const real = loadRegistry();
const readRepo = (p: string) => (existsSync(join(repo, p)) ? readFileSync(join(repo, p), 'utf8') : null);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

const tilePng = fakePng;

const base = sourceByKey(real, 'elevation-terrarium');
if (base.request.kind !== 'tiles') throw new Error('tiles');
/** Four tiles at zoom 12: x 4 and 5, y 8 and 9, as the existing tile recording has them. */
const store: Source = {
  ...structuredClone(base),
  key: 'tile-store-test',
  viaUpdater: true,
  request: { ...base.request, crops: [{ name: 'test', zoom: 12, originPx: { x: 1024, y: 2048 }, width: 512, height: 512 }] },
  outputs: [{ path: 'data/cache/tile-store-test', store: 'cache' }],
  manifest: { path: 'data/raw/tile-store-test-inputs.json', form: 'duluth-tile-store-inputs' },
  assembly: { records: 'tiles', schema: null, fields: null, sortBy: [], shape: 'store' },
};
parseRegistry({ ...registryValue(), sources: [...registryValue().sources, store] });

const LABELS = ['test tile 12/4/8', 'test tile 12/4/9', 'test tile 12/5/8', 'test tile 12/5/9'];
const tiles = new Map(LABELS.map((l, i) => [l, tilePng(i + 1)]));

function answers(over: Record<string, Uint8Array> = {}, log: TransportRequest[] = []): EngineTransport {
  return async (req): Promise<TransportResponse> => {
    log.push(req);
    const body = over[req.request.label] ?? tiles.get(req.request.label);
    if (body === undefined) return { status: 404, headers: {}, body: new TextEncoder().encode('no tile') };
    return { status: 200, headers: { 'content-type': 'image/png' }, body };
  };
}

function newRoot() {
  const root = mkdtempSync(join(tmpdir(), 'tile-store-'));
  mkdirSync(join(root, 'data', 'cache'), { recursive: true });
  return root;
}

async function run(transport: EngineTransport, { root = newRoot(), runKey = 'tiles', maxRequests = 50 } = {}) {
  const io = nodeStagingIo(join(root, 'data/cache/.staging'));
  const clock = fakeClock();
  const engine = createEngine({ registry: real, transport, sleep: clock.sleep, now: clock.now, io, runKey, maxRequests });
  const outcome = await updateViaEngine({ engine, source: store, io, runKey, date: '2026-11-30', recordSchema: null, code: codeHashes(store, readRepo), root });
  return { root, outcome };
}
/** Every file under a folder of the root, as paths relative to it, in code-unit order. */
const files = (root: string, dir: string): string[] => {
  const walk = (rel: string): string[] =>
    readdirSync(join(root, dir, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(rel === '' ? e.name : `${rel}/${e.name}`) : [rel === '' ? e.name : `${rel}/${e.name}`]));
  return existsSync(join(root, dir)) ? walk('').sort() : [];
};

describe('a tile store through the engine', () => {
  it('pins every tile as its own file and writes the manifest of z/x/y, bytes and sha256, the same on a second run', async () => {
    const a = await run(answers());
    const b = await run(answers());
    expect(a.outcome).toMatchObject({ outcome: 'pinned', error: null, records: 4, fetch: { requests: 4 } });
    expect(files(a.root, 'data/cache/tile-store-test').filter((f) => f.endsWith('.png'))).toEqual(['12/4/8.png', '12/4/9.png', '12/5/8.png', '12/5/9.png']);
    const manifestText = readFileSync(join(a.root, 'data/raw/tile-store-test-inputs.json'), 'utf8');
    expect(manifestText).toBe(readFileSync(join(b.root, 'data/raw/tile-store-test-inputs.json'), 'utf8'));
    const manifest = parseInputsManifest(manifestText, 'tile store', 'duluth-tile-store-inputs');
    expect(manifest.tiles).toEqual(
      LABELS.map((l) => {
        const [z, x, y] = l.replace('test tile ', '').split('/').map(Number);
        return { z, x, y, bytes: tiles.get(l)!.length, sha256: sha(tiles.get(l)!) };
      }),
    );
    expect(manifest.sha256).toBe(storeSha256(manifest.tiles));
    expect(manifest.bytes).toBe(manifest.tiles.reduce((n, t) => n + t.bytes, 0));
    expect(manifest.store).toBe('data/cache/tile-store-test');
    expect(sha(readFileSync(join(a.root, tilePath({ z: 12, x: 5, y: 8 }, 'data/cache/tile-store-test'))))).toBe(sha(tiles.get('test tile 12/5/8')!));
  });

  it('asks again only for the missing tiles of an interrupted run, and ends with the same files', async () => {
    const whole = await run(answers());
    const root = newRoot();
    let calls = 0;
    const inner = answers();
    const cut: EngineTransport = async (req) => {
      if (++calls > 2) throw new Error('the connection dropped');
      return inner(req);
    };
    const first = await run(cut, { root });
    expect(first.outcome.outcome).toBe('stopped');
    expect(first.outcome.fetch.batches.length).toBe(2);
    const log: TransportRequest[] = [];
    const second = await run(answers({}, log), { root });
    expect(log.map((r) => r.request.label)).toEqual(['test tile 12/5/8', 'test tile 12/5/9']);
    expect(second.outcome).toMatchObject({ outcome: 'pinned', fetch: { requests: 2, reused: 2 } });
    expect(readFileSync(join(root, 'data/raw/tile-store-test-inputs.json'), 'utf8')).toBe(readFileSync(join(whole.root, 'data/raw/tile-store-test-inputs.json'), 'utf8'));
  });

  it('reports an unchanged store when the same tiles come back, and a changed one when a tile differs', async () => {
    const root = newRoot();
    expect((await run(answers(), { root, runKey: 'one' })).outcome.outcome).toBe('pinned');
    expect((await run(answers(), { root, runKey: 'two' })).outcome).toMatchObject({ outcome: 'unchanged', changed: false });
    const third = await run(answers({ 'test tile 12/4/9': tilePng(77) }), { root, runKey: 'three' });
    expect(third.outcome).toMatchObject({ outcome: 'pinned', changed: true });
    expect(sha(readFileSync(join(root, 'data/cache/tile-store-test/12/4/9.png')))).toBe(sha(tilePng(77)));
  });

  it('refuses an answer that is not a PNG, naming the source, the batch and the field, and pins nothing', async () => {
    const root = newRoot();
    mkdirSync(join(root, 'data/raw'), { recursive: true });
    writeFileSync(join(root, 'data/raw/tile-store-test-inputs.json'), 'previous manifest\n');
    const r = await run(answers({ 'test tile 12/4/9': new TextEncoder().encode('<svg>not a tile</svg>') }), { root });
    expect(r.outcome.outcome).toBe('invalid');
    expect(r.outcome.error).toMatch(/^tile-store-test: batch 1 \(test tile 12\/4\/9\): field png: .*not a PNG/);
    expect(readFileSync(join(root, 'data/raw/tile-store-test-inputs.json'), 'utf8')).toBe('previous manifest\n');
    expect(existsSync(join(root, 'data/cache/tile-store-test'))).toBe(false);
  });

  it('refuses a PNG of the wrong size', async () => {
    const r = await run(answers({ 'test tile 12/5/8': tilePng(5, 64) }));
    expect(r.outcome.outcome).toBe('invalid');
    expect(r.outcome.error).toMatch(/batch 2 \(test tile 12\/5\/8\): field png: .*64 by 64.*256 by 256/);
  });

  it('stops at the run budget and pins nothing', async () => {
    const r = await run(answers(), { maxRequests: 3 });
    expect(r.outcome).toMatchObject({ outcome: 'stopped', fetch: { requests: 3, stop: { code: 'budget' } } });
    expect(existsSync(join(r.root, 'data/raw/tile-store-test-inputs.json'))).toBe(false);
  });
});
