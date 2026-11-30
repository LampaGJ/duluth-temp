// @pocTriage: not a throwaway. The property cache interval in a file that imports nothing. scripts/lib/cache-policy.mjs re-exports it as its own
// first import, so scripts/lib/update/registry.mjs (which imports it from cache-policy and reads it while it loads) finds it set even when cache-policy
// is the file that started loading the registry. Read it through cache-policy.mjs; this file exists only for that load order.

/**
 * How many days a cached copy of the public property records is kept before it is fetched again from its source.
 *
 * A courtesy interval: fresh enough that the records are still right, slow enough that this project does not lean on the publishers' servers.
 * Change it here and nowhere else; the refresh command, the sidecar and the page all read this value (through scripts/lib/cache-policy.mjs).
 */
export const PROPERTY_CACHE_MAX_AGE_DAYS = 7;
