import { describe, expect, it } from 'vitest';
import { buildExtraRibbons, EXTRA_CLASS_ORDER } from '../src/scene/extraLineLayer';
import { EXTRA_STYLES } from '../src/scene/extraLineStyle';

// The ribbons of the extra line layers, built in node on a flat and a sloping terrain (no WebGL: the pure part of extraLineLayer.ts).

const W = 40;
const H = 30;
const KM_PER_PX = 0.05;
const frame = { width: W, height: H, kmPerPx: KM_PER_PX };
const flat = new Float32Array(W * H).fill(200);
const slope = new Float32Array(W * H).map((_, i) => 200 + (i % W) * 4);
/** A line in eighths of a pixel from (x0, y0) to (x1, y1) pixels. */
const q = (...px: number[]) => px.map((v) => Math.round(v * 8));

describe('buildExtraRibbons', () => {
  it('gives each line a strip of two vertices a sample and the index of its class as the kind', () => {
    const lines = [
      { class: 'alley', points: q(2, 2, 20, 2) },
      { class: 'cycleway', points: q(2, 6, 20, 6) },
    ];
    const { arrays, stats } = buildExtraRibbons('ways', { lines }, frame, flat, 1);
    expect(stats.lines).toBe(2);
    expect(arrays.positions.length / 3).toBe(arrays.kind.length);
    const kinds = new Set(arrays.kind);
    expect([...kinds].sort()).toEqual([EXTRA_CLASS_ORDER.ways.indexOf('alley'), EXTRA_CLASS_ORDER.ways.indexOf('cycleway')].sort());
    expect(arrays.index.length).toBe(stats.ribbonTriangles * 3);
    expect(stats.km).toBeCloseTo(2 * 18 * KM_PER_PX, 0);
  });

  it('lifts a ribbon above the ground by the style of its class, on the surface at each vertex', () => {
    const { arrays } = buildExtraRibbons('trails', { lines: [{ class: 'multi', points: q(5, 5, 25, 5) }] }, frame, flat, 1);
    const lift = EXTRA_STYLES.trails.multi.liftM / 1000;
    let wrong = 0;
    for (let i = 0; i < arrays.positions.length / 3; i++) if (Math.abs((arrays.positions[3 * i + 1] as number) - (0.2 + lift)) > 1e-5) wrong++;
    expect(wrong).toBe(0);
  });

  it('follows a slope: a ribbon up a hill rises with it', () => {
    const { arrays } = buildExtraRibbons('streams', { lines: [{ class: 'stream', points: q(5, 10, 30, 10) }] }, frame, slope, 1);
    const ys: number[] = [];
    for (let i = 0; i < arrays.positions.length / 3; i++) ys.push(arrays.positions[3 * i + 1] as number);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.08);
    expect(ys.every((y) => Number.isFinite(y))).toBe(true);
  });

  it('runs the distance attribute along the line, so a dash has a length to repeat on', () => {
    const { arrays } = buildExtraRibbons('ways', { lines: [{ class: 'footway', points: q(2, 2, 22, 2) }] }, frame, flat, 1);
    const d = Array.from(arrays.dist);
    expect(Math.min(...d)).toBe(0);
    expect(Math.max(...d)).toBeCloseTo(20 * KM_PER_PX, 3);
  });

  it('skips a line of a class it has no style for instead of drawing it wrong', () => {
    const { stats } = buildExtraRibbons('ways', { lines: [{ class: 'residential', points: q(2, 2, 20, 2) }] }, frame, flat, 1);
    expect(stats.lines).toBe(0);
  });

  it('is deterministic: the same lines give the same arrays', () => {
    const lines = [{ class: 'path', points: q(2, 2, 20, 9, 30, 9) }];
    const a = buildExtraRibbons('ways', { lines }, frame, slope, 1).arrays;
    const b = buildExtraRibbons('ways', { lines }, frame, slope, 1).arrays;
    expect(Array.from(b.positions)).toEqual(Array.from(a.positions));
    expect(Array.from(b.index)).toEqual(Array.from(a.index));
  });
});
