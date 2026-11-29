import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDistrictDefinition } from '../scripts/lib/districts.mjs';
import { NeighborhoodsJsonSchema, neighborhoodAt, toQuantisedPx } from '../src/scene/neighborhoodData';

// The baked districts (data/authored/areas-v2.json resolved against data/raw/areas-streets-osm.json by scripts/build-neighborhoods.mjs).
const root = join(__dirname, '..');
const data = NeighborhoodsJsonSchema.parse(JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth-neighborhoods.json'), 'utf8')));
const grid = data.grid;
const definition = parseDistrictDefinition(readFileSync(join(root, 'data', 'authored', 'areas-v2.json'), 'utf8'));
const owner = (lat: number, lon: number) => {
  const q = toQuantisedPx(grid, lon, lat);
  return neighborhoodAt(data.neighborhoods, q.xQ, q.yQ)?.label ?? null;
};
const sha = (value: unknown) => createHash('sha256').update(new TextEncoder().encode(JSON.stringify(value))).digest('hex');

describe('the districts in the baked file', () => {
  it('bakes all 14 districts of the definition as unofficial areas with the preposition each asks for', () => {
    expect(definition.districts).toHaveLength(14);
    const bad = definition.districts.filter((d) => {
      const n = data.neighborhoods.find((a) => a.label === d.label);
      return !n || n.kind !== 'unofficial' || n.prep !== d.prep;
    });
    expect(bad.map((d) => d.key)).toEqual([]);
  });
  it('puts every OpenStreetMap node of a district in that district (both nodes of Fremont and Indian Point)', () => {
    const misses: string[] = [];
    let nodes = 0;
    for (const d of definition.districts)
      for (const n of d.nodes) {
        nodes++;
        const got = owner(n.lat, n.lon);
        if (got !== d.label) misses.push(`${n.name}: ${got}`);
      }
    expect(nodes).toBe(15); // 12 districts with one node, Fremont and Indian Point with two, and the mall for Miller Hill
    expect(misses).toEqual([]);
  });
  it('keeps the mall in Miller Hill and the lakefront in Canal Park', () => {
    expect(owner(46.8036, -92.1594)).toBe('Miller Hill');
    expect(owner(46.781, -92.095)).toBe('Canal Park');
  });
  it('leaves Duluth Heights and downtown Duluth to their official neighborhoods', () => {
    expect(owner(46.776, -92.125)).toBe('Duluth Heights');
    expect(owner(46.7867, -92.1005)).toBe('Downtown');
  });
  it('leaves the Superior neighborhoods, the towns and the official outlines exactly as they were before the districts', () => {
    // Hashes of [id, polygons] of each group in the baked file at commit 9053271, the last bake before the districts.
    const group = (kinds: string[]) => data.neighborhoods.filter((n) => kinds.includes(n.kind)).map((n) => [n.id, n.polygons]);
    expect(group(['town', 'town-neighborhood'])).toHaveLength(38);
    expect(sha(group(['town', 'town-neighborhood']))).toBe('84393fa210dd7448fd04041d2b374bb0ee328cbbc4c1aab6b025e62fd41c1d79');
    expect(sha(group(['official']))).toBe('8d1c864a1a1efe430ac8541f3b473f3c6a06524d9d9f92d58f05681053459b2e');
  });
});
