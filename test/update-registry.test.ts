import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REFRESH_SOURCES, PROPERTY_CACHE_MAX_AGE_DAYS } from '../scripts/lib/cache-policy.mjs';
import { RegistrySchema, loadRegistry, sourceByKey, SOURCE_KINDS, CADENCE_CLASSES, MAP_BOX, planHash } from '../scripts/lib/update/index.mjs';
import { parseManipulationHeader, pathsNamedIn } from '../scripts/lib/schema-registry-scan.mjs';
import { PARCELS_LAYER_URL, PARCEL_OUT_FIELDS } from '../scripts/lib/property.mjs';
import { FORFEIT_FIELDS, TAX_FIELDS, FORFEIT_PAGE_SIZE } from '../scripts/lib/tax-forfeit.mjs';
import { ROSTER_BASE_URL, ROSTER_HEADERS, ROSTER_PAGE_SIZE } from '../scripts/lib/rental-roster.mjs';
import { CITY_SOURCES, CITY_PAGE_SIZE } from '../scripts/lib/city-records.mjs';
import { OPEN_SPACE_LAYERS } from '../scripts/lib/openspace-capture.mjs';
import { placesQuery } from '../scripts/lib/places.mjs';
import { trailsUrl, waysQuery } from '../scripts/lib/ways.mjs';
import { AIRPORTS_QUERY } from '../scripts/lib/airports-capture.mjs';
import { AERODROME_QUERY, SUPERIOR_URL, tigerAreaUrl } from '../scripts/lib/areas-capture.mjs';
import { tigerLinesUrl } from '../scripts/lib/geojson.mjs';
import { BRIDGES_QUERY, streetsUrl as lakeAvenueUrl } from '../scripts/lib/lines-capture.mjs';
import { NEIGHBORHOODS_URL } from '../scripts/lib/neighborhoods-capture.mjs';
import { TRANSIENT_STATUSES } from '../scripts/lib/portal-retry.mjs';
import { ambientUrl } from '../src/data/sources/ambient';
import { coopsUrl } from '../src/data/sources/coops';
import { usgsUrl } from '../src/data/sources/usgs';
import { modelFieldUrl } from '../src/data/openMeteo';
import { outerFieldUrl } from '../src/data/outerModel';
import { MODEL_EVERY_MS, OUTER_FIELD_EVERY_MS, SNAPSHOT_EVERY_MS, MODEL_POINT_CAP } from '../src/ui/refresh';
import { REQUEST_TIMEOUT_MS } from '../src/data/http';

// The source registry of the data updater (issue #58, item source-registry). Pure checks against the repository as it is: no network.

const root = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const registry = loadRegistry();
const src = (key: string) => sourceByKey(registry, key);

describe('the registry', () => {
  it('parses with its strict schema, and a key is unique', () => {
    expect(RegistrySchema.safeParse(registry).success).toBe(true);
    const keys = registry.sources.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('refuses an unknown field, an unknown kind and a source that names an unknown host', () => {
    const first = registry.sources[0];
    expect(RegistrySchema.safeParse({ ...registry, sources: [{ ...first, extra: 1 }] }).success).toBe(false);
    expect(RegistrySchema.safeParse({ ...registry, sources: [{ ...first, kind: 'websocket' }] }).success).toBe(false);
    expect(RegistrySchema.safeParse({ ...registry, sources: [{ ...first, host: 'nowhere' }] }).success).toBe(false);
  });

  it('uses only the declared kinds and cadence classes', () => {
    const odd = registry.sources.filter((s) => !SOURCE_KINDS.includes(s.kind) || !CADENCE_CLASSES.includes(s.cadence));
    expect(odd.map((s) => s.key)).toEqual([]);
  });

  it('has one entry for every source block of docs/datasets.md, and no entry without a block', () => {
    const blockKeys = [...read('docs/datasets.md').matchAll(/^- \*\*Key:\*\* ([a-z0-9-]+)$/gm)].map((m) => m[1]);
    const keys = registry.sources.map((s) => s.key);
    expect(blockKeys.length).toBe(39);
    expect(blockKeys.filter((k) => !keys.includes(k as string))).toEqual([]);
    expect(keys.filter((k) => !blockKeys.includes(k))).toEqual([]);
  });

  it('names only schemas, scripts and paths that exist', () => {
    const missing: string[] = [];
    for (const s of registry.sources) {
      for (const ref of s.schemas) {
        if (!existsSync(join(root, ref.path))) missing.push(`${s.key}: ${ref.path}`);
        else if (!new RegExp(`(?:const|function) ${ref.name}\\b`).test(read(ref.path))) missing.push(`${s.key}: ${ref.path}#${ref.name}`);
      }
      for (const p of [s.capture, ...s.bakes, ...s.readBy].filter((x): x is string => x !== null)) if (!existsSync(join(root, p))) missing.push(`${s.key}: ${p}`);
      if (s.manifest && !existsSync(join(root, s.manifest.path))) missing.push(`${s.key}: ${s.manifest.path}`);
      for (const o of s.outputs) if (o.store === 'committed' && !existsSync(join(root, o.path))) missing.push(`${s.key}: ${o.path}`);
    }
    expect(missing).toEqual([]);
  });

  it('gives every entry a reader: a bake, a page file or a script', () => {
    const unread = registry.sources.filter((s) => s.bakes.length === 0 && s.readBy.length === 0);
    expect(unread.map((s) => s.key)).toEqual([]);
  });

  it('keeps the browser-live entries free of any import, so the browser module can be generated from them', () => {
    const live = read('scripts/lib/update/registry-live.mjs');
    expect(/^\s*import\s/m.test(live)).toBe(false);
    expect(registry.sources.filter((s) => s.kind === 'browser-live').length).toBe(8);
  });
});

/** Every file under data/raw (and data/cache, where this checkout has one) that a capture writes, and the pinned paths each capture header names. */
function capturedFiles(): string[] {
  const out = new Set<string>();
  for (const dir of ['data/raw', 'data/cache']) {
    if (!existsSync(join(root, dir))) continue;
    for (const f of readdirSync(join(root, dir))) if (!f.startsWith('.') && !f.endsWith('.tmp')) out.add(`${dir}/${f}`);
  }
  for (const f of readdirSync(join(root, 'scripts')).filter((n) => /^capture-.*\.mjs$/.test(n))) {
    const header = parseManipulationHeader(read(`scripts/${f}`));
    for (const p of pathsNamedIn(header?.out ?? '')) if (/^data\/(raw|cache)\/[^/*{]+\.[a-z]+$/.test(p)) out.add(p);
  }
  // A bake's own output (the property change history) is not a capture.
  for (const f of readdirSync(join(root, 'scripts')).filter((n) => /^build-.*\.mjs$/.test(n) && n !== 'build-canopy.mjs')) {
    const header = parseManipulationHeader(read(`scripts/${f}`));
    for (const p of pathsNamedIn(header?.out ?? '')) out.delete(p);
  }
  return [...out].sort();
}

describe('files on disk and registry entries map one to one', () => {
  it('every captured file and every manifest has exactly one owning entry', () => {
    const owners = (path: string) => registry.sources.filter((s) => s.outputs.some((o) => o.path === path) || s.manifest?.path === path);
    const bad = capturedFiles().filter((p) => {
      const o = owners(p);
      if (/-inputs\.json$/.test(p)) return o.length === 0;
      return o.length !== 1;
    });
    expect(bad).toEqual([]);
  });

  it('every data/raw or data/cache output an entry declares is a file a capture writes', () => {
    const files = new Set(capturedFiles());
    const declared = registry.sources.flatMap((s) => s.outputs.filter((o) => /^data\/(raw|cache)\//.test(o.path)).map((o) => `${s.key}: ${o.path}`));
    const stray = declared.filter((d) => {
      const path = d.split(': ')[1] as string;
      return !files.has(path) && !read('scripts/' + (registry.sources.find((s) => d.startsWith(`${s.key}:`))?.capture ?? '').replace(/^scripts\//, '')).includes(path.split('/').pop() as string);
    });
    expect(stray).toEqual([]);
  });

  it('marks a cache output as git-ignored and a committed output as tracked by path', () => {
    const ignore = read('.gitignore');
    const wrong = registry.sources.flatMap((s) =>
      s.outputs.filter((o) => o.store === 'cache' && !o.path.startsWith('data/cache/') && !ignore.includes(o.path.split('/').pop() as string)).map((o) => o.path),
    );
    expect(wrong).toEqual([]);
  });

  it('names the manifest form each manifest file really has', () => {
    const wrong = registry.sources.filter((s) => {
      if (!s.manifest || !s.manifest.path.endsWith('.json') || !existsSync(join(root, s.manifest.path))) return false;
      const parsed = JSON.parse(read(s.manifest.path)) as { format?: string };
      return (parsed.format ?? null) !== s.manifest.form;
    });
    expect(wrong.map((s) => s.key)).toEqual([]);
  });
});

describe('the request parameters are those the scripts send today', () => {
  it('county lots: the layer, the fields, the page size and the fixed query the manifest records', () => {
    const lots = src('county-lots');
    if (lots.request.kind !== 'counted-paged') throw new Error('county-lots is counted-paged');
    expect(lots.request.url).toBe(`${PARCELS_LAYER_URL}/query`);
    expect(lots.fieldsKept).toEqual(PARCEL_OUT_FIELDS);
    expect(lots.request.pageSize).toBe(2000);
    // The old manifest form lists the query; the updater form (the lot manifest since the real run of 2026-11-30) holds the hash of the request plan, which binds the whole request.
    const manifest = JSON.parse(read('data/raw/parcels-inputs.json')) as { format: string; query?: string[]; planSha256?: string };
    if (manifest.format === 'duluth-updater-inputs') expect(manifest.planSha256).toBe(planHash(lots));
    else expect(lots.request.params.map(([k, v]) => `${k}=${v}`)).toEqual(manifest.query);
    expect(read('scripts/capture-parcels.mjs')).toContain(`const PAGE_SIZE = ${lots.request.pageSize};`);
  });

  it('tax records: both queries, the fields and the page size come from the tax-forfeit lib', () => {
    const tax = src('tax-forfeit-county');
    if (tax.request.kind !== 'paged') throw new Error('tax-forfeit-county is paged');
    expect(tax.request.pageSize).toBe(FORFEIT_PAGE_SIZE);
    expect(tax.fieldsKept).toEqual([...new Set([...FORFEIT_FIELDS, ...TAX_FIELDS])]);
    const manifest = JSON.parse(read('data/raw/tax-forfeit-inputs.json')) as { format: string; queries?: string[]; planSha256?: string };
    const asSent = tax.request.queries.map((q) => q.params.map(([k, v]) => `${k}=${v}`).join(' & '));
    // As for the lots: the updater form (the tax manifest since the real run of 2026-11-30) holds the request plan's hash instead of the query lines.
    if (manifest.format === 'duluth-updater-inputs') expect(manifest.planSha256).toBe(planHash(tax));
    else expect(asSent).toEqual(manifest.queries);
  });

  it('the city portal: one host with the tenant headers, the transient statuses of portal-retry, and the roster, inspection and permit searches', () => {
    const portal = registry.hosts['duluth-portal'];
    expect(portal?.baseUrl).toBe('https://eplace.duluthmn.gov');
    expect(portal?.headers).toEqual(ROSTER_HEADERS);
    expect(portal?.transientStatuses).toEqual(TRANSIENT_STATUSES);
    const roster = src('rental-licences-city');
    if (roster.request.kind !== 'counted-paged') throw new Error('rental-licences-city is counted-paged');
    expect(roster.request.url).toBe(ROSTER_BASE_URL);
    expect(roster.request.pageSize).toBe(ROSTER_PAGE_SIZE);
    for (const [key, source] of [
      ['inspections-city', 'inspections'],
      ['demolition-permits-city', 'permits'],
    ] as const) {
      const entry = src(key);
      if (entry.request.kind !== 'keyword-fanout') throw new Error(`${key} is keyword-fanout`);
      expect(entry.request.keywords).toEqual(CITY_SOURCES[source].keywords);
      expect(entry.request.pageSize).toBe(CITY_PAGE_SIZE);
      expect(entry.request.filterModule).toBe(CITY_SOURCES[source].filterModule);
    }
    // The pause (2 s, raised from 1.2 s on 2026-11-30) lives only in the host entry since the captures became wrappers (test/update-portal-sources.test.ts holds the rest of the policy).
    expect(portal?.minIntervalMs).toBe(2000);
    expect(read('scripts/lib/city-capture.mjs')).not.toMatch(/PAUSE_MS/);
  });

  it('the open-space layers: one counted entry per layer, with the fields and page size of the lib', () => {
    const byLayer: Record<string, string> = { parks: 'parks-city', rowActive: 'row-active-county', rowVacated: 'row-vacated-county', centrelines: 'road-centrelines-county' };
    const wrong = Object.entries(byLayer).filter(([layer, key]) => {
      const e = src(key);
      const spec = OPEN_SPACE_LAYERS[layer as keyof typeof OPEN_SPACE_LAYERS];
      return e.request.kind !== 'counted-paged' || e.request.pageSize !== spec.page || JSON.stringify(e.fieldsKept) !== JSON.stringify(spec.fields);
    });
    expect(wrong).toEqual([]);
  });

  it('every Overpass query the registry holds is the text the capture script or lib sends, and none asks for meta', () => {
    const offenders: string[] = [];
    for (const s of registry.sources) {
      if (s.request.kind !== 'overpass') continue;
      if (/out meta/.test(s.request.query)) offenders.push(`${s.key}: meta`);
      if (s.key === 'places-osm') {
        if (s.request.query !== placesQuery()) offenders.push(s.key);
      } else if (s.key === 'ways-osm' || s.key === 'streams-osm') {
        if (s.request.query !== waysQuery()) offenders.push(s.key);
      } else if (s.key === 'bridges-osm') {
        if (s.request.query !== BRIDGES_QUERY) offenders.push(s.key);
      } else if (s.key === 'airports-osm') {
        if (s.request.query !== AIRPORTS_QUERY) offenders.push(s.key);
      } else if (s.key === 'aerodrome-osm') {
        if (s.request.query !== AERODROME_QUERY) offenders.push(s.key);
      } else if (s.request.queryFrom === 'script') {
        const script = read(s.capture ?? '');
        const template = s.request.query.split('\n').filter((l) => !/\(\d/.test(l));
        if (!template.every((l) => script.includes(l))) offenders.push(s.key);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('every document and paged address is one the committed manifest records as sent, or, for a source the updater pins, the one its lib builds', () => {
    const recorded = new Set<string>();
    for (const f of readdirSync(join(root, 'data/raw')).filter((n) => /-inputs\.json$/.test(n))) {
      const m = JSON.parse(read(`data/raw/${f}`)) as { url?: string; files?: { url?: string }[] };
      if (m.url) recorded.add(m.url);
      for (const e of m.files ?? []) if (e.url) recorded.add(e.url);
    }
    // An updater manifest (scripts/lib/update/assemble.mjs) holds the plan's hash and not the address, so the address is checked against the lib that builds it.
    const fromLib: Record<string, string[]> = {
      'trails-city': [trailsUrl()],
      'roads-rail-tiger': ([2, 6, 9] as const).map((layer) => tigerLinesUrl(layer, MAP_BOX)).concat(lakeAvenueUrl()),
      'neighborhoods-city': [NEIGHBORHOODS_URL],
      'neighborhoods-superior': [SUPERIOR_URL],
      'places-census': [4, 5, 1].map((layer) => tigerAreaUrl(layer)),
    };
    const asked = registry.sources.flatMap((s) => (s.request.kind === 'document' && s.manifest ? s.request.requests.map((r) => ({ key: s.key, url: r.url })) : []));
    expect(asked.length).toBe(10);
    expect(asked.filter((a) => !recorded.has(a.url) && !(fromLib[a.key] ?? []).includes(a.url)).map((a) => a.key)).toEqual([]);
  });

  it('the district street query is what capture-areas.mjs builds from areas-v3 today; the pinned capture asked for one more street', () => {
    // A known disagreement, reported: data/raw/areas-inputs.json records the query of an earlier version of the district file. A re-capture removes it.
    const m = JSON.parse(read('data/raw/areas-inputs.json')) as { files: { file: string; query?: string }[] };
    const e = src('district-streets-osm');
    if (e.request.kind !== 'overpass') throw new Error('overpass');
    const names = (q: string) => (/\["name"~"\^\(([^)]*)\)\$"\]/.exec(q)?.[1] ?? '').split('|');
    const pinned = names(m.files.find((f) => f.file === 'data/raw/areas-streets-osm.json')?.query ?? '');
    const now = names(e.request.query);
    expect(now.length).toBeGreaterThan(50);
    expect({ onlyPinned: pinned.filter((n) => !now.includes(n)), onlyNow: now.filter((n) => !pinned.includes(n)) }).toEqual({ onlyPinned: ['North 17th Avenue West'], onlyNow: [] });
  });

  it('a literal URL in a capture lib is the URL the registry holds', () => {
    // The capture scripts are wrappers over the updater now; the two literal addresses live in the libs the registry imports them from.
    const literal = [
      ['neighborhoods-city', 'scripts/lib/neighborhoods-capture.mjs'],
      ['neighborhoods-superior', 'scripts/lib/areas-capture.mjs'],
    ] as const;
    const wrong = literal.filter(([key, script]) => {
      const e = src(key);
      return e.request.kind !== 'document' || !e.request.requests.every((r) => read(script).includes(r.url));
    });
    expect(wrong).toEqual([]);
  });

  it('the live feeds: the addresses, the cadences and the Open-Meteo budget are those of the page', () => {
    const live = (key: string) => {
      const e = src(key);
      if (e.request.kind !== 'browser-live') throw new Error(`${key} is browser-live`);
      return e.request;
    };
    expect(live('weather-ambient').urls).toEqual([ambientUrl()]);
    expect(live('weather-coops').urls).toEqual([coopsUrl('9099064', 'air'), coopsUrl('9099064', 'water'), coopsUrl('9099064', 'wind')]);
    expect(live('weather-usgs').urls).toEqual([usgsUrl()]);
    const gridParams = (key: string) =>
      '&' +
      live(key)
        .params.map(([k, v]) => `${k}=${v}`)
        .join('&');
    expect(modelFieldUrl().startsWith('https://api.open-meteo.com/v1/forecast?latitude=') && modelFieldUrl().endsWith(gridParams('openmeteo-grid'))).toBe(true);
    expect(outerFieldUrl().startsWith('https://api.open-meteo.com/v1/forecast?latitude=') && outerFieldUrl().endsWith(gridParams('openmeteo-outer'))).toBe(true);
    expect(modelFieldUrl().split('&')[0]?.split(',').length).toBe(live('openmeteo-grid').points);
    expect(outerFieldUrl().split('&')[0]?.split(',').length).toBe(live('openmeteo-outer').points);
    expect(live('weather-nws').everyMs).toBe(SNAPSHOT_EVERY_MS);
    expect(live('openmeteo-grid').everyMs).toBe(MODEL_EVERY_MS);
    expect(live('openmeteo-outer').everyMs).toBe(OUTER_FIELD_EVERY_MS);
    expect(live('openmeteo-grid').timeoutMs).toBe(REQUEST_TIMEOUT_MS);
    expect(registry.hosts['open-meteo']?.budgetPerRun).toBe(MODEL_POINT_CAP);
  });
});

/** The property sources whose manifest is the updater's form: the ones whose real run through the engine is pinned (all seven, on 2026-11-30). */
const UPDATER_FORM_SOURCES = ['county-lots', 'rental-licences-city', 'inspections-city', 'demolition-permits-city', 'tax-forfeit-county', 'liquor-council-list', 'places-osm'];

describe('freshness intervals', () => {
  it('keeps the seven refresh sources on the cache-policy interval and names their scripts and manifests', () => {
    const wrong = REFRESH_SOURCES.filter((r) => {
      const e = registry.sources.find((s) => s.refreshKey === r.key);
      // `format` is the OLD form the refresh list names; a source the real run of 2026-11-30 pinned has the updater's form in the registry (the check below names which).
      const form = UPDATER_FORM_SOURCES.includes(e?.key ?? '') ? 'duluth-updater-inputs' : r.format;
      return !e || e.capture !== r.script || e.manifest?.path !== r.manifest || e.manifest?.form !== form || e.freshness.unit !== 'days' || e.freshness.value !== PROPERTY_CACHE_MAX_AGE_DAYS;
    });
    expect(wrong.map((r) => r.key)).toEqual([]);
  });

  it('has the updater manifest form for exactly the property sources whose real run is pinned (all seven), in refresh order', () => {
    const forms = registry.sources.filter((s) => s.refreshKey !== null).map((s) => [s.key, s.manifest?.form]);
    expect(forms).toEqual(UPDATER_FORM_SOURCES.map((k) => [k, 'duluth-updater-inputs']));
  });

  it('makes terrain, imagery and canopy manual only', () => {
    expect(['elevation-terrarium', 'imagery-naip', 'canopy-lidar'].map((k) => `${src(k).cadence}/${src(k).freshness.unit}`)).toEqual(['manual/manual', 'manual/manual', 'manual/manual']);
  });
});
