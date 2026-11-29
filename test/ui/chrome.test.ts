import { describe, expect, it } from 'vitest';
import type { Snapshot, Station } from '../../src/contract';
import { createColorScale } from '../../src/scene/colorScale';
import {
  LAYER_CHIPS,
  chipModel,
  lowHighCard,
  meanWeatherWind,
  rampTicks,
  setWeatherLevel,
  sheetStep,
  statusLine,
} from '../../src/ui/chrome';

function station(key: string, tempC: number, extra: Partial<Station> = {}): Station {
  const reading = {
    id: `nws:${key}:air`,
    source: 'nws' as const,
    network: 'ASOS',
    stationId: key,
    stationKey: key,
    name: `Station ${key}`,
    lat: 46.8,
    lon: -92.1,
    stationElevM: null,
    kind: 'air' as const,
    operator: 'government' as const,
    tempC,
    observedAt: '2026-01-16T01:30:00Z',
    sourceUrl: 'https://example.test',
  };
  return { key, name: `Station ${key}`, lat: 46.8, lon: -92.1, stationElevM: null, operator: 'government', readings: [reading], headline: reading, stale: false, suspect: false, ...extra };
}

function snap(stations: Station[], min: [string, number] | null, max: [string, number] | null): Snapshot {
  return {
    generatedAt: '2026-01-16T01:33:00Z',
    sources: [],
    stations,
    summary: { freshAirStations: stations.length, minAirC: min?.[1] ?? null, maxAirC: max?.[1] ?? null, minAirStationKey: min?.[0] ?? null, maxAirStationKey: max?.[0] ?? null },
  };
}

describe('statusLine', () => {
  it('counts live and stale and names the update time', () => {
    const s = snap([station('a', 1), station('b', 2), station('c', 3, { stale: true })], null, null);
    expect(statusLine(s)).toBe('2 live · 1 stale · updated 7:33 PM CST');
  });
  it('leaves out the stale part when there is none', () => {
    expect(statusLine(snap([station('a', 1)], null, null))).toBe('1 live · updated 7:33 PM CST');
  });
});

describe('lowHighCard', () => {
  const a = station('a', 1.1);
  const b = station('b', 7.2);
  const place = (st: Station) => (st.key === 'a' ? 'in Piedmont Heights' : 'near Superior');

  it('shows the value and the place, never the station name', () => {
    const card = lowHighCard(snap([a, b], ['a', 1.1], ['b', 7.2]), 'F', false, place);
    expect(card.low).toEqual({ key: 'a', value: '34°', place: 'Piedmont Heights', label: 'Coldest reading: 34 degrees in Piedmont Heights. Show on the map.' });
    expect(card.high).toEqual({ key: 'b', value: '45°', place: 'near Superior', label: 'Warmest reading: 45 degrees near Superior. Show on the map.' });
  });

  it('uses the chosen unit', () => {
    expect(lowHighCard(snap([a, b], ['a', 1.1], ['b', 7.2]), 'C', false, place).low?.value).toBe('1°');
  });

  it('says position not set for a station with no set position', () => {
    const c = station('c', 0, { positionNotSet: true });
    const card = lowHighCard(snap([c, b], ['c', 0], ['b', 7.2]), 'F', false, place);
    expect(card.low?.place).toBe('position not set');
    expect(card.low?.label).toBe('Coldest reading: 32 degrees, at a station with no set position. Show on the map.');
  });

  it('shows placeholders while loading, not zeros', () => {
    const card = lowHighCard(null, 'F', true, place);
    expect(card.state).toBe('loading');
    expect(card.low).toBeNull();
    expect(card.high).toBeNull();
  });

  it('says when there is nothing to show', () => {
    expect(lowHighCard(snap([], null, null), 'F', false, place).state).toBe('empty');
    expect(lowHighCard(null, 'F', false, place).state).toBe('empty');
  });
});

describe('rampTicks', () => {
  it('places the coldest and warmest live readings on the ramp', () => {
    const scale = createColorScale([0, 10], 'C'); // domain -1 .. 11
    const t = rampTicks(scale, 0, 10);
    expect(t?.low).toBeCloseTo(1 / 12, 6);
    expect(t?.high).toBeCloseTo(11 / 12, 6);
  });
  it('clamps and handles a missing reading', () => {
    const scale = createColorScale([0, 10], 'C');
    expect(rampTicks(scale, -50, 50)).toEqual({ low: 0, high: 1 });
    expect(rampTicks(scale, null, null)).toBeNull();
  });
});

describe('chips', () => {
  it('has nine layers with short labels and full names, keeping the input ids', () => {
    expect(LAYER_CHIPS.map((c) => c.id)).toEqual([
      'layer-agency', 'layer-citizen', 'layer-water', 'layer-model', 'layer-photo', 'layer-trees', 'layer-hoods', 'layer-lines', 'layer-buildings',
    ]);
    for (const c of LAYER_CHIPS) expect(c.label.length).toBeLessThanOrEqual(9);
  });
  it('models on, off and a failed layer', () => {
    const roads = LAYER_CHIPS.find((c) => c.key === 'lines');
    if (!roads) throw new Error('no roads chip');
    expect(chipModel(roads, true, null)).toEqual({ label: 'Roads', name: 'Roads and rail', on: true, disabled: false, reason: null });
    expect(chipModel(roads, true, 'they did not load')).toEqual({ label: 'Roads', name: 'Roads and rail', on: false, disabled: true, reason: 'Roads and rail are not shown: they did not load.' });
  });
});

describe('weather state', () => {
  it('sets one kind and clamps the level', () => {
    const w = { snow: 0, rain: 0, fog: 0 } as const;
    expect(setWeatherLevel(w, 'snow', 3)).toEqual({ snow: 3, rain: 0, fog: 0 });
    expect(setWeatherLevel(w, 'fog', 9)).toEqual({ snow: 0, rain: 0, fog: 3 });
    expect(setWeatherLevel(w, 'rain', -1)).toEqual({ snow: 0, rain: 0, fog: 0 });
    expect(w.snow).toBe(0);
  });

  it('means the station winds as a vector', () => {
    const wind = (speedMs: number, fromDeg: number | null) => ({ speedMs, fromDeg, gustMs: null, observedAt: '2026-01-16T01:30:00Z' });
    const m = meanWeatherWind([station('a', 1, { wind: wind(4, 350) }), station('b', 1, { wind: wind(2, 10) }), station('c', 1)]);
    expect(m?.speedMs).toBeCloseTo(3, 6);
    expect(m?.fromDeg).toBeCloseTo(0, 3);
  });

  it('gives null when no station has a wind direction', () => {
    expect(meanWeatherWind([station('a', 1)])).toBeNull();
  });
});

describe('sheetStep', () => {
  it('opens, moves to a sub-view, goes back and closes', () => {
    expect(sheetStep('closed', 'toggle')).toBe('settings');
    expect(sheetStep('settings', 'table')).toBe('table');
    expect(sheetStep('table', 'back')).toBe('settings');
    expect(sheetStep('sources', 'back')).toBe('settings');
    expect(sheetStep('sources', 'toggle')).toBe('closed');
    expect(sheetStep('settings', 'escape')).toBe('closed');
    expect(sheetStep('table', 'escape')).toBe('settings');
    expect(sheetStep('closed', 'escape')).toBe('closed');
    expect(sheetStep('closed', 'sources')).toBe('sources');
  });
});
