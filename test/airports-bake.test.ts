import { describe, expect, it } from 'vitest';
import { AIRPORTS, AIRPORT_QUANTUM, MODELS, assignAirport, isPaved, modelRings, parseWidthM, quantiseLine, quantiseRing, runwayNumbers } from '../scripts/lib/airports.mjs';

// The pure steps of scripts/build-airports.mjs (and the footprint list scripts/build-buildings.mjs reads for its exclusion).

describe('runway numbers', () => {
  it('gives each end the number of the direction a pilot lands from it', () => {
    // 09/27 drawn from its west end toward the east (bearing about 90): the west end is 9, the east end 27.
    expect(runwayNumbers('09/27', 90.4)).toEqual([9, 27]);
    // The same runway drawn east to west.
    expect(runwayNumbers('09/27', 270.4)).toEqual([27, 9]);
    expect(runwayNumbers('03/21', 31)).toEqual([3, 21]);
    expect(runwayNumbers('14/32', 322)).toEqual([32, 14]);
  });
  it('drops a side letter and returns null for a ref it cannot read', () => {
    expect(runwayNumbers('9L/27R', 90)).toEqual([9, 27]);
    expect(runwayNumbers(undefined, 90)).toBeNull();
    expect(runwayNumbers('north', 90)).toBeNull();
  });
});

describe('which airport a feature belongs to', () => {
  it('lists Duluth International, Sky Harbor and Bong', () => {
    expect(AIRPORTS.map((a) => a.key)).toEqual(['KDLH', 'KDYT', 'KSUW']);
  });
  it('takes the nearest airport within reach, and none for a far strip', () => {
    expect(assignAirport(-92.199, 46.842)).toBe('KDLH');
    expect(assignAirport(-92.0444, 46.7221)).toBe('KDYT');
    expect(assignAirport(-92.0942, 46.6947)).toBe('KSUW');
    expect(assignAirport(-92.3574, 46.9441)).toBeNull();
  });
});

describe('tags', () => {
  it('reads paved surfaces, and an untagged runway as paved', () => {
    expect(isPaved('asphalt')).toBe(true);
    expect(isPaved('concrete')).toBe(true);
    expect(isPaved(undefined)).toBe(true);
    expect(isPaved('grass')).toBe(false);
    expect(isPaved('turf')).toBe(false);
  });
  it('reads a width in metres, else the fallback', () => {
    expect(parseWidthM('45.72', 30)).toBeCloseTo(45.72);
    expect(parseWidthM('150 ft', 30)).toBe(30);
    expect(parseWidthM(undefined, 30)).toBe(30);
    expect(parseWidthM('0', 30)).toBe(30);
  });
});

describe('quantising', () => {
  it('stores integers of 1/64 pixel, never a negative zero, and drops repeats', () => {
    expect(AIRPORT_QUANTUM).toBe(64);
    expect(
      quantiseLine([
        [0, -0.001],
        [1.5, 2],
        [1.5, 2],
        [3, 4],
      ]),
    ).toEqual([0, 0, 96, 128, 192, 256]);
    expect(
      Object.is(
        quantiseLine([
          [-0.001, 0],
          [1, 1],
        ])[0],
        -0,
      ),
    ).toBe(false);
  });
  it('drops the closing point of a ring', () => {
    expect(
      quantiseRing([
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
      ]),
    ).toEqual([0, 0, 64, 0, 64, 64]);
  });
});

describe('modelled buildings', () => {
  it('lists each OpenStreetMap way once, with a known kind and a positive height', () => {
    const ways = MODELS.map((m) => m.way);
    expect(new Set(ways).size).toBe(ways.length);
    const kinds = new Set(['terminal', 'garage', 'tower', 'ang-hangar', 'maintenance-hangar', 'plant']);
    expect(MODELS.filter((m) => !kinds.has(m.kind) || !(m.heightM > 0))).toEqual([]);
    for (const k of kinds) expect(MODELS.some((m) => m.kind === k)).toBe(true);
  });
  it('finds every model footprint in the pinned data, and stops when one is missing', () => {
    const els = MODELS.map((m) => ({
      id: m.way,
      tags: { building: 'yes' },
      geometry: [
        [-92.19, 46.84],
        [-92.189, 46.84],
        [-92.189, 46.841],
        [-92.19, 46.84],
      ] as [number, number][],
    }));
    const rings = modelRings({ format: 'duluth-airports-osm', version: 1, elements: els });
    expect(rings.length).toBe(MODELS.length);
    expect(rings[0]?.ring.length).toBe(3);
    expect(() => modelRings({ format: 'duluth-airports-osm', version: 1, elements: els.slice(1) })).toThrow(/missing/);
  });
});
