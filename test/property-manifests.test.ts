// The property path reads both forms of a source manifest (issue #58, stage 2, task P1): the old per-capture form and the updater's
// `duluth-updater-inputs` form give one view, and the freshness decision is the same for the same capture date. Every value here is synthetic.
import { describe, expect, it } from 'vitest';
import { REFRESH_SOURCES, planRefresh } from '../scripts/lib/cache-policy.mjs';
import { PROPERTY_OLD_FORMS, propertySources, readPropertyPin } from '../scripts/lib/property-manifests.mjs';
import { decideFreshness, diskFacts } from '../scripts/lib/update/due.mjs';
import { loadRegistry } from '../scripts/lib/update/registry.mjs';

const registry = loadRegistry();
const SHA = 'a'.repeat(64);
const BOX = { west: -1, east: 1, south: -1, north: 1 };
const common = (file: string, day: string) => ({
  version: 1,
  source: 'synthetic source',
  userAgent: 'synthetic-agent/1',
  capturedOn: day,
  file,
  committed: false,
  bytes: 1234,
  sha256: SHA,
  credit: 'Synthetic Credit',
  licence: 'synthetic licence',
});

/** An old-form manifest of each of the seven, with synthetic numbers and URLs; the shapes follow scripts/lib/inputs-manifest.mjs. */
function oldForm(key: string, day: string): Record<string, unknown> {
  const s = registry.sources.find((x) => x.key === key)!;
  const file = s.outputs[0]!.path;
  const format = PROPERTY_OLD_FORMS[key as keyof typeof PROPERTY_OLD_FORMS];
  const base = { format, ...common(file, day) };
  const city = { baseUrl: 'https://example.test/api', provenance: 'capture', request: 'synthetic request' };
  switch (format) {
    case 'duluth-parcels-inputs':
      return { ...base, url: 'https://example.test/layer', box: BOX, query: ['where=1=1'], outFields: ['A'], pageSize: 10, rows: 42 };
    case 'duluth-rental-licences-inputs':
      return { ...base, ...city, rows: 43, uniqueCaseIds: 43 };
    case 'duluth-inspections-inputs':
    case 'duluth-demolition-permits-inputs':
      return { ...base, ...city, keywords: ['k'], rows: 44, uniqueCaseIds: 44, types: { T: 44 } };
    case 'duluth-tax-forfeit-inputs':
      return { ...base, url: 'https://example.test/layer', queries: ['where=1=1'], outFields: ['A'], pageSize: 10, forfeited: 3, taxMarked: 4 };
    case 'duluth-liquor-licences-inputs':
      return {
        ...base,
        baseUrl: 'https://example.test/api',
        matter: { id: 1, file: '00-0000R', date: '2026-01-01' },
        workbook: { url: 'https://example.test/w.xlsx', bytes: 10, sha256: SHA },
        licences: 45,
        matters: 2,
        mattersSince: '2025-01-01',
      };
    case 'duluth-places-inputs':
      return { ...base, server: 'https://example.test/interpreter', query: 'synthetic query', box: BOX, places: 46, ways: 1 };
    default:
      throw new Error(`no fixture for ${key}`);
  }
}

function updaterForm(key: string, day: string): Record<string, unknown> {
  const s = registry.sources.find((x) => x.key === key)!;
  return {
    format: 'duluth-updater-inputs',
    version: 1,
    source: key,
    planSha256: SHA,
    requestsSha256: SHA,
    capturedOn: day,
    file: s.outputs[0]!.path,
    batches: 1,
    records: 47,
    bytes: 1234,
    sha256: SHA,
    code: { planner: SHA, schema: null, assembler: SHA },
    credit: 'Synthetic Credit',
  };
}

const text = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const keys = propertySources(registry).map((s) => s.key);

describe('readPropertyPin: one view of a property source manifest, whatever its form', () => {
  it('covers exactly the seven property sources, in refresh order', () => {
    expect(keys).toEqual(['county-lots', 'rental-licences-city', 'inspections-city', 'demolition-permits-city', 'tax-forfeit-county', 'liquor-council-list', 'places-osm']);
    expect(Object.keys(PROPERTY_OLD_FORMS)).toEqual(keys);
  });

  it('reads the old form and the updater form of each of the seven to the same file, hash, size, date and credit', () => {
    const differ: string[] = [];
    const forms: string[] = [];
    for (const key of keys) {
      const a = readPropertyPin(text(oldForm(key, '2026-11-20')), key);
      const b = readPropertyPin(text(updaterForm(key, '2026-11-20')), key);
      forms.push(`${a.form}/${b.form}`);
      for (const f of ['file', 'sha256', 'bytes', 'capturedOn', 'credit'] as const) if (a[f] !== b[f]) differ.push(`${key}.${f}`);
    }
    expect(differ).toEqual([]);
    expect(new Set(forms)).toEqual(new Set(['old/updater']));
  });

  it('takes the licence from the old manifest, and from the registry terms for the updater form', () => {
    const s = registry.sources.find((x) => x.key === 'county-lots')!;
    expect(readPropertyPin(text(oldForm('county-lots', '2026-11-20')), 'county-lots').licence).toBe('synthetic licence');
    expect(readPropertyPin(text(updaterForm('county-lots', '2026-11-20')), 'county-lots').licence).toBe(s.terms);
  });

  it('reports the record count of each form (the old rows, licences or places; the updater records)', () => {
    const got = keys.map((k) => readPropertyPin(text(oldForm(k, '2026-11-20')), k).records);
    expect(got).toEqual([42, 43, 44, 44, null, 45, 46]);
    expect(readPropertyPin(text(updaterForm('places-osm', '2026-11-20')), 'places-osm').records).toBe(47);
  });

  it('accepts the refresh key of a source as well as its registry key', () => {
    expect(readPropertyPin(text(oldForm('county-lots', '2026-11-20')), 'parcels').file).toBe('data/cache/parcels-stlouis.ndjson');
  });

  it('fails a broken manifest of either form, naming the file', () => {
    const bad: string[] = [];
    for (const key of keys) {
      const path = registry.sources.find((x) => x.key === key)!.manifest!.path;
      const broken = [
        { ...oldForm(key, '2026-11-20'), extra: 1 },
        { ...updaterForm(key, '2026-11-20'), records: -1 },
        { ...updaterForm(key, '2026-11-20'), source: 'places-osm' === key ? 'county-lots' : 'places-osm' },
        { ...oldForm(key, '2026-11-20'), format: 'duluth-neighborhoods-inputs' },
      ];
      for (const b of broken) {
        try {
          readPropertyPin(text(b), key);
          bad.push(`${key}: accepted`);
        } catch (err) {
          if (!String(err instanceof Error ? err.message : err).includes(path)) bad.push(`${key}: ${String(err)}`);
        }
      }
      try {
        readPropertyPin('{ not json', key);
        bad.push(`${key}: accepted text that is not JSON`);
      } catch (err) {
        if (!String(err instanceof Error ? err.message : err).includes(path)) bad.push(`${key}: ${String(err)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('throws for a source that is not one of the seven', () => {
    expect(() => readPropertyPin(text(updaterForm('county-lots', '2026-11-20')), 'places-city-parks')).toThrow(/property source/);
  });
});

describe('REFRESH_SOURCES is derived from the registry', () => {
  it('equals the seven registry entries: refresh key, manifest path and capture script', () => {
    const fromRegistry = propertySources(registry).map((s) => ({
      key: s.refreshKey,
      manifest: s.manifest!.path,
      format: PROPERTY_OLD_FORMS[s.key as keyof typeof PROPERTY_OLD_FORMS],
      script: s.capture,
    }));
    expect(REFRESH_SOURCES.map((s) => ({ key: s.key, manifest: s.manifest, format: s.format, script: s.script }))).toEqual(fromRegistry);
  });
});

describe('the freshness decision is the same in either form', () => {
  const diskFor = (form: 'old' | 'updater', day: string) => {
    const byPath = new Map<string, string>();
    for (const s of propertySources(registry)) byPath.set(s.manifest!.path, text(form === 'old' ? oldForm(s.key, day) : updaterForm(s.key, day)));
    return diskFacts(registry, { readText: (p) => byPath.get(p) ?? null, exists: () => true });
  };
  it('gives the same capture dates, the same decideFreshness answer and the same planRefresh answer for the same date', () => {
    const mismatched: string[] = [];
    for (const day of ['2026-11-30', '2026-11-22']) {
      const a = diskFor('old', day);
      const b = diskFor('updater', day);
      for (const k of keys) if (a.capturedOn[k] !== day || b.capturedOn[k] !== day) mismatched.push(`${day} ${k}`);
      const pick = (d: ReturnType<typeof decideFreshness>) => d.filter((x) => keys.includes(x.key));
      expect(pick(decideFreshness(registry, a, '2026-11-30'))).toEqual(pick(decideFreshness(registry, b, '2026-11-30')));
      const plan = (disk: typeof a) =>
        planRefresh({
          today: '2026-11-30',
          maxAgeDays: 7,
          force: false,
          baked: 'current',
          sources: REFRESH_SOURCES.map((s, i) => ({ key: s.key, label: s.label, capturedOn: disk.capturedOn[keys[i]!] ?? null, cacheFilePresent: true })),
        });
      expect(plan(a)).toEqual(plan(b));
    }
    expect(mismatched).toEqual([]);
  });
});
