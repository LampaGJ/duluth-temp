import { describe, expect, it } from 'vitest';
import { EXTRA_LAYERS, EXTRA_LAYER_KEYS, StreamsJsonSchema, StreetsJsonSchema, TrailsJsonSchema, WaysJsonSchema, type ExtraLayerKey } from '../src/scene/extraLineData';

// The page's reading of the three baked line files in public/property: strict on shape, so a defect stops the bake that made the file
// (scripts/build-ways.mjs parses its output with these) and, failing that, the page that loads it.

const grid = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 };
const source = { id: 'osm-ways', server: undefined, query: '[out:json];', capturedOn: '2026-11-30', rawSha256: 'a'.repeat(64), credit: 'OpenStreetMap contributors', licence: 'ODbL' };
const sha = 'b'.repeat(64);

type TestLine = { class: string; points: number[]; name?: string };
/** A baked file with the counts its lines imply, unless `over` says otherwise. */
const file = (format: string, lines: TestLine[], over: Record<string, unknown> = {}) => {
  const byClass: Record<string, number> = {};
  for (const l of lines) byClass[l.class] = (byClass[l.class] ?? 0) + 1;
  return {
    format,
    version: 1,
    grid,
    quantum: 8,
    tolerancesM: { path: 4 },
    sources: [source],
    code: { 'scripts/build-ways.mjs': sha },
    counts: { lines: lines.length, points: lines.reduce((s, l) => s + Math.ceil(l.points.length / 2), 0), byClass },
    lines,
    ...over,
  };
};
const line = (cls: string, extra: Record<string, unknown> = {}): TestLine => ({ class: cls, points: [0, 0, 80, 80, 160, 80], ...extra });
const withCounts = file;
/** The paths of the issues a failed parse reports. */
const issuePaths = (r: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) => (r.success ? [] : (r.error?.issues ?? []).map((i) => i.path.join('.')));

describe('the four layers the page can load', () => {
  it('names a file and a format for each layer', () => {
    expect([...EXTRA_LAYER_KEYS]).toEqual(['streets', 'ways', 'trails', 'streams']);
    const files = EXTRA_LAYER_KEYS.map((k: ExtraLayerKey) => EXTRA_LAYERS[k].file);
    expect(files).toEqual(['property/streets.json', 'property/ways.json', 'property/trails.json', 'property/streams.json']);
    expect(new Set(EXTRA_LAYER_KEYS.map((k: ExtraLayerKey) => EXTRA_LAYERS[k].format)).size).toBe(4);
  });
});

describe('reading a baked line file', () => {
  it('accepts a file of known classes with matching counts', () => {
    const ok = WaysJsonSchema.safeParse(withCounts('duluth-ways', [line('alley'), line('footway'), line('footway')]));
    expect(ok.success).toBe(true);
    expect(TrailsJsonSchema.safeParse(withCounts('duluth-trails', [line('hike', { name: 'Superior Hiking Trail' }), line('multi')])).success).toBe(true);
    expect(StreamsJsonSchema.safeParse(withCounts('duluth-streams', [line('trout', { name: 'Lester River' }), line('stream')])).success).toBe(true);
  });

  it('refuses a class the layer does not know, and a class of another layer', () => {
    expect(WaysJsonSchema.safeParse(withCounts('duluth-ways', [line('residential')])).success).toBe(false);
    expect(WaysJsonSchema.safeParse(withCounts('duluth-ways', [line('trout')])).success).toBe(false);
    expect(TrailsJsonSchema.safeParse(withCounts('duluth-trails', [line('footway')])).success).toBe(false);
  });

  it('refuses a file of another format or an unsupported version', () => {
    expect(WaysJsonSchema.safeParse(withCounts('duluth-trails', [line('alley')])).success).toBe(false);
    expect(WaysJsonSchema.safeParse({ ...withCounts('duluth-ways', [line('alley')]), version: 2 }).success).toBe(false);
  });

  it('refuses a line of fewer than two points, an odd coordinate count and a fractional coordinate', () => {
    for (const points of [
      [0, 0],
      [0, 0, 8],
      [0, 0, 8.5, 9],
    ]) {
      const r = WaysJsonSchema.safeParse(withCounts('duluth-ways', [{ class: 'alley', points }]));
      expect(r.success, JSON.stringify(points)).toBe(false);
      // The line's own rule (not a counts mismatch) refuses it: the issue sits on that line's points.
      expect(
        issuePaths(r).some((p) => p.startsWith('lines.0.points')),
        JSON.stringify(points),
      ).toBe(true);
    }
  });

  it('refuses counts that do not match the lines', () => {
    const lines = [line('alley'), line('footway')];
    expect(WaysJsonSchema.safeParse(file('duluth-ways', lines, { counts: { lines: 3, points: 6, byClass: { alley: 1, footway: 1 } } })).success).toBe(false);
    expect(WaysJsonSchema.safeParse(file('duluth-ways', lines, { counts: { lines: 2, points: 7, byClass: { alley: 1, footway: 1 } } })).success).toBe(false);
    expect(WaysJsonSchema.safeParse(file('duluth-ways', lines, { counts: { lines: 2, points: 6, byClass: { alley: 2 } } })).success).toBe(false);
  });

  it('refuses a source with neither a url nor a query, and a code hash that is not a sha256', () => {
    const noWhere = { ...source, query: undefined };
    expect(WaysJsonSchema.safeParse({ ...withCounts('duluth-ways', [line('alley')]), sources: [noWhere] }).success).toBe(false);
    expect(WaysJsonSchema.safeParse({ ...withCounts('duluth-ways', [line('alley')]), code: { x: 'nope' } }).success).toBe(false);
  });
});

describe('reading the baked streets file', () => {
  const routes = { file: 'public/terrain/duluth-lines.json', sha256: 'c'.repeat(64), radiusM: 20, stepM: 30, share: 0.7, cutShare: 0.3, classes: ['primary', 'secondary', 'trunk'] };
  const dropped = { 'already-drawn-trunk': 3, motorway: 2 };
  const streets = (lines: TestLine[], over: Record<string, unknown> = {}) => file('duluth-streets', lines, { routes, ...over });

  it('accepts the six street classes, with the routes it was compared with and what it dropped', () => {
    const lines = ['residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'trunk'].map((c) => line(c));
    const r = StreetsJsonSchema.safeParse(streets(lines, { counts: { ...file('duluth-streets', lines).counts, dropped } }));
    expect(r.success).toBe(true);
  });

  it('refuses a class of another layer, and a motorway (the lines layer draws the interstates)', () => {
    for (const c of ['alley', 'footway', 'living_street', 'motorway', 'trout']) expect(StreetsJsonSchema.safeParse(streets([line(c)])).success, c).toBe(false);
    expect(WaysJsonSchema.safeParse(file('duluth-ways', [line('residential')])).success).toBe(false);
  });

  it('refuses a routes header whose hash is not a sha256 or whose share is out of range', () => {
    expect(StreetsJsonSchema.safeParse(streets([line('residential')], { routes: { ...routes, sha256: 'nope' } })).success).toBe(false);
    expect(StreetsJsonSchema.safeParse(streets([line('residential')], { routes: { ...routes, share: 1.5 } })).success).toBe(false);
    expect(StreetsJsonSchema.safeParse(streets([line('residential')], { routes: { ...routes, cutShare: 1 } })).success).toBe(false);
  });

  it('refuses a streets file with the format of another layer', () => {
    expect(StreetsJsonSchema.safeParse(file('duluth-ways', [line('residential')])).success).toBe(false);
  });
});
