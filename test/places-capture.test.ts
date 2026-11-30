import { describe, expect, it } from 'vitest';
import { PLACES_BOX, PLACE_TAG_KEYS, PlacesFileSchema, parsePlacesFile, pinOverpassPlaces, placesQuery, serialisePlaces } from '../scripts/lib/places.mjs';
import { parseInputsManifest, serialiseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';

// The named places of OpenStreetMap (issue #57): one Overpass request, reduced to the tags the licence match reads. No test touches the network.

const answer = (elements: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    version: 0.6,
    generator: 'Overpass API',
    osm3s: { timestamp_osm_base: '2026-11-30T10:00:00Z', copyright: 'The data included in this document is from www.openstreetmap.org.' },
    elements,
    ...extra,
  });

const node = (id: number, tags: Record<string, string>, lat = 46.78, lon = -92.1) => ({ type: 'node', id, lat, lon, tags });
const way = (id: number, tags: Record<string, string>, lat = 46.79, lon = -92.09) => ({ type: 'way', id, center: { lat, lon }, tags });

describe('the Overpass query', () => {
  const q = placesQuery(PLACES_BOX);
  it('asks for the map box, as nodes and ways, and prints tags and a centre, never meta', () => {
    expect(PLACES_BOX).toEqual({ west: -92.45, east: -91.85, south: 46.6, north: 46.95 });
    expect(q).toContain('(46.6,-92.45,46.95,-91.85)');
    expect(q).toMatch(/out tags center;\s*$/);
    expect(q).not.toMatch(/meta/);
    expect(q).toMatch(/\bnode\[/);
    expect(q).toMatch(/\bway\[/);
    expect(q).not.toMatch(/\brelation\b|\bnwr\b/);
  });
  it('names each qualifying tag and value the maintainer listed, and wants a name on every one', () => {
    for (const v of ['bar', 'pub', 'restaurant', 'cafe', 'fast_food', 'nightclub', 'biergarten', 'theatre', 'cinema', 'casino', 'social_club']) expect(q).toContain(v);
    for (const v of ['alcohol', 'convenience', 'supermarket', 'wine', 'beverages', 'brewery', 'distillery', 'winery', 'cidery', 'hotel', 'motel', 'bowling_alley', 'golf_course'])
      expect(q).toContain(v);
    expect(q).toContain('["club"]["name"]');
    // 6 groups of qualifiers, each a node line and a way line, every one with ["name"].
    const lines = q.split('\n').filter((l) => /^\s+(node|way)\[/.test(l));
    expect(lines.length).toBe(12);
    expect(lines.filter((l) => !l.includes('["name"]')).length).toBe(0);
  });
});

describe('pinOverpassPlaces', () => {
  it('keeps id, type, the qualifying tag, the six kept tags and the centre of a way or the position of a node', () => {
    const pinned = pinOverpassPlaces(
      answer([
        node(2, { amenity: 'bar', name: 'Corktown Deli', 'addr:housenumber': '1', 'addr:street': 'West Superior Street', phone: '+1 555', website: 'https://x.example' }),
        way(1, { craft: 'brewery', name: 'Vikre', alt_name: 'Vikre Distillery', old_name: 'Old Vikre', brand: 'Vikre' }, 46.7, -92.2),
      ]),
    );
    expect(pinned.places).toEqual([
      { type: 'node', id: 2, qualified: 'amenity=bar', name: 'Corktown Deli', altName: '', oldName: '', brand: '', housenumber: '1', street: 'West Superior Street', lat: 46.78, lon: -92.1 },
      { type: 'way', id: 1, qualified: 'craft=brewery', name: 'Vikre', altName: 'Vikre Distillery', oldName: 'Old Vikre', brand: 'Vikre', housenumber: '', street: '', lat: 46.7, lon: -92.2 },
    ]);
  });

  it('sorts nodes before ways, each by id, so the same map data always pins to the same bytes', () => {
    const pinned = pinOverpassPlaces(answer([way(5, { amenity: 'cafe', name: 'W' }), node(9, { amenity: 'cafe', name: 'N9' }), node(3, { amenity: 'cafe', name: 'N3' })]));
    expect(pinned.places.map((p) => `${p.type}${p.id}`)).toEqual(['node3', 'node9', 'way5']);
  });

  it('reads the qualifying tag in the order of the query when an element has several (amenity first), and `club` with its value', () => {
    const pinned = pinOverpassPlaces(answer([node(1, { shop: 'alcohol', amenity: 'bar', name: 'X' }), node(2, { club: 'sport', name: 'Y' })]));
    expect(pinned.places.map((p) => p.qualified)).toEqual(['amenity=bar', 'club=sport']);
  });

  it('drops an element with no name and one that no longer carries a qualifying tag, and keeps no tag outside the list', () => {
    const pinned = pinOverpassPlaces(answer([node(1, { amenity: 'bar' }), node(2, { name: 'No kind' }), node(3, { amenity: 'bar', name: 'Kept', note: 'x', fixme: 'y' })]));
    expect(pinned.places.map((p) => p.id)).toEqual([3]);
    expect(JSON.stringify(pinned)).not.toMatch(/note|fixme/);
    expect(PLACE_TAG_KEYS).toEqual(['name', 'alt_name', 'old_name', 'brand', 'addr:housenumber', 'addr:street']);
  });

  it('refuses an element that carries OpenStreetMap meta (user, uid, changeset, timestamp, version), naming it', () => {
    for (const key of ['user', 'uid', 'changeset', 'timestamp', 'version']) {
      expect(() => pinOverpassPlaces(answer([{ ...node(1, { amenity: 'bar', name: 'X' }), [key]: 'x' }]))).toThrow(new RegExp(key));
    }
  });

  it('refuses a partial answer (a remark), a node with no position, a way with no centre and an empty answer', () => {
    expect(() => pinOverpassPlaces(answer([node(1, { amenity: 'bar', name: 'X' })], { remark: 'runtime error: Query timed out' }))).toThrow(/partial|remark/i);
    expect(() => pinOverpassPlaces(answer([{ type: 'node', id: 1, tags: { amenity: 'bar', name: 'X' } }]))).toThrow();
    expect(() => pinOverpassPlaces(answer([{ type: 'way', id: 1, tags: { amenity: 'bar', name: 'X' } }]))).toThrow();
    expect(() => pinOverpassPlaces(answer([]))).toThrow(/no place|empty/i);
    expect(() => pinOverpassPlaces('<html>busy</html>')).toThrow(/JSON/);
  });

  it('refuses a relation (the query asks for nodes and ways only)', () => {
    expect(() => pinOverpassPlaces(answer([{ type: 'relation', id: 1, center: { lat: 46.7, lon: -92.1 }, tags: { amenity: 'bar', name: 'X' } }]))).toThrow();
  });
});

describe('the pinned file', () => {
  const pinned = () => pinOverpassPlaces(answer([node(2, { amenity: 'bar', name: 'A' }), way(1, { amenity: 'pub', name: 'B' })]));
  it('is strict, serialises one place to a line, and parses back to the same value', () => {
    const text = serialisePlaces(pinned());
    expect(text.trim().split('\n').length).toBe(1 + 2 + 1);
    expect(parsePlacesFile(text)).toEqual(pinned());
    expect(PlacesFileSchema.safeParse({ ...pinned(), extra: 1 }).success).toBe(false);
    expect(PlacesFileSchema.safeParse({ ...pinned(), places: [{ ...pinned().places[0], phone: '1' }] }).success).toBe(false);
  });
  it('refuses a position that is not on the globe', () => {
    expect(PlacesFileSchema.safeParse({ ...pinned(), places: [{ ...pinned().places[0], lat: 95 }] }).success).toBe(false);
  });
});

describe('the manifest form', () => {
  const manifest = () => ({
    format: 'duluth-places-inputs',
    version: 1,
    source: 'OpenStreetMap contributors, through Overpass: named places of the map box',
    server: 'https://overpass-api.de/api/interpreter',
    query: '[out:json];out tags center;',
    box: PLACES_BOX,
    databaseSnapshot: '2026-11-30T10:00:00Z',
    userAgent: 'duluth-temp-map/0.1 (static demo)',
    capturedOn: '2026-11-30',
    file: 'data/cache/places-osm.json',
    committed: false,
    places: 2,
    ways: 1,
    bytes: 500,
    sha256: 'c'.repeat(64),
    credit: 'OpenStreetMap contributors',
    licence: 'ODbL',
  });
  it('is in the inputs-manifest union, strict, and round-trips', () => {
    const text = serialiseInputsManifest(manifest(), 'm');
    expect(parseInputsManifest(text, 'm', 'duluth-places-inputs')).toEqual(manifest());
    expect(() => serialiseInputsManifest({ ...manifest(), user: 'x' }, 'm')).toThrow(/user/);
  });
});
