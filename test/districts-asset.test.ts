import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { overlapAreaKm2, parseDistrictDefinition, parseStreetFile, resolveRing, ringSelfIntersects } from '../scripts/lib/districts.mjs';
import { terrariumMetres } from '../scripts/lib/terrarium.mjs';
import { gridProjector } from '../scripts/lib/vector.mjs';
import { NeighborhoodsJsonSchema, neighborhoodAt, toQuantisedPx } from '../src/scene/neighborhoodData';

// The baked districts (data/authored/areas-v3.json resolved against data/raw/areas-streets-osm.json by scripts/build-neighborhoods.mjs).
const root = join(__dirname, '..');
const data = NeighborhoodsJsonSchema.parse(JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth-neighborhoods.json'), 'utf8')));
const grid = data.grid;
const definition = parseDistrictDefinition(readFileSync(join(root, 'data', 'authored', 'areas-v3.json'), 'utf8'));
// Version 2 stays in the repository as it was; the bake no longer reads it. The tests read it to show what version 3 kept.
const definitionV2 = parseDistrictDefinition(readFileSync(join(root, 'data', 'authored', 'areas-v2.json'), 'utf8'));
type Vertex = (typeof definition)['districts'][number]['ring'][number];
const districtOf = (def: typeof definition, key: string) => {
  const d = def.districts.find((x) => x.key === key);
  if (!d) throw new Error(`no district ${key}`);
  return d;
};
const ringJson = (def: typeof definition, key: string) => districtOf(def, key).ring.map((v: Vertex) => JSON.stringify(v));
const owner = (lat: number, lon: number) => {
  const q = toQuantisedPx(grid, lon, lat);
  return neighborhoodAt(data.neighborhoods, q.xQ, q.yQ)?.label ?? null;
};
const sha = (value: unknown) =>
  createHash('sha256')
    .update(new TextEncoder().encode(JSON.stringify(value)))
    .digest('hex');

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

describe('version 3 of the authored districts', () => {
  const changed = ['goat-hill', 'miller-creek', 'rices-point', 'canal-park'];
  it('is a new version file that says what changed from version 2 and why, and leaves version 2 alone', () => {
    expect(definition.version).toBe(3);
    expect(definition.author).toBe('claude-fable-5-2 (2026-11-30)');
    expect(definition.date).toBe('2026-11-30');
    expect(definition.method).toMatch(/version 2/i);
    expect(definition.method).toMatch(/areas-v2\.json/);
    expect(definitionV2.version).toBe(2);
    expect(definitionV2.districts).toHaveLength(14);
  });
  it('carries the ten unchanged districts over exactly, in the same order', () => {
    const keysV2 = definitionV2.districts.map((d) => d.key);
    expect(definition.districts.map((d) => d.key)).toEqual(keysV2);
    const moved = definition.districts.filter((d) => !changed.includes(d.key) && JSON.stringify(d) !== JSON.stringify(districtOf(definitionV2, d.key)));
    expect(moved.map((d) => d.key)).toEqual([]);
    expect(definition.districts.filter((d) => !changed.includes(d.key))).toHaveLength(10);
    const differing = definition.districts.filter((d) => changed.includes(d.key) && JSON.stringify(d) === JSON.stringify(districtOf(definitionV2, d.key)));
    expect(differing.map((d) => d.key)).toEqual([]);
  });
  it('bakes the ten unchanged districts to exactly the rings the version 2 bake gave them, though the street capture was renewed', () => {
    // Hash of [id, polygons] of Miller Hill, Craft District, HART District, Medical District, Observation Hill, Parkwood, Harbor Highlands,
    // Airpark, Fremont and Indian Point and RiverWest in the baked file before version 3 (version 2 outlines, the 2026-11-29 street capture).
    const ids = [1003, 1004, 1005, 1006, 1008, 1011, 1012, 1013, 1014, 1015];
    const group = data.neighborhoods.filter((n) => ids.includes(n.id)).map((n) => [n.id, n.polygons]);
    expect(group).toHaveLength(10);
    expect(sha(group)).toBe('6c9053f541fd3374199bdea7ede626c7be5052bdc37fab2af75da98a0458d453');
  });
  it("bakes the four redrawn districts to the areas the rings of version 3 give (km2; version 2 gave Canal Park 0.297, Goat Hill 0.23, Rice's Point 1.691, Miller Creek 2.029)", () => {
    const areaOf = (label: string) => data.neighborhoods.find((n) => n.label === label)?.areaKm2;
    expect({ canal: areaOf('Canal Park'), goat: areaOf('Goat Hill'), rices: areaOf("Rice's Point"), creek: areaOf('Miller Creek') }).toEqual({ canal: 0.289, goat: 0.189, rices: 2.104, creek: 1.476 });
  });
  it('draws Goat Hill from Craft District edge up to the Skyline edge and back down Piedmont Avenue, sharing the edge with Craft District', () => {
    const goat = districtOf(definition, 'goat-hill').ring as Vertex[];
    const craft = districtOf(definition, 'craft-district').ring as Vertex[];
    expect(goat).toHaveLength(4);
    expect(JSON.stringify(goat[0])).toBe(JSON.stringify(craft[3])); // West 1st Street x Piedmont Avenue, Craft District's fourth vertex, reused exactly
    expect(JSON.stringify(goat[1])).toBe(JSON.stringify(craft[4])); // West Superior Street x Garfield Avenue, its fifth
    const third = goat[2] as Record<string, unknown>;
    const names = 'cross' in third ? (third.cross as string[]).join(' x ') : 'at';
    expect(['West Skyline Parkway x North 17th Avenue West', 'at']).toContain(names);
    expect(goat[3]).toEqual({ cross: ['West 7th Street', 'Piedmont Avenue'], near: [-92.132, 46.7718] });
  });
  it('trims Miller Creek by two vertices and keeps the two it shares with Miller Hill', () => {
    const creek = ringJson(definition, 'miller-creek');
    const crossesOf = (key: string) => (districtOf(definition, key).ring as Vertex[]).map((v) => ('cross' in v ? v.cross.join(' x ') : 'at'));
    expect(crossesOf('miller-creek')).toEqual([
      'Haines Road x West Arrowhead Road',
      'West Arrowhead Road x Swan Lake Road',
      'West Page Street x Yosemite Avenue',
      'West Page Street x Sundby Road',
      'Miller Trunk Highway x Maple Grove Road',
      'Haines Road x Miller Trunk Highway',
    ]);
    const hill = ringJson(definition, 'miller-hill');
    expect(creek.slice(-2)).toEqual(hill.slice(0, 2).reverse());
    expect((districtOf(definition, 'miller-creek').ring as Vertex[])[1]).toEqual({ cross: ['West Arrowhead Road', 'Swan Lake Road'], near: [-92.158, 46.822] });
  });
  it("moves the tip of Rice's Point north of the v2 tip, adds a bay-side vertex after it, and follows the east dock shore out to the broad end", () => {
    const v3 = districtOf(definition, 'rices-point').ring as Vertex[];
    const v2 = districtOf(definitionV2, 'rices-point').ring as Vertex[];
    // v2 had 7 vertices. v3 keeps the first three and the last two, replaces the v2 harbor vertex at -92.102 (it stood about 800 m inside the dock shore)
    // by three east-shore vertices, moves the tip, and adds one bay vertex after the tip.
    expect(v3).toHaveLength(10);
    expect(v3.slice(0, 3)).toEqual(v2.slice(0, 3));
    expect(v3.slice(-2)).toEqual(v2.slice(-2));
    const tipAt = v3.findIndex((v) => 'why' in v && /tip of the point/.test(v.why));
    expect(tipAt).toBe(6);
    const tip = v3[tipAt] as { at: [number, number] };
    const oldTip = v2[4] as { at: [number, number] };
    expect(tip.at[1]).toBeGreaterThan(oldTip.at[1] + 0.0015); // at least about 170 m north of the old tip, which stood in the water
    expect(v3[7]).toMatchObject({ why: expect.stringMatching(/bay/) });
    const east = v3.slice(3, 6).map((v) => (v as { at: [number, number] }).at[0]);
    expect(Math.max(...east)).toBeGreaterThan(-92.095); // the broad end of the point reaches east of -92.095, where v2 stopped at -92.102
  });
  it('moves the lake end of the Canal Park north pier and leaves the other vertices', () => {
    const v3 = districtOf(definition, 'canal-park').ring as Vertex[];
    const v2 = districtOf(definitionV2, 'canal-park').ring as Vertex[];
    expect(v3).toHaveLength(v2.length);
    const diff = v3.map((v, i) => (JSON.stringify(v) === JSON.stringify(v2[i]) ? -1 : i)).filter((i) => i >= 0);
    expect(diff).toEqual([3]);
    expect(v3[3]).toMatchObject({ why: expect.stringMatching(/north pier/) });
  });
});

describe('the shoreline vertices stand on land by the page water test', () => {
  const heightOverLake = (() => {
    const gridJson = JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth.json'), 'utf8')) as { waterLevelM: number };
    const png = PNG.sync.read(readFileSync(join(root, 'public', 'terrain', 'duluth.png')));
    const project = gridProjector(grid);
    return (lon: number, lat: number) => {
      const [x, y] = project(lon, lat);
      const at = (Math.floor(y) * png.width + Math.floor(x)) * 4;
      return terrariumMetres(png.data[at] ?? 0, png.data[at + 1] ?? 0, png.data[at + 2] ?? 0) - gridJson.waterLevelM;
    };
  })();
  const WATER_ABOVE_M = 0.6; // a point less than this far over the lake level is water (the bake's WATER_ABOVE_M, `wxWater` in src/scene/weatherGlsl.ts)
  it("puts every vertex version 3 adds or moves on land: the Rice's Point tip and bay vertex and the Canal Park pier end", () => {
    const fresh: string[] = [];
    for (const key of ['rices-point', 'canal-park']) {
      const before = new Set(districtOf(definitionV2, key).ring.map((v: Vertex) => JSON.stringify(v)));
      for (const v of districtOf(definition, key).ring as Vertex[]) {
        if (before.has(JSON.stringify(v)) || !('at' in v)) continue;
        if (!(heightOverLake(v.at[0], v.at[1]) >= WATER_ABOVE_M)) fresh.push(`${key} ${v.at.join(',')}: ${heightOverLake(v.at[0], v.at[1]).toFixed(2)} m over the lake`);
      }
    }
    expect(fresh).toEqual([]);
  });
});

describe('the resolved outlines of the districts', () => {
  const ways = parseStreetFile(readFileSync(join(root, 'data', 'raw', 'areas-streets-osm.json'), 'utf8')).elements;
  // Kilometres east and north of a fixed point, so a ring's edges and overlaps are measured in true proportions.
  const KM = 111.32;
  const kx = KM * Math.cos((46.78 * Math.PI) / 180);
  const rings = definition.districts.map((d) => ({ key: d.key, km: resolveRing(d, ways, 15).map(([lon, lat]: [number, number]) => [(lon + 92) * kx, (lat - 46.7) * KM] as [number, number]) }));
  it('has no ring that crosses itself', () => {
    expect(rings.filter((r) => ringSelfIntersects(r.km)).map((r) => r.key)).toEqual([]);
  });
  it('has no two districts that share more than a sliver of ground', () => {
    const SLIVER_KM2 = 0.005;
    const heavy: string[] = [];
    for (let i = 0; i < rings.length; i++)
      for (let j = i + 1; j < rings.length; j++) {
        const a = rings[i]!;
        const b = rings[j]!;
        const km2 = overlapAreaKm2(a.km, b.km, 1, 0.015);
        if (km2 > SLIVER_KM2) heavy.push(`${a.key} and ${b.key}: ${km2.toFixed(4)} km2`);
      }
    expect(heavy).toEqual([]);
  });
});
