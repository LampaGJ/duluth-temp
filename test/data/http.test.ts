import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { HttpError, describeError, fetchJson, fetchOutcome } from '../../src/data/http';

afterEach(() => vi.unstubAllGlobals());
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('describeError', () => {
  it('writes one sentence for each kind of failure', () => {
    expect(describeError(new HttpError(503))).toBe('The server answered HTTP 503.');
    expect(describeError(new DOMException('x', 'TimeoutError'))).toBe('The request timed out after 20 seconds.');
    expect(describeError(new TypeError('Failed to fetch'))).toBe(
      'The request could not be completed (a network error, or the browser blocked it).',
    );
    expect(describeError(new SyntaxError('Unexpected token <'))).toBe('The response was not valid JSON.');
    expect(describeError(new Error('Something broke'))).toBe('Something broke.');
    expect(describeError(new Error('Already ends.'))).toBe('Already ends.');
    expect(describeError('odd')).toBe('The request failed for an unknown reason.');
  });

  it('names the field a schema rejected', () => {
    const r = z.object({ data: z.array(z.string()) }).safeParse({ data: 3 });
    expect(r.success).toBe(false);
    const text = describeError(r.error);
    expect(text).toMatch(/^The response had an unexpected shape \(data: .+\)\.$/);
  });
});

describe('fetchJson', () => {
  it('returns parsed JSON and passes a timeout signal and no headers', async () => {
    const fetchMock = vi.fn(async (_u: string, _i?: RequestInit) => json({ a: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await fetchJson('https://example.invalid/x')).toEqual({ a: 1 });
    const init = fetchMock.mock.calls[0]![1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.headers).toBeUndefined();
  });

  it('throws an HttpError for a non-2xx answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 500)));
    await expect(fetchJson('https://example.invalid/x')).rejects.toMatchObject({ status: 500 });
  });
});

describe('fetchOutcome', () => {
  it('reports ok, missing and failed without throwing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ a: 1 })));
    expect(await fetchOutcome('https://example.invalid/x')).toEqual({ kind: 'ok', json: { a: 1 } });

    vi.stubGlobal('fetch', vi.fn(async () => json({}, 404)));
    expect(await fetchOutcome('https://example.invalid/x')).toEqual({ kind: 'missing' });

    vi.stubGlobal('fetch', vi.fn(async () => json({}, 502)));
    expect(await fetchOutcome('https://example.invalid/x')).toEqual({ kind: 'failed', error: 'The server answered HTTP 502.' });

    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }));
    const failed = await fetchOutcome('https://example.invalid/x');
    expect(failed.kind).toBe('failed');
  });

  it('can read the JSON body of a chosen error status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { message: 'No data.' } }, 400)));
    expect(await fetchOutcome('https://example.invalid/x', { jsonOnStatuses: [400] })).toEqual({
      kind: 'ok',
      json: { error: { message: 'No data.' } },
    });
    expect((await fetchOutcome('https://example.invalid/x')).kind).toBe('failed');
  });
});
