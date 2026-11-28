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
    expect(header.counts.total).toBeLessThanOrEqual(110_000);
    expect(bin.length).toBeLessThanOrEqual(900_000);
    expect(bin.length).toBe(header.counts.total * 8);
    expect(header.counts.inner).toBeGreaterThan(0);
    expect(header.counts.outer).toBeGreaterThan(0);
  });

  it('is layout version 2 (8-byte records), on blocks of 2 x 2 elevation cells', () => {
    expect(json.version).toBe(2);
    expect(json.record.bytes).toBe(8);
    expect(json.record.fields.map((f: { name: string }) => f.name)).toEqual(['x', 'y', 'heightM', 'type', 'rgb565']);
    expect(json.blocks.innerCells).toBe(2);
    expect(json.blocks.outerCells).toBe(2);
    expect(header.blocks.innerM).toBeGreaterThan(100);
    expect(header.blocks.innerM).toBeLessThan(108);
    expect(header.blocks.outerM).toBeGreaterThan(410);
    expect(header.blocks.outerM).toBeLessThan(430);
  });

  it('was baked from the pinned lidar canopy PNGs, with the hashes canopy-inputs.json records, and mostly from lidar', () => {
    const canopy = JSON.parse(readFileSync(join(__dirname, '..', 'data', 'raw', 'canopy-inputs.json'), 'utf8'));
    for (const g of canopy.grids as { file: string; sha256: string; bytes: number }[]) {
      const used = (json.inputs as { path: string; sha256: string; bytes: number }[]).find((i) => i.path === `data/raw/${g.file}`);
      expect(used).toBeDefined();
      expect(used?.sha256).toBe(g.sha256);
      expect(used?.bytes).toBe(g.bytes);
    }
    expect(json.lidar.lidarBlocks).toBeGreaterThan(100 * json.lidar.fallbackBlocks);
    expect(json.lidar.lidarTrees + json.lidar.fallbackTrees).toBe(header.counts.total);
    expect(json.lidar.meanBlockCover).toBeGreaterThan(0.3);
  });

  it('is denser than the greenness bake it replaced (20,855 trees)', () => {
    expect(header.counts.total).toBeGreaterThan(2 * 20_855);
  });

  it('was cut for the elevation grids on disk', () => {
    expect(header.innerGrid).toEqual({ zoom: inner.meta.zoom, originPx: inner.meta.originPx, width: inner.meta.width, height: inner.meta.height });
    expect(header.box.grid).toEqual({ zoom: outer.meta.zoom, originPx: outer.meta.originPx, width: outer.meta.width, height: outer.meta.height });
  });

  it('has per-type counts that agree with the records', () => {
    const counts = [0, 0, 0, 0, 0];
    for (let i = 0; i < records.count; i++) {
      counts[records.type[i] as number] = (counts[records.type[i] as number] as number) + 1;
    }
    expect(counts).toEqual(header.counts.byType);
  });

  it('puts the first `inner` records inside the inner map and the rest in the outer disc, none in the rim', () => {
    const frame = createTerrainFrame(inner.meta);
    const hx = frame.widthKm / 2 + 0.2;
    const hz = frame.depthKm / 2 + 0.2;
    const radius = outer.meta.discRadiusInnerWidths * frame.widthKm;
    // Count offenders and assert once: an `expect` per tree is slow enough on the build server to risk the time limit.
    let outsideInner = 0;
    let outsideDisc = 0;
    let badHeight = 0;
    const discLimit = 0.88 * radius + 0.3 * Math.SQRT2 + 1e-6;
    for (let i = 0; i < records.count; i++) {
      const w = treeWorldXZ(frame, header.box.grid, (records.x[i] as number) / 65535, (records.y[i] as number) / 65535);
      if (i < header.counts.inner) {
        if (Math.abs(w.x) > hx || Math.abs(w.z) > hz) outsideInner++;
      } else if (Math.hypot(w.x, w.z) > discLimit) {
        outsideDisc++;
      }
      const h = records.heightM[i] as number;
      if (h < 4 || h > 35) badHeight++;
    }
    expect({ outsideInner, outsideDisc, badHeight }).toEqual({ outsideInner: 0, outsideDisc: 0, badHeight: 0 });
  });

  it('draws within the triangle budget, with every tree on land above the lake', () => {
    const frame = createTerrainFrame(inner.meta, inner.heights);
    const layer = new TreeLayer(frame, inner.heights, data, 5);
    expect(layer.setOuter({ meta: outer.meta, heights: outer.heights })).toBeNull();
    expect(layer.stats.shown).toBe(header.counts.total);
    const expected = header.counts.byType.reduce((n, c, t) => n + c * (ARCHETYPE_TRIANGLES[t] as number), 0);
    expect(layer.stats.triangles).toBe(expected);
    expect(layer.stats.triangles).toBeLessThanOrEqual(1_600_000);
    const water = inner.meta.waterLevelM as number;
    let atOrBelowLake = 0;
    let zeroScale = 0;
    for (const mesh of layer.group.children as import('three').InstancedMesh[]) {
      const arr = mesh.instanceMatrix.array;
      for (let s = 0; s < mesh.count; s++) {
        const y = arr[s * 16 + 13] as number;
        if (!(y / 5 > water / 1000)) atOrBelowLake++;
        if (!((arr[s * 16] as number) > 0)) zeroScale++;
      }
    }
    expect({ atOrBelowLake, zeroScale }).toEqual({ atOrBelowLake: 0, zeroScale: 0 });
  });
});
