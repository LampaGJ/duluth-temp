#!/usr/bin/env node
// @manipulation capture-demolition-permits
//   in:     the City of Duluth licence and permit portal (Tyler EnerGov self service, eplace.duluthmn.gov): its permit search (FilterModule 2), read by the keywords
//           wrecking and demolition, 1,000 a page, with the portal's own search request (scripts/lib/city-records.mjs) through the fetch engine of the data updater,
//           scripts/update.mjs; the answers are de-duplicated by CaseId and the records whose permit type names a wrecking or a demolition are kept
//   out:    data/cache/demolition-permits.json (an array of the portal's permit records as returned, in the order first seen; a local cache of a public record, NOT
//           committed: see .gitignore, kept for the interval in scripts/lib/cache-policy.mjs, then read again)
//           + data/raw/demolition-permits-inputs.json (one `duluth-updater-inputs` manifest: the plan and request hashes, capture date, record count, bytes, sha256,
//           code hashes, credit; scripts/lib/inputs-manifest.mjs; written with the cache file or not at all. `--verify-only` still writes the old
//           `duluth-demolition-permits-inputs` form, with the records per type and provenance `pinned-existing`)
//   effect: reduces (the keyword answers include permits of other types; every kept record is written as the portal returned it and parsed with the schema in
//           scripts/lib/city-records.mjs first, and each keyword's record count must equal the portal's own TotalFound)
// @pocTriage: not a throwaway. A thin wrapper (issue #58, item migrate-portal-sources): the source is the registry source `demolition-permits-city`, fetched
// through the engine, so this script keeps its command line and its exit codes and runs `node scripts/update.mjs --only demolition-permits-city --force --no-bake`.
// It has no paging loop, no pause and no retry rule of its own: those are the engine's and the host table's (the `duluth-portal` host of
// scripts/lib/update/hosts.mjs, which carries the answer policy of scripts/lib/portal-retry.mjs). The parse, the keep rule and the bytes are `finishCityRecords`
// in scripts/lib/city-records.mjs.
//
//   node scripts/capture-demolition-permits.mjs --date YYYY-MM-DD [--update]
//   node scripts/capture-demolition-permits.mjs --date YYYY-MM-DD --verify-only
//
// `--verify-only` does not touch the network: it parses the file already in data/cache with the same schema, checks that every record is of a kept type with a
// unique CaseId, and pins it in data/raw/demolition-permits-inputs.json (provenance `pinned-existing`; `verifyPortalCache` of scripts/lib/city-capture.mjs).
//
// The date is required and goes into the manifest; nothing here reads the clock. If a new capture differs from the pinned file the script STOPS before writing
// anything (exit 1) unless `--update` is passed. POLITENESS is the host's: one request at a time, 1.2 s apart, one repeat after 30 s for a passing failure, stop at
// once on a refusal or an odd answer. THE CACHE: `npm run refresh:property -- --date YYYY-MM-DD` (scripts/refresh-property.mjs) runs it, with --update, only when
// the cache is missing or older than PROPERTY_CACHE_MAX_AGE_DAYS. The manifest holds no address, parcel number or name.
import { verifyPortalCache } from './lib/city-capture.mjs';
import { runCapture } from './lib/update/wrapper.mjs';

const USAGE = 'usage: node scripts/capture-demolition-permits.mjs --date YYYY-MM-DD [--update | --verify-only]';
const KEYS = ['demolition-permits-city'];

const argv = process.argv.slice(2);
process.exit(argv.includes('--verify-only') ? verifyPortalCache(KEYS[0], argv, USAGE) : runCapture({ argv, usage: USAGE, keys: KEYS }));
