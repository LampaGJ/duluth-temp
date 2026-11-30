import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { readSourcePin } from '../scripts/lib/update/pinned.mjs';
import { STREAM_CLASSES, STREET_CLASSES, TRAIL_CLASSES, WAY_CLASSES, readExtraLines, type ExtraLayerKey } from '../src/scene/extraLineData';
import { gridMismatch } from '../src/scene/neighborhoodData';

// The committed bakes of scripts/build-ways.mjs (public/property/{ways,trails,streams}.json) checked against the files they were cut for.
// The pinned OpenStreetMap capture is a git-ignored cache, so a clean checkout has no copy of it: nothing here reads it. What the manifest
// pinned is compared with what each baked header says it was cut from.

const root = join(__dirname, '..');
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const read = (name: string) => readFileSync(join(root, 'public', 'property', name));
const readText = (name: string) => readFileSync(join(root, 'public', 'property', name), 'utf8');
const gridJson = JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth.json'), 'utf8')) as { zoom: number; originPx: { x: number; y: number }; width: number; height: number };
// The OpenStreetMap capture is pinned by the old capture's manifest; the city layers by the updater manifest of their sources (scripts/lib/update/pinned.mjs).
const osmManifest = parseInputsManifest(readFileSync(join(root, 'data', 'raw', 'ways-inputs.json'), 'utf8'), 'data/raw/ways-inputs.json', 'duluth-ways-inputs');
const cityPins = ['trails-city', 'streams-city'].map((key) => readSourcePin(key, { readText: (rel) => readFileSync(join(root, rel), 'utf8') }));
const manifest = { files: [...osmManifest.files.filter((f) => f.file === 'data/cache/ways-osm.json'), ...cityPins] };
const manifestSha = (file: string) => manifest.files.find((f) => f.file === file)?.sha256;

const files: { key: ExtraLayerKey; name: string; classes: readonly string[]; budget: number }[] = [
  { key: 'ways', name: 'ways.json', classes: WAY_CLASSES, budget: 700_000 },
  { key: 'trails', name: 'trails.json', classes: TRAIL_CLASSES, budget: 250_000 },
  { key: 'streams', name: 'streams.json', classes: STREAM_CLASSES, budget: 450_000 },
  { key: 'streets', name: 'streets.json', classes: STREET_CLASSES, budget: 450_000 },
];

// `readExtraLines` is what the page runs on load: the schema of the layer, then the check against the terrain's grid.
const parsed = files.map((f) => ({ ...f, bytes: read(f.name), data: readExtraLines(f.key, JSON.parse(readText(f.name)), gridJson) }));

describe.each(parsed)('baked $name', ({ name, bytes, data, classes, budget }) => {
  const text = readText(name);
  it('stays under its byte budget', () => {
    expect(bytes.length).toBeLessThanOrEqual(budget);
  });

  it('parses with the page schema and was cut for the committed elevation grid', () => {
    expect(gridMismatch(data.grid, gridJson)).toBeNull();
    expect(data.quantum).toBe(8);
  });

  it('keeps every coordinate inside the grid', () => {
    const maxX = gridJson.width * 8;
    const maxY = gridJson.height * 8;
    let outside = 0;
    for (const line of data.lines) {
      for (let i = 0; i < line.points.length; i += 2) {
        const x = line.points[i] as number;
        const y = line.points[i + 1] as number;
        if (!(x >= 0 && x <= maxX && y >= 0 && y <= maxY)) outside++;
      }
    }
    expect(outside, `${name}: coordinates outside the grid`).toBe(0);
  });

  it('holds only the classes of its layer, and every class has at least one line', () => {
    const present = new Set(data.lines.map((l) => l.class));
    const unknown = [...present].filter((c) => !classes.includes(c));
    expect(unknown).toEqual([]);
    // "stream" and "trout" both occur; "other" trails are a handful but exist; ways keep every class.
    const missing = classes.filter((c) => !present.has(c));
    expect(missing).toEqual([]);
  });

  it('names the credit and the licence of every source, and a sha256 of each raw input that the manifest agrees with', () => {
    const noCredit = data.sources.filter((s) => s.credit.length === 0 || s.licence.length === 0);
    expect(noCredit).toEqual([]);
    const own = data.sources.filter((s) => s.id !== 'city-outline');
    const disagree = own.filter((s) => !manifest.files.some((f) => f.sha256 === s.rawSha256));
    expect(disagree.map((s) => s.id)).toEqual([]);
  });

  it('is one line per record, so a change diffs by line', () => {
    expect(text.split('\n').length).toBe(data.lines.length + 3);
  });
});

describe('the baked ways', () => {
  const ways = parsed[0]!.data;

  it('carries the credit "OpenStreetMap contributors" and the ODbL licence', () => {
    expect(ways.sources.map((s) => [s.credit, s.licence])).toEqual([['OpenStreetMap contributors', 'ODbL']]);
  });

  it('records what it dropped, and no road class the roads layer is taken to draw is in it', () => {
    expect(ways.counts.dropped?.['drawn-as-road']).toBeGreaterThan(5000);
    expect(ways.counts.dropped?.['sidewalk-or-crossing']).toBeGreaterThan(5000);
    // The header's class list is the whole truth: a road class would fail the page schema, so this is a belt on the braces.
    const roads = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential']);
    expect(Object.keys(ways.counts.byClass).filter((c) => roads.has(c))).toEqual([]);
  });

  it('names no way (a way is drawn by class only)', () => {
    expect(ways.lines.filter((l) => l.name !== undefined)).toHaveLength(0);
  });

  it('is pinned to the capture the manifest names', () => {
    expect(ways.sources[0]?.rawSha256).toBe(manifestSha('data/cache/ways-osm.json'));
  });
});

describe('the baked trails and streams', () => {
  const trails = parsed[1]!.data;
  const streams = parsed[2]!.data;

  it('are pinned to the captures the manifest names', () => {
    expect(trails.sources[0]?.rawSha256).toBe(manifestSha('data/raw/ways-trails.json'));
    expect(streams.sources.find((s) => s.id === 'city-streams')?.rawSha256).toBe(manifestSha('data/raw/ways-streams.json'));
    expect(streams.sources.find((s) => s.id === 'osm-waterways')?.rawSha256).toBe(manifestSha('data/cache/ways-osm.json'));
  });

  it('name the main trails and creeks of the map', () => {
    const names = new Set([...trails.lines, ...streams.lines].map((l) => l.name));
    for (const n of ['Superior Hiking Trail', 'Lester River', 'Tischer Creek', 'Chester Creek']) expect(names.has(n), n).toBe(true);
  });

  it('draw the named trout streams as their own class', () => {
    const trout = new Set(streams.lines.filter((l) => l.class === 'trout').map((l) => l.name));
    expect(trout.has('Lester River')).toBe(true);
  });

  it('record that the streams were cut over water', () => {
    expect(streams.terrain?.sha256).toBe(sha(readFileSync(join(root, 'public', 'terrain', 'duluth.png'))));
  });
});

describe('the baked streets', () => {
  const streets = parsed[3]!.data;
  const routesBytes = readFileSync(join(root, 'public', 'terrain', 'duluth-lines.json'));
  const routesJson = JSON.parse(new TextDecoder().decode(routesBytes)) as { roads: { points: number[] }[]; bridges: { kind: string; points: number[] }[] };
  const px = (flat: number[]) => Array.from({ length: flat.length / 2 }, (_, i) => [(flat[2 * i] as number) / 8, (flat[2 * i + 1] as number) / 8]);

  it('carries the credit "OpenStreetMap contributors" and the ODbL licence, and is pinned to the capture the manifest names', () => {
    expect(streets.sources.map((s) => [s.credit, s.licence])).toEqual([['OpenStreetMap contributors', 'ODbL']]);
    expect(streets.sources[0]?.rawSha256).toBe(manifestSha('data/cache/ways-osm.json'));
  });

  it('names the highway routes it was compared with, by their sha256, and the rule it applied', () => {
    expect(streets.routes?.file).toBe('public/terrain/duluth-lines.json');
    expect(streets.routes?.sha256).toBe(sha(routesBytes));
    expect([streets.routes?.radiusM, streets.routes?.stepM, streets.routes?.share, streets.routes?.cutShare]).toEqual([20, 30, 0.7, 0.3]);
    expect(streets.routes?.classes).toEqual(['primary', 'secondary', 'trunk']);
  });

  it('records what it dropped: a way along a route only for trunk, primary and secondary, never a quieter street', () => {
    const dropped = streets.counts.dropped ?? {};
    const rule = Object.keys(dropped).filter((k) => k.startsWith('already-drawn-'));
    expect(rule.sort()).toEqual(['already-drawn-primary', 'already-drawn-secondary', 'already-drawn-trunk']);
    expect(dropped['already-drawn-trunk']).toBeGreaterThan(400);
    expect(dropped.motorway).toBeGreaterThan(0);
  });

  it('holds every street class by its own name, and none of the paths', () => {
    expect(Object.keys(streets.counts.byClass).sort()).toEqual([...STREET_CLASSES].sort());
    expect(streets.counts.byClass.residential).toBeGreaterThan(1000);
    expect(streets.lines.filter((l) => l.name !== undefined)).toHaveLength(0);
  });

  it('draws no trunk, primary or secondary line along a baked route (the highway would be drawn twice)', async () => {
    const { makeRouteIndex, shareAlongRoutes, OVERLAP_SHARE } = await import('../scripts/lib/ways.mjs');
    const { metresPerPixel } = await import('../scripts/lib/vector.mjs');
    const routes = [...routesJson.roads.map((r) => px(r.points)), ...routesJson.bridges.filter((b) => b.kind === 'road').map((b) => px(b.points))];
    const index = makeRouteIndex(routes, metresPerPixel(streets.grid), 20);
    // A line under 90 m (three sample steps) is a stub the grid's edge or a cut left behind; its share is two samples' luck, so it is not judged.
    const mPerPx = metresPerPixel(streets.grid);
    const length = (p: number[][]) => p.reduce((s, q, i) => (i === 0 ? 0 : s + Math.hypot(q[0]! - p[i - 1]![0]!, q[1]! - p[i - 1]![1]!)), 0) * mPerPx;
    let along = 0;
    let judged = 0;
    for (const l of streets.lines) {
      if (l.class !== 'trunk' && l.class !== 'primary' && l.class !== 'secondary') continue;
      const p = px(l.points);
      if (length(p) < 90) continue;
      judged++;
      if (shareAlongRoutes(p, index, 30) >= OVERLAP_SHARE) along++;
    }
    expect(judged).toBeGreaterThan(100);
    expect(along, 'busy-road lines that are mostly along a highway route').toBe(0);
  });
});
