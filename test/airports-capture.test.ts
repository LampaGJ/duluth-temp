import { describe, expect, it } from 'vitest';
import { AIRPORT_TAG_KEYS, parseAirportsPinned, pinAirportAnswer, serialisePinned } from '../scripts/lib/airports.mjs';

// The parse and pin step of scripts/capture-airports.mjs: an Overpass answer becomes the committed raw file, holding only the
// tags the bake reads, sorted by way id, with no OpenStreetMap meta.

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
  JSON.stringify({ version: 0.6, generator: 'Overpass API', osm3s: { timestamp_osm_base: '2026-11-29T00:00:00Z' }, elements, ...more });

describe('pinning an Overpass airport answer', () => {
  it('keeps only the tags the bake reads, sorts by id and stores [lon, lat] pairs', () => {
    const pinned = pinAirportAnswer(
      answer([
        way(20, { aeroway: 'runway', ref: '09/27', width: '45.72', surface: 'concrete', length: '3228', 'source:date': 'x' }),
        way(10, { building: 'yes', name: 'A hangar', 'addr:street': 'Airport Road', website: 'https://example.org' }),
      ]),
    );
    expect(pinned.elements.map((e) => e.id)).toEqual([10, 20]);
    expect(pinned.elements[0]?.tags).toEqual({ building: 'yes', name: 'A hangar' });
    expect(pinned.elements[1]?.tags).toEqual({ aeroway: 'runway', ref: '09/27', surface: 'concrete', width: '45.72' });
    expect(pinned.elements[1]?.geometry).toEqual([
      [-92.2, 46.84],
      [-92.19, 46.84],
    ]);
  });

  it('never writes meta fields, even when the answer carries them', () => {
    const pinned = pinAirportAnswer(answer([way(1, { aeroway: 'apron', user: 'someone' }, { user: 'someone', uid: 7, changeset: 9, timestamp: '2020-01-01T00:00:00Z', version: 3 })]));
    const text = serialisePinned(pinned);
    for (const word of ['user', 'uid', 'changeset', 'timestamp', 'someone']) expect(text).not.toContain(word);
  });

  it('refuses a partial answer (a remark) and an answer with no way', () => {
    expect(() => pinAirportAnswer(answer([way(1, { aeroway: 'apron' })], { remark: 'runtime error: timeout' }))).toThrow(/remark/);
    expect(() => pinAirportAnswer(answer([]))).toThrow();
  });

  it('drops a way left with no tag the bake reads', () => {
    const pinned = pinAirportAnswer(answer([way(1, { aeroway: 'apron' }), way(2, { highway: 'service' })]));
    expect(pinned.elements.map((e) => e.id)).toEqual([1]);
  });

  it('lists its tag keys in code-unit order', () => {
    expect([...AIRPORT_TAG_KEYS]).toEqual([...AIRPORT_TAG_KEYS].sort());
  });
});

describe('reading the pinned file', () => {
  it('round-trips through the strict schema', () => {
    const pinned = pinAirportAnswer(answer([way(5, { aeroway: 'taxiway', ref: 'A' })]));
    expect(parseAirportsPinned(serialisePinned(pinned))).toEqual(pinned);
  });

  it('fails on a tag it does not expect', () => {
    const text = JSON.stringify({
      format: 'duluth-airports-osm',
      version: 1,
      elements: [
        {
          id: 1,
          tags: { aeroway: 'apron', user: 'x' },
          geometry: [
            [0, 0],
            [1, 1],
          ],
        },
      ],
    });
    expect(() => parseAirportsPinned(text)).toThrow();
  });
});
