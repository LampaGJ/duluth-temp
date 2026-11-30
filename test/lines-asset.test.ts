import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { terrariumMetres } from '../scripts/lib/terrarium.mjs';
import { readSourcePin } from '../scripts/lib/update/pinned.mjs';
import { OLIVER_RAIL_WAY, makeIsWater } from '../scripts/lib/lines.mjs';
import { LinesJsonSchema, waterRanges } from '../src/scene/lineData';
import { gridMismatch } from '../src/scene/neighborhoodData';

// The committed bake (scripts/build-lines.mjs) checked against the files it was cut for.
const root = join(__dirname, '..');
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const bytes = readFileSync(join(root, 'public', 'terrain', 'duluth-lines.json'));
const data = LinesJsonSchema.parse(JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth-lines.json'), 'utf8')));
const gridJson = JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth.json'), 'utf8')) as {
  zoom: number;
  originPx: { x: number; y: number };
  width: number;
  height: number;
  waterLevelM: number;
};
const pngBytes = readFileSync(join(root, 'public', 'terrain', 'duluth.png'));
// The pins of the two registry sources the lines bake reads (their updater manifests, scripts/lib/update/pinned.mjs): each file with the date of its own capture.
const pins = ['roads-rail-tiger', 'bridges-osm'].map((key) => readSourcePin(key, { readText: (rel) => readFileSync(join(root, rel), 'utf8') }));
const manifest = {
  capturedOn: pins[0]?.capturedOn as string,
  files: pins.flatMap((pin) => pin.files.map((f) => ({ file: f.file, sha256: f.sha256, bytes: f.bytes, capturedOn: pin.capturedOn }))),
};

const heights = (() => {
  const png = PNG.sync.read(pngBytes);
  const h = new Float32Array(png.width * png.height);
  for (let i = 0; i < h.length; i++) h[i] = terrariumMetres(png.data[4 * i] as number, png.data[4 * i + 1] as number, png.data[4 * i + 2] as number);
  return h;
})();
const isWater = makeIsWater(heights, gridJson.width, gridJson.height, gridJson.waterLevelM, 1);

const refs = new Set(data.roads.map((r) => r.ref));

describe('baked lines', () => {
  it('stays under the byte budget', () => {
    expect(bytes.length).toBeLessThanOrEqual(350_000);
  });

  it('parses with the page schema and was cut for the committed elevation grid', () => {
    expect(gridMismatch(data.grid, gridJson)).toBeNull();
    expect(data.quantum).toBe(8);
  });

  it('keeps every coordinate inside the grid', () => {
    const maxX = gridJson.width * 8;
    const maxY = gridJson.height * 8;
    let outside = 0;
    for (const line of [...data.roads, ...data.rails, ...data.bridges]) {
      for (let i = 0; i < line.points.length; i += 2) {
        const x = line.points[i] as number;
        const y = line.points[i + 1] as number;
        if (!(x >= 0 && x <= maxX && y >= 0 && y <= maxY)) outside++;
      }
    }
    expect(outside).toBe(0);
  });

  it('has the interstates and highways the map is about', () => {
    for (const ref of ['I-35', 'I-535', 'US 53', 'US 2', 'MN 61', 'MN 23', 'MN 194', 'WI 35']) expect(refs.has(ref), ref).toBe(true);
  });

  it('labels every road with its class and keeps no county or city road but Lake Avenue to the lift bridge', () => {
    const bad = data.roads.filter((r) => {
      if (r.class === 'interstate') return !/^I-\d+$/.test(r.ref);
      if (r.class === 'us') return !/^US \d+$/.test(r.ref);
      if (r.class === 'street') return r.ref !== 'Lake Ave';
      return !/^(MN|WI) \d+$/.test(r.ref);
    });
    expect(bad.map((r) => r.ref)).toEqual([]);
    expect(data.roads.some((r) => r.class === 'street')).toBe(true);
  });

  it('lists every rail operator it knows by a clean name', () => {
    const operators = new Set(data.rails.map((r) => r.operator));
    for (const op of ['BNSF', 'CN', 'CPKC', 'North Shore Scenic']) expect(operators.has(op as never), op).toBe(true);
  });

  it('has bridges over water, with the named landmarks', () => {
    const over = data.bridges.filter((b) => b.overWater);
    expect(over.length).toBeGreaterThan(10);
    const landmarkOverWater = (key: string) => over.some((b) => b.landmark === key);
    expect(landmarkOverWater('blatnik')).toBe(true);
    expect(landmarkOverWater('bong')).toBe(true);
    const aerial = data.bridges.filter((b) => b.landmark === 'aerial-lift');
    expect(aerial).toHaveLength(1);
    expect(aerial[0]?.ways).toContain(39240757);
    expect(aerial[0]?.movable).toBe(true);
    expect(aerial[0]?.name).toBe('Aerial Lift Bridge');
  });

  it('marks a landmark only on the kind of bridge it is', () => {
    // The Oliver Bridge carries a road deck and, by its OSM way, the CN rail deck: exactly one of each.
    const wrong = data.bridges.filter(
      (b) =>
        b.landmark !== undefined &&
        (b.landmark === 'grassy-point' ? b.kind !== 'rail' || !b.movable : b.landmark === 'oliver' ? b.kind === 'rail' && !b.ways.includes(OLIVER_RAIL_WAY) : b.kind !== 'road'),
    );
    expect(wrong).toEqual([]);
    expect(
      data.bridges
        .filter((b) => b.landmark === 'oliver')
        .map((b) => b.kind)
        .sort(),
    ).toEqual(['rail', 'road']);
  });

  it('has the Blatnik Bridge about 2.4 km long and the Bong Bridge about 1.4 km', () => {
    const km = (key: string) => data.bridges.filter((b) => b.landmark === key).map((b) => b.lengthKm);
    expect(km('blatnik').every((l) => l > 2 && l < 3)).toBe(true);
    expect(km('bong').every((l) => l > 1.2 && l < 1.8)).toBe(true);
  });

  it('keeps water spans on the stretches that are water in the height grid', () => {
    // Sample every wet stretch at eight points a segment of the STORED line. The stored line may cut a corner by up to the 10 m
    // tolerance, which at a 52 m cell can leave the water, so a quarter of the samples on water is the bar.
    let spans = 0;
    let offenders = 0;
    for (const line of [...data.roads, ...data.rails]) {
      for (const [a, b] of waterRanges(line.water)) {
        spans++;
        let samples = 0;
        let wet = 0;
        for (let v = a; v < b; v++) {
          const x0 = (line.points[2 * v] as number) / 8;
          const y0 = (line.points[2 * v + 1] as number) / 8;
          const x1 = (line.points[2 * v + 2] as number) / 8;
          const y1 = (line.points[2 * v + 3] as number) / 8;
          for (let k = 0; k < 8; k++) {
            samples++;
            if (isWater(x0 + ((x1 - x0) * (k + 0.5)) / 8, y0 + ((y1 - y0) * (k + 0.5)) / 8)) wet++;
          }
        }
        if (!(wet * 4 >= samples)) offenders++;
      }
    }
    expect(spans).toBeGreaterThan(20);
    expect(offenders).toBe(0);
  });

  it('has water spans on I-535 (the Blatnik Bridge) and on US 2 (the Bong Bridge)', () => {
    expect(data.roads.some((r) => r.ref === 'I-535' && r.water.length > 0)).toBe(true);
    expect(data.roads.some((r) => r.ref === 'US 2' && r.water.length > 0)).toBe(true);
  });

  it('flags a bridge over water only when its line touches a water cell', () => {
    let offenders = 0;
    for (const b of data.bridges) {
      if (!b.overWater) continue;
      let touches = false;
      for (let i = 0; i + 3 < b.points.length && !touches; i += 2) {
        const x0 = (b.points[i] as number) / 8;
        const y0 = (b.points[i + 1] as number) / 8;
        const x1 = (b.points[i + 2] as number) / 8;
        const y1 = (b.points[i + 3] as number) / 8;
        for (let k = 0; k <= 40; k++) if (isWater(x0 + ((x1 - x0) * k) / 40, y0 + ((y1 - y0) * k) / 40)) touches = true;
      }
      if (!touches) offenders++;
    }
    expect(offenders).toBe(0);
  });

  it('counts what it holds', () => {
    expect(data.counts.roads).toBe(data.roads.length);
    expect(data.counts.bridgesOverWater).toBe(data.bridges.filter((b) => b.overWater).length);
  });

  it('records the sources with their credit and licence', () => {
    const byId = new Map(data.sources.map((s) => [s.id, s]));
    for (const id of ['tiger-roads-primary', 'tiger-roads-secondary', 'tiger-rail']) {
      expect(byId.get(id)?.credit).toBe('US Census Bureau TIGER/Line, public domain');
    }
    expect(byId.get('osm-bridges')?.credit).toBe('OpenStreetMap contributors, ODbL');
    expect(byId.get('osm-bridges')?.query).toMatch(/tertiary/);
    // Each source carries the date of its own capture: the `capturedOn` of the manifest of the source that pinned it.
    const wrongDate = data.sources.filter((s) => {
      const entry = manifest.files.find((f) => f.sha256 === s.rawSha256);
      return entry === undefined || s.capturedOn !== (entry.capturedOn ?? manifest.capturedOn);
    });
    expect(wrongDate.map((s) => s.id)).toEqual([]);
  });

  it('was baked from the pinned raw files, the committed terrain and the committed scripts (staleness gate)', () => {
    const stale: string[] = [];
    for (const f of manifest.files) {
      const raw = readFileSync(join(root, f.file));
      if (sha(raw) !== f.sha256 || raw.length !== f.bytes) stale.push(f.file);
    }
    for (const s of data.sources) if (!manifest.files.some((f) => f.sha256 === s.rawSha256)) stale.push(`source ${s.id}`);
    if (sha(pngBytes) !== data.terrain.sha256) stale.push('public/terrain/duluth.png');
    for (const [path, hash] of Object.entries(data.code)) if (sha(readFileSync(join(root, path))) !== hash) stale.push(path);
    expect(stale).toEqual([]);
  });
});
