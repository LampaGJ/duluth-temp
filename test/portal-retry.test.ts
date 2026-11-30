import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_ATTEMPTS, RETRY_WAIT_MS, TRANSIENT_STATUSES } from '../scripts/lib/portal-retry.mjs';
import { createEngine, fakeClock, nodeStagingIo, type EngineTransport } from '../scripts/lib/update/engine.mjs';
import { loadRegistry, parseRegistry, registryValue, type Source } from '../scripts/lib/update/index.mjs';

// The city portal's answer policy is the host entry `duluth-portal` of scripts/lib/update/hosts.mjs, applied by the fetch engine (scripts/lib/update/engine.mjs).
// The old `afterAnswer` function of scripts/lib/portal-retry.mjs, which the capture scripts called before the migration, is gone: these tests drive the
// engine with the portal's real host rules and a synthetic one-request source, so the policy is proved where it runs. No network.

const root = join(__dirname, '..');
const portal = loadRegistry().hosts['duluth-portal'];

/** The real portal host rules under a synthetic address, and one one-request source on it. */
function portalRegistry() {
  const value = registryValue();
  if (portal === undefined) throw new Error('the registry has no duluth-portal host');
  value.hosts['portal-test'] = { ...structuredClone(portal), baseUrl: 'https://portal.example.test' };
  const base = (value.sources as Source[]).find((s) => s.key === 'roads-rail-tiger') as Source;
  value.sources.push({
    ...structuredClone(base),
    key: 'portal-one-test',
    hosts: ['portal-test'],
    budget: 10,
    request: { kind: 'document', requests: [{ method: 'GET', url: 'https://portal.example.test/search', body: null }] },
  });
  const registry = parseRegistry(value);
  return { registry, source: registry.sources.find((s) => s.key === 'portal-one-test') as Source };
}

/** Run the one request against answers that come in order (the last repeats); returns what the engine did. */
async function ask(statuses: number[]) {
  const { registry, source } = portalRegistry();
  const clock = fakeClock({ requestCostMs: 0 });
  let calls = 0;
  const transport: EngineTransport = async () => {
    const status = statuses[Math.min(calls++, statuses.length - 1)] ?? 200;
    return { status, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode(status === 200 ? '{"Result":{"EntityResults":[]}}' : 'no') };
  };
  const engine = createEngine({ registry, transport, sleep: clock.sleep, now: clock.now, io: nodeStagingIo(mkdtempSync(join(tmpdir(), 'portal-retry-'))), runKey: 'run-portal', maxRequests: 50 });
  const result = await engine.fetchSource(source);
  return { status: result.status, stop: result.stop?.code ?? null, requests: result.requests, waits: clock.waits.map((w) => w.ms) };
}

describe('the city portal answer policy, as the engine applies it', () => {
  it('accepts a 200 on the first try, without a wait', async () => {
    expect(await ask([200])).toEqual({ status: 'complete', stop: null, requests: 1, waits: [] });
  });

  it('never asks again after a refusal', async () => {
    expect(await ask([403])).toMatchObject({ status: 'stopped', stop: 'refused', requests: 1, waits: [] });
    expect(await ask([429])).toMatchObject({ status: 'stopped', stop: 'refused', requests: 1, waits: [] });
    expect(TRANSIENT_STATUSES).not.toContain(403);
    expect(TRANSIENT_STATUSES).not.toContain(429);
  });

  it('asks once more after a passing failure, then stops', async () => {
    expect(await ask([401, 200])).toEqual({ status: 'complete', stop: null, requests: 2, waits: [RETRY_WAIT_MS] });
    const wrong: string[] = [];
    for (const status of TRANSIENT_STATUSES) {
      const twice = await ask([status]);
      if (twice.stop !== 'retries-exhausted' || twice.requests !== MAX_ATTEMPTS || twice.waits.length !== 1) wrong.push(`${status}: ${JSON.stringify(twice)}`);
    }
    expect(wrong).toEqual([]);
    expect(MAX_ATTEMPTS).toBe(2);
  });

  it('stops at once on a status it does not know', async () => {
    expect(await ask([404])).toMatchObject({ status: 'stopped', stop: 'status', requests: 1, waits: [] });
    expect(await ask([418])).toMatchObject({ status: 'stopped', stop: 'status', requests: 1, waits: [] });
  });

  it('waits a fixed time, with no random part', () => {
    expect(RETRY_WAIT_MS).toBe(30_000);
    const source = readFileSync(join(root, 'scripts', 'lib', 'portal-retry.mjs'), 'utf8');
    expect(source).not.toMatch(/Math\.random|Date\.now/);
  });

  it('is the policy of the duluth-portal host entry the three portal captures go through (they keep no retry rule of their own)', () => {
    expect([portal?.transientStatuses, portal?.retry]).toEqual([TRANSIENT_STATUSES, { attempts: MAX_ATTEMPTS, waitMs: RETRY_WAIT_MS }]);
    for (const file of [
      'scripts/capture-rental-licences.mjs',
      'scripts/capture-inspections.mjs',
      'scripts/capture-demolition-permits.mjs',
      'scripts/lib/city-capture.mjs',
      'scripts/lib/portal-retry.mjs',
    ])
      expect(readFileSync(join(root, file), 'utf8'), file).not.toMatch(/afterAnswer/);
  });
});
