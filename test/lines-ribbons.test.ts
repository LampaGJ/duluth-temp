import { describe, expect, it } from 'vitest';
import {
  HALF_KM,
  KIND_RAIL,
  RibbonSink,
  clearanceForLengthM,
  dedupeLines,
  densifyOnMesh,
  genericDeckProfile,
  makeDeckIndex,
  meshSurfaceM,
  pierStations,
  polylineFrom,
  quantaToWorld,
  runs,
  sampleLine,
  type LineSamples,
} from '../src/scene/lines';

const K = 0.05; // km per pixel in these tests

/** A straight line in world km from (x0, z0) to (x1, z1), sampled every `stepKm`. */
function straight(x0: number, z0: number, x1: number, z1: number, stepKm = 0.02) {
  const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / stepKm));
  const x: number[] = [];
  const z: number[] = [];
  for (let i = 0; i <= n; i++) {
    x.push(x0 + ((x1 - x0) * i) / n);
    z.push(z0 + ((z1 - z0) * i) / n);
  }
  return polylineFrom(x, z);
}

const line = (kind: number, priority: number, ref: string | null, p: ReturnType<typeof straight>): LineSamples => sampleLine(p, kind, priority, ref);

describe('world coordinates', () => {
  it('maps quantised grid pixels to km about the grid centre', () => {
    const w = quantaToWorld([0, 0, 8 * 10, 8 * 4], 20, 8, K);
    expect(w.x).toEqual([-0.5, 0]);
    expect(w.z).toEqual([-0.2, 0]);
  });
});

describe('meshSurfaceM', () => {
  // 3 x 3 samples, step 2 (one cell): only the four corners count.
  const hs = new Float32Array([0, 0, 10, 0, 0, 0, 20, 0, 40]);
  it('equals the drawn triangle, not a bilinear blend', () => {
    // Corners at grid coords (c = u - 0.5): NW(0,0)=0, NE(2,0)=10, SW(0,2)=20, SE(2,2)=40. Centre lies on the SW-NE diagonal.
    expect(meshSurfaceM(hs, 3, 3, 2, 1.5, 1.5)).toBeCloseTo(15, 6); // (10 + 20) / 2 on the diagonal
    expect(meshSurfaceM(hs, 3, 3, 2, 0.5, 0.5)).toBeCloseTo(0, 6);
    expect(meshSurfaceM(hs, 3, 3, 2, 2.5, 2.5)).toBeCloseTo(40, 6);
    // Upper-left triangle (NW, SW, NE): a point a quarter in from NW.
    expect(meshSurfaceM(hs, 3, 3, 2, 1.0, 1.0)).toBeCloseTo(0.25 * 10 + 0.25 * 20, 6);
  });
});

describe('densifyOnMesh', () => {
  it('breaks a line at every mesh row, column and diagonal it crosses, keeps the ends and gives a rising distance', () => {
    const mesh = { width: 41, height: 41, step: 2, kmPerPx: K };
    const p = densifyOnMesh({ x: [-0.5, 0.43], z: [-0.31, 0.27] }, mesh);
    expect(p.x[0]).toBe(-0.5);
    expect(p.x.at(-1)).toBe(0.43);
    expect(p.x.length).toBeGreaterThan(20);
    let bad = 0;
    for (let i = 1; i < p.d.length; i++) if (!((p.d[i] as number) > (p.d[i - 1] as number))) bad++;
    expect(bad).toBe(0);
    // Between two samples the line stays inside one triangle: the midpoint's height equals the mean of the ends' on a ramp surface.
    const w = 41;
    const hs = new Float32Array(w * w);
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) hs[j * w + i] = ((i * 7 + j * 13) % 5) * 10;
    const h = (x: number, z: number) => meshSurfaceM(hs, w, w, 2, x / K + w / 2, z / K + w / 2);
    let off = 0;
    for (let i = 1; i < p.x.length; i++) {
      const mx = ((p.x[i] as number) + (p.x[i - 1] as number)) / 2;
      const mz = ((p.z[i] as number) + (p.z[i - 1] as number)) / 2;
      const mean = (h(p.x[i] as number, p.z[i] as number) + h(p.x[i - 1] as number, p.z[i - 1] as number)) / 2;
      if (!(Math.abs(h(mx, mz) - mean) < 1e-6)) off++;
    }
    expect(off).toBe(0);
  });
});

describe('dedupeLines', () => {
  it('drops the lower-class copy of a shared stretch and keeps the rest of it', () => {
    const us = line(1, 1, 'US 2', straight(0, 0, 2, 0));
    const shared = line(1, 2, 'US 53', straight(1, 0.003, 3, 0.003));
    dedupeLines([shared, us]);
    expect(us.keep.every(Boolean)).toBe(true);
    const keptAt = (x: number) => shared.keep[shared.x.findIndex((v) => Math.abs(v - x) < 0.011)];
    expect(keptAt(1.5)).toBe(false);
    expect(keptAt(2.5)).toBe(true);
  });

  it('never drops the higher class, whatever the input order', () => {
    const state = line(2, 0, 'MN 194', straight(0, 0, 2, 0));
    const inter = line(0, 5, 'I-35', straight(0, 0.002, 2, 0.002));
    dedupeLines([state, inter]);
    expect(inter.keep.every(Boolean)).toBe(true);
    expect(state.keep.filter(Boolean).length).toBe(0);
  });

  it('merges two close carriageways of one road into one wider ribbon between them', () => {
    const a = line(0, 0, 'I-35', straight(0, 0, 2, 0));
    const b = line(0, 1, 'I-35', straight(2, 0.02, 0, 0.02)); // the other direction, 20 m away
    dedupeLines([a, b]);
    expect(b.keep.filter(Boolean).length).toBe(0);
    const mid = a.x.findIndex((v) => Math.abs(v - 1) < 0.011);
    expect(a.half[mid]).toBeGreaterThan((HALF_KM[0] as number) + 0.0095);
    expect((a.z[mid] as number) + (a.oz[mid] as number)).toBeCloseTo(0.01, 3);
  });

  it('keeps both carriageways when they are apart', () => {
    const a = line(0, 0, 'I-35', straight(0, 0, 2, 0));
    const b = line(0, 1, 'I-35', straight(0, 0.15, 2, 0.15));
    dedupeLines([a, b]);
    expect(a.keep.every(Boolean) && b.keep.every(Boolean)).toBe(true);
  });

  it('does not drop a road that crosses another', () => {
    const a = line(0, 0, 'I-35', straight(0, 0, 2, 0));
    const b = line(2, 1, 'MN 61', straight(1, -1, 1, 1));
    dedupeLines([a, b]);
    expect(b.keep.every(Boolean)).toBe(true);
  });

  it('thins parallel yard tracks to one ribbon width apart', () => {
    const tracks = [0, 0.005, 0.01, 0.015, 0.02, 0.025].map((z, i) => line(KIND_RAIL, i, null, straight(0, z, 1, z)));
    dedupeLines(tracks);
    const kept = tracks.filter((t) => t.keep.some(Boolean)).length;
    expect(kept).toBe(2);
  });
});

describe('runs', () => {
  it('returns the kept stretches, reaching one sample into each dropped neighbour so nothing gaps', () => {
    expect(runs([true, true, false, false, true, true, true])).toEqual([
      [0, 2],
      [3, 6],
    ]);
    expect(runs([false, true, false])).toEqual([[0, 2]]);
    expect(runs([false, false])).toEqual([]);
  });
});

describe('the bridge takes over', () => {
  const deck = { kind: 'road' as const, x: [0.5, 1, 1.5], z: [0, 0, 0], clearM: [0, 8, 0] };
  const idx = makeDeckIndex([deck], 0.075);
  it('covers a road ribbon running alongside a raised deck', () => {
    expect(idx.covered(1, 0.01, 1, 0, 'road')).toBe(true);
  });
  it('does not cover a ribbon beyond the end of the deck, even within reach of a raised sample', () => {
    const d2 = { kind: 'rail' as const, x: [0, 0.1, 0.28, 0.3], z: [0, 0, 0, 0], clearM: [0, 6, 6, 1] };
    const i2 = makeDeckIndex([d2], 0.075);
    expect(i2.covered(0.33, 0, 1, 0, 'rail')).toBe(false);
    expect(i2.covered(0.15, 0, 1, 0, 'rail')).toBe(true);
  });
  it('does not cover it where the deck is still low (near the abutment), across it, or for the other kind', () => {
    expect(idx.covered(0.52, 0, 1, 0, 'road')).toBe(false);
    expect(idx.covered(1, 0.01, 0, 1, 'road')).toBe(false);
    expect(idx.covered(1, 0.01, 1, 0, 'rail')).toBe(false);
    expect(idx.covered(1, 0.2, 1, 0, 'road')).toBe(false);
  });
});

describe('RibbonSink', () => {
  it('builds a strip: two vertices a sample, the class width, each vertex at its ground plus the lift, distance rising', () => {
    const p = straight(0, 0, 1, 0.3, 0.05);
    const ground = (x: number, z: number) => 0.2 + 0.05 * Math.sin(x * 7) + 0.03 * z;
    const lift = 0.002;
    const sink = new RibbonSink();
    const half = p.x.map(() => HALF_KM[1] as number);
    sink.add(p, half, (_i, x, z) => ground(x, z) + lift, 1, 0);
    const r = sink.finish();
    const n = p.x.length;
    expect(r.positions.length).toBe(n * 2 * 3);
    expect(r.index.length).toBe((n - 1) * 6);
    let offGround = 0;
    let badWidth = 0;
    let badDist = 0;
    for (let i = 0; i < n; i++) {
      for (let s = 0; s < 2; s++) {
        const k = i * 2 + s;
        const x = r.positions[k * 3] as number;
        const y = r.positions[k * 3 + 1] as number;
        const z = r.positions[k * 3 + 2] as number;
        if (!(Math.abs(y - ground(x, z) - lift) < 1e-6)) offGround++;
      }
      const w = Math.hypot((r.positions[i * 6] as number) - (r.positions[i * 6 + 3] as number), (r.positions[i * 6 + 2] as number) - (r.positions[i * 6 + 5] as number));
      if (!(Math.abs(w - 2 * (HALF_KM[1] as number)) < 1e-6)) badWidth++;
      if (i > 0 && !((r.dist[i * 2] as number) > (r.dist[i * 2 - 2] as number))) badDist++;
    }
    expect([offGround, badWidth, badDist]).toEqual([0, 0, 0]);
    expect(r.kind[0]).toBe(1);
    expect(r.across[0]).toBe(-1);
    expect(r.across[1]).toBe(1);
  });
});

describe('generic bridges', () => {
  it('clearance grows with length: low for short spans, 12 m for long causeways', () => {
    expect(clearanceForLengthM(0.15)).toBeLessThan(4);
    expect(clearanceForLengthM(0.5)).toBeGreaterThan(clearanceForLengthM(0.2));
    expect(clearanceForLengthM(3)).toBe(12);
  });

  it('the deck profile ends at ground level, reaches the clearance mid-span, and never goes below the ground or water', () => {
    const n = 61;
    const d = Array.from({ length: n }, (_, i) => (0.8 * i) / (n - 1));
    // Banks at 190 m and 186 m, water at 183.5 m between them.
    const ground = d.map((s) => (s < 0.05 ? 190 : s > 0.75 ? 186 : 183.5));
    const lift = 0.5;
    const deck = genericDeckProfile(d, ground, lift);
    expect(deck[0]).toBeCloseTo(190 + lift, 6);
    expect(deck[n - 1]).toBeCloseTo(186 + lift, 6);
    let below = 0;
    for (let i = 0; i < n; i++) if (!((deck[i] as number) >= (ground[i] as number) + lift - 1e-9)) below++;
    expect(below).toBe(0);
    const mid = deck[(n - 1) / 2] as number;
    expect(mid - 183.5).toBeGreaterThanOrEqual(clearanceForLengthM(0.8));
  });

  it('places piers at a regular spacing, inside the span, only where the deck stands clear of the ground', () => {
    const d = Array.from({ length: 41 }, (_, i) => (0.4 * i) / 40);
    const clear = d.map((s) => (s < 0.06 || s > 0.34 ? 1 : 6));
    const piers = pierStations(d, clear, 0.045);
    expect(piers.length).toBeGreaterThan(3);
    const gaps = piers.slice(1).map((p, i) => p - (piers[i] as number));
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(1e-9);
    expect(piers.every((p) => p > 0.06 && p < 0.34)).toBe(true);
  });
});
