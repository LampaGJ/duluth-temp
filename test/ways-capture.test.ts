import { describe, expect, it } from 'vitest';
import { STREAM_FIELDS, TRAIL_FIELDS, WAY_TAG_KEYS, parseWaysPinned, pinOverpassWays, pinStreams, pinTrails, serialisePinnedWays, streamsUrl, trailsUrl } from '../scripts/lib/ways.mjs';

// The parse and pin step of scripts/capture-ways.mjs: each answer becomes a committed raw file holding only the fields the bake reads.

const way = (id: number, tags: Record<string, string>, extra: Record<string, unknown> = {}) => ({
  type: 'way',
  id,
  bounds: { minlat: 46.8, minlon: -92.2, maxlat: 46.9, maxlon: -92.1 },
  geometry: [
    { lat: 46.84, lon: -92.2 },
    { lat: 46.84, lon: -92.19 },
  ],
  tags,
  ...extra,
});
const answer = (elements: unknown[], more: Record<string, unknown> = {}) =>
  JSON.stringify({ version: 0.6, generator: 'Overpass API', osm3s: { timestamp_osm_base: '2026-11-30T00:00:00Z' }, elements, ...more });

describe('pinning an Overpass ways answer', () => {
  it('keeps only the tags the bake reads, sorts by id and stores [lon, lat] pairs', () => {
    const pinned = pinOverpassWays(
      answer([
        way(20, { highway: 'footway', footway: 'sidewalk', surface: 'concrete', lit: 'yes', 'tiger:cfcc': 'A41', source: 'survey' }),
        way(10, { highway: 'service', service: 'alley', name: 'Alley', maxspeed: '10', 'addr:street': 'X' }),
        way(30, { waterway: 'stream', name: 'Creek', intermittent: 'yes' }),
      ]),
    );
    expect(pinned.elements.map((e: { id: number }) => e.id)).toEqual([10, 20, 30]);
    expect(pinned.elements[0]?.tags).toEqual({ highway: 'service', name: 'Alley', service: 'alley' });
    expect(pinned.elements[1]?.tags).toEqual({ footway: 'sidewalk', highway: 'footway', surface: 'concrete' });
    expect(pinned.elements[2]?.tags).toEqual({ name: 'Creek', waterway: 'stream' });
    expect(pinned.elements[1]?.geometry).toEqual([
      [-92.2, 46.84],
      [-92.19, 46.84],
    ]);
  });

  it('never writes meta fields, even when the answer carries them', () => {
    const pinned = pinOverpassWays(answer([way(1, { highway: 'path', user: 'someone' }, { user: 'someone', uid: 7, changeset: 9, timestamp: '2020-01-01T00:00:00Z', version: 3 })]));
    const text = serialisePinnedWays(pinned);
    for (const word of ['user', 'uid', 'changeset', 'timestamp', 'someone', 'bounds']) expect(text).not.toContain(word);
  });

  it('refuses a partial answer (a remark) and an answer with no way', () => {
    expect(() => pinOverpassWays(answer([way(1, { highway: 'path' })], { remark: 'runtime error: timeout' }))).toThrow(/remark/);
    expect(() => pinOverpassWays(answer([]))).toThrow();
  });

  it('drops a way left with neither a highway nor a waterway tag', () => {
    const pinned = pinOverpassWays(answer([way(1, { highway: 'path' }), way(2, { name: 'Just a name' })]));
    expect(pinned.elements.map((e: { id: number }) => e.id)).toEqual([1]);
  });

  it('lists its tag keys in code-unit order, and includes the ones the brief names', () => {
    expect([...WAY_TAG_KEYS]).toEqual([...WAY_TAG_KEYS].sort());
    for (const k of ['highway', 'service', 'name', 'surface', 'bicycle', 'foot', 'bridge', 'tunnel', 'access', 'footway', 'waterway']) expect(WAY_TAG_KEYS).toContain(k);
    expect(WAY_TAG_KEYS).not.toContain('user');
  });

  it('round-trips through the strict schema, and a stray key fails it', () => {
    const pinned = pinOverpassWays(answer([way(1, { highway: 'path', surface: 'dirt' })]));
    const text = serialisePinnedWays(pinned);
    expect(parseWaysPinned(text)).toEqual(pinned);
    const bad = JSON.parse(text);
    bad.elements[0].tags.user = 'someone';
    expect(() => parseWaysPinned(JSON.stringify(bad))).toThrow();
  });
});

const trailFeature = (
  properties: Record<string, unknown>,
  geometry: unknown = {
    type: 'LineString',
    coordinates: [
      [-92.1000001234, 46.8],
      [-92.1, 46.8100004567],
    ],
  },
) => ({
  type: 'Feature',
  geometry,
  properties,
});
const collection = (features: unknown[], more: Record<string, unknown> = {}) => JSON.stringify({ type: 'FeatureCollection', features, ...more });

describe('pinning the city trails', () => {
  const props = { Name: 'Hike', Hiking: 'Y', MountainBiking: 'N', XCountrySkiing: 'N' };

  it('asks for exactly the fields the bake reads', () => {
    expect(trailsUrl()).toContain(`outFields=${TRAIL_FIELDS.join(',')}`);
    expect(trailsUrl()).not.toContain('outFields=*');
    expect(trailsUrl()).toContain('outSR=4326');
  });

  it('keeps the properties, rounds positions to six decimals and turns a LineString into one part', () => {
    const pinned = pinTrails(collection([trailFeature(props)]));
    expect(pinned.features).toHaveLength(1);
    expect(pinned.features[0]!.properties).toEqual(props);
    expect(pinned.features[0]!.parts).toEqual([
      [
        [-92.1, 46.8],
        [-92.1, 46.81],
      ],
    ]);
  });

  it('keeps every part of a MultiLineString', () => {
    const geometry = {
      type: 'MultiLineString',
      coordinates: [
        [
          [-92.1, 46.8],
          [-92.2, 46.8],
        ],
        [
          [-92.2, 46.8],
          [-92.3, 46.9],
        ],
      ],
    };
    expect(pinTrails(collection([trailFeature(props, geometry)])).features[0]!.parts).toHaveLength(2);
  });

  it('refuses an attribute that was not asked for (an editor field must never arrive)', () => {
    expect(() => pinTrails(collection([trailFeature({ ...props, last_edited_user: 'someone@example.org' })]))).toThrow();
  });

  it('refuses a truncated answer and an empty one', () => {
    expect(() => pinTrails(collection([trailFeature(props)], { exceededTransferLimit: true }))).toThrow(/limit/);
    expect(() => pinTrails(collection([]))).toThrow();
  });
});

describe('pinning the city streams', () => {
  const props = { STRM_NAME: 'Lester River', TROUT_FLAG: 1 };

  it('asks for exactly the fields the bake reads, one page at a time in a fixed order', () => {
    expect(streamsUrl(1000)).toContain(`outFields=${STREAM_FIELDS.join(',')}`);
    expect(streamsUrl(1000)).toContain('orderByFields=OBJECTID');
    expect(streamsUrl(1000)).toContain('resultOffset=1000');
    expect(streamsUrl(0)).not.toContain('outFields=*');
  });

  it('joins the pages in order and allows a null name and flag', () => {
    const page1 = collection([trailFeature(props), trailFeature({ STRM_NAME: null, TROUT_FLAG: null })], { exceededTransferLimit: true });
    const page2 = collection([trailFeature({ STRM_NAME: 'Tischer Creek', TROUT_FLAG: 0 })]);
    const pinned = pinStreams([page1, page2]);
    expect(pinned.features.map((f: { properties: { STRM_NAME: string | null } }) => f.properties.STRM_NAME)).toEqual(['Lester River', null, 'Tischer Creek']);
  });

  it('reads a paged answer as the city sends it, with the flag repeated in a collection-level properties object', () => {
    const paged = collection([trailFeature(props)], { exceededTransferLimit: true, properties: { exceededTransferLimit: true } });
    const last = collection([trailFeature(props)]);
    expect(pinStreams([paged, last]).features).toHaveLength(2);
    expect(() => pinStreams([collection([trailFeature(props)], { properties: { exceededTransferLimit: true, user: 'someone' } })])).toThrow();
  });

  it('refuses a page whose properties are not the two asked for', () => {
    expect(() => pinStreams([collection([trailFeature({ ...props, KITTLE_NO: 4 })])])).toThrow();
  });

  it('refuses a last page that still says there is more', () => {
    expect(() => pinStreams([collection([trailFeature(props)], { exceededTransferLimit: true })])).toThrow(/more/);
  });
});
