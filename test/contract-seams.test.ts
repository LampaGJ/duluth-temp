import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildContractSeams, SEAM_KINDS, STATUSES } from '../scripts/lib/contract-seams.mjs';

// The data-contract seam map (docs/contract-seams.json and .html) is generated from the source by scripts/build-contract-seams.mjs.
// These tests build it in memory and check it, and the last two are the staleness gate: they fail when a committed file differs from
// what the current source produces. Fix a stale file by running `node scripts/build-contract-seams.mjs`.

const root = join(__dirname, '..');
const built = buildContractSeams(root);
const m = built.manifest;
const COVERED = ['gated', 'derived'];

describe('the seam manifest', () => {
  it('names every one of the nine seam kinds exactly once', () => {
    expect(m.schemaVersion).toBe(3);
    expect(m.seams.map((s) => s.seam)).toEqual([...SEAM_KINDS]);
  });

  it('gives every gated or soft-gate entry a schema, a parse call and a failure branch', () => {
    const needy = m.links.filter((l) => l.status === 'gated' || l.status === 'soft-gate');
    const offenders = needy.filter((l) => !l.schemaName || !l.parseSite || !l.failureBranch).length;
    expect(needy.length).toBeGreaterThan(0);
    expect(offenders).toBe(0);
  });

  it('uses only the allowed status values', () => {
    const bad = m.links.filter((l) => !STATUSES.includes(l.status)).length;
    expect(bad).toBe(0);
  });

  it('cites a line that exists in a file that exists, for every entry', () => {
    const lineCount = new Map<string, number>();
    const linesIn = (path: string): number => {
      if (!lineCount.has(path)) lineCount.set(path, readFileSync(join(root, path), 'utf8').split('\n').length);
      return lineCount.get(path) as number;
    };
    const cites: string[] = [];
    for (const l of m.links) cites.push(l.citation, ...(l.parseSite ? [l.parseSite] : []), ...(l.failureBranch ? [l.failureBranch] : []));
    for (const n of m.nodes) if (n.citation) cites.push(n.citation);
    for (const n of m.nodes) for (const h of n.hazards ?? []) cites.push(h.citation);
    let offenders = 0;
    for (const c of cites) {
      const at = c.lastIndexOf(':');
      const line = Number(c.slice(at + 1));
      if (at < 1 || !Number.isInteger(line) || line < 1 || line > linesIn(c.slice(0, at))) offenders += 1;
    }
    expect(cites.length).toBeGreaterThan(100);
    expect(offenders).toBe(0);
  });

  it('ends every link at a declared node and ranks the gaps densely from 1', () => {
    const ids = new Set(m.nodes.map((n) => n.id));
    const dangling = m.links.filter((l) => !ids.has(l.source) || !ids.has(l.target)).length;
    const ranks = m.rankedGaps.map((g) => g.rank);
    const dense = ranks.every((r, i) => r === i + 1);
    expect(dangling).toBe(0);
    expect(dense).toBe(true);
  });

  it('keeps every manipulation node honest: a replay state of its own and a hazard list', () => {
    const man = m.nodes.filter((n) => n.kind === 'manipulation');
    const offenders = man.filter((n) => !n.replay || !Array.isArray(n.hazards)).length;
    const claimsReproduced = man.filter((n) => n.replay?.status === 'reproduced').length;
    expect(man.length).toBeGreaterThanOrEqual(15);
    expect(offenders).toBe(0);
    expect(claimsReproduced).toBe(0); // no replay was run, so none may be recorded as reproduced
  });
});

describe('the drawing', () => {
  it('lays out only foreign-data seams, from links that are all unobserved and drawn at the epsilon value', () => {
    const flow = new Set(m.sankey.linkIds);
    const wrongSeam = m.links.filter((l) => flow.has(l.id) && (l.seam.startsWith('5-') || l.seam.startsWith('6-'))).length;
    const observed = m.links.filter((l) => flow.has(l.id) && l.volume.observed).length;
    expect(wrongSeam).toBe(0);
    expect(observed).toBe(0);
  });

  it('reconciles the Sankey with the manifest in both directions', () => {
    const known = new Set(m.links.map((l) => l.id));
    const fromSankeyNotManifest = m.sankey.linkIds.filter((id) => !known.has(id)).length;
    const inSankey = new Set(m.sankey.linkIds);
    const excluded = new Set(m.sankey.excludedLinkIds);
    const manifestNotSankey = m.links.filter((l) => !inSankey.has(l.id) && !excluded.has(l.id)).length;
    expect(fromSankeyNotManifest).toBe(0);
    expect(manifestNotSankey).toBe(0);
    expect(m.sankey.linkIds.length + m.sankey.excludedLinkIds.length).toBe(m.links.length);
  });

  it('is self-contained: no external address in a src or href, no hex paint attribute, a dark theme block', () => {
    expect(/(?:src|href)="https?:\/\//.test(built.html)).toBe(false);
    expect(/<script/i.test(built.html)).toBe(false);
    expect(/(?:fill|stroke)="#[0-9a-fA-F]{3,8}"/.test(built.html)).toBe(false);
    expect(built.html.includes('prefers-color-scheme:dark')).toBe(true);
  });

  it('paints gated and soft-gate in different colours in the light and the dark theme', () => {
    const css = /<style>([\s\S]*?)<\/style>/.exec(built.html)?.[1] ?? '';
    const dark = /@media \(prefers-color-scheme:dark\)\{:root\{([^}]*)\}/.exec(css)?.[1] ?? '';
    const light = /:root\{([^}]*)\}/.exec(css)?.[1] ?? '';
    const pick = (block: string, name: string): string => new RegExp(`--${name}:([^;}]+)`).exec(block)?.[1] ?? '';
    expect(pick(light, 'gated')).not.toBe('');
    expect(pick(light, 'gated')).not.toBe(pick(light, 'soft-gate'));
    expect(pick(dark, 'gated')).not.toBe('');
    expect(pick(dark, 'gated')).not.toBe(pick(dark, 'soft-gate'));
  });

  it('opens with the count of entries that are neither gated nor derived, by status', () => {
    const start = built.html.indexOf('class="lead"');
    const lead = built.html.slice(start, built.html.indexOf('</p>', start));
    const nonVerified = m.links.filter((l) => !COVERED.includes(l.status)).length;
    expect(m.rollup.nonGatedNonDerived).toBe(nonVerified);
    expect(lead.includes(`${nonVerified} of ${m.links.length} seam entries are not gated or derived`)).toBe(true);
  });
});

describe('the determinism sweep', () => {
  it('finds every hazard in the control fixture, so a zero on a script means something', () => {
    // read the control rows from the built file rather than restating them here
    const control = (JSON.parse(built.json) as { determinismSweep: { control: { construct: string; matchesInFixture: number }[] } }).determinismSweep.control;
    const blind = control.filter((c) => c.matchesInFixture === 0).length;
    expect(control.length).toBeGreaterThanOrEqual(6);
    expect(blind).toBe(0);
  });
});

describe('machine independence', () => {
  it('records no file from a git-ignored folder as present, so the manifest is the same on every checkout', () => {
    // The capture cache (data/cache/) exists on a machine that ran the buildings capture and never in CI.
    const ignored = readFileSync(join(root, '.gitignore'), 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.endsWith('/'));
    const families = (JSON.parse(built.json) as { templatedFamilies: { instances: { present: boolean; path?: string }[] }[] }).templatedFamilies;
    const offenders = families
      .flatMap((f) => f.instances)
      .filter((i) => i.present && i.path !== undefined && ignored.some((dir) => i.path!.startsWith(dir)));
    expect(offenders).toEqual([]);
  });
});

describe('staleness (regenerate and diff)', () => {
  it('docs/contract-seams.json is what the current source produces', () => {
    const committed = readFileSync(join(root, 'docs', 'contract-seams.json'), 'utf8');
    const same = committed === built.json;
    if (!same) console.error('docs/contract-seams.json is stale: run `node scripts/build-contract-seams.mjs`');
    expect(same).toBe(true);
  });

  it('docs/contract-seams.html is what the current source produces', () => {
    const committed = readFileSync(join(root, 'docs', 'contract-seams.html'), 'utf8');
    const same = committed === built.html;
    if (!same) console.error('docs/contract-seams.html is stale: run `node scripts/build-contract-seams.mjs`');
    expect(same).toBe(true);
  });
});
