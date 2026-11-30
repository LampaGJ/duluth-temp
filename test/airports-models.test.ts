import { describe, expect, it } from 'vitest';
import type { AirportModel } from '../src/scene/airportData';
import { buildModels, facingEdges, outwardEdge } from '../src/scene/airportModels';
import { meshSurfaceM } from '../src/scene/lines';

// The modelled airport buildings: built on their footprints, standing on the ground, as tall as their heights, each kind with its
// own parts. Loops count offenders and assert once.

const W = 40;
const H = 40;
const heights = new Float32Array(W * H);
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) heights[j * W + i] = 400 + 0.3 * i;
const k = 0.05;
const mesh = { width: W, height: H, step: 2, kmPerPx: k };
const q = 64;
// A 100 m x 40 m footprint (2 x 0.8 px at 50 m) centred on pixel (20, 20); the apron lies north of it.
const box = (cx: number, cy: number, hx: number, hy: number) => [(cx - hx) * q, (cy - hy) * q, (cx + hx) * q, (cy - hy) * q, (cx + hx) * q, (cy + hy) * q, (cx - hx) * q, (cy + hy) * q];
const model = (kind: AirportModel['kind'], heightM: number, way: number): AirportModel => ({ kind, way, name: null, heightM, ring: box(20, 20, 1, 0.4) });
// An apron outline north of the footprint.
const airside: [number, number][] = [
  [-0.1, -0.4],
  [0.1, -0.4],
  [0.1, -0.3],
  [-0.1, -0.3],
];

describe('the airport models', () => {
  const kinds: AirportModel['kind'][] = ['terminal', 'garage', 'tower', 'maintenance-hangar', 'ang-hangar', 'plant'];
  const built = kinds.map((kind, i) => ({ kind, out: buildModels([model(kind, 12, i + 1)], mesh, heights, [airside], [0.4, 0.8, 0.3]) }));

  it('gives every kind some triangles', () => {
    expect(built.filter((b) => b.out.sink.triangleCount < 10).map((b) => b.kind)).toEqual([]);
  });

  it('stands every model on the ground: its lowest vertex at or under the ground, none floating', () => {
    let floating = 0;
    for (const { out } of built) {
      const p = out.sink.positions;
      let minY = Infinity;
      for (let i = 1; i < p.length; i += 3) minY = Math.min(minY, p[i] as number);
      const ground = meshSurfaceM(heights, W, H, 2, 20, 20) / 1000;
      if (minY > ground) floating++;
    }
    expect(floating).toBe(0);
  });

  it('reaches about the stated height above the base, and the tower its own', () => {
    let wrong = 0;
    for (const { out } of built) {
      const p = out.sink.positions;
      const b = out.sink.bases;
      let maxAbove = 0;
      for (let i = 0; i < b.length; i++) maxAbove = Math.max(maxAbove, ((p[3 * i + 1] as number) - (b[i] as number)) * 1000);
      if (maxAbove < 11 || maxAbove > 20) wrong++;
    }
    expect(wrong).toBe(0);
  });
});

describe('the walls a glass front covers', () => {
  it('are every long enough edge facing the direction, and no other', () => {
    // A south wall broken by a notch: two south-facing pieces of 4 and 5, and a 1-long step between them.
    const ring: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 4],
      [5, 4],
      [5, 5],
      [4, 5],
      [4, 4],
      [0, 4],
    ];
    const south = facingEdges(ring, [0, 1], 0.5, 2);
    expect(south.map((e) => [e.a, e.b])).toEqual([
      [
        [10, 4],
        [5, 4],
      ],
      [
        [4, 4],
        [0, 4],
      ],
    ]);
  });
});

describe('the edge a door or a glass front goes on', () => {
  it('is the longest edge that faces the given direction', () => {
    const ring: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 4],
      [0, 4],
    ];
    // z south: the edge at z = 0 faces north (-z).
    const north = outwardEdge(ring, [0, -1]);
    expect(north.a).toEqual([0, 0]);
    expect(north.b).toEqual([10, 0]);
    expect(north.normal[1]).toBeCloseTo(-1);
    const south = outwardEdge(ring, [0, 1]);
    expect(south.normal[1]).toBeCloseTo(1);
    expect(Math.abs(south.a[1] - 4)).toBe(0);
  });
});
