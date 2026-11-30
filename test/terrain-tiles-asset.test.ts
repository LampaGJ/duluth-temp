import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { TILE_MANIFEST_PATH, TILE_SIZE, TILE_SOURCE_KEY, TILE_STORE_DIR, cropBox, storeSha256, tileLabel } from '../scripts/lib/terrain-tiles.mjs';
import { planHash } from '../scripts/lib/update/assemble.mjs';
import { MAP_BOX, loadRegistry, planStatic, sourceByKey } from '../scripts/lib/update/index.mjs';

// The terrain tiles pinned by the data updater (issue #58, item migrate-heavy-sources) checked against the plan, the registry and the committed terrain
// they were fetched for. Reads only committed files: the tile files themselves are a git-ignored cache (data/cache/terrain-tiles), so they are not read here.

const root = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const registry = loadRegistry();
const source = sourceByKey(registry, TILE_SOURCE_KEY);
const manifest = parseInputsManifest(read(TILE_MANIFEST_PATH), TILE_MANIFEST_PATH, 'duluth-tile-store-inputs');
const sidecar = (name: string) =>
  JSON.parse(read(`public/terrain/${name}`)) as { zoom: number; originPx: { x: number; y: number }; width: number; height: number; tiles: { z: number; x: number; y: number; sha256: string }[] };

describe('the elevation source in the registry', () => {
  it('is fetched through the updater into the tile store, with the committed manifest as its pin', () => {
    expect(source.viaUpdater).toBe(true);
    expect(source.outputs).toEqual([{ path: TILE_STORE_DIR, store: 'cache' }]);
    expect(source.manifest).toEqual({ path: TILE_MANIFEST_PATH, form: 'duluth-tile-store-inputs' });
    expect(source.assembly).toMatchObject({ records: 'tiles', shape: 'store', schema: null });
    expect(source.bakes).toEqual(['scripts/build-terrain.mjs']);
  });

  it('declares the two crops the bake cuts from the map box, in the bake own tile maths', () => {
    if (source.request.kind !== 'tiles') throw new Error('tiles');
    const inner = cropBox(MAP_BOX, 11);
    const [first, second] = source.request.crops;
    expect(first).toMatchObject({ zoom: 11, originPx: { x: inner.x0, y: inner.y0 }, width: inner.x1 - inner.x0, height: inner.y1 - inner.y0 });
    expect(second).toMatchObject({ zoom: 9, originPx: sidecar('duluth-outer.json').originPx, width: sidecar('duluth-outer.json').width, height: sidecar('duluth-outer.json').height });
    expect(source.request.tileSize).toBe(TILE_SIZE);
  });
});

describe('the committed tile manifest', () => {
  it('lists exactly the tiles the plan asks for, in z, x, y order', () => {
    const planned = planStatic(source).map((r) => r.label.replace(/^.* tile /, ''));
    expect(manifest.tiles.map(tileLabel)).toEqual(
      [...planned].sort((a, b) =>
        a
          .split('/')
          .map(Number)
          .reduce((d, n, i) => d || n - Number(b.split('/')[i]), 0),
      ),
    );
    expect(manifest.tiles.length).toBe(planned.length);
  });

  it('pins the very tiles the committed terrain was baked from: every sha256 equals the one in the sidecars', () => {
    const baked = [...sidecar('duluth.json').tiles, ...sidecar('duluth-outer.json').tiles].map((t) => `${tileLabel(t)} ${t.sha256}`).sort();
    expect(manifest.tiles.map((t) => `${tileLabel(t)} ${t.sha256}`).sort()).toEqual(baked);
  });

  it('records the plan it was fetched under, the store hash and the byte total, and credits the publisher', () => {
    expect(manifest.source).toBe(TILE_SOURCE_KEY);
    expect(manifest.planSha256).toBe(planHash(source));
    expect(manifest.store).toBe(TILE_STORE_DIR);
    expect(manifest.sha256).toBe(storeSha256(manifest.tiles));
    expect(manifest.bytes).toBe(manifest.tiles.reduce((n, t) => n + t.bytes, 0));
    expect(manifest.credit).toBe(source.credit);
  });
});

describe('the terrain bake', () => {
  const bake = read('scripts/build-terrain.mjs');
  it('reads only pinned tiles: it makes no request of its own', () => {
    expect(bake).not.toMatch(/\bfetch\(/);
    expect(bake).toContain('readPinnedTiles');
  });
});
