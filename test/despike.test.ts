import { describe, expect, it } from 'vitest';
import { despikeElevation } from '../scripts/lib/despike.mjs';

const THRESHOLD = 60;

/** A w x h grid filled by f(col, row). */
function grid(w: number, h: number, f: (i: number, j: number) => number): Float32Array {
  const out = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out[j * w + i] = f(i, j);
  return out;
}

/** Apply the result the way the bake does: copy each replaced pixel from its source. */
function apply(elev: Float32Array, source: Int32Array): Float32Array {
  const out = Float32Array.from(elev);
  source.forEach((s, p) => {
    if (s >= 0) out[p] = elev[s] as number;
  });
  return out;
}

describe('despikeElevation', () => {
  const w = 9;
  const h = 9;

  it('replaces an isolated spike with the median of its 3x3 neighbourhood', () => {
    const e = grid(w, h, () => 300);
    e[4 * w + 4] = 1000;
    const { source, replaced } = despikeElevation(e, w, h, THRESHOLD);
    expect(replaced).toBe(1);
    expect(apply(e, source)[4 * w + 4]).toBe(300);
  });

  it('replaces an isolated pit', () => {
    const e = grid(w, h, () => 300);
    e[3 * w + 5] = -260;
    const { source, replaced } = despikeElevation(e, w, h, THRESHOLD);
    expect(replaced).toBe(1);
    expect(apply(e, source)[3 * w + 5]).toBe(300);
  });

  it('replaces a two-pixel spike', () => {
    const e = grid(w, h, () => 300);
    e[4 * w + 4] = 1000;
    e[4 * w + 5] = 1000;
    const { source, replaced } = despikeElevation(e, w, h, THRESHOLD);
    expect(replaced).toBe(2);
    const fixed = apply(e, source);
    expect(fixed[4 * w + 4]).toBe(300);
    expect(fixed[4 * w + 5]).toBe(300);
  });

  it('leaves the interior of a plane untouched however steep it is', () => {
    for (const slope of [0, 5, 59, 200, 5000]) {
      const e = grid(w, h, (i, j) => 100 + slope * i + 0.5 * slope * j);
      const { source } = despikeElevation(e, w, h, THRESHOLD);
      let changed = 0;
      for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) if ((source[j * w + i] as number) >= 0) changed++;
      expect(changed, `slope ${slope}`).toBe(0);
    }
  });

  it('keeps a difference of exactly the threshold and replaces anything above it', () => {
    const at = grid(w, h, () => 300);
    at[4 * w + 4] = 300 + THRESHOLD;
    expect(despikeElevation(at, w, h, THRESHOLD).replaced).toBe(0);
    const over = grid(w, h, () => 300);
    over[4 * w + 4] = 300 + THRESHOLD + 0.5;
    expect(despikeElevation(over, w, h, THRESHOLD).replaced).toBe(1);
  });

  it('handles edge and corner pixels with a clipped window', () => {
    const e = grid(w, h, () => 300);
    e[0] = 900; // corner
    e[4 * w] = -400; // west edge
    e[(h - 1) * w + 4] = 800; // south edge
    const { source, replaced } = despikeElevation(e, w, h, THRESHOLD);
    expect(replaced).toBe(3);
    const fixed = apply(e, source);
    expect(fixed[0]).toBe(300);
    expect(fixed[4 * w]).toBe(300);
    expect(fixed[(h - 1) * w + 4]).toBe(300);
  });

  it('computes every median from the unmodified input, so scan order cannot matter', () => {
    const e = grid(w, h, (i, j) => 300 + ((i * 7 + j * 13) % 5) * 3);
    e[4 * w + 4] = 1000;
    e[4 * w + 5] = 1000;
    e[5 * w + 4] = -500;
    const a = despikeElevation(e, w, h, THRESHOLD);
    // Transpose the grid, despike, transpose back: the same pixels must be replaced from the same values.
    const t = grid(h, w, (i, j) => e[i * w + j] as number);
    const b = despikeElevation(t, h, w, THRESHOLD);
    expect(b.replaced).toBe(a.replaced);
    const fixedA = apply(e, a.source);
    const fixedB = apply(t, b.source);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) expect(fixedA[j * w + i]).toBe(fixedB[i * h + j]);
  });

  it('is deterministic and returns a source index only inside the grid', () => {
    const e = grid(w, h, (i, j) => (i * 31 + j * 17) % 400);
    const a = despikeElevation(e, w, h, THRESHOLD);
    const b = despikeElevation(e, w, h, THRESHOLD);
    expect(Array.from(a.source)).toEqual(Array.from(b.source));
    a.source.forEach((s) => {
      expect(s).toBeGreaterThanOrEqual(-1);
      expect(s).toBeLessThan(w * h);
    });
    expect(a.replaced).toBe(a.source.filter((s) => s >= 0).length);
  });
});
