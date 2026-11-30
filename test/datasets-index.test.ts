import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BLOCK_LABELS, GENERATED_LABELS, HAND_LABELS, addDays, generatedHeads, ignoredBy, joinLine, num, renderDatasetsIndex, serviceAddresses } from '../scripts/lib/datasets-index.mjs';
import { INDEX_PATH, TEMPLATE_PATH, guardedReader, renderFromRoot } from '../scripts/lib/datasets-index-run.mjs';
import { ADDITION_FIELDS, NOTE_FIELDS, REGISTRY_NOTES, RegistryNoteSchema, parseRegistryNotes } from '../scripts/lib/update/registry-notes.mjs';
import { LIVE_LIMITS } from '../scripts/lib/update/registry-live.mjs';
import { loadRegistry } from '../scripts/lib/update/registry.mjs';

// The dataset index docs/datasets.md is generated (issue #58, item datasets-index-from-registry): the facts the registry, the hosts and the manifests own are
// rendered from them, the prose the registry cannot say lives in scripts/lib/update/registry-notes.mjs, and a stale committed file fails here, in `npm test`,
// which the deploy runs. No network.

const root = join(__dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const registry = loadRegistry();
const keys = registry.sources.map((s) => s.key);
const committed = read(INDEX_PATH);
const ignored = ignoredBy(read('.gitignore'));

/** The blocks of the committed index: `{ title, labels: [[label, text]] }`. */
function blocksOf(text: string) {
  const out: { title: string; labels: [string, string][] }[] = [];
  for (const chunk of text.split(/^## /m).slice(1)) {
    const lines = chunk.split('\n');
    const labels: [string, string][] = [];
    for (const l of lines.slice(1)) {
      const m = /^- \*\*([^:]+):\*\* (.*)$/.exec(l);
      if (m !== null) labels.push([m[1]!, m[2]!]);
      else if (labels.length > 0) break; // the run of label lines ends at the first line that is not one
    }
    if (labels.length > 0 && labels[0]![0] === 'Key') out.push({ title: lines[0]!, labels });
  }
  return out;
}

describe('the helpers', () => {
  it('groups digits in threes without a locale', () => {
    expect([num(0), num(999), num(1000), num(69214), num(55038869), num(-1234)]).toEqual(['0', '999', '1,000', '69,214', '55,038,869', '-1,234']);
  });

  it('adds days by calendar arithmetic', () => {
    expect(addDays('2026-11-30', 7)).toBe('2026-12-07');
    expect(addDays('2026-12-30', 180)).toBe('2027-06-28');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(() => addDays('30/11/2026', 1)).toThrow(/YYYY-MM-DD/);
  });

  it('reads a gitignore as exact paths and folder prefixes, skipping comments', () => {
    const is = ignoredBy('# a comment\nnode_modules/\n\ndata/cache/\npublic/property/parcels.json\n');
    expect([is('data/cache/x.json'), is('public/property/parcels.json'), is('public/property/parcels.jsonl'), is('data/raw/x.json'), is('# a comment')]).toEqual([true, true, false, false, false]);
  });

  it('refuses to render a label that has neither a generated head nor an addition', () => {
    expect(joinLine('A head', undefined)).toBe('A head.');
    expect(joinLine('A head', ', and more.')).toBe('A head, and more.');
    expect(() => joinLine('', undefined)).toThrow(/needs an addition/);
  });

  it('strips the query string and the query operation from a service address, once each', () => {
    const county = registry.sources.find((s) => s.key === 'county-lots')!;
    expect(serviceAddresses(county)).toEqual(['https://gis.stlouiscountymn.gov/server2/rest/services/GeneralUse/Open_Data/MapServer/6']);
    const roads = registry.sources.find((s) => s.key === 'roads-rail-tiger')!;
    expect(serviceAddresses(roads).every((a) => !a.includes('?') && !a.endsWith('/query'))).toBe(true);
  });
});

describe('the notes file', () => {
  it('has the six hand-written notes for every registry key, and no other key', () => {
    expect(Object.keys(REGISTRY_NOTES).sort()).toEqual([...keys].sort());
    const missing = keys.filter((k) =>
      NOTE_FIELDS.some((f) => typeof (REGISTRY_NOTES[k] as unknown as Record<string, unknown>)[f] !== 'string' || ((REGISTRY_NOTES[k] as unknown as Record<string, string>)[f] ?? '') === ''),
    );
    expect(missing).toEqual([]);
  });

  it('refuses an unknown key, a missing note, an unknown note and an unknown addition', () => {
    const good = REGISTRY_NOTES[keys[0]!]!;
    expect(() => parseRegistryNotes({ ...Object.fromEntries(keys.map((k) => [k, REGISTRY_NOTES[k]])), 'not-a-source': good }, keys)).toThrow(/not-a-source/);
    expect(() => parseRegistryNotes(Object.fromEntries(keys.slice(1).map((k) => [k, REGISTRY_NOTES[k]])), keys)).toThrow(new RegExp(keys[0]!));
    const { limits: _limits, ...withoutLimits } = good;
    expect(RegistryNoteSchema.safeParse(withoutLimits).success).toBe(false);
    expect(RegistryNoteSchema.safeParse({ ...good, extra: 'x' }).success).toBe(false);
    expect(RegistryNoteSchema.safeParse({ ...good, additions: { nonsense: 'x' } }).success).toBe(false);
    expect(RegistryNoteSchema.safeParse({ ...good, limits: '' }).success).toBe(false);
  });

  it('keeps additions to the generated labels only', () => {
    expect(ADDITION_FIELDS.slice().sort()).toEqual(Object.values(GENERATED_LABELS).slice().sort());
    expect(Object.keys(HAND_LABELS).length + Object.keys(GENERATED_LABELS).length + 1).toBe(BLOCK_LABELS.length);
  });
});

describe('the committed index', () => {
  it('equals what the generator produces (the staleness gate)', () => {
    expect(committed === renderFromRoot(root)).toBe(true);
  });

  it('has one block for every registry key, in registry order, and no other block', () => {
    const blocks = blocksOf(committed);
    expect(blocks.map((b) => b.labels[0]![1])).toEqual(keys);
    // A block keeps its old heading where the notes say so (the registry's own title of four open-space sources reads as a layer label).
    expect(blocks.map((b) => b.title)).toEqual(registry.sources.map((s) => REGISTRY_NOTES[s.key]!.heading ?? s.title));
  });

  it('gives every block all fifteen labels in order', () => {
    const offenders = blocksOf(committed).filter((b) => JSON.stringify(b.labels.map((l) => l[0])) !== JSON.stringify(BLOCK_LABELS));
    expect(offenders.map((b) => b.title)).toEqual([]);
  });

  it('states its block count as the number of registry sources', () => {
    expect(committed).toContain(`${keys.length} blocks in seven groups`);
  });

  it('holds no machine path', () => {
    const offenders = committed.split('\n').filter((l) => /\/Users\/|\/Volumes\/|\/tmp\//.test(l));
    expect(offenders).toEqual([]);
  });

  it('names no party: no e-mail address in the file', () => {
    expect(committed.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g)).toBeNull();
  });

  it('keeps the closing table of raw files in step with the registry: every key, every manifest and every committed output is in it', () => {
    const table = committed.slice(committed.indexOf('# Index of raw files and seams'));
    const missingKeys = keys.filter((k) => !table.includes(`\`${k}\``));
    const missingPaths = registry.sources
      .flatMap((s) => [...(s.manifest ? [s.manifest.path] : []), ...s.outputs.filter((o) => o.store === 'committed').map((o) => o.path)])
      .filter((p) => !table.includes(p.split('/').slice(-1)[0]!));
    expect({ missingKeys, missingPaths }).toEqual({ missingKeys: [], missingPaths: [] });
  });
});

describe('the generator', () => {
  it('reads no git-ignored path, and the same text comes out when every ignored file is absent', () => {
    const reads: string[] = [];
    const text = renderFromRoot(root, { reads });
    expect(reads.length).toBeGreaterThan(20);
    expect(reads.filter((p) => ignored(p))).toEqual([]);
    expect(text).toBe(committed);
  });

  it('throws when asked for a git-ignored path, and reads an absent path as null', () => {
    const readText = guardedReader(root, ignored);
    expect(() => readText('data/cache/parcels-stlouis.ndjson')).toThrow(/ignores/);
    expect(() => readText('public/property/parcels.json')).toThrow(/ignores/);
    expect(readText('data/raw/not-a-file.json')).toBeNull();
    expect(readText('data/raw/parcels-inputs.json')).not.toBeNull();
  });

  it('renders a head from the manifest, the hosts and the graph, not from the old text', () => {
    const ctxPath = (p: string) => readFileSync(join(root, p), 'utf8');
    const manifest = JSON.parse(ctxPath('data/raw/parcels-inputs.json'));
    const text = renderFromRoot(root);
    const block = text.slice(text.indexOf('- **Key:** county-lots'), text.indexOf('- **Key:** rental-licences-city'));
    expect(block).toContain(`${num(manifest.records)} records captured ${manifest.capturedOn}`);
    expect(block).toContain(`sha256 \`${manifest.sha256}\``);
    expect(block).toContain(`due again after ${addDays(manifest.capturedOn, 7)}`);
    expect(block).toContain('at least 1.5 s between requests');
  });

  it('writes the same bytes on a second run and states no clock', () => {
    expect(renderFromRoot(root)).toBe(renderFromRoot(root));
    const src = read('scripts/lib/datasets-index.mjs') + read('scripts/lib/datasets-index-run.mjs');
    expect(src.match(/Date\.now|Math\.random|new Date\(\)|toLocale/g)).toBeNull();
  });

  it('renders a live feed with no manifest from its registry entry (a head from the request, the cadence and the terms)', () => {
    const live = registry.sources.find((s) => s.key === 'openmeteo-grid')!;
    const heads = generatedHeads(live, {
      registry,
      readText: () => null,
      inventory: { capturedOn: '2026-01-01', nws: [], iem: [] },
      graph: { bakes: {}, edges: {}, sourceBakes: {} },
      scripts: {},
      ignored: () => false,
    });
    expect(heads.Count).toBe('143 points per request (`points` of the registry entry)');
    expect(heads.Freshness).toContain('every hour');
    expect(heads.Access).toContain('no key or account');
  });

  it('refuses a template with a registry key in no marker range, and one in two', () => {
    const ctx = {
      registry,
      notes: REGISTRY_NOTES,
      readText: (p: string) => (existsSync(join(root, p)) ? read(p) : null),
      inventory: JSON.parse(read('src/data/inventory.json')),
      graph: { bakes: {}, edges: {}, sourceBakes: {} },
      scripts: {},
      ignored: () => false,
    };
    const first = keys[0]!;
    const last = keys[keys.length - 1]!;
    expect(() => renderDatasetsIndex({ ...ctx, template: `<!-- datasets-index:blocks from=${first} to=${keys[1]!} -->` })).toThrow(/no marker range/);
    expect(() => renderDatasetsIndex({ ...ctx, template: `<!-- datasets-index:blocks from=${first} to=${last} -->\n<!-- datasets-index:blocks from=${first} to=${first} -->` })).toThrow(
      /two marker ranges|ranges/,
    );
  });
});

describe('the command', () => {
  const script = join(root, 'scripts/build-datasets-index.mjs');

  it('exits 0 on the committed file and 1 on a file with one character added', () => {
    const ok = spawnSync('node', [script, '--check'], { cwd: root, encoding: 'utf8' });
    expect(ok.status).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'datasets-index-'));
    try {
      const copy = join(dir, 'datasets.md');
      writeFileSync(copy, `${committed}x`);
      const stale = spawnSync('node', [script, '--check', '--out', copy], { cwd: root, encoding: 'utf8' });
      expect(stale.status).toBe(1);
      expect(stale.stderr).toContain('stale');
      writeFileSync(copy, 'rubbish');
      const written = spawnSync('node', [script, '--out', copy], { cwd: root, encoding: 'utf8' });
      expect(written.status).toBe(0);
      expect(readFileSync(copy, 'utf8')).toBe(committed);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('is wired into package.json as build:datasets and check:datasets', () => {
    const scripts = JSON.parse(read('package.json')).scripts;
    expect(scripts['build:datasets']).toBe('node scripts/build-datasets-index.mjs');
    expect(scripts['check:datasets']).toBe('node scripts/build-datasets-index.mjs --check');
  });

  it('keeps its template where the generator reads it, in a tracked path', () => {
    expect(existsSync(join(root, TEMPLATE_PATH))).toBe(true);
    expect(ignored(TEMPLATE_PATH)).toBe(false);
  });
});

describe('the README source table', () => {
  const readme = read('README.md');
  const rows = readme
    .split('\n')
    .filter((l) => /^\| \[/.test(l))
    .map((l) => l.split('|').map((c) => c.trim()));
  /** `host.example.com` to `example.com`: the registrable domain the README links to is the one the registry's host names. */
  const domain = (host: string) => host.split('.').slice(-2).join('.');

  it('lists exactly the publishers whose hosts the live feeds of the registry read, one row each', () => {
    const live = registry.sources.filter((s) => s.kind === 'browser-live');
    const hosts = [...new Set(live.flatMap((s) => s.hosts))].map((h) => domain(new URL(registry.hosts[h]!.baseUrl).hostname)).sort();
    const linked = rows.map((r) => domain(new URL(/\((https:[^)]+)\)/.exec(r[1]!)![1]!).hostname)).sort();
    expect(linked).toEqual(hosts);
  });

  it('states the Open-Meteo numbers the registry holds', () => {
    const openMeteo = rows.find((r) => r[1]!.includes('Open-Meteo'))![2]!;
    expect(openMeteo).toContain(`${num(LIVE_LIMITS.openMeteo.modelPointCap)} of the provider's ${num(LIVE_LIMITS.openMeteo.dailyPointLimit)} free points`);
    expect(openMeteo).toContain(`${LIVE_LIMITS.openMeteo.outerGrid.cols} by ${LIVE_LIMITS.openMeteo.outerGrid.rows} point grid`);
    expect(openMeteo).toContain(`${LIVE_LIMITS.openMeteo.modelGrid.cols} by ${LIVE_LIMITS.openMeteo.modelGrid.rows} grid`);
  });

  it('states the station counts of the committed inventory', () => {
    const inventory = JSON.parse(read('src/data/inventory.json'));
    const iem = rows.find((r) => r[1]!.includes('Iowa Environmental Mesonet'))![2]!;
    expect(iem).toContain(`of its ${inventory.iem.length} stations`);
  });
});
