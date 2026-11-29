import { describe, expect, it } from 'vitest';
import type { OuterModelField, Reading, Station } from '../src/contract';
import { fieldStations, fieldTexels } from '../src/scene/outerField';

const model: OuterModelField = {
  provider: 'Open-Meteo',
  homepage: 'https://open-meteo.com/',
  fetchedAt: '2026-11-29T21:20:00.000Z',
  validAt: '2026-11-29T21:15:00.000Z',
  cols: 3,
  rows: 3,
  lats: [46, 46.75, 47.5],
  lons: [-93, -92, -91],
  tempC: [1, 1, 1, 1, 1, 1, 1, 1, 1],
  elevM: [300, 300, 300, 300, 300, 300, 300, 300, 300],
};

function station(key: string, lat: number, lon: number, tempC: number, extra: Partial<Station> = {}): Station {
  const headline: Reading = {
    id: `ambient:${key}:air`,
    source: 'ambient',
    network: 'Ambient Weather Network',
    stationId: key,
    stationKey: key,
    name: key,
    lat,
    lon,
    stationElevM: null,
    kind: 'air',
    operator: 'citizen',
    tempC,
    observedAt: '2026-11-29T21:00:00Z',
    sourceUrl: 'https://ambientweather.net/',
  };
  return { key, name: key, lat, lon, stationElevM: null, operator: 'citizen', readings: [headline], headline, stale: false, suspect: false, ...extra };
}

/** About 1 km per world unit around 46.75 N, -92 E. */
const worldToLonLat = (x: number, z: number) => ({ lon: -92 + x / 76.3, lat: 46.75 - z / 111.2 });

describe('fieldStations', () => {
  it('drops stale, suspect, unplaced-position and water stations', () => {
    const water = station('w', 46.7, -92, 3);
    const list = [
      station('ok', 46.7, -92, 3),
      station('stale', 46.7, -92, 3, { stale: true }),
      station('suspect', 46.7, -92, 3, { suspect: true }),
      station('nopos', 46.7, -92, 3, { positionNotSet: true }),
      { ...water, headline: { ...water.headline, kind: 'water' as const } },
    ];
    expect(fieldStations(list).map((s) => s.key)).toEqual(['ok']);
  });
});

describe('fieldTexels', () => {
  const run = (stations: Station[]) =>
    fieldTexels({ model, stations, radiusKm: 69, n: 32, worldToLonLat, groundM: () => 300, colour: (c) => [Math.round(c * 10), 0, 0] });

  it('is opaque at the centre and clear at the corners of the square', () => {
    const t = run([]);
    const centre = (16 * 32 + 16) * 4 + 3;
    expect(t.rgba[centre]).toBe(255);
    expect(t.rgba[3]).toBe(0);
    expect(t.rgba[(32 * 32 - 1) * 4 + 3]).toBe(0);
  });

  it('colours every texel, also where it is clear', () => {
    const t = run([]);
    expect(t.rgba[0]).toBe(10);
  });

  it('counts the stations that corrected the field', () => {
    expect(run([station('a', 46.75, -92, 5), station('b', 46.75, -92, 5, { stale: true })]).stationCount).toBe(1);
  });
});
