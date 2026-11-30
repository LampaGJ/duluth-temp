import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  completeness,
  keptRecords,
  loadRegistry,
  MAP_BOX,
  nextStep,
  overpassRequest,
  planStatic,
  requestId,
  sourceByKey,
  tilesFor,
  hostOf,
  type PlanRequest,
  type PlanResponse,
  type Source,
} from '../scripts/lib/update/index.mjs';
import { buildingsSql } from '../scripts/lib/buildings-capture.mjs';
import { tigerLinesUrl } from '../scripts/lib/geojson.mjs';
import { streetsUrl as lakeAvenueUrl } from '../scripts/lib/lines-capture.mjs';
import { planHash } from '../scripts/lib/update/assemble.mjs';
import { citySearchBody } from '../scripts/lib/city-records.mjs';
import { searchBody, ROSTER_BASE_URL } from '../scripts/lib/rental-roster.mjs';
import { FORFEIT_LAYER_URL, forfeitQuery } from '../scripts/lib/tax-forfeit.mjs';
import { streamsUrl } from '../scripts/lib/ways.mjs';
import { OPEN_SPACE_LAYERS, openSpaceBaseUrl, openSpaceCountUrl } from '../scripts/lib/openspace-capture.mjs';
import { renewalSearchUrl, attachmentsUrl } from '../scripts/lib/liquor-licences.mjs';

// The request planners of the data updater (issue #58, item request-plan). Pure: every answer is a synthetic fixture (test/fixtures/update/), no party
// names, no network. A planner is asked again with the answers so far, as the engine will.

const root = join(__dirname, '..');
const fixture = (name: string) => readFileSync(join(root, 'test', 'fixtures', 'update', name), 'utf8');
const registry = loadRegistry();
const src = (key: string) => sourceByKey(registry, key);
const criteria = JSON.parse(fixture('portal-criteria.json')) as { Result: Record<string, unknown> };

/** Run a dynamic plan against an answer function; returns the requests asked and the last step. */
function run(source: Source, answer: (req: PlanRequest, i: number) => { status?: number; json?: unknown; text?: string }, limit = 200) {
  const responses: PlanResponse[] = [];
  const asked: PlanRequest[] = [];
  for (let i = 0; i < limit; i++) {
    const step = nextStep(source, responses);
    if (step.type !== 'request') return { asked, responses, step };
    asked.push(step.request);
    const a = answer(step.request, i);
    responses.push({ request: step.request, status: a.status ?? 200, text: a.text ?? JSON.stringify(a.json) });
  }
  throw new Error('the plan did not end');
}

const rec = (id: number, type: string) => ({ CaseId: `case-${id}`, CaseType: type, MainParcel: null, AddressDisplay: null });
/** A portal search page: `all` the records the server holds, `size` a page. */
const portalPage = (all: object[], body: string, size: number, totalFound = all.length) => {
  const page = (JSON.parse(body) as { PageNumber: number }).PageNumber;
  return { Result: { EntityResults: all.slice((page - 1) * size, page * size), TotalPages: Math.ceil(totalFound / size), TotalFound: totalFound } };
};

describe('request identity', () => {
  it('is the same for the same method, URL, relevant headers and body, and ignores the User-Agent', () => {
    const a = requestId({ method: 'GET', url: 'https://example.test/a', headers: { 'User-Agent': 'x', tenantId: '1' }, body: null });
    const b = requestId({ method: 'GET', url: 'https://example.test/a', headers: { tenantId: '1', 'User-Agent': 'y' }, body: null });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(requestId({ method: 'POST', url: 'https://example.test/a', headers: { tenantId: '1' }, body: null })).not.toBe(a);
    expect(requestId({ method: 'GET', url: 'https://example.test/a', headers: { tenantId: '2' }, body: null })).not.toBe(a);
    expect(requestId({ method: 'GET', url: 'https://example.test/a', headers: { tenantId: '1' }, body: '{}' })).not.toBe(a);
  });
  it('gives the same plan twice', () => {
    const lots = src('county-lots');
    expect(nextStep(lots, [])).toEqual(nextStep(lots, []));
    expect(planStatic(src('roads-rail-tiger')).map((r) => r.id)).toEqual(planStatic(src('roads-rail-tiger')).map((r) => r.id));
  });
  it('routes every planned first request to a host the source declares', () => {
    const wrong = registry.sources.flatMap((s) => {
      if (
        s.kind === 'derived' ||
        s.kind === 'authored' ||
        s.kind === 'engine-query' ||
        s.fetchedWith !== null ||
        (s.kind === 'browser-live' && s.request.kind === 'browser-live' && s.request.perStation !== null)
      )
        return [];
      const step = nextStep(s, []);
      if (step.type !== 'request') return [];
      const host = hostOf(registry, step.request.url);
      return host !== null && s.hosts.includes(host) ? [] : [`${s.key}: ${step.request.url.slice(0, 60)}`];
    });
    expect(wrong).toEqual([]);
  });
});

describe('document', () => {
  it('returns the declared requests in order: the TIGERweb roads, railroads and Lake Avenue', () => {
    const plan = planStatic(src('roads-rail-tiger'));
    // The three layers of the lines capture with the fields the bake reads, then Lake Avenue: the addresses the old capture sent and its manifest recorded.
    expect(plan.map((r) => r.url)).toEqual(([2, 6, 9] as const).map((layer) => tigerLinesUrl(layer, MAP_BOX)).concat(lakeAvenueUrl()));
    expect(plan.map((r) => /outFields=([A-Z,]+)&/.exec(r.url)?.[1])).toEqual(['NAME,RTTYP,MTFCC', 'NAME,RTTYP,MTFCC', 'NAME,MTFCC', 'NAME,MTFCC']);
    const done = run(src('roads-rail-tiger'), () => ({ json: { type: 'FeatureCollection', features: [] } }));
    expect(done.asked.length).toBe(4);
    expect(completeness(src('roads-rail-tiger'), done.responses).complete).toBe(true);
  });
  it('stops on a refusal', () => {
    const done = run(src('neighborhoods-city'), () => ({ status: 403, json: {} }));
    expect(done.step).toMatchObject({ type: 'stop' });
  });
});

describe('overpass', () => {
  it('posts the query as a form body to the first server, and rotates the servers on a retry', () => {
    const bridges = src('bridges-osm');
    const [first] = planStatic(bridges);
    expect(first?.method).toBe('POST');
    expect(first?.url).toBe('https://overpass-api.de/api/interpreter');
    expect(first?.body?.startsWith('data=')).toBe(true);
    expect(overpassRequest(bridges, 1).url).toBe('https://overpass.kumi.systems/api/interpreter');
    expect(overpassRequest(bridges, 2).url).toBe('https://overpass-api.de/api/interpreter');
  });
  it('treats a partial answer (a remark) as incomplete', () => {
    const s = src('airports-osm');
    const [req] = planStatic(s);
    if (!req) throw new Error('no request');
    expect(completeness(s, [{ request: req, status: 200, text: JSON.stringify({ elements: [], remark: 'runtime error: timeout' }) }]).complete).toBe(false);
    expect(completeness(s, [{ request: req, status: 200, text: JSON.stringify({ elements: [{ type: 'way', id: 1 }] }) }]).complete).toBe(true);
  });
  it('makes no request for the streams that ride on the ways answer', () => {
    expect(planStatic(src('streams-osm'))).toEqual([]);
    expect(nextStep(src('streams-osm'), [])).toEqual({ type: 'done' });
  });
});

describe('tiles', () => {
  it('plans exactly the tiles the committed terrain sidecars record, in their order', () => {
    const s = src('elevation-terrarium');
    if (s.request.kind !== 'tiles') throw new Error('tiles');
    const sidecar = (f: string) => (JSON.parse(readFileSync(join(root, 'public/terrain', f), 'utf8')) as { tiles: { z: number; x: number; y: number }[] }).tiles.map((t) => `${t.z}/${t.x}/${t.y}`);
    const [inner, outer] = s.request.crops;
    if (!inner || !outer) throw new Error('two crops');
    expect(tilesFor(inner, 256).map((t) => `${t.z}/${t.x}/${t.y}`)).toEqual(sidecar('duluth.json'));
    expect(tilesFor(outer, 256).map((t) => `${t.z}/${t.x}/${t.y}`)).toEqual(sidecar('duluth-outer.json'));
    expect(planStatic(s).length).toBe(28);
  });
});

describe('paged', () => {
  it('builds the first tax request exactly as capture-tax-forfeit.mjs does', () => {
    const [first] = [nextStep(src('tax-forfeit-county'), [])];
    if (first?.type !== 'request') throw new Error('a request');
    expect(first.request.url).toBe(`${FORFEIT_LAYER_URL}/query?${new URLSearchParams(forfeitQuery(0)).toString()}`);
  });
  it('builds the first stream page exactly as capture-ways.mjs does', () => {
    const step = nextStep(src('streams-city'), []);
    if (step.type !== 'request') throw new Error('a request');
    expect(step.request.url).toBe(streamsUrl(0));
  });
  it('reads every record when the server limit is lower than the page size asked for (it advances by what came back)', () => {
    const records = Array.from({ length: 4500 }, (_, i) => ({ attributes: { PRCL_NBR: `010-0000-${String(i).padStart(5, '0')}` } }));
    const served: number[] = [];
    const done = run(src('tax-forfeit-county'), (req) => {
      const u = new URL(req.url);
      const offset = Number(u.searchParams.get('resultOffset'));
      const page = records.slice(offset, offset + 1000);
      served.push(offset);
      return { json: { features: page, exceededTransferLimit: offset + 1000 < records.length } };
    });
    expect(done.step).toEqual({ type: 'done' });
    expect(served.slice(0, 5)).toEqual([0, 1000, 2000, 3000, 4000]);
    expect(completeness(src('tax-forfeit-county'), done.responses).complete).toBe(true);
  });
  it('follows the station list next links and then asks each network once', () => {
    let pages = 0;
    const done = run(src('station-inventory'), (req) => {
      if (req.url.startsWith('https://api.weather.gov')) {
        pages++;
        return { json: { features: pages < 3 ? [{}] : [], pagination: pages < 3 ? { next: `https://api.weather.gov/stations?cursor=${pages}` } : {} } };
      }
      return { json: { data: [] } };
    });
    expect(done.asked.map((r) => r.url.slice(0, 40)).filter((u) => u.startsWith('https://api.weather.gov')).length).toBe(3);
    expect(done.asked.length).toBe(3 + 8);
  });
});

describe('counted-paged', () => {
  it('asks the county id list first, with the fixed pairs capture-parcels.mjs keeps, then pages checked id by id', () => {
    const lots = src('county-lots');
    const first = nextStep(lots, []);
    if (first.type !== 'request') throw new Error('a request');
    expect(first.request.url).toContain('returnIdsOnly=true');
    expect(readFileSync(join(root, 'scripts/capture-parcels.mjs'), 'utf8')).toContain("['where', 'geometry', 'geometryType', 'inSR', 'spatialRel', 'f'].includes(k)");
    const ids = (JSON.parse(fixture('arcgis-ids.json')) as { objectIds: number[] }).objectIds;
    const sorted = [...ids].sort((a, b) => a - b);
    const feature = (id: number) => ({ attributes: { OBJECTID: id } });
    const answer = (req: PlanRequest) => {
      const u = new URL(req.url);
      if (u.searchParams.get('returnIdsOnly') === 'true') return { text: fixture('arcgis-ids.json') };
      const offset = Number(u.searchParams.get('resultOffset'));
      return { json: { features: sorted.slice(offset, offset + 2000).map(feature) } };
    };
    const done = run(lots, answer);
    expect(done.step).toEqual({ type: 'done' });
    expect(completeness(lots, done.responses)).toMatchObject({ complete: true });
    // The second request is the first page: the fixed query plus the paging pairs at the end.
    expect(done.asked[1]?.url).toContain('orderByFields=OBJECTID&f=json&resultOffset=0&resultRecordCount=2000');
  });
  it('finds a changed total: the pages hold one id fewer than the list', () => {
    const lots = src('county-lots');
    const done = run(lots, (req) => {
      const u = new URL(req.url);
      if (u.searchParams.get('returnIdsOnly') === 'true') return { text: fixture('arcgis-ids.json') };
      return { json: { features: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => ({ attributes: { OBJECTID: id } })) } };
    });
    const c = completeness(lots, done.responses);
    expect(c.complete).toBe(false);
    expect(c.reason).toMatch(/changed while it was read/);
  });
  it('chunks a layer without pagination by id ranges (the city parcel layer answers 400 "Pagination is not supported")', () => {
    const lots = src('county-lots');
    if (lots.request.kind !== 'counted-paged') throw new Error('counted');
    const noPaging: Source = { ...lots, key: 'no-paging', request: { ...lots.request, mode: 'arcgis-id-ranges', pageSize: 4 } };
    const done = run(noPaging, (req) => {
      const u = new URL(req.url);
      if (u.searchParams.get('returnIdsOnly') === 'true') return { text: fixture('arcgis-ids.json') };
      if (u.searchParams.has('resultOffset')) return { status: 400, json: { error: { code: 400, message: 'Pagination is not supported.' } } };
      const m = /OBJECTID >= (\d+) AND OBJECTID <= (\d+)/.exec(u.searchParams.get('where') ?? '');
      const [lo, hi] = [Number(m?.[1]), Number(m?.[2])];
      return { json: { features: Array.from({ length: hi - lo + 1 }, (_, i) => ({ attributes: { OBJECTID: lo + i } })) } };
    });
    expect(done.asked.slice(1).map((r) => new URL(r.url).searchParams.get('where'))).toEqual([
      'OBJECTID >= 1 AND OBJECTID <= 4',
      'OBJECTID >= 5 AND OBJECTID <= 8',
      'OBJECTID >= 9 AND OBJECTID <= 10',
    ]);
    expect(completeness(noPaging, done.responses).complete).toBe(true);
  });
  it('counts the open-space layers first and pages them as capture-openspace.mjs does', () => {
    const parks = src('parks-city');
    const done = run(parks, (req) => (req.url.includes('returnCountOnly=true') ? { json: { count: 3 } } : { json: { type: 'FeatureCollection', features: [{}, {}, {}] } }));
    expect(done.asked.map((r) => r.url)).toEqual([openSpaceCountUrl('parks'), `${openSpaceBaseUrl('parks')}&resultOffset=0&resultRecordCount=${OPEN_SPACE_LAYERS.parks.page}`]);
    expect(completeness(parks, done.responses).complete).toBe(true);
  });
  it('reads the rental roster with the body rental-roster.mjs builds, keeps only rentals after reading (the server ignores the type filter), and checks the unique CaseIds', () => {
    const roster = src('rental-licences-city');
    const all = Array.from({ length: 1100 }, (_, i) => rec(i, i % 3 === 0 ? 'Rental License - Single Family' : 'Tobacco License'));
    const done = run(roster, (req) => (req.method === 'GET' ? { json: criteria } : { json: portalPage(all, req.body ?? '{}', 500) }));
    expect(done.asked[0]?.url).toBe(`${ROSTER_BASE_URL}/energov/search/criteria`);
    expect(done.asked[1]?.body).toBe(JSON.stringify(searchBody(criteria.Result, 1)));
    expect(done.asked.length).toBe(1 + 3);
    expect(completeness(roster, done.responses).complete).toBe(true);
    expect(keptRecords(roster, done.responses).length).toBe(all.filter((r) => r.CaseType.startsWith('Rental')).length);
  });
  it('stops when the portal total changes between pages', () => {
    const roster = src('rental-licences-city');
    const all = Array.from({ length: 1100 }, (_, i) => rec(i, 'Rental License - Duplex'));
    const done = run(roster, (req) => {
      if (req.method === 'GET') return { json: criteria };
      const page = (JSON.parse(req.body ?? '{}') as { PageNumber: number }).PageNumber;
      return { json: portalPage(all, req.body ?? '{}', 500, page === 1 ? 1100 : 1101) };
    });
    expect(done.step.type).toBe('stop');
    expect(done.step.type === 'stop' ? done.step.reason : '').toMatch(/the total changed between pages: 1100 .* 1101/);
  });
});

describe('keyword-fanout', () => {
  it('reads each keyword with the city-records body, de-duplicates across keywords and keeps the kept types', () => {
    const insp = src('inspections-city');
    if (insp.request.kind !== 'keyword-fanout') throw new Error('fan-out');
    const byKeyword: Record<string, object[]> = Object.fromEntries(insp.request.keywords.map((k, i) => [k, [rec(1, 'Condemnation'), rec(100 + i, 'Pool Inspection')]]));
    const done = run(insp, (req) => {
      if (req.method === 'GET') return { json: criteria };
      const body = JSON.parse(req.body ?? '{}') as { Keyword: string };
      return { json: portalPage(byKeyword[body.Keyword] ?? [], req.body ?? '{}', 500) };
    });
    expect(done.asked[1]?.body).toBe(JSON.stringify(citySearchBody(criteria.Result, 'inspections', insp.request.keywords[0] as string, 1)));
    expect(done.asked.length).toBe(1 + insp.request.keywords.length);
    expect(completeness(insp, done.responses).complete).toBe(true);
    const kept = keptRecords(insp, done.responses);
    expect(new Set(kept.map((r) => (r as { CaseId: string }).CaseId)).size).toBe(kept.length);
  });
  it('stops on a keyword too broad to read politely', () => {
    const permits = src('demolition-permits-city');
    const done = run(permits, (req) => (req.method === 'GET' ? { json: criteria } : { json: { Result: { EntityResults: [rec(1, 'Wrecking')], TotalPages: 21, TotalFound: 10_500 } } }));
    expect(done.step.type === 'stop' ? done.step.reason : '').toMatch(/too broad/);
  });
  it('is incomplete when a keyword returns fewer records than its TotalFound', () => {
    const permits = src('demolition-permits-city');
    const done = run(permits, (req) => (req.method === 'GET' ? { json: criteria } : { json: { Result: { EntityResults: [rec(1, 'Wrecking')], TotalPages: 1, TotalFound: 2 } } }));
    expect(completeness(permits, done.responses)).toMatchObject({ complete: false });
  });
});

describe('chained: the council liquor list', () => {
  it('asks the renewal search, the attachments of the newest renewal resolution, its workbook, then the liquor matters', () => {
    const liquor = src('liquor-council-list');
    const done = run(liquor, (req) => {
      if (req.url === renewalSearchUrl()) return { text: fixture('legistar-matters.json') };
      if (req.url.includes('/attachments?')) return { text: fixture('legistar-attachments-workbook.json') };
      if (req.url.endsWith('.xlsx')) return { text: '' };
      return { text: fixture('legistar-matters.json') };
    });
    expect(done.asked.map((r) => r.label)).toEqual(['the renewal search', 'the attachments of matter 901', 'the workbook', 'the liquor matters']);
    expect(done.asked[1]?.url).toBe(attachmentsUrl(901));
    expect(completeness(liquor, done.responses).complete).toBe(true);
  });
  it('tries the next resolution when the newest has no workbook', () => {
    const liquor = src('liquor-council-list');
    const done = run(liquor, (req) => {
      if (req.url === renewalSearchUrl()) return { text: fixture('legistar-matters.json') };
      if (req.url === attachmentsUrl(901)) return { text: '[]' };
      if (req.url.includes('/attachments?')) return { text: fixture('legistar-attachments-workbook.json') };
      if (req.url.endsWith('.xlsx')) return { text: '' };
      return { text: '[]' };
    });
    expect(done.asked.map((r) => r.label).slice(0, 3)).toEqual(['the renewal search', 'the attachments of matter 901', 'the attachments of matter 900']);
  });
});

describe('browser-live and the rest', () => {
  it('needs the inventory for the per-station feeds and asks one request per station', () => {
    expect(() => planStatic(src('weather-nws'))).toThrow(/inventory/);
    const inventory = { nws: [{ id: 'KAAA' }, { id: 'KBBB' }], iem: [{ id: 'AAA' }, { id: 'AAA' }, { id: 'BBB' }] };
    expect(planStatic(src('weather-nws'), { context: { inventory } }).map((r) => r.url)).toEqual([
      'https://api.weather.gov/stations/KAAA/observations/latest',
      'https://api.weather.gov/stations/KBBB/observations/latest',
    ]);
    expect(planStatic(src('weather-iem'), { context: { inventory } }).map((r) => r.url)).toEqual(['https://mesonet.agron.iastate.edu/api/1/currents.json?station=AAA&station=BBB']);
  });
  it('makes no request for derived and authored entries, and one engine request for a query engine', () => {
    expect(planStatic(src('property-table-derived'))).toEqual([]);
    expect(planStatic(src('districts-authored-v3'))).toEqual([]);
    expect(planStatic(src('buildings-overture')).map((r) => r.method)).toEqual(['ENGINE']);
    // The manifest is the updater's now (it holds the hash of the plan, not the SQL): the SQL of the plan is the capture's own, and the pinned file was captured under it.
    const manifest = JSON.parse(readFileSync(join(root, 'data/raw/buildings-inputs.json'), 'utf8')) as { planSha256: string };
    expect(planStatic(src('buildings-overture'))[0]?.body).toBe(buildingsSql(MAP_BOX));
    expect(manifest.planSha256).toBe(planHash(src('buildings-overture')));
  });
});
