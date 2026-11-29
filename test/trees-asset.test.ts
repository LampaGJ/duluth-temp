import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { createTerrainFrame } from '../src/geo';
import { decodeTerrarium } from '../src/scene/terrain';
import { SCALE_Q_MAX, TREE_WIDTHS, TreeLayer, patchScaleOf, treeScale, TreesJsonSchema, decodeTrees, treeWorldXZ, type TreeData } from '../src/scene/trees';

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

// Where every tree stands, and how far the outer ones are from the inner rectangle (km; 0 inside it).
const frame0 = createTerrainFrame(inner.meta);
const hx = frame0.widthKm / 2;
const hz = frame0.depthKm / 2;
const treeX = new Float64Array(records.count);
const treeZ = new Float64Array(records.count);
for (let i = 0; i < records.count; i++) {
  const w = treeWorldXZ(frame0, header.box.grid, (records.x[i] as number) / 65535, (records.y[i] as number) / 65535);
  treeX[i] = w.x;
  treeZ[i] = w.z;
}
const edgeKm = (i: number) => Math.hypot(Math.max(Math.abs(treeX[i] as number) - hx, 0), Math.max(Math.abs(treeZ[i] as number) - hz, 0));

/**
 * Trees in a 1 km band along one edge of the inner rectangle, on either side of it: the inner trees of the band just inside the
 * edge, the outer trees of the band just outside it. `edge` 'north' is the line z = -hz, 'west' the line x = -hx; the band spans
 * the whole edge. Returns trees per square km and the mean patch scale on each side.
 */
function edgeBands(edge: 'north' | 'west') {
  const across = edge === 'north' ? treeZ : treeX;
  const along = edge === 'north' ? treeX : treeZ;
  const line = edge === 'north' ? -hz : -hx;
  const half = edge === 'north' ? hx : hz;
  const sides = { inside: { n: 0, scale: 0 }, outside: { n: 0, scale: 0 } };
  for (let i = 0; i < records.count; i++) {
    const a = along[i] as number;
    if (a < -half || a >= half) continue;
    const c = across[i] as number;
    const inner = i < header.counts.inner;
    if (inner && c >= line && c < line + 1) {
      sides.inside.n++;
      sides.inside.scale += patchScaleOf(records.scaleQ[i] as number, header.blocks.maxScale);
    } else if (!inner && c >= line - 1 && c < line) {
      sides.outside.n++;
      sides.outside.scale += patchScaleOf(records.scaleQ[i] as number, header.blocks.maxScale);
    }
  }
  const area = 2 * half;
  return {
    insidePerKm2: sides.inside.n / area,
    outsidePerKm2: sides.outside.n / area,
    insideMeanScale: sides.inside.scale / Math.max(1, sides.inside.n),
    outsideMeanScale: sides.outside.scale / Math.max(1, sides.outside.n),
    /** |inside - outside| as a share of the inside density */
    difference: Math.abs(sides.inside.n - sides.outside.n) / Math.max(1, sides.inside.n),
  };
}

describe('the committed tree bake', () => {
  it('matches its header: sha256, length, counts, caps', () => {
    expect(createHash('sha256').update(bin).digest('hex')).toBe(header.bin.sha256);
    expect(bin.length).toBe(header.bin.bytes);
    expect(header.counts.total).toBeLessThanOrEqual(140_000);
    expect(bin.length).toBeLessThanOrEqual(1_120_000);
    expect(bin.length).toBe(header.counts.total * 8);
    expect(header.counts.inner).toBeGreaterThan(0);
    expect(header.counts.outer).toBeGreaterThan(0);
  });

  it('is layout version 3 (8-byte records), placed on blocks of 2 x 2 inner cells everywhere, with a patch that grows to 4 blocks in 10 km', () => {
    expect(json.version).toBe(3);
    expect(json.record.bytes).toBe(8);
    expect(json.record.fields.map((f: { name: string }) => f.name)).toEqual(['x', 'y', 'heightM', 'typeScale', 'rgb565']);
    expect(Object.keys(json.blocks).sort()).toEqual(['baseM', 'blendKm', 'maxScale']);
    expect(header.blocks.baseM).toBeGreaterThan(100);
    expect(header.blocks.baseM).toBeLessThan(108);
    expect(header.blocks.maxScale).toBe(4);
    expect(header.blocks.blendKm).toBe(10);
    expect(json.limits).toEqual({ maxTrees: 140_000, maxBinBytes: 1_120_000 });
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

  it('keeps the inner trees as they were (70,615 of them, scaleQ 0) and gives the outer ones a patch scale', () => {
    expect(header.counts.inner).toBe(70_615);
    let innerScaled = 0;
    let outerOutOfRange = 0;
    for (let i = 0; i < records.count; i++) {
      const q = records.scaleQ[i] as number;
      if (i < header.counts.inner) {
        if (q !== 0) innerScaled++;
      } else if (!(q >= 0 && q <= SCALE_Q_MAX)) {
        outerOutOfRange++;
      }
    }
    expect({ innerScaled, outerOutOfRange }).toEqual({ innerScaled: 0, outerOutOfRange: 0 });
  });

  it('beyond 10 km outside the inner rectangle every tree has the maximum patch scale (scaleQ 31)', () => {
    // A tree is jittered up to half a block (0.052 km) on each axis from its block centre: allow 0.1 km.
    let far = 0;
    let notMax = 0;
    for (let i = header.counts.inner; i < records.count; i++) {
      if (edgeKm(i) > header.blocks.blendKm + 0.1) {
        far++;
        if (records.scaleQ[i] !== SCALE_Q_MAX) notMax++;
      }
    }
    expect(far).toBeGreaterThan(10_000);
    expect(notMax).toBe(0);
  });

  it('the patch scale rises with the distance from the inner rectangle: 1 at the edge, 4 from 10 km', () => {
    const sum = [0, 0, 0];
    const n = [0, 0, 0];
    const bands: [number, number][] = [[0, 1], [4.5, 5.5], [9.5, 10.5]];
    for (let i = header.counts.inner; i < records.count; i++) {
      const d = edgeKm(i);
      bands.forEach(([lo, hi], b) => {
        if (d >= lo && d < hi) {
          sum[b] = (sum[b] as number) + patchScaleOf(records.scaleQ[i] as number, header.blocks.maxScale);
          n[b] = (n[b] as number) + 1;
        }
      });
    }
    const mean = sum.map((v, b) => v / Math.max(1, n[b] as number)) as [number, number, number];
    expect(Math.min(...n)).toBeGreaterThan(200);
    expect(mean[0]).toBeLessThan(1.1);
    expect(mean[1]).toBeGreaterThan(2.2);
    expect(mean[1]).toBeLessThan(2.8);
    expect(mean[2]).toBeGreaterThan(3.8);
    expect(mean[0]).toBeLessThan(mean[1]);
    expect(mean[1]).toBeLessThan(mean[2]);
  });

  // The issue's acceptance: the edge of the inner rectangle does not show in the trees. The east side is Lake Superior, so only the
  // north and west edges are measured. The west edge differs by under 25% (about 9% today). The north edge is held to 30%: the lidar
  // canopy cover itself is about a quarter lower in the first kilometre outside it (mean cover 0.425 against 0.554 inside), so its
  // density cannot match more closely than that, whatever the patch rule does; it measures about 26%.
  const limits = { north: 0.3, west: 0.25 } as const;
  for (const edge of ['north', 'west'] as const) {
    it(`trees per square km on the two sides of the ${edge} edge (1 km bands) differ by under ${limits[edge] * 100}%, and the outside patches are barely larger than the inside ones`, () => {
      const b = edgeBands(edge);
      expect(b.insidePerKm2).toBeGreaterThan(20);
      expect(b.outsidePerKm2).toBeGreaterThan(20);
      expect(b.difference).toBeLessThan(limits[edge]);
      expect(b.insideMeanScale).toBe(1);
      expect(b.outsideMeanScale).toBeGreaterThanOrEqual(1);
      expect(b.outsideMeanScale).toBeLessThan(1.2);
    });
  }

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

  it('draws every tree as two triangles in one call, with every tree on land above the lake', () => {
    const frame = createTerrainFrame(inner.meta, inner.heights);
    const layer = new TreeLayer(frame, inner.heights, data, 5, true);
    expect(layer.setOuter({ meta: outer.meta, heights: outer.heights })).toBeNull();
    expect(layer.stats.shown).toBe(header.counts.total);
    expect(layer.stats.triangles).toBe(header.counts.total * 2);
    expect(layer.stats.drawCalls).toBe(1);
    const water = inner.meta.waterLevelM as number;
    const baseBlockKm = header.blocks.baseM / 1000;
    let atOrBelowLake = 0;
    let zeroScale = 0;
    for (let i = 0; i < records.count; i++) {
      if (!(layer.groundM(i) > water)) atOrBelowLake++;
      const block = baseBlockKm * patchScaleOf(records.scaleQ[i] as number, header.blocks.maxScale);
      if (!(treeScale(records.heightM[i] as number, 5, block, TREE_WIDTHS[records.type[i] as number] as number) > 0)) zeroScale++;
    }
    expect({ atOrBelowLake, zeroScale }).toEqual({ atOrBelowLake: 0, zeroScale: 0 });
  });
});
