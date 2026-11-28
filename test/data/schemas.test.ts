import { describe, expect, it } from 'vitest';
import {
  AmbientDeviceSchema,
  AmbientResponseSchema,
  CoopsResponseSchema,
  IemCurrentsSchema,
  IemRowSchema,
  InventorySchema,
  NwsObservationSchema,
  NwsStationFeatureSchema,
  NwsStationsPageSchema,
  OpenMeteoGridSchema,
  OpenMeteoPointSchema,
  UsgsResponseSchema,
  UsgsTimeSeriesSchema,
} from '../../src/data/schemas';
import ambient from '../fixtures/ambient-devices.json';
import coopsAir from '../fixtures/coops-air.json';
import iem from '../fixtures/iem-currents.json';
import nwsObs from '../fixtures/nws-observations.json';
import nwsStations from '../fixtures/nws-stations-page.json';
import openMeteoGrid from '../fixtures/openmeteo-grid.json';
import openMeteoPoint from '../fixtures/openmeteo-point.json';
import usgs from '../fixtures/usgs-iv.json';

/** A loose view of a fixture so a test can break one field. */
type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const copy = (x: unknown): Loose => structuredClone(x) as Loose;

describe('NWS schemas', () => {
  it('parses the stations page and each feature', () => {
    const page = NwsStationsPageSchema.parse(nwsStations);
    expect(page.features.length).toBeGreaterThan(0);
    for (const f of page.features) expect(NwsStationFeatureSchema.safeParse(f).success).toBe(true);
  });

  it('reads the station fields the inventory needs', () => {
    const f = NwsStationFeatureSchema.parse((nwsStations as Loose).features[0]);
    expect(typeof f.properties.stationIdentifier).toBe('string');
    expect(f.geometry.coordinates).toHaveLength(2);
  });

  it('rejects a station whose coordinates are not a pair', () => {
    const f = copy((nwsStations as Loose).features[0]);
    f.geometry.coordinates = [1];
    expect(NwsStationFeatureSchema.safeParse(f).success).toBe(false);
  });

  it('rejects a stations page that has no features list', () => {
    expect(NwsStationsPageSchema.safeParse({ pagination: {} }).success).toBe(false);
  });

  it('parses every observation fixture', () => {
    for (const body of Object.values(nwsObs.observations)) {
      expect(NwsObservationSchema.safeParse(body).success).toBe(true);
    }
  });

  it('accepts a null temperature value', () => {
    const r = NwsObservationSchema.safeParse({
      properties: { timestamp: '2026-11-28T15:45:00+00:00', temperature: { unitCode: 'wmoUnit:degC', value: null } },
    });
    expect(r.success).toBe(true);
  });

  it('rejects an observation in another unit', () => {
    const r = NwsObservationSchema.safeParse({
      properties: { timestamp: '2026-11-28T15:45:00+00:00', temperature: { unitCode: 'wmoUnit:degF', value: 40 } },
    });
    expect(r.success).toBe(false);
  });

  it('rejects an observation with no timestamp', () => {
    const r = NwsObservationSchema.safeParse({
      properties: { timestamp: null, temperature: { unitCode: 'wmoUnit:degC', value: 3 } },
    });
    expect(r.success).toBe(false);
  });
});

describe('IEM schemas', () => {
  it('parses the envelope and every fixture row', () => {
    const env = IemCurrentsSchema.parse(iem);
    expect(env.data.length).toBeGreaterThanOrEqual(4);
    for (const row of env.data) expect(IemRowSchema.safeParse(row).success).toBe(true);
  });

  it('rejects an envelope with no data array', () => {
    expect(IemCurrentsSchema.safeParse({ schema: {} }).success).toBe(false);
  });

  it('rejects a row whose temperature key was renamed', () => {
    const row = copy((iem as Loose).data[0]);
    row.temp_f = row.tmpf;
    delete row.tmpf;
    expect(IemRowSchema.safeParse(row).success).toBe(false);
  });

  it('rejects a row whose time is not a UTC timestamp', () => {
    const row = copy((iem as Loose).data[0]);
    row.utc_valid = 'yesterday';
    expect(IemRowSchema.safeParse(row).success).toBe(false);
  });
});

describe('Ambient schemas', () => {
  it('parses the envelope and every device', () => {
    const env = AmbientResponseSchema.parse(ambient);
    expect(env.data).toHaveLength(6);
    for (const d of env.data) expect(AmbientDeviceSchema.safeParse(d).success).toBe(true);
  });

  it('drops fields the map must never keep', () => {
    const d = copy((ambient as Loose).data[0]);
    d.macAddress = 'AA:BB:CC:DD:EE:FF';
    d.info.coords.address_components = [{ long_name: '57 Maki Road' }];
    const parsed = AmbientDeviceSchema.parse(d);
    const text = JSON.stringify(parsed);
    expect(text).not.toContain('AA:BB');
    expect(text).not.toContain('Maki');
  });

  it('rejects a device with no coordinates', () => {
    const d = copy((ambient as Loose).data[0]);
    delete d.info.coords.coords;
    expect(AmbientDeviceSchema.safeParse(d).success).toBe(false);
  });

  it('rejects a device whose temperature is text', () => {
    const d = copy((ambient as Loose).data[0]);
    d.lastData.tempf = '38.1';
    expect(AmbientDeviceSchema.safeParse(d).success).toBe(false);
  });

  it('accepts a device whose elevation is an empty string (seen live)', () => {
    const d = copy((ambient as Loose).data[4]);
    expect(d.info.coords.elevation).toBe('');
    expect(AmbientDeviceSchema.safeParse(d).success).toBe(true);
  });

  it('accepts a device with an empty lastData', () => {
    const d = copy((ambient as Loose).data[0]);
    d.lastData = {};
    expect(AmbientDeviceSchema.safeParse(d).success).toBe(true);
  });

  it('rejects an envelope with no data array', () => {
    expect(AmbientResponseSchema.safeParse({ devices: [] }).success).toBe(false);
  });
});

describe('CO-OPS schema', () => {
  it('parses a success body', () => {
    const r = CoopsResponseSchema.parse(coopsAir);
    expect('data' in r).toBe(true);
  });

  it('parses an error envelope as an error, not as data', () => {
    const r = CoopsResponseSchema.parse({ error: { message: 'No data was found.' } });
    expect('error' in r).toBe(true);
    expect('data' in r).toBe(false);
  });

  it('rejects a body that is neither', () => {
    expect(CoopsResponseSchema.safeParse({ hello: 1 }).success).toBe(false);
  });

  it('rejects a reading time in an unexpected format', () => {
    const body = copy(coopsAir);
    body.data[0].t = '28/11/2026 16:06';
    expect(CoopsResponseSchema.safeParse(body).success).toBe(false);
  });
});

describe('USGS schemas', () => {
  it('parses the envelope and each time series', () => {
    const env = UsgsResponseSchema.parse(usgs);
    expect(env.value.timeSeries.length).toBeGreaterThan(0);
    for (const ts of env.value.timeSeries) expect(UsgsTimeSeriesSchema.safeParse(ts).success).toBe(true);
  });

  it('rejects an envelope with no timeSeries list', () => {
    expect(UsgsResponseSchema.safeParse({ value: {} }).success).toBe(false);
  });

  it('rejects a time series with no site code', () => {
    const ts = copy((usgs as Loose).value.timeSeries[0]);
    ts.sourceInfo.siteCode = [];
    expect(UsgsTimeSeriesSchema.safeParse(ts).success).toBe(false);
  });
});

describe('Open-Meteo schemas', () => {
  it('parses a 143-point grid', () => {
    expect(OpenMeteoGridSchema.parse(openMeteoGrid)).toHaveLength(143);
  });

  it('rejects a grid of the wrong length', () => {
    expect(OpenMeteoGridSchema.safeParse((openMeteoGrid as Loose[]).slice(0, 142)).success).toBe(false);
  });

  it('parses a single point', () => {
    const p = OpenMeteoPointSchema.parse(openMeteoPoint);
    expect(typeof p.current.temperature_2m).toBe('number');
  });

  it('rejects a point with a null temperature', () => {
    const p = copy(openMeteoPoint);
    p.current.temperature_2m = null;
    expect(OpenMeteoPointSchema.safeParse(p).success).toBe(false);
  });
});

describe('Inventory schema', () => {
  const good = {
    capturedOn: '2026-11-28',
    bounds: { west: -92.45, east: -91.85, south: 46.6, north: 46.95 },
    nws: [{ id: 'KDLH', name: 'Duluth', lat: 46.85, lon: -92.18, elevM: 435, provider: '' }],
    iem: [{ id: 'DLH', network: 'MN_ASOS', name: 'Duluth', lat: 46.84, lon: -92.19 }],
  };

  it('parses a good inventory', () => {
    expect(InventorySchema.safeParse(good).success).toBe(true);
  });

  it('rejects an inventory with a malformed date', () => {
    expect(InventorySchema.safeParse({ ...good, capturedOn: '28 Nov 2026' }).success).toBe(false);
  });

  it('rejects an inventory station with no id', () => {
    expect(InventorySchema.safeParse({ ...good, nws: [{ ...good.nws[0], id: '' }] }).success).toBe(false);
  });
});
