import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCanopyInputs, parseInputsManifest, serialiseCanopyInputs, serialiseInputsManifest } from '../scripts/lib/inputs-manifest.mjs';

// The data/raw/*-inputs.json hash manifests are written by the capture scripts and read by the bakes and the asset tests. They cross a
// schema on both sides: the writer validates before it writes, the reader parses what it reads (scripts/lib/inputs-manifest.mjs).

const raw = join(__dirname, '..', 'data', 'raw');
const manifestFiles = readdirSync(raw)
  .filter((f) => f.endsWith('-inputs.json'))
  .sort();
const text = (name: string) => readFileSync(join(raw, name), 'utf8');
const FORMATTED = ['airports', 'areas', 'buildings', 'lines', 'neighborhoods'] as const;

/** The committed manifest with one edit, as text. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the change edits a parsed manifest of any shape
const edited = (name: string, change: (v: any) => void) => {
  const v = JSON.parse(text(name));
  change(v);
  return JSON.stringify(v, null, 2) + '\n';
};
const parseAny = (name: string, body: string) => (name === 'canopy-inputs.json' ? parseCanopyInputs(body, name) : parseInputsManifest(body, name, JSON.parse(body).format));

describe('the committed data/raw/*-inputs.json manifests', () => {
  it('are the twenty-one this repository declares a form for (a new one needs a schema)', () => {
    expect(manifestFiles).toEqual([
      'airports-inputs.json',
      'areas-inputs.json',
      'buildings-inputs.json',
      'canopy-inputs.json',
      'demolition-permits-inputs.json',
      'inspections-inputs.json',
      'lines-inputs.json',
      'liquor-licences-inputs.json',
      'neighborhoods-inputs.json',
      'parcels-inputs.json',
      'parks-city-inputs.json',
      'places-inputs.json',
      'rental-licences-inputs.json',
      'road-centrelines-county-inputs.json',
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
    for (const f of FORMATTED) {
      const name = `${f}-inputs.json`;
      // `sha256` is a top-level field of three forms and an entry field of the other two.
      const body = edited(name, (v) => {
        const target = Array.isArray(v.files) ? v.files[0] : v;
        target.sha256_renamed = target.sha256;
        delete target.sha256;
      });
      try {
        parseInputsManifest(body, name, `duluth-${f}-inputs`);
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
        edited('neighborhoods-inputs.json', (v) => (v.created_user = 'someone')),
        'neighborhoods-inputs.json',
        'duluth-neighborhoods-inputs',
      ),
    ).toThrow(/created_user/);
    expect(() =>
      parseInputsManifest(
        edited('lines-inputs.json', (v) => (v.files[1].editor = 'someone')),
        'lines-inputs.json',
        'duluth-lines-inputs',
      ),
    ).toThrow(/editor/);
  });

  it('refuses a manifest of another form than the one the reader asked for', () => {
    expect(() => parseInputsManifest(text('lines-inputs.json'), 'lines-inputs.json', 'duluth-areas-inputs')).toThrow(/duluth-lines-inputs/);
  });

  it('refuses a malformed hash, a negative size and a date that is not a date', () => {
    expect(() =>
      parseInputsManifest(
        edited('neighborhoods-inputs.json', (v) => (v.sha256 = 'abc')),
        'n',
        'duluth-neighborhoods-inputs',
      ),
    ).toThrow(/sha256/);
    expect(() =>
      parseInputsManifest(
        edited('neighborhoods-inputs.json', (v) => (v.bytes = -1)),
        'n',
        'duluth-neighborhoods-inputs',
      ),
    ).toThrow(/bytes/);
    expect(() =>
      parseInputsManifest(
        edited('neighborhoods-inputs.json', (v) => (v.capturedOn = '28 Nov')),
        'n',
        'duluth-neighborhoods-inputs',
      ),
    ).toThrow(/capturedOn/);
  });

  it('refuses a file entry that names neither a url nor a server and a query', () => {
    expect(() =>
      parseInputsManifest(
        edited('lines-inputs.json', (v) => {
          delete v.files[0].url;
        }),
        'lines-inputs.json',
        'duluth-lines-inputs',
      ),
    ).toThrow(/url|server/);
  });

  it('refuses a body that is not JSON and one with no files', () => {
    expect(() => parseInputsManifest('<html>', 'lines-inputs.json', 'duluth-lines-inputs')).toThrow(/not JSON/);
    expect(() =>
      parseInputsManifest(
        edited('lines-inputs.json', (v) => (v.files = [])),
        'lines-inputs.json',
        'duluth-lines-inputs',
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
    const value = JSON.parse(text('lines-inputs.json'));
    delete value.capturedOn;
    expect(() => serialiseInputsManifest(value, 'lines-inputs.json')).toThrow(/capturedOn/);
    expect(() => serialiseInputsManifest({ format: 'duluth-lines-inputs' }, 'lines-inputs.json')).toThrow();
    expect(() => serialiseCanopyInputs({}, 'canopy-inputs.json')).toThrow();
  });
});
