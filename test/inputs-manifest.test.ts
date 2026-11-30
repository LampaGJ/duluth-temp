import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCanopyInputs, parseInputsManifest, serialiseCanopyInputs, serialiseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';
import { PROPERTY_OLD_FORMS } from '../scripts/lib/property-manifests.mjs';

// The data/raw/*-inputs.json hash manifests are written by the capture scripts and read by the bakes and the asset tests. They cross a
// schema on both sides: the writer validates before it writes, the reader parses what it reads (scripts/lib/inputs-manifest.mjs).

const raw = join(__dirname, '..', 'data', 'raw');
const manifestFiles = readdirSync(raw)
  .filter((f) => f.endsWith('-inputs.json'))
  .sort();
const text = (name: string) => readFileSync(join(raw, name), 'utf8');
/** A manifest file stem and the form its committed file is in now (the buildings one moved to the updater form when the updater took the source over). */
const FORMATTED = [
  ['areas', 'duluth-areas-inputs'],
  ['buildings', 'duluth-updater-inputs'],
  ['ways', 'duluth-ways-inputs'],
] as const;

/** The committed manifest with one edit, as text. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the change edits a parsed manifest of any shape
const edited = (name: string, change: (v: any) => void) => {
  const v = JSON.parse(text(name));
  change(v);
  return JSON.stringify(v, null, 2) + '\n';
};
const parseAny = (name: string, body: string) => (name === 'canopy-inputs.json' ? parseCanopyInputs(body, name) : parseInputsManifest(body, name, JSON.parse(body).format));

describe('the committed data/raw/*-inputs.json manifests', () => {
  it('are the twenty-five this repository declares a form for (a new one needs a schema)', () => {
    expect(manifestFiles).toEqual([
      'airports-osm-inputs.json',
      'areas-inputs.json',
      'bridges-osm-inputs.json',
      'buildings-inputs.json',
      'canopy-inputs.json',
      'demolition-permits-inputs.json',
      'district-streets-osm-inputs.json',
      'inspections-inputs.json',
      'liquor-licences-inputs.json',
      'neighborhoods-city-inputs.json',
      'neighborhoods-superior-inputs.json',
      'parcels-inputs.json',
      'parks-city-inputs.json',
      'places-census-inputs.json',
      'places-inputs.json',
      'rental-licences-inputs.json',
      'road-centrelines-county-inputs.json',
      'roads-rail-tiger-inputs.json',
      'row-active-county-inputs.json',
      'row-vacated-county-inputs.json',
      'streams-city-inputs.json',
      'tax-forfeit-inputs.json',
      'terrain-tiles-inputs.json',
      'trails-city-inputs.json',
      'ways-inputs.json',
    ]);
  });

  it('all parse unchanged, and writing one back gives the committed bytes', () => {
    const notParsed: string[] = [];
    const notRoundTripped: string[] = [];
    for (const name of manifestFiles) {
      const body = text(name);
      try {
        const value = parseAny(name, body);
        const again = name === 'canopy-inputs.json' ? serialiseCanopyInputs(value, name) : serialiseInputsManifest(value, name);
        if (again !== body) notRoundTripped.push(name);
      } catch (err) {
        notParsed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    expect(notParsed).toEqual([]);
    expect(notRoundTripped).toEqual([]);
  });
});

describe('the manifest gate refuses a manifest that has changed shape', () => {
  it('refuses a renamed field, naming the field that arrived', () => {
    const notRefused: string[] = [];
    const wrongMessage: string[] = [];
    for (const [f, format] of FORMATTED) {
      const name = `${f}-inputs.json`;
      // `sha256` is a top-level field of three forms and an entry field of the other two.
      const body = edited(name, (v) => {
        const target = Array.isArray(v.files) ? v.files[0] : v;
        target.sha256_renamed = target.sha256;
        delete target.sha256;
      });
      try {
        parseInputsManifest(body, name, format);
        notRefused.push(name);
      } catch (err) {
        if (!/sha256_renamed/.test(String(err))) wrongMessage.push(name);
      }
    }
    expect(notRefused).toEqual([]);
    expect(wrongMessage).toEqual([]);
  });

  it('refuses an extra attribute, so a field nobody reads is never pinned', () => {
    expect(() =>
      parseInputsManifest(
        edited('neighborhoods-city-inputs.json', (v) => (v.created_user = 'someone')),
        'neighborhoods-city-inputs.json',
        'duluth-updater-inputs',
      ),
    ).toThrow(/created_user/);
    expect(() =>
      parseInputsManifest(
        edited('areas-inputs.json', (v) => (v.files[1].editor = 'someone')),
        'areas-inputs.json',
        'duluth-areas-inputs',
      ),
    ).toThrow(/editor/);
    expect(() =>
      parseInputsManifest(
        edited('roads-rail-tiger-inputs.json', (v) => (v.alsoPinned[0].editor = 'someone')),
        'roads-rail-tiger-inputs.json',
        'duluth-updater-inputs',
      ),
    ).toThrow(/editor/);
  });

  it('knows no manifest form that nothing writes or reads: the old buildings form is gone, and the old property forms stay readable for the deploy cache', () => {
    const oldBuildings = JSON.stringify({
      format: 'duluth-buildings-inputs',
      version: 1,
      source: 'x',
      release: 'r',
      box: { west: 0, east: 1, south: 0, north: 1 },
      sql: 's',
      duckdbVersion: 'v',
      capturedOn: '2026-11-30',
      file: 'data/cache/buildings-overture.ndjson',
      committed: false,
      rows: 1,
      bytes: 1,
      sha256: 'a'.repeat(64),
      credit: 'c',
      licence: 'l',
    });
    const failure = (format: string) => {
      try {
        parseInputsManifest(JSON.stringify({ format }), 'x', format);
      } catch (err) {
        return String(err);
      }
      return '';
    };
    // A known form fails on its missing fields (`version` among them); an unknown form fails on the format itself.
    expect(failure('duluth-buildings-inputs')).not.toContain('version');
    expect(() => parseInputsManifest(oldBuildings, 'old', 'duluth-buildings-inputs')).toThrow();
    const forms = Object.values(PROPERTY_OLD_FORMS);
    expect(forms.length).toBe(7);
    expect(forms.filter((f) => !failure(f).includes('version'))).toEqual([]);
  });

  it('refuses a manifest of another form than the one the reader asked for', () => {
    expect(() => parseInputsManifest(text('ways-inputs.json'), 'ways-inputs.json', 'duluth-areas-inputs')).toThrow(/duluth-ways-inputs/);
  });

  it('refuses a malformed hash, a negative size and a date that is not a date', () => {
    expect(() =>
      parseInputsManifest(
        edited('neighborhoods-city-inputs.json', (v) => (v.sha256 = 'abc')),
        'n',
        'duluth-updater-inputs',
      ),
    ).toThrow(/sha256/);
    expect(() =>
      parseInputsManifest(
        edited('neighborhoods-city-inputs.json', (v) => (v.bytes = -1)),
        'n',
        'duluth-updater-inputs',
      ),
    ).toThrow(/bytes/);
    expect(() =>
      parseInputsManifest(
        edited('neighborhoods-city-inputs.json', (v) => (v.capturedOn = '28 Nov')),
        'n',
        'duluth-updater-inputs',
      ),
    ).toThrow(/capturedOn/);
  });

  it('refuses a file entry that names neither a url nor a server and a query', () => {
    expect(() =>
      parseInputsManifest(
        edited('areas-inputs.json', (v) => {
          delete v.files[0].url;
        }),
        'areas-inputs.json',
        'duluth-areas-inputs',
      ),
    ).toThrow(/url|server/);
  });

  it('refuses a body that is not JSON and one with no files', () => {
    expect(() => parseInputsManifest('<html>', 'areas-inputs.json', 'duluth-areas-inputs')).toThrow(/not JSON/);
    expect(() =>
      parseInputsManifest(
        edited('areas-inputs.json', (v) => (v.files = [])),
        'areas-inputs.json',
        'duluth-areas-inputs',
      ),
    ).toThrow(/files/);
  });

  it('refuses a canopy manifest with a renamed grid field or a failed chunk of the wrong shape', () => {
    expect(() =>
      parseCanopyInputs(
        edited('canopy-inputs.json', (v) => {
          v.grids[0].elevationSha = v.grids[0].elevationSha256;
          delete v.grids[0].elevationSha256;
        }),
        'canopy-inputs.json',
      ),
    ).toThrow(/elevationSha/);
    expect(() =>
      parseCanopyInputs(
        edited('canopy-inputs.json', (v) => (v.failedChunks = [{ grid: 'inner' }])),
        'canopy-inputs.json',
      ),
    ).toThrow(/failedChunks/);
  });
});

describe('the writer validates before it serialises', () => {
  it('throws for a manifest that does not fit, and never returns text for it', () => {
    const value = JSON.parse(text('areas-inputs.json'));
    delete value.capturedOn;
    expect(() => serialiseInputsManifest(value, 'areas-inputs.json')).toThrow(/capturedOn/);
    expect(() => serialiseInputsManifest({ format: 'duluth-areas-inputs' }, 'areas-inputs.json')).toThrow();
    expect(() => serialiseCanopyInputs({}, 'canopy-inputs.json')).toThrow();
  });
});
