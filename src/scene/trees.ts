/**
 * Simulated tree cover. `scripts/build-trees.mjs` bakes one file of tiny 8-byte records (a position, a height, a
 * type and a tint) from USGS 3DEP lidar canopy cover and height (`scripts/build-canopy.mjs`; the aerial photo's
 * greenness only where there is no lidar); this module loads it, builds five small tree shapes in code
 * and draws every tree as one instance of one of them. The idea follows the far-field "context trees" of the
 * maintainer's spiritmountain project (one InstancedMesh per archetype, a per-instance matrix and colour).
 *
 * A real tree is far below one pixel at this scale, so each instance stands for a patch of forest and is drawn
 * larger than life (see `treeScale`). The scene has no lights, so the shading is baked into vertex colours once,
 * from the same sun direction as the terrain's hillshade.
 *
 * Everything except `loadTrees` and `TreeLayer` is pure.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  MeshBasicMaterial,
  SRGBColorSpace,
} from 'three';
import { z } from 'zod';
import type { TerrainFrame } from '../geo';
import type { GridIdentity } from './photo';
import { LIGHT_ALTITUDE_DEG, LIGHT_AZIMUTH_DEG } from './shade';
import { assetUrl } from './terrain';

/** Bytes per record: u16 x, u16 y, u8 heightM, u8 type, u16 RGB565 tint. Little-endian. */
export const TREE_RECORD_BYTES = 8;
/** The layout version of the sidecar: 1 was the 10-byte record with an RGB888 tint. */
export const TREES_LAYOUT_VERSION = 2;
/** Types 0 to 2 are broadleaf, 3 and 4 conifer. */
export const TREE_TYPE_COUNT = 5;

// ---- the baked file ----------------------------------------------------------------------------

const GridSchema = z.object({
  zoom: z.int().min(1).max(22),
  originPx: z.object({ x: z.number(), y: z.number() }),
  width: z.int().positive(),
  height: z.int().positive(),
});

/**
 * The sidecar of the baked tree file, parsed at the boundary. Unknown keys (the bake's parameters, the input hashes)
 * are dropped: the page needs only the layout, the counts, the block sizes and the grids the positions refer to.
 */
export const TreesJsonSchema = z
  .object({
    format: z.literal('duluth-trees'),
    version: z.literal(TREES_LAYOUT_VERSION, { error: `the tree file layout version must be ${TREES_LAYOUT_VERSION}` }),
    record: z.object({ bytes: z.literal(TREE_RECORD_BYTES) }),
    /** The first `inner` records are inside the inner map, the rest are in the outer disc. */
    counts: z.object({
      total: z.int().min(0),
      inner: z.int().min(0),
      outer: z.int().min(0),
      byType: z.array(z.int().min(0)).length(TREE_TYPE_COUNT),
    }),
    /** Side of the blocks the trees were placed on, metres. */
    blocks: z.object({ innerM: z.number().positive(), outerM: z.number().positive() }),
    /** The square that bounds the outer disc: positions are fractions (0..65535) of it. `grid` is the outer elevation grid it equals. */
    box: z.object({
      bboxSR: z.literal(3857),
      bbox: z.object({ xmin: z.number(), ymin: z.number(), xmax: z.number(), ymax: z.number() }),
      grid: GridSchema,
    }),
    /** The inner elevation grid the inner trees were placed on. */
    innerGrid: GridSchema,
    bin: z.object({ file: z.string().regex(/^[a-z0-9-]+\.bin$/), bytes: z.int().min(0), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  })
  .refine(
    (h) =>
      h.counts.total === h.counts.inner + h.counts.outer &&
      h.counts.total === h.counts.byType.reduce((a, b) => a + b, 0) &&
      h.bin.bytes === h.counts.total * TREE_RECORD_BYTES,
    { error: 'the tree counts and the file size do not add up' },
  );

export type TreesJson = z.infer<typeof TreesJsonSchema>;

export interface TreeRecords {
  count: number;
  /** Position across the box, 0..65535, west to east. */
  x: Uint16Array;
  /** Position across the box, 0..65535, north to south. */
  y: Uint16Array;
  heightM: Uint8Array;
  type: Uint8Array;
  /** sRGB bytes, three per tree (widened from the file's RGB565). */
  rgb: Uint8Array;
}

export interface TreeData {
  header: TreesJson;
  records: TreeRecords;
}

/** Widen an RGB565 value to three bytes by bit replication (0 stays 0, full 5 or 6 bits become 255). */
export function unpackRgb565(v: number): [number, number, number] {
  const r5 = (v >> 11) & 31;
  const g6 = (v >> 5) & 63;
  const b5 = v & 31;
  return [(r5 << 3) | (r5 >> 2), (g6 << 2) | (g6 >> 4), (b5 << 3) | (b5 >> 2)];
}

/** A plain message when the sidecar is the old 10-byte layout (version 1), else null. Checked before the schema so the reason is not a schema dump. */
export function oldLayoutMessage(raw: unknown): string | null {
  if (typeof raw === 'object' && raw !== null && (raw as { version?: unknown }).version === 1) {
    return `duluth-trees.json is the old 10-byte layout (version 1); this page reads the 8-byte layout (version ${TREES_LAYOUT_VERSION}). Rebuild the tree file with npm run build:trees.`;
  }
  return null;
}

/** Decode `count` records. Throws when the buffer is not exactly that long or a record has an unknown type. */
export function decodeTrees(buffer: ArrayBuffer, count: number): TreeRecords {
  if (buffer.byteLength !== count * TREE_RECORD_BYTES) {
    throw new Error(`the tree file is ${buffer.byteLength} bytes, ${count} trees need ${count * TREE_RECORD_BYTES} bytes`);
  }
  const view = new DataView(buffer);
  const out: TreeRecords = {
    count,
    x: new Uint16Array(count),
    y: new Uint16Array(count),
    heightM: new Uint8Array(count),
    type: new Uint8Array(count),
    rgb: new Uint8Array(count * 3),
  };
  for (let i = 0; i < count; i++) {
    const o = i * TREE_RECORD_BYTES;
    const type = view.getUint8(o + 5);
    if (type >= TREE_TYPE_COUNT) throw new Error(`tree ${i} has type ${type}, only 0 to ${TREE_TYPE_COUNT - 1} exist`);
    out.x[i] = view.getUint16(o, true);
    out.y[i] = view.getUint16(o + 2, true);
    out.heightM[i] = view.getUint8(o + 4);
    out.type[i] = type;
    const [r, g, b] = unpackRgb565(view.getUint16(o + 6, true));
    out.rgb[i * 3] = r;
    out.rgb[i * 3 + 1] = g;
    out.rgb[i * 3 + 2] = b;
  }
  return out;
}

/** Null when two grids are the same crop; otherwise the first difference found. */
export function gridMismatch(expected: GridIdentity, actual: GridIdentity): string | null {
  if (expected.zoom !== actual.zoom) return `the trees are for zoom ${expected.zoom}, the terrain is zoom ${actual.zoom}`;
  if (expected.originPx.x !== actual.originPx.x || expected.originPx.y !== actual.originPx.y) {
    return `the trees are for originPx ${expected.originPx.x},${expected.originPx.y}, the terrain is ${actual.originPx.x},${actual.originPx.y}`;
  }
  if (expected.width !== actual.width || expected.height !== actual.height) {
    return `the trees were cut for a ${expected.width}x${expected.height} grid, the terrain is ${actual.width}x${actual.height}`;
  }
  return null;
}

/**
 * Fetch and check the baked tree file. Throws with a plain reason on any failure; the caller warns once and the
 * map stays without trees.
 */
export async function loadTrees(innerGrid: GridIdentity): Promise<TreeData> {
  const metaRes = await fetch(assetUrl('terrain/duluth-trees.json'));
  if (!metaRes.ok) throw new Error(`tree metadata: HTTP ${metaRes.status}`);
  const raw: unknown = await metaRes.json();
  const old = oldLayoutMessage(raw);
  if (old) throw new Error(old);
  const parsed = TreesJsonSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`tree metadata duluth-trees.json is not valid: ${z.prettifyError(parsed.error)}`);
  const header = parsed.data;
  const mismatch = gridMismatch(header.innerGrid, innerGrid);
  if (mismatch) throw new Error(`the tree file does not fit the terrain: ${mismatch}`);
  const binRes = await fetch(assetUrl(`terrain/${header.bin.file}`));
  if (!binRes.ok) throw new Error(`tree records: HTTP ${binRes.status}`);
  return { header, records: decodeTrees(await binRes.arrayBuffer(), header.counts.total) };
}

// ---- size on screen ----------------------------------------------------------------------------

/**
 * Scale-up of a tree's real size, so a tree drawn for a 104 m block reads from the camera (a real tree is far below
 * one pixel). With the five shapes below, a typical lidar tree (13 m, `TYPICAL_TREE_HEIGHT_M`: the mean height in the baked
 * file is 12.8 m) at the default exaggeration of 5 has a canopy about 0.55 of its block wide: 0.013 km x 2.1 x 5 =
 * 0.1365 km tall in the world, times a mean canopy ratio of 0.82 = 0.112 km, of a block of 0.2 km (the share is the same for
 * any block size, because the scale grows with the block). A 35 m tree at 5x would be wider than its block and is clamped to it.
 */
export const TREE_SIZE_BOOST = 2.1;
/** The height, metres, `TREE_SIZE_BOOST` is tuned for: the mean tree height of the lidar bake (median 12 m inner, 14 m outer). */
export const TYPICAL_TREE_HEIGHT_M = 13;
/** The block size the scale rule is written against, km. A block of any other size (the 104 m inner or the 420 m outer block) scales the rule with it, so the canopy share of its block does not change. */
export const REFERENCE_BLOCK_KM = 0.2;

/**
 * Uniform scale of one tree instance, km per unit of the unit-height shape: `heightM / 1000 x TREE_SIZE_BOOST x
 * exaggeration`, times the block's size relative to the inner block (each instance stands for a patch of its own block),
 * and never more than makes the canopy (`canopyRatio` x scale) wider than the block.
 */
export function treeScale(heightM: number, exaggeration: number, blockKm: number, canopyRatio: number): number {
  const raw = (heightM / 1000) * TREE_SIZE_BOOST * exaggeration * (blockKm / REFERENCE_BLOCK_KM);
  return Math.min(raw, blockKm / canopyRatio);
}

/** Canopy width as a share of the block width. */
export function canopyFraction(heightM: number, exaggeration: number, blockKm: number, canopyRatio: number): number {
  return (treeScale(heightM, exaggeration, blockKm, canopyRatio) * canopyRatio) / blockKm;
}

// ---- the five shapes ---------------------------------------------------------------------------------

/** Brightness floor from the light: a face that looks away from the sun still keeps this much. */
const AMBIENT = 0.62;
/** Brightness at the foot of a tree, relative to its top. */
const FOOT_DARKEN = 0.8;
/** The shapes reach this far below the ground (share of their height), so a tree on a slope does not float. */
const SINK = 0.08;
/** The tint is multiplied by this (in sRGB, like the photo's own dimming) so trees read as canopy over the photo. */
export const TREE_TINT = 1;

/** Unit vector toward the sun in world axes (x east, y up, z south): the hillshade's light, from shade.ts. */
export function lightDirection(): [number, number, number] {
  const az = (LIGHT_AZIMUTH_DEG * Math.PI) / 180;
  const alt = (LIGHT_ALTITUDE_DEG * Math.PI) / 180;
  return [Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt)];
}

/** Baked brightness 0..1 of a vertex: `0.62 + 0.38 max(0, n . L)`, a little darker toward the foot (`heightFraction` 0 at the foot, 1 at the top). */
export function vertexBrightness(normal: readonly [number, number, number], heightFraction: number): number {
  const l = lightDirection();
  const dot = normal[0] * l[0] + normal[1] * l[1] + normal[2] * l[2];
  const light = AMBIENT + (1 - AMBIENT) * Math.max(0, dot);
  const foot = FOOT_DARKEN + (1 - FOOT_DARKEN) * Math.min(1, Math.max(0, heightFraction));
  return light * foot;
}

export interface Archetype {
  kind: 'broadleaf' | 'conifer';
  /** Unit height (top at y = 1, foot a little below 0), flat-shaded vertex colours baked in. */
  geometry: BufferGeometry;
  triangles: number;
  /** Widest horizontal extent of the shape at unit height. The canopy width is `scale x canopyRatio`. */
  canopyRatio: number;
}

/** Full width of each shape at unit height: three broadleaf proportions, then two conifers. */
const WIDTHS = [0.95, 0.8, 1.1, 0.45, 0.6] as const;

/** Triangles per type, for budget arithmetic without building the shapes. */
export const ARCHETYPE_TRIANGLES: readonly number[] = [20, 20, 20, 6, 6];

/** Stretch a shape to unit height and `width`, foot at -SINK, flat normals, and bake the vertex colours. */
function finish(source: BufferGeometry, width: number, kind: Archetype['kind']): Archetype {
  const g = source.index ? source.toNonIndexed() : source;
  g.computeBoundingBox();
  const box = g.boundingBox as NonNullable<typeof g.boundingBox>;
  const spanY = box.max.y - box.min.y;
  const spanXZ = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  g.translate(0, -box.min.y, 0);
  g.scale(width / spanXZ, (1 + SINK) / spanY, width / spanXZ);
  g.translate(0, -SINK, 0);
  g.computeVertexNormals(); // non-indexed: one normal per face, so the faces are flat
  const pos = g.getAttribute('position');
  const normal = g.getAttribute('normal');
  const colour = new Float32Array(pos.count * 3);
  const c = new Color();
  for (let i = 0; i < pos.count; i++) {
    const b = vertexBrightness([normal.getX(i), normal.getY(i), normal.getZ(i)], (pos.getY(i) + SINK) / (1 + SINK));
    // The terrain multiplies its sRGB bytes by its shade, so convert the brightness the same way: a vertex colour is linear.
    c.setRGB(b, b, b, SRGBColorSpace);
    colour[i * 3] = c.r;
    colour[i * 3 + 1] = c.g;
    colour[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new BufferAttribute(colour, 3));
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g.computeBoundingBox();
  const after = g.boundingBox as NonNullable<typeof g.boundingBox>;
  return {
    kind,
    geometry: g,
    triangles: pos.count / 3,
    canopyRatio: Math.max(after.max.x - after.min.x, after.max.z - after.min.z),
  };
}

/** The five archetypes: icosahedra (20 triangles) in three proportions, and open six-sided cones (6 triangles) in two. */
export function buildArchetypes(): Archetype[] {
  const out: Archetype[] = [];
  for (let k = 0; k < 3; k++) out.push(finish(new IcosahedronGeometry(0.5, 0), WIDTHS[k] as number, 'broadleaf'));
  for (let k = 3; k < 5; k++) out.push(finish(new ConeGeometry(0.5, 1, 6, 1, true), WIDTHS[k] as number, 'conifer'));
  return out;
}

// ---- ground ------------------------------------------------------------------------------------------

/**
 * Bilinear height at (u, v), in grid pixels from the crop's north-west corner (sample (i, j) sits at i + 0.5, j + 0.5),
 * clamped to the edge samples. The arithmetic of `elevationAt` in geo.ts, without the lon/lat step.
 */
export function sampleHeights(heights: Float32Array, width: number, height: number, u: number, v: number): number {
  const fi = Math.min(Math.max(u - 0.5, 0), width - 1);
  const fj = Math.min(Math.max(v - 0.5, 0), height - 1);
  const i0 = Math.floor(fi);
  const j0 = Math.floor(fj);
  const i1 = Math.min(i0 + 1, width - 1);
  const j1 = Math.min(j0 + 1, height - 1);
  const tx = fi - i0;
  const ty = fj - j0;
  const h = (i: number, j: number) => heights[j * width + i] ?? 0;
  const top = h(i0, j0) * (1 - tx) + h(i1, j0) * tx;
  const bottom = h(i0, j1) * (1 - tx) + h(i1, j1) * tx;
  return top * (1 - ty) + bottom * ty;
}

/**
 * World position (km) of a point given as a fraction (0..1) across a grid's box. The terrain frame is linear in the
 * Web Mercator pixels of its zoom, so another zoom's pixels scale by a power of two.
 */
export function treeWorldXZ(frame: TerrainFrame, box: GridIdentity, fx: number, fy: number): { x: number; z: number } {
  const k = 2 ** (frame.meta.zoom - box.zoom);
  const gx = (box.originPx.x + fx * box.width) * k;
  const gy = (box.originPx.y + fy * box.height) * k;
  const cx = frame.meta.originPx.x + frame.meta.width / 2;
  const cy = frame.meta.originPx.y + frame.meta.height / 2;
  return { x: (gx - cx) * frame.kmPerPx, z: (gy - cy) * frame.kmPerPx };
}

// ---- the layer ----------------------------------------------------------------------------------------

/**
 * Every tree, as instances of five shapes. Not part of the y-scaled terrain group (that would stretch the trees):
 * each instance sits at `ground x exaggeration` and its matrix is rewritten when the exaggeration changes.
 *
 * The inner trees show at once. The outer trees need the outer elevation grid for their ground, so they join when
 * `setOuter` is called; if it never is, they are never shown.
 */
export class TreeLayer {
  readonly group = new Group();
  /** Canopy width / scale of each of the five shapes. */
  readonly canopyRatios: number[];
  private readonly archetypes = buildArchetypes();
  private readonly material = new MeshBasicMaterial({ vertexColors: true });
  private readonly meshes: InstancedMesh[] = [];
  /** Per type: the record index of each instance slot. Inner records come first, because the file is ordered that way. */
  private readonly ids: Uint32Array[] = [];
  /** Per type: how many slots hold inner trees. */
  private readonly innerSlots: number[] = [];
  private readonly wx: Float32Array;
  private readonly wz: Float32Array;
  /** Ground height, km; NaN until known. */
  private readonly groundKm: Float32Array;
  private readonly innerBlockKm: number;
  private readonly outerBlockKm: number;
  private outerShown = false;
  private exaggeration: number;

  constructor(
    private readonly frame: TerrainFrame,
    private readonly innerHeights: Float32Array,
    private readonly data: TreeData,
    exaggeration: number,
  ) {
    this.exaggeration = exaggeration;
    this.canopyRatios = this.archetypes.map((a) => a.canopyRatio);
    const { header, records } = data;
    this.innerBlockKm = header.blocks.innerM / 1000;
    this.outerBlockKm = header.blocks.outerM / 1000;
    const n = records.count;
    this.wx = new Float32Array(n);
    this.wz = new Float32Array(n);
    this.groundKm = new Float32Array(n).fill(Number.NaN);

    const slots: number[][] = Array.from({ length: TREE_TYPE_COUNT }, () => []);
    const innerCount = header.counts.inner;
    for (let i = 0; i < n; i++) {
      const w = treeWorldXZ(frame, header.box.grid, (records.x[i] as number) / 65535, (records.y[i] as number) / 65535);
      this.wx[i] = w.x;
      this.wz[i] = w.z;
      (slots[records.type[i] as number] as number[]).push(i);
      if (i < innerCount) this.groundKm[i] = this.innerGroundM(w.x, w.z) / 1000;
    }

    const tint = new Color();
    for (let t = 0; t < TREE_TYPE_COUNT; t++) {
      const list = Uint32Array.from(slots[t] as number[]);
      this.ids.push(list);
      this.innerSlots.push(list.reduce((c, id) => c + (id < innerCount ? 1 : 0), 0));
      const mesh = new InstancedMesh((this.archetypes[t] as Archetype).geometry, this.material, Math.max(1, list.length));
      mesh.frustumCulled = false; // the instances span the whole disc; the box of the one shape would cull them all
      list.forEach((id, slot) => {
        tint.setRGB(
          ((records.rgb[id * 3] as number) / 255) * TREE_TINT,
          ((records.rgb[id * 3 + 1] as number) / 255) * TREE_TINT,
          ((records.rgb[id * 3 + 2] as number) / 255) * TREE_TINT,
          SRGBColorSpace,
        );
        mesh.setColorAt(slot, tint);
      });
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
    this.refresh();
  }

  /** Ground height (metres) from the inner grid at a world position, clamped to its edge. */
  private innerGroundM(x: number, z: number): number {
    const { width, height } = this.frame.meta;
    return sampleHeights(this.innerHeights, width, height, x / this.frame.kmPerPx + width / 2, z / this.frame.kmPerPx + height / 2);
  }

  private insideInner(x: number, z: number): boolean {
    const { width, height } = this.frame.meta;
    const u = x / this.frame.kmPerPx + width / 2;
    const v = z / this.frame.kmPerPx + height / 2;
    return u >= 0 && u <= width && v >= 0 && v <= height;
  }

  /**
   * Add the outer trees, grounded on the outer elevation grid (or on the inner grid where they fall inside the inner map).
   * Returns null when they are added, or a plain reason when the grid is not the one they were placed on.
   */
  setOuter(outer: { meta: GridIdentity; heights: Float32Array }): string | null {
    if (this.outerShown) return null;
    const mismatch = gridMismatch(this.data.header.box.grid, outer.meta);
    if (mismatch) return mismatch;
    const { records, header } = this.data;
    const { width, height } = outer.meta;
    for (let i = header.counts.inner; i < records.count; i++) {
      const x = this.wx[i] as number;
      const z = this.wz[i] as number;
      const m = this.insideInner(x, z)
        ? this.innerGroundM(x, z)
        : sampleHeights(outer.heights, width, height, ((records.x[i] as number) / 65535) * width, ((records.y[i] as number) / 65535) * height);
      this.groundKm[i] = m / 1000;
    }
    this.outerShown = true;
    this.refresh();
    return null;
  }

  setExaggeration(f: number): void {
    this.exaggeration = f;
    this.writeMatrices();
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
  }

  /** Instances drawn now, and their triangles. */
  get stats(): { shown: number; triangles: number } {
    let shown = 0;
    let triangles = 0;
    this.meshes.forEach((m, t) => {
      shown += m.count;
      triangles += m.count * (this.archetypes[t] as Archetype).triangles;
    });
    return { shown, triangles };
  }

  dispose(): void {
    for (const m of this.meshes) m.dispose();
    for (const a of this.archetypes) a.geometry.dispose();
    this.material.dispose();
  }

  /** Set how many instances each shape draws, then write the matrices. */
  private refresh(): void {
    this.meshes.forEach((mesh, t) => {
      mesh.count = this.outerShown ? (this.ids[t] as Uint32Array).length : (this.innerSlots[t] as number);
      mesh.visible = mesh.count > 0;
    });
    this.writeMatrices();
  }

  /** One pass over the shown instances: position on the ground x exaggeration, uniform scale. No rotation, so the baked light stays true. */
  private writeMatrices(): void {
    const { records, header } = this.data;
    const innerCount = header.counts.inner;
    const f = this.exaggeration;
    this.meshes.forEach((mesh, t) => {
      const arr = mesh.instanceMatrix.array as Float32Array;
      const ids = this.ids[t] as Uint32Array;
      const ratio = this.canopyRatios[t] as number;
      for (let slot = 0; slot < mesh.count; slot++) {
        const id = ids[slot] as number;
        const s = treeScale(records.heightM[id] as number, f, id < innerCount ? this.innerBlockKm : this.outerBlockKm, ratio);
        const o = slot * 16;
        arr[o] = s;
        arr[o + 1] = 0;
        arr[o + 2] = 0;
        arr[o + 3] = 0;
        arr[o + 4] = 0;
        arr[o + 5] = s;
        arr[o + 6] = 0;
        arr[o + 7] = 0;
        arr[o + 8] = 0;
        arr[o + 9] = 0;
        arr[o + 10] = s;
        arr[o + 11] = 0;
        arr[o + 12] = this.wx[id] as number;
        arr[o + 13] = (this.groundKm[id] as number) * f;
        arr[o + 14] = this.wz[id] as number;
        arr[o + 15] = 1;
      }
      mesh.instanceMatrix.needsUpdate = true;
    });
  }
}
