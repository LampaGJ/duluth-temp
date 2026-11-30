// @pocTriage: not a throwaway. Test data for the live-feed health pass and the fixture refresh (issue #58, item now-data-through-registry): a SYNTHETIC
// recording of what the six live publishers answer, shaped like the real answers (extra attributes, a station that answers 404, a station with no
// temperature, a device with a MAC address and a street address) so the trimming of scripts/lib/fixtures-assemble.mjs has something to remove.
// No clock and no random source: every number is a function of its index. Every station name is invented.
// test/fixtures/update/fixtures-refresh/ holds the files the OLD scripts/capture-fixtures.mjs (before it became a wrapper) wrote from exactly these answers.

export const RECORDING_DATE = '2026-11-30';
export const RECORDING_INSTANT = '2026-11-30T12:20:00Z';

const BOUNDS = { west: -92.45, east: -91.85, south: 46.6, north: 46.95 };
const round4 = (n) => Math.round(n * 1e4) / 1e4;

/** A small station inventory in the committed file's own shape. */
export function syntheticInventory() {
  const nws = [
    ['KDLH', 'Test Airport North', 46.84, -92.19, 438.9, ''],
    ['KTST', 'Test Airport South', 46.7, -92.05, 300.2, ''],
    ['A9001', 'Test Hill One', 46.8, -92.1, 250, 'APRSWXNET'],
    ['B9002', 'Test Hill Two', 46.75, -92.0, null, ''],
    ['C9003', 'Test Hill Three', 46.78, -92.12, 120, ''],
    ['D9004', 'Test Hill Four', 46.81, -92.15, 200, ''],
    ['E9005', 'Test Hill Five', 46.9, -92.2, 210, ''],
    ['F9006', 'Test Hill Six', 46.65, -91.95, 190, 'APRSWXNET'],
  ].map(([id, name, lat, lon, elevM, provider]) => ({ id, name, lat, lon, elevM, provider }));
  const iem = [
    ['DLH', 'MN_ASOS', 'TEST AIRPORT NORTH', 46.84, -92.19],
    ['GST1', 'MN_ASOS', 'TEST GUST', 46.9, -92.0],
    ['TWR1', 'MN_RWIS', 'TEST ROAD SENSOR', 46.7, -92.1],
    ['DULM5', 'MN_DCP', 'TEST HARBOR', 46.77, -92.09],
    ['PKBW3', 'WI_DCP', 'TEST RESERVE', 46.7, -91.9],
    ['XYZ1', 'MN_COOP', 'TEST COOP', 46.8, -92.3],
  ].map(([id, network, name, lat, lon]) => ({ id, network, name, lat, lon }));
  return { capturedOn: '2026-11-29', bounds: { ...BOUNDS }, iemBounds: { west: -93.05, east: -91.25, south: 46.15, north: 47.39 }, nws, iem };
}

const quantity = (unitCode, value) => ({ unitCode, value, qualityControl: 'V' });
const nwsObservation = (id, temperature, wind) => ({
  '@context': ['https://geojson.org/geojson-ld/geojson-context.jsonld'],
  id: `https://api.weather.gov/stations/${id}/observations/2026-11-30T12:00:00+00:00`,
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [-92.1, 46.8] },
  properties: {
    '@id': `https://api.weather.gov/stations/${id}/observations/2026-11-30T12:00:00+00:00`,
    station: `https://api.weather.gov/stations/${id}`,
    timestamp: '2026-11-30T12:00:00+00:00',
    rawMessage: 'SYNTHETIC',
    textDescription: 'Cloudy',
    temperature: quantity('wmoUnit:degC', temperature),
    dewpoint: quantity('wmoUnit:degC', -3),
    windDirection: quantity('wmoUnit:degree_(angle)', wind.dir),
    windSpeed: quantity('wmoUnit:km_h-1', wind.speed),
    windGust: quantity('wmoUnit:km_h-1', wind.gust),
    barometricPressure: quantity('wmoUnit:Pa', 101300),
  },
});

const NWS_BODIES = {
  KDLH: nwsObservation('KDLH', 1.1, { dir: 200, speed: 12, gust: 25 }),
  KTST: nwsObservation('KTST', 2.2, { dir: 90, speed: 7, gust: 15 }),
  A9001: nwsObservation('A9001', 3.3, { dir: 180, speed: 5, gust: null }),
  B9002: nwsObservation('B9002', 4.4, { dir: null, speed: null, gust: null }),
  C9003: nwsObservation('C9003', null, { dir: 10, speed: 3, gust: null }),
  D9004: null,
  E9005: nwsObservation('E9005', 5.5, { dir: null, speed: null, gust: null }),
  F9006: nwsObservation('F9006', 6.6, { dir: 10, speed: 4, gust: null }),
};

const iemRow = (station, network, name, lat, lon, extra) => ({
  station,
  name,
  network,
  lat,
  lon,
  utc_valid: '2026-11-30T12:00:00Z',
  tmpf: 33,
  ts_local: '2026-11-30T06:00:00',
  max_tmpf: 40,
  min_tmpf: 20,
  ...extra,
});

const IEM_ROWS = [
  iemRow('DLH', 'MN_ASOS', 'TEST AIRPORT NORTH', 46.84, -92.19, { sknt: 5, drct: 200, gust: 12 }),
  iemRow('GST1', 'MN_ASOS', 'TEST GUST', 46.9, -92.0, { sknt: 8, drct: 10, gust: 18 }),
  iemRow('TWR1', 'MN_RWIS', 'TEST ROAD SENSOR', 46.7, -92.1, { tsf0: 30.5, tsf1: null, tsf2: null, tsf3: null, sknt: 2, drct: 50, gust: null }),
  iemRow('DULM5', 'MN_DCP', 'TEST HARBOR', 46.77, -92.09, { sknt: null, drct: null, gust: null }),
  iemRow('PKBW3', 'WI_DCP', 'TEST RESERVE', 46.7, -91.9, { sknt: 4, drct: 90, gust: null }),
  iemRow('XYZ1', 'MN_COOP', 'TEST COOP', 46.8, -92.3, { sknt: null, drct: null, gust: null }),
  iemRow('OUT1', 'MN_ASOS', 'NOT IN THE INVENTORY', 46.5, -93.5, { sknt: 1, drct: 1, gust: 1 }),
];

const ambientDevice = (n, wind) => ({
  _id: `00000000000000000000000${n}`,
  macAddress: `00:00:00:00:00:0${n}`,
  info: {
    name: `Test Garden ${n}`,
    slug: `test-garden-${n}`,
    location: `${n} Synthetic Road`,
    coords: { coords: { lat: 46.7 + n / 100, lon: -92.1 - n / 100 }, address: `${n} Synthetic Road, Testville`, elevation: 200 + n },
  },
  lastData: { tempf: 30 + n, dateutc: 1_764_504_000_000 + n * 60_000, humidity: 70, ...wind },
});

const AMBIENT_DEVICES = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ambientDevice(n, n === 7 ? { windspeedmph: 6, winddir: 120, windgustmph: 11 } : {}));

const coopsBody = (product) => ({
  metadata: { id: '9099064', name: 'Test Harbor Gauge', lat: '46.7', lon: '-92.1' },
  data: [{ t: '2026-11-30 12:00', v: product === 'air' ? '-1.5' : '2.5', f: '0,0,0' }],
});
const COOPS_WIND = { metadata: { id: '9099064', name: 'Test Harbor Gauge', lat: '46.7', lon: '-92.1' }, data: [{ t: '2026-11-30 12:00', s: '4.5', d: '270.0', dr: 'W', g: '7.0', f: '0,0' }] };

const usgsSeries = (code, name, variable, values) => ({
  sourceInfo: {
    siteName: name,
    siteCode: [{ value: code, network: 'NWIS', agencyCode: 'USGS' }],
    siteType: [],
    geoLocation: { geogLocation: { srs: 'EPSG:4326', latitude: 46.75, longitude: -92.1 } },
  },
  variable: { variableCode: [{ value: variable, network: 'NWIS', vocabulary: 'NWIS:UnitValues', variableID: 1 }], variableName: 'Temperature', noDataValue: -999999 },
  values: [{ value: values.map(([value, dateTime]) => ({ value, dateTime, qualifiers: ['P'] })), qualifier: [], method: [{ methodID: 1 }] }],
});
const USGS = {
  name: 'ns1:timeSeriesResponseType',
  value: {
    queryInfo: { queryURL: 'SYNTHETIC' },
    timeSeries: [
      usgsSeries('04000001', 'TEST CREEK AT NOWHERE', '00010', [
        ['1.0', '2026-11-30T05:30:00.000-06:00'],
        ['1.1', '2026-11-30T05:45:00.000-06:00'],
        ['1.2', '2026-11-30T06:00:00.000-06:00'],
        ['1.3', '2026-11-30T06:15:00.000-06:00'],
      ]),
      usgsSeries('04000002', 'TEST RIVER AT SOMEWHERE', '00020', [['-2.0', '2026-11-30T06:00:00.000-06:00']]),
    ],
  },
};

/** One Open-Meteo answer point; `current` makes the extra current variables (wind) of index `i`. */
export function omPoint(lat, lon, i, current) {
  return {
    latitude: lat,
    longitude: lon,
    generationtime_ms: 0.05,
    utc_offset_seconds: 0,
    timezone: 'GMT',
    timezone_abbreviation: 'GMT',
    elevation: 200 + (i % 50),
    current_units: { time: 'iso8601', interval: 'seconds', temperature_2m: '°C' },
    current: { time: '2026-11-30T12:00', interval: 900, temperature_2m: round4(-3 + (i % 13) / 4), ...current(i) },
  };
}
export const omWind = (i) => ({ wind_speed_10m: round4(2 + (i % 7) / 3), wind_direction_10m: (i * 17) % 360, wind_gusts_10m: round4(5 + (i % 5)) });

/** The Open-Meteo grid request points, as the old capture script built them (row-major, south to north, west to east). */
export function gridPoints() {
  const lats = [];
  const lons = [];
  for (let r = 0; r < 11; r++) {
    for (let c = 0; c < 13; c++) {
      lats.push(round4(BOUNDS.south + (r * (BOUNDS.north - BOUNDS.south)) / 10));
      lons.push(round4(BOUNDS.west + (c * (BOUNDS.east - BOUNDS.west)) / 12));
    }
  }
  return { lats, lons };
}

/** `{ [url]: { status, json } }`: what every address the OLD capture-fixtures script (and the refresh) asks answers. A station that answers 404 has `json: null`. */
export function syntheticAnswers(inventory) {
  const answers = {};
  const put = (url, json, status = 200) => {
    answers[url] = { status, json };
  };
  put('https://api.weather.gov/stations?state=MN,WI&limit=3', {
    features: [
      ['KDLH', 'Test Airport North', -92.19, 46.84, 438.9, 'ASOS'],
      ['KTST', 'Test Airport South', -92.05, 46.7, 300.2, 'ASOS'],
      ['A9001', 'Test Hill One', -92.1, 46.8, 250, 'APRSWXNET'],
      ['ZZZZ', 'Cut by the trimming', 0, 0, 0, 'X'],
    ].map(([id, name, lon, lat, value, provider]) => ({
      id: `https://api.weather.gov/stations/${id}`,
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: { '@id': `https://api.weather.gov/stations/${id}`, stationIdentifier: id, name, timeZone: 'America/Chicago', elevation: { unitCode: 'wmoUnit:m', value }, provider },
    })),
    pagination: { next: 'https://api.weather.gov/stations?cursor=SYNTHETIC' },
  });
  for (const s of inventory.nws) {
    const body = NWS_BODIES[s.id];
    if (body === null || body === undefined) put(`https://api.weather.gov/stations/${s.id}/observations/latest`, null, 404);
    else put(`https://api.weather.gov/stations/${s.id}/observations/latest`, body);
  }
  const iemUrl = ['https://mesonet.agron.iastate.edu/api/1/currents.json', ...inventory.iem.map((s) => `station=${s.id}`)];
  put(`${iemUrl[0]}?${iemUrl.slice(1).join('&')}`, { generated_at: '2026-11-30T12:05:00Z', data: IEM_ROWS });
  put(
    'https://lightning.ambientweather.net/devices?%24publicBox%5B0%5D%5B0%5D=-92.45&%24publicBox%5B0%5D%5B1%5D=46.6&%24publicBox%5B1%5D%5B0%5D=-91.85&%24publicBox%5B1%5D%5B1%5D=46.95&%24limit=500',
    { data: AMBIENT_DEVICES, meta: { count: 8 } },
  );
  const coops = (product) =>
    `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?date=latest&station=9099064&product=${product}&units=metric&time_zone=gmt&format=json&application=duluth-temp-map`;
  put(coops('air_temperature'), coopsBody('air'));
  put(coops('water_temperature'), coopsBody('water'));
  put(coops('wind'), COOPS_WIND);
  put('https://waterservices.usgs.gov/nwis/iv/?format=json&bBox=-92.45,46.6,-91.85,46.95&parameterCd=00010,00020&siteStatus=active', USGS);
  const { lats, lons } = gridPoints();
  const wind = 'temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=ms';
  put(
    `https://api.open-meteo.com/v1/forecast?latitude=${lats.join(',')}&longitude=${lons.join(',')}&current=${wind}`,
    lats.map((lat, i) => omPoint(lat, lons[i], i, omWind)),
  );
  put(`https://api.open-meteo.com/v1/forecast?latitude=46.7867&longitude=-92.1005&current=${wind}`, omPoint(46.7867, -92.1005, 3, omWind));
  return answers;
}
