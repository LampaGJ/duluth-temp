#!/usr/bin/env node
// @manipulation capture-parcels
//   in:     the St. Louis County (MN) "Parcels State Standard" layer, MapServer/6 of the county's Open_Data service, every lot that meets the map rectangle
//           (west -92.45, east -91.85, south 46.60, north 46.95), read with the layer's query operation only (GET, paged by OBJECTID, 2,000 a page, through the fetch
//           engine of the data updater, scripts/update.mjs): the service's own id list first, then the pages
//   out:    data/cache/parcels-stlouis.ndjson (one county feature per line, in OBJECTID order: the attributes in PARCEL_OUT_FIELDS (scripts/lib/property.mjs) and the lot
//           outline in lon, lat; a local cache of a public record, NOT committed: see .gitignore, kept for the interval in scripts/lib/cache-policy.mjs, then read again)
//           + data/raw/parcels-inputs.json (one `duluth-updater-inputs` manifest: the plan and request hashes, capture date, row count, bytes, sha256, code hashes, credit;
//           no name, address or value; written with the cache file or not at all)
//   effect: preserves (every feature is written as the service returned it; each one is parsed with the strict schema in scripts/lib/property.mjs first, and nothing is
//           kept if a feature does not fit, the OBJECTIDs are not strictly increasing, the OBJECTIDs differ from the service's own id list, or fewer than 50,000 rows came back)
// @pocTriage: not a throwaway. A thin wrapper (issue #58, item migrate-property-sources): the source is the registry source `county-lots` (kind `counted-paged`, mode
// `arcgis-ids`), fetched through the engine, so this script keeps its command line and its exit codes and runs `node scripts/update.mjs --only county-lots --force
// --no-bake`. It has no paging loop, no pause and no retry rule of its own: those are the engine's and the host table's (scripts/lib/update/hosts.mjs). The parse, the
// ordering check, the floor and the bytes are `finishParcels` in scripts/lib/property.mjs.
//
//   node scripts/capture-parcels.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; nothing here reads the clock. The county can edit its data at any time, so if the new bytes differ from the pinned
// cache file the capture STOPS before writing anything (exit 1) unless `--update` is passed.
//
// THE CACHE. The county's lot records are not stored in this repository: this capture is a cached copy, built by `npm run refresh:property` (locally or by the deploy
// workflow) at a courtesy interval. Do not run it by hand to "check" the data: `npm run refresh:property -- --date YYYY-MM-DD` (scripts/refresh-property.mjs) runs it, with
// `--update`, only when the cache is missing or older than PROPERTY_CACHE_MAX_AGE_DAYS, and then runs the bake.
//
// ONLY THE FIELDS IN PARCEL_OUT_FIELDS are requested: never `*`, and none of the county's editing fields. This is a proof of concept: the owner and mailing fields are
// kept on purpose (issue #55), so the cache is never committed and the manifest names no party. Only the layer's query operation is called: no edit endpoint is ever used.
// The registry (scripts/lib/update/registry.mjs) mirrors this source's request: pages of 2,000 (`const PAGE_SIZE = 2000;` in the capture before it became a wrapper)
// and the id-list query made of the fixed pairs kept by `['where', 'geometry', 'geometryType', 'inSR', 'spatialRel', 'f'].includes(k)` (PARCEL_ID_QUERY_KEYS).
//
// SCOPE. The Superior (Wisconsin) side of the map is out of scope here: the county data ends at the state line.
import { runCapture } from './lib/update/wrapper.mjs';

const USAGE = 'usage: node scripts/capture-parcels.mjs --date YYYY-MM-DD [--update]';
const KEYS = ['county-lots'];

process.exit(runCapture({ argv: process.argv.slice(2), usage: USAGE, keys: KEYS }));
