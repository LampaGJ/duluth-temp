import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { citySearchBody } from '../scripts/lib/city-records.mjs';
import { searchBody } from '../scripts/lib/rental-roster.mjs';
import { planHash } from '../scripts/lib/update/assemble.mjs';
import { decideFreshness, diskFacts, loadRegistry, buildGraph, readBakeSources } from '../scripts/lib/update/index.mjs';
import { explainLines, lastCapture } from '../scripts/lib/update/operator.mjs';
import { SourceSchema } from '../scripts/lib/update/schema.mjs';
import type { Source } from '../scripts/lib/update/schema.mjs';

// The bulk-route probe of 2026-11-30 (issue #59): every source records what the probe found and what was decided, `--explain` and the dataset index show it,
// and an `adopted` decision is only ever on a source whose request really uses the route. A manifest written under an earlier request plan (the portal's page
// of 500 before the page of 1,000) is still a valid, fresh pin. No network.

const repo = join(__dirname, '..');
const registry = loadRegistry();
const graph = buildGraph(registry, readBakeSources(repo));
const byKey = (key: string): Source => {
  const s = registry.sources.find((x) => x.key === key);
  if (!s) throw new Error(`no source ${key}`);
  return s;
};

const DECISIONS = ['adopted', 'not-adopted', 'none-found', 'not-probed'];

describe('the bulkRoute field', () => {
  it('is declared on every source of the registry (the live feeds too), strict and complete', () => {
    const bad = registry.sources.filter((s) => {
      const b = (s as unknown as { bulkRoute?: Record<string, unknown> }).bulkRoute;
      return (
        b === undefined ||
        !/^\d{4}-\d{2}-\d{2}$/.test(String(b.probedOn)) ||
        typeof b.found !== 'string' ||
        b.found.length < 3 ||
        typeof b.reason !== 'string' ||
        b.reason.length < 3 ||
        !DECISIONS.includes(String(b.decision)) ||
        Object.keys(b).sort().join() !== 'decision,found,probedOn,reason'
      );
    });
    expect(bad.map((s) => s.key)).toEqual([]);
  });

  it('is required by the schema, strict, and checks the date and the decision', () => {
    const base = structuredClone(byKey('county-lots')) as unknown as Record<string, unknown>;
    expect(SourceSchema.safeParse(base).success).toBe(true);
    const without = { ...base };
    delete without.bulkRoute;
    expect(SourceSchema.safeParse(without).success).toBe(false);
    const route = base.bulkRoute as Record<string, unknown>;
    expect(SourceSchema.safeParse({ ...base, bulkRoute: { ...route, extra: 1 } }).success).toBe(false);
    expect(SourceSchema.safeParse({ ...base, bulkRoute: { ...route, probedOn: 'yesterday' } }).success).toBe(false);
    expect(SourceSchema.safeParse({ ...base, bulkRoute: { ...route, decision: 'maybe' } }).success).toBe(false);
    expect(SourceSchema.safeParse({ ...base, bulkRoute: { ...route, reason: '' } }).success).toBe(false);
  });

  it('keeps registry-live.mjs free of imports', () => {
    const text = readFileSync(join(repo, 'scripts/lib/update/registry-live.mjs'), 'utf8');
    expect(text.split('\n').filter((l) => /^\s*import\s/.test(l))).toEqual([]);
  });

  it('says not-probed, with the date the registry was read, for a source the probe did not query', () => {
    const notProbed = registry.sources.filter((s) => s.bulkRoute.decision === 'not-probed');
    expect(notProbed.length).toBeGreaterThan(0);
    expect(notProbed.filter((s) => s.bulkRoute.probedOn !== '2026-11-30').map((s) => s.key)).toEqual([]);
    for (const key of ['property-table-derived', 'paper-lanes-derived', 'districts-authored-v3', 'canopy-lidar', 'imagery-naip']) expect(byKey(key).bulkRoute.decision).toBe('not-probed');
  });
});

/** For each source that can adopt a route: does its request really use it? (A decision of `adopted` is true exactly when this says so.) */
const USES_ROUTE: Record<string, (s: Source) => boolean> = {
  'rental-licences-city': (s) => s.request.kind === 'counted-paged' && s.request.pageSize === 1000 && searchBody({ LicenseCriteria: {} }, 1).PageSize === 1000,
  'inspections-city': (s) => s.request.kind === 'keyword-fanout' && s.request.pageSize === 1000 && citySearchBody({ InspectionCriteria: {} }, 'inspections', 'x', 1).PageSize === 1000,
  'demolition-permits-city': (s) => s.request.kind === 'keyword-fanout' && s.request.pageSize === 1000 && citySearchBody({ PermitCriteria: {} }, 'permits', 'x', 1).PageSize === 1000,
  'station-inventory': (s) => {
    if (s.request.kind !== 'paged') return false;
    const iem = s.request.queries.filter((q) => q.url.includes('mesonet.agron.iastate.edu'));
    return iem.length > 0 && iem.every((q) => q.params.some(([k]) => k === 'state') && !q.params.some(([k]) => k === 'network'));
  },
};

describe('an adopted bulk route', () => {
  it('is on a source whose request really uses it, and a source that uses it says adopted', () => {
    const adopted = registry.sources.filter((s) => s.bulkRoute.decision === 'adopted').map((s) => s.key);
    expect(adopted.filter((k) => USES_ROUTE[k] === undefined)).toEqual([]);
    expect(Object.keys(USES_ROUTE).filter((k) => USES_ROUTE[k]?.(byKey(k)) !== adopted.includes(k))).toEqual([]);
  });

  it('is adopted on all three portal sources (a page of 1,000), unless a real run refused it', () => {
    for (const key of ['rental-licences-city', 'inspections-city', 'demolition-permits-city']) {
      const s = byKey(key);
      expect(`${key} ${s.bulkRoute.decision}`).toBe(`${key} ${USES_ROUTE[key]?.(s) ? 'adopted' : 'not-adopted'}`);
    }
  });
});

describe('--explain', () => {
  it('prints a bulk route line for every source: the date, the decision, what was found and why', () => {
    const bad = registry.sources.filter((s) => {
      const lines = explainLines({ registry, graph, source: s, decision: null, last: null, date: null });
      const line = lines.find((l) => l.startsWith('bulk route: '));
      return line === undefined || !line.includes(s.bulkRoute.probedOn) || !line.includes(s.bulkRoute.decision) || !line.includes(s.bulkRoute.found) || !line.includes(s.bulkRoute.reason);
    });
    expect(bad.map((s) => s.key)).toEqual([]);
  });
});

describe('the dataset index', () => {
  it('shows the bulk route in the generated head of the Access label of every block, and still has fifteen labels', () => {
    const text = readFileSync(join(repo, 'docs/datasets.md'), 'utf8');
    const blocks = text.split(/\n(?=## )/).filter((b) => /^- \*\*Key:\*\*|\n- \*\*Key:\*\*/.test(b) || b.includes('**Access:**'));
    const accessLines = text.split('\n').filter((l) => l.includes('**Access:**'));
    expect(accessLines.length).toBe(registry.sources.length);
    expect(accessLines.filter((l) => !l.includes('bulk route probed ')).length).toBe(0);
    expect(blocks.length).toBeGreaterThan(0);
    for (const s of registry.sources.slice(0, 3)) expect(text).toContain(s.bulkRoute.found);
  });
});

describe('a manifest written under an earlier request plan', () => {
  const portal = (key: string, planSha256: string) =>
    JSON.stringify({
      format: 'duluth-updater-inputs',
      version: 1,
      source: key,
      planSha256,
      requestsSha256: 'b'.repeat(64),
      capturedOn: '2026-11-29',
      file: byKey(key).outputs[0]?.path,
      batches: 17,
      records: 7000,
      bytes: 1234,
      sha256: 'c'.repeat(64),
      code: { planner: 'd'.repeat(64), schema: 'e'.repeat(64), assembler: 'f'.repeat(64) },
      credit: 'Example City',
    });

  // The plan the manifest was written under: the same request, at the page of 500 the registry had before the portal's page of 1,000.
  const oldPlanHash = (key: string) => {
    const s = byKey(key);
    return planHash({ ...s, request: { ...s.request, pageSize: 500 } } as Source);
  };

  for (const key of ['rental-licences-city', 'inspections-city', 'demolition-permits-city']) {
    it(`is still read, and the ${key} pin stays fresh inside its 7 days (no forced fetch, no failure)`, () => {
      const s = byKey(key);
      expect(oldPlanHash(key)).not.toBe(planHash(s));
      const text = portal(key, oldPlanHash(key));
      const facts = diskFacts(registry, { readText: (p) => (p === s.manifest?.path ? text : null), exists: () => true });
      expect(facts.capturedOn[key]).toBe('2026-11-29');
      const decision = decideFreshness(registry, facts, '2026-12-05').find((d) => d.key === key);
      expect(decision).toMatchObject({ state: 'fresh', due: false, reason: null, freshUntil: '2026-12-06' });
      const expired = decideFreshness(registry, facts, '2026-12-07').find((d) => d.key === key);
      expect(expired).toMatchObject({ state: 'due', due: true, reason: 'expired' });
    });

    it(`says in --explain that the ${key} pin was captured under an earlier request plan, and says nothing of it for a pin of the current plan`, () => {
      const s = byKey(key);
      const read = (text: string) => explainLines({ registry, graph, source: s, decision: null, last: lastCapture(s, () => text, registry), date: '2026-12-05' }).join('\n');
      expect(read(portal(key, oldPlanHash(key)))).toContain('captured under an earlier request plan');
      expect(read(portal(key, planHash(s)))).not.toContain('earlier request plan');
    });
  }
});
