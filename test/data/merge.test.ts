import { describe, expect, it } from 'vitest';
import type { Operator, Reading, ReadingKind, SourceId, SourceReport } from '../../src/contract';
import { buildStations, summarise } from '../../src/data/merge';

const NOW = new Date('2026-11-28T17:00:00Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

interface Spec {
  source?: SourceId;
  id: string;
  key: string;
  lat?: number;
  lon?: number;
  elev?: number | null;
  kind?: ReadingKind;
  op?: Operator;
  temp?: number;
  ageMin?: number;
  name?: string;
}

function reading(s: Spec): Reading {
  const source = s.source ?? 'nws';
  const kind = s.kind ?? 'air';
  return {
    id: `${source}:${s.id}:${kind}`,
    source,
    network: 'test',
    stationId: s.id,
    stationKey: s.key,
    name: s.name ?? s.id,
    lat: s.lat ?? 46.8,
    lon: s.lon ?? -92.1,
    stationElevM: s.elev === undefined ? null : s.elev,
    kind,
    operator: s.op ?? 'government',
    tempC: s.temp ?? 1,
    observedAt: minutesAgo(s.ageMin ?? 10),
    sourceUrl: 'https://example.invalid/',
  };
}

function report(source: SourceId, readings: Reading[]): SourceReport {
  return {
    source,
    label: source,
    homepage: 'https://example.invalid/',
    status: 'ok',
    error: null,
    fetchedAt: NOW.toISOString(),
    counts: { stationsInArea: readings.length, withoutTemperature: 0, unreachable: 0, expired: 0 },
    readings,
  };
}

const one = (readings: Reading[]) => buildStations([report('nws', readings)], NOW);

describe('buildStations: grouping and priority', () => {
  it('groups readings of the same key and keeps every one, freshest first', () => {
    const stations = buildStations(
      [
        report('nws', [reading({ id: 'KDLH', key: 'DLH', temp: 3, ageMin: 30 })]),
        report('iem', [
          reading({ source: 'iem', id: 'DLH', key: 'DLH', temp: 3.3, ageMin: 5 }),
          reading({ source: 'iem', id: 'DLH', key: 'DLH', kind: 'pavement', temp: 0.5, ageMin: 20 }),
        ]),
      ],
      NOW,
    );
    expect(stations).toHaveLength(1);
    const s = stations[0]!;
    expect(s.key).toBe('DLH');
    expect(s.readings.map((r) => r.id)).toEqual(['iem:DLH:air', 'iem:DLH:pavement', 'nws:KDLH:air']);
    expect(s.headline.id).toBe('iem:DLH:air');
  });

  it('takes position, name, elevation and operator from the highest-priority source, not the nearest', () => {
    const stations = buildStations(
      [
        report('ambient', [
          reading({ source: 'ambient', id: 'a', key: 'X', lat: 46.81, lon: -92.11, elev: 300, name: 'Ambient', op: 'citizen' }),
        ]),
        report('iem', [reading({ source: 'iem', id: 'X', key: 'X', lat: 46.82, lon: -92.12, elev: null, name: 'IEM', op: 'research' })]),
        report('nws', [reading({ source: 'nws', id: 'X', key: 'X', lat: 46.83, lon: -92.13, elev: null, name: 'NWS', op: 'government' })]),
      ],
      NOW,
    );
    const s = stations[0]!;
    expect(s.name).toBe('NWS');
    expect([s.lat, s.lon]).toEqual([46.83, -92.13]);
    expect(s.operator).toBe('government');
    // nws and iem have no elevation, so the first non-null in priority order is Ambient's.
    expect(s.stationElevM).toBe(300);
  });

  it('prefers iem over coops over usgs over ambient for position', () => {
    const order: SourceId[] = ['ambient', 'usgs', 'coops', 'iem'];
    const readings = order.map((source, i) => ({
      source,
      r: reading({ source, id: source, key: 'K', lat: 46.7 + i * 0.01, name: source, kind: source === 'ambient' ? 'air' : 'water' }),
    }));
    const reports = readings.map(({ source, r }) => report(source, [r]));
    expect(buildStations(reports, NOW)[0]!.name).toBe('iem');
    expect(buildStations(reports.filter((r) => r.source !== 'iem'), NOW)[0]!.name).toBe('coops');
    expect(buildStations(reports.filter((r) => r.source !== 'iem' && r.source !== 'coops'), NOW)[0]!.name).toBe('usgs');
  });

  it('takes the first non-null elevation in priority order', () => {
    const s = buildStations(
      [
        report('nws', [reading({ id: 'X', key: 'X', elev: 400 })]),
        report('iem', [reading({ source: 'iem', id: 'X', key: 'X', elev: 100 })]),
      ],
      NOW,
    )[0]!;
    expect(s.stationElevM).toBe(400);
  });

  it('keeps two different keys as two stations even when they sit at the same spot', () => {
    const stations = one([reading({ id: 'A', key: 'A' }), reading({ id: 'B', key: 'B' })]);
    expect(stations.map((s) => s.key)).toEqual(['A', 'B']);
  });

  it('returns stations sorted by key', () => {
    const stations = one([reading({ id: 'B', key: 'B' }), reading({ id: 'A', key: 'A' }), reading({ id: 'C', key: 'C' })]);
    expect(stations.map((s) => s.key)).toEqual(['A', 'B', 'C']);
  });

  it('ignores a failed source', () => {
    const failed: SourceReport = { ...report('iem', []), status: 'error', error: 'It broke.' };
    expect(buildStations([failed, report('nws', [reading({ id: 'A', key: 'A' })])], NOW)).toHaveLength(1);
  });
});

describe('buildStations: headline', () => {
  it('uses the freshest air reading', () => {
    const s = one([
      reading({ id: 'A', key: 'A', temp: 1, ageMin: 40 }),
      reading({ source: 'iem', id: 'A', key: 'A', temp: 2, ageMin: 5 }),
    ])[0]!;
    expect(s.headline.tempC).toBe(2);
  });

  it('prefers air to a fresher water reading', () => {
    const s = one([
      reading({ id: 'A', key: 'A', temp: 1, ageMin: 60 }),
      reading({ source: 'coops', id: 'A', key: 'A', kind: 'water', temp: 9, ageMin: 1 }),
    ])[0]!;
    expect(s.headline.kind).toBe('air');
    expect(s.readings[0]!.kind).toBe('water'); // the list is still freshest first
  });

  it('falls back to the freshest water reading when there is no air', () => {
    const s = one([
      reading({ id: 'A', key: 'A', kind: 'water', temp: 9, ageMin: 30 }),
      reading({ source: 'usgs', id: 'A', key: 'A', kind: 'water', temp: 8, ageMin: 5 }),
    ])[0]!;
    expect(s.headline.tempC).toBe(8);
  });

  it('does not emit a station that only has pavement readings', () => {
    expect(one([reading({ id: 'A', key: 'A', kind: 'pavement' })])).toEqual([]);
  });

  it('emits a station with pavement and air, and keeps the pavement reading', () => {
    const s = one([reading({ id: 'A', key: 'A', kind: 'pavement' }), reading({ id: 'A', key: 'A', kind: 'air' })])[0]!;
    expect(s.readings).toHaveLength(2);
    expect(s.headline.kind).toBe('air');
  });
});

describe('buildStations: stale', () => {
  it('is not stale at exactly 90 minutes and is stale after', () => {
    expect(one([reading({ id: 'A', key: 'A', ageMin: 90 })])[0]!.stale).toBe(false);
    expect(one([reading({ id: 'A', key: 'A', ageMin: 91 })])[0]!.stale).toBe(true);
    expect(one([reading({ id: 'A', key: 'A', ageMin: 5 })])[0]!.stale).toBe(false);
  });

  it('judges staleness by the headline, not by an older reading', () => {
    const s = one([reading({ id: 'A', key: 'A', ageMin: 5 }), reading({ source: 'iem', id: 'A', key: 'A', ageMin: 200 })])[0]!;
    expect(s.stale).toBe(false);
  });
});

describe('buildStations: suspect', () => {
  const cluster = (temps: number[], extra: Partial<Spec> = {}) =>
    temps.map((t, i) => reading({ id: `S${i}`, key: `S${i}`, lat: 46.8 + i * 0.005, lon: -92.1, temp: t, ...extra }));
  const flags = (stations: ReturnType<typeof one>) => Object.fromEntries(stations.map((s) => [s.key, s.suspect]));

  it('flags one planted outlier among agreeing neighbours', () => {
    const stations = one(cluster([2, 2.5, 3, 2, 3.5, 25]));
    expect(flags(stations)).toEqual({ S0: false, S1: false, S2: false, S3: false, S4: false, S5: true });
  });

  it('does not flag a lone station', () => {
    expect(one([reading({ id: 'A', key: 'A', temp: 40 })])[0]!.suspect).toBe(false);
  });

  it('does not flag a station with fewer than three neighbours', () => {
    const stations = one(cluster([2, 2, 30]));
    expect(stations.every((s) => !s.suspect)).toBe(true);
  });

  it('flags a station with exactly three neighbours', () => {
    const stations = one(cluster([2, 2, 2, 30]));
    expect(flags(stations).S3).toBe(true);
  });

  it('uses a greater-than test: a difference of exactly 10 with two agreeing neighbours is not suspect', () => {
    // S3 reads 12 C against a median of 2 C (difference exactly 10) and two neighbours read 12 C as well.
    const stations = one(cluster([2, 2, 2, 12, 12, 12]));
    expect(flags(stations).S3).toBe(false);
    expect(flags(stations).S4).toBe(false);
  });

  it('flags a difference of exactly 10 when no neighbour agrees (the soft rule)', () => {
    const stations = one(cluster([2, 2, 2, 12]));
    expect(flags(stations).S3).toBe(true);
  });

  it('replays the faulty-station case: 10.6 C among neighbours near 0.6 C (a difference of exactly 10) is suspect', () => {
    // Seven stations in one line, about half a kilometre apart. S0 reads 51 F; its six neighbours read about 33 F.
    // The earlier rule (more than 10 C from the median) let this one through because 10.6 - 0.6 is exactly 10.
    const stations = one(cluster([10.6, 0.4, 0.5, 0.6, 0.6, 0.7, 0.8]));
    expect(flags(stations).S0).toBe(true);
    expect(Object.values(flags(stations)).filter(Boolean)).toHaveLength(1);
  });

  it('ignores neighbours beyond the radius', () => {
    const far = [2, 2, 2].map((t, i) => reading({ id: `F${i}`, key: `F${i}`, lat: 46.8 + 0.2 + i * 0.001, temp: t })); // about 22 km north
    const stations = one([reading({ id: 'A', key: 'A', temp: 30 }), ...far]);
    expect(stations.find((s) => s.key === 'A')!.suspect).toBe(false);
  });

  it('ignores stale neighbours', () => {
    const stale = [2, 2, 2].map((t, i) => reading({ id: `T${i}`, key: `T${i}`, lat: 46.8 + (i + 1) * 0.002, temp: t, ageMin: 120 }));
    const stations = one([reading({ id: 'A', key: 'A', temp: 30 }), ...stale]);
    expect(stations.find((s) => s.key === 'A')!.suspect).toBe(false);
  });

  it('does not judge a stale station', () => {
    const stations = one(cluster([2, 2, 2, 30], { ageMin: 120 }));
    expect(stations.every((s) => !s.suspect)).toBe(true);
  });

  it('ignores stations whose headline is water', () => {
    const water = [2, 2, 2].map((t, i) => reading({ id: `W${i}`, key: `W${i}`, kind: 'water', lat: 46.8 + (i + 1) * 0.002, temp: t }));
    const stations = one([reading({ id: 'A', key: 'A', temp: 30 }), ...water]);
    expect(stations.find((s) => s.key === 'A')!.suspect).toBe(false);
  });

  it('compares with only the eight nearest neighbours', () => {
    // Eight near stations agree on 2 C; twelve farther ones read 30 C. Compared with all twenty the median would be 30 C,
    // so the station would be flagged; compared with the eight nearest it is not.
    const near = Array.from({ length: 8 }, (_, i) => reading({ id: `N${i}`, key: `N${i}`, lat: 46.8 + (i + 1) * 0.001, temp: 2 }));
    const farther = Array.from({ length: 12 }, (_, i) => reading({ id: `H${i}`, key: `H${i}`, lat: 46.8 + (i + 9) * 0.004, temp: 30 }));
    const stations = one([reading({ id: 'A', key: 'A', temp: 2 }), ...near, ...farther]);
    expect(stations.find((s) => s.key === 'A')!.suspect).toBe(false);
  });

  it('reaches past five neighbours: the sixth to eighth nearest count toward the median', () => {
    // Four near stations read 2 C and six farther ones read 30 C. The eight nearest are four of each, so the median is
    // 16 C and A (2 C) is 14 C away, which is more than 10 C whatever the support. With five neighbours the median
    // would be 2 C and A would not be flagged.
    const near = Array.from({ length: 4 }, (_, i) => reading({ id: `N${i}`, key: `N${i}`, lat: 46.8 + (i + 1) * 0.001, temp: 2 }));
    const farther = Array.from({ length: 6 }, (_, i) => reading({ id: `H${i}`, key: `H${i}`, lat: 46.8 + (i + 5) * 0.004, temp: 30 }));
    const stations = one([reading({ id: 'A', key: 'A', temp: 2 }), ...near, ...farther]);
    expect(stations.find((s) => s.key === 'A')!.suspect).toBe(true);
  });

  it('uses the median, so one hot neighbour does not hide an outlier', () => {
    // S5 reads 14 C. Its neighbours read 2, 2, 2, 2 and 40: the median is 2 (difference 12, suspect);
    // the mean would be 9.6 (difference 4.4, not suspect).
    const stations = one(cluster([2, 2, 2, 2, 40, 14]));
    expect(flags(stations).S5).toBe(true);
  });

  it('is one pass against the unflagged set: two outliers do not rescue each other or clear the rest', () => {
    const stations = one(cluster([2, 2, 2, 2, 2, 30, 31]));
    expect(flags(stations)).toMatchObject({ S0: false, S1: false, S5: true, S6: true });
  });

  describe('support rule', () => {
    it('flags a station more than 10 C from the median even when two or more neighbours agree with it', () => {
      // S0 reads 12 C. Four neighbours read 0 C; two read 12 and 12.5 C and agree with it. The median is 0 C.
      const stations = one(cluster([12, 12, 12.5, 0, 0, 0, 0]));
      expect(flags(stations).S0).toBe(true);
    });

    it('flags a station 6 C from the median with exactly one agreeing neighbour', () => {
      // S4 reads 6 C; neighbours read 0, 0, 0 and 5 C. The median is 0 C and only the 5 C neighbour is within 3 C.
      const stations = one(cluster([0, 0, 0, 5, 6]));
      expect(flags(stations).S4).toBe(true);
    });

    it('does not flag a station 6 C from the median with two agreeing neighbours', () => {
      // S5 reads 6 C; neighbours read 0, 0, 0, 5 and 5.5 C. The median is 0 C and two neighbours are within 3 C.
      const stations = one(cluster([0, 0, 0, 5, 5.5, 6]));
      expect(flags(stations).S5).toBe(false);
    });

    it('uses a greater-than test for the soft difference: exactly 5 C from the median is not suspect', () => {
      const stations = one(cluster([0, 0, 0, 5]));
      expect(flags(stations).S3).toBe(false);
    });

    it('flags a lone reading just over 5 C from the median', () => {
      const stations = one(cluster([0, 0, 0, 5.5]));
      expect(flags(stations).S3).toBe(true);
    });

    it('counts a neighbour exactly 3 C away as agreeing', () => {
      // S5 reads 6 C against a median of 0 C. Two neighbours read exactly 3 C and so support it.
      const stations = one(cluster([0, 0, 0, 3, 3, 6]));
      expect(flags(stations).S5).toBe(false);
    });

    it('does not count a neighbour more than 3 C away as agreeing', () => {
      const stations = one(cluster([0, 0, 0, 2.9, 2.9, 6]));
      expect(flags(stations).S5).toBe(true);
    });

    it('marks no station on either side of a sharp front 7 C wide', () => {
      // Positions are in km east and north of a corner point. Cold stations sit west of x = 0 and warm ones east of it, so
      // the cold station at x = 0 has three cold neighbours and five warm ones: its median is warm, it is about 7 C
      // off it, and its three cold neighbours support it.
      const at = (id: string, eastKm: number, temp: number) =>
        reading({ id, key: id, lat: 46.8, lon: -92.1 + eastKm / 76, temp });
      const stations = one([
        at('C1', 0, 0),
        at('C2', -0.5, -0.3),
        at('C3', -1, 0.2),
        at('C4', -1.5, 0.4),
        at('W1', 0.5, 7),
        at('W2', 1, 7.3),
        at('W3', 1.5, 6.8),
        at('W4', 2, 7.1),
        at('W5', 2.5, 6.9),
      ]);
      expect(stations.filter((s) => s.suspect).map((s) => s.key)).toEqual([]);
    });

    it('flags a lone station beside the same front when no neighbour reads near it', () => {
      const at = (id: string, eastKm: number, temp: number) =>
        reading({ id, key: id, lat: 46.8, lon: -92.1 + eastKm / 76, temp });
      const stations = one([
        at('C1', 0, 0),
        at('W1', 0.5, 7),
        at('W2', 1, 7.3),
        at('W3', 1.5, 6.8),
        at('W4', 2, 7.1),
        at('W5', 2.5, 6.9),
      ]);
      expect(flags(stations).C1).toBe(true);
    });
  });
});

describe('summarise', () => {
  it('summarises fresh, non-suspect air headlines only', () => {
    const stations = one([
      ...[2, 2.5, 3, 2, 3.5].map((t, i) => reading({ id: `S${i}`, key: `S${i}`, lat: 46.8 + i * 0.005, temp: t })),
      reading({ id: 'HOT', key: 'HOT', lat: 46.8, lon: -92.101, temp: 25 }), // suspect
      reading({ id: 'OLD', key: 'OLD', lat: 46.85, temp: -20, ageMin: 300 }), // stale
      reading({ id: 'LAKE', key: 'LAKE', kind: 'water', lat: 46.9, temp: 0.1 }), // water
    ]);
    const sum = summarise(stations);
    expect(sum).toEqual({
      freshAirStations: 5,
      minAirC: 2,
      maxAirC: 3.5,
      minAirStationKey: 'S0',
      maxAirStationKey: 'S4',
    });
  });

  it('is empty, not zero, when there is nothing to summarise', () => {
    expect(summarise([])).toEqual({
      freshAirStations: 0,
      minAirC: null,
      maxAirC: null,
      minAirStationKey: null,
      maxAirStationKey: null,
    });
  });
});
