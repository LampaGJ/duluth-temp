/**
 * The outer disc: a wider, coarser terrain (zoom 9) around the inner map, fading to nothing at a
 * soft rim. Everything here is pure except `loadOuterTerrain`; the three.js mesh is built by
 * `buildOuterGeometry` and added to the scene by `MapScene.setOuterTerrain`.
 *
 * The outer mesh uses the inner frame's lon/lat to world conversion, so the two meshes line up.
 */

import { BufferAttribute, BufferGeometry } from 'three';
import { globalPxToLonLat, lonLatToGlobalPx, type TerrainFrame, type TerrainMeta } from '../geo';
import { chooseStep, gridIndices } from './grid';
import { loadBakedGrid, OuterTerrainJsonSchema, type OuterTerrainJson } from './terrain';

/** Opacity is 1 out to this fraction of the radius, then falls linearly to 0 at the radius. */
export const RIM_START_FRACTION = 0.9;
/** Vertex budget of the outer mesh before triangles outside the disc and inside the inner mesh are dropped. */
export const OUTER_MAX_VERTICES = 120_000;
/** Outer triangles stay until all three vertices are this far inside the inner mesh edge, km: the overlap that closes the seam. */
export const OVERLAP_KM = 0.6;
/** Inside the overlap the outer surface sits this far below the lowest nearby inner surface, km, so the inner mesh wins. */
export const SINK_KM = 0.003;
/** The sink and the drop to the local minimum build up over this depth inside the inner edge, km; at the edge itself the surfaces meet. */
export const SINK_RAMP_KM = 0.15;
/** How far around a vertex the lowest inner height is searched, km, and the spacing of the search. */
export const LOCAL_MIN_RADIUS_KM = 0.5;
export const LOCAL_MIN_STEP_KM = 0.125;
/** Outside the inner mesh the outer surface blends from the inner edge height back to its own height over this distance, km. */
export const SEAM_BLEND_KM = 1.5;

export interface OuterTerrainData {
  meta: OuterTerrainJson;
  /** Metres, row-major, row 0 is the north edge; already clamped up to the water level. */
  heights: Float32Array;
  minElevM: number;
  maxElevM: number;
  /** Disc radius in world km. */
  radiusKm: number;
}

/** Opacity 0..1 of the disc at `distanceKm` from its centre: 1 out to 0.9 R, linear to 0 at R, 0 beyond. */
export function rimAlpha(distanceKm: number, radiusKm: number): number {
  if (!(radiusKm > 0)) return 0;
  const start = RIM_START_FRACTION * radiusKm;
  if (distanceKm <= start) return 1;
  if (distanceKm >= radiusKm) return 0;
  return (radiusKm - distanceKm) / (radiusKm - start);
}

/** Disc radius in world km: `widths` map widths. The disc is centred on the inner map, the world origin. */
export function discRadiusKm(frame: TerrainFrame, widths: number): number {
  return widths * frame.widthKm;
}

/** Ground size of one pixel of a grid at `zoom`, km, in the inner frame's world scale. */
export function pixelSizeKm(frame: TerrainFrame, zoom: number): number {
  return frame.kmPerPx * 2 ** (frame.meta.zoom - zoom);
}

/** World position of sample (col, row) of another grid, through the inner frame's lon/lat conversion. */
export function outerSampleToWorld(
  frame: TerrainFrame,
  grid: Pick<TerrainMeta, 'zoom' | 'originPx'>,
  col: number,
  row: number,
): { x: number; z: number } {
  const ll = globalPxToLonLat(grid.originPx.x + col + 0.5, grid.originPx.y + row + 0.5, grid.zoom);
  return frame.lonLatToWorld(ll.lon, ll.lat);
}

/** True when the grid's pixels reach all four corners of the square that bounds the disc. */
export function outerCoversDisc(
  frame: TerrainFrame,
  grid: Pick<TerrainMeta, 'zoom' | 'originPx' | 'width' | 'height'>,
  radiusKm: number,
): boolean {
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const ll = frame.worldToLonLat(sx * radiusKm, sz * radiusKm);
      const p = lonLatToGlobalPx(ll.lon, ll.lat, grid.zoom);
      const u = p.x - grid.originPx.x;
      const v = p.y - grid.originPx.y;
      if (!(u >= 0 && u <= grid.width && v >= 0 && v <= grid.height)) return false;
    }
  }
  return true;
}

export interface Extent {
  hx: number;
  hz: number;
}

/** Half extents, km, of the area the inner mesh covers (its first and last sample centres). */
export function innerExtent(frame: TerrainFrame): Extent {
  return { hx: (frame.widthKm - frame.kmPerPx) / 2, hz: (frame.depthKm - frame.kmPerPx) / 2 };
}

/** Distance outside the extent (0 inside) and depth inside it (0 outside), km. */
export function seamDistances(x: number, z: number, ext: Extent): { outside: number; inside: number } {
  const ox = Math.max(Math.abs(x) - ext.hx, 0);
  const oz = Math.max(Math.abs(z) - ext.hz, 0);
  const outside = Math.hypot(ox, oz);
  if (outside > 0) return { outside, inside: 0 };
  return { outside: 0, inside: Math.min(ext.hx - Math.abs(x), ext.hz - Math.abs(z)) };
}

interface XZ {
  x: number;
  z: number;
}

/**
 * Whether an outer triangle is kept. Dropped: all three vertices are at or beyond the disc radius
 * (opacity 0 on all three, so it is invisible), or all three are at least `OVERLAP_KM` inside the
 * inner mesh (the inner mesh covers that area; the rectangle is convex, so the triangle is inside too).
 */
export function keepTriangle(tri: readonly [XZ, XZ, XZ], radiusKm: number, ext: Extent): boolean {
  if (tri.every((p) => Math.hypot(p.x, p.z) >= radiusKm)) return false;
  const deep = tri.every((p) => {
    const d = seamDistances(p.x, p.z, ext);
    return d.outside === 0 && d.inside >= OVERLAP_KM;
  });
  return !deep;
}

/**
 * Lowest inner surface height, km, within `LOCAL_MIN_RADIUS_KM` of a point (searched on a grid, clamped to the
 * inner mesh), or null when the inner frame has no heights. An outer triangle whose vertices sit at or below
 * this can never rise above the inner surface between them.
 */
export function innerLocalMinKm(frame: TerrainFrame, ext: Extent, x: number, z: number): number | null {
  let lowest: number | null = null;
  const n = Math.round(LOCAL_MIN_RADIUS_KM / LOCAL_MIN_STEP_KM);
  for (let a = -n; a <= n; a++) {
    for (let b = -n; b <= n; b++) {
      const px = Math.min(ext.hx, Math.max(-ext.hx, x + a * LOCAL_MIN_STEP_KM));
      const pz = Math.min(ext.hz, Math.max(-ext.hz, z + b * LOCAL_MIN_STEP_KM));
      const ll = frame.worldToLonLat(px, pz);
      const m = frame.elevationAt(ll.lon, ll.lat);
      if (m !== null && (lowest === null || m < lowest)) lowest = m;
    }
  }
  return lowest === null ? null : lowest / 1000;
}

/**
 * Outer surface height, km, at a vertex. `innerKm` is the inner surface height at the nearest point of the
 * inner mesh and `innerMinKm` the lowest inner height around it. Inside the inner mesh the outer surface
 * drops, over `SINK_RAMP_KM`, to `SINK_KM` below that lowest height, so it stays under the inner surface;
 * outside it blends from the inner edge height back to `outerKm` over `SEAM_BLEND_KM`. At the edge itself
 * the outer surface equals the inner one, so the seam shows no step.
 */
export function seamHeightKm(
  outerKm: number,
  innerKm: number,
  d: { outside: number; inside: number },
  innerMinKm: number = innerKm,
): number {
  if (d.inside > 0) {
    const ramp = Math.min(1, d.inside / SINK_RAMP_KM);
    const low = Math.min(innerMinKm, innerKm);
    return innerKm + (low - innerKm) * ramp - SINK_KM * ramp;
  }
  const w = Math.min(1, Math.max(0, 1 - d.outside / SEAM_BLEND_KM));
  return innerKm * w + outerKm * (1 - w);
}

export interface OuterGeometry {
  geometry: BufferGeometry;
  step: number;
  vertexCount: number;
  triangleCount: number;
}

/**
 * The outer surface: an indexed grid in world km (y = height in km), UVs over the whole texture, and
 * a 4-component `color` attribute (1, 1, 1, rim alpha) for per-vertex opacity. Only vertices used by
 * kept triangles are emitted.
 */
export function buildOuterGeometry(frame: TerrainFrame, outer: OuterTerrainData): OuterGeometry {
  const { width, height } = outer.meta;
  const step = chooseStep(width, height, OUTER_MAX_VERTICES);
  const cols = gridIndices(width, step);
  const rows = gridIndices(height, step);
  const nc = cols.length;
  const nr = rows.length;
  const R = outer.radiusKm;
  const ext = innerExtent(frame);

  // Mercator is separable: x depends only on the column, z only on the row.
  const colX = cols.map((i) => outerSampleToWorld(frame, outer.meta, i, 0).x);
  const rowZ = rows.map((j) => outerSampleToWorld(frame, outer.meta, 0, j).z);

  const remap = new Int32Array(nc * nr).fill(-1);
  const kept: number[] = [];
  const tris: number[] = [];
  const vertexXZ = (k: number): XZ => ({ x: colX[k % nc] as number, z: rowZ[Math.floor(k / nc)] as number });
  const take = (k: number) => {
    if (remap[k] === -1) {
      remap[k] = kept.length;
      kept.push(k);
    }
    tris.push(remap[k] as number);
  };
  for (let r = 0; r < nr - 1; r++) {
    for (let c = 0; c < nc - 1; c++) {
      const a = r * nc + c; // NW
      const b = (r + 1) * nc + c; // SW
      const d = r * nc + c + 1; // NE
      const e = (r + 1) * nc + c + 1; // SE
      for (const t of [[a, b, d], [d, b, e]] as const) {
        if (!keepTriangle([vertexXZ(t[0]), vertexXZ(t[1]), vertexXZ(t[2])], R, ext)) continue;
        take(t[0]);
        take(t[1]);
        take(t[2]);
      }
    }
  }

  const pos = new Float32Array(kept.length * 3);
  const uv = new Float32Array(kept.length * 2);
  const color = new Float32Array(kept.length * 4);
  kept.forEach((k, n) => {
    const i = cols[k % nc] as number;
    const j = rows[Math.floor(k / nc)] as number;
    const x = colX[k % nc] as number;
    const z = rowZ[Math.floor(k / nc)] as number;
    const outerKm = (outer.heights[j * width + i] as number) / 1000;
    const d = seamDistances(x, z, ext);
    let y = outerKm;
    if (d.inside > 0 || d.outside < SEAM_BLEND_KM) {
      // Nearest point of the inner mesh; the inner surface height there (outer height where the inner grid has none).
      const nx = Math.min(ext.hx, Math.max(-ext.hx, x));
      const nz = Math.min(ext.hz, Math.max(-ext.hz, z));
      const ll = frame.worldToLonLat(nx, nz);
      const innerM = frame.elevationAt(ll.lon, ll.lat);
      const innerKm = innerM === null ? outerKm : innerM / 1000;
      const innerMin = d.inside > 0 ? (innerLocalMinKm(frame, ext, x, z) ?? innerKm) : innerKm;
      y = seamHeightKm(outerKm, innerKm, d, innerMin);
    }
    pos[n * 3] = x;
    pos[n * 3 + 1] = y;
    pos[n * 3 + 2] = z;
    // The canvas texture is flipped on upload, so v runs from the bottom (south) edge.
    uv[n * 2] = (i + 0.5) / width;
    uv[n * 2 + 1] = 1 - (j + 0.5) / height;
    color[n * 4] = 1;
    color[n * 4 + 1] = 1;
    color[n * 4 + 2] = 1;
    color[n * 4 + 3] = rimAlpha(Math.hypot(x, z), R);
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
  geometry.setAttribute('color', new BufferAttribute(color, 4));
  geometry.setIndex(new BufferAttribute(new Uint32Array(tris), 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return { geometry, step, vertexCount: kept.length, triangleCount: tris.length / 3 };
}

/** Fetch and decode the outer pair. Throws if it is missing, invalid, or does not cover the disc. */
export async function loadOuterTerrain(frame: TerrainFrame): Promise<OuterTerrainData> {
  const grid = await loadBakedGrid('duluth-outer', OuterTerrainJsonSchema);
  const radiusKm = discRadiusKm(frame, grid.meta.discRadiusInnerWidths);
  if (!outerCoversDisc(frame, grid.meta, radiusKm)) throw new Error('the outer terrain image does not cover the disc');
  return { ...grid, radiusKm };
}
