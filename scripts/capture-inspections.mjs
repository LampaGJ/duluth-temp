#!/usr/bin/env node
// @manipulation capture-inspections
//   in:     the City of Duluth licence and permit portal (Tyler EnerGov self service, eplace.duluthmn.gov): its inspection search (FilterModule 4), read by the keywords
//           condemnation, vacant, placard, secured, occupancy, demo, dilapidated, board, 500 a page, with the portal's own search request (scripts/lib/city-records.mjs);
//           the answers are de-duplicated by CaseId and the records of the nine inspection types the status rule reads are kept
//   out:    data/cache/inspections.json (an array of the portal's inspection records as returned, in the order first seen; a local cache of a public record, NOT
//           committed: see .gitignore, kept for the interval in scripts/lib/cache-policy.mjs, then read again)
//           + data/raw/inspections-inputs.json (portal, request, keywords, capture date, row count, unique CaseIds, records per type, bytes, sha256, credit; checked
//           against the manifest schema in scripts/lib/inputs-manifest.mjs before anything is written)
//   effect: reduces (the keyword answers are many more records than the nine kept types; every kept record is written as the portal returned it and parsed with the
//           schema in scripts/lib/city-records.mjs first, and each keyword's record count must equal the portal's own TotalFound)
// @pocTriage: not a throwaway. This is the committed, replayable capture behind the status marks of `npm run build:property`.
//
//   node scripts/capture-inspections.mjs --date YYYY-MM-DD [--update]
//   node scripts/capture-inspections.mjs --date YYYY-MM-DD --verify-only
//
// `--verify-only` does not touch the network: it parses the file already in data/cache with the same schema, checks that every record is of a kept type with a
// unique CaseId, and pins it in data/raw/inspections-inputs.json (provenance `pinned-existing`). The file in the cache was first written by an earlier probe of the
// same request. A live run of this script on 2026-11-30 (11 search requests) read the same 2,176 records, the same CaseIds and the same type counts as that file,
// with identical record content: only the key order inside each record's address differs, because the capture writes the parsed record.
//
// The date is required and goes into the manifest; this script never reads the clock. If a new capture differs from the committed manifest the script STOPS
// before writing anything unless `--update` is passed. POLITENESS: one request at a time, 1.2 s apart, one repeat after 30 s for a passing failure, stop at once on a refusal or an odd answer.
// THE CACHE: `npm run refresh:property -- --date YYYY-MM-DD` (scripts/refresh-property.mjs) runs it, with --update, only when the cache is missing or older than
// PROPERTY_CACHE_MAX_AGE_DAYS. The manifest holds no address, parcel number or name.
//
// Progress: `reports/.progress/capture-inspections.json` (the shared helper in ~/.claude/lib/progress.mjs, when it exists on this machine).

import { runCityCapture } from './lib/city-capture.mjs';

await runCityCapture({
  source: 'inspections',
  format: 'duluth-inspections-inputs',
  cacheRel: 'data/cache/inspections.json',
  manifestRel: 'data/raw/inspections-inputs.json',
  sourceText: 'City of Duluth licence and permit portal (Tyler EnerGov self service): code and life-safety inspections',
  credit: 'City of Duluth, MN (licence and permit portal, inspections)',
  licence: 'not stated by the portal; public records of the city',
  job: 'capture-inspections',
  usage: 'usage: node scripts/capture-inspections.mjs --date YYYY-MM-DD [--update | --verify-only]',
});
