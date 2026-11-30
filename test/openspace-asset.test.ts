import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseInputsManifest, serialiseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { loadRegistry, sourceByKey } from '../scripts/lib/update/index.mjs';
import { readSourcePin } from '../scripts/lib/update/pinned.mjs';
import { LANE_CLASSES, PaperLanesJsonSchema, ParksJsonSchema, type PaperLanesJson, type ParksJson } from '../src/scene/openSpaceData';

// The two baked files the page loads, parsed with the page's own schemas (scripts/build-openspace.mjs wrote them), and the pins of the captures they came from.

const root = join(__dirname, '..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const byteLength = (text: string) => new TextEncoder().encode(text).length;

const parksText = read('public/property/parks.json');
const lanesText = read('public/property/paper-lanes.json');
const parks = ParksJsonSchema.parse(JSON.parse(parksText)) as ParksJson;
const lanes = PaperLanesJsonSchema.parse(JSON.parse(lanesText)) as PaperLanesJson;

/** Rings in a file: how many are open to trouble (under three distinct points, a repeated point in a row, a point outside the grid, no area), counted once. */
function ringOffenders(rings: readonly (readonly number[])[], quantum: number, width: number, height: number): number {
  let bad = 0;
  for (const ring of rings) {
    const n = ring.length / 2;
    let repeated = false;
    let outside = false;
    let area2 = 0;
    for (let i = 0; i < n; i++) {
      const x = ring[2 * i] as number;
      const y = ring[2 * i + 1] as number;
      const nx = ring[2 * ((i + 1) % n)] as number;
      const ny = ring[2 * ((i + 1) % n) + 1] as number;
      if (x === nx && y === ny) repeated = true;
      if (x < 0 || y < 0 || x > width * quantum || y > height * quantum) outside = true;
      area2 += x * ny - nx * y;
    }
    if (n < 3 || repeated || outside || area2 === 0) bad++;
  }
  return bad;
}

describe('public/property/parks.json', () => {
  it('parses with the page schema and its counts match the list', () => {
    expect(parks.counts.parks).toBe(parks.parks.length);
    expect(parks.counts.polygons).toBe(parks.parks.reduce((s, p) => s + p.polygons.length, 0));
    expect(parks.counts.rings).toBe(parks.parks.reduce((s, p) => s + p.polygons.reduce((t, poly) => t + poly.length, 0), 0));
    expect(parks.counts.points).toBe(parks.parks.reduce((s, p) => s + p.polygons.reduce((t, poly) => t + poly.reduce((u, r) => u + r.length / 2, 0), 0), 0));
    expect(parks.parks.length).toBeGreaterThan(150);
  });

  it('is cut for the inner grid and holds named parks, among them Hartley, Chester and Enger', () => {
    const grid = JSON.parse(read('public/terrain/duluth.json')) as { zoom: number; originPx: { x: number; y: number }; width: number; height: number };
    expect(parks.grid).toEqual({ zoom: grid.zoom, originPx: grid.originPx, width: grid.width, height: grid.height });
    const names = parks.parks.map((p) => p.name);
    for (const name of ['Hartley Park', 'Chester Park', 'Enger Park']) expect(names).toContain(name);
  });

  it('has no ring with too few points, a repeated point, a point outside the grid or no area', () => {
    const rings = parks.parks.flatMap((p) => p.polygons.flat());
    expect(ringOffenders(rings, parks.quantum, parks.grid.width, parks.grid.height)).toBe(0);
  });

  it('stays small enough to load on first use', () => {
    expect(byteLength(parksText)).toBeLessThan(260_000);
  });
});

describe('public/property/paper-lanes.json', () => {
  it('parses with the page schema and its counts match the list', () => {
    expect(lanes.counts.lanes).toBe(lanes.lanes.length);
    expect(lanes.counts.points).toBe(lanes.lanes.reduce((s, l) => s + l.ring.length / 2, 0));
    const byClass: Record<string, number> = {};
    for (const l of lanes.lanes) byClass[l.class] = (byClass[l.class] ?? 0) + 1;
    expect(lanes.counts.byClass).toEqual(byClass);
    expect(lanes.lanes.length).toBeGreaterThan(100);
  });

  it('accounts for every active right-of-way part exactly once', () => {
    const c = lanes.counts;
    expect(c.lanes + c.excluded + c.sliver + c.vacated + c.built + c.partlyBuilt + c.strip).toBe(c.activeParts);
  });

  it('says in plain words what it is and is not', () => {
    expect(lanes.note).toMatch(/no built road found here/);
    expect(lanes.note).toMatch(/not a survey and not legal advice/);
    expect(lanes.note).toMatch(/Vacated right-of-way is left out/);
  });

  it('has no ring with too few points, a repeated point, a point outside the grid or no area', () => {
    expect(
      ringOffenders(
        lanes.lanes.map((l) => l.ring),
        lanes.quantum,
        lanes.grid.width,
        lanes.grid.height,
      ),
    ).toBe(0);
  });

  it('holds lanes of a believable shape: a known class, 3 m or wider on average, between 8 m and 700 m long, its centre line inside its outline box', () => {
    let wrong = 0;
    for (const l of lanes.lanes) {
      const xs = l.ring.filter((_, i) => i % 2 === 0);
      const ys = l.ring.filter((_, i) => i % 2 === 1);
      const [x0, y0, x1, y1] = l.axis;
      const pad = 4; // quanta: about 3 m of slack for rounding
      const inside = (x: number, y: number) => x >= Math.min(...xs) - pad && x <= Math.max(...xs) + pad && y >= Math.min(...ys) - pad && y <= Math.max(...ys) + pad;
      if (!LANE_CLASSES.includes(l.class) || l.widthM < 3 || l.lengthM < 8 || l.lengthM > 700 || !inside(x0, y0) || !inside(x1, y1)) wrong++;
    }
    expect(wrong).toBe(0);
  });

  it('keeps the county file number of a lane that has one, and no lane carries a name or an address', () => {
    expect(lanes.lanes.some((l) => l.fileNum !== null)).toBe(true);
    expect(lanesText).not.toMatch(/@|created_user|last_edited_user/);
  });

  it('stays small enough to load on first use', () => {
    expect(byteLength(lanesText)).toBeLessThan(700_000);
  });
});

describe('the pinned captures behind both files', () => {
  // One updater manifest per layer (scripts/lib/update/pinned.mjs reads it for the bake); the request is the registry's, since a manifest no longer repeats it.
  const registry = loadRegistry();
  const keys = ['parks-city', 'row-active-county', 'row-vacated-county', 'road-centrelines-county'];
  const texts = keys.map((key) => ({ key, path: `data/raw/${key}-inputs.json`, text: read(`data/raw/${key}-inputs.json`) }));
  const pins = keys.map((key) => readSourcePin(key, { readText: (rel) => read(rel) }));

  it('parse with the manifest schema, and writing one back gives the committed bytes', () => {
    const wrong = texts.filter((t) => serialiseInputsManifest(parseInputsManifest(t.text, t.path, 'duluth-updater-inputs'), t.path) !== t.text);
    expect(wrong.map((t) => t.path)).toEqual([]);
  });

  it('pin four layers, each file matching its manifest entry, each request naming its fields and no editor field', () => {
    expect(pins.map((f) => f.file.replace(/^data\/(raw|cache)\//, ''))).toEqual([
      'openspace-parks.geojson',
      'openspace-row-active.geojson',
      'openspace-row-vacated.geojson',
      'openspace-centrelines.geojson',
    ]);
    const wrong: string[] = [];
    for (const f of pins) {
      if (f.file.startsWith('data/cache/')) continue; // a local cache is not in the repository
      const bytes = readFileSync(join(root, f.file));
      if (sha(bytes) !== f.sha256 || bytes.length !== f.bytes) wrong.push(`${f.file}: does not match its manifest entry`);
      if (/created_user|last_edited_user|@/.test(new TextDecoder().decode(bytes))) wrong.push(`${f.file}: carries an editor field or an address`);
      const request = sourceByKey(registry, f.source).request;
      const outFields = request.kind === 'counted-paged' ? request.params.find(([k]) => k === 'outFields')?.[1] : undefined;
      if (outFields === undefined || !/^[A-Za-z_,]+$/.test(outFields)) wrong.push(`${f.file}: its request does not name its fields`);
    }
    expect(wrong).toEqual([]);
  });

  it('are the files the two baked files name as their sources, by hash', () => {
    const pinned = new Map(pins.map((f) => [f.file, f.sha256]));
    const wrong = [...parks.sources, ...lanes.sources].filter((s) => s.file.includes('openspace-') && pinned.get(s.file) !== s.sha256).map((s) => s.file);
    expect(wrong).toEqual([]);
    expect(parks.sources.map((s) => s.file)).toEqual(['data/raw/openspace-parks.geojson']);
    expect(lanes.sources.filter((s) => s.file.includes('openspace-')).length).toBe(3);
  });
});
