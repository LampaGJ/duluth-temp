import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROPERTY_CACHE_MAX_AGE_DAYS, REFRESH_SOURCES, bakedState, cacheAgeDays, expiresOn, isCacheExpired, planRefresh, sourceLine, type PlannedSource } from '../scripts/lib/cache-policy.mjs';

// The cache policy (issue #55): the public property records are a local cache kept for N days, then fetched again from the source.
// Everything here is pure: the date is always an argument, and no test touches the network or the clock.

const root = join(__dirname, '..');

describe('the interval', () => {
  it('is seven days, one constant', () => {
    expect(PROPERTY_CACHE_MAX_AGE_DAYS).toBe(7);
  });
});

describe('cacheAgeDays', () => {
  it('counts whole days between two YYYY-MM-DD dates', () => {
    expect(cacheAgeDays('2026-11-30', '2026-11-30')).toBe(0);
    expect(cacheAgeDays('2026-11-30', '2026-12-10')).toBe(10);
  });
  it('is exact across a month end, a leap day and a daylight-saving change (UTC arithmetic)', () => {
    expect(cacheAgeDays('2028-02-28', '2028-03-01')).toBe(2);
    expect(cacheAgeDays('2026-03-07', '2026-03-09')).toBe(2);
    expect(cacheAgeDays('2026-10-31', '2026-11-02')).toBe(2);
    expect(cacheAgeDays('2026-12-30', '2027-01-02')).toBe(3);
  });
  it('is negative when today is before the capture date', () => {
    expect(cacheAgeDays('2026-12-05', '2026-12-02')).toBe(-3);
  });
  it('throws on a date that is not a real YYYY-MM-DD day', () => {
    expect(() => cacheAgeDays('2026-13-01', '2026-12-01')).toThrow(/YYYY-MM-DD/);
    expect(() => cacheAgeDays('2026-02-30', '2026-12-01')).toThrow(/YYYY-MM-DD/);
    expect(() => cacheAgeDays('30/11/2026', '2026-12-01')).toThrow(/YYYY-MM-DD/);
    expect(() => cacheAgeDays('2026-11-30', '')).toThrow(/YYYY-MM-DD/);
  });
});

describe('expiresOn', () => {
  it('is the capture date plus the interval', () => {
    expect(expiresOn('2026-11-30', 7)).toBe('2026-12-07');
    expect(expiresOn('2026-12-28', 7)).toBe('2027-01-04');
    expect(expiresOn('2028-02-25', 7)).toBe('2028-03-03');
  });
  it('refuses an interval that is not a whole number of days, zero or more', () => {
    expect(() => expiresOn('2026-11-30', -1)).toThrow(/whole number/);
    expect(() => expiresOn('2026-11-30', 1.5)).toThrow(/whole number/);
    expect(expiresOn('2026-11-30', 0)).toBe('2026-11-30');
  });
});

describe('isCacheExpired', () => {
  it('keeps a cache through its expiry day and expires it the day after', () => {
    expect(isCacheExpired('2026-11-30', '2026-11-30', 7)).toBe(false);
    expect(isCacheExpired('2026-11-30', '2026-12-07', 7)).toBe(false);
    expect(isCacheExpired('2026-11-30', '2026-12-08', 7)).toBe(true);
    expect(isCacheExpired('2026-11-30', '2026-12-10', 7)).toBe(true);
  });
  it('agrees with expiresOn: expired exactly when today is after it', () => {
    const days = ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'];
    const expired = days.filter((d) => isCacheExpired('2026-11-30', d, 7));
    const after = days.filter((d) => d > expiresOn('2026-11-30', 7));
    expect(expired).toEqual(after);
  });
});

const lots = { key: 'parcels', label: 'lot records', capturedOn: '2026-11-30' as string | null, cacheFilePresent: true };
const licences = { key: 'roster', label: 'rental licences', capturedOn: '2026-11-30' as string | null, cacheFilePresent: true };
const plan = (over: Record<string, unknown> = {}) => planRefresh({ today: '2026-11-30', maxAgeDays: 7, force: false, sources: [lots, licences], baked: 'current', ...over });
const actions = (p: ReturnType<typeof planRefresh>) => p.sources.map((s) => `${s.key}:${s.action}`);
/** The planned source at `i`; a plan always has the two sources the test gave it. */
const at = (p: ReturnType<typeof planRefresh>, i: number): PlannedSource => {
  const s = p.sources[i];
  if (!s) throw new Error(`no planned source ${i}`);
  return s;
};

describe('planRefresh: which steps run', () => {
  it('runs nothing when every cache is fresh and the baked files exist', () => {
    const p = plan();
    expect(actions(p)).toEqual(['parcels:keep', 'roster:keep']);
    expect(p.bake).toBe(false);
    expect(p.bakeReason).toBeNull();
  });
  it('still runs nothing on the last fresh day', () => {
    const p = plan({ today: '2026-12-07' });
    expect(actions(p)).toEqual(['parcels:keep', 'roster:keep']);
    expect(p.bake).toBe(false);
  });
  it('fetches both and bakes once both are past the interval', () => {
    const p = plan({ today: '2026-12-10' });
    expect(actions(p)).toEqual(['parcels:fetch', 'roster:fetch']);
    expect(p.sources.map((s) => s.reason)).toEqual(['expired', 'expired']);
    expect(p.bake).toBe(true);
    expect(p.bakeReason).toBe('a source was refreshed');
  });
  it('fetches only the source that has expired', () => {
    const p = plan({ sources: [lots, { ...licences, capturedOn: '2026-11-20' }] });
    expect(actions(p)).toEqual(['parcels:keep', 'roster:fetch']);
    expect(p.bake).toBe(true);
  });
  it('fetches a source whose cache file is gone, even when its manifest says it is fresh', () => {
    const p = plan({ sources: [{ ...lots, cacheFilePresent: false }, licences] });
    expect(actions(p)).toEqual(['parcels:fetch', 'roster:keep']);
    expect(at(p, 0).reason).toBe('missing');
  });
  it('fetches a source that has no manifest at all', () => {
    const p = plan({ sources: [{ ...lots, capturedOn: null }, licences] });
    expect(actions(p)).toEqual(['parcels:fetch', 'roster:keep']);
    expect(at(p, 0).reason).toBe('missing');
  });
  it('bakes without fetching when everything is fresh but a baked file is missing', () => {
    const p = plan({ baked: 'missing' });
    expect(actions(p)).toEqual(['parcels:keep', 'roster:keep']);
    expect(p.bake).toBe(true);
    expect(p.bakeReason).toBe('a baked file is missing');
  });
  it('bakes without fetching when the baked files were made from older captures (an earlier run captured, then the bake failed)', () => {
    const p = plan({ baked: 'stale' });
    expect(actions(p)).toEqual(['parcels:keep', 'roster:keep']);
    expect(p.bake).toBe(true);
    expect(p.bakeReason).toBe('the baked files are older than the caches');
  });
  it('fetches every source and bakes when forced', () => {
    const p = plan({ force: true });
    expect(actions(p)).toEqual(['parcels:fetch', 'roster:fetch']);
    expect(p.sources.map((s) => s.reason)).toEqual(['forced', 'forced']);
    expect(p.bake).toBe(true);
  });
  it('refuses a run date before a capture date, because the clock argument is then wrong', () => {
    expect(() => plan({ today: '2026-11-29' })).toThrow(/before/);
  });
  it('carries each source age and expiry day for the plain lines', () => {
    const p = plan({ today: '2026-12-03' });
    expect(at(p, 0)).toMatchObject({ ageDays: 3, expiresOn: '2026-12-07', capturedOn: '2026-11-30' });
  });
});

describe('planRefresh with the seven sources of the property layer', () => {
  const five = (capturedOn: Record<string, string | null> = {}, over: Record<string, unknown> = {}) =>
    planRefresh({
      today: '2026-12-03',
      maxAgeDays: 7,
      force: false,
      baked: 'current',
      sources: REFRESH_SOURCES.map((s) => ({ key: s.key, label: s.label, capturedOn: s.key in capturedOn ? (capturedOn[s.key] ?? null) : '2026-11-30', cacheFilePresent: true })),
      ...over,
    });
  it('lists the seven sources in refresh order (the council liquor list and the named places last), each with a capture script that exists and a manifest name', () => {
    expect(REFRESH_SOURCES.map((s) => s.key)).toEqual(['parcels', 'roster', 'inspections', 'permits', 'tax', 'liquor', 'places']);
    const missing = REFRESH_SOURCES.filter((s) => !existsSync(join(root, s.script)) || !/^data\/raw\/[a-z-]+-inputs\.json$/.test(s.manifest));
    expect(missing.map((s) => s.key)).toEqual([]);
  });
  it('keeps all seven on the same seven-day rule, and runs nothing while every one is fresh', () => {
    const p = five();
    expect(actions(p)).toEqual(['parcels:keep', 'roster:keep', 'inspections:keep', 'permits:keep', 'tax:keep', 'liquor:keep', 'places:keep']);
    expect(p.bake).toBe(false);
  });
  it('fetches only the new sources that are past the interval, and bakes', () => {
    const p = five({ inspections: '2026-11-20', tax: '2026-11-22' });
    expect(actions(p)).toEqual(['parcels:keep', 'roster:keep', 'inspections:fetch', 'permits:keep', 'tax:fetch', 'liquor:keep', 'places:keep']);
    expect(p.sources.filter((s) => s.action === 'fetch').map((s) => s.reason)).toEqual(['expired', 'expired']);
    expect(p.bake).toBe(true);
    expect(p.bakeReason).toBe('a source was refreshed');
  });
  it('is still fresh on the seventh day and expired on the eighth, for a new source', () => {
    expect(actions(five({ permits: '2026-11-26' }, { today: '2026-12-03' }))[3]).toBe('permits:keep');
    expect(actions(five({ permits: '2026-11-25' }, { today: '2026-12-03' }))[3]).toBe('permits:fetch');
  });
  it('fetches a new source with no manifest yet (a clean checkout before its first capture), and every source when forced', () => {
    const p = five({ tax: null });
    expect(actions(p)).toEqual(['parcels:keep', 'roster:keep', 'inspections:keep', 'permits:keep', 'tax:fetch', 'liquor:keep', 'places:keep']);
    expect(actions(five({}, { force: true })).every((a) => a.endsWith(':fetch'))).toBe(true);
  });
  it('reads a baked file older than the new caches as stale: the bake runs although nothing is fetched', () => {
    const pinned = REFRESH_SOURCES.map((s) => ({ file: `data/cache/${s.key}.json`, sha256: 'a'.repeat(64) }));
    const recorded = Object.fromEntries(pinned.slice(0, 2).map((x) => [x.file, x.sha256]));
    const baked = bakedState({ filesPresent: true, bakedInputs: recorded, pinned });
    expect(baked).toBe('stale');
    const p = five({}, { baked });
    expect(p.bake).toBe(true);
    expect(p.bakeReason).toBe('the baked files are older than the caches');
  });
  it('prints one plain line per new source', () => {
    const p = five({ inspections: '2026-11-20' });
    expect(sourceLine(at(p, 2))).toBe('inspections: captured 2026-11-20, 13 days old, past its refresh date 2026-11-27: fetch from the source');
    expect(sourceLine(at(p, 4))).toBe('tax records: captured 2026-11-30, 3 days old, fresh until 2026-12-07');
  });
  it('puts the council liquor list and the named places on the same seven-day rule: each is fetched when missing or expired, and a fresh one is kept', () => {
    const p = five({ liquor: '2026-11-25', places: null });
    expect(actions(p).slice(5)).toEqual(['liquor:fetch', 'places:fetch']);
    expect(p.sources.slice(5).map((s) => s.reason)).toEqual(['expired', 'missing']);
    expect(p.bake).toBe(true);
    expect(sourceLine(at(p, 5))).toBe('liquor licences: captured 2026-11-25, 8 days old, past its refresh date 2026-12-02: fetch from the source');
    expect(actions(five({ liquor: '2026-11-26', places: '2026-11-26' })).slice(5)).toEqual(['liquor:keep', 'places:keep']);
  });
  it('names the capture script and the manifest of each of the two new sources', () => {
    const byKey = Object.fromEntries(REFRESH_SOURCES.map((s) => [s.key, s]));
    expect(byKey.liquor).toMatchObject({
      label: 'liquor licences',
      manifest: 'data/raw/liquor-licences-inputs.json',
      format: 'duluth-liquor-licences-inputs',
      script: 'scripts/capture-liquor-licences.mjs',
    });
    expect(byKey.places).toMatchObject({ label: 'named places', manifest: 'data/raw/places-inputs.json', format: 'duluth-places-inputs', script: 'scripts/capture-places.mjs' });
  });
});

describe('bakedState: are the baked files made from the caches as they are now', () => {
  const pinned = [
    { file: 'data/cache/a.ndjson', sha256: 'a'.repeat(64) },
    { file: 'data/cache/b.json', sha256: 'b'.repeat(64) },
  ];
  const inputs = { 'data/cache/a.ndjson': 'a'.repeat(64), 'data/cache/b.json': 'b'.repeat(64), 'scripts/build-property.mjs': 'c'.repeat(64) };
  it('is missing when a baked file is absent, whatever else is true', () => {
    expect(bakedState({ filesPresent: false, bakedInputs: inputs, pinned })).toBe('missing');
  });
  it('is current when every pinned cache hash is the one the bake recorded', () => {
    expect(bakedState({ filesPresent: true, bakedInputs: inputs, pinned })).toBe('current');
  });
  it('is stale when a pinned cache hash differs from the recorded one, or was not recorded', () => {
    expect(bakedState({ filesPresent: true, bakedInputs: { ...inputs, 'data/cache/b.json': 'd'.repeat(64) }, pinned })).toBe('stale');
    expect(bakedState({ filesPresent: true, bakedInputs: { 'data/cache/a.ndjson': 'a'.repeat(64) }, pinned })).toBe('stale');
  });
  it('is stale when the sidecar records no inputs (an unreadable or older sidecar)', () => {
    expect(bakedState({ filesPresent: true, bakedInputs: null, pinned })).toBe('stale');
  });
});

describe('sourceLine: one plain line per source', () => {
  it('says how old a fresh cache is and until when it is fresh', () => {
    expect(sourceLine(at(plan(), 0))).toBe('lot records: captured 2026-11-30, 0 days old, fresh until 2026-12-07');
    expect(sourceLine(at(plan({ today: '2026-12-01' }), 0))).toBe('lot records: captured 2026-11-30, 1 day old, fresh until 2026-12-07');
  });
  it('says when a cache is past its date, is missing, or is forced', () => {
    expect(sourceLine(at(plan({ today: '2026-12-10' }), 1))).toBe('rental licences: captured 2026-11-30, 10 days old, past its refresh date 2026-12-07: fetch from the source');
    expect(sourceLine(at(plan({ sources: [{ ...lots, cacheFilePresent: false }, licences] }), 0))).toBe('lot records: no local cache: fetch from the source');
    expect(sourceLine(at(plan({ force: true }), 0))).toBe('lot records: captured 2026-11-30, 0 days old, refresh forced: fetch from the source');
  });
});

describe('scripts/refresh-property.mjs arguments', () => {
  const run = (...args: string[]) => {
    try {
      execFileSync('node', [join(root, 'scripts', 'refresh-property.mjs'), ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
      return { code: 0, err: '' };
    } catch (e) {
      const x = e as { status: number; stderr: string };
      return { code: x.status, err: x.stderr };
    }
  };
  it('exits 2 with the usage line when --date is missing or is not a date, before it reads or runs anything', () => {
    for (const args of [[], ['--plan'], ['--date'], ['--date', 'today'], ['--date', '2026-02-30']]) {
      const r = run(...args);
      expect([args, r.code]).toEqual([args, 2]);
      expect(r.err).toContain('usage: node scripts/refresh-property.mjs --date YYYY-MM-DD');
    }
  });
});
