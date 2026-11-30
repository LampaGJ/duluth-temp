import { describe, expect, it } from 'vitest';
import { isPitched, roofGeometryData } from '../src/scene/buildings';

describe('the pitched roof prism', () => {
  const g = roofGeometryData();
  it('has two slopes and two gables: 14 vertices and 6 triangles', () => {
    expect(g.position.length / 3).toBe(14);
    expect(g.index.length / 3).toBe(6);
  });
  it('winds every triangle counter-clockwise seen from outside, along its normal', () => {
    let wrong = 0;
    for (let t = 0; t < g.index.length / 3; t++) {
      const p = [0, 1, 2].map((k) => {
        const o = (g.index[t * 3 + k] as number) * 3;
        return [g.position[o] as number, g.position[o + 1] as number, g.position[o + 2] as number];
      }) as [number[], number[], number[]];
      const u = [0, 1, 2].map((k) => (p[1][k] as number) - (p[0][k] as number));
      const v = [0, 1, 2].map((k) => (p[2][k] as number) - (p[0][k] as number));
      const c = [
        (u[1] as number) * (v[2] as number) - (u[2] as number) * (v[1] as number),
        (u[2] as number) * (v[0] as number) - (u[0] as number) * (v[2] as number),
        (u[0] as number) * (v[1] as number) - (u[1] as number) * (v[0] as number),
      ];
      const o = (g.index[t * 3] as number) * 3;
      const dot = (c[0] as number) * (g.normal[o] as number) + (c[1] as number) * (g.normal[o + 1] as number) + (c[2] as number) * (g.normal[o + 2] as number);
      if (!(dot > 0)) wrong++;
    }
    expect(wrong).toBe(0);
  });
  it('pitches only small, low buildings that are close', () => {
    expect(isPitched(150, 7, 40)).toBe(true);
    expect(isPitched(150, 7, 5)).toBe(false);
    expect(isPitched(900, 7, 40)).toBe(false);
    expect(isPitched(150, 30, 40)).toBe(false);
  });
});
