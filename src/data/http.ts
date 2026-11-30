// The only place the data layer talks to the network. Browser code: plain `fetch`, a 20 second
// timeout, and no custom headers (a browser forbids setting `User-Agent`).
import { ZodError } from 'zod';
import { LIVE_CONFIG } from './liveConfig.generated';

/** The one timeout of every live request (20 seconds), read from the generated module compiled from the source registry (scripts/lib/update/registry-live.mjs). */
export const REQUEST_TIMEOUT_MS = LIVE_CONFIG.requestTimeoutMs;

/** The server answered, but not with a 2xx status. */
export class HttpError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`The server answered HTTP ${status}.`);
    this.name = 'HttpError';
    this.status = status;
  }
}

/** What one request came to. A failed request is a value, so one bad station cannot throw away its neighbours. */
export type Outcome =
  | { kind: 'ok'; json: unknown }
  | { kind: 'missing' } // HTTP 404: the service has nothing for this id
  | { kind: 'failed'; error: string };

/** GET a URL and return its JSON body. Throws on a network error, a timeout, a non-2xx status or a non-JSON body. */
export async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!res.ok) throw new HttpError(res.status);
  return res.json();
}

/**
 * GET a URL and report what happened as an Outcome; never throws.
 * `jsonOnStatuses` lists error statuses whose JSON body is still wanted (CO-OPS sends its
 * error envelope with HTTP 400).
 */
export async function fetchOutcome(url: string, opts: { jsonOnStatuses?: readonly number[] } = {}): Promise<Outcome> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const wanted = opts.jsonOnStatuses?.includes(res.status) ?? false;
    if (res.status === 404 && !wanted) return { kind: 'missing' };
    if (!res.ok && !wanted) throw new HttpError(res.status);
    return { kind: 'ok', json: await res.json() };
  } catch (e) {
    return { kind: 'failed', error: describeError(e) };
  }
}

/** One plain sentence for any failure, for `SourceReport.error`. */
export function describeError(e: unknown): string {
  if (e instanceof HttpError) return e.message;
  if (typeof DOMException !== 'undefined' && e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
    return `The request timed out after ${REQUEST_TIMEOUT_MS / 1000} seconds.`;
  }
  if (e instanceof ZodError) {
    const issue = e.issues[0];
    const where = issue && issue.path.length > 0 ? issue.path.join('.') : 'response';
    const what = issue ? issue.message.replace(/\.$/, '') : 'invalid';
    return `The response had an unexpected shape (${where}: ${what}).`;
  }
  if (e instanceof SyntaxError) return 'The response was not valid JSON.';
  if (e instanceof TypeError) return 'The request could not be completed (a network error, or the browser blocked it).';
  if (e instanceof Error && e.message.trim() !== '') return sentence(e.message.trim());
  return 'The request failed for an unknown reason.';
}

/** Make sure a message ends with a full stop. */
export function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** Run `fn` over `items`, at most `limit` at a time, and return the results in input order. */
export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
