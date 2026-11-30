import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURE_NAMES, assertFixtureReadable, assertFixtureManifest, parseFixtureManifest } from '../scripts/lib/fixtures.mjs';

// scripts/capture-fixtures.mjs saves live feed responses as test/fixtures/*.json. Before it writes one, the page's own raw schema for that feed
// (src/data/schemas.ts) parses it, so a fixture the page could not read is never saved (scripts/lib/fixtures.mjs).

const dir = join(__dirname, 'fixtures');
const onDisk = readdirSync(dir)
  .filter((f) => f.endsWith('.json') && f !== 'manifest.json')
  .sort();
const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

describe('the committed fixtures', () => {
  it('are exactly the files the capture script has a schema for (a new fixture needs one)', () => {
    expect([...FIXTURE_NAMES].sort()).toEqual(onDisk);
  });

  it('every one parses with the page schema for its feed', () => {
    const refused: string[] = [];
    for (const name of onDisk) {
      try {
        assertFixtureReadable(name, read(name));
      } catch (err) {
        refused.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    expect(refused).toEqual([]);
  });

  it('the fixture manifest lists every fixture and fits its schema', () => {
    const manifest = read('manifest.json');
    assertFixtureManifest(manifest);
    expect([...manifest.files].sort()).toEqual([...onDisk, 'manifest.json'].sort());
  });
});

/** One deliberate breakage per fixture: the edit, and the text the message must carry to name what was observed. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each breakage edits a parsed fixture of a different shape
const BREAKAGES: [string, (v: any) => void, RegExp][] = [
  ['nws-stations-page.json', (v) => (v.features[0].properties.stationIdentifier = 5), /features\[0\][\s\S]*stationIdentifier/],
  ['nws-observations.json', (v) => (v.observations.KDLH.properties.temperature.unitCode = 'wmoUnit:degF'), /KDLH[\s\S]*unitCode/],
  ['nws-observations-wind.json', (v) => (v.observations.KDLH.properties.windSpeed = 'fast'), /KDLH[\s\S]*windSpeed/],
  ['iem-currents.json', (v) => delete v.data[0].tmpf, /data\[0\][\s\S]*tmpf/],
  ['iem-currents-wind.json', (v) => (v.data[0].sknt = 'calm'), /data\[0\][\s\S]*sknt/],
  ['ambient-devices.json', (v) => delete v.data[0]._id, /data\[0\][\s\S]*_id/],
  ['ambient-devices-wind.json', (v) => (v.data[0].lastData.windspeedmph = 'fast'), /data\[0\][\s\S]*windspeedmph/],
  ['coops-air.json', (v) => (v.data = 'none'), /data/],
  ['coops-water.json', (v) => delete v.metadata, /metadata/],
  ['coops-wind.json', (v) => (v.data[0].t = 'yesterday'), /data[\s\S]*t/],
  ['usgs-iv.json', (v) => delete v.value.timeSeries[0].sourceInfo.siteCode, /timeSeries\[0\][\s\S]*siteCode/],
  ['openmeteo-grid.json', (v) => v.pop(), /143|too_small|Too small|length/i],
  ['openmeteo-grid-wind.json', (v) => delete v[3].current.wind_speed_10m, /\[3\][\s\S]*wind_speed_10m/],
  ['openmeteo-point.json', (v) => delete v.current.temperature_2m, /temperature_2m/],
  ['openmeteo-point-wind.json', (v) => (v.current.wind_direction_10m = 'north'), /wind_direction_10m/],
];

describe('the fixture gate fires on a feed that changed shape', () => {
  it('has a breakage for every fixture', () => {
    expect(BREAKAGES.map(([name]) => name).sort()).toEqual(onDisk);
  });

  it('refuses each broken fixture, and the message names the fixture and what was observed', () => {
    const notRefused: string[] = [];
    const unclear: string[] = [];
    for (const [name, edit, wanted] of BREAKAGES) {
      const broken = clone(read(name));
      edit(broken);
      try {
        assertFixtureReadable(name, broken);
        notRefused.push(name);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!message.includes(name) || !wanted.test(message)) unclear.push(`${name}: ${message}`);
      }
    }
    expect(notRefused).toEqual([]);
    expect(unclear).toEqual([]);
  });

  it('says which top-level keys arrived when the whole body is of another shape', () => {
    expect(() => assertFixtureReadable('iem-currents.json', { rows: [] })).toThrow(/observed top-level keys: \[rows\]/);
    expect(() => assertFixtureReadable('openmeteo-grid.json', { error: true })).toThrow(/observed top-level keys: \[error\]/);
  });

  it('refuses an API error body saved as a fixture, which the page reads as an error, not as data', () => {
    expect(() => assertFixtureReadable('coops-air.json', { error: { message: 'No data was found.' } })).toThrow(/error/i);
    expect(() => assertFixtureReadable('coops-wind.json', { error: { message: 'No data was found.' } })).toThrow(/error/i);
  });

  it('refuses a feed with no records, which would test nothing', () => {
    expect(() => assertFixtureReadable('iem-currents.json', { data: [] })).toThrow(/non-empty|no record/i);
    expect(() => assertFixtureReadable('usgs-iv.json', { value: { timeSeries: [] } })).toThrow(/non-empty|no record/i);
    expect(() => assertFixtureReadable('nws-observations.json', { observations: {} })).toThrow(/non-empty|no record/i);
  });

  it('refuses a name it has no schema for, so a new fixture cannot be saved unchecked', () => {
    expect(() => assertFixtureReadable('new-feed.json', { a: 1 })).toThrow(/new-feed\.json[\s\S]*no schema/);
  });

  it('refuses a fixture manifest that lost a field', () => {
    const manifest = clone(read('manifest.json'));
    delete manifest.capturedOn;
    expect(() => assertFixtureManifest(manifest)).toThrow(/capturedOn/);
  });

  it('parses the committed manifest for an --only-wind run, and refuses one with no date or one that is not JSON', () => {
    const text = readFileSync(join(dir, 'manifest.json'), 'utf8');
    expect(parseFixtureManifest(text).capturedOn).toBe(read('manifest.json').capturedOn);
    const noDate = clone(read('manifest.json'));
    delete noDate.capturedOn;
    expect(() => parseFixtureManifest(JSON.stringify(noDate))).toThrow(/capturedOn/);
    expect(() => parseFixtureManifest('<html>')).toThrow(/not JSON/);
  });
});
