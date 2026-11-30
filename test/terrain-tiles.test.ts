import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { serialiseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { TILE_MANIFEST_PATH, TILE_SIZE, TILE_STORE_DIR, cropBox, outerCropBox, pngSize, readPinnedTiles, storeSha256, tileLabel, tilePath, tilesFor } from '../scripts/lib/terrain-tiles.mjs';
import { tilesFor as planTilesFor } from '../scripts/lib/update/index.mjs';
import { fakePng } from './helpers/fake-png';

// The pure parts of the terrain tile store (scripts/lib/terrain-tiles.mjs): the tile maths scripts/build-terrain.mjs used to hold inline, the check of a
// tile against its manifest line, and the message when the store is missing. No network, no clock.

const root = join(__dirname, '..');
const sidecar = (name: string) => JSON.parse(readFileSync(join(root, 'public/terrain', name), 'utf8')) as { zoom: number; originPx: { x: number; y: number }; width: number; height: number };
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const BOUNDS = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };

describe('the tile maths build-terrain used to hold inline', () => {
  it('cuts the inner crop of the committed sidecar from the map box at zoom 11', () => {
    const inner = sidecar('duluth.json');
    const box = cropBox(BOUNDS, inner.zoom);
    expect({ x: box.x0, y: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 }).toEqual({ ...inner.originPx, width: inner.width, height: inner.height });
  });

  it('cuts the outer crop of the committed sidecar: the square round the disc, three inner widths wide, at zoom 9', () => {
    const inner = sidecar('duluth.json');
    const outer = sidecar('duluth-outer.json');
    const innerBox = cropBox(BOUNDS, inner.zoom);
    const box = outerCropBox({ x0: innerBox.x0, y0: innerBox.y0, width: innerBox.x1 - innerBox.x0, height: innerBox.y1 - innerBox.y0 }, inner.zoom, outer.zoom, 1.5);
    expect({ x: box.x0, y: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 }).toEqual({ ...outer.originPx, width: outer.width, height: outer.height });
  });

  it('lists the tiles of a crop column by column, and the plan uses the very same function', () => {
    expect(planTilesFor).toBe(tilesFor);
    const list = tilesFor({ zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 }, TILE_SIZE).map(tileLabel);
    expect(list.length).toBe(16);
    expect(list[0]).toBe('11/498/720');
    expect(list[1]).toBe('11/498/721');
    expect(list[4]).toBe('11/499/720');
    expect(list[15]).toBe('11/501/723');
  });

  it('gives a tile its store path under the cache folder', () => {
    expect(TILE_STORE_DIR).toBe('data/cache/terrain-tiles');
    expect(tilePath({ z: 9, x: 123, y: 179 })).toBe('data/cache/terrain-tiles/9/123/179.png');
  });
});

const png = (seed: number, size = TILE_SIZE) => fakePng(seed, size);

describe('pngSize', () => {
  it('reads the size of a PNG from its header and refuses bytes that are not one', () => {
    expect(pngSize(png(1))).toEqual({ width: 256, height: 256 });
    expect(pngSize(png(1, 16))).toEqual({ width: 16, height: 16 });
    // A real PNG: the committed inner terrain, whose sidecar says its size.
    expect(pngSize(new Uint8Array(readFileSync(join(root, 'public/terrain/duluth.png'))))).toEqual({ width: sidecar('duluth.json').width, height: sidecar('duluth.json').height });
    expect(pngSize(new TextEncoder().encode('<html>no</html>'))).toBeNull();
    expect(pngSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBeNull();
  });
});

describe('the pinned tile store', () => {
  const wanted = [
    { z: 9, x: 1, y: 2 },
    { z: 9, x: 1, y: 3 },
  ];
  const bytes = new Map(wanted.map((t, i) => [tilePath(t), png(i + 1)]));
  const code = { planner: 'a'.repeat(64), schema: null, assembler: 'b'.repeat(64) };
  const tiles = wanted.map((t) => ({ ...t, bytes: bytes.get(tilePath(t))!.length, sha256: sha(bytes.get(tilePath(t))!) }));
  const manifestText = serialiseInputsManifest(
    {
      format: 'duluth-tile-store-inputs',
      version: 1,
      source: 'elevation-terrarium',
      planSha256: 'c'.repeat(64),
      requestsSha256: 'd'.repeat(64),
      capturedOn: '2026-11-30',
      store: TILE_STORE_DIR,
      urlTemplate: 'https://example.test/{z}/{x}/{y}.png',
      tileSize: TILE_SIZE,
      tiles,
      bytes: tiles.reduce((n, t) => n + t.bytes, 0),
      sha256: storeSha256(tiles),
      code,
      credit: 'test',
    },
    'test manifest',
  );
  const readers = (text: string | null, files: Map<string, Uint8Array>) => ({ readText: (p: string) => (p === TILE_MANIFEST_PATH ? text : null), readBytes: (p: string) => files.get(p) ?? null });

  it('hashes the store the same way for the same tiles, whatever order they come in', () => {
    expect(storeSha256(tiles)).toBe(storeSha256([...tiles].reverse()));
    expect(storeSha256(tiles)).not.toBe(storeSha256(tiles.slice(1)));
  });

  it('returns the bytes of every wanted tile when each matches its manifest line', () => {
    const got = readPinnedTiles(wanted, readers(manifestText, bytes));
    expect([...got.keys()]).toEqual(['9/1/2', '9/1/3']);
    expect(got.get('9/1/3')).toEqual(bytes.get(tilePath(wanted[1]!)));
  });

  it('says to run the updater for this source when the manifest or a tile file is missing', () => {
    const noManifest = () => readPinnedTiles(wanted, readers(null, bytes));
    expect(noManifest).toThrow(/node scripts\/update\.mjs --date YYYY-MM-DD --only elevation-terrarium --force/);
    expect(noManifest).toThrow(/data\/raw\/terrain-tiles-inputs\.json/);
    const noFile = new Map(bytes);
    noFile.delete(tilePath(wanted[1]!));
    expect(() => readPinnedTiles(wanted, readers(manifestText, noFile))).toThrow(/9\/1\/3.*missing[\s\S]*--only elevation-terrarium/);
  });

  it('refuses a tile whose bytes differ from the manifest, naming the tile and both hashes', () => {
    const changed = new Map(bytes);
    changed.set(tilePath(wanted[0]!), png(99));
    expect(() => readPinnedTiles(wanted, readers(manifestText, changed))).toThrow(/9\/1\/2.*sha256.*(?:expected|manifest)/s);
  });

  it('refuses a wanted tile the manifest does not list, and a manifest of another form', () => {
    expect(() => readPinnedTiles([...wanted, { z: 9, x: 5, y: 5 }], readers(manifestText, bytes))).toThrow(/9\/5\/5.*not listed/);
    expect(() => readPinnedTiles(wanted, readers(JSON.stringify({ format: 'duluth-lines-inputs' }), bytes))).toThrow(/not a valid inputs manifest|duluth-lines-inputs/);
  });
});
