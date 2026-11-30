// @manipulation fixtures-assemble
//   in:     one real answer per live feed (NWS station list and every inventory station, IEM, Ambient, CO-OPS air, water and wind, USGS, Open-Meteo grid and point), as the
//           updater's fetch engine stages them (scripts/update.mjs --refresh-fixtures), and src/data/inventory.json
//   out:    trimmed copies for test/fixtures/ (each parsed with the page's own raw schema before it is queued) and test/fixtures/manifest.json
//   effect: reduces (keeps a few records and only the fields the schemas read; nothing is edited by hand)
// @pocTriage: not a throwaway. The trimming of scripts/capture-fixtures.mjs, moved out of it unchanged so the updater's `--refresh-fixtures` and the old script
// are one set of pure functions (issue #58, item now-data-through-registry). `assembleFixtures` reads no clock and no file: the date is an argument, and the
// same answers give the same bytes. The caller pins the result all at once (scripts/lib/update/assemble.mjs `pinAtomically`).
//
// Wind lives in its own fixtures (`*-wind.json`), so adding wind never shifts the values the temperature tests pin. With `onlyWind`, every feed was asked again but
// only the wind fixtures are queued, leaving the temperature fixtures byte for byte as they are (a full run re-captures all of them, and the tests that pin their
// values then need the new numbers). The date goes into manifest.json; an `onlyWind` run keeps the date of the temperature fixtures it did not touch and records
// its own as `windCapturedOn`.
import { assertFixtureManifest, assertFixtureReadable, parseFixtureManifest } from './fixtures.mjs';
import { pinAtomically } from './update/assemble.mjs';

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]]));

/**
 * The fixture files a set of answers makes, in order, and the manifest that lists them.
 *
 * `answers`: `{ nwsList, nwsStations: [{ station, body }] (body null for a station that answered 404), iem, ambient, coops: { air, water, wind }, usgs, omGrid, omPoint }`,
 * every body a parsed JSON answer. `inventory`: the parsed src/data/inventory.json (its NWS and IEM stations decide what is kept). `previousManifestText`: the text of the
 * committed test/fixtures/manifest.json, required with `onlyWind`.
 *
 * Returns `{ files: [{ name, text }], manifest, manifestText, warnings }`. Throws, naming the fixture, the path inside it and the keys that arrived, when the page's
 * schema for the feed would not read a fixture: nothing is queued then, and the caller writes nothing.
 */
export function assembleFixtures({ inventory, answers, date, onlyWind = false, previousManifestText = null }) {
  const warnings = [];
  const written = [];
  /** The files to write, in order, once every one has passed its schema. */
  const pending = [];
  /** Check one fixture against the page schema for its feed, and queue it. With onlyWind, only the files marked `wind` are queued. */
  const write = (name, value, { wind = false } = {}) => {
    written.push(name);
    if (onlyWind && !wind) return;
    assertFixtureReadable(name, value);
    pending.push({ name, text: `${JSON.stringify(value, null, 2)}\n` });
  };

  // --- NWS -----------------------------------------------------------------------------
  {
    const page = answers.nwsList;
    write('nws-stations-page.json', {
      features: page.features.slice(0, 3).map((f) => ({
        geometry: { coordinates: f.geometry.coordinates },
        properties: {
          stationIdentifier: f.properties.stationIdentifier,
          name: f.properties.name,
          elevation: { value: f.properties.elevation?.value ?? null },
          provider: f.properties.provider ?? '',
        },
      })),
      pagination: { next: page.pagination?.next ?? null },
    });

    const latest = answers.nwsStations.map(({ station, body }) => (body ? { station, body } : null));
    const trim = (body) => ({
      properties: {
        timestamp: body.properties.timestamp,
        temperature: pick(body.properties.temperature, ['unitCode', 'value']),
      },
    });
    // The wind variant also keeps windSpeed, windDirection and windGust, each { unitCode, value }. The unit code
    // stays because it says km/h or m/s.
    const trimWind = (body) => ({
      properties: {
        ...trim(body).properties,
        windSpeed: pick(body.properties.windSpeed ?? {}, ['unitCode', 'value']),
        windDirection: pick(body.properties.windDirection ?? {}, ['unitCode', 'value']),
        windGust: pick(body.properties.windGust ?? {}, ['unitCode', 'value']),
      },
    });
    const found = latest.filter(Boolean);
    const withTemp = found.filter((x) => typeof x.body.properties.temperature?.value === 'number');
    const nullTemp = found.filter((x) => x.body.properties.temperature && x.body.properties.temperature.value === null);
    const chosen = [withTemp.find((x) => x.station.id === 'KDLH') ?? withTemp[0], withTemp.find((x) => x.station.provider === 'APRSWXNET'), nullTemp[0]].filter(Boolean);
    if (!nullTemp[0]) warnings.push('warning: no NWS station had a null temperature today; the fixture has none');
    write('nws-observations.json', {
      observations: Object.fromEntries(chosen.map((x) => [x.station.id, trim(x.body)])),
    });
    const hasSpeed = (x) => typeof x.body.properties.windSpeed?.value === 'number';
    const hasGust = (x) => typeof x.body.properties.windGust?.value === 'number';
    const noSpeed = found.filter((x) => !hasSpeed(x));
    const windChosen = [
      withTemp.find((x) => x.station.id === 'KDLH') ?? withTemp[0],
      withTemp.find((x) => hasSpeed(x) && hasGust(x) && x.station.id !== 'KDLH'),
      withTemp.find((x) => hasSpeed(x) && !hasGust(x) && x.station.provider === 'APRSWXNET'),
      noSpeed[0],
    ].filter(Boolean);
    if (!noSpeed[0]) warnings.push('warning: every NWS station reported a wind speed today; the wind fixture has no empty one');
    write(
      'nws-observations-wind.json',
      { observations: Object.fromEntries([...new Map(windChosen.map((x) => [x.station.id, x])).values()].map((x) => [x.station.id, trimWind(x.body)])) },
      { wind: true },
    );
  }

  // --- IEM -----------------------------------------------------------------------------
  {
    const env = answers.iem;
    const inInventory = (r) => inventory.iem.some((s) => s.id === r.station && s.network === r.network);
    const rows = env.data.filter(inInventory);
    const chosen = [
      rows.find((r) => r.station === 'DLH'),
      rows.find((r) => r.network === 'MN_RWIS' && typeof r.tsf0 === 'number'),
      rows.find((r) => r.station === 'DULM5'),
      rows.find((r) => r.station === 'PKBW3'),
    ].filter(Boolean);
    for (const r of rows) if (chosen.length < 4 && !chosen.includes(r)) chosen.push(r);
    write('iem-currents.json', {
      data: chosen.map((r) => pick(r, ['station', 'name', 'network', 'lat', 'lon', 'utc_valid', 'tmpf', 'tsf0', 'tsf1', 'tsf2', 'tsf3'])),
    });
    // The wind variant also keeps sknt (knots), drct (degrees the wind blows from) and gust (knots).
    const windRows = [...chosen, ...rows.filter((r) => !chosen.includes(r) && typeof r.sknt === 'number' && typeof r.gust === 'number').slice(0, 1)];
    write(
      'iem-currents-wind.json',
      {
        data: windRows.map((r) => pick(r, ['station', 'name', 'network', 'lat', 'lon', 'utc_valid', 'tmpf', 'tsf0', 'tsf1', 'tsf2', 'tsf3', 'sknt', 'drct', 'gust'])),
      },
      { wind: true },
    );
  }

  // --- Ambient -------------------------------------------------------------------------
  {
    const body = answers.ambient;
    // An allow-list: the MAC address and the street address are never copied.
    const shape = (d, lastDataKeys) => ({
      _id: d._id,
      info: {
        name: d.info.name,
        slug: d.info.slug,
        coords: { coords: pick(d.info.coords.coords, ['lat', 'lon']), elevation: d.info.coords.elevation },
      },
      lastData: pick(d.lastData ?? {}, lastDataKeys),
    });
    const firstSix = body.data.slice(0, 6);
    write('ambient-devices.json', { data: firstSix.map((d) => shape(d, ['tempf', 'dateutc'])) });
    // The wind variant also keeps windspeedmph, winddir and windgustmph. It holds the same six devices, with
    // one device that reports wind in place of the last if none of the six does.
    const hasWind = (d) => typeof d.lastData?.windspeedmph === 'number';
    const windDevices = firstSix.some(hasWind) ? firstSix : [...firstSix.slice(0, 5), body.data.find(hasWind)].filter(Boolean);
    write('ambient-devices-wind.json', { data: windDevices.map((d) => shape(d, ['tempf', 'dateutc', 'windspeedmph', 'winddir', 'windgustmph'])) }, { wind: true });
  }

  // --- CO-OPS --------------------------------------------------------------------------
  // The wind product answers speed `s`, direction `d`, gust `g` (metric units: m/s, degrees).
  write('coops-air.json', answers.coops.air, { wind: false });
  write('coops-water.json', answers.coops.water, { wind: false });
  write('coops-wind.json', answers.coops.wind, { wind: true });

  // --- USGS ----------------------------------------------------------------------------
  {
    const body = answers.usgs;
    write('usgs-iv.json', {
      value: {
        timeSeries: body.value.timeSeries.map((ts) => ({
          sourceInfo: {
            siteName: ts.sourceInfo.siteName,
            siteCode: ts.sourceInfo.siteCode.map((c) => pick(c, ['value', 'network', 'agencyCode'])),
            geoLocation: { geogLocation: pick(ts.sourceInfo.geoLocation.geogLocation, ['latitude', 'longitude']) },
          },
          variable: {
            variableCode: ts.variable.variableCode.map((c) => pick(c, ['value'])),
            noDataValue: ts.variable.noDataValue,
          },
          values: ts.values.map((v) => ({ value: v.value.slice(-3).map((x) => pick(x, ['value', 'dateTime'])) })),
        })),
      },
    });
  }

  // --- Open-Meteo ----------------------------------------------------------------------
  {
    const trim = (p, keys) => ({
      latitude: p.latitude,
      longitude: p.longitude,
      elevation: p.elevation,
      current: pick(p.current, keys),
    });
    const TEMP = ['time', 'temperature_2m'];
    const WIND = [...TEMP, 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m'];
    // wind_speed_unit=ms is explicit in the request: the default would be km/h. The temperature fixtures keep their temperature-only
    // shape; the wind fixtures hold the wind variables too.
    write(
      'openmeteo-grid.json',
      answers.omGrid.map((p) => trim(p, TEMP)),
    );
    write(
      'openmeteo-grid-wind.json',
      answers.omGrid.map((p) => trim(p, WIND)),
      { wind: true },
    );
    write('openmeteo-point.json', trim(answers.omPoint, TEMP));
    write('openmeteo-point-wind.json', trim(answers.omPoint, WIND), { wind: true });
  }

  // A full run re-captures every file, so every file shares one date. An onlyWind run keeps the date of the
  // temperature fixtures it did not touch and records its own date as `windCapturedOn`.
  // The manifest it reads is parsed with its schema: one without a `capturedOn` date stops the run, and a full run (without onlyWind) rewrites it.
  if (onlyWind && previousManifestText === null) throw new Error('an only-wind run needs the committed test/fixtures/manifest.json to keep the date of the temperature fixtures');
  const previous = onlyWind ? parseFixtureManifest(previousManifestText) : null;
  const manifest = {
    capturedOn: previous === null ? date : previous.capturedOn,
    windCapturedOn: date,
    note: 'Written by scripts/capture-fixtures.mjs. Never edit by hand; run the script again.',
    files: [...written, 'manifest.json'],
  };
  assertFixtureManifest(manifest);
  return { files: pending, manifest, manifestText: `${JSON.stringify(manifest, null, 2)}\n`, warnings };
}

/** The body of a staged answer as JSON, or an error that names the feed and the address. */
function bodyOf(answer, feed, ask) {
  try {
    return JSON.parse(answer.text);
  } catch {
    throw new Error(`${feed.key}: the answer to ${ask.url} is not JSON`);
  }
}

/**
 * The answers `assembleFixtures` takes, read back from a run of the `fixtures` feeds (scripts/lib/live-feeds.mjs `liveFeeds`) through the engine. Throws, naming the
 * feed, when a feed did not finish, or when a station list, a station other than a 404, or a CO-OPS product did not answer 200.
 */
export function fixtureAnswers(results) {
  const by = Object.fromEntries(
    results.map(({ feed, fetch }) => {
      if (fetch === null || fetch.status !== 'complete') throw new Error(`${feed.key}: ${fetch === null ? 'not asked' : `stopped (${fetch.stop.code}): ${fetch.stop.message}`}`);
      return [feed.key, { feed, responses: fetch.responses }];
    }),
  );
  const need = (key) => {
    if (!by[key]) throw new Error(`the fixture run has no feed ${key}`);
    return by[key];
  };
  const only = (key) => {
    const { feed, responses } = need(key);
    const answer = responses[0];
    if (answer.status !== 200) throw new Error(`${key}: ${feed.asks[0].url} answered ${answer.status}`);
    return bodyOf(answer, feed, feed.asks[0]);
  };
  const nws = need('weather-nws');
  const listAnswer = nws.responses[0];
  if (listAnswer.status !== 200) throw new Error(`weather-nws: ${nws.feed.asks[0].url} answered ${listAnswer.status}`);
  const nwsStations = nws.feed.asks.slice(1).map((ask, i) => {
    const answer = nws.responses[i + 1];
    return { station: ask.station, body: answer.status === 404 ? null : bodyOf(answer, nws.feed, ask) };
  });
  const coops = need('weather-coops');
  const product = (name) => {
    const i = coops.feed.asks.findIndex((a) => a.product === name);
    const answer = coops.responses[i];
    if (!answer || answer.status !== 200) throw new Error(`weather-coops: the ${name} product answered ${answer?.status ?? 'nothing'}`);
    return bodyOf(answer, coops.feed, coops.feed.asks[i]);
  };
  return {
    nwsList: bodyOf(listAnswer, nws.feed, nws.feed.asks[0]),
    nwsStations,
    iem: only('weather-iem'),
    ambient: only('weather-ambient'),
    coops: { air: product('air'), water: product('water'), wind: product('wind') },
    usgs: only('weather-usgs'),
    omGrid: only('openmeteo-grid'),
    omPoint: only('openmeteo-point'),
  };
}

/** The folder the fixtures live in, relative to the repository root. */
export const FIXTURES_DIR = 'test/fixtures';

/**
 * Pin an assembled set under `root`: every fixture and the manifest move into place together or not at all (`pinAtomically`), so a failed run leaves the committed
 * set as it was. Returns the repository paths written, in order.
 */
export function pinFixtures(root, assembled) {
  const files = [...assembled.files.map((f) => ({ path: `${FIXTURES_DIR}/${f.name}`, bytes: f.text })), { path: `${FIXTURES_DIR}/manifest.json`, bytes: assembled.manifestText }];
  pinAtomically(root, files);
  return files.map((f) => f.path);
}
