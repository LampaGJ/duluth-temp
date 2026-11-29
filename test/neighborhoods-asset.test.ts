import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NeighborhoodsJsonSchema, gridMismatch, neighborhoodAt, pointInPolygons } from '../src/scene/neighborhoodData';

// The committed bake (scripts/build-neighborhoods.mjs) checked against the files it was cut for.
const root = join(__dirname, '..');
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const bytes = readFileSync(join(root, 'public', 'terrain', 'duluth-neighborhoods.json'));
const data = NeighborhoodsJsonSchema.parse(JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth-neighborhoods.json'), 'utf8')));
const grid = JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth.json'), 'utf8')) as { zoom: number; originPx: { x: number; y: number }; width: number; height: number };
const manifest = JSON.parse(readFileSync(join(root, 'data', 'raw', 'neighborhoods-inputs.json'), 'utf8')) as { sha256: string; bytes: number; features: number; capturedOn: string; credit: string; licence: string };

describe('baked neighborhoods', () => {
  it('stays under the byte budget', () => {
    expect(bytes.length).toBeLessThanOrEqual(160_000);
  });

  it('parses with the page schema and was cut for the committed elevation grid', () => {
    expect(gridMismatch(data.grid, grid)).toBeNull();
    expect(data.quantum).toBe(8);
  });

  it('holds the 31 neighborhoods, each once, with the display names', () => {
    expect(data.neighborhoods).toHaveLength(31);
    expect(new Set(data.neighborhoods.map((n) => n.name)).size).toBe(31);
    const label = (name: string) => data.neighborhoods.find((n) => n.name === name)?.label;
    expect(label('CBD')).toBe('Downtown');
    expect(label('Morley Hts/Parkview')).toBe('Morley Heights / Parkview');
    expect(label('Fond Du Lac')).toBe('Fond du Lac');
    expect(label('Lincoln Park')).toBe('Lincoln Park');
  });

  it('keeps every coordinate inside the grid', () => {
    const maxX = grid.width * 8;
    const maxY = grid.height * 8;
    let outside = 0;
    for (const n of data.neighborhoods) {
      for (const polygon of n.polygons) {
        for (const ring of polygon) {
          for (let i = 0; i < ring.length; i += 2) {
            const x = ring[i] as number;
            const y = ring[i + 1] as number;
            if (!(x >= 0 && x <= maxX && y >= 0 && y <= maxY)) outside++;
          }
        }
      }
    }
    expect(outside).toBe(0);
  });

  it('puts every anchor inside its own polygons', () => {
    const bad = data.neighborhoods.filter((n) => !pointInPolygons(n.anchor.x, n.anchor.y, n.polygons));
    expect(bad.map((n) => n.name)).toEqual([]);
    // and in no other neighborhood
    const wrong = data.neighborhoods.filter((n) => neighborhoodAt(data.neighborhoods, n.anchor.x, n.anchor.y)?.id !== n.id);
    expect(wrong.map((n) => n.name)).toEqual([]);
  });

  it('gives every neighborhood room for a label and an angle in (-90, 90]', () => {
    const bad = data.neighborhoods.filter((n) => !(n.lengthKm > 0 && n.widthKm > 0 && n.lengthKm >= n.widthKm * 0.5 && n.angleDeg > -90 && n.angleDeg <= 90 && n.areaKm2 > 0));
    expect(bad.map((n) => n.name)).toEqual([]);
  });

  it('adds up: the 31 outlines cover about 186 km2 (Duluth is about 225 km2 with its harbor water)', () => {
    const total = data.neighborhoods.reduce((s, n) => s + n.areaKm2, 0);
    expect(total).toBeGreaterThan(160);
    expect(total).toBeLessThan(215);
  });

  it('counts what it holds', () => {
    let polygons = 0;
    let rings = 0;
    let points = 0;
    for (const n of data.neighborhoods) {
      polygons += n.polygons.length;
      for (const p of n.polygons) {
        rings += p.length;
        for (const r of p) points += r.length / 2;
      }
    }
    expect(data.counts).toEqual({ neighborhoods: 31, polygons, rings, points });
  });

  it('records where the data came from and the credit and licence', () => {
    expect(data.source.credit).toBe('City of Duluth Planning Division');
    expect(data.source.licence).toBe('CC BY-NC-ND');
    expect(data.source.rawSha256).toBe(manifest.sha256);
    expect(data.source.capturedOn).toBe(manifest.capturedOn);
  });

  it('was baked from the pinned raw file, by the committed scripts (staleness gate)', () => {
    const raw = readFileSync(join(root, 'data', 'raw', 'neighborhoods.geojson'));
    expect(sha(raw)).toBe(manifest.sha256);
    expect(raw.length).toBe(manifest.bytes);
    const stale: string[] = [];
    for (const [path, hash] of Object.entries(data.code)) if (sha(readFileSync(join(root, path))) !== hash) stale.push(path);
    expect(stale).toEqual([]);
  });
});
