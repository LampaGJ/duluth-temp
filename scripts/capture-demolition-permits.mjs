#!/usr/bin/env node
// @manipulation capture-demolition-permits
//   in:     the City of Duluth licence and permit portal (Tyler EnerGov self service, eplace.duluthmn.gov): its permit search (FilterModule 2), read by the keywords
//           wrecking and demolition, 500 a page, with the portal's own search request (scripts/lib/city-records.mjs); the answers are de-duplicated by CaseId and
//           the records whose permit type names a wrecking or a demolition are kept
//   out:    data/cache/demolition-permits.json (an array of the portal's permit records as returned, in the order first seen; a local cache of a public record, NOT
//           committed: see .gitignore, kept for the interval in scripts/lib/cache-policy.mjs, then read again)
//           + data/raw/demolition-permits-inputs.json (portal, request, keywords, capture date, row count, unique CaseIds, records per type, bytes, sha256, credit;
//           checked against the manifest schema in scripts/lib/inputs-manifest.mjs before anything is written)
//   effect: reduces (the keyword answers include permits of other types; every kept record is written as the portal returned it and parsed with the schema in
//           scripts/lib/city-records.mjs first, and each keyword's record count must equal the portal's own TotalFound)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind the status marks of `npm run build:property`.
//
//   node scripts/capture-demolition-permits.mjs --date YYYY-MM-DD [--update]
//   node scripts/capture-demolition-permits.mjs --date YYYY-MM-DD --verify-only
//
// `--verify-only` does not touch the network: it parses the file already in data/cache with the same schema, checks that every record is of a demolition type with a
// unique CaseId, and pins it in data/raw/demolition-permits-inputs.json (provenance `pinned-existing`). The file in the cache was first written by an earlier
// probe of the same request (keywords wrecking and demolition, 9 requests). A live run of this script on 2026-11-30 (9 search requests) read the same 4,319 records,
// the same CaseIds and the same type counts as that file, with identical record content: only the key order inside each record's address differs, because the
// capture writes the parsed record.
//
// The date is required and goes into the manifest; this script never reads the clock. If a new capture differs from the committed manifest the script STOPS
// before writing anything unless `--update` is passed. POLITENESS: one request at a time, 1.2 s apart, one repeat after 30 s for a passing failure, stop at once on a refusal or an odd answer.
// THE CACHE: `npm run refresh:property -- --date YYYY-MM-DD` (scripts/refresh-property.mjs) runs it, with --update, only when the cache is missing or older than
// PROPERTY_CACHE_MAX_AGE_DAYS. The manifest holds no address, parcel number or name.
//
// Progress: `reports/.progress/capture-demolition-permits.json` (the shared helper in ~/.claude/lib/progress.mjs, when it exists on this machine).

import { runCityCapture } from './lib/city-capture.mjs';

await runCityCapture({
  source: 'permits',
  format: 'duluth-demolition-permits-inputs',
  cacheRel: 'data/cache/demolition-permits.json',
  manifestRel: 'data/raw/demolition-permits-inputs.json',
  sourceText: 'City of Duluth licence and permit portal (Tyler EnerGov self service): wrecking and demolition permits',
  credit: 'City of Duluth, MN (licence and permit portal, wrecking and demolition permits)',
  licence: 'not stated by the portal; public records of the city',
  job: 'capture-demolition-permits',
  usage: 'usage: node scripts/capture-demolition-permits.mjs --date YYYY-MM-DD [--update | --verify-only]',
});
