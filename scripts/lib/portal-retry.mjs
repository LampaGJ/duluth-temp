// The city portal's answer policy, as numbers: the `duluth-portal` host of scripts/lib/update/hosts.mjs reads them and the fetch engine
// (scripts/lib/update/engine.mjs) applies them to every portal source, so no capture script keeps a retry rule of its own. Pure: no clock, no network.
//
// A refusal (403, 429) is never asked again. A status the portal can give for a moment and then recover from (it answered 401 to the
// last page of a 16-page roster read on 2026-11-30, after 15 good pages) is asked once more after a fixed wait, then the source stops.

/** Statuses asked once more. 403 and 429 are refusals and are never in this list. */
export const TRANSIENT_STATUSES = [401, 408, 500, 502, 503, 504];
/** The fixed wait before the one repeat. No jitter: the schedule is the same on every run. */
export const RETRY_WAIT_MS = 30_000;
/** One first try and at most one repeat per request. */
export const MAX_ATTEMPTS = 2;
