// The city portal's answer policy, shared by its captures (scripts/capture-rental-licences.mjs and scripts/lib/city-capture.mjs).
// Pure: no clock, no network. The caller does the waiting.
//
// A refusal (403, 429) is never asked again. A status the portal can give for a moment and then recover from (it answered 401 to the
// last page of a 16-page roster read on 2026-11-30, after 15 good pages) is asked once more after a fixed wait, then the capture stops.

/** Statuses asked once more. 403 and 429 are refusals and are never in this list. */
export const TRANSIENT_STATUSES = [401, 408, 500, 502, 503, 504];
/** The fixed wait before the one repeat. No jitter: the schedule is the same on every run. */
export const RETRY_WAIT_MS = 30_000;
/** One first try and at most one repeat per request. */
export const MAX_ATTEMPTS = 2;

/**
 * What to do after an answer with `status` on attempt number `attempt` (1 is the first try): `'ok'`, `'retry'` or `'stop'`.
 */
export function afterAnswer(status, attempt) {
  if (status === 200) return 'ok';
  if (status === 403 || status === 429) return 'stop';
  if (TRANSIENT_STATUSES.includes(status) && attempt < MAX_ATTEMPTS) return 'retry';
  return 'stop';
}
