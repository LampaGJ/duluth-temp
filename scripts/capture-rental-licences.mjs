#!/usr/bin/env node
// @manipulation capture-rental-licences
//   in:     the City of Duluth licence portal (Tyler EnerGov self service, eplace.duluthmn.gov): its search of all licences, 1,000 a page, read with the
//           portal's own search request (see scripts/lib/rental-roster.mjs) through the fetch engine of the data updater, scripts/update.mjs; the rental licences
//           (CaseType starting with "Rental License") are kept
//   out:    data/cache/rental-licences.json (an array of the portal's licence records as returned, in the order returned; a local cache of a public
//           record, NOT committed: see .gitignore, kept for the interval in scripts/lib/cache-policy.mjs, then read again)
//           + data/raw/rental-licences-inputs.json (one `duluth-updater-inputs` manifest: the plan and request hashes, capture date, record count, bytes, sha256,
//           code hashes, credit; scripts/lib/inputs-manifest.mjs; written with the cache file or not at all. `--verify-only` still writes the old
//           `duluth-rental-licences-inputs` form, with provenance `pinned-existing`)
//   effect: preserves (a record is written as the portal returned it; every record is parsed with the schema in scripts/lib/rental-roster.mjs first, the
//           unique CaseId count over ALL answers must equal the portal's own TotalFound, and nothing is kept if it does not)
// @pocTriage: not a throwaway. A thin wrapper (issue #58, item migrate-portal-sources): the source is the registry source `rental-licences-city`, fetched
// through the engine, so this script keeps its command line and its exit codes and runs `node scripts/update.mjs --only rental-licences-city --force --no-bake`.
// It has no paging loop, no pause and no retry rule of its own: those are the engine's and the host table's (the `duluth-portal` host of
// scripts/lib/update/hosts.mjs, which carries the answer policy of scripts/lib/portal-retry.mjs). The parse, the filter and the bytes are
// `finishRentalLicences` in scripts/lib/rental-roster.mjs.
//
//   node scripts/capture-rental-licences.mjs --date YYYY-MM-DD [--update]
//   node scripts/capture-rental-licences.mjs --date YYYY-MM-DD --verify-only
//
// `--verify-only` does not touch the network: it parses the roster file already in data/cache with the same schema, checks that every record is a
// rental licence with a unique CaseId, and pins it in data/raw/rental-licences-inputs.json (provenance `pinned-existing`; the portal's TotalFound is
// then not known). The file already in the cache was written by an earlier probe of the same request. It is `verifyPortalCache` of scripts/lib/city-capture.mjs.
//
// The date is required and goes into the manifest; nothing here reads the clock. If a new capture differs from the pinned file the script STOPS before
// writing anything (exit 1) unless `--update` is passed. `npm run refresh:property -- --date YYYY-MM-DD` (scripts/refresh-property.mjs) runs this with
// --update only when the cache is missing or older than PROPERTY_CACHE_MAX_AGE_DAYS, and then runs the bake. The manifest holds no licence holder, address or parcel number.
//
// POLITENESS is the host's: one request at a time, at least 1.2 s apart; a 403 or 429, or an answer that is not the portal's JSON (a bot check or an error
// page), stops the source at once and nothing is written; a passing failure (401, 408, 5xx) is asked once more after a fixed 30 s wait, then it stops too.
import { verifyPortalCache } from './lib/city-capture.mjs';
import { runCapture } from './lib/update/wrapper.mjs';

const USAGE = 'usage: node scripts/capture-rental-licences.mjs --date YYYY-MM-DD [--update | --verify-only]';
const KEYS = ['rental-licences-city'];

const argv = process.argv.slice(2);
process.exit(argv.includes('--verify-only') ? verifyPortalCache(KEYS[0], argv, USAGE) : runCapture({ argv, usage: USAGE, keys: KEYS }));
