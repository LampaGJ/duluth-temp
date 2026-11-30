#!/usr/bin/env node
// @manipulation capture-areas
//   in:     three US Census TIGERweb responses (incorporated places, census designated places, county subdivisions: NAME and GEOID only), all for the map box west
//           -92.45, east -91.85, south 46.60, north 46.95, one City of Superior and Douglas County, Wisconsin GIS response (the 9 official neighborhoods of
//           Superior: OBJECTID and NBRHOOD only), and one OpenStreetMap Overpass response: exactly the named highway ways that the district definition
//           data/authored/areas-v3.json uses in its `cross` vertices, inside STREET_BOX (scripts/lib/areas-capture.mjs), tags and geometry only. All of them go
//           through the fetch engine of the data updater (scripts/update.mjs, registry sources places-census, neighborhoods-superior and district-streets-osm),
//           one request at a time, TIGERweb 1 s apart and Overpass as its host declares
//   out:    data/raw/areas-towns-places.geojson, areas-towns-cdp.geojson, areas-towns-cousub.geojson, areas-superior-neighborhoods.geojson (the response bytes,
//           unchanged) and data/raw/areas-streets-osm.json (the answer's elements only; see below)
//           + one `duluth-updater-inputs` manifest per source: data/raw/places-census-inputs.json, neighborhoods-superior-inputs.json,
//           district-streets-osm-inputs.json (scripts/lib/inputs-manifest.mjs; each written with its files or not at all)
//   effect: preserves for the TIGERweb and Superior files (written exactly as received, parsed with a Zod 4 schema first); reduces for the street file (the
//           Overpass header, which carries the database snapshot time, is dropped, and every tag but `name` and `highway`, which `out tags` sends along; ways
//           sorted by id)
// @pocTriage: not a throwaway. A thin wrapper (issue #58, items migrate-light-sources and migrate-heavy-sources): the three sources are registry entries
// fetched through the engine, so this script keeps its command line and its exit codes and runs `node scripts/update.mjs --only <the keys> --force --no-bake`.
// It has no paging loop, no pause and no retry rule of its own: those are the engine's and the host table's (scripts/lib/update/hosts.mjs).
// THE AERODROME IS HELD: its capture through the updater moved three nodes of the Airport outline, so the registry source aerodrome-osm is not flipped and
// this script does not serve it (data/raw/areas-airport-osm.json and the old manifest data/raw/areas-inputs.json are the earlier capture); the steps to
// migrate it are in the comment of its entry in scripts/lib/update/registry.mjs.
//
//   node scripts/capture-areas.mjs --date YYYY-MM-DD [--update] [--only <source keys>]
//
// The date is required and goes into the manifests; nothing here reads the clock. The services can change without notice, so if any newly fetched file differs
// from the pinned one the capture STOPS before writing anything (exit 1) unless `--update` is passed. `--only` takes registry source keys among the three above.
//
// ONLY THE FIELDS THE BAKE READS ARE ASKED FOR: `outFields=NAME,GEOID` for TIGERweb; for the streets, `out tags geom;` (never `out meta`, which would carry the
// user, uid, changeset and timestamp of every edit). The schemas in scripts/lib/areas.mjs and scripts/lib/districts.mjs refuse any other attribute or tag.
// The Superior layer is asked for `outFields=OBJECTID,NBRHOOD` only, as WGS84 GeoJSON (the layer is in a county projection), by a read-only query: the service
// advertises editing, and no request here ever uses it. Its server publishes no robots.txt (404) and no licence; the credit is the City of Superior and Douglas
// County, Wisconsin GIS. The layer holds 9 rows, so one request is the whole answer.
// The street source asks ONE query for every street name the district definition uses, so a new name in a new definition version means a re-capture; the
// source stops when any of those names is missing from the answer. The list is derived from data/authored/areas-v3.json every run (scripts/lib/update/registry.mjs),
// never typed here (an older pinned capture also asked for "North 17th Avenue West", which the definition no longer uses). The TIGERweb geometry is generalised by the server (`maxAllowableOffset` 0.00005 degrees, about 5 m, five decimals): the bake simplifies to
// 12 m anyway, and the committed files stay small.
import { runCapture } from './lib/update/wrapper.mjs';

const USAGE =
  'usage: node scripts/capture-areas.mjs --date YYYY-MM-DD [--update] [--only <source keys>], a source key being places-census, neighborhoods-superior or district-streets-osm (aerodrome-osm is held: see its entry in scripts/lib/update/registry.mjs)';
const KEYS = ['places-census', 'neighborhoods-superior', 'district-streets-osm'];

process.exit(runCapture({ argv: process.argv.slice(2), usage: USAGE, keys: KEYS }));
