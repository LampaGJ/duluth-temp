import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSourcePin } from '../scripts/lib/update/pinned.mjs';
import { AREA_KINDS, NeighborhoodsJsonSchema, OFFICIAL_RANK, gridMismatch, neighborhoodAt, pointInPolygons, toQuantisedPx } from '../src/scene/neighborhoodData';

// The committed bake (scripts/build-neighborhoods.mjs) checked against the files it was cut for.
const root = join(__dirname, '..');
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const bytes = readFileSync(join(root, 'public', 'terrain', 'duluth-neighborhoods.json'));
const data = NeighborhoodsJsonSchema.parse(JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth-neighborhoods.json'), 'utf8')));
const grid = JSON.parse(readFileSync(join(root, 'public', 'terrain', 'duluth.json'), 'utf8')) as { zoom: number; originPx: { x: number; y: number }; width: number; height: number };
// The pins the bake reads: the updater manifest of each source (scripts/lib/update/pinned.mjs), and for the aerodrome, which is still pinned by the old areas manifest
// (its capture through the updater was not kept), that manifest's entry for it.
const readPinText = (rel: string) => readFileSync(join(root, rel), 'utf8');
const manifest = readSourcePin('neighborhoods-city', { readText: readPinText });
const areasManifest = {
  files: [
    ...['places-census', 'neighborhoods-superior', 'district-streets-osm'].flatMap((key) => readSourcePin(key, { readText: readPinText }).files),
    ...(JSON.parse(readFileSync(join(root, 'data', 'raw', 'areas-inputs.json'), 'utf8')) as { files: { file: string; sha256: string; bytes: number }[] }).files.filter(
      (f) => f.file === 'data/raw/areas-airport-osm.json',
    ),
  ],
};
const ofKind = (kind: string) => data.neighborhoods.filter((n) => n.kind === kind);
const official = ofKind('official');

describe('baked areas', () => {
  it('stays under the byte budget', () => {
    expect(bytes.length).toBeLessThanOrEqual(160_000);
  });

  it('parses with the page schema and was cut for the committed elevation grid', () => {
    expect(gridMismatch(data.grid, grid)).toBeNull();
    expect(data.quantum).toBe(8);
    expect(data.version).toBe(2);
  });

  it('holds the 31 official neighborhoods, each once, with the display names', () => {
    expect(official).toHaveLength(31);
    expect(new Set(official.map((n) => n.name)).size).toBe(31);
    expect(official.map((n) => n.id).sort((a, b) => a - b)).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
    const label = (name: string) => data.neighborhoods.find((n) => n.name === name)?.label;
    expect(label('CBD')).toBe('Downtown');
    expect(label('Morley Hts/Parkview')).toBe('Morley Heights / Parkview');
    expect(label('Fond Du Lac')).toBe('Fond du Lac');
    expect(label('Lincoln Park')).toBe('Lincoln Park');
  });

  it('adds the 15 unofficial areas (the airport and 14 districts) and the towns, with ids that cannot meet', () => {
    expect(
      ofKind('unofficial')
        .map((n) => n.label)
        .sort(),
    ).toEqual(
      [
        'Airpark',
        'Airport',
        'Canal Park',
        'Craft District',
        'Fremont and Indian Point',
        'Goat Hill',
        'HART District',
        'Harbor Highlands',
        'Medical District',
        'Miller Creek',
        'Miller Hill',
        'Observation Hill',
        'Parkwood',
        "Rice's Point",
        'RiverWest',
      ].sort(),
    );
    expect(
      ofKind('unofficial')
        .map((n) => n.id)
        .sort((a, b) => a - b),
    ).toEqual(Array.from({ length: 15 }, (_, i) => 1001 + i));
    const towns = ofKind('town');
    expect(towns.length).toBeGreaterThanOrEqual(15);
    expect(towns.filter((n) => n.id < 1_000_000).map((n) => n.name)).toEqual([]); // a Census GEOID has 7 to 10 digits
    expect(new Set(data.neighborhoods.map((n) => n.id)).size).toBe(data.neighborhoods.length);
    expect(new Set(data.neighborhoods.map((n) => n.label)).size).toBe(data.neighborhoods.length);
    const labels = towns.map((n) => n.label);
    for (const name of ['Hermantown', 'Proctor', 'Rice Lake', 'Oliver', 'Esko', 'Village of Superior']) expect(labels).toContain(name);
    expect(labels).not.toContain('Superior'); // the City of Superior is its 9 neighborhoods (test/superior-neighborhoods.test.ts)
    for (const name of ['Midway Township', 'Canosia Township', 'Lakewood Township', 'Thomson Township', 'Solway Township', 'Town of Superior', 'Town of Parkland']) expect(labels).toContain(name);
    expect(labels.some((l) => /^Duluth$/.test(l))).toBe(false); // the City of Duluth is the 31 official areas
  });

  it('writes the order in which the kinds win once, and gives every area the rank of its kind', () => {
    expect([...data.precedence].sort()).toEqual([...AREA_KINDS].sort());
    expect(data.precedence.indexOf('official')).toBe(OFFICIAL_RANK);
    expect(data.precedence[0]).toBe('unofficial');
    expect(data.neighborhoods.filter((n) => data.precedence[n.rank] !== n.kind).map((n) => n.name)).toEqual([]);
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

  it('puts every anchor inside its own polygons and in no area that takes precedence over it', () => {
    const bad = data.neighborhoods.filter((n) => !pointInPolygons(n.anchor.x, n.anchor.y, n.polygons));
    expect(bad.map((n) => n.name)).toEqual([]);
    // the area that owns the anchor is the area itself
    const wrong = data.neighborhoods.filter((n) => neighborhoodAt(data.neighborhoods, n.anchor.x, n.anchor.y)?.id !== n.id);
    expect(wrong.map((n) => n.name)).toEqual([]);
  });

  it('gives every area room for a label and an angle in (-90, 90]', () => {
    const bad = data.neighborhoods.filter((n) => !(n.lengthKm > 0 && n.widthKm > 0 && n.lengthKm >= n.widthKm * 0.5 && n.angleDeg > -90 && n.angleDeg <= 90 && n.areaKm2 > 0));
    expect(bad.map((n) => n.name)).toEqual([]);
  });

  it('adds up: the 31 official outlines cover about 186 km2 (Duluth is about 225 km2 with its harbor water)', () => {
    const total = official.reduce((s, n) => s + n.areaKm2, 0);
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
    expect(data.counts).toMatchObject({ neighborhoods: data.neighborhoods.length, polygons, rings, points });
    expect(data.counts.byKind).toEqual({ unofficial: 15, official: 31, 'town-neighborhood': 9, town: ofKind('town').length });
  });

  it('records each source with its pinned input hashes, the credit and the licence', () => {
    const named = (name: string) => data.sources.find((s) => s.name === name);
    expect(named('official')).toMatchObject({ kind: 'official', credit: 'City of Duluth Planning Division', licence: 'CC BY-NC-ND', capturedOn: manifest.capturedOn });
    expect(named('official')?.inputs[0]?.sha256).toBe(manifest.sha256);
    expect(named('airport')).toMatchObject({ kind: 'unofficial', credit: 'OpenStreetMap contributors', licence: 'ODbL' });
    expect(named('towns')).toMatchObject({ kind: 'town', credit: 'US Census Bureau TIGERweb', licence: 'public domain' });
    expect(named('towns')?.inputs).toHaveLength(3);
    expect(named('districts')).toMatchObject({ kind: 'unofficial', author: 'claude-fable-5-2 (2026-11-30)', capturedOn: '2026-11-30' });
    expect(named('districts')?.credit).toBe('District outlines drawn for this map between street intersections taken from OpenStreetMap (OpenStreetMap contributors, ODbL)');
    expect(named('districts')?.inputs.map((i) => i.file)).toEqual(['data/authored/areas-v3.json', 'data/raw/areas-streets-osm.json']);
    expect(named('authored')).toBeUndefined(); // data/authored/areas-v1.geojson is no longer read
  });

  it('was baked from the pinned raw files and the authored file, by the committed scripts (staleness gate)', () => {
    const raw = readFileSync(join(root, 'data', 'raw', 'neighborhoods.geojson'));
    expect(sha(raw)).toBe(manifest.sha256);
    expect(raw.length).toBe(manifest.bytes);
    const stale: string[] = [];
    for (const source of data.sources) {
      for (const input of source.inputs) {
        if (sha(readFileSync(join(root, input.file))) !== input.sha256) stale.push(input.file);
        const pinned = areasManifest.files.find((f) => f.file === input.file);
        if (pinned && pinned.sha256 !== input.sha256) stale.push(`${input.file} (manifest)`);
      }
    }
    for (const [path, hash] of Object.entries(data.code)) if (sha(readFileSync(join(root, path))) !== hash) stale.push(path);
    expect(stale).toEqual([]);
  });
});

describe('which area owns a known point (the baked file)', () => {
  const owner = (lat: number, lon: number) => {
    const q = toQuantisedPx(grid, lon, lat);
    return neighborhoodAt(data.neighborhoods, q.xQ, q.yQ)?.label ?? null;
  };
  it('puts the airport, the mall, Canal Park and the towns in their own areas', () => {
    expect(owner(46.842, -92.194)).toBe('Airport');
    expect(owner(46.8036, -92.1594)).toBe('Miller Hill');
    expect(owner(46.781, -92.095)).toBe('Canal Park');
    expect(owner(46.806, -92.238)).toBe('Hermantown');
    expect(owner(46.747, -92.225)).toBe('Proctor');
    expect(owner(46.7208, -92.104)).toBe('Downtown Superior'); // one of the 9 Superior neighborhoods, which replace the city's single area
  });
  it('leaves the rest of Duluth Heights and of downtown to the official neighborhoods', () => {
    expect(owner(46.776, -92.125)).toBe('Duluth Heights');
    expect(owner(46.7867, -92.1005)).toBe('Downtown');
  });
  it('shows what the unofficial areas took from the official ones: the same point is in Duluth Heights without the airport', () => {
    const q = toQuantisedPx(grid, -92.194, 46.842);
    const withoutUnofficial = data.neighborhoods.filter((n) => n.kind !== 'unofficial');
    expect(neighborhoodAt(withoutUnofficial, q.xQ, q.yQ)?.label).toBe('Duluth Heights');
  });
});

describe('files added under data/', () => {
  // The repo is public: no account name, email address or edit record may be in any captured or authored file.
  const files = [
    'data/raw/areas-inputs.json',
    'data/raw/areas-airport-osm.json',
    'data/raw/areas-towns-places.geojson',
    'data/raw/areas-towns-cdp.geojson',
    'data/raw/areas-towns-cousub.geojson',
    'data/raw/areas-superior-neighborhoods.geojson',
    'data/authored/areas-v1.geojson',
    'data/authored/areas-v2.json',
    'data/authored/areas-v3.json',
    'data/raw/areas-streets-osm.json',
  ];
  it('carry no email address, account name or edit record', () => {
    const forbidden = /@|_user|created_|edited|uid|changeset|timestamp/;
    const hits = files.filter((f) => forbidden.test(readFileSync(join(root, f), 'utf8')));
    expect(hits).toEqual([]);
  });
});
