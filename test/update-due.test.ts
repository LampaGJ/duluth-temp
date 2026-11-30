import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decideAge, decideFreshness, diskFacts, loadRegistry, type DiskFacts, type FreshnessDecision } from '../scripts/lib/update/index.mjs';
import { PROPERTY_CACHE_MAX_AGE_DAYS, REFRESH_SOURCES, planRefresh } from '../scripts/lib/cache-policy.mjs';

// The freshness policy of the data updater (issue #58, item freshness-policy). Pure: the date is an argument, the disk facts are given.

const root = join(__dirname, '..');
const registry = loadRegistry();

/** Every source captured on `day`, every output present. */
const allOn = (day: string, over: Record<string, string | null> = {}): DiskFacts => ({
  capturedOn: Object.fromEntries(registry.sources.map((s) => [s.key, s.key in over ? (over[s.key] ?? null) : day])),
  present: Object.fromEntries(registry.sources.flatMap((s) => s.outputs.map((o) => [o.path, true]))),
});
const byKey = (list: FreshnessDecision[]) => Object.fromEntries(list.map((d) => [d.key, d]));

describe('decideFreshness', () => {
  it('keeps every source fresh on its capture day, with nothing due', () => {
    const due = decideFreshness(registry, allOn('2026-11-30'), '2026-11-30').filter((d) => d.due);
    expect(due.map((d) => d.key)).toEqual([]);
  });
  it('says until when each source is fresh, by its interval', () => {
    const d = byKey(decideFreshness(registry, allOn('2026-11-30'), '2026-12-01'));
    expect([d['county-lots']?.freshUntil, d['ways-osm']?.freshUntil, d['roads-rail-tiger']?.freshUntil, d['station-inventory']?.freshUntil]).toEqual([
      '2026-12-07',
      '2027-02-28',
      '2027-05-29',
      '2026-12-07',
    ]);
  });
  it('marks the property sources due after seven days and the rare sources still fresh', () => {
    const d = byKey(decideFreshness(registry, allOn('2026-11-30'), '2026-12-08'));
    expect(d['county-lots']).toMatchObject({ state: 'due', reason: 'expired' });
    expect(d['ways-osm']).toMatchObject({ state: 'fresh', reason: null });
  });
  it('marks a source with no manifest, or a missing output, as missing', () => {
    const facts = allOn('2026-11-30', { 'tax-forfeit-county': null });
    facts.present['data/cache/inspections.json'] = false;
    const d = byKey(decideFreshness(registry, facts, '2026-12-01'));
    expect([d['tax-forfeit-county']?.reason, d['inspections-city']?.reason]).toEqual(['missing', 'missing']);
  });
  it('refuses a date earlier than a recorded capture date', () => {
    expect(() => decideFreshness(registry, allOn('2026-11-30'), '2026-11-29')).toThrow(/before the capture date/);
  });
  it('never makes a manual, live, derived or authored source due unless forced; forcing names the reason', () => {
    const states = byKey(decideFreshness(registry, allOn('2020-01-01'), '2026-12-01'));
    expect(['elevation-terrarium', 'weather-nws', 'property-table-derived', 'districts-authored-v3'].map((k) => `${states[k]?.state}:${states[k]?.due}`)).toEqual([
      'manual:false',
      'live:false',
      'derived:false',
      'authored:false',
    ]);
    const forced = byKey(decideFreshness(registry, allOn('2026-11-30'), '2026-12-01', { force: ['elevation-terrarium', 'county-lots'] }));
    expect([forced['elevation-terrarium']?.reason, forced['county-lots']?.reason]).toEqual(['forced', 'forced']);
  });
  it('makes the sources a forced bake reads due as upstream of that bake, and no other', () => {
    const due = decideFreshness(registry, allOn('2026-11-30'), '2026-12-01', { forceBakes: ['scripts/build-lines.mjs'] }).filter((d) => d.due);
    expect(due.map((d) => `${d.key}:${d.reason}`)).toEqual(['roads-rail-tiger:upstream-of-forced-bake', 'bridges-osm:upstream-of-forced-bake']);
  });
  it('lets the streams follow the ways answer they ride on', () => {
    const d = byKey(decideFreshness(registry, allOn('2026-11-30', { 'ways-osm': null }), '2026-12-01'));
    expect(d['streams-osm']).toMatchObject({ state: 'shared', due: true, reason: 'missing' });
  });
  it('reproduces planRefresh of cache-policy.mjs exactly for the seven property sources', () => {
    const dates: Record<string, string | null> = {
      parcels: '2026-11-30',
      roster: '2026-11-20',
      inspections: '2026-11-26',
      permits: '2026-11-25',
      tax: null,
      liquor: '2026-12-01',
      places: '2026-11-28',
    };
    const keyOf = (refreshKey: string) => registry.sources.find((s) => s.refreshKey === refreshKey)?.key as string;
    for (const force of [false, true]) {
      const plan = planRefresh({
        today: '2026-12-03',
        maxAgeDays: PROPERTY_CACHE_MAX_AGE_DAYS,
        force,
        baked: 'current',
        sources: REFRESH_SOURCES.map((r) => ({ key: r.key, label: r.label, capturedOn: dates[r.key] ?? null, cacheFilePresent: true })),
      });
      const facts = allOn('2026-11-30', Object.fromEntries(REFRESH_SOURCES.map((r) => [keyOf(r.key), dates[r.key] ?? null])));
      const ours = byKey(decideFreshness(registry, facts, '2026-12-03', { force: force ? REFRESH_SOURCES.map((r) => keyOf(r.key)) : [] }));
      const mine = REFRESH_SOURCES.map((r) => {
        const d = ours[keyOf(r.key)];
        return { action: d?.due ? 'fetch' : 'keep', reason: d?.reason ?? 'fresh', expiresOn: d?.freshUntil ?? null, ageDays: d?.ageDays ?? null };
      });
      expect(mine).toEqual(plan.sources.map((p) => ({ action: p.action, reason: p.reason, expiresOn: p.expiresOn, ageDays: p.ageDays })));
    }
  });
  it('needs an instant only for a minute interval on a captured source', () => {
    expect(() => decideFreshness(registry, allOn('2026-11-30'), '2026-12-01', { instant: 'not a time' })).not.toThrow();
  });
});

describe('decideAge', () => {
  it('is the rule cache-policy.mjs calls: fresh through the expiry day, expired the day after', () => {
    const at = (today: string) => decideAge({ capturedOn: '2026-11-30', present: true, today, maxAgeDays: 7, force: false, label: 'x' }).reason;
    expect([at('2026-12-07'), at('2026-12-08')]).toEqual(['fresh', 'expired']);
  });
});

describe('diskFacts', () => {
  it('reads the capture dates the committed manifests record, through the functions it is given', () => {
    const read = (p: string) => (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : null);
    const facts = diskFacts(registry, { readText: read, exists: (p) => existsSync(join(root, p)) });
    const manifestDay = (p: string) => (JSON.parse(readFileSync(join(root, p), 'utf8')) as { capturedOn: string }).capturedOn;
    expect(facts.capturedOn['roads-rail-tiger']).toBe(manifestDay('data/raw/roads-rail-tiger-inputs.json'));
    expect(facts.capturedOn['station-inventory']).toBe(manifestDay('src/data/inventory.json'));
    expect(facts.capturedOn['canopy-lidar']).toBe(manifestDay('data/raw/canopy-inputs.json'));
    expect(facts.present['data/raw/lines-rail.geojson']).toBe(true);
  });
  it('gives a source captured alone (a capture with --only) the date its own file entry records', () => {
    // No committed manifest lists per-file entries any more (the ways were the last, and their manifest is now the updater form); the reader still takes a
    // manifest that does, as a synthetic one here: the entry of the source's own file gives its date, and the entry of a file that is another source's is not read for it.
    const manifest = JSON.stringify({
      capturedOn: '2026-11-01',
      files: [
        { file: 'data/cache/ways-osm.json', capturedOn: '2026-11-20' },
        { file: 'data/raw/ways-trails.json', capturedOn: '2026-11-02' },
      ],
    });
    const facts = diskFacts(registry, { readText: (p) => (p === 'data/raw/ways-osm-inputs.json' ? manifest : null), exists: () => true });
    expect(facts.capturedOn['ways-osm']).toBe('2026-11-20');
  });
});
