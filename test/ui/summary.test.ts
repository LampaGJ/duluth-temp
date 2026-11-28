import { describe, expect, it } from 'vitest';
import type { Snapshot, SourceReport, Station } from '../../src/contract';
import { airHeadlinesC, compactLine, filterStations, sourcesSummary, titleLine } from '../../src/ui/summary';

function station(key: string, name: string, tempC: number, extra: Partial<Station> = {}, kind: 'air' | 'water' = 'air'): Station {
  const reading = {
    id: `nws:${key}:${kind}`,
    source: 'nws' as const,
    network: 'ASOS',
    stationId: key,
    stationKey: key,
    name,
    lat: 46.8,
    lon: -92.1,
    stationElevM: null,
    kind,
    operator: 'government' as const,
    tempC,
    observedAt: '2026-01-15T16:00:00Z',
    sourceUrl: 'https://example.test',
  };
  return {
    key,
    name,
    lat: 46.8,
    lon: -92.1,
    stationElevM: null,
    operator: 'government',
    readings: [reading],
    headline: reading,
    stale: false,
    suspect: false,
    ...extra,
  };
}

function snapshot(stations: Station[], min: [string, number] | null, max: [string, number] | null): Snapshot {
  return {
    generatedAt: '2026-01-15T16:10:00Z',
    sources: [],
    stations,
    summary: {
      freshAirStations: stations.length,
      minAirC: min ? min[1] : null,
      maxAirC: max ? max[1] : null,
      minAirStationKey: min ? min[0] : null,
      maxAirStationKey: max ? max[0] : null,
    },
  };
}

describe('titleLine', () => {
  const a = station('a', 'Thompson Hill', 1.1); // 34.0 F
  const b = station('b', 'Park Point', 7.2); // 45.0 F
  it('names the count, the low and the high', () => {
    const snap = snapshot([a, b], ['a', 1.1], ['b', 7.2]);
    expect(titleLine(snap, 'F')).toBe('2 live readings · low 34° at Thompson Hill · high 45° at Park Point');
  });

  it('uses the chosen unit', () => {
    const snap = snapshot([a, b], ['a', 1.1], ['b', 7.2]);
    expect(titleLine(snap, 'C')).toBe('2 live readings · low 1° at Thompson Hill · high 7° at Park Point');
  });

  it('counts older readings separately instead of calling them live', () => {
    const old = station('c', 'Old One', 3, { stale: true });
    const snap = snapshot([a, b, old], ['a', 1.1], ['b', 7.2]);
    expect(titleLine(snap, 'C')).toContain('2 live readings · 1 older than 90 min');
  });

  it('says so when there is no fresh air temperature', () => {
    const snap = snapshot([], null, null);
    expect(titleLine(snap, 'F')).toBe('0 live readings');
  });

  it('uses the singular for one reading', () => {
    const snap = snapshot([a], ['a', 1.1], ['a', 1.1]);
    expect(titleLine(snap, 'C').startsWith('1 live reading ·')).toBe(true);
  });
});

describe('compactLine', () => {
  const a = station('a', 'Thompson Hill', 1.1); // 34.0 F
  const b = station('b', 'Park Point', 7.2); // 45.0 F
  it('gives the air range, the live count and the update time on one line', () => {
    const snap = snapshot([a, b], ['a', 1.1], ['b', 7.2]);
    expect(compactLine(snap, 'F')).toBe('34° to 45° · 2 live · 10:10 AM');
  });

  it('uses the chosen unit', () => {
    const snap = snapshot([a, b], ['a', 1.1], ['b', 7.2]);
    expect(compactLine(snap, 'C')).toBe('1° to 7° · 2 live · 10:10 AM');
  });

  it('leaves out the range when there is no fresh air temperature', () => {
    expect(compactLine(snapshot([], null, null), 'F')).toBe('0 live · 10:10 AM');
  });

  it('shows one value when the low and the high read the same', () => {
    const snap = snapshot([a], ['a', 1.1], ['a', 1.1]);
    expect(compactLine(snap, 'C')).toBe('1° · 1 live · 10:10 AM');
  });

  it('counts older readings separately instead of calling them live', () => {
    const old = station('c', 'Old One', 3, { stale: true });
    const snap = snapshot([a, b, old], ['a', 1.1], ['b', 7.2]);
    expect(compactLine(snap, 'C')).toBe('1° to 7° · 2 live · 1 older · 10:10 AM');
  });

  it('uses a true minus sign below zero', () => {
    const cold = station('d', 'Cold', -3.4);
    const snap = snapshot([cold, b], ['d', -3.4], ['b', 7.2]);
    expect(compactLine(snap, 'C')).toBe('\u22123° to 7° · 2 live · 10:10 AM');
  });

  it('says so when there is no snapshot yet', () => {
    expect(compactLine(null, 'F')).toBe('No readings yet');
  });
});

describe('airHeadlinesC', () => {
  it('keeps only fresh, non-suspect air headlines', () => {
    const list = [
      station('a', 'A', 1),
      station('b', 'B', 2, { stale: true }),
      station('c', 'C', 3, { suspect: true }),
      station('d', 'D', 4, {}, 'water'),
      station('e', 'E', 5),
    ];
    expect(airHeadlinesC(list)).toEqual([1, 5]);
  });
});

describe('filterStations', () => {
  const gov = station('g', 'G', 1);
  const cit = station('c', 'C', 2, { operator: 'citizen' });
  const res = station('r', 'R', 3, { operator: 'research' });
  const wat = station('w', 'W', 4, {}, 'water');
  const all = [gov, cit, res, wat];

  it('shows everything when all layers are on', () => {
    expect(filterStations(all, { agency: true, citizen: true, water: true })).toHaveLength(4);
  });

  it('treats government and research as agency', () => {
    expect(filterStations(all, { agency: true, citizen: false, water: false }).map((s) => s.key)).toEqual(['g', 'r']);
  });

  it('hides citizen stations with the citizen layer off', () => {
    expect(filterStations(all, { agency: true, citizen: false, water: true }).map((s) => s.key)).toEqual(['g', 'r', 'w']);
  });

  it('hides water headlines with the water layer off regardless of operator', () => {
    expect(filterStations(all, { agency: true, citizen: true, water: false }).map((s) => s.key)).toEqual(['g', 'c', 'r']);
  });
});

describe('sourcesSummary', () => {
  const src = (status: 'ok' | 'error'): SourceReport => ({
    source: 'nws',
    label: 'NWS',
    homepage: 'https://x.test',
    status,
    error: status === 'error' ? 'down' : null,
    fetchedAt: '2026-01-15T16:00:00Z',
    counts: { stationsInArea: 0, withoutTemperature: 0, unreachable: 0, expired: 0 },
    readings: [],
  });

  it('counts sources and failures', () => {
    expect(sourcesSummary([src('ok'), src('ok'), src('error')])).toBe('3 sources · 1 failed');
    expect(sourcesSummary([src('ok')])).toBe('1 source');
    expect(sourcesSummary([])).toBe('No sources');
  });
});
