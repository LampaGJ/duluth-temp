import { describe, expect, it } from 'vitest';
import { getInventory } from '../../src/data/stationInventory';
import { parseAmbient } from '../../src/data/sources/ambient';
import { COOPS_STATIONS, parseCoops } from '../../src/data/sources/coops';
import { parseIem } from '../../src/data/sources/iem';
import { nwsNetwork, parseNws, type NwsProbe } from '../../src/data/sources/nws';
import { parseUsgs } from '../../src/data/sources/usgs';
import ambient from '../fixtures/ambient-devices.json';
import coopsAir from '../fixtures/coops-air.json';
import coopsWater from '../fixtures/coops-water.json';
import iem from '../fixtures/iem-currents.json';
import nwsObs from '../fixtures/nws-observations.json';
import usgs from '../fixtures/usgs-iv.json';

/** The fixtures were captured at about 16:17 UTC on 2026-11-28. */
const NOW = new Date('2026-11-28T17:00:00Z');
type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const copy = (x: unknown): Loose => structuredClone(x) as Loose;
const inv = getInventory();
const nwsStation = (id: string) => {
  const s = inv.nws.find((x) => x.id === id);
  if (!s) throw new Error(`fixture station ${id} is not in the inventory`);
  return s;
};
const obs = nwsObs.observations as Record<string, unknown>;

describe('nwsNetwork', () => {
  it('maps APRSWXNET to citizen CWOP/APRS', () => {
    expect(nwsNetwork('AR992', 'APRSWXNET')).toEqual({ network: 'CWOP/APRS', operator: 'citizen' });
  });
  it('maps four-letter K ids to government ASOS/AWOS', () => {
    expect(nwsNetwork('KDLH', 'ASOS-HFM')).toEqual({ network: 'ASOS/AWOS', operator: 'government' });
  });
  it('maps MN### ids to government MnDOT RWIS', () => {
    expect(nwsNetwork('MN046', 'MesoWest')).toEqual({ network: 'MnDOT RWIS', operator: 'government' });
  });
  it('uses the provider name for other stations', () => {
    expect(nwsNetwork('DULM5', 'MARITIME')).toEqual({ network: 'MARITIME', operator: 'government' });
  });
  it('falls back to NWS/MADIS when there is no provider', () => {
    expect(nwsNetwork('COOPDLH', '')).toEqual({ network: 'NWS/MADIS', operator: 'government' });
  });
  it('checks the provider before the id shape', () => {
    expect(nwsNetwork('KABC', 'APRSWXNET').operator).toBe('citizen');
  });
});

describe('parseNws', () => {
  const probes = (): NwsProbe[] => [
    { station: nwsStation('KDLH'), outcome: { kind: 'ok', json: obs.KDLH } },
    { station: nwsStation('AR992'), outcome: { kind: 'ok', json: obs.AR992 } },
    { station: nwsStation('MN046'), outcome: { kind: 'ok', json: obs.MN046 } },
    { station: nwsStation('A4038'), outcome: { kind: 'missing' } },
    { station: nwsStation('A4039'), outcome: { kind: 'failed', error: 'The server answered HTTP 503.' } },
  ];

  it('normalises an ASOS observation, using the inventory position and elevation', () => {
    const report = parseNws(probes(), NOW);
    const r = report.readings.find((x) => x.stationId === 'KDLH');
    const station = nwsStation('KDLH');
    expect(r).toEqual({
      id: 'nws:KDLH:air',
      source: 'nws',
      network: 'ASOS/AWOS',
      stationId: 'KDLH',
      stationKey: 'DLH',
      name: station.name,
      lat: station.lat,
      lon: station.lon,
      stationElevM: station.elevM,
      kind: 'air',
      operator: 'government',
      tempC: 3,
      observedAt: '2026-11-28T16:00:00.000Z',
      sourceUrl: 'https://www.weather.gov/wrh/timeseries?site=KDLH',
    });
  });

  it('marks a CWOP station as citizen-run', () => {
    const r = parseNws(probes(), NOW).readings.find((x) => x.stationId === 'AR992');
    expect(r?.network).toBe('CWOP/APRS');
    expect(r?.operator).toBe('citizen');
    expect(r?.tempC).toBe(2.22);
  });

  it('explains every station in the counts', () => {
    const report = parseNws(probes(), NOW);
    expect(report.status).toBe('ok');
    expect(report.error).toBeNull();
    expect(report.source).toBe('nws');
    expect(report.label).toBe('National Weather Service');
    expect(report.fetchedAt).toBe('2026-11-28T17:00:00.000Z');
    expect(report.readings.map((r) => r.stationId)).toEqual(['KDLH', 'AR992']);
    expect(report.counts).toEqual({ stationsInArea: 5, withoutTemperature: 1, unreachable: 2, expired: 0 });
  });

  it('counts a record of the wrong shape as unreachable without sinking the source', () => {
    const list = [...probes(), { station: nwsStation('A4038'), outcome: { kind: 'ok', json: { nope: true } } } as NwsProbe];
    const report = parseNws(list, NOW);
    expect(report.status).toBe('ok');
    expect(report.readings).toHaveLength(2);
    expect(report.counts.unreachable).toBe(3);
  });

  it('counts readings older than 24 hours as expired and leaves them out', () => {
    const report = parseNws(probes(), new Date('2026-11-30T00:00:00Z'));
    expect(report.readings).toHaveLength(0);
    expect(report.counts.expired).toBe(2);
    expect(report.status).toBe('ok');
  });

  it('keeps a reading just inside the 24 hour limit', () => {
    // KDLH is 23h44m old and AR992 is 23h59m old; one more minute and AR992 would expire.
    const report = parseNws(probes(), new Date('2026-11-29T15:44:00Z'));
    expect(report.readings.map((r) => r.stationId)).toEqual(['KDLH', 'AR992']);
  });

  it('treats a reading more than 10 minutes in the future as expired', () => {
    // KDLH is stamped 16:00, AR992 is stamped 15:45.
    const report = parseNws(probes(), new Date('2026-11-28T15:49:00Z'));
    expect(report.readings.map((r) => r.stationId)).toEqual(['AR992']);
    expect(report.counts.expired).toBe(1);
  });

  it('reports an error when no station answered with an observation', () => {
    const none: NwsProbe[] = [
      { station: nwsStation('KDLH'), outcome: { kind: 'failed', error: 'The server answered HTTP 500.' } },
      { station: nwsStation('AR992'), outcome: { kind: 'missing' } },
    ];
    const report = parseNws(none, NOW);
    expect(report.status).toBe('error');
    expect(report.error).toMatch(/\.$/);
    expect(report.readings).toEqual([]);
    expect(report.counts.stationsInArea).toBe(2);
  });
});

describe('parseIem', () => {
  const inventory = inv.iem;

  it('emits an air reading with °F converted to °C and a UTC time', () => {
    const report = parseIem(iem, inventory, NOW);
    const r = report.readings.find((x) => x.id === 'iem:DLH:air');
    expect(r).toEqual({
      id: 'iem:DLH:air',
      source: 'iem',
      network: 'MN_ASOS',
      stationId: 'DLH',
      stationKey: 'DLH',
      name: 'DULUTH',
      lat: 46.84208,
      lon: -92.19364,
      stationElevM: null,
      kind: 'air',
      operator: 'government',
      tempC: 3.33,
      observedAt: '2026-11-28T15:55:00.000Z',
      sourceUrl: 'https://mesonet.agron.iastate.edu/sites/site.php?station=DLH&network=MN_ASOS',
    });
  });

  it('emits a pavement reading for an RWIS station from the first non-null sensor', () => {
    const report = parseIem(iem, inventory, NOW);
    const air = report.readings.find((x) => x.id === 'iem:MN046:air');
    const pave = report.readings.find((x) => x.id === 'iem:MN046:pavement');
    expect(air?.tempC).toBe(2.2);
    expect(pave?.kind).toBe('pavement');
    expect(pave?.tempC).toBe(0.5);
    expect(pave?.network).toBe('MN_RWIS');
  });

  it('skips null pavement sensors in order', () => {
    const body = copy(iem);
    const row = body.data[1];
    row.tsf0 = null;
    row.tsf2 = 41;
    const pave = parseIem(body, inventory, NOW).readings.find((x) => x.id === 'iem:MN046:pavement');
    expect(pave?.tempC).toBe(5);
  });

  it('ignores pavement columns on a station that is not RWIS', () => {
    const body = copy(iem);
    body.data[0].tsf0 = 30;
    const report = parseIem(body, inventory, NOW);
    expect(report.readings.some((x) => x.id === 'iem:DLH:pavement')).toBe(false);
  });

  it('marks the research reserve as research and the rest as government', () => {
    const report = parseIem(iem, inventory, NOW);
    expect(report.readings.find((x) => x.stationId === 'PKBW3')?.operator).toBe('research');
    expect(report.readings.find((x) => x.stationId === 'DLH')?.operator).toBe('government');
  });

  it('counts a station with no temperature, and stations the response never mentioned', () => {
    const report = parseIem(iem, inventory, NOW);
    expect(report.status).toBe('ok');
    expect(report.counts.stationsInArea).toBe(inventory.length);
    expect(report.counts.withoutTemperature).toBe(1); // DULM5 has tmpf null
    expect(report.counts.unreachable).toBe(inventory.length - 4);
    expect(report.counts.expired).toBe(0);
    expect(report.readings).toHaveLength(4); // DLH, MN046 air + pavement, PKBW3
  });

  it('keeps only rows whose station and network are both in the inventory', () => {
    const body = copy(iem);
    body.data.push({ ...body.data[0], network: 'WI_ASOS' }); // same id, another state's network
    const report = parseIem(body, inventory, NOW);
    expect(report.readings.filter((x) => x.stationId === 'DLH')).toHaveLength(1);
    expect(report.readings.find((x) => x.stationId === 'DLH')?.network).toBe('MN_ASOS');
  });

  it('counts an expired reading and leaves it out', () => {
    const report = parseIem(iem, inventory, new Date('2026-11-30T00:00:00Z'));
    expect(report.readings).toHaveLength(0);
    expect(report.counts.expired).toBe(4);
  });

  it('skips one bad row but keeps the source', () => {
    const body = copy(iem);
    body.data.push({ station: 'MN080', network: 'MN_RWIS' });
    const report = parseIem(body, inventory, NOW);
    expect(report.status).toBe('ok');
    expect(report.readings).toHaveLength(4);
    expect(report.counts.unreachable).toBe(inventory.length - 4); // MN080 was absent or malformed: unreachable either way
  });

  it('reports an error when the envelope has the wrong shape', () => {
    const report = parseIem({ rows: [] }, inventory, NOW);
    expect(report.status).toBe('error');
    expect(report.error).toMatch(/\.$/);
    expect(report.readings).toEqual([]);
  });

  it('reports an error when every row is malformed', () => {
    const report = parseIem({ data: [{ station: 'DLH', network: 'MN_ASOS' }] }, inventory, NOW);
    expect(report.status).toBe('error');
  });

  it('reports an error when none of the asked-for stations came back', () => {
    const report = parseIem({ data: [] }, inventory, NOW);
    expect(report.status).toBe('error');
    expect(report.counts.stationsInArea).toBe(inventory.length);
  });
});

describe('parseAmbient', () => {
  it('normalises fresh devices with the Ambient key, network and operator', () => {
    const report = parseAmbient(ambient, NOW);
    const esko = report.readings.find((r) => r.name === 'Esko Weather Station');
    expect(esko).toEqual({
      id: 'ambient:5f29ee80f0ad0100011193b7:air',
      source: 'ambient',
      network: 'Ambient Weather Network',
      stationId: '5f29ee80f0ad0100011193b7',
      stationKey: 'ambient:5f29ee80f0ad0100011193b7',
      name: 'Esko Weather Station',
      lat: 46.7157,
      lon: -92.3998,
      stationElevM: 367.3047180175781,
      kind: 'air',
      operator: 'citizen',
      tempC: 3.61,
      observedAt: '2026-11-28T16:17:00.000Z',
      sourceUrl: 'https://ambientweather.net/',
    });
  });

  it('counts a stale device as expired, a device with no temperature as without, and keeps the rest', () => {
    const report = parseAmbient(ambient, NOW);
    expect(report.status).toBe('ok');
    expect(report.readings).toHaveLength(4);
    expect(report.counts).toEqual({ stationsInArea: 6, withoutTemperature: 1, unreachable: 0, expired: 1 });
  });

  it('reads an empty-string elevation as no elevation', () => {
    const home = parseAmbient(ambient, NOW).readings.find((r) => r.name === 'Home weather');
    expect(home?.stationElevM).toBeNull();
  });

  it('never carries the MAC address or the street address into a reading', () => {
    const body = copy(ambient);
    body.data[2].macAddress = 'AA:BB:CC:DD:EE:FF';
    body.data[2].info.coords.address_components = [{ long_name: '57 Maki Road' }];
    const text = JSON.stringify(parseAmbient(body, NOW));
    expect(text).not.toContain('AA:BB');
    expect(text).not.toContain('Maki');
    expect(text).not.toContain('macAddress');
  });

  it('leaves out a device outside the map area', () => {
    const body = copy(ambient);
    body.data[2].info.coords.coords = { lat: 44.9, lon: -93.2 };
    const report = parseAmbient(body, NOW);
    expect(report.counts.stationsInArea).toBe(5);
    expect(report.readings.some((r) => r.name === 'Esko Weather Station')).toBe(false);
  });

  it('counts a malformed device as unreachable without sinking the source', () => {
    const body = copy(ambient);
    body.data.push({ _id: 'x', info: {} });
    const report = parseAmbient(body, NOW);
    expect(report.status).toBe('ok');
    expect(report.readings).toHaveLength(4);
    expect(report.counts.unreachable).toBe(1);
  });

  it('counts a temperature with no time as without temperature', () => {
    const body = copy(ambient);
    delete body.data[2].lastData.dateutc;
    const report = parseAmbient(body, NOW);
    expect(report.counts.withoutTemperature).toBe(2);
  });

  it('reports an error when the envelope has the wrong shape', () => {
    const report = parseAmbient({ devices: [] }, NOW);
    expect(report.status).toBe('error');
    expect(report.error).toMatch(/\.$/);
    expect(report.readings).toEqual([]);
  });
});

describe('parseCoops', () => {
  const station = COOPS_STATIONS[0]!;
  const ok = (json: unknown) => ({ kind: 'ok' as const, json });

  it('lists the Duluth harbor gauge', () => {
    expect(station.id).toBe('9099064');
  });

  it('emits air and water readings under the aliased station key', () => {
    const report = parseCoops(
      [
        { station, product: 'air', outcome: ok(coopsAir) },
        { station, product: 'water', outcome: ok(coopsWater) },
      ],
      NOW,
    );
    expect(report.status).toBe('ok');
    expect(report.readings).toEqual([
      {
        id: 'coops:9099064:air',
        source: 'coops',
        network: 'NOAA CO-OPS',
        stationId: '9099064',
        stationKey: 'DULM5',
        name: 'Duluth',
        lat: 46.7758,
        lon: -92.092,
        stationElevM: null,
        kind: 'air',
        operator: 'government',
        tempC: 4.7,
        observedAt: '2026-11-28T16:12:00.000Z',
        sourceUrl: 'https://tidesandcurrents.noaa.gov/stationhome.html?id=9099064',
      },
      expect.objectContaining({ id: 'coops:9099064:water', kind: 'water', tempC: 10.2 }),
    ]);
    expect(report.counts).toEqual({ stationsInArea: 1, withoutTemperature: 0, unreachable: 0, expired: 0 });
  });

  it('turns an error envelope on every request into an error report', () => {
    const err = ok({ error: { message: 'No data was found. This product may not be offered at this station.' } });
    const report = parseCoops(
      [
        { station, product: 'air', outcome: err },
        { station, product: 'water', outcome: err },
      ],
      NOW,
    );
    expect(report.status).toBe('error');
    expect(report.error).toContain('No data was found');
    expect(report.error).toMatch(/\.$/);
    expect(report.readings).toEqual([]);
  });

  it('keeps the product that answered when the other returns an error envelope', () => {
    const report = parseCoops(
      [
        { station, product: 'air', outcome: ok({ error: { message: 'No data was found.' } }) },
        { station, product: 'water', outcome: ok(coopsWater) },
      ],
      NOW,
    );
    expect(report.status).toBe('ok');
    expect(report.readings.map((r) => r.kind)).toEqual(['water']);
  });

  it('counts an empty value as without temperature', () => {
    const body = copy(coopsAir);
    body.data[0].v = '';
    const report = parseCoops([{ station, product: 'air', outcome: ok(body) }], NOW);
    expect(report.status).toBe('ok');
    expect(report.readings).toEqual([]);
    expect(report.counts.withoutTemperature).toBe(1);
  });

  it('reports an error when every request failed', () => {
    const report = parseCoops(
      [
        { station, product: 'air', outcome: { kind: 'failed', error: 'The request timed out after 20 seconds.' } },
        { station, product: 'water', outcome: { kind: 'failed', error: 'The request timed out after 20 seconds.' } },
      ],
      NOW,
    );
    expect(report.status).toBe('error');
    expect(report.error).toBe('The request timed out after 20 seconds.');
  });

  it('reports an error when the body has the wrong shape', () => {
    const report = parseCoops([{ station, product: 'air', outcome: ok({ hello: 1 }) }], NOW);
    expect(report.status).toBe('error');
  });

  it('counts an old reading as expired', () => {
    const report = parseCoops([{ station, product: 'air', outcome: ok(coopsAir) }], new Date('2026-11-30T00:00:00Z'));
    expect(report.status).toBe('ok');
    expect(report.readings).toEqual([]);
    expect(report.counts.expired).toBe(1);
  });
});

describe('parseUsgs', () => {
  it('normalises the water temperature series', () => {
    const report = parseUsgs(usgs, NOW);
    expect(report.status).toBe('ok');
    expect(report.readings).toEqual([
      {
        id: 'usgs:04024000:water',
        source: 'usgs',
        network: 'USGS NWIS',
        stationId: '04024000',
        stationKey: 'usgs:04024000',
        name: 'ST. LOUIS RIVER AT SCANLON, MN',
        lat: 46.703511,
        lon: -92.418378,
        stationElevM: null,
        kind: 'water',
        operator: 'government',
        tempC: 0.5,
        observedAt: '2026-11-28T16:00:00.000Z',
        sourceUrl: 'https://waterdata.usgs.gov/monitoring-location/USGS-04024000/',
      },
    ]);
    expect(report.counts).toEqual({ stationsInArea: 1, withoutTemperature: 0, unreachable: 0, expired: 0 });
  });

  it('uses the last value in the series', () => {
    const body = copy(usgs);
    body.value.timeSeries[0].values[0].value.unshift({ value: '9.9', dateTime: '2026-11-28T08:00:00.000-06:00' });
    expect(parseUsgs(body, NOW).readings[0]?.tempC).toBe(0.5);
  });

  it('treats the no-data marker as without temperature', () => {
    const body = copy(usgs);
    body.value.timeSeries[0].values[0].value[0].value = '-999999';
    const report = parseUsgs(body, NOW);
    expect(report.readings).toEqual([]);
    expect(report.counts.withoutTemperature).toBe(1);
  });

  it('treats an empty value list as without temperature', () => {
    const body = copy(usgs);
    body.value.timeSeries[0].values[0].value = [];
    expect(parseUsgs(body, NOW).counts.withoutTemperature).toBe(1);
  });

  it('reads parameter 00020 as air', () => {
    const body = copy(usgs);
    body.value.timeSeries[0].variable.variableCode[0].value = '00020';
    expect(parseUsgs(body, NOW).readings[0]?.kind).toBe('air');
  });

  it('counts two series of one site as one station', () => {
    const body = copy(usgs);
    const second = copy(body.value.timeSeries[0]);
    second.variable.variableCode[0].value = '00020';
    body.value.timeSeries.push(second);
    const report = parseUsgs(body, NOW);
    expect(report.counts.stationsInArea).toBe(1);
    expect(report.readings.map((r) => r.id)).toEqual(['usgs:04024000:water', 'usgs:04024000:air']);
  });

  it('counts an expired reading', () => {
    const report = parseUsgs(usgs, new Date('2026-11-30T00:00:00Z'));
    expect(report.counts.expired).toBe(1);
    expect(report.readings).toEqual([]);
  });

  it('accepts a response with no sites as a real empty answer', () => {
    const report = parseUsgs({ value: { timeSeries: [] } }, NOW);
    expect(report.status).toBe('ok');
    expect(report.counts.stationsInArea).toBe(0);
  });

  it('reports an error when the envelope has the wrong shape', () => {
    const report = parseUsgs({ value: {} }, NOW);
    expect(report.status).toBe('error');
    expect(report.error).toMatch(/\.$/);
  });

  it('counts a malformed series as unreachable without sinking the source', () => {
    const body = copy(usgs);
    body.value.timeSeries.push({ sourceInfo: {} });
    const report = parseUsgs(body, NOW);
    expect(report.status).toBe('ok');
    expect(report.readings).toHaveLength(1);
    expect(report.counts.unreachable).toBe(1);
  });
});
