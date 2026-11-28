import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { createTerrainFrame } from '../src/geo';
import { decodeTerrarium } from '../src/scene/terrain';
import { ARCHETYPE_TRIANGLES, TreeLayer, TreesJsonSchema, decodeTrees, treeWorldXZ, type TreeData } from '../src/scene/trees';

// The committed bake (scripts/build-trees.mjs) checked against the files it was cut for.
const dir = join(__dirname, '..', 'public', 'terrain');
const json = JSON.parse(readFileSync(join(dir, 'duluth-trees.json'), 'utf8'));
const bin = readFileSync(join(dir, 'duluth-trees.bin'));
const header = TreesJsonSchema.parse(json);
const records = decodeTrees(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer, header.counts.total);
const data: TreeData = { header, records };

function grid(name: string) {
  const meta = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8'));
  const png = PNG.sync.read(readFileSync(join(dir, `${name}.png`)));
  const heights = decodeTerrarium(new Uint8ClampedArray(png.data), png.width, png.height, meta.waterLevelM);
  return { meta, heights };
}
const inner = grid('duluth');
const outer = grid('duluth-outer');

describe('the committed tree bake', () => {
  it('matches its header: sha256, length, counts, caps', () => {
    expect(createHash('sha256').update(bin).digest('hex')).toBe(header.bin.sha256);
    expect(bin.length).toBe(header.bin.bytes);
    expect(header.counts.total).toBeLessThanOrEqual(60_000);
    expect(bin.length).toBeLessThanOrEqual(650_000);
    expect(header.counts.inner).toBeGreaterThan(0);
    expect(header.counts.outer).toBeGreaterThan(0);
  });

  it('was cut for the elevation grids on disk', () => {
    expect(header.innerGrid).toEqual({ zoom: inner.meta.zoom, originPx: inner.meta.originPx, width: inner.meta.width, height: inner.meta.height });
    expect(header.box.grid).toEqual({ zoom: outer.meta.zoom, originPx: outer.meta.originPx, width: outer.meta.width, height: outer.meta.height });
  });

  it('has per-type counts that agree with the records, and the reserved byte is zero', () => {
    const counts = [0, 0, 0, 0, 0];
    for (let i = 0; i < records.count; i++) {
      counts[records.type[i] as number] = (counts[records.type[i] as number] as number) + 1;
      expect(bin[i * 10 + 9]).toBe(0);
    }
    expect(counts).toEqual(header.counts.byType);
  });

  it('puts the first `inner` records inside the inner map and the rest in the outer disc, none in the rim', () => {
    const frame = createTerrainFrame(inner.meta);
    const hx = frame.widthKm / 2 + 0.2;
    const hz = frame.depthKm / 2 + 0.2;
    const radius = outer.meta.discRadiusInnerWidths * frame.widthKm;
    for (let i = 0; i < records.count; i++) {
      const w = treeWorldXZ(frame, header.box.grid, (records.x[i] as number) / 65535, (records.y[i] as number) / 65535);
      if (i < header.counts.inner) {
        expect(Math.abs(w.x)).toBeLessThanOrEqual(hx);
        expect(Math.abs(w.z)).toBeLessThanOrEqual(hz);
      } else {
        expect(Math.hypot(w.x, w.z)).toBeLessThanOrEqual(0.88 * radius + 0.3 * Math.SQRT2 + 1e-6);
      }
      expect(records.heightM[i]).toBeGreaterThanOrEqual(8);
      expect(records.heightM[i]).toBeLessThanOrEqual(22);
    }
  });

  it('draws within the triangle budget, with every tree on land above the lake', () => {
    const frame = createTerrainFrame(inner.meta, inner.heights);
    const layer = new TreeLayer(frame, inner.heights, data, 5);
    expect(layer.setOuter({ meta: outer.meta, heights: outer.heights })).toBeNull();
    expect(layer.stats.shown).toBe(header.counts.total);
    const expected = header.counts.byType.reduce((n, c, t) => n + c * (ARCHETYPE_TRIANGLES[t] as number), 0);
    expect(layer.stats.triangles).toBe(expected);
    expect(layer.stats.triangles).toBeLessThanOrEqual(900_000);
    const water = inner.meta.waterLevelM as number;
    for (const mesh of layer.group.children as import('three').InstancedMesh[]) {
      const arr = mesh.instanceMatrix.array;
      for (let s = 0; s < mesh.count; s++) {
        const y = arr[s * 16 + 13] as number;
        expect(y / 5).toBeGreaterThan(water / 1000);
        expect(arr[s * 16]).toBeGreaterThan(0);
      }
    }
  });
});
