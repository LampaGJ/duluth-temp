import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { USER_AGENT, comparePinned, sha256 } from '../scripts/lib/capture.mjs';
import { parseNeighborhoodsGeoJson, parseOverpassBridges, parseTigerLines } from '../scripts/lib/geojson.mjs';

// The boundary of the data scripts: a response is parsed with a schema before anything is written, and anything
// unexpected stops the script loudly instead of producing an empty list.

const ring = [[-92.1, 46.78], [-92.09, 46.78], [-92.09, 46.79], [-92.1, 46.78]];
const hood = (name: unknown, geometry: unknown = { type: 'Polygon', coordinates: [ring] }) => ({
  type: 'Feature',
  id: 1,
  properties: { ID: 5, NAME: name },
  geometry,
});
const collection = (features: unknown[]) => JSON.stringify({ type: 'FeatureCollection', features });

describe('neighborhood GeoJSON boundary', () => {
  it('accepts polygons and multipolygons with a name', () => {
    const out = parseNeighborhoodsGeoJson(
      collection([hood('A'), { ...hood('B'), id: 2, properties: { ID: 6, NAME: 'B' }, geometry: { type: 'MultiPolygon', coordinates: [[ring], [ring]] } }]),
    );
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

const line = (props: Record<string, unknown>, coordinates: unknown = [[-92.1, 46.78], [-92.09, 46.79]]) => ({
  type: 'Feature',
  properties: props,
  geometry: { type: 'LineString', coordinates },
});

describe('TIGERweb line boundary', () => {
  it('accepts roads with a type code and rails without a name', () => {
    const roads = parseTigerLines(collection([line({ NAME: 'I- 35', RTTYP: 'I', MTFCC: 'S1100' })]));
    expect(roads.features).toHaveLength(1);
    const rails = parseTigerLines(collection([line({ NAME: null, MTFCC: 'R1011' })]));
    expect(rails.features[0]?.properties.NAME).toBeNull();
  });
  it('refuses an empty answer, a truncated answer and a non-line', () => {
    expect(() => parseTigerLines(collection([]))).toThrow();
    expect(() => parseTigerLines(JSON.stringify({ type: 'FeatureCollection', exceededTransferLimit: true, features: [line({ NAME: 'x', MTFCC: 'S1100' })] }))).toThrow(/transfer limit/i);
    expect(() => parseTigerLines(collection([{ type: 'Feature', properties: { NAME: 'x', MTFCC: 'S1100' }, geometry: { type: 'Point', coordinates: [1, 2] } }]))).toThrow();
  });
});

const way = (id: number, extra: Record<string, unknown> = {}) => ({
  type: 'way',
  id,
  geometry: [{ lat: 46.78, lon: -92.1 }, { lat: 46.79, lon: -92.09 }],
  tags: { bridge: 'yes', highway: 'primary' },
  ...extra,
});
const overpass = (elements: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ version: 0.6, generator: 'Overpass API', osm3s: { timestamp_osm_base: 'x', copyright: 'ODbL' }, elements, ...extra });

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
