import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assembleFixtures, fixtureAnswers, pinFixtures } from '../scripts/lib/fixtures-assemble.mjs';
import { HEALTH_POINT, liveFeeds, pickNwsStations, requestCount, type LiveFeed } from '../scripts/lib/live-feeds.mjs';
import { LiveUsageError, runLiveCommand, type LiveArgs, type LivePage } from '../scripts/lib/live-command.mjs';
import { healthExitCode, healthLines, healthReport, runFeeds } from '../scripts/lib/live-health.mjs';
import { createEngine, fakeClock, nodeStagingIo, type EngineTransport } from '../scripts/lib/update/engine.mjs';
import { loadRegistry, planStatic } from '../scripts/lib/update/index.mjs';
import { RECORDING_DATE, RECORDING_INSTANT, gridPoints, omPoint, omWind, syntheticAnswers, syntheticInventory } from './helpers/live-recording.mjs';
import { outerFieldUrl, parseOuterField } from '../src/data/outerModel';
import { modelFieldUrl, parseModelField, parsePointEstimate, pointEstimateUrl } from '../src/data/openMeteo';
import { describeError } from '../src/data/http';
import { InventorySchema, NwsStationFeatureSchema, NwsStationsPageSchema } from '../src/data/schemas';
import { ambientUrl, parseAmbient } from '../src/data/sources/ambient';
import { COOPS_STATIONS, coopsUrl, parseCoops } from '../src/data/sources/coops';
import { iemUrl, parseIem } from '../src/data/sources/iem';
import { nwsNetwork, nwsObservationUrl, parseNws } from '../src/data/sources/nws';
import { parseUsgs, usgsUrl } from '../src/data/sources/usgs';

// The health pass over the live feeds and the fixture refresh (issue #58, item now-data-through-registry): one request per feed through the engine, read with the
// page's own parsers; and the fixture set written through assembly, byte for byte what scripts/capture-fixtures.mjs wrote. No network: the transport reads a recording.

const repo = join(__dirname, '..');
const registry = loadRegistry();
const inventory = syntheticInventory();
const committedInventory = JSON.parse(readFileSync(join(repo, 'src/data/inventory.json'), 'utf8')) as { nws: { id: string; provider: string }[]; iem: { id: string }[] };
const page = {
  nws: { nwsObservationUrl, nwsNetwork, parseNws },
  iem: { iemUrl, parseIem },
  ambient: { ambientUrl, parseAmbient },
  coops: { COOPS_STATIONS, coopsUrl, parseCoops },
  usgs: { usgsUrl, parseUsgs },
  openMeteo: { modelFieldUrl, pointEstimateUrl, parseModelField, parsePointEstimate },
  outer: { outerFieldUrl, parseOuterField },
  schemas: { NwsStationsPageSchema, NwsStationFeatureSchema, InventorySchema },
  http: { describeError },
} as unknown as LivePage;

const enc = (s: string) => new TextEncoder().encode(s);
const noHeaders: Record<string, string> = {};
const grid = (n: number, current: (i: number) => Record<string, number>) => Array.from({ length: n }, (_, i) => omPoint(46 + i / 1000, -92 - i / 1000, i, current));

type Answer = { status: number; json?: unknown; text?: string };
/** The recording of the six publishers, plus the two health-only requests (the one-point address without wind, and the outer grid), with some answers replaced. */
function recording(over: Record<string, Answer> = {}): Record<string, Answer> {
  const base: Record<string, Answer> = { ...syntheticAnswers(inventory) };
  // The recorded Ambient devices were last heard on an earlier day; for a health pass at the recording instant they report twenty minutes ago.
  const heard = Date.parse(RECORDING_INSTANT) - 20 * 60_000;
  const devices = (base[ambientUrl()]?.json as { data: { lastData: Record<string, unknown> }[] }).data.map((d) => ({ ...d, lastData: { ...d.lastData, dateutc: heard } }));
  base[ambientUrl()] = { status: 200, json: { data: devices } };
  base[pointEstimateUrl(HEALTH_POINT.lat, HEALTH_POINT.lon)] = { status: 200, json: omPoint(HEALTH_POINT.lat, HEALTH_POINT.lon, 3, () => ({})) };
  base[outerFieldUrl()] = { status: 200, json: grid(289, () => ({})) };
  return { ...base, ...over };
}
function reader(rec: Record<string, Answer>, asked: string[] = []): EngineTransport {
  return async (req) => {
    asked.push(req.url);
    const a = rec[req.url];
    if (a === undefined) return { status: 404, headers: noHeaders, body: enc('no recording') };
    return { status: a.status, headers: { 'content-type': 'application/json' }, body: enc(a.text ?? JSON.stringify(a.json ?? null)) };
  };
}

async function runLive(feeds: LiveFeed[], rec: Record<string, Answer>, mode: 'health' | 'fixtures') {
  const asked: string[] = [];
  const clock = fakeClock();
  const root = mkdtempSync(join(tmpdir(), 'update-live-'));
  const io = nodeStagingIo(join(root, 'staging'));
  const engine = createEngine({ registry, transport: reader(rec, asked), sleep: clock.sleep, now: clock.now, io, runKey: `${RECORDING_DATE}-${mode}`, maxRequests: requestCount(feeds) });
  const results = await runFeeds({ engine, feeds });
  return { results, asked, root };
}
const healthFeeds = (inv = inventory) => liveFeeds({ registry, page, inventory: inv, mode: 'health' });
const healthOf = async (rec: Record<string, Answer> = recording()) => {
  const feeds = healthFeeds();
  const run = await runLive(feeds, rec, 'health');
  return { ...run, entries: healthReport({ results: run.results, page, inventory, instant: RECORDING_INSTANT }) };
};

describe('the health pass asks one request per feed, at the page addresses', () => {
  it('asks the station list and three stations for NWS, and one request for each other feed, thirteen in all', () => {
    const feeds = healthFeeds();
    expect(feeds.map((f) => [f.key, f.asks.length])).toEqual([
      ['weather-nws', 4],
      ['weather-iem', 1],
      ['weather-ambient', 1],
      ['weather-coops', 3],
      ['weather-usgs', 1],
      ['openmeteo-grid', 1],
      ['openmeteo-point', 1],
      ['openmeteo-outer', 1],
    ]);
    expect(requestCount(feeds)).toBe(13);
  });

  it('builds every address with the page builders, and the engine plan of each derived source is exactly those addresses', () => {
    const feeds = healthFeeds();
    const url = (key: string) => feeds.find((f) => f.key === key)?.asks.map((a) => a.url);
    expect(url('weather-iem')).toEqual([iemUrl(inventory.iem)]);
    expect(url('weather-ambient')).toEqual([ambientUrl()]);
    expect(url('weather-coops')).toEqual(['air', 'water', 'wind'].map((p) => coopsUrl('9099064', p as 'air')));
    expect(url('weather-usgs')).toEqual([usgsUrl()]);
    expect(url('openmeteo-grid')).toEqual([modelFieldUrl()]);
    expect(url('openmeteo-point')).toEqual([pointEstimateUrl(HEALTH_POINT.lat, HEALTH_POINT.lon)]);
    expect(url('openmeteo-outer')).toEqual([outerFieldUrl()]);
    for (const f of feeds) expect(planStatic(f.source).map((r) => r.url)).toEqual(f.asks.map((a) => a.url));
  });

  it('picks the first three airport stations of the inventory (four-letter ids), else the first three', () => {
    expect(pickNwsStations(committedInventory.nws, page).map((s) => s.id)).toEqual(['KDLH', 'KDYT', 'KSUW']);
    expect(pickNwsStations(inventory.nws, page).map((s) => s.id)).toEqual(['KDLH', 'KTST', 'A9001']);
  });

  it('accepts a 404 for a station and the error envelope of CO-OPS (400) as answers, because the page reads them so', () => {
    const feeds = healthFeeds();
    const accept = (key: string) => planStatic(feeds.find((f) => f.key === key)?.source as never).map((r) => r.accept);
    expect(accept('weather-nws').every((a) => a?.[0] === 404)).toBe(true);
    expect(accept('weather-coops').every((a) => a?.[0] === 400)).toBe(true);
    expect(accept('weather-usgs')).toEqual([undefined]);
  });
});

describe('the health pass reads each answer with the page parser', () => {
  it('reports every feed ok, with its record count, its refused count and its newest observation, and makes exactly the planned requests', async () => {
    const { entries, asked } = await healthOf();
    expect(asked.length).toBe(13);
    expect(new Set(asked).size).toBe(13);
    expect(entries.map((e) => [e.key, e.status, e.records, e.refused, e.requests])).toEqual([
      ['weather-nws', 'ok', 3, 0, 4],
      ['weather-iem', 'ok', 7, 0, 1],
      ['weather-ambient', 'ok', 8, 0, 1],
      ['weather-coops', 'ok', 2, 0, 3],
      ['weather-usgs', 'ok', 2, 0, 1],
      ['openmeteo-grid', 'ok', 143, 0, 1],
      ['openmeteo-point', 'ok', 1, 0, 1],
      ['openmeteo-outer', 'ok', 289, 0, 1],
    ]);
    const nws = entries[0];
    expect(nws?.newest).toBe('2026-11-30T12:00:00.000Z');
    expect(nws?.ageMin).toBe(20);
    expect(healthExitCode(entries)).toBe(0);
  });

  it('prints one line per feed with the status and the counts', async () => {
    const { entries } = await healthOf();
    const lines = healthLines(entries);
    expect(lines.length).toBe(8);
    expect(lines[0]).toMatch(/^weather-nws\s+ok\s+3 records, 0 refused, newest 2026-11-30T12:00:00\.000Z \(20 min before the instant\)/);
  });

  it('counts a record the page schema refuses, and keeps the feed ok while others pass', async () => {
    const good = (recording()[ambientUrl()] as { json: { data: Record<string, unknown>[] } }).json;
    const devices = good.data.map((d, i) => (i === 0 ? { ...d, _id: undefined } : d));
    const { entries } = await healthOf(recording({ [ambientUrl()]: { status: 200, json: { data: devices } } }));
    const a = entries.find((e) => e.key === 'weather-ambient');
    expect([a?.status, a?.records, a?.refused]).toEqual(['ok', 7, 1]);
  });

  it('reads a feed whose every record is refused, or whose envelope changed, as the error the page shows', async () => {
    const devices = Array.from({ length: 4 }, () => ({ info: 'no id' }));
    const { entries } = await healthOf(recording({ [ambientUrl()]: { status: 200, json: { data: devices } }, [iemUrl(inventory.iem)]: { status: 200, json: { rows: [] } } }));
    const ambient = entries.find((e) => e.key === 'weather-ambient');
    const iem = entries.find((e) => e.key === 'weather-iem');
    expect(ambient?.status).toBe('error');
    expect(ambient?.note).toMatch(/all 4 records were refused/);
    expect(iem?.status).toBe('error');
    expect(iem?.note).toMatch(/unexpected shape/);
    expect(healthExitCode(entries)).toBe(4);
  });

  it('reads a model grid of the wrong length as an error, not as a short grid', async () => {
    const { entries } = await healthOf(recording({ [modelFieldUrl()]: { status: 200, json: grid(142, omWind) } }));
    const g = entries.find((e) => e.key === 'openmeteo-grid');
    expect(g?.status).toBe('error');
    expect(g?.note).toMatch(/unexpected shape/);
  });

  it('counts a station that answers 404 as unreachable, not as a stopped feed', async () => {
    const picked = pickNwsStations(inventory.nws, page).map((s) => s.id);
    const rec = recording();
    rec[nwsObservationUrl(picked[1] as string)] = { status: 404, json: null };
    const { entries } = await healthOf(rec);
    const nws = entries.find((e) => e.key === 'weather-nws');
    expect([nws?.status, nws?.records]).toEqual(['ok', 2]);
    expect(nws?.note).toMatch(/1 unreachable/);
  });
});

describe('the health pass stops where a publisher refuses, and asks that host no more', () => {
  it('records a 429 from Open-Meteo as that feed status, skips the other Open-Meteo feeds and makes no retry', async () => {
    const { entries, asked } = await healthOf(recording({ [modelFieldUrl()]: { status: 429, text: 'Too many requests' } }));
    const byKey = Object.fromEntries(entries.map((e) => [e.key, e]));
    expect(byKey['openmeteo-grid']?.status).toBe('stopped');
    expect(byKey['openmeteo-grid']?.code).toBe('refused');
    expect(byKey['openmeteo-grid']?.note).toMatch(/429/);
    expect(byKey['openmeteo-point']?.status).toBe('skipped');
    expect(byKey['openmeteo-outer']?.status).toBe('skipped');
    expect(asked.filter((u) => u.startsWith('https://api.open-meteo.com')).length).toBe(1);
    expect(asked.length).toBe(11);
    for (const key of ['weather-nws', 'weather-iem', 'weather-ambient', 'weather-coops', 'weather-usgs']) expect(byKey[key]?.status).toBe('ok');
    expect(healthExitCode(entries)).toBe(3);
  });

  it('stops a feed on an answer that looks like a bot check', async () => {
    const { entries } = await healthOf(recording({ [usgsUrl()]: { status: 200, text: '<html><body>Please complete the captcha</body></html>' } }));
    const usgs = entries.find((e) => e.key === 'weather-usgs');
    expect([usgs?.status, usgs?.code]).toEqual(['stopped', 'bot-check']);
  });

  it('never asks the same address twice, even for a failing feed: the run budget is the number of addresses', async () => {
    const { asked } = await healthOf(recording({ [iemUrl(inventory.iem)]: { status: 500, text: 'oops' } }));
    expect(asked.filter((u) => u === iemUrl(inventory.iem)).length).toBe(1);
  });
});

describe('the fixture refresh', () => {
  const fixturesDir = join(repo, 'test/fixtures/update/fixtures-refresh');
  const golden = (set: string, name: string) => readFileSync(join(fixturesDir, set, name), 'utf8');
  const feedsFor = () => liveFeeds({ registry, page, inventory, mode: 'fixtures' });
  const rec = () => syntheticAnswers(inventory) as Record<string, Answer>;

  it('asks exactly the addresses the old capture script asked, in its order', async () => {
    const { asked } = await runLive(feedsFor(), rec(), 'fixtures');
    expect(asked).toEqual(Object.keys(rec()));
  });

  it('writes the fixture files the old script wrote from the same answers, byte for byte (the files under fixtures-refresh/full are what that script wrote)', async () => {
    const { results } = await runLive(feedsFor(), rec(), 'fixtures');
    const assembled = assembleFixtures({ inventory, answers: fixtureAnswers(results), date: '2026-11-30' });
    expect(assembled.files.map((f) => f.name)).toEqual([
      'nws-stations-page.json',
      'nws-observations.json',
      'nws-observations-wind.json',
      'iem-currents.json',
      'iem-currents-wind.json',
      'ambient-devices.json',
      'ambient-devices-wind.json',
      'coops-air.json',
      'coops-water.json',
      'coops-wind.json',
      'usgs-iv.json',
      'openmeteo-grid.json',
      'openmeteo-grid-wind.json',
      'openmeteo-point.json',
      'openmeteo-point-wind.json',
    ]);
    const differing = assembled.files.filter((f) => f.text !== golden('full', f.name)).map((f) => f.name);
    expect(differing).toEqual([]);
    expect(assembled.manifestText).toBe(golden('full', 'manifest.json'));
    expect(assembled.warnings).toEqual([]);
  });

  it('with only-wind writes the wind fixtures and a manifest that keeps the date of the others, as the old script did', async () => {
    const { results } = await runLive(feedsFor(), rec(), 'fixtures');
    const assembled = assembleFixtures({ inventory, answers: fixtureAnswers(results), date: '2026-12-01', onlyWind: true, previousManifestText: golden('full', 'manifest.json') });
    expect(assembled.files.map((f) => f.name)).toEqual([
      'nws-observations-wind.json',
      'iem-currents-wind.json',
      'ambient-devices-wind.json',
      'coops-wind.json',
      'openmeteo-grid-wind.json',
      'openmeteo-point-wind.json',
    ]);
    expect(assembled.files.filter((f) => f.text !== golden('only-wind', f.name)).map((f) => f.name)).toEqual([]);
    expect(assembled.manifestText).toBe(golden('only-wind', 'manifest.json'));
  });

  it('is the same twice, and pins the whole set in one move under the test fixtures folder', async () => {
    const make = async () => assembleFixtures({ inventory, answers: fixtureAnswers((await runLive(feedsFor(), rec(), 'fixtures')).results), date: '2026-11-30' });
    const one = await make();
    const two = await make();
    expect(JSON.stringify(one)).toBe(JSON.stringify(two));
    const root = mkdtempSync(join(tmpdir(), 'update-fixtures-'));
    const paths = pinFixtures(root, one);
    expect(paths.length).toBe(16);
    expect(paths.every((p) => p.startsWith('test/fixtures/'))).toBe(true);
    expect(readFileSync(join(root, 'test/fixtures/openmeteo-grid-wind.json'), 'utf8')).toBe(golden('full', 'openmeteo-grid-wind.json'));
  });

  it('writes nothing when a feed stops, and names the feed', async () => {
    const { results } = await runLive(feedsFor(), { ...rec(), [usgsUrl()]: { status: 500, text: 'down' } }, 'fixtures');
    expect(() => fixtureAnswers(results)).toThrow(/weather-usgs[\s\S]*stopped/);
  });

  it('refuses a fixture the page could not read, naming the fixture and the path, and queues none', async () => {
    const broken = rec();
    const iem = broken[iemUrl(inventory.iem)] as { json: { data: Record<string, unknown>[] } };
    iem.json = { data: iem.json.data.map((r) => ({ ...r, tmpf: undefined })) };
    const { results } = await runLive(feedsFor(), broken, 'fixtures');
    expect(() => assembleFixtures({ inventory, answers: fixtureAnswers(results), date: '2026-11-30' })).toThrow(/iem-currents\.json[\s\S]*tmpf/);
  });

  it('the grid and the point it asks for are the grid and the point of the recording', () => {
    const { lats, lons } = gridPoints();
    expect(lats.length).toBe(143);
    expect(lons.length).toBe(143);
  });
});

describe('the command', () => {
  const run = (args: string[]) => spawnSync(process.execPath, ['scripts/update.mjs', ...args], { cwd: repo, encoding: 'utf8' });

  it('prints the plan of a health pass, the requests it would make, and makes none', () => {
    const r = run(['--date', '2026-11-30', '--class', 'now', '--instant', RECORDING_INSTANT, '--plan']);
    expect(r.status).toBe(0);
    const asks = r.stdout.split('\n').filter((l) => l.trim().startsWith('GET '));
    expect(asks.length).toBe(13);
    expect(r.stdout).toMatch(/health pass/);
    expect(r.stdout).toMatch(/https:\/\/api\.weather\.gov\/stations\?state=MN,WI&limit=3/);
  });

  it('needs an instant for a health pass, takes --refresh-fixtures only with the now class, and exits 2 otherwise', () => {
    expect(run(['--date', '2026-11-30', '--class', 'now']).status).toBe(2);
    expect(run(['--date', '2026-11-30', '--refresh-fixtures']).status).toBe(2);
    expect(run(['--date', '2026-11-30', '--class', 'now', '--refresh-fixtures', '--only', 'weather-nws']).status).toBe(2);
    expect(run(['--date', '2026-11-30', '--class', 'weekly', '--only-wind']).status).toBe(2);
  });
});

describe('the live half of the command, run against a recording in a scratch root', () => {
  const baseArgs: LiveArgs = { date: '2026-11-30', cadence: 'now', only: null, instant: RECORDING_INSTANT, plan: false, maxRequests: null, refreshFixtures: false, onlyWind: false };
  const scratch = () => {
    const root = mkdtempSync(join(tmpdir(), 'update-live-command-'));
    mkdirSync(join(root, 'src/data'), { recursive: true });
    writeFileSync(join(root, 'src/data/inventory.json'), `${JSON.stringify(inventory, null, 2)}\n`);
    return root;
  };
  const depsFor = (rec: Record<string, Answer>, asked: string[] = []) => ({
    transport: reader(rec, asked),
    sleep: fakeClock().sleep,
    now: () => 0,
    elapsedMs: () => 5,
    loadPage: async () => ({ page, close: async () => {} }),
  });
  const golden = (set: string, name: string) => readFileSync(join(repo, 'test/fixtures/update/fixtures-refresh', set, name), 'utf8');

  it('a health pass prints a line per feed, writes a report with a timing block, and pins nothing', async () => {
    const root = scratch();
    const asked: string[] = [];
    const out = await runLiveCommand({ args: baseArgs, root, registry, deps: depsFor(recording(), asked) });
    expect(out.exitCode).toBe(0);
    expect(asked.length).toBe(13);
    expect(out.lines.filter((l) => /^(weather|openmeteo)-/.test(l)).length).toBe(8);
    const reportLine = out.lines.find((l) => l.startsWith('report: '))?.slice('report: '.length) ?? '';
    const report = JSON.parse(readFileSync(join(root, reportLine), 'utf8'));
    expect(report.kind).toBe('health');
    expect(report.timing).toEqual({ durationMs: 5 });
    expect(report.feeds.map((f: { status: string }) => f.status)).toEqual(Array(8).fill('ok'));
    expect(existsSync(join(root, 'test/fixtures'))).toBe(false);
    expect(existsSync(join(root, 'data/cache/.staging', report.runKey))).toBe(false);
  });

  it('takes a subset of the feeds with --only, and asks only those addresses', async () => {
    const asked: string[] = [];
    const out = await runLiveCommand({ args: { ...baseArgs, only: ['weather-usgs'] }, root: scratch(), registry, deps: depsFor(recording(), asked) });
    expect(asked).toEqual([usgsUrl()]);
    expect(out.exitCode).toBe(0);
  });

  it('prints the plan and asks nothing', async () => {
    const asked: string[] = [];
    const out = await runLiveCommand({ args: { ...baseArgs, plan: true }, root: scratch(), registry, deps: depsFor(recording(), asked) });
    expect(asked).toEqual([]);
    expect(out.lines.filter((l) => l.trim().startsWith('GET ')).length).toBe(13);
  });

  it('exits 3 when Open-Meteo refuses, and 4 when the page would read a feed as an error', async () => {
    const refused = await runLiveCommand({ args: baseArgs, root: scratch(), registry, deps: depsFor(recording({ [modelFieldUrl()]: { status: 429, text: 'Too many requests' } })) });
    expect(refused.exitCode).toBe(3);
    const changed = await runLiveCommand({ args: baseArgs, root: scratch(), registry, deps: depsFor(recording({ [usgsUrl()]: { status: 200, json: { unexpected: true } } })) });
    expect(changed.exitCode).toBe(4);
  });

  it('refuses a missing or malformed instant and a feed that is not live, as usage errors', async () => {
    const root = scratch();
    await expect(runLiveCommand({ args: { ...baseArgs, instant: null }, root, registry, deps: depsFor(recording()) })).rejects.toBeInstanceOf(LiveUsageError);
    await expect(runLiveCommand({ args: { ...baseArgs, instant: '2026-11-30 12:20' }, root, registry, deps: depsFor(recording()) })).rejects.toBeInstanceOf(LiveUsageError);
    await expect(runLiveCommand({ args: { ...baseArgs, only: ['county-lots'] }, root, registry, deps: depsFor(recording()) })).rejects.toThrow(/not a live feed/);
  });

  it('--refresh-fixtures writes the fixtures the old script wrote, into test/fixtures, in one move', async () => {
    const root = scratch();
    const asked: string[] = [];
    const out = await runLiveCommand({ args: { ...baseArgs, refreshFixtures: true }, root, registry, deps: depsFor(syntheticAnswers(inventory) as Record<string, Answer>, asked) });
    expect(out.exitCode).toBe(0);
    expect(asked).toEqual(Object.keys(syntheticAnswers(inventory)));
    const wrong = [
      'nws-stations-page.json',
      'nws-observations.json',
      'nws-observations-wind.json',
      'iem-currents.json',
      'iem-currents-wind.json',
      'ambient-devices.json',
      'ambient-devices-wind.json',
      'coops-air.json',
      'coops-water.json',
      'coops-wind.json',
      'usgs-iv.json',
      'openmeteo-grid.json',
      'openmeteo-grid-wind.json',
      'openmeteo-point.json',
      'openmeteo-point-wind.json',
      'manifest.json',
    ].filter((name) => readFileSync(join(root, 'test/fixtures', name), 'utf8') !== golden('full', name));
    expect(wrong).toEqual([]);
    expect(out.lines.filter((l) => l.startsWith('wrote test/fixtures/')).length).toBe(16);
  });

  it('--refresh-fixtures needs no instant (it reads no feed with the page parser), but refuses a malformed one', async () => {
    const out = await runLiveCommand({ args: { ...baseArgs, instant: null, refreshFixtures: true }, root: scratch(), registry, deps: depsFor(syntheticAnswers(inventory) as Record<string, Answer>) });
    expect(out.exitCode).toBe(0);
    await expect(runLiveCommand({ args: { ...baseArgs, instant: 'noon', refreshFixtures: true }, root: scratch(), registry, deps: depsFor(recording()) })).rejects.toBeInstanceOf(LiveUsageError);
  });

  it('--refresh-fixtures with --only-wind keeps the other fixtures and the date of their capture', async () => {
    const root = scratch();
    mkdirSync(join(root, 'test/fixtures'), { recursive: true });
    writeFileSync(join(root, 'test/fixtures/manifest.json'), golden('full', 'manifest.json'));
    writeFileSync(join(root, 'test/fixtures/usgs-iv.json'), 'kept as it was');
    const out = await runLiveCommand({
      args: { ...baseArgs, date: '2026-12-01', refreshFixtures: true, onlyWind: true },
      root,
      registry,
      deps: depsFor(syntheticAnswers(inventory) as Record<string, Answer>),
    });
    expect(out.exitCode).toBe(0);
    expect(readFileSync(join(root, 'test/fixtures/manifest.json'), 'utf8')).toBe(golden('only-wind', 'manifest.json'));
    expect(readFileSync(join(root, 'test/fixtures/usgs-iv.json'), 'utf8')).toBe('kept as it was');
    expect(readFileSync(join(root, 'test/fixtures/openmeteo-grid-wind.json'), 'utf8')).toBe(golden('only-wind', 'openmeteo-grid-wind.json'));
  });

  it('--refresh-fixtures writes nothing when a feed stops (exit 3) or an answer is unreadable (exit 4)', async () => {
    const stopped = scratch();
    const one = await runLiveCommand({
      args: { ...baseArgs, refreshFixtures: true },
      root: stopped,
      registry,
      deps: depsFor({ ...(syntheticAnswers(inventory) as Record<string, Answer>), [usgsUrl()]: { status: 500, text: 'down' } }),
    });
    expect(one.exitCode).toBe(3);
    expect(existsSync(join(stopped, 'test/fixtures'))).toBe(false);
    const unreadable = scratch();
    const rec = syntheticAnswers(inventory) as Record<string, Answer>;
    rec[usgsUrl()] = { status: 200, json: { value: { timeSeries: [] } } };
    const two = await runLiveCommand({ args: { ...baseArgs, refreshFixtures: true }, root: unreadable, registry, deps: depsFor(rec) });
    expect(two.exitCode).toBe(4);
    expect(two.lines.join('\n')).toMatch(/nothing was written: [\s\S]*usgs-iv\.json/);
    expect(existsSync(join(unreadable, 'test/fixtures'))).toBe(false);
  });

  it('keeps the capture-fixtures usage: a date is required, a missing or impossible one exits 2 before any request', () => {
    const wrapper = (args: string[]) => spawnSync(process.execPath, ['scripts/capture-fixtures.mjs', ...args], { cwd: repo, encoding: 'utf8' });
    const none = wrapper([]);
    expect([none.status, none.stderr]).toEqual([2, 'usage: node scripts/capture-fixtures.mjs --date YYYY-MM-DD [--only-wind]\n']);
    expect(wrapper(['--date', '2026-13-45']).status).toBe(2);
    expect(wrapper(['--date', 'today', '--only-wind']).status).toBe(2);
  });
});
