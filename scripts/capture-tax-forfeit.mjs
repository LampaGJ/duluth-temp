#!/usr/bin/env node
// @manipulation capture-tax-forfeit
//   in:     the St. Louis County (MN) "Parcels" layer, layer 7 of the county's Open_Data MapServer, read with the layer's query operation only (GET, paged by OBJECTID,
//           2,000 a page, no geometry, through the fetch engine of the data updater, scripts/update.mjs): query one, the Duluth lots (lot numbers starting 010-) whose
//           Ownership is Tax Forfeit, two fields (PRCL_NBR, Ownership); query two, the Duluth lots marked delinquent or with a projected forfeiture year, three fields
//           (PRCL_NBR, DELINQUENT, PRJ_FORF_YR)
//   out:    data/cache/tax-forfeit.json ({ forfeited: [...], tax: [...] }, each record as the service returned it, in OBJECTID order; a local cache of a public record,
//           NOT committed: see .gitignore, kept for the interval in scripts/lib/cache-policy.mjs, then read again)
//           + data/raw/tax-forfeit-inputs.json (one `duluth-updater-inputs` manifest: the plan and request hashes, capture date, record count, bytes, sha256, code hashes,
//           credit; scripts/lib/inputs-manifest.mjs; written with the cache file or not at all)
//   effect: preserves (every feature is written as the service returned it; each is parsed with the strict schemas in scripts/lib/tax-forfeit.mjs first, so an attribute
//           nobody asked for, or a geometry, fails the capture, and nothing is kept if a feature does not fit or fewer than 500 lots are forfeited)
// @pocTriage: not a throwaway. A thin wrapper (issue #58, item migrate-property-sources): the source is the registry source `tax-forfeit-county`, fetched through the engine,
// so this script keeps its command line and its exit codes and runs `node scripts/update.mjs --only tax-forfeit-county --force --no-bake`. It has no paging loop, no pause
// and no retry rule of its own: those are the engine's and the host table's (scripts/lib/update/hosts.mjs). The parse, the floor and the bytes are `finishTaxForfeit`
// in scripts/lib/tax-forfeit.mjs.
//
//   node scripts/capture-tax-forfeit.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; nothing here reads the clock. The county can edit its data at any time, so if the newly fetched bytes differ from
// the pinned cache file the capture STOPS before writing anything (exit 1) unless `--update` is passed. `npm run refresh:property -- --date YYYY-MM-DD`
// (scripts/refresh-property.mjs) runs this with --update only when the cache is missing or older than PROPERTY_CACHE_MAX_AGE_DAYS, and then runs the bake.
// About three requests in all (the forfeited lots are about 3,700, two pages).
import { runCapture } from './lib/update/wrapper.mjs';

const USAGE = 'usage: node scripts/capture-tax-forfeit.mjs --date YYYY-MM-DD [--update]';
const KEYS = ['tax-forfeit-county'];

process.exit(runCapture({ argv: process.argv.slice(2), usage: USAGE, keys: KEYS }));
