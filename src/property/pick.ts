/**
 * Picking one of ~90,000 instanced building boxes without raycasting them (issue #55). The scene raycasts the terrain to a ground
 * point; this finds the building there through a uniform grid over the building centres: first one whose rectangle contains the
 * point (the smallest, when several do), else the nearest centre within a radius. Positions are grid pixels of the inner grid,
 * as in `BuildingRecords`. Pure.
 */

import type { BuildingRecords } from '../scene/buildingData';

export interface BuildingIndex {
  cell: number;
  cols: number;
  rows: number;
  /** Start of each cell's run in `items` (length cols x rows + 1). */
  start: Uint32Array;
  items: Uint32Array;
  records: BuildingRecords;
  /** Metres per grid pixel, to turn the footprint into pixels. */
  mPerPx: number;
}

export function buildIndex(records: BuildingRecords, mPerPx: number, cell = 16): BuildingIndex {
  let maxX = 1,
    maxY = 1;
  for (let i = 0; i < records.count; i++) {
    maxX = Math.max(maxX, records.x[i] as number);
    maxY = Math.max(maxY, records.y[i] as number);
  }
  const cols = Math.ceil((maxX + 1) / cell);
  const rows = Math.ceil((maxY + 1) / cell);
  const cellOf = (i: number) => Math.min(rows - 1, Math.max(0, Math.floor((records.y[i] as number) / cell))) * cols + Math.min(cols - 1, Math.max(0, Math.floor((records.x[i] as number) / cell)));
  const counts = new Uint32Array(cols * rows + 1);
  for (let i = 0; i < records.count; i++) {
    const c = cellOf(i) + 1;
    counts[c] = (counts[c] as number) + 1;
  }
  for (let k = 1; k < counts.length; k++) counts[k] = (counts[k] as number) + (counts[k - 1] as number);
  const start = counts.slice();
  const fill = counts.slice();
  const items = new Uint32Array(records.count);
  for (let i = 0; i < records.count; i++) {
    const c = cellOf(i);
    items[fill[c] as number] = i;
    fill[c] = (fill[c] as number) + 1;
  }
  return { cell, cols, rows, start, items, records, mPerPx };
}

/** Does building `i`'s rectangle contain grid point (x, y)? `padPx` grows it a little. */
export function containsPoint(r: BuildingRecords, i: number, x: number, y: number, mPerPx: number, padPx = 0): boolean {
  const a = ((r.angleDeg[i] as number) * Math.PI) / 180;
  const dx = x - (r.x[i] as number);
  const dy = y - (r.y[i] as number);
  const u = dx * Math.cos(a) + dy * Math.sin(a);
  const v = -dx * Math.sin(a) + dy * Math.cos(a);
  return Math.abs(u) <= (r.widthM[i] as number) / 2 / mPerPx + padPx && Math.abs(v) <= (r.depthM[i] as number) / 2 / mPerPx + padPx;
}

/** The building at grid point (x, y), or -1: a containing rectangle first (smallest wins), else the nearest centre within `radiusPx`. */
export function pickBuilding(ix: BuildingIndex, x: number, y: number, radiusPx: number): number {
  const r = ix.records;
  const reach = Math.max(radiusPx, 6);
  const c0 = Math.max(0, Math.floor((x - reach) / ix.cell));
  const c1 = Math.min(ix.cols - 1, Math.floor((x + reach) / ix.cell));
  const r0 = Math.max(0, Math.floor((y - reach) / ix.cell));
  const r1 = Math.min(ix.rows - 1, Math.floor((y + reach) / ix.cell));
  let inside = -1;
  let insideArea = Infinity;
  let near = -1;
  let nearD = radiusPx * radiusPx;
  for (let row = r0; row <= r1; row++) {
    for (let col = c0; col <= c1; col++) {
      const k = row * ix.cols + col;
      for (let j = ix.start[k] as number; j < (ix.start[k + 1] as number); j++) {
        const i = ix.items[j] as number;
        if (containsPoint(r, i, x, y, ix.mPerPx, 0.3)) {
          const area = (r.widthM[i] as number) * (r.depthM[i] as number);
          if (area < insideArea) {
            inside = i;
            insideArea = area;
          }
        }
        const d = ((r.x[i] as number) - x) ** 2 + ((r.y[i] as number) - y) ** 2;
        if (d <= nearD) {
          nearD = d;
          near = i;
        }
      }
    }
  }
  return inside >= 0 ? inside : near;
}

/**
 * A ray in grid units: at parameter t it is at grid point (x0 + dx t, y0 + dy t) and world height y0Km + dyKm t. `tGround` is
 * where it meets the terrain.
 */
export interface GridRay {
  x0: number;
  y0: number;
  y0Km: number;
  dx: number;
  dy: number;
  dyKm: number;
  tGround: number;
}

/**
 * The first building box the ray enters before it reaches the ground: walk its ground track back from the ground point for at most
 * `reachPx` grid pixels, in half-pixel steps from the camera side, and take the first sample that lies inside a building's
 * rectangle and below its roof. `groundKm(i)` and `topKm(i)` give building i's base and roof heights in world km. -1 for none
 * (the caller then uses the ground-point rule, `pickBuilding`).
 */
export function pickAlongRay(ix: BuildingIndex, ray: GridRay, groundKm: (i: number) => number, topKm: (i: number) => number, reachPx = 300): number {
  const flat = Math.hypot(ray.dx, ray.dy);
  if (!(flat > 1e-9)) return -1;
  const step = 0.5 / flat;
  const t0 = Math.max(0, ray.tGround - reachPx / flat);
  const r = ix.records;
  for (let t = t0; t <= ray.tGround + step; t += step) {
    const x = ray.x0 + ray.dx * t;
    const y = ray.y0 + ray.dy * t;
    const h = ray.y0Km + ray.dyKm * t;
    const col = Math.floor(x / ix.cell);
    const row = Math.floor(y / ix.cell);
    let best = -1;
    for (let rr = row - 1; rr <= row + 1; rr++) {
      if (rr < 0 || rr >= ix.rows) continue;
      for (let cc = col - 1; cc <= col + 1; cc++) {
        if (cc < 0 || cc >= ix.cols) continue;
        const k = rr * ix.cols + cc;
        for (let j = ix.start[k] as number; j < (ix.start[k + 1] as number); j++) {
          const i = ix.items[j] as number;
          if (h > topKm(i) || h < groundKm(i) - 0.002) continue;
          if (!containsPoint(r, i, x, y, ix.mPerPx)) continue;
          if (best < 0 || (r.widthM[i] as number) * (r.depthM[i] as number) < (r.widthM[best] as number) * (r.depthM[best] as number)) best = i;
        }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}
