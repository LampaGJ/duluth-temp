import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { afterAnswer, MAX_ATTEMPTS, RETRY_WAIT_MS, TRANSIENT_STATUSES } from '../scripts/lib/portal-retry.mjs';
import { loadRegistry } from '../scripts/lib/update/index.mjs';

const root = join(__dirname, '..');

describe('the city portal answer policy', () => {
  it('accepts a 200 on any attempt', () => {
    expect(afterAnswer(200, 1)).toBe('ok');
    expect(afterAnswer(200, 2)).toBe('ok');
  });

  it('never asks again after a refusal', () => {
    expect(afterAnswer(403, 1)).toBe('stop');
    expect(afterAnswer(429, 1)).toBe('stop');
    expect(TRANSIENT_STATUSES).not.toContain(403);
    expect(TRANSIENT_STATUSES).not.toContain(429);
  });

  it('asks once more after a passing failure, then stops', () => {
    let wrong = 0;
    for (const status of TRANSIENT_STATUSES) {
      if (afterAnswer(status, 1) !== 'retry') wrong++;
      if (afterAnswer(status, MAX_ATTEMPTS) !== 'stop') wrong++;
    }
    expect(wrong).toBe(0);
    expect(afterAnswer(401, 1)).toBe('retry');
    expect(MAX_ATTEMPTS).toBe(2);
  });

  it('stops at once on a status it does not know', () => {
    expect(afterAnswer(404, 1)).toBe('stop');
    expect(afterAnswer(418, 1)).toBe('stop');
  });

  it('waits a fixed time, with no random part', () => {
    expect(RETRY_WAIT_MS).toBe(30_000);
    const source = readFileSync(join(root, 'scripts', 'lib', 'portal-retry.mjs'), 'utf8');
    expect(source).not.toMatch(/Math\.random|Date\.now/);
  });

  it('is the policy of the duluth-portal host entry the three portal captures go through (they keep no retry rule of their own)', () => {
    const portal = loadRegistry().hosts['duluth-portal'];
    expect([portal?.transientStatuses, portal?.retry]).toEqual([TRANSIENT_STATUSES, { attempts: MAX_ATTEMPTS, waitMs: RETRY_WAIT_MS }]);
    for (const file of ['scripts/capture-rental-licences.mjs', 'scripts/capture-inspections.mjs', 'scripts/capture-demolition-permits.mjs', 'scripts/lib/city-capture.mjs'])
      expect(readFileSync(join(root, file), 'utf8'), file).not.toMatch(/afterAnswer\(/);
  });
});
