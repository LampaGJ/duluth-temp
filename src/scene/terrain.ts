/**
 * Terrain loading and mesh construction. The baked file is a Terrarium PNG
 * (elevation metres = R*256 + G + B/256 - 32768) with a JSON sidecar.
 */

import { BufferAttribute, BufferGeometry } from 'three';
import { z } from 'zod';
import { createTerrainFrame, type TerrainFrame, type TerrainMeta } from '../geo';
import { chooseStep, gridIndices } from './grid';
import { GridSchema } from './gridSchema';

/**
 * The sidecar of a baked terrain PNG, parsed at the boundary. Unknown keys (tile hashes and so on) are dropped.
 *
 * @displayName Baked inner elevation sidecar
 * @strategicPurpose Every other baked file (photo, canopy, areas, lines, buildings, airports) is cut to this elevation grid, so the page and every bake read the grid from one parse and a sidecar with a wrong or missing field stops the load.
 * @tacticalObjective Reads `public/terrain/duluth.json`: the grid identity, the geographic bounds, the water level, the Terrarium encoding, the elevation range and the attribution; drops tile hashes and other keys.
 */
export const TerrainJsonSchema = GridSchema.extend({
  bounds: z.object({ west: z.number(), east: z.number(), south: z.number(), north: z.number() }),
  waterLevelM: z.number().nullable(),
  encoding: z.literal('terrarium'),
  minElevM: z.number(),
  maxElevM: z.number(),
  attribution: z.string(),
  source: z.string(),
});

/**
 * The outer pair adds the disc radius, in widths of the inner map (set once, in scripts/build-terrain.mjs),
 * and the record of the despike step that removed stray pits and spikes from the source tiles.
 *
 * @displayName Baked outer elevation sidecar
 * @strategicPurpose The wide terrain disc around the inner map is read through the same grid identity as the inner map, so its sidecar extends the inner one and adds only what the outer pair needs: the disc size and the record of the despike step.
 * @tacticalObjective Reads `public/terrain/duluth-outer.json`: everything the inner sidecar carries, plus `discRadiusInnerWidths` and the `despike` window, threshold and replaced count.
 */
export const OuterTerrainJsonSchema = TerrainJsonSchema.extend({
  discRadiusInnerWidths: z.number().positive(),
  despike: z.object({ window: z.int().positive(), thresholdM: z.number().positive(), replaced: z.int().min(0) }),
});

/** The sidecar as parsed: derived from the schema, with no second declaration beside it. */
export type TerrainJson = z.infer<typeof TerrainJsonSchema>;
export type OuterTerrainJson = z.infer<typeof OuterTerrainJsonSchema>;

/**
 * src/geo.ts keeps its own structural `TerrainMeta` for the projection. That file cannot change yet: the committed bakes record its
 * sha256 (`code` in public/terrain/*.json) and test/*-asset.test.ts compare it. Until the bakes are re-run and the interface is
 * deleted, these lines stop compiling if the parsed sidecar stops fitting it, in either direction, so the two cannot drift.
 */
type TerrainMetaKeys = keyof TerrainMeta;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export const terrainJsonMatchesGeo: Same<Pick<TerrainJson, TerrainMetaKeys>, TerrainMeta> = true;

export interface TerrainData {
  meta: TerrainJson;
  /** Metres, row-major, row 0 is the north edge; already clamped up to the water level. */
  heights: Float32Array;
  frame: TerrainFrame;
  /** Lowest and highest height after clamping, metres. */
  minElevM: number;
  maxElevM: number;
}

export const MAX_VERTICES = 300_000;
/** The skirt reaches this far below the lowest terrain point, km. */
export const SKIRT_DEPTH_KM = 0.15;

export function assetUrl(path: string): string {
  return `${import.meta.env.BASE_URL}${path}`;
}

/** Decode Terrarium RGBA pixels into heights (metres), clamping up to the water level. */
export function decodeTerrarium(rgba: Uint8ClampedArray, width: number, height: number, waterLevelM: number | null): Float32Array {
  const out = new Float32Array(width * height);
  for (let p = 0; p < width * height; p++) {
    const o = p * 4;
    let e = (rgba[o] as number) * 256 + (rgba[o + 1] as number) + (rgba[o + 2] as number) / 256 - 32768;
    if (waterLevelM !== null && e < waterLevelM) e = waterLevelM;
    out[p] = e;
  }
  return out;
}

/**
 * Fetch `terrain/<name>.json` and `terrain/<name>.png`, parse the metadata with `schema` and decode
 * the PNG into heights (metres, clamped up to the water level).
 */
export async function loadBakedGrid<M extends TerrainMeta & { width: number; height: number }>(
  name: string,
  schema: z.ZodType<M>,
): Promise<{ meta: M; heights: Float32Array; minElevM: number; maxElevM: number }> {
  const metaRes = await fetch(assetUrl(`terrain/${name}.json`));
  if (!metaRes.ok) throw new Error(`terrain metadata: HTTP ${metaRes.status}`);
  const parsed = schema.safeParse(await metaRes.json());
  if (!parsed.success) throw new Error(`terrain metadata ${name}.json is not valid: ${z.prettifyError(parsed.error)}`);
  const meta = parsed.data;

  const pngRes = await fetch(assetUrl(`terrain/${name}.png`));
  if (!pngRes.ok) throw new Error(`terrain image: HTTP ${pngRes.status}`);
  const blob = await pngRes.blob();
  // No colour conversion and no premultiplication: the pixels are elevation data.
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  if (bitmap.width !== meta.width || bitmap.height !== meta.height) {
    throw new Error(`terrain image is ${bitmap.width}x${bitmap.height}, metadata says ${meta.width}x${meta.height}`);
  }
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(meta.width, meta.height) : Object.assign(document.createElement('canvas'), { width: meta.width, height: meta.height });
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  if (!ctx) throw new Error('2D canvas is not available to decode the terrain');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const image = ctx.getImageData(0, 0, meta.width, meta.height);

  const heights = decodeTerrarium(image.data, meta.width, meta.height, meta.waterLevelM);
  let lo = Infinity;
  let hi = -Infinity;
  for (const h of heights) {
    if (h < lo) lo = h;
    if (h > hi) hi = h;
  }
  return { meta, heights, minElevM: lo, maxElevM: hi };
}

export async function loadTerrain(): Promise<TerrainData> {
  const { meta, heights, minElevM, maxElevM } = await loadBakedGrid('duluth', TerrainJsonSchema as z.ZodType<TerrainJson>);
  return { meta, heights, frame: createTerrainFrame(meta, heights), minElevM, maxElevM };
}

export interface TerrainGeometries {
  top: BufferGeometry;
  skirt: BufferGeometry;
  step: number;
  vertexCount: number;
}

/**
 * The top surface (indexed grid, y = height in km, UVs over the whole texture)
 * and the four-sided skirt that closes the block underneath.
 */
export function buildTerrainGeometries(t: TerrainData): TerrainGeometries {
  const { width, height } = t.meta;
  const step = chooseStep(width, height, MAX_VERTICES);
  const cols = gridIndices(width, step);
  const rows = gridIndices(height, step);
  const nc = cols.length;
  const nr = rows.length;

  const pos = new Float32Array(nc * nr * 3);
  const uv = new Float32Array(nc * nr * 2);
  for (let r = 0; r < nr; r++) {
    const j = rows[r] as number;
    for (let c = 0; c < nc; c++) {
      const i = cols[c] as number;
      const w = t.frame.sampleToWorld(i, j);
      const k = r * nc + c;
      pos[k * 3] = w.x;
      pos[k * 3 + 1] = (t.heights[j * width + i] as number) / 1000;
      pos[k * 3 + 2] = w.z;
      // The canvas texture is flipped on upload, so v runs from the bottom (south) edge.
      uv[k * 2] = (i + 0.5) / width;
      uv[k * 2 + 1] = 1 - (j + 0.5) / height;
    }
  }
  const index = new Uint32Array((nc - 1) * (nr - 1) * 6);
  let n = 0;
  for (let r = 0; r < nr - 1; r++) {
    for (let c = 0; c < nc - 1; c++) {
      const a = r * nc + c; // NW
      const b = (r + 1) * nc + c; // SW
      const d = r * nc + c + 1; // NE
      const e = (r + 1) * nc + c + 1; // SE
      index[n++] = a;
      index[n++] = b;
      index[n++] = d;
      index[n++] = d;
      index[n++] = b;
      index[n++] = e;
    }
  }
  const top = new BufferGeometry();
  top.setAttribute('position', new BufferAttribute(pos, 3));
  top.setAttribute('uv', new BufferAttribute(uv, 2));
  top.setIndex(new BufferAttribute(index, 1));
  top.computeBoundingSphere();
  top.computeBoundingBox();

  // Skirt: a strip down each edge, from the surface to the floor.
  const floorY = t.minElevM / 1000 - SKIRT_DEPTH_KM;
  const edges: number[][] = [
    Array.from({ length: nc }, (_, c) => c), // north row
    Array.from({ length: nc }, (_, c) => (nr - 1) * nc + c), // south row
    Array.from({ length: nr }, (_, r) => r * nc), // west column
    Array.from({ length: nr }, (_, r) => r * nc + nc - 1), // east column
  ];
  const skirtPos: number[] = [];
  const skirtUv: number[] = [];
  const skirtIdx: number[] = [];
  for (const edge of edges) {
    const base = skirtPos.length / 3;
    for (const k of edge) {
      skirtPos.push(pos[k * 3] as number, pos[k * 3 + 1] as number, pos[k * 3 + 2] as number);
      skirtPos.push(pos[k * 3] as number, floorY, pos[k * 3 + 2] as number);
      // Top and bottom share the edge vertex's texture coordinates, so a textured wall takes the edge colour all the way down.
      skirtUv.push(uv[k * 2] as number, uv[k * 2 + 1] as number, uv[k * 2] as number, uv[k * 2 + 1] as number);
    }
    for (let s = 0; s < edge.length - 1; s++) {
      const t0 = base + s * 2;
      skirtIdx.push(t0, t0 + 1, t0 + 2, t0 + 2, t0 + 1, t0 + 3);
    }
  }
  const skirt = new BufferGeometry();
  skirt.setAttribute('position', new BufferAttribute(new Float32Array(skirtPos), 3));
  skirt.setAttribute('uv', new BufferAttribute(new Float32Array(skirtUv), 2));
  skirt.setIndex(skirtIdx);
  skirt.computeBoundingSphere();

  return { top, skirt, step, vertexCount: nc * nr };
}
