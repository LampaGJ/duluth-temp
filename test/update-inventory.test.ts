import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diffInventory } from '../scripts/lib/inventory-diff.mjs';
import { IEM_NETWORKS, buildInventory, finishInventory, iemNetworkUrl, inventoryText, nwsStationsUrl } from '../scripts/lib/inventory-capture.mjs';
import { codeHashes } from '../scripts/lib/update/assemble.mjs';
import { createEngine, fakeClock, nodeStagingIo, type EngineTransport } from '../scripts/lib/update/engine.mjs';
import { loadRegistry, sourceByKey } from '../scripts/lib/update/index.mjs';
import { updateViaEngine } from '../scripts/lib/update/run.mjs';

// The station inventory is a weekly source of the updater (issue #58, item now-data-through-registry). The engine path must write the bytes
// scripts/capture-inventory.mjs wrote, the guard of the registry must refuse what .github/workflows/inventory.yml refused, and the workflow's own
// commands must still work with the capture script as a wrapper. Answers are SYNTHETIC, made from the committed inventory plus decoys. No network.

const repo = join(__dirname, '..');
const registry = loadRegistry();
const source = sourceByKey(registry, 'station-inventory');
const committedText = readFileSync(join(repo, 'src/data/inventory.json'), 'utf8');
type Inventory = {
  capturedOn: string;
  bounds: unknown;
  iemBounds: unknown;
  nws: { id: string; name: string; lat: number; lon: number; elevM: number | null; provider: string }[];
  iem: { id: string; network: string; name: string; lat: number; lon: number }[];
};
const committed = JSON.parse(committedText) as Inventory;

/** The answers a publisher gives for the committed inventory: raw features and rows with extra attributes, decoys the capture must drop, and two NWS pages. */
function answers(inv: Inventory, over: { dropNetwork?: string; nwsKeep?: number } = {}) {
  const nwsStations = inv.nws.slice(0, Math.round(inv.nws.length * (over.nwsKeep ?? 1)));
  const feature = (id: string, name: string, lon: number, lat: number, elevation: number | null, provider: string | null) => ({
    id: `https://api.weather.gov/stations/${id}`,
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lon, lat] },
    properties: {
      '@id': `https://api.weather.gov/stations/${id}`,
      stationIdentifier: id,
      name,
      timeZone: 'America/Chicago',
      // A buoy reports 1.037e+38 for an elevation it does not have: the capture keeps null.
      elevation: { unitCode: 'wmoUnit:m', value: elevation ?? 1.037e38 },
      ...(provider === null ? {} : { provider }),
    },
  });
  const real = nwsStations.map((s) => feature(s.id, s.name, s.lon, s.lat, s.elevM, s.provider === '' ? null : s.provider));
  const half = Math.ceil(real.length / 2);
  const decoys = [feature('FAR1', 'Outside the map', -95, 45, 100, 'X'), feature('FAR2', 'Outside the map too', -90, 48, 100, 'X')];
  const pages = [
    { features: real.slice(0, half), pagination: { next: `${nwsStationsUrl(500)}&cursor=2` } },
    { features: [...real.slice(half), ...decoys], pagination: {} },
  ];
  const row = (s: { id: string; network: string; name: string; lat: number; lon: number }, tmpf: number | null) => ({
    station: s.id,
    name: s.name,
    network: s.network,
    lat: s.lat,
    lon: s.lon,
    utc_valid: '2026-11-29T12:00:00Z',
    tmpf,
    max_tmpf: 30,
  });
  const inner = (s: { lat: number; lon: number }) => s.lon >= -92.45 && s.lon <= -91.85 && s.lat >= 46.6 && s.lat <= 46.95;
  const iemFor = (network: string) => {
    if (network === over.dropNetwork) return { data: [] };
    const own = inv.iem.filter((s) => s.network === network).map((s) => row(s, inner(s) ? null : 20));
    // Decoys: outside the outer box; inside it but with no air temperature; inside the box beyond the corner disc.
    const decoys = [
      row({ id: 'FARX', network, name: 'Far away', lat: 44, lon: -95 }, 20),
      row({ id: 'NOTMP', network, name: 'No temperature', lat: 46.3, lon: -92.9 }, null),
      row({ id: 'CORNR', network, name: 'Corner of the box', lat: 47.38, lon: -93.04 }, 20),
    ];
    return { data: [...own, ...decoys] };
  };
  const byUrl: Record<string, unknown> = { [nwsStationsUrl(500)]: pages[0], [`${nwsStationsUrl(500)}&cursor=2`]: pages[1] };
  for (const n of IEM_NETWORKS) byUrl[iemNetworkUrl(n)] = iemFor(n);
  return { byUrl, pages, iem: Object.fromEntries(IEM_NETWORKS.map((n) => [n, iemFor(n)])) };
}

const enc = (s: string) => new TextEncoder().encode(s);
const noHeaders: Record<string, string> = {};
const readerOf =
  (byUrl: Record<string, unknown>, asked: string[] = []): EngineTransport =>
  async (req) => {
    asked.push(req.url);
    const body = byUrl[req.url];
    if (body === undefined) return { status: 404, headers: noHeaders, body: enc('no recording') };
    return { status: 200, headers: { 'content-type': 'application/json' }, body: enc(JSON.stringify(body)) };
  };

/** A scratch root holding the committed inventory, and one engine run of the real registry entry against recorded answers. */
async function run(byUrl: Record<string, unknown>, date: string, { previous = committedText }: { previous?: string | null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'update-inventory-'));
  mkdirSync(join(root, 'src/data'), { recursive: true });
  if (previous !== null) writeFileSync(join(root, 'src/data/inventory.json'), previous);
  const runKey = `${date}-inventory`;
  const io = nodeStagingIo(join(root, 'data/cache/.staging'));
  const clock = fakeClock();
  const asked: string[] = [];
  const engine = createEngine({ registry, transport: readerOf(byUrl, asked), sleep: clock.sleep, now: clock.now, io, runKey, maxRequests: 30 });
  const readText = (p: string) => (existsSync(join(repo, p)) ? readFileSync(join(repo, p), 'utf8') : null);
  const out = await updateViaEngine({ engine, source, io, runKey, date, recordSchema: null, finish: finishInventory, code: codeHashes(source, readText), root });
  return { out, root, asked, text: existsSync(join(root, 'src/data/inventory.json')) ? readFileSync(join(root, 'src/data/inventory.json'), 'utf8') : null };
}

describe('the registry entry', () => {
  it('is fetched through the engine, with the assembly that writes the inventory file whole and the guard of inventory-diff', () => {
    expect(source.viaUpdater).toBe(true);
    expect(source.assembly?.finish).toEqual({ name: 'finishInventory', path: 'scripts/lib/inventory-capture.mjs' });
    expect(source.outputs.map((o) => o.path)).toEqual(['src/data/inventory.json']);
    expect(source.manifest?.path).toBe('src/data/inventory.json');
    expect(source.guard?.maxLossShare).toBe(0.2);
  });

  it('asks the addresses the capture script asked: the station list pages, then each IEM network once', () => {
    if (source.request.kind !== 'paged') throw new Error('paged');
    const [first, ...rest] = source.request.queries;
    expect(first?.url + '?' + first?.params.map(([k, v]) => `${k}=${v}`).join('&')).toBe(nwsStationsUrl(500));
    expect(rest.map((q) => `${q.url}?${q.params.map(([k, v]) => `${k}=${v}`).join('&')}`)).toEqual(IEM_NETWORKS.map(iemNetworkUrl));
  });
});

describe('the engine path writes the bytes the capture script wrote', () => {
  it('reproduces the committed src/data/inventory.json byte for byte from answers made out of it, and writes no separate manifest', async () => {
    const { byUrl } = answers(committed);
    const { out, root, asked, text } = await run(byUrl, committed.capturedOn);
    expect(out.error).toBeNull();
    expect(out.outcome).toBe('unchanged');
    expect(text).toBe(committedText);
    expect(asked.length).toBe(2 + IEM_NETWORKS.length);
    expect(readdirSync(join(root, 'src/data'))).toEqual(['inventory.json']);
  });

  it('on a later date changes only the capturedOn line', async () => {
    const { byUrl } = answers(committed);
    const { out, text } = await run(byUrl, '2026-12-06');
    expect(out.outcome).toBe('pinned');
    expect(text).toBe(committedText.replace(`"capturedOn": "${committed.capturedOn}"`, '"capturedOn": "2026-12-06"'));
  });

  it("equals the capture functions' own parse and assembly over the same answers", async () => {
    const a = answers(committed);
    const direct = inventoryText(buildInventory({ capturedOn: '2026-12-06', nwsPages: a.pages, iemEnvelopes: a.iem }));
    const { text } = await run(a.byUrl, '2026-12-06');
    expect(text).toBe(direct);
  });

  it('is the same on a second run: the pinned bytes hash alike', async () => {
    const { byUrl } = answers(committed);
    const one = await run(byUrl, '2026-12-06');
    const two = await run(byUrl, '2026-12-06');
    expect(one.out.sha256).toBe(two.out.sha256);
    expect(one.text).toBe(two.text);
  });

  it('writes a first capture when no inventory exists yet', async () => {
    const { byUrl } = answers(committed);
    const { out, text } = await run(byUrl, committed.capturedOn, { previous: null });
    expect(out.outcome).toBe('pinned');
    expect(text).toBe(committedText);
  });
});

describe('the guard of the registry refuses what the workflow guard refused', () => {
  it('refuses a capture that loses a whole IEM network, and leaves the previous file untouched', async () => {
    const { byUrl } = answers(committed, { dropNetwork: 'MN_COOP' });
    const { out, text } = await run(byUrl, '2026-12-06');
    expect(out.outcome).toBe('refused');
    expect(out.error).toMatch(/IEM network MN_COOP dropped to zero/);
    expect(text).toBe(committedText);
  });

  it('refuses a capture that loses more than 20 percent of the NWS stations, with the verdict of scripts/lib/inventory-diff.mjs', async () => {
    const a = answers(committed, { nwsKeep: 0.6 });
    const { out, text } = await run(a.byUrl, '2026-12-06');
    expect(out.outcome).toBe('refused');
    expect(text).toBe(committedText);
    const next = JSON.parse(JSON.stringify(committed)) as Inventory;
    next.nws = next.nws.slice(0, Math.round(next.nws.length * 0.6));
    const verdict = diffInventory(committed, next).verdict;
    expect(verdict.accept).toBe(false);
    for (const reason of verdict.reasons) expect(out.error).toContain(reason.replace(/^NWS /, 'NWS '));
  });

  it('accepts a loss of 10 percent', async () => {
    const { out } = await run(answers(committed, { nwsKeep: 0.9 }).byUrl, '2026-12-06');
    expect(out.outcome).toBe('pinned');
  });

  it('stops with an empty station list, naming the source, and writes nothing', async () => {
    const a = answers(committed);
    a.byUrl[nwsStationsUrl(500)] = { features: [], pagination: {} };
    const { out, text } = await run(a.byUrl, '2026-12-06');
    expect(out.outcome).toBe('invalid');
    expect(out.error).toMatch(/station-inventory[\s\S]*empty inventory/);
    expect(text).toBe(committedText);
  });

  it('stops with an answer of another shape, naming the problem', async () => {
    const a = answers(committed);
    a.byUrl[iemNetworkUrl('MN_ASOS')] = { rows: [] };
    const { out, text } = await run(a.byUrl, '2026-12-06');
    expect(out.outcome).toBe('invalid');
    expect(out.error).toMatch(/station-inventory/);
    expect(text).toBe(committedText);
  });
});

describe('the capture script and the workflow', () => {
  const workflow = readFileSync(join(repo, '.github/workflows/inventory.yml'), 'utf8');
  const commands = [...workflow.matchAll(/node (scripts\/[a-z-]+\.mjs)([^\n>]*)/g)].map((m) => ({ script: m[1] as string, args: (m[2] ?? '').trim() }));

  it('runs commands whose scripts exist, with the arguments the scripts take', () => {
    expect(commands.map((c) => c.script)).toEqual(['scripts/capture-inventory.mjs', 'scripts/check-inventory-change.mjs']);
    for (const c of commands) expect(existsSync(join(repo, c.script))).toBe(true);
    expect(commands[0]?.args).toBe('--date "$(date -u +%F)"');
    expect(commands[1]?.args).toBe('"$RUNNER_TEMP/inventory-old.json" src/data/inventory.json');
  });

  it('keeps the capture script usage: a date is required, and a missing or malformed one exits 2 before any request', () => {
    const run = (args: string[]) => spawnSync(process.execPath, ['scripts/capture-inventory.mjs', ...args], { cwd: repo, encoding: 'utf8' });
    const none = run([]);
    expect([none.status, none.stderr]).toEqual([2, 'usage: node scripts/capture-inventory.mjs --date YYYY-MM-DD\n']);
    expect(run(['--date', '2026-13-45']).status).toBe(2);
    expect(run(['--date', 'today']).status).toBe(2);
  });

  it('still takes both boxes from the contract and reads no clock', () => {
    const script = readFileSync(join(repo, 'scripts/capture-inventory.mjs'), 'utf8');
    expect(script).toMatch(/import \{[^}]*MAP_BOUNDS[^}]*OUTER_BOUNDS[^}]*\} from '\.\.\/src\/contract\.ts'/);
    expect(script).not.toMatch(/Date\.now|new Date\(\)|Math\.random/);
  });

  it('the check script still takes two inventory files and exits 0 for a change the guard accepts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'inventory-check-'));
    writeFileSync(join(dir, 'old.json'), committedText);
    writeFileSync(join(dir, 'new.json'), committedText.replace(`"capturedOn": "${committed.capturedOn}"`, '"capturedOn": "2026-12-06"'));
    const r = spawnSync(process.execPath, ['scripts/check-inventory-change.mjs', join(dir, 'old.json'), join(dir, 'new.json')], { cwd: repo, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout.split('\n')[0]).toMatch(/^counts: NWS \+0 -0/);
  });
});
