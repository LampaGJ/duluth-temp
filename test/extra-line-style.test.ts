import { describe, expect, it } from 'vitest';
import { STREAM_CLASSES, STREET_CLASSES, TRAIL_CLASSES, WAY_CLASSES } from '../src/scene/extraLineData';
import { EXTRA_STYLES, TRAIL_LEGEND, dashCoverage, styleTable } from '../src/scene/extraLineStyle';
import { HALF_KM, KIND_STATE, KIND_STREET, MIN_PX, ribbonLiftM } from '../src/scene/lines';

// The look of the three extra line layers, as data: one style per class, so no baked class can reach the page without a way to draw it.

const rgb = (c: readonly number[]) => c.length === 3 && c.every((v) => v >= 0 && v <= 1);
const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

describe('styles', () => {
  it('has a style for every class of every layer and none for a class that does not exist', () => {
    expect(Object.keys(EXTRA_STYLES.streets).sort()).toEqual([...STREET_CLASSES].sort());
    expect(Object.keys(EXTRA_STYLES.ways).sort()).toEqual([...WAY_CLASSES].sort());
    expect(Object.keys(EXTRA_STYLES.trails).sort()).toEqual([...TRAIL_CLASSES].sort());
    expect(Object.keys(EXTRA_STYLES.streams).sort()).toEqual([...STREAM_CLASSES].sort());
  });

  it('keeps every number in range: colours 0..1, widths and lifts positive, a dash shorter than its period', () => {
    const bad: string[] = [];
    for (const [layer, styles] of Object.entries(EXTRA_STYLES)) {
      for (const [cls, s] of Object.entries(styles)) {
        const ok =
          rgb(s.core) &&
          rgb(s.casing) &&
          s.halfKm > 0 &&
          s.halfKm < 0.02 &&
          s.minPx > 0 &&
          s.minPx <= 6 &&
          s.liftM > 0 &&
          s.liftM < 6 &&
          (s.dash === null || (s.dash.onM > 0 && s.dash.onM < s.dash.periodM));
        if (!ok) bad.push(`${layer}/${cls}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('draws footpaths, tracks and steps dashed or dotted, and alleys, service roads and cycleways solid', () => {
    for (const c of ['footway', 'path', 'steps', 'track'] as const) expect(EXTRA_STYLES.ways[c].dash, c).not.toBeNull();
    for (const c of ['alley', 'service', 'pedestrian', 'living_street', 'cycleway'] as const) expect(EXTRA_STYLES.ways[c].dash, c).toBeNull();
  });

  it('draws alleys and service roads thinner than a city trail, and a footpath thinner than an alley', () => {
    expect(EXTRA_STYLES.ways.alley.halfKm).toBeLessThan(EXTRA_STYLES.trails.hike.halfKm);
    expect(EXTRA_STYLES.ways.footway.halfKm).toBeLessThan(EXTRA_STYLES.ways.alley.halfKm);
  });

  it('gives a cycleway a colour no other way has', () => {
    const others = WAY_CLASSES.filter((c) => c !== 'cycleway').map((c) => EXTRA_STYLES.ways[c].core);
    for (const o of others) expect(distance(EXTRA_STYLES.ways.cycleway.core, o)).toBeGreaterThan(0.3);
  });

  it('gives each trail use its own colour, well apart, and draws a trout stream bolder than another stream', () => {
    const uses = (['hike', 'bike', 'multi', 'ski'] as const).map((c) => EXTRA_STYLES.trails[c].core);
    let tooClose = 0;
    for (let i = 0; i < uses.length; i++) for (let j = i + 1; j < uses.length; j++) if (distance(uses[i]!, uses[j]!) < 0.4) tooClose++;
    expect(tooClose).toBe(0);
    expect(EXTRA_STYLES.streams.trout.halfKm).toBeGreaterThan(EXTRA_STYLES.streams.stream.halfKm);
    // A stream is blue: its blue channel leads.
    const s = EXTRA_STYLES.streams.stream.core;
    expect(s[2]).toBeGreaterThan(s[0]! + 0.3);
  });

  it('lifts a trail above a way it crosses, and a more used trail above a less used one', () => {
    expect(EXTRA_STYLES.trails.multi.liftM).toBeGreaterThan(EXTRA_STYLES.trails.hike.liftM);
    expect(EXTRA_STYLES.trails.hike.liftM).toBeGreaterThan(EXTRA_STYLES.trails.other.liftM);
    expect(EXTRA_STYLES.trails.other.liftM).toBeGreaterThanOrEqual(EXTRA_STYLES.ways.alley.liftM);
  });
});

describe('the legend of the trails', () => {
  it('lists the four uses, with the colour the map draws them in', () => {
    expect(TRAIL_LEGEND.map((l) => l.cls)).toEqual(['hike', 'bike', 'multi', 'ski']);
    for (const l of TRAIL_LEGEND) {
      expect(l.label.length).toBeGreaterThan(0);
      expect(l.css).toMatch(/^#[0-9a-f]{6}$/);
    }
    const hike = EXTRA_STYLES.trails.hike.core.map((v) => Math.round(v * 255));
    expect(TRAIL_LEGEND[0]?.css).toBe(`#${hike.map((v) => v.toString(16).padStart(2, '0')).join('')}`);
  });
});

describe('the street styles', () => {
  const s = EXTRA_STYLES.streets;
  const luminance = (c: readonly number[]) => 0.299 * c[0]! + 0.587 * c[1]! + 0.114 * c[2]!;
  const warmth = (c: readonly number[]) => c[0]! - c[2]!;

  it('draws every street class as a solid ribbon', () => {
    expect(STREET_CLASSES.filter((c) => s[c].dash !== null)).toEqual([]);
  });

  it('draws a residential or unclassified street a little wider than an alley, and no wider than a quarter again', () => {
    for (const c of ['residential', 'unclassified'] as const) {
      expect(s[c].halfKm, c).toBeGreaterThan(EXTRA_STYLES.ways.alley.halfKm);
      expect(s[c].halfKm, c).toBeLessThan(EXTRA_STYLES.ways.alley.halfKm * 1.4);
    }
  });

  it('steps wider from tertiary up, and wider again with each class, in both its true width and its far-away least width', () => {
    const order = ['residential', 'tertiary', 'secondary', 'primary', 'trunk'] as const;
    let notWider = 0;
    for (let i = 1; i < order.length; i++) {
      if (!(s[order[i]!].halfKm > s[order[i - 1]!].halfKm && s[order[i]!].minPx > s[order[i - 1]!].minPx)) notWider++;
    }
    expect(notWider).toBe(0);
  });

  it('makes tertiary and up warmer than residential and unclassified, and keeps the quiet streets pale', () => {
    for (const c of ['tertiary', 'secondary', 'primary', 'trunk'] as const) expect(warmth(s[c].core), c).toBeGreaterThan(warmth(s.residential.core) + 0.05);
    for (const c of ['residential', 'unclassified'] as const) expect(luminance(s[c].core), c).toBeGreaterThan(0.8);
  });

  it('keeps every street thinner than a highway of the roads layer, and lays it under the highways', () => {
    const state = KIND_STATE;
    const worst = Math.max(...STREET_CLASSES.map((c) => s[c].halfKm));
    expect(worst).toBeLessThan(HALF_KM[state]!);
    expect(Math.max(...STREET_CLASSES.map((c) => s[c].minPx))).toBeLessThanOrEqual(MIN_PX[state]!);
    expect(Math.max(...STREET_CLASSES.map((c) => s[c].liftM))).toBeLessThan(ribbonLiftM(state, 0));
    // The roads layer's own street (Lake Avenue) is wider than any street here too.
    expect(worst).toBeLessThan(HALF_KM[KIND_STREET]!);
  });
});

describe('styleTable', () => {
  it('lists the styles in class order, with the index of each class', () => {
    const t = styleTable('trails', TRAIL_CLASSES);
    expect(t.styles).toHaveLength(TRAIL_CLASSES.length);
    expect(t.index.hike).toBe(TRAIL_CLASSES.indexOf('hike'));
    expect(t.styles[t.index.multi!]).toBe(EXTRA_STYLES.trails.multi);
  });
});

describe('dashCoverage (the shader rule, on the CPU)', () => {
  it('is on for the first part of each period and off for the rest', () => {
    // 3 m on in a 9 m period, a pixel is 0.5 m.
    expect(dashCoverage(0.5, 3, 9, 0.5)).toBe(1);
    expect(dashCoverage(2, 3, 9, 0.5)).toBe(1);
    expect(dashCoverage(5, 3, 9, 0.5)).toBe(0);
    expect(dashCoverage(9.5, 3, 9, 0.5)).toBe(1);
  });

  it('fades to the average coverage when a period is under about three pixels, so a far dotted line is a soft line and not noise', () => {
    // A 9 m period seen at 6 m per pixel is 1.5 pixels: average coverage 3/9.
    expect(dashCoverage(0.5, 3, 9, 6)).toBeCloseTo(3 / 9, 5);
    expect(dashCoverage(5, 3, 9, 6)).toBeCloseTo(3 / 9, 5);
  });
});
