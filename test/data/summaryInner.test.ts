import { describe, expect, it } from 'vitest';
import type { Reading, Station } from '../../src/contract';
import { summarise } from '../../src/data/merge';

function station(key: string, lat: number, lon: number, tempC: number): Station {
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
  return { key, name: key, lat, lon, stationElevM: null, operator: 'citizen', readings: [headline], headline, stale: false, suspect: false };
}

describe('the LOW and HIGH summary', () => {
  it('keeps to stations inside the inner map', () => {
    const s = summarise([
      station('inner-cold', 46.8, -92.1, -2),
      station('inner-warm', 46.7, -92.0, 3),
      station('outer-colder', 47.3, -92.9, -9),
      station('outer-warmer', 46.2, -91.4, 9),
    ]);
    expect(s.minAirStationKey).toBe('inner-cold');
    expect(s.maxAirStationKey).toBe('inner-warm');
    expect(s.minAirC).toBe(-2);
    expect(s.maxAirC).toBe(3);
    expect(s.freshAirStations).toBe(2);
  });
});
