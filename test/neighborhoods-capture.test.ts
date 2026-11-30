import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { USER_AGENT, comparePinned, sha256 } from '../scripts/lib/capture.mjs';
import { TIGER_LINE_LAYERS, parseNeighborhoodsGeoJson, parseOverpassBridges, parseTigerLines, tigerLinesUrl } from '../scripts/lib/geojson.mjs';

// The boundary of the data scripts: a response is parsed with a schema before anything is written, and anything
// unexpected stops the script loudly instead of producing an empty list.

const ring = [
  [-92.1, 46.78],
  [-92.09, 46.78],
  [-92.09, 46.79],
  [-92.1, 46.78],
];
const hood = (name: unknown, geometry: unknown = { type: 'Polygon', coordinates: [ring] }) => ({
  type: 'Feature',
  id: 1,
  properties: { ID: 5, NAME: name },
  geometry,
});
const collection = (features: unknown[]) => JSON.stringify({ type: 'FeatureCollection', features });

describe('neighborhood GeoJSON boundary', () => {
  it('accepts polygons and multipolygons with a name', () => {
    const out = parseNeighborhoodsGeoJson(collection([hood('A'), { ...hood('B'), id: 2, properties: { ID: 6, NAME: 'B' }, geometry: { type: 'MultiPolygon', coordinates: [[ring], [ring]] } }]));
    expect(out.features.map((f) => f.properties.NAME)).toEqual(['A', 'B']);
  });
  it('refuses an empty collection instead of returning an empty list', () => {
    expect(() => parseNeighborhoodsGeoJson(collection([]))).toThrow(/neighborhood/i);
  });
  it('refuses a missing, empty or non-string name', () => {
    expect(() => parseNeighborhoodsGeoJson(collection([hood(undefined)]))).toThrow();
    expect(() => parseNeighborhoodsGeoJson(collection([hood('')]))).toThrow();
    expect(() => parseNeighborhoodsGeoJson(collection([hood(7)]))).toThrow();
  });
  it('refuses a geometry that is not a polygon', () => {
    expect(() => parseNeighborhoodsGeoJson(collection([hood('A', { type: 'Point', coordinates: [-92, 46] })]))).toThrow();
    expect(() => parseNeighborhoodsGeoJson(collection([hood('A', null)]))).toThrow();
  });
  it('refuses a ring with fewer than four positions', () => {
    expect(() => parseNeighborhoodsGeoJson(collection([hood('A', { type: 'Polygon', coordinates: [ring.slice(0, 3)] })]))).toThrow();
  });
  it('refuses an ArcGIS error body that came back with HTTP 200, and text that is not JSON', () => {
    expect(() => parseNeighborhoodsGeoJson(JSON.stringify({ error: { code: 400, message: 'Invalid query' } }))).toThrow();
    expect(() => parseNeighborhoodsGeoJson('<html>nope</html>')).toThrow();
  });
  it('refuses any property besides ID and NAME, so edit-tracking attributes (account names, an email address) never reach the repo', () => {
    const withExtra = (extra: Record<string, unknown>) => collection([{ ...hood('A'), properties: { ID: 5, NAME: 'A', ...extra } }]);
    expect(parseNeighborhoodsGeoJson(withExtra({})).features).toHaveLength(1);
    expect(() => parseNeighborhoodsGeoJson(withExtra({ last_edited_user: 'someone' }))).toThrow(/last_edited_user/);
    expect(() => parseNeighborhoodsGeoJson(withExtra({ created_user: 'someone' }))).toThrow(/created_user/);
    expect(() => parseNeighborhoodsGeoJson(withExtra({ created_data: 1 }))).toThrow();
    expect(() => parseNeighborhoodsGeoJson(withExtra({ OBJECTID: 1 }))).toThrow(/OBJECTID/);
  });
  it('refuses duplicate names, which would make two neighborhoods one', () => {
    expect(() => parseNeighborhoodsGeoJson(collection([hood('A'), { ...hood('A'), id: 2, properties: { ID: 6, NAME: 'A' } }]))).toThrow(/duplicate/i);
  });
});

const line = (
  props: Record<string, unknown>,
  coordinates: unknown = [
    [-92.1, 46.78],
    [-92.09, 46.79],
  ],
) => ({
  type: 'Feature',
  properties: props,
  geometry: { type: 'LineString', coordinates },
});

describe('TIGERweb line boundary', () => {
  it('accepts roads with a type code and rails without a name', () => {
    const roads = parseTigerLines(collection([line({ NAME: 'I- 35', RTTYP: 'I', MTFCC: 'S1100' })]), 2);
    expect(roads.features).toHaveLength(1);
    const rails = parseTigerLines(collection([line({ NAME: null, MTFCC: 'R1011' })]), 9);
    expect(rails.features[0]?.properties.NAME).toBeNull();
  });
  it('refuses an empty answer, a truncated answer and a non-line', () => {
    expect(() => parseTigerLines(collection([]), 2)).toThrow();
    expect(() => parseTigerLines(JSON.stringify({ type: 'FeatureCollection', exceededTransferLimit: true, features: [line({ NAME: 'x', RTTYP: 'M', MTFCC: 'S1100' })] }), 2)).toThrow(
      /transfer limit/i,
    );
    expect(() => parseTigerLines(collection([{ type: 'Feature', properties: { NAME: 'x', RTTYP: 'M', MTFCC: 'S1100' }, geometry: { type: 'Point', coordinates: [1, 2] } }]), 2)).toThrow();
  });
  it('refuses any attribute the capture did not ask for, so nothing the bake does not read is ever pinned', () => {
    const road = (extra: Record<string, unknown>) => collection([line({ NAME: 'I- 35', RTTYP: 'I', MTFCC: 'S1100', ...extra })]);
    expect(parseTigerLines(road({}), 6).features).toHaveLength(1);
    expect(() => parseTigerLines(road({ OBJECTID: 1514 }), 2)).toThrow(/OBJECTID/);
    expect(() => parseTigerLines(road({ last_edited_user: 'someone' }), 6)).toThrow(/last_edited_user/);
    expect(() => parseTigerLines(road({ created_user: 'someone' }), 6)).toThrow(/created_user/);
    expect(() => parseTigerLines(collection([line({ NAME: 'Bnsf', MTFCC: 'R1011', RTTYP: 'M' })]), 9)).toThrow(/RTTYP/);
    expect(() => parseTigerLines(collection([line({ NAME: 'Bnsf', MTFCC: 'R1011', BASENAME: 'Bnsf', OID: '1' })]), 9)).toThrow(/BASENAME/);
  });
  it('refuses a field the capture asked for that is missing, and a top-level key that is not part of the answer', () => {
    expect(() => parseTigerLines(collection([line({ NAME: 'I- 35', MTFCC: 'S1100' })]), 2)).toThrow(/RTTYP/);
    expect(() => parseTigerLines(collection([line({ NAME: 'I- 35', RTTYP: 'I' })]), 2)).toThrow(/MTFCC/);
    expect(() => parseTigerLines(JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name' }, features: [line({ NAME: 'x', RTTYP: 'M', MTFCC: 'S1100' })] }), 2)).toThrow(/crs/);
  });
  it('says which top-level keys arrived when the body is not a FeatureCollection (an ArcGIS error body)', () => {
    expect(() => parseTigerLines(JSON.stringify({ error: { code: 400, message: 'Invalid or missing input parameters.' } }), 2)).toThrow(/observed top-level keys: \[error\]/);
  });
  it('asks for exactly the fields the schema holds and never for every field', () => {
    const box = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };
    const fieldsOf = (layer: 2 | 6 | 9) => new URL(tigerLinesUrl(layer, box)).searchParams.get('outFields');
    expect(fieldsOf(2)).toBe('NAME,RTTYP,MTFCC');
    expect(fieldsOf(6)).toBe('NAME,RTTYP,MTFCC');
    expect(fieldsOf(9)).toBe('NAME,MTFCC');
    for (const layer of [2, 6, 9] as const) expect(fieldsOf(layer)).not.toContain('*');
    expect(tigerLinesUrl(2, box)).toContain('/Transportation/MapServer/2/query?geometry=-92.45,46.6,-91.85,46.95');
    expect(Object.keys(TIGER_LINE_LAYERS).map(Number)).toEqual([2, 6, 9]);
    expect(() => tigerLinesUrl(8 as never, box)).toThrow(/layer 8/);
  });
});

describe('the committed TIGER line captures', () => {
  const raw = (name: string) => readFileSync(join(__dirname, '..', 'data', 'raw', name), 'utf8');
  it('parse with the strict schema of their layer, so nothing beyond the requested fields is pinned', () => {
    expect(parseTigerLines(raw('lines-roads-primary.geojson'), 2).features.length).toBeGreaterThan(0);
    expect(parseTigerLines(raw('lines-roads-secondary.geojson'), 6).features.length).toBeGreaterThan(0);
    expect(parseTigerLines(raw('lines-rail.geojson'), 9).features.length).toBeGreaterThan(0);
  });
  it('carry no property name that could hold a person (an account, an editor, an email, a creation or edit stamp)', () => {
    const person = /@|user|editor|created|last_edited/i;
    const hits: string[] = [];
    for (const name of ['lines-roads-primary.geojson', 'lines-roads-secondary.geojson', 'lines-rail.geojson', 'lines-streets-local.geojson', 'lines-bridges-osm.json']) {
      const text = raw(name);
      // Property names only: the keys of every `properties` object (TIGERweb) and every `tags` object (Overpass).
      const keys = new Set<string>();
      const walk = (v: unknown, inBag: boolean) => {
        if (Array.isArray(v)) v.forEach((x) => walk(x, false));
        else if (v && typeof v === 'object') {
          for (const [k, x] of Object.entries(v)) {
            if (inBag) keys.add(k);
            walk(x, k === 'properties' || k === 'tags');
          }
        }
      };
      walk(JSON.parse(text), false);
      for (const k of keys) if (person.test(k)) hits.push(`${name}: ${k}`);
      if (text.includes('@')) hits.push(`${name}: contains an @`);
    }
    expect(hits).toEqual([]);
  });
});

const way = (id: number, extra: Record<string, unknown> = {}) => ({
  type: 'way',
  id,
  geometry: [
    { lat: 46.78, lon: -92.1 },
    { lat: 46.79, lon: -92.09 },
  ],
  tags: { bridge: 'yes', highway: 'primary' },
  ...extra,
});
const overpass = (elements: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ version: 0.6, generator: 'Overpass API', osm3s: { timestamp_osm_base: 'x', copyright: 'ODbL' }, elements, ...extra });

describe('Overpass boundary', () => {
  it('accepts ways with geometry and tags', () => {
    expect(parseOverpassBridges(overpass([way(1), way(2)])).elements).toHaveLength(2);
  });
  it('refuses a partial answer (Overpass puts the reason in `remark`), an empty one and a way without geometry', () => {
    expect(() => parseOverpassBridges(overpass([way(1)], { remark: 'runtime error: Query timed out' }))).toThrow(/remark|partial/i);
    expect(() => parseOverpassBridges(overpass([]))).toThrow();
    expect(() => parseOverpassBridges(overpass([way(1, { geometry: undefined })]))).toThrow();
    expect(() => parseOverpassBridges(overpass([way(1, { geometry: [{ lat: 46.7, lon: -92.1 }] })]))).toThrow();
  });
  it('refuses an element that is not a way', () => {
    expect(() => parseOverpassBridges(overpass([{ type: 'node', id: 3, lat: 46.7, lon: -92.1 }]))).toThrow();
  });
});

describe('the pin check of the capture scripts', () => {
  const pinned = join(__dirname, '..', 'data', 'raw', 'neighborhoods.geojson');
  const committed = readFileSync(pinned);

  it('says "same" for the committed bytes, "differs" (with the committed hash) for others, and "new" for no file', () => {
    expect(comparePinned(pinned, committed)).toEqual({ state: 'same', committedSha256: sha256(committed) });
    const changed = new Uint8Array(committed);
    changed[10] = (changed[10] as number) ^ 1;
    expect(comparePinned(pinned, changed)).toEqual({ state: 'differs', committedSha256: sha256(committed) });
    expect(comparePinned(join(__dirname, '..', 'data', 'raw', 'no-such-file.geojson'), committed)).toEqual({ state: 'new', committedSha256: null });
  });
  it('sends a user agent with no personal details', () => {
    expect(USER_AGENT).toBe('duluth-temp-map/0.1 (static demo)');
  });
});
