---
type: concept
status: active
related: [specs/duluth-civic-data-expert-agent-spec.md, contract-seams.json, ../README.md, ../src/property/contract.ts]
review_by: 2026-12-31
---

# Datasets index

**TL;DR.** This index lists every dataset this project gathers about Duluth, Minnesota and its surroundings: {{blockCount}} blocks in seven groups (property records; streets, paths and water; open space and right-of-way; buildings and airports; areas; terrain, canopy and imagery; weather). Each block has the same fifteen labelled lines in the same order: a key, what the dataset is for here, who publishes it, where it comes from, how it is read, what one record is, how many records the project holds, which fields it keeps, what those fields really mean, how it joins to other datasets, what area it covers, how fresh it is, what terms apply, where it lives in this repository, and what it cannot support. The county lot number `###-####-#####` is the join spine for every property record. Search this file by block key (`**Key:** county-lots`) or by a publisher's field name (`MainParcel`, `PRCL_NBR`, `ROW_TYPE`).

Last updated 2026-11-30

## How to read this index

- **One block per dataset.** A block starts with `## <name>` and its first line is `- **Key:**`. The key is the stable id to cite. The fifteen labels are always present and always in the same order; a label that does not apply says "not applicable".
- **This file is generated.** `npm run build:datasets` (`scripts/build-datasets-index.mjs`) writes it. In each block, Publisher, Source, Access, Count, Fields kept, Freshness, Terms and In this repo start with text made from the source registry (`scripts/lib/update/registry.mjs`, `registry-live.mjs`, `hosts.mjs`), the capture manifests and the dependency graph; text after it is hand-written and kept beside the registry in `scripts/lib/update/registry-notes.mjs` (`additions`). What it is for here, Unit of record, Field notes, Join keys, Coverage and Limits are hand-written notes in the same file. This section, the join map, "Not available or not used" and the closing table are the hand-written frame, `scripts/lib/datasets-index.template.md`. `npm test` fails when this file is stale (`test/datasets-index.test.ts`); `npm run check:datasets` checks it alone.
- **Counts and dates** are those of this project's capture on the date given, not the publisher's live numbers. A capture date comes from the manifest (`data/raw/*-inputs.json`) or from the baked sidecar named in the block.
- **Field names** in backticks are the publisher's own, written exactly as the service returns them. The name a field takes in a baked file is given after "baked as".
- **Facts that come only from the maintainer's source inventory and probes of 2026-11-30** are marked "(from the 2026-11-30 inventory)". Nothing else in the file depends on that inventory. Where a number was counted from a local cache file by hand for this index, the block says "counted from" the file.
- **Liquor licences (issue #57).** The council's liquor licence list and the named OpenStreetMap places were wired into the property bake on 2026-11-30, after the first five sources. Their numbers come from `data/raw/liquor-licences-inputs.json`, `data/raw/places-inputs.json` and the sidecar `public/property/parcels.json` (`liquor`).
- **Newest sources.** City inspections, city demolition permits and county tax-forfeit lots were captured and wired into the property bake on 2026-11-30, the day this index was written. Their numbers come from their manifests (`data/raw/inspections-inputs.json`, `data/raw/demolition-permits-inputs.json`, `data/raw/tax-forfeit-inputs.json`) and from the baked sidecar `public/property/parcels.json`, which is git-ignored and built by the refresh command.
- **The cache rule.** The seven property sources (county lots, city rental licences, city inspections, city demolition permits, county tax records, the council's liquor licence list, the named OpenStreetMap places) and the derived property files are a cached copy of public records, not stored in the repository. The live site shows them. The copy is fetched from its publisher, kept `PROPERTY_CACHE_MAX_AGE_DAYS` = 7 days (`scripts/lib/cache-policy.mjs:15`), then fetched again. `npm run refresh:property -- --date YYYY-MM-DD` (`scripts/refresh-property.mjs`) decides what to fetch, fetches each due source through the updater engine (the city portal sources last), and then runs the bake. A source that fails keeps its last pinned copy and the others still run; the bake is skipped only when a source has no copy at all (`scripts/lib/update/property-refresh.mjs`). On a machine you run it by hand. On the live site the deploy workflow (`.github/workflows/pages.yml`) restores the last cache, runs the same command, saves the cache and builds the site from the baked files; it runs on every push to `main` and once a day, and a day with nothing due makes no request to any publisher. If a refresh fails, the deploy goes on with the last baked files it has. Git ignores `data/cache/`, `public/property/parcels.json`, `public/property/parcels-table.json`, `public/property/building-parcels.bin`, `public/property/changes.json` and `public/property/premises.json` (`.gitignore`). The manifests in `data/raw/` hold no name, address or value.
- **Grid.** Every baked file that is drawn on the map is cut to the inner elevation grid (zoom 11, `originPx` 127503, 184512, 875 by 745 pixels; `public/terrain/duluth.json`). Its identity is declared once in `src/scene/gridSchema.ts`. The map box is west -92.45, east -91.85, south 46.60, north 46.95 (WGS84 degrees; `src/contract.ts:13`).
- **Page and capture are separate.** A capture script reads a publisher, pins the answer and writes a manifest with a sha256. A bake script reads only pinned inputs. The page reads only baked files, except the weather feeds, which the browser reads live.

## Join map

| Key | Key field | Joins to |
|---|---|---|
| `county-lots` | `COUNTY_PIN` (baked as `pin`) | `rental-licences-city.MainParcel`; `inspections-city.MainParcel`; `demolition-permits-city.MainParcel`; `tax-forfeit-county.PRCL_NBR`; buildings by position only |
| `rental-licences-city` | `MainParcel` (lot number), `CaseId` | `county-lots` by lot number; by street address as a fallback |
| `inspections-city` | `MainParcel`, `CaseId`, `CaseNumber` | `county-lots` by lot number |
| `demolition-permits-city` | `MainParcel`, `CaseId`, `CaseNumber` | `county-lots` by lot number |
| `tax-forfeit-county` | `PRCL_NBR` | `county-lots` by lot number |
| `liquor-council-list` | none (a licence has no lot number): trade name, licensee, address note | `county-lots` by address note; `places-osm` by normalised name, then by the place's position; a council matter's title by name and street address |
| `places-osm` | OpenStreetMap node or way id | `county-lots` by position (the point in a lot outline, else the nearest lot within 25 m); `liquor-council-list` by normalised name |
| `property-table-derived` | row index = lot index; `building-parcels.bin` entry = building record index | `buildings-overture` records in file order; the owner groups |
| `buildings-overture` | none (records carry no id in the baked file) | lots by position (a building's centre inside a lot outline) |
| `row-active-county`, `row-vacated-county` | `FILE_NUM` (county right-of-way file number) | no other dataset; by position only |
| `road-centrelines-county`, `roads-rail-tiger`, `ways-osm` | none | `paper-lanes-derived` by position (a road within 6 m of a right-of-way part) |
| `parks-city`, `trails-city`, `streams-city`, `streams-osm`, `ways-osm`, `bridges-osm` | none | by position only |
| `neighborhoods-city`, `neighborhoods-superior`, `places-census`, `districts-authored-v3`, `aerodrome-osm` | baked `id` (City `ID` 1 to 31; 1001 and up for authored areas; 2000 plus `OBJECTID` for Superior; Census `GEOID` for towns) | any point by position; the lowest `rank` that holds the point owns it |
| weather feeds | `stationKey` (`canonicalStationKey`, `src/data/keys.ts:19`) | the same physical station seen in two feeds |
| all drawn layers | the inner elevation grid (`src/scene/gridSchema.ts`) | every other drawn layer by position |

How the joins work, and where they are weak:

- **The spine.** The county lot number `###-####-#####` is the same string in the county lots (`COUNTY_PIN`), the city rental licences, inspections and demolition permits (`MainParcel`) and the county tax-forfeit list (`PRCL_NBR`). The portal form is checked by `PIN_FORM` (`scripts/lib/property.mjs:426`). Join on it first.
- **Address is the fallback and it is weak.** The bake matches a licence to a lot by street address only when exactly one lot has that normalised address (`matchLicences`, `scripts/lib/property.mjs:501`). On 2026-11-30, of 3,903 licences in force, 3,896 matched by lot number, 1 by address and 6 matched no lot (`public/property/parcels.json`, `counts`).
- **Liquor licences have no key at all.** The council's list has a licensee, a trade name and, on 18 of 176 rows, an address note. The bake tries the address note, then the name of an OpenStreetMap place (the place's point in a lot outline), then a council matter that names the business and an address, and records which one worked (`matchPremises`, `scripts/lib/liquor-match.mjs`). On 2026-11-30, 91 of 176 licences were placed (12 by address, 78 by place name, 1 by a council matter), 4 were ambiguous and 81 matched nothing (`public/property/parcels.json`, `liquor`). A name that fits several places (a chain) is settled by the row's address note, else left unplaced. There is no fuzzy matching.
- **Buildings join to lots by position only.** A building record stores its centre to 1/8 pixel (about 6.5 m). The bake puts it on the smaller lot whose outline holds that centre (`findLot`). On 2026-11-30, 62,224 of 90,142 baked buildings are on a lot; the rest are mostly in Wisconsin, which the county data does not cover. Quantisation alone can put a house on a street sliver or its neighbour's lot.
- **Every drawn layer shares the inner elevation grid.** A point in one layer and a point in another are comparable once both are converted to pixels of that grid.
- **Owner grouping is this project's rule, not a published identifier.** The county records carry no owner identifier. The bake groups lots by the normalised taxpayer mailing address when the lot has one, and by the normalised taxpayer name only when it has no mailing address (`groupOwners`, `scripts/lib/property.mjs:330`). One real owner can appear as several groups (different mailing addresses). Unrelated parties who share one mailing address (a management office, a bank) fall into one group. Every merged spelling is kept in the group's `aliases`.

---

# Group: Property records

<!-- datasets-index:blocks from=county-lots to=property-table-derived -->

---

# Group: Streets, paths and water

<!-- datasets-index:blocks from=roads-rail-tiger to=streams-osm -->

---

# Group: Open space and right-of-way

<!-- datasets-index:blocks from=parks-city to=paper-lanes-derived -->

---

# Group: Buildings and airports

<!-- datasets-index:blocks from=buildings-overture to=airports-osm -->

---

# Group: Areas

<!-- datasets-index:blocks from=neighborhoods-city to=aerodrome-osm -->

---

# Group: Terrain, canopy and imagery

<!-- datasets-index:blocks from=elevation-terrarium to=imagery-naip -->

---

# Group: Weather

All live weather feeds are read by the visitor's browser, with no key and no server of this project in between. They refresh every 5 minutes (`SNAPSHOT_EVERY_MS`, `src/ui/refresh.ts:10`). A reading older than 90 minutes is drawn dimmed and one older than 24 hours is left out and counted (`STALE_AFTER_MIN`, `EXPIRED_AFTER_MIN`, `src/contract.ts:302`, `src/contract.ts:304`). The station keys that join one physical station across feeds are `canonicalStationKey` (`src/data/keys.ts:19`). Terms for these feeds are the publishers' own; this repository records no licence text for them except where a block says so.

<!-- datasets-index:blocks from=weather-nws to=station-inventory -->

---

# Not available or not used

- **True roof shapes.** Roof shape is filled on 7 of 98,145 Overture buildings (from the 2026-11-30 inventory). Lidar exists that could give roof shape but is about 270 GB (from the 2026-11-30 inventory); this project reads only a thinned sample for canopy.
- **The city's vacant-building register.** Not public; only a blank form is (from the 2026-11-30 inventory). The inspections of `inspections-city` are not the register.
- **The city's code-enforcement cases.** The portal's code-case search returns nothing publicly (from the 2026-11-30 inventory).
- **A "condemned" list.** Not published. "Condemned" in this project is a reading of a latest inspection result of Placard (see `inspections-city`).
- **Utility or postal occupancy per address.** Not public. No dataset here says whether anyone lives at an address today.
- **Lot records for Superior and Douglas County, Wisconsin.** A statewide Wisconsin parcel layer exists and holds 22,141 lots in the map box; it is not captured (from the 2026-11-30 inventory).
- **Short-term rental licences.** Listed as business licence types in the city portal; not captured (from the 2026-11-30 inventory). The county's use class "Short Term Rental" is in the stand-in residential list.
- **The people behind a company.** In none of these sources. A taxpayer, titleholder or licence holder that is a company stays a company.
- **Key-gated weather networks.** Tempest, Weather Underground, PurpleAir, Netatmo and Synoptic each refuse a request without a private key; the maintainer decided on 2026-11-30 to keep them out (README, issue #3).
- **City building footprints with a lot number.** Not captured; buildings join to lots by position only.
- **Occupant capacity (capacity ratings) of a licensed premises.** Not published as data by the city or the state; no source reachable by this project holds it. Nothing is built for it, and the page says so.
- **The State of Minnesota's liquor licence lookup.** Public, but it answers an automated search with a bot check; the project never touches it. The council's renewal list is used instead (`liquor-council-list`).
- **Kittle numbers for streams.** Present on the city's stream layer, not captured (see `streams-city`).

---

# Index of raw files and seams

Every file in `data/raw/` and every external source in `docs/contract-seams.json`, with the block that covers it. `docs/contract-seams.json` was generated 2026-11-30 from 73 source files that do not include the property-layer scripts (county lots, rental licences, parks, right-of-way, trails, streams, ways); it lists no seam for them, so those blocks have no seam entry yet.

| File or seam node | Block key |
|---|---|
| `data/raw/parcels-inputs.json` (cache `data/cache/parcels-stlouis.ndjson`) | `county-lots` |
| `data/raw/rental-licences-inputs.json` (cache `data/cache/rental-licences.json`) | `rental-licences-city` |
| `data/raw/inspections-inputs.json` (cache `data/cache/inspections.json`) | `inspections-city` |
| `data/raw/demolition-permits-inputs.json` (cache `data/cache/demolition-permits.json`) | `demolition-permits-city` |
| `data/raw/tax-forfeit-inputs.json` (cache `data/cache/tax-forfeit.json`) | `tax-forfeit-county` |
| `data/raw/liquor-licences-inputs.json` (cache `data/cache/liquor-licences.json`) | `liquor-council-list` |
| `data/raw/places-inputs.json` (cache `data/cache/places-osm.json`) | `places-osm` |
| `public/property/parcels.json`, `parcels-table.json`, `building-parcels.bin`, `changes.json`, `premises.json` | `property-table-derived` |
| `data/raw/lines-roads-primary.geojson`, `lines-roads-secondary.geojson`, `lines-rail.geojson`, `lines-streets-local.geojson`, `data/raw/roads-rail-tiger-inputs.json`; seam node `x-tiger` | `roads-rail-tiger` |
| `data/raw/lines-bridges-osm.json`, `data/raw/bridges-osm-inputs.json`; seam node `x-overpass` | `bridges-osm` |
| `data/raw/ways-inputs.json` (cache `data/cache/ways-osm.json`) | `ways-osm`, `streams-osm` |
| `data/raw/ways-trails.json`, `data/raw/trails-city-inputs.json` | `trails-city` |
| `data/raw/ways-streams.json`, `data/raw/streams-city-inputs.json` | `streams-city` |
| `data/raw/openspace-parks.geojson`, `data/raw/parks-city-inputs.json` | `parks-city` |
| `data/raw/openspace-row-active.geojson`, `data/raw/row-active-county-inputs.json` | `row-active-county` |
| `data/raw/openspace-row-vacated.geojson`, `data/raw/row-vacated-county-inputs.json` | `row-vacated-county` |
| `data/raw/openspace-centrelines.geojson`, `data/raw/road-centrelines-county-inputs.json` | `road-centrelines-county` |
| `public/property/paper-lanes.json` | `paper-lanes-derived` |
| `data/raw/buildings-inputs.json` (cache `data/cache/buildings-overture.ndjson`); seam node `x-overture` | `buildings-overture` |
| `data/raw/airports-osm-inputs.json`, `airports-osm.json`; seam node `x-overpass` | `airports-osm` |
| `data/raw/neighborhoods-city-inputs.json`, `neighborhoods.geojson`; seam node `x-duluthgis` | `neighborhoods-city` |
| `data/raw/areas-superior-neighborhoods.geojson`, `data/raw/neighborhoods-superior-inputs.json`; seam node `x-superiorgis` | `neighborhoods-superior` |
| `data/raw/areas-towns-places.geojson`, `areas-towns-cdp.geojson`, `areas-towns-cousub.geojson`, `data/raw/places-census-inputs.json`; seam node `x-tiger` | `places-census` |
| `data/authored/areas-v3.json` (v1 and v2 not read); seam node `x-model` | `districts-authored-v3` |
| `data/raw/areas-streets-osm.json`, `data/raw/district-streets-osm-inputs.json` | `district-streets-osm` |
| `data/raw/areas-airport-osm.json` | `aerodrome-osm` |
| `data/raw/areas-inputs.json` (the old areas manifest, read for the aerodrome only) | `aerodrome-osm` |
| `data/raw/canopy-inputs.json`, `canopy-inner.png`, `canopy-outer.png`; seam node `x-lidar` | `canopy-lidar` |
| `data/raw/terrain-tiles-inputs.json` (cache `data/cache/terrain-tiles`), `public/terrain/duluth.json`, `duluth-outer.json`; seam node `x-terrarium` | `elevation-terrarium` |
| `public/terrain/duluth-photo.jpg`, `duluth-photo.json`, `duluth-outer-photo.jpg`, `duluth-outer-photo.json`; seam node `x-naip` | `imagery-naip` |
| `src/data/inventory.json`; seam node `f-inventory` | `station-inventory` |
| seam nodes `x-nws`, `x-iem`, `x-ambient`, `x-coops`, `x-usgs`, `x-openmeteo` | `weather-nws`, `weather-iem`, `weather-ambient`, `weather-coops`, `weather-usgs`, `openmeteo-grid`, `openmeteo-point`, `openmeteo-outer` |
| `test/fixtures/*` (seam node `f-fixtures`) | not a dataset: trimmed copies of the weather responses for tests, captured 2026-11-28 (`test/fixtures/manifest.json`) |
| seam nodes `x-device`, `x-storage`, `x-vite`, `x-operator` | not datasets: the browser's location and storage, build constants, the operator's command line |
