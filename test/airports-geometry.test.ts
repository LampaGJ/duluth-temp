import { describe, expect, it } from 'vitest';
import { meshSurfaceM } from '../src/scene/lines';
import { APRON_LIFT_M, KIND_APRON, KIND_SHOULDER, RUNWAY_LIFT_M, buildGround, clipConvex, polygonArea, rectFrame, upperProfile } from '../src/scene/airportGeometry';
import type { AirportsJson } from '../src/scene/airportData';

// The pure geometry of the airport layer: aprons cut to the drawn terrain's triangles so they lie on it, runways on a profile that is
// smooth along their length and never under the ground, taxiways draped. Loops count offenders and assert once.

describe('clipping a polygon to a convex window', () => {
  it('keeps the overlap of a square and a triangle', () => {
    const square: [number, number][] = [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ];
    const tri: [number, number][] = [
      [0, 0],
      [2, 0],
      [0, 2],
    ];
    expect(polygonArea(clipConvex(square, tri))).toBeCloseTo(2);
    expect(polygonArea(clipConvex(tri, square))).toBeCloseTo(2);
  });
  it('gives nothing for polygons apart, whichever way the window turns', () => {
    const a: [number, number][] = [
      [0, 0],
      [1, 0],
      [1, 1],
    ];
    expect(
      clipConvex(a, [
        [5, 5],
        [6, 5],
        [6, 6],
      ]).length,
    ).toBe(0);
    expect(
      clipConvex(
        [
          [0, 0],
          [4, 0],
          [4, 4],
          [0, 4],
        ],
        [
          [1, 1],
          [1, 2],
          [2, 2],
          [2, 1],
        ],
      ).length,
    ).toBe(4);
  });
});

describe('the runway profile', () => {
  it('is never under a ground sample and is smoother than the ground', () => {
    const g = Array.from({ length: 200 }, (_, i) => 400 + 0.01 * i + (i % 17 === 0 ? 3 : 0) - (i % 23 === 0 ? 2 : 0));
    const p = upperProfile(g, 10, 240);
    let under = 0;
    for (let i = 0; i < g.length; i++) if ((p[i] as number) < (g[i] as number) - 1e-9) under++;
    expect(under).toBe(0);
    const rough = (a: number[]) => a.slice(1).reduce((s, v, i) => s + Math.abs(v - (a[i] as number)), 0);
    expect(rough(p)).toBeLessThan(rough(g) / 3);
  });
});

describe('the frame of a footprint', () => {
  it('finds the long axis, the length and the depth of a turned rectangle', () => {
    const c = Math.cos(0.3);
    const s = Math.sin(0.3);
    const corners: [number, number][] = [
      [-50, -20],
      [50, -20],
      [50, 20],
      [-50, 20],
    ];
    const pts = corners.map(([x, y]): [number, number] => [x * c - y * s + 7, x * s + y * c - 3]);
    const f = rectFrame(pts);
    expect(f.length).toBeCloseTo(100);
    expect(f.depth).toBeCloseTo(40);
    expect(Math.abs(f.ux * c + f.uy * s)).toBeCloseTo(1);
    expect(f.cx).toBeCloseTo(7);
    expect(f.cy).toBeCloseTo(-3);
  });
});

describe('the ground geometry', () => {
  // A 40 x 40 pixel grid of rolling ground with a bump, step 2, 50 m pixels; the water far below.
  const W = 40;
  const H = 40;
  const heights = new Float32Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) heights[j * W + i] = 400 + 6 * Math.sin(i / 5) + 4 * Math.cos(j / 7) + (i === 20 && j === 20 ? 9 : 0);
  const kmPerPx = 0.05;
  const mesh = { width: W, height: H, step: 2, kmPerPx };
  const q = 64;
  const data = {
    runways: [{ airport: 'KDLH', way: 1, ref: '09/27', surface: 'asphalt', widthM: 45, ends: [9, 27], points: [5 * q, 20 * q, 35 * q, 20 * q] }],
    taxiways: [{ airport: 'KDLH', way: 2, widthM: 23, points: [10 * q, 10 * q, 20 * q, 12 * q, 30 * q, 10 * q] }],
    aprons: [{ airport: 'KDLH', way: 3, ring: [8 * q, 25 * q, 18 * q, 25 * q, 18 * q, 33 * q, 12 * q, 30 * q, 8 * q, 33 * q] }],
  } as unknown as AirportsJson;
  const out = buildGround(data, mesh, heights, 100);
  const groundM = (x: number, z: number) => meshSurfaceM(heights, W, H, 2, x / kmPerPx + W / 2, z / kmPerPx + H / 2);

  it('lays every apron vertex on the drawn surface, lifted by the apron lift', () => {
    let off = 0;
    let n = 0;
    for (let v = 0; v < out.kind.length; v++) {
      if (out.kind[v] !== KIND_APRON) continue;
      n++;
      const x = out.position[3 * v] as number;
      const y = out.position[3 * v + 1] as number;
      const z = out.position[3 * v + 2] as number;
      if (Math.abs(y * 1000 - (groundM(x, z) + APRON_LIFT_M)) > 0.01) off++;
    }
    expect(n).toBeGreaterThan(10);
    expect(off).toBe(0);
  });

  it('covers the apron area exactly once', () => {
    let area = 0;
    for (let t = 0; t < out.index.length; t += 3) {
      const v = [out.index[t], out.index[t + 1], out.index[t + 2]] as number[];
      if (out.kind[v[0] as number] !== KIND_APRON) continue;
      const p = v.map((k) => [out.position[3 * k] as number, out.position[3 * k + 2] as number]) as [number, number][];
      area += Math.abs(polygonArea(p));
    }
    // The ring in pixels: a 10 x 8 rectangle less the notch triangle (base 10, height 3), 80 - 15 = 65 px2.
    expect(area / (kmPerPx * kmPerPx)).toBeCloseTo(65, 3);
  });

  it('keeps every runway vertex above the ground under it, with its lift', () => {
    let under = 0;
    let n = 0;
    for (let v = 0; v < out.kind.length; v++) {
      const k = out.kind[v] as number;
      if (k < 2 || k === KIND_SHOULDER) continue;
      n++;
      const x = out.position[3 * v] as number;
      const y = out.position[3 * v + 1] as number;
      const z = out.position[3 * v + 2] as number;
      if (y * 1000 < groundM(x, z) + RUNWAY_LIFT_M - 1e-3) under++;
    }
    expect(n).toBeGreaterThan(8);
    expect(under).toBe(0);
  });

  it('builds indices that all point at real vertices', () => {
    const count = out.kind.length;
    let bad = 0;
    for (const i of out.index) if (i >= count) bad++;
    expect(bad).toBe(0);
    expect(out.index.length % 3).toBe(0);
  });
});
