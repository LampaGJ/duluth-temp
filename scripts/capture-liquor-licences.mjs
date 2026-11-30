#!/usr/bin/env node
// @manipulation capture-liquor-licences
//   in:     the City of Duluth council's public Legistar web API (https://webapi.legistar.com/v1/duluth-mn), read with GET only and asking for named fields only, through
//           the fetch engine of the data updater (scripts/update.mjs):
//           1. the matters whose title holds "LIQUOR LICENSE RENEWALS", newest first (the yearly renewal resolution is found by its title, never by a fixed id);
//           2. the attachments of that matter (the workbook is the .xlsx on the Legistar file host);
//           3. the workbook itself (about 18 kB: an .xlsx, read with a small zip and XML reader, scripts/lib/liquor-licences.mjs);
//           4. the matters whose title holds "LIQUOR", introduced since 2025-01-01 (new applications, transfers, temporary licences, expansions)
//   out:    data/cache/liquor-licences.json (git-ignored local cache: the renewal matter, one record per licence (category, licensee, trade name, address note, sheet row)
//           and the liquor-titled matters (id, file number, day, title, type, status)) + data/raw/liquor-licences-inputs.json (one `duluth-updater-inputs` manifest: the
//           plan and request hashes, capture date, record count, bytes, sha256 of the cache file, code hashes, credit; no licensee, trade name or address; written with the
//           cache file or not at all)
//   effect: reduces (the matter record is cut to six fields by the request and by a strict schema, so the staff e-mail address Legistar keeps on a matter is never read;
//           the workbook is cut to the three columns it holds; its document properties, which name a staff member and a folder, are never read)
// @pocTriage: not a throwaway. A thin wrapper (issue #58, item migrate-property-sources): the source is the registry source `liquor-council-list` (kind `chained`: the
// address of each later request is read from the answer before it), fetched through the engine, so this script keeps its command line and its exit codes and runs
// `node scripts/update.mjs --only liquor-council-list --force --no-bake`. It has no pause and no retry rule of its own: those are the engine's and the host table's
// (scripts/lib/update/hosts.mjs). The workbook is read from the staged bytes of its answer, and the parse, the floor of 50 licences and the bytes are `finishLiquor`
// in scripts/lib/liquor-licences.mjs.
//
//   node scripts/capture-liquor-licences.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; nothing here reads the clock. The council posts a new list each June and the matter list moves every week, so a new
// capture differs from the pinned one: the capture STOPS before writing (exit 1) unless `--update` is passed (`npm run refresh:property` passes it).
//
// WHAT IS NOT HERE. The city's licence portal holds no liquor licences; the State of Minnesota's lookup answers an automated search with a bot check and is
// never touched. Capacity (occupant load) is published nowhere as data. See docs/datasets.md, "Not available or not used". About four requests in all.
import { runCapture } from './lib/update/wrapper.mjs';

const USAGE = 'usage: node scripts/capture-liquor-licences.mjs --date YYYY-MM-DD [--update]';
const KEYS = ['liquor-council-list'];

process.exit(runCapture({ argv: process.argv.slice(2), usage: USAGE, keys: KEYS }));
