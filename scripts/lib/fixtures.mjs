// The gate of scripts/capture-fixtures.mjs: a live feed response is parsed with the page's own raw schema for that feed (src/data/schemas.ts)
// before it is saved as test/fixtures/<name>.json, so a fixture the page could not read is never saved. The schemas are the page's, imported,
// not copied. The page reads most feeds in two steps (an envelope, then each record, one bad record being counted and skipped); a fixture is
// stricter than the page on purpose: EVERY record must parse and there must be at least one, because a fixture whose records the page would
// skip tests nothing. Every failure throws and says which fixture, which path inside it and which top-level keys arrived.
import { z } from 'zod';
import {
  AmbientDeviceSchema,
  AmbientResponseSchema,
  AmbientWindSchema,
  CoopsResponseSchema,
  CoopsWindResponseSchema,
  IemCurrentsSchema,
  IemRowSchema,
  IemWindSchema,
  NwsObservationSchema,
  NwsStationFeatureSchema,
  NwsStationsPageSchema,
  NwsWindSchema,
  OpenMeteoGridSchema,
  OpenMeteoPointSchema,
  UsgsResponseSchema,
  UsgsTimeSeriesSchema,
} from '../../src/data/schemas.ts';

/**
 * The wind a wind fixture must carry: the page reads a missing or malformed one as "no wind" (`.catch(null)`), which would hide a feed that lost it. A gust may be absent.
 *
 * @displayName Open-Meteo wind presence check
 * @strategicPurpose The page treats a missing or malformed Open-Meteo wind as "no wind", so a wind fixture saved without it would test nothing and would hide a feed that stopped sending wind.
 * @tacticalObjective Requires `current.wind_speed_10m` and `current.wind_direction_10m` to be numbers in a response before it is saved as an Open-Meteo wind fixture.
 */
const OpenMeteoWindPresentSchema = z.object({ current: z.object({ wind_speed_10m: z.number(), wind_direction_10m: z.number() }) });

/**
 * A `{ id: body }` record of observations, as in the `observations` of the NWS fixtures.
 *
 * @displayName Non-empty observation record check
 * @strategicPurpose A fixture whose record of observations is empty tests nothing, so the capture refuses it instead of saving it.
 * @tacticalObjective Accepts a record of string keys and, in `eachEntry`, requires at least one entry before each entry is parsed with the page's schema for that feed.
 */
const NonEmptyRecord = z.record(z.string(), z.unknown());

const observedKeys = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? `[${Object.keys(value).join(', ')}]` : Array.isArray(value) ? `an array of ${value.length}` : typeof value);

/** The issues of one parse as lines `path: message`, going into the branches of a union so the line names the field that failed. */
function issueLines(issues, prefix) {
  const lines = [];
  for (const issue of issues) {
    const where = [prefix, ...issue.path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`))].join('');
    if (issue.code === 'invalid_union' && Array.isArray(issue.errors) && issue.errors.length > 0) {
      issue.errors.forEach((branch, i) => lines.push(...issueLines(branch, `${where} (variant ${i + 1})`)));
    } else {
      lines.push(`${where || '(top level)'}: ${issue.message}`);
    }
  }
  return lines;
}

/** One list of records that must be non-empty and whose every record fits `schema`: pushes one check per record, or one failure for an empty list. */
function each(path, items, schemas, checks) {
  if (!Array.isArray(items) || items.length === 0) {
    checks.push({ path, failure: 'expected a non-empty list of records, got none (a fixture with no record tests nothing)' });
    return;
  }
  items.forEach((item, i) => schemas.forEach((schema) => checks.push({ path: `${path}[${i}]`, schema, value: item })));
}

/** The records of a `{ id: body }` record, as `[id, body]` pairs, or a failure when it is not a non-empty record. */
function eachEntry(path, record, schemas, checks) {
  const parsed = NonEmptyRecord.safeParse(record);
  if (!parsed.success || Object.keys(parsed.data).length === 0) {
    checks.push({ path, failure: 'expected a non-empty record of observations, got none (a fixture with no record tests nothing)' });
    return;
  }
  for (const [id, body] of Object.entries(parsed.data)) schemas.forEach((schema) => checks.push({ path: `${path}.${id}`, schema, value: body }));
}

/** CO-OPS answers an error as `{ error: { message } }` with HTTP 200; the page reads it as an error, so it is not a fixture of data. */
function notAnErrorBody(value, checks) {
  if (value && typeof value === 'object' && 'error' in value) checks.push({ path: '(top level)', failure: `the answer is an API error body (${JSON.stringify(value.error)}), not data` });
}

const at = (value, ...keys) => keys.reduce((v, k) => (v && typeof v === 'object' ? v[k] : undefined), value);

/** Per fixture name: the checks (a schema and the value it must parse, or a failure already known) for a body. */
const CHECKS = {
  'nws-stations-page.json': (v, c) => {
    c.push({ path: '', schema: NwsStationsPageSchema, value: v });
    each('features', at(v, 'features'), [NwsStationFeatureSchema], c);
  },
  'nws-observations.json': (v, c) => eachEntry('observations', at(v, 'observations'), [NwsObservationSchema], c),
  'nws-observations-wind.json': (v, c) => eachEntry('observations', at(v, 'observations'), [NwsObservationSchema, NwsWindSchema], c),
  'iem-currents.json': (v, c) => {
    c.push({ path: '', schema: IemCurrentsSchema, value: v });
    each('data', at(v, 'data'), [IemRowSchema], c);
  },
  'iem-currents-wind.json': (v, c) => {
    c.push({ path: '', schema: IemCurrentsSchema, value: v });
    each('data', at(v, 'data'), [IemRowSchema, IemWindSchema], c);
  },
  'ambient-devices.json': (v, c) => {
    c.push({ path: '', schema: AmbientResponseSchema, value: v });
    each('data', at(v, 'data'), [AmbientDeviceSchema], c);
  },
  'ambient-devices-wind.json': (v, c) => {
    c.push({ path: '', schema: AmbientResponseSchema, value: v });
    each('data', at(v, 'data'), [AmbientDeviceSchema, AmbientWindSchema], c);
  },
  'coops-air.json': (v, c) => {
    notAnErrorBody(v, c);
    c.push({ path: '', schema: CoopsResponseSchema, value: v });
  },
  'coops-water.json': (v, c) => {
    notAnErrorBody(v, c);
    c.push({ path: '', schema: CoopsResponseSchema, value: v });
  },
  'coops-wind.json': (v, c) => {
    notAnErrorBody(v, c);
    c.push({ path: '', schema: CoopsWindResponseSchema, value: v });
  },
  'usgs-iv.json': (v, c) => {
    c.push({ path: '', schema: UsgsResponseSchema, value: v });
    each('value.timeSeries', at(v, 'value', 'timeSeries'), [UsgsTimeSeriesSchema], c);
  },
  'openmeteo-grid.json': (v, c) => c.push({ path: '', schema: OpenMeteoGridSchema, value: v }),
  'openmeteo-grid-wind.json': (v, c) => {
    c.push({ path: '', schema: OpenMeteoGridSchema, value: v });
    each('', v, [OpenMeteoWindPresentSchema], c);
  },
  'openmeteo-point.json': (v, c) => c.push({ path: '', schema: OpenMeteoPointSchema, value: v }),
  'openmeteo-point-wind.json': (v, c) => {
    c.push({ path: '', schema: OpenMeteoPointSchema, value: v });
    c.push({ path: '', schema: OpenMeteoWindPresentSchema, value: v });
  },
};

/** The fixture names the capture script may write (manifest.json is checked by `assertFixtureManifest`). */
export const FIXTURE_NAMES = Object.freeze(Object.keys(CHECKS));

/**
 * Throws when the page could not read `value` as the fixture `name`; returns nothing on success (the capture writes its own value). A name with
 * no schema is refused too, so a new fixture cannot be saved unchecked.
 */
export function assertFixtureReadable(name, value) {
  const check = CHECKS[name];
  if (!check) throw new Error(`test/fixtures/${name} has no schema in scripts/lib/fixtures.mjs: declare the page schema for this feed before saving a fixture of it`);
  const checks = [];
  check(value, checks);
  const lines = [];
  for (const c of checks) {
    if (c.failure !== undefined) {
      lines.push(`${c.path || '(top level)'}: ${c.failure}`);
      continue;
    }
    const parsed = c.schema.safeParse(c.value);
    if (!parsed.success) lines.push(...issueLines(parsed.error.issues, c.path));
  }
  if (lines.length > 0) {
    throw new Error(`test/fixtures/${name} would not be read by the page (observed top-level keys: ${observedKeys(value)}):\n${[...new Set(lines)].map((l) => `  ${l}`).join('\n')}`);
  }
}

const Day = z.iso.date();

/**
 * The record of the fixture set: when the temperature and the wind fixtures were captured and which files make up the set.
 *
 * @displayName Fixture set manifest
 * @strategicPurpose The tests pin values read from the fixtures, so the set must say when it was captured and which files belong to it, and a capture that wrote a manifest of another shape must stop before anything is saved.
 * @tacticalObjective Requires the `capturedOn` and `windCapturedOn` dates, a note and a non-empty list of plain `.json` file names for `test/fixtures/manifest.json`, checked before it is written and again when an `--only-wind` run reads it back.
 */
const FixtureManifestSchema = z.strictObject({
  capturedOn: Day,
  windCapturedOn: Day,
  note: z.string().min(1),
  files: z.array(z.string().regex(/^[a-z0-9-]+\.json$/)).min(1),
});

/** Throws when the fixture manifest the capture is about to write does not fit its schema. */
export function assertFixtureManifest(value) {
  const parsed = FixtureManifestSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`test/fixtures/manifest.json is not what the capture writes (observed top-level keys: ${observedKeys(value)}):\n${z.prettifyError(parsed.error)}`);
  }
}

/** Parse the text of the committed test/fixtures/manifest.json (an `--only-wind` run reads it to keep the date of the temperature fixtures). Throws when it does not fit. */
export function parseFixtureManifest(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (err) {
    throw new Error(`test/fixtures/manifest.json is not JSON (${err instanceof Error ? err.message : String(err)})`);
  }
  assertFixtureManifest(value);
  return value;
}
