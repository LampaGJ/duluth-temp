#!/usr/bin/env node
// @manipulation capture-places
//   in:     OpenStreetMap through Overpass, one request for the map box west -92.45, east -91.85, south 46.60, north 46.95 (through the fetch engine of the data updater,
//           scripts/update.mjs): every named node and way that is a bar, pub, restaurant, cafe, fast food place, nightclub, biergarten, theatre, cinema, casino or social
//           club (`amenity`), an alcohol, convenience, supermarket, wine or beverages shop (`shop`), a brewery, distillery, winery or cidery (`craft`), anything with a
//           `club` tag, a hotel or motel (`tourism`), or a bowling alley or golf course (`leisure`) (scripts/lib/places.mjs PLACE_QUALIFIERS); `out tags center;`, never
//           `out meta`
//   out:    data/cache/places-osm.json (git-ignored cache: per place the type, id, the tag that qualified it, name, alt_name, old_name, brand, addr:housenumber,
//           addr:street and the position or centre; nodes before ways, each by id) + data/raw/places-inputs.json (one `duluth-updater-inputs` manifest: the plan and request
//           hashes, capture date, record count, bytes, sha256, code hashes, credit; the old manifest's database snapshot is not recorded, as for every Overpass source of
//           the updater; written with the cache file or not at all)
//   effect: reduces (every OpenStreetMap tag outside the kept six and the qualifying one, the answer header and any meta are dropped; each element is parsed with a
//           strict Zod 4 schema first, so an attribute nobody asked for fails the capture, and nothing is written if the answer does not fit)
// @pocTriage: not a throwaway. A thin wrapper (issue #58, item migrate-property-sources): the source is the registry source `places-osm`, fetched through the engine, so
// this script keeps its command line and its exit codes and runs `node scripts/update.mjs --only places-osm --force --no-bake`. It has no retry rule of its own: the
// one repeat after 60 s on an Overpass refusal is the host table's (scripts/lib/update/hosts.mjs). The pin and the bytes are `finishPlaces` in scripts/lib/places.mjs.
//
//   node scripts/capture-places.mjs --date YYYY-MM-DD [--update]
//
// The date is required and goes into the manifest; nothing here reads the clock. If the newly pinned file differs from the pinned one the capture STOPS before writing
// anything (exit 1) unless `--update` is passed (`npm run refresh:property` passes it). One request.
//
// Terms: OpenStreetMap data is ODbL; the page credits "(c) OpenStreetMap contributors" (docs/datasets.md, places-osm).
import { runCapture } from './lib/update/wrapper.mjs';

const USAGE = 'usage: node scripts/capture-places.mjs --date YYYY-MM-DD [--update]';
const KEYS = ['places-osm'];

process.exit(runCapture({ argv: process.argv.slice(2), usage: USAGE, keys: KEYS }));
