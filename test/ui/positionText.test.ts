import { describe, expect, it } from 'vitest';
import type { PositionCounts, Snapshot, Station, WindCounts } from '../../src/contract';
import { POSITION_SHORT_NOTE, positionCountsSentence, positionNote, titleLine, windCountsSentence } from '../../src/ui/summary';

const counts = (c: Partial<WindCounts>): WindCounts => ({
  reporting: 0,
  absent: 0,
  badSpeed: 0,
  expired: 0,
  unattached: 0,
  badDirection: 0,
  droppedGust: 0,
  ...c,
});

describe('windCountsSentence (sources panel)', () => {
  it('says how many stations report wind and why the others were left out', () => {
    expect(windCountsSentence(counts({ reporting: 19, absent: 3, badSpeed: 1, expired: 2 }))).toBe(
      'Wind: 19 stations report it · 3 without a wind speed · 1 with a speed that cannot be real · 2 too old',
    );
  });
  it('still explains every zero', () => {
    expect(windCountsSentence(counts({ reporting: 0 }))).toBe('Wind: 0 stations report it · 0 without a wind speed · 0 with a speed that cannot be real · 0 too old');
  });
  it('uses the singular for one station', () => {
    expect(windCountsSentence(counts({ reporting: 1 })).startsWith('Wind: 1 station reports it ·')).toBe(true);
  });
});

describe('positionCountsSentence (sources panel)', () => {
  const n = (notSet: number): PositionCounts => ({ notSet });
  it('names one station', () => {
    expect(positionCountsSentence(n(1))).toBe('1 station reports a default position and is left out of neighborhood averages.');
  });
  it('names several stations', () => {
    expect(positionCountsSentence(n(3))).toBe('3 stations report a default position and are left out of neighborhood averages.');
  });
  it('is null when there are none, so no sentence is shown', () => {
    expect(positionCountsSentence(n(0))).toBeNull();
    expect(positionCountsSentence(undefined)).toBeNull();
  });
});

describe('positionNote (station detail)', () => {
  it('says the station reports the centre of Duluth when it stands on that default point', () => {
    expect(positionNote({ lat: 46.7867, lon: -92.1005 })).toBe('This station reports a default position (the centre of Duluth); where it really stands is not known.');
  });
  it('says the position is shared when it is flagged somewhere else, and never claims the centre of Duluth', () => {
    const text = positionNote({ lat: 46.81234, lon: -92.01234 });
    expect(text).toBe('This station reports the same position as another station with a different name, so it is probably a default; where it really stands is not known.');
    expect(text.includes('centre of Duluth')).toBe(false);
  });
  it('has a short form for the table name cell', () => {
    expect(POSITION_SHORT_NOTE).toBe('position not set');
  });
});

describe('titleLine for a station with no set position', () => {
  const reading = (key: string, tempC: number) => ({
    id: `x:${key}:air`,
    source: 'ambient' as const,
    network: 'n',
    stationId: key,
    stationKey: key,
    name: key,
    lat: 46.7867,
    lon: -92.1005,
    stationElevM: null,
    kind: 'air' as const,
    operator: 'citizen' as const,
    tempC,
    observedAt: '2026-11-28T17:00:00Z',
    sourceUrl: 'https://example.invalid/',
  });
  const station = (key: string, tempC: number, extra: Partial<Station> = {}): Station => ({
    key,
    name: key,
    lat: 46.7867,
    lon: -92.1005,
    stationElevM: null,
    operator: 'citizen',
    readings: [reading(key, tempC)],
    headline: reading(key, tempC),
    stale: false,
    suspect: false,
    ...extra,
  });
  const snap = (stations: Station[], lo: string, hi: string, minC: number, maxC: number): Snapshot => ({
    generatedAt: '2026-11-28T17:00:00Z',
    sources: [],
    stations,
    summary: { freshAirStations: stations.length, minAirC: minC, maxAirC: maxC, minAirStationKey: lo, maxAirStationKey: hi },
  });
  const placeOf = () => 'in Downtown';

  it('never names a place for it, with or without a place function', () => {
    const a = station('a', 2.2, { positionNotSet: true });
    const b = station('b', 7.2);
    const s = snap([a, b], 'a', 'b', 2.2, 7.2);
    expect(titleLine(s, 'F', placeOf)).toBe('2 live readings · low 36° at a station with no set position · high 45° in Downtown');
    expect(titleLine(s, 'F')).toBe('2 live readings · low 36° at a station with no set position · high 45° at b');
  });

  it('keeps the station temperature in the high or low value (it is a real reading)', () => {
    const a = station('a', 2.2);
    const b = station('b', 9, { positionNotSet: true });
    expect(titleLine(snap([a, b], 'a', 'b', 2.2, 9), 'C', placeOf)).toBe('2 live readings · low 2° in Downtown · high 9° at a station with no set position');
  });
});
