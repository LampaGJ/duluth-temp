// Wind through every adapter, read from the real captured responses (test/fixtures/*-wind.json), then merged.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Reading, SourceReport, WindCounts } from '../../src/contract';
import { loadSnapshot } from '../../src/data';
import { buildStations } from '../../src/data/merge';
import { getInventory } from '../../src/data/stationInventory';
import { parseAmbient } from '../../src/data/sources/ambient';
import { COOPS_STATIONS, coopsUrl, fetchCoops, parseCoops } from '../../src/data/sources/coops';
import { parseIem } from '../../src/data/sources/iem';
import { parseNws, type NwsProbe } from '../../src/data/sources/nws';
import { parseUsgs } from '../../src/data/sources/usgs';
import { emptyWindCounts } from '../../src/data/wind';
import ambientWind from '../fixtures/ambient-devices-wind.json';
import coopsAir from '../fixtures/coops-air.json';
import coopsWater from '../fixtures/coops-water.json';
import coopsWind from '../fixtures/coops-wind.json';
import iemWind from '../fixtures/iem-currents-wind.json';
import nwsWind from '../fixtures/nws-observations-wind.json';
import usgs from '../fixtures/usgs-iv.json';

/** The wind fixtures were captured at about 02:30 UTC on 2026-11-29. */
const NOW = new Date('2026-11-29T02:45:00Z');
type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const copy = (x: unknown): Loose => structuredClone(x) as Loose;
const inv = getInventory();
const station = (id: string) => {
  const s = inv.nws.find((x) => x.id === id);
  if (!s) throw new Error(`fixture station ${id} is not in the inventory`);
  return s;
};
const ok = (json: unknown) => ({ kind: 'ok' as const, json });
const wc = (partial: Partial<WindCounts>): WindCounts => ({ ...emptyWindCounts(), ...partial });
const reading = (r: SourceReport, id: string): Reading => {
  const found = r.readings.find((x) => x.id === id);
  if (!found) throw new Error(`no reading ${id}`);
  return found;
};

describe('NWS wind', () => {
  const obs = nwsWind.observations as Record<string, unknown>;
  const probes = (o: Record<string, unknown> = obs): NwsProbe[] =>
    Object.entries(o).map(([id, json]) => ({ station: station(id), outcome: ok(json) }));

  it('reads wind from the real observations: km/h converted to m/s, direction kept, null gust kept null', () => {
    const report = parseNws(probes(), NOW);
    expect(reading(report, 'nws:KDLH:air').wind).toEqual({
      speedMs: 6.7, // 24.12 km/h
      fromDeg: 280,
      gustMs: null,
      observedAt: '2026-11-29T01:55:00.000Z',
    });
    expect(reading(report, 'nws:AW294:air').wind).toEqual({
      speedMs: 2.68, // 9.648 km/h
      fromDeg: 283,
      gustMs: 4.47, // 16.092 km/h
      observedAt: '2026-11-29T01:36:00.000Z',
    });
  });

  it('counts wind per source: three reporting, one with no speed (and no temperature either)', () => {
    const report = parseNws(probes(), NOW);
    expect(report.windCounts).toEqual(wc({ reporting: 3, absent: 1 })); // MN080 has a gust but no speed
    expect(report.counts.withoutTemperature).toBe(1); // MN080; the temperature counts are unchanged
    expect(report.readings).toHaveLength(3);
  });

  it('leaves the temperature reading exactly as before when the wind is added', () => {
    const { wind: _wind, ...rest } = reading(parseNws(probes(), NOW), 'nws:KDLH:air');
    expect(rest.tempC).toBe(3.3);
    expect(Object.keys(rest)).not.toContain('wind');
  });

  it('converts by the unit code: m/s stays, an unknown unit is dropped and counted', () => {
    const ms = copy(obs);
    ms.KDLH.properties.windSpeed = { unitCode: 'wmoUnit:m_s-1', value: 10 };
    ms.KDLH.properties.windGust = { unitCode: 'wmoUnit:m_s-1', value: 14 };
    const a = reading(parseNws(probes(ms), NOW), 'nws:KDLH:air');
    expect(a.wind).toMatchObject({ speedMs: 10, gustMs: 14 });

    const odd = copy(obs);
    odd.KDLH.properties.windSpeed = { unitCode: 'wmoUnit:furlong_fortnight-1', value: 10 };
    const report = parseNws(probes(odd), NOW);
    expect(reading(report, 'nws:KDLH:air').wind).toBeUndefined();
    expect(reading(report, 'nws:KDLH:air').tempC).toBe(3.3);
    expect(report.windCounts?.badSpeed).toBe(1);
  });

  it('never loses a temperature to a bad wind: wrong shape, too fast, or a gust below the speed', () => {
    const body = copy(obs);
    body.KDLH.properties.windSpeed = { unitCode: 'wmoUnit:km_h-1', value: 'fast' }; // wrong shape
    body.AW294.properties.windSpeed = { unitCode: 'wmoUnit:km_h-1', value: 400 }; // 111 m/s
    body.AR992.properties.windGust = { unitCode: 'wmoUnit:km_h-1', value: 1 }; // below the 5.81 m/s speed
    const report = parseNws(probes(body), NOW);
    expect(report.readings.map((r) => r.id).sort()).toEqual(['nws:AR992:air', 'nws:AW294:air', 'nws:KDLH:air']);
    expect(report.readings.filter((r) => r.wind === undefined).map((r) => r.id).sort()).toEqual([
      'nws:AW294:air',
      'nws:KDLH:air',
    ]);
    expect(reading(report, 'nws:AR992:air').wind).toMatchObject({ speedMs: 5.81, gustMs: null });
    expect(report.windCounts).toEqual(wc({ reporting: 1, badSpeed: 2, absent: 1, droppedGust: 1 }));
  });

  it('puts an out-of-range direction at null and counts it, keeping the speed', () => {
    const body = copy(obs);
    body.KDLH.properties.windDirection = { unitCode: 'wmoUnit:degree_(angle)', value: 400 };
    const report = parseNws(probes(body), NOW);
    expect(reading(report, 'nws:KDLH:air').wind).toMatchObject({ speedMs: 6.7, fromDeg: null });
    expect(report.windCounts?.badDirection).toBe(1);
  });

  it('counts a valid wind whose station has no temperature as unattached', () => {
    const body = copy(obs);
    body.MN080.properties.windSpeed = { unitCode: 'wmoUnit:km_h-1', value: 10 };
    const report = parseNws(probes(body), NOW);
    expect(report.windCounts).toEqual(wc({ reporting: 3, unattached: 1 }));
  });

  it('counts an old wind as expired along with its temperature', () => {
    const report = parseNws(probes(), new Date('2026-11-30T03:00:00Z'));
    expect(report.counts.expired).toBe(3);
    expect(report.windCounts).toEqual(wc({ expired: 3, absent: 1 }));
  });

  it('accounts for every answered station: the wind counts add up', () => {
    const c = parseNws(probes(), NOW).windCounts!;
    expect(c.reporting + c.unattached + c.absent + c.badSpeed + c.expired).toBe(4);
  });

  it('reads the old temperature-only fixture without wind and without complaint', () => {
    const report = parseNws([{ station: station('KDLH'), outcome: ok({ properties: { timestamp: '2026-11-28T16:00:00+00:00', temperature: { unitCode: 'wmoUnit:degC', value: 3 } } }) }], new Date('2026-11-28T17:00:00Z'));
    expect(report.readings[0]?.wind).toBeUndefined();
    expect(report.windCounts).toEqual(wc({ absent: 1 }));
  });
});

describe('IEM wind', () => {
  const inventory = inv.iem;

  it('reads sknt, drct and gust from the real rows: knots converted to m/s', () => {
    const report = parseIem(iemWind, inventory, NOW);
    expect(reading(report, 'iem:DLH:air').wind).toEqual({
      speedMs: 6.17, // 12 knots
      fromDeg: 290,
      gustMs: 11.83, // 23 knots
      observedAt: '2026-11-29T02:22:00.000Z',
    });
    expect(reading(report, 'iem:PKBW3:air').wind).toMatchObject({ speedMs: 2.77, fromDeg: 303, gustMs: null });
    expect(reading(report, 'iem:DYT:air').wind).toMatchObject({ speedMs: 7.72, fromDeg: 280, gustMs: 11.32 });
  });

  it('puts the wind on the air reading only, not on the pavement reading', () => {
    const report = parseIem(iemWind, inventory, NOW);
    expect(reading(report, 'iem:MN046:air').wind).toMatchObject({ speedMs: 1.8, fromDeg: 5, gustMs: 4.7 });
    expect(reading(report, 'iem:MN046:pavement').wind).toBeUndefined();
  });

  it('counts wind: four reporting, DULM5 (no wind, no temperature) absent', () => {
    const report = parseIem(iemWind, inventory, NOW);
    expect(report.windCounts).toEqual(wc({ reporting: 4, absent: 1 }));
    expect(report.counts.withoutTemperature).toBe(1); // unchanged meaning
  });

  it('never loses a temperature to a bad wind', () => {
    const body = copy(iemWind);
    body.data[0].sknt = 'calm'; // wrong type
    body.data[1].sknt = 500; // 257 m/s
    body.data[3].gust = 1; // below 2.77 m/s
    const report = parseIem(body, inventory, NOW);
    expect(reading(report, 'iem:DLH:air').tempC).toBe(3.33);
    expect(reading(report, 'iem:DLH:air').wind).toBeUndefined();
    expect(reading(report, 'iem:MN046:air').wind).toBeUndefined();
    expect(reading(report, 'iem:PKBW3:air').wind).toMatchObject({ speedMs: 2.77, gustMs: null });
    expect(report.windCounts).toEqual(wc({ reporting: 2, badSpeed: 2, absent: 1, droppedGust: 1 }));
  });

  it('leaves a calm wind without a direction', () => {
    const body = copy(iemWind);
    body.data[0].sknt = 0;
    body.data[0].drct = 0;
    expect(reading(parseIem(body, inventory, NOW), 'iem:DLH:air').wind).toMatchObject({ speedMs: 0, fromDeg: null });
  });

  it('keeps the old temperature-only rows working', () => {
    const rows = copy(iemWind);
    for (const r of rows.data) {
      delete r.sknt;
      delete r.drct;
      delete r.gust;
    }
    const report = parseIem(rows, inventory, NOW);
    expect(report.readings.every((r) => r.wind === undefined)).toBe(true);
    expect(report.windCounts).toEqual(wc({ absent: 5 }));
  });
});

describe('Ambient wind', () => {
  it('reads windspeedmph, winddir and windgustmph from the real devices: mph converted to m/s', () => {
    const report = parseAmbient(ambientWind, new Date('2026-11-29T02:45:00Z'));
    const esko = report.readings.find((r) => r.name === 'Esko Weather Station')!;
    expect(esko.wind).toEqual({
      speedMs: 3.4, // 7.6 mph
      fromDeg: 202,
      gustMs: 5.1, // 11.4 mph
      observedAt: esko.observedAt,
    });
    expect(report.readings.find((r) => r.name === 'db_esko')?.wind).toMatchObject({ speedMs: 0.1, fromDeg: null }); // 0.22 mph is calm
  });

  it('counts how many devices report wind and why the rest do not', () => {
    const report = parseAmbient(ambientWind, NOW);
    const c = report.windCounts!;
    expect(c.reporting + c.unattached + c.absent + c.badSpeed + c.expired).toBe(report.counts.stationsInArea);
    expect(c.reporting).toBe(report.readings.filter((r) => r.wind).length);
    // Four devices report wind; one (Miles) has no wind and no temperature; one (DU148) is from June, so its wind expired with it.
    expect(c).toEqual(wc({ reporting: 4, absent: 1, expired: 1 }));
  });

  it('never loses a temperature to a bad wind and never lets private fields through', () => {
    const body = copy(ambientWind);
    body.data[3].lastData.windspeedmph = 9999;
    body.data[3].macAddress = 'AA:BB:CC:DD:EE:FF';
    const report = parseAmbient(body, NOW);
    const r = report.readings.find((x) => x.stationId === body.data[3]._id)!;
    expect(r.tempC).toBeCloseTo(((body.data[3].lastData.tempf - 32) * 5) / 9, 1);
    expect(r.wind).toBeUndefined();
    expect(report.windCounts?.badSpeed).toBe(1);
    expect(JSON.stringify(report)).not.toContain('AA:BB:CC');
  });

  it('keeps the old temperature-only devices working', () => {
    const body = copy(ambientWind);
    for (const d of body.data) for (const k of ['windspeedmph', 'winddir', 'windgustmph']) delete d.lastData[k];
    const report = parseAmbient(body, NOW);
    expect(report.readings.every((r) => r.wind === undefined)).toBe(true);
    expect(report.windCounts?.reporting).toBe(0);
  });
});

describe('CO-OPS wind', () => {
  const gauge = COOPS_STATIONS[0];
  const probes = (wind: unknown = coopsWind) =>
    [
      { station: gauge, product: 'air' as const, outcome: ok(coopsAir) },
      { station: gauge, product: 'water' as const, outcome: ok(coopsWater) },
      { station: gauge, product: 'wind' as const, outcome: ok(wind) },
    ] as const;
  const at = new Date('2026-11-29T02:45:00Z');
  // The air fixture was captured a day earlier than the wind fixture; line them up so one clock suits both.
  const airNow = () => {
    const air = copy(coopsAir);
    air.data[0].t = '2026-11-29 02:24';
    return air;
  };
  const withFreshAir = (wind: unknown = coopsWind) => [
    { station: gauge, product: 'air' as const, outcome: ok(airNow()) },
    { station: gauge, product: 'water' as const, outcome: ok(coopsWater) },
    { station: gauge, product: 'wind' as const, outcome: ok(wind) },
  ];

  it('asks for the wind product in metric units, one request per gauge with a wind sensor', () => {
    const url = new URL(coopsUrl(gauge.id, 'wind'));
    expect(url.searchParams.get('product')).toBe('wind');
    expect(url.searchParams.get('units')).toBe('metric');
    expect(url.searchParams.get('date')).toBe('latest');
    expect(gauge.hasWind).toBe(true);
  });

  it('reads s, d and g from the real response (metric: already m/s) onto the air reading', () => {
    const report = parseCoops(withFreshAir(), at);
    expect(reading(report, 'coops:9099064:air').wind).toEqual({
      speedMs: 4.8,
      fromDeg: 282,
      gustMs: 7,
      observedAt: '2026-11-29T02:24:00.000Z',
    });
    expect(reading(report, 'coops:9099064:water').wind).toBeUndefined();
    expect(report.windCounts).toEqual(wc({ reporting: 1 }));
  });

  it('keeps the temperature when the wind request fails, errors, or is old, and says why', () => {
    const failed = parseCoops(
      [...withFreshAir().slice(0, 2), { station: gauge, product: 'wind' as const, outcome: { kind: 'failed' as const, error: 'The request timed out after 20 seconds.' } }],
      at,
    );
    expect(failed.status).toBe('ok');
    expect(reading(failed, 'coops:9099064:air').tempC).toBe(4.7);
    expect(failed.windCounts).toEqual(wc({ absent: 1 }));

    const envelope = parseCoops(withFreshAir({ error: { message: 'No data was found.' } }), at);
    expect(envelope.status).toBe('ok');
    expect(envelope.windCounts).toEqual(wc({ absent: 1 }));

    const old = copy(coopsWind);
    old.data[0].t = '2026-11-27 00:00';
    const stale = parseCoops(withFreshAir(old), at);
    expect(reading(stale, 'coops:9099064:air').wind).toBeUndefined();
    expect(stale.windCounts).toEqual(wc({ expired: 1 }));
  });

  it('counts a blank speed as absent and a gust below the speed as dropped', () => {
    const blank = copy(coopsWind);
    blank.data[0].s = '';
    expect(parseCoops(withFreshAir(blank), at).windCounts).toEqual(wc({ absent: 1 }));
    const low = copy(coopsWind);
    low.data[0].g = '1.0';
    const report = parseCoops(withFreshAir(low), at);
    expect(reading(report, 'coops:9099064:air').wind).toMatchObject({ speedMs: 4.8, gustMs: null });
    expect(report.windCounts).toEqual(wc({ reporting: 1, droppedGust: 1 }));
  });

  it('is unchanged without a wind probe (the old two-request form)', () => {
    const report = parseCoops(probes().slice(0, 2), new Date('2026-11-28T17:00:00Z'));
    expect(report.readings.every((r) => r.wind === undefined)).toBe(true);
  });

  describe('fetchCoops', () => {
    afterEach(() => vi.unstubAllGlobals());
    it('makes three requests for the one gauge: air, water and wind', async () => {
      const seen: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | URL) => {
          const u = new URL(String(input));
          seen.push(u.searchParams.get('product') ?? '');
          const body = { air_temperature: coopsAir, water_temperature: coopsWater, wind: coopsWind }[u.searchParams.get('product') as string];
          return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        }),
      );
      const report = await fetchCoops(at);
      expect(seen.sort()).toEqual(['air_temperature', 'water_temperature', 'wind']);
      expect(report.status).toBe('ok');
    });
  });
});

describe('USGS carries no wind', () => {
  it('has no wind counts and no wind on any reading', () => {
    const report = parseUsgs(usgs, new Date('2026-11-28T17:00:00Z'));
    expect(report.windCounts).toBeUndefined();
    expect(report.readings.every((r) => r.wind === undefined)).toBe(true);
  });
});

describe('loadSnapshot with wind, end to end', () => {
  afterEach(() => vi.unstubAllGlobals());
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('merges the airport KDLH (NWS) and DLH (IEM) and the station gets the fresher IEM wind', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = new URL(String(input));
        switch (url.host) {
          case 'api.weather.gov':
            return url.pathname === '/stations/KDLH/observations/latest' ? json(nwsWind.observations.KDLH) : json({}, 404);
          case 'mesonet.agron.iastate.edu':
            return json(iemWind);
          case 'lightning.ambientweather.net':
            return json(ambientWind);
          case 'api.tidesandcurrents.noaa.gov':
            return json(
              { air_temperature: coopsAir, water_temperature: coopsWater, wind: coopsWind }[
                url.searchParams.get('product') as string
              ],
            );
          default:
            return json(usgs);
        }
      }),
    );
    const snap = await loadSnapshot(NOW);
    const dlh = snap.stations.find((s) => s.key === 'DLH')!;
    expect(dlh.readings.map((r) => r.source).sort()).toEqual(['iem', 'nws']);
    expect(dlh.wind).toEqual({ speedMs: 6.17, fromDeg: 290, gustMs: 11.83, observedAt: '2026-11-29T02:22:00.000Z' });
    const bySource = Object.fromEntries(snap.sources.map((s) => [s.source, s.windCounts]));
    expect(bySource.nws).toEqual(wc({ reporting: 1 }));
    expect(bySource.iem?.reporting).toBe(4);
    expect(bySource.usgs).toBeUndefined();
    expect(snap.stations.filter((s) => s.wind).length).toBeGreaterThanOrEqual(5);
  });
});

describe('merge: the station wind', () => {
  const NOW_M = new Date('2026-11-29T02:45:00Z');
  const minutesAgo = (m: number) => new Date(NOW_M.getTime() - m * 60_000).toISOString();
  const mk = (over: Partial<Reading> & Pick<Reading, 'id' | 'source' | 'stationKey'>): Reading => ({
    network: 'test',
    stationId: over.id,
    name: over.id,
    lat: 46.8,
    lon: -92.1,
    stationElevM: null,
    kind: 'air',
    operator: 'government',
    tempC: 1,
    observedAt: minutesAgo(10),
    sourceUrl: 'https://example.invalid/',
    ...over,
  });
  const w = (speedMs: number, ageMin: number) => ({ speedMs, fromDeg: 90, gustMs: null, observedAt: minutesAgo(ageMin) });
  const report = (source: Reading['source'], readings: Reading[]): SourceReport => ({
    source,
    label: source,
    homepage: 'https://example.invalid/',
    status: 'ok',
    error: null,
    fetchedAt: NOW_M.toISOString(),
    counts: { stationsInArea: 1, withoutTemperature: 0, unreachable: 0, expired: 0 },
    readings,
  });

  it('takes the freshest valid wind among the air readings', () => {
    const [s] = buildStations(
      [
        report('nws', [mk({ id: 'a', source: 'nws', stationKey: 'K', wind: w(3, 40) })]),
        report('iem', [mk({ id: 'b', source: 'iem', stationKey: 'K', wind: w(5, 5) })]),
      ],
      NOW_M,
    );
    expect(s?.wind).toMatchObject({ speedMs: 5 });
  });

  it('keeps both: wind from one source and temperature from another', () => {
    const [s] = buildStations(
      [
        report('nws', [mk({ id: 'a', source: 'nws', stationKey: 'K', tempC: 7, observedAt: minutesAgo(2) })]),
        report('iem', [mk({ id: 'b', source: 'iem', stationKey: 'K', tempC: 6, observedAt: minutesAgo(30), wind: w(4, 30) })]),
      ],
      NOW_M,
    );
    expect(s?.headline.tempC).toBe(7); // the fresher temperature
    expect(s?.headline.source).toBe('nws');
    expect(s?.wind).toMatchObject({ speedMs: 4 }); // the only wind
    expect(s?.readings).toHaveLength(2);
  });

  it('is null when no air reading has a wind, and ignores wind on water and pavement readings', () => {
    const [s] = buildStations(
      [
        report('nws', [
          mk({ id: 'a', source: 'nws', stationKey: 'K' }),
          mk({ id: 'b', source: 'nws', stationKey: 'K', kind: 'water', wind: w(9, 1) }),
          mk({ id: 'c', source: 'nws', stationKey: 'K', kind: 'pavement', wind: w(9, 1) }),
        ]),
      ],
      NOW_M,
    );
    expect(s?.wind).toBeNull();
  });

  it('breaks a tie on time by source priority, so the answer is the same on every run', () => {
    const readings = [
      mk({ id: 'z', source: 'ambient', stationKey: 'K', wind: w(9, 10) }),
      mk({ id: 'y', source: 'nws', stationKey: 'K', wind: w(2, 10) }),
    ];
    const [one] = buildStations([report('ambient', [readings[0]!]), report('nws', [readings[1]!])], NOW_M);
    const [two] = buildStations([report('nws', [readings[1]!]), report('ambient', [readings[0]!])], NOW_M);
    expect(one?.wind).toMatchObject({ speedMs: 2 });
    expect(two?.wind).toEqual(one?.wind);
  });

  it('adds no wind to a station whose readings were built without the wind fields (old shape)', () => {
    const [s] = buildStations([report('nws', [mk({ id: 'a', source: 'nws', stationKey: 'K' })])], NOW_M);
    expect(s?.wind ?? null).toBeNull();
  });
});
