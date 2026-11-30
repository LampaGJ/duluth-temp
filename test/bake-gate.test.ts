import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertPageCanRead, parseTerrainSidecar } from '../scripts/lib/bake-gate.mjs';
import { AirportsJsonSchema } from '../src/scene/airportData';
import { BuildingsJsonSchema } from '../src/scene/buildingData';
import { CanopyMapJsonSchema } from '../src/scene/forest';
import { LinesJsonSchema } from '../src/scene/lineData';
import { NeighborhoodsJsonSchema } from '../src/scene/neighborhoodData';
import { PhotoJsonSchema } from '../src/scene/photo';
import { OuterTerrainJsonSchema, TerrainJsonSchema } from '../src/scene/terrain';

// The two ends of the bake boundary (scripts/lib/bake-gate.mjs): a bake parses the elevation sidecar it reads with the page's own schema, and
// parses the file it is about to write with the page's own schema for that file, so a defect stops the script that made it.

const root = join(__dirname, '..');
const terrain = (name: string) => readFileSync(join(root, 'public', 'terrain', name), 'utf8');

/** Every baked file the page parses, with the schema the page parses it with. */
const ARTIFACTS = [
  ['duluth-neighborhoods.json', NeighborhoodsJsonSchema, 'neighborhoods'],
  ['duluth-lines.json', LinesJsonSchema, 'roads'],
  ['duluth-buildings.json', BuildingsJsonSchema, 'counts'],
  ['duluth-airports.json', AirportsJsonSchema, 'runways'],
  ['duluth-canopy.json', CanopyMapJsonSchema, 'grid'],
  ['duluth-outer-canopy.json', CanopyMapJsonSchema, 'grid'],
  ['duluth-photo.json', PhotoJsonSchema, 'grid'],
  ['duluth-outer-photo.json', PhotoJsonSchema, 'grid'],
  ['duluth.json', TerrainJsonSchema, 'originPx'],
  ['duluth-outer.json', OuterTerrainJsonSchema, 'originPx'],
] as const;

/** The file's text with one top-level key renamed (the upstream-rename defect). */
function renamed(text: string, key: string): string {
  const value = JSON.parse(text) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k === key ? `${key}_renamed` : k] = v;
  return JSON.stringify(out);
}

describe('the output gate (a bake parses what it is about to write with the page schema)', () => {
  it('lets every committed artifact through, so the gate refuses nothing the page reads', () => {
    const refused: string[] = [];
    for (const [file, schema] of ARTIFACTS) {
      try {
        assertPageCanRead(schema, terrain(file), `public/terrain/${file}`);
      } catch (err) {
        refused.push(`${file}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    expect(refused).toEqual([]);
  });

  it('fires on a renamed top-level key of each artifact, and the message names the key that arrived and the file', () => {
    const notRefused: string[] = [];
    const unclear: string[] = [];
    for (const [file, schema, key] of ARTIFACTS) {
      try {
        assertPageCanRead(schema, renamed(terrain(file), key), `public/terrain/${file}`);
        notRefused.push(file);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!message.includes(`${key}_renamed`) || !message.includes(`public/terrain/${file}`) || !/STOP/.test(message)) unclear.push(`${file}: ${message}`);
      }
    }
    expect(notRefused).toEqual([]);
    expect(unclear).toEqual([]);
  });

  it('fires on a value of the wrong kind, naming the path inside the file', () => {
    const value = JSON.parse(terrain('duluth-lines.json'));
    value.roads[0].class = 'cart-track';
    expect(() => assertPageCanRead(LinesJsonSchema, JSON.stringify(value), 'public/terrain/duluth-lines.json')).toThrow(/roads[\s\S]*class/);
  });

  it('fires on text that is not JSON, and on an empty file, rather than passing an empty list', () => {
    expect(() => assertPageCanRead(LinesJsonSchema, '<html>', 'x.json')).toThrow(/not JSON/);
    expect(() => assertPageCanRead(LinesJsonSchema, '', 'x.json')).toThrow(/not JSON/);
    expect(() => assertPageCanRead(NeighborhoodsJsonSchema, '{}', 'x.json')).toThrow(/observed top-level keys: \[\]/);
  });
});

describe('the elevation sidecar gate (a bake parses the sidecar it reads with the page schema)', () => {
  it('returns the grid the bakes read and the hash of the PNG for the committed inner and outer sidecars', () => {
    const inner = parseTerrainSidecar(TerrainJsonSchema, terrain('duluth.json'), 'public/terrain/duluth.json');
    expect(inner).toMatchObject({ zoom: 11, width: 875, height: 745, originPx: { x: 127503, y: 184512 } });
    expect(inner.outputSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(typeof inner.waterLevelM).toBe('number');
    const outer = parseTerrainSidecar(OuterTerrainJsonSchema, terrain('duluth-outer.json'), 'public/terrain/duluth-outer.json');
    expect(outer.discRadiusInnerWidths).toBeGreaterThan(0);
    expect(outer.outputSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('fires when a field the bakes read is renamed, naming what arrived', () => {
    expect(() => parseTerrainSidecar(TerrainJsonSchema, renamed(terrain('duluth.json'), 'originPx'), 'public/terrain/duluth.json')).toThrow(
      /originPx[\s\S]*originPx_renamed|originPx_renamed[\s\S]*originPx/,
    );
    expect(() => parseTerrainSidecar(TerrainJsonSchema, renamed(terrain('duluth.json'), 'width'), 'public/terrain/duluth.json')).toThrow(/width_renamed/);
  });

  it('fires when the hash of the PNG is missing or not a hash, which the page schema does not carry', () => {
    expect(() => parseTerrainSidecar(TerrainJsonSchema, renamed(terrain('duluth.json'), 'outputSha256'), 'public/terrain/duluth.json')).toThrow(/outputSha256/);
    const value = JSON.parse(terrain('duluth.json'));
    value.outputSha256 = 'not-a-hash';
    expect(() => parseTerrainSidecar(TerrainJsonSchema, JSON.stringify(value), 'public/terrain/duluth.json')).toThrow(/outputSha256/);
  });

  it('fires when the outer sidecar loses its disc radius (the inner schema would accept it)', () => {
    expect(() => parseTerrainSidecar(OuterTerrainJsonSchema, renamed(terrain('duluth-outer.json'), 'discRadiusInnerWidths'), 'public/terrain/duluth-outer.json')).toThrow(/discRadiusInnerWidths/);
  });
});

describe('the page schemas load under plain Node (what the bakes run on)', () => {
  it('scripts/lib/page-schemas.mjs imports every page schema the bakes need, with no copy of any', () => {
    const source = `
      import * as page from './scripts/lib/page-schemas.mjs';
      const names = ['TerrainJsonSchema','OuterTerrainJsonSchema','NeighborhoodsJsonSchema','LinesJsonSchema','BuildingsJsonSchema','AirportsJsonSchema','CanopyMapJsonSchema','PhotoJsonSchema'];
      const missing = names.filter((n) => typeof page[n]?.safeParse !== 'function');
      console.log(JSON.stringify({ missing, decode: typeof page.decodeBuildings }));
    `;
    const out = execFileSync('node', ['--input-type=module', '-e', source], { cwd: root, encoding: 'utf8' });
    expect(JSON.parse(out)).toEqual({ missing: [], decode: 'function' });
  });
});
