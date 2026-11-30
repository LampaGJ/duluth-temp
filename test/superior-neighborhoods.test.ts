import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSourcePin } from '../scripts/lib/update/pinned.mjs';
import { SUPERIOR_NEIGHBORHOOD_LABELS, landRemainder, parseSuperiorNeighborhoods, superiorNeighborhoodLabel } from '../scripts/lib/areas.mjs';
import type { Pt } from '../scripts/lib/vector.mjs';
import { hoodTableRows, placePhrase } from '../src/scene/hoods';
import { placesCoveredByAreas } from '../src/scene/places';
import { NeighborhoodsJsonSchema, neighborhoodAt, toQuantisedPx } from '../src/scene/neighborhoodData';

// The City of Superior's 9 official neighborhoods: the capture boundary, the name mapping, and the baked file.

const ring = [
  [-92.1, 46.72],
  [-92.09, 46.72],
  [-92.09, 46.73],
  [-92.1, 46.72],
];
const feature = (props: unknown, id: unknown = 1, geometry: unknown = { type: 'Polygon', coordinates: [ring] }) => ({ type: 'Feature', id, properties: props, geometry });
const collection = (features: unknown[], extra: object = {}) => JSON.stringify({ type: 'FeatureCollection', features, ...extra });

describe('Superior neighborhoods capture boundary', () => {
  it('accepts a polygon with an OBJECTID and a neighborhood name only', () => {
    const out = parseSuperiorNeighborhoods(collection([feature({ OBJECTID: 1, NBRHOOD: 'CBD' })]));
    expect(out.features[0]?.properties).toEqual({ OBJECTID: 1, NBRHOOD: 'CBD' });
  });
  it('refuses any other attribute (an editor name would be one), an empty answer, a truncated one and a repeated OBJECTID', () => {
    expect(() => parseSuperiorNeighborhoods(collection([feature({ OBJECTID: 1, NBRHOOD: 'CBD', created_user: 'x' })]))).toThrow();
    expect(() => parseSuperiorNeighborhoods(collection([feature({ OBJECTID: 1, NBRHOOD: 'CBD', ID: 0 })]))).toThrow();
    expect(() => parseSuperiorNeighborhoods(collection([]))).toThrow();
    expect(() => parseSuperiorNeighborhoods(collection([feature({ OBJECTID: 1, NBRHOOD: 'CBD' })], { exceededTransferLimit: true }))).toThrow(/truncated/);
    expect(() => parseSuperiorNeighborhoods(collection([feature({ OBJECTID: 1, NBRHOOD: '' })]))).toThrow();
    expect(() => parseSuperiorNeighborhoods(collection([feature({ OBJECTID: 1, NBRHOOD: 'CBD' }), feature({ OBJECTID: 1, NBRHOOD: 'East End' })]))).toThrow(/OBJECTID/);
  });
});

describe('Superior neighborhood labels', () => {
  it('names all 9 raw values explicitly, with the three that need cleaning', () => {
    expect([...SUPERIOR_NEIGHBORHOOD_LABELS.keys()].sort()).toEqual(['Allouez\\Itasca', 'Billings Park', 'CBD', 'Central Park', 'East End', 'NorthEnd', 'Pattison School', 'SouthEnd', 'Wade Bowl']);
    expect(superiorNeighborhoodLabel('CBD')).toBe('Downtown Superior'); // "Downtown" is already the label of Duluth's CBD
    expect(superiorNeighborhoodLabel('NorthEnd')).toBe('North End');
    expect(superiorNeighborhoodLabel('SouthEnd')).toBe('South End');
    expect(superiorNeighborhoodLabel('Allouez\\Itasca')).toBe('Allouez-Itasca');
    expect(superiorNeighborhoodLabel('Billings Park')).toBe('Billings Park');
  });
  it('stops on a raw value it does not know, so a rename upstream cannot pass quietly', () => {
    expect(() => superiorNeighborhoodLabel('Northend')).toThrow(/Northend/);
    expect(() => superiorNeighborhoodLabel('')).toThrow();
  });
});

const square = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

describe('land left of a town after the neighborhoods are cut out of it', () => {
  const opts = { step: 0.5, kmPerPx: 1 };
  it('measures the whole town when nothing cuts it, and the other half when a neighborhood takes one', () => {
    const town = [[square(0, 0, 10, 10)]];
    expect(landRemainder(town, [], () => true, opts)).toMatchObject({ remainderKm2: 100, landKm2: 100, waterKm2: 0 });
    const half = landRemainder(town, [[square(0, 0, 5, 10)]], () => true, opts);
    expect(half).toMatchObject({ remainderKm2: 50, landKm2: 50, waterKm2: 0, largestLandPieceKm2: 50 });
  });
  it('counts water apart from land, and finds the largest piece of land', () => {
    const town = [[square(0, 0, 10, 10)]];
    // a strip of water (y 4 to 6) splits the remainder in two land pieces of 40 (the top is 4 deep, the bottom 4 deep, 10 wide)
    const isLand = (_x: number, y: number) => y < 4 || y >= 6;
    const out = landRemainder(town, [], isLand, opts);
    expect(out).toMatchObject({ remainderKm2: 100, landKm2: 80, waterKm2: 20, largestLandPieceKm2: 40 });
  });
  it('leaves out a hole of the town, and the ground under a neighborhood that sticks out past the town', () => {
    const ring = square(0, 0, 10, 10);
    const hole = square(2, 2, 4, 4);
    expect(landRemainder([[ring, hole]], [], () => true, opts).remainderKm2).toBe(96);
    expect(landRemainder([[ring]], [[square(-5, -5, 5, 15)]], () => true, opts).remainderKm2).toBe(50);
  });
});

const root = join(__dirname, '..');
const text = readFileSync(join(root, 'public', 'terrain', 'duluth-neighborhoods.json'), 'utf8');
const data = NeighborhoodsJsonSchema.parse(JSON.parse(text));
const grid = JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth.json'), 'utf8')) as { zoom: number; originPx: { x: number; y: number }; width: number; height: number };
// The pin of the registry source neighborhoods-superior: its updater manifest (scripts/lib/update/pinned.mjs).
const pin = readSourcePin('neighborhoods-superior', { readText: (rel) => readFileSync(join(root, rel), 'utf8') });
const manifest = { files: [{ file: pin.file, sha256: pin.sha256, bytes: pin.bytes, features: pin.records, credit: pin.credit }] };
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const hoods = data.neighborhoods.filter((n) => n.kind === 'town-neighborhood');

describe('baked Superior neighborhoods', () => {
  it('holds the 9 neighborhoods with clean labels and the ids 2000 plus the OBJECTID', () => {
    expect(hoods.map((n) => n.label).sort()).toEqual(['Allouez-Itasca', 'Billings Park', 'Central Park', 'Downtown Superior', 'East End', 'North End', 'Pattison School', 'South End', 'Wade Bowl']);
    expect(hoods.map((n) => n.id).sort((a, b) => a - b)).toEqual([2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008, 2009]);
    expect(hoods.find((n) => n.name === 'CBD')?.id).toBe(2001);
    expect(hoods.every((n) => n.prep === 'in')).toBe(true);
  });
  it('ranks them above the towns and below no other kind that holds their ground', () => {
    const town = data.precedence.indexOf('town');
    expect(data.precedence.indexOf('town-neighborhood')).toBeGreaterThanOrEqual(0);
    expect(data.precedence.indexOf('town-neighborhood')).toBeLessThan(town);
    expect(hoods.filter((n) => n.rank !== data.precedence.indexOf('town-neighborhood')).length).toBe(0);
  });
  it('resolves downtown Superior, Billings Park and the East End to a Superior neighborhood', () => {
    const owner = (lat: number, lon: number) => {
      const q = toQuantisedPx(grid, lon, lat);
      return neighborhoodAt(data.neighborhoods, q.xQ, q.yQ);
    };
    expect(owner(46.7208, -92.104)?.kind).toBe('town-neighborhood');
    expect(owner(46.715, -92.135)?.kind).toBe('town-neighborhood');
    expect(owner(46.7, -92.06)?.kind).toBe('town-neighborhood');
  });
  it('leaves Hermantown, the unofficial Duluth areas and Duluth Heights as they were', () => {
    const label = (lat: number, lon: number) => {
      const q = toQuantisedPx(grid, lon, lat);
      return neighborhoodAt(data.neighborhoods, q.xQ, q.yQ)?.label ?? null;
    };
    expect(label(46.806, -92.238)).toBe('Hermantown');
    expect(label(46.842, -92.194)).toBe('Airport');
    expect(label(46.8036, -92.1594)).toBe('Miller Hill');
    expect(label(46.781, -92.095)).toBe('Canal Park');
    expect(label(46.776, -92.125)).toBe('Duluth Heights');
  });
  it('reads naturally in the place phrase, lists in its own table group, and leaves the plain Superior place label on the map', () => {
    const lookup = { neighborhoods: data.neighborhoods, grid: data.grid };
    expect(placePhrase({ lat: 46.715, lon: -92.135 }, lookup)).toBe('in Billings Park');
    expect(placePhrase({ lat: 46.7208, lon: -92.104 }, lookup)).toBe('in Downtown Superior');
    const rows = hoodTableRows(data.neighborhoods, [], 'C').filter((r) => r.kind === 'town-neighborhood');
    expect(rows.map((r) => r.name)).toEqual(['Allouez-Itasca', 'Billings Park', 'Central Park', 'Downtown Superior', 'East End', 'North End', 'Pattison School', 'South End', 'Wade Bowl']);
    // no flag is named Superior, so the plain label stays and the city is still named on the map
    expect(placesCoveredByAreas(data.neighborhoods).has('Superior')).toBe(false);
    expect(data.neighborhoods.some((n) => n.label === 'Superior')).toBe(false);
  });
  it('records what was left of the replaced town: under 3 km2 of land, so the town area is dropped', () => {
    const replaced = (JSON.parse(text) as { replaced: { town: string; landKm2: number; remainderKm2: number; waterKm2: number }[] }).replaced;
    expect(replaced).toHaveLength(1);
    expect(replaced[0]?.town).toBe('Superior city');
    expect(replaced[0]?.landKm2).toBeLessThan(3);
    expect(replaced[0]?.waterKm2).toBeGreaterThan(replaced[0]?.landKm2 ?? 0);
  });
  it('pins its raw file in the manifest and the header, and credits the City of Superior and Douglas County', () => {
    const entry = manifest.files.find((f) => f.file === 'data/raw/areas-superior-neighborhoods.geojson');
    expect(entry).toBeDefined();
    const raw = readFileSync(join(root, 'data', 'raw', 'areas-superior-neighborhoods.geojson'));
    expect(sha(raw)).toBe(entry?.sha256);
    expect(raw.length).toBe(entry?.bytes);
    expect(entry?.features).toBe(9);
    expect(entry?.credit).toBe('City of Superior and Douglas County, Wisconsin GIS');
    const source = data.sources.find((s) => s.name === 'superior-neighborhoods');
    expect(source).toMatchObject({ kind: 'town-neighborhood', credit: 'City of Superior and Douglas County, Wisconsin GIS' });
    expect(source?.inputs[0]?.sha256).toBe(entry?.sha256);
  });
  it('carries nothing personal in the raw file or the manifest', () => {
    const forbidden = /@|_user|created_|edited|uid|changeset|timestamp/;
    const hits = ['data/raw/areas-superior-neighborhoods.geojson', 'data/raw/neighborhoods-superior-inputs.json'].filter((f) => forbidden.test(readFileSync(join(root, f), 'utf8')));
    expect(hits).toEqual([]);
  });
});
