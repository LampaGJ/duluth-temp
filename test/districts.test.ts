import { describe, expect, it } from 'vitest';
import {
  missingStreetNames,
  overlapAreaKm2,
  parseDistrictDefinition,
  parseOverpassStreets,
  parseStreetFile,
  reducedStreetElements,
  resolveCross,
  resolveRing,
  ringSelfIntersects,
  streetQuery,
} from '../scripts/lib/districts.mjs';

type Way = { type: 'way'; id: number; tags: { name: string; highway: string }; geometry: { lat: number; lon: number }[] };
const way = (id: number, name: string, pts: [number, number][]): Way => ({ type: 'way', id, tags: { name, highway: 'residential' }, geometry: pts.map(([lon, lat]) => ({ lat, lon })) });

// About 76 m per 0.001 degree of longitude and 111 m per 0.001 degree of latitude here.
const ns = way(1, 'North Street', [
  [-92.1, 46.78],
  [-92.1, 46.79],
]);
const ew = way(2, 'East Street', [
  [-92.105, 46.785],
  [-92.095, 46.785],
]);
const ewTwice = way(3, 'Loop Road', [
  [-92.105, 46.781],
  [-92.095, 46.781],
  [-92.095, 46.789],
  [-92.105, 46.789],
]);
const short = way(4, 'Short Street', [
  [-92.105, 46.783],
  [-92.1001, 46.783],
]); // stops about 8 m short of North Street
const far = way(5, 'Far Street', [
  [-92.105, 46.787],
  [-92.101, 46.787],
]); // stops about 76 m short

describe('resolveCross', () => {
  it('finds the crossing of two named ways', () => {
    const p = resolveCross([ns, ew], ['North Street', 'East Street'], { lat: 46.785, lon: -92.1 }, 15);
    expect(p.lon).toBeCloseTo(-92.1, 6);
    expect(p.lat).toBeCloseTo(46.785, 6);
  });
  it('takes the crossing nearest the hint when the pair crosses more than once', () => {
    const south = resolveCross([ns, ewTwice], ['North Street', 'Loop Road'], { lat: 46.782, lon: -92.1 }, 15);
    const north = resolveCross([ns, ewTwice], ['North Street', 'Loop Road'], { lat: 46.788, lon: -92.1 }, 15);
    expect(south.lat).toBeCloseTo(46.781, 6);
    expect(north.lat).toBeCloseTo(46.789, 6);
  });
  it('snaps a way that stops a few metres short', () => {
    const p = resolveCross([ns, short], ['North Street', 'Short Street'], { lat: 46.783, lon: -92.1 }, 15);
    expect(p.lat).toBeCloseTo(46.783, 5);
    expect(Math.abs(p.lon + 92.1)).toBeLessThan(0.0002);
  });
  it('refuses a pair that does not meet within the tolerance, naming the pair', () => {
    expect(() => resolveCross([ns, far], ['North Street', 'Far Street'], { lat: 46.787, lon: -92.1 }, 15)).toThrow(/North Street.*Far Street/);
  });
  it('refuses a street name the capture does not hold', () => {
    expect(() => resolveCross([ns], ['North Street', 'Nowhere Lane'], { lat: 46.787, lon: -92.1 }, 15)).toThrow(/Nowhere Lane/);
  });
});

describe('resolveRing', () => {
  it('resolves cross and at vertices in order, naming the district in an error', () => {
    const district = {
      key: 'test',
      label: 'Test',
      nodes: [{ name: 'Test', lat: 46.785, lon: -92.1 }],
      ring: [{ cross: ['North Street', 'East Street'] }, { at: [-92.09, 46.785], why: 'shore' }, { at: [-92.09, 46.79], why: 'shore' }],
    };
    const ring = resolveRing(district, [ns, ew], 15);
    expect(ring).toHaveLength(3);
    expect(ring[1]).toEqual([-92.09, 46.785]);
    const bad = { ...district, key: 'bad', ring: [{ cross: ['North Street', 'Far Street'] }, ...district.ring.slice(1)] };
    expect(() => resolveRing(bad, [ns, far], 15)).toThrow(/bad/);
  });
});

describe('ring checks', () => {
  it('finds a self-intersecting ring and passes a simple one', () => {
    expect(
      ringSelfIntersects([
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ]),
    ).toBe(false);
    expect(
      ringSelfIntersects([
        [0, 0],
        [1, 1],
        [1, 0],
        [0, 1],
      ]),
    ).toBe(true);
  });
  it('measures the overlap of two rings and gives zero for rings that share an edge', () => {
    const a = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    const b = [
      [10, 0],
      [20, 0],
      [20, 10],
      [10, 10],
    ];
    const c = [
      [5, 0],
      [15, 0],
      [15, 10],
      [5, 10],
    ];
    expect(overlapAreaKm2(a, b, 1, 0.5)).toBe(0);
    expect(overlapAreaKm2(a, c, 1, 0.5)).toBeCloseTo(50, 0);
  });
});

describe('street query', () => {
  it('asks for exactly the named highway ways in the box, tags and geometry only, with regex characters escaped', () => {
    const q = streetQuery(['Lake Avenue', 'I-35 (South)'], { south: 46.7, west: -92.2, north: 46.8, east: -92.1 });
    expect(q).toContain('way["highway"]["name"~"^(I-35 \\\\(South\\\\)|Lake Avenue)$"](46.7,-92.2,46.8,-92.1);');
    expect(q).toContain('out tags geom;');
    expect(q).not.toMatch(/meta/);
  });
  it('names every street the definition uses that the answer lacks', () => {
    expect(missingStreetNames(['A', 'B', 'C'], [{ tags: { name: 'B' } }])).toEqual(['A', 'C']);
  });
});

describe('parse', () => {
  const def = {
    format: 'duluth-authored-districts',
    version: 2,
    author: 'someone (2026-11-29)',
    date: '2026-11-29',
    method: 'a method sentence long enough',
    districts: [
      {
        key: 'test',
        label: 'Test',
        prep: 'in the',
        nodes: [{ name: 'Test', lat: 46.785, lon: -92.1 }],
        basis: 'a basis sentence long enough',
        ring: [{ cross: ['A', 'B'] }, { cross: ['B', 'C'], near: [-92.1, 46.7] }, { at: [-92.1, 46.7], why: 'shore' }],
      },
    ],
  };
  it('reads a definition and refuses an unknown field', () => {
    expect(parseDistrictDefinition(JSON.stringify(def)).districts).toHaveLength(1);
    expect(() => parseDistrictDefinition(JSON.stringify({ ...def, extra: 1 }))).toThrow();
    const badVertex = structuredClone(def);
    (badVertex.districts[0]!.ring[2] as Record<string, unknown>).uid = 1;
    expect(() => parseDistrictDefinition(JSON.stringify(badVertex))).toThrow();
  });
  it('reduces an Overpass answer to name and highway tags and geometry, and the reduced file is strict', () => {
    const body = {
      version: 0.6,
      generator: 'g',
      osm3s: { timestamp_osm_base: '2026-11-29T00:00:00Z', copyright: 'c' },
      elements: [{ ...ew, bounds: { minlat: 0, minlon: 0, maxlat: 1, maxlon: 1 }, tags: { name: 'East Street', highway: 'residential', surface: 'asphalt' } }, ns],
    };
    const parsed = parseOverpassStreets(JSON.stringify(body));
    const text = reducedStreetElements(parsed.elements);
    const back = parseStreetFile(text);
    expect(back.elements.map((e: Way) => e.id)).toEqual([1, 2]);
    expect(back.elements[1]?.tags).toEqual({ name: 'East Street', highway: 'residential' });
    expect(() => parseStreetFile(JSON.stringify({ elements: [{ ...ns, user: 'x' }] }))).toThrow();
  });
});
