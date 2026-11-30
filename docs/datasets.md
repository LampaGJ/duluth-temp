---
type: concept
status: active
related: [specs/duluth-civic-data-expert-agent-spec.md, contract-seams.json, ../README.md, ../src/property/contract.ts]
review_by: 2026-12-31
---

# Datasets index

**TL;DR.** This index lists every dataset this project gathers about Duluth, Minnesota and its surroundings: 39 blocks in seven groups (property records; streets, paths and water; open space and right-of-way; buildings and airports; areas; terrain, canopy and imagery; weather). Each block has the same fifteen labelled lines in the same order: a key, what the dataset is for here, who publishes it, where it comes from, how it is read, what one record is, how many records the project holds, which fields it keeps, what those fields really mean, how it joins to other datasets, what area it covers, how fresh it is, what terms apply, where it lives in this repository, and what it cannot support. The county lot number `###-####-#####` is the join spine for every property record. Search this file by block key (`**Key:** county-lots`) or by a publisher's field name (`MainParcel`, `PRCL_NBR`, `ROW_TYPE`).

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

## County lots with owner and value

- **Key:** county-lots
- **What it is for here:** Gives every lot in the map box its outline box, taxpayer and value, which the property layer uses to colour buildings by value, by rental mark or by owner, to rank owners and to fill the lot detail card.
- **Publisher:** St. Louis County, Minnesota, Enterprise GIS (Open Data service).
- **Source:** `https://gis.stlouiscountymn.gov/server2/rest/services/GeneralUse/Open_Data/MapServer/6`, layer "Parcels State Standard" (`scripts/lib/property.mjs:10`, `data/raw/parcels-inputs.json`). The county lists the layer as query-only (capabilities Map, Query, Data) (from the 2026-11-30 inventory).
- **Access:** Kind `counted-paged` (arcgis-ids); page size 2,000; host `stlouis-county`: one request at a time, at least 1.5 s between requests, a failed request asked once more after 10 s, stops at once on 403 or 429; at most 40 requests in a full run; no key or account. Captured by `scripts/capture-parcels.mjs`, not read by the page. Read-only query operation (GET) with the box as an envelope, paged by `OBJECTID`, 2,000 per page, one request at a time, 1.5 s apart. `returnGeometry=true`, `outSR=4326`, `geometryPrecision=6`, `f=json`. The `outFields` list is explicit (26 fields, never `*`).
- **Unit of record:** One county map feature (a parcel feature with its outline). A lot number (`COUNTY_PIN`) can be published as several features (pieces) that repeat the lot's attributes, so a feature is not always a lot.
- **Count:** 69,214 records captured 2026-11-30 (`data/raw/parcels-inputs.json`), on 68,378 distinct lot numbers. 365 lot numbers are on more than one feature (333 on two, 32 on three or more, the largest on 246), which makes 836 extra features; no repeated lot number is blank. Three of the repeated values are placeholder text, not lot numbers, written on unrelated features that all have no owner on record and a value of 0: `Unidentified` (246 features), `Unsurveyed Land` (86) and `Unknown` (11); they account for 340 of the 836 extra features, and the bake counts each of the three as one lot like any other repeated value (counted from the table). The pieces of a lot carry the same attributes except `SALE_VALUE`, which differs between pieces on 278 of the 365 lots (counted from the cache; the reason is not in the data); the bake takes the lot's record from one primary feature (see `property-table-derived`). The service's id list gives 69,214 while its count-only query gives 69,215 (comment in `scripts/capture-parcels.mjs`), so the id list is the truth the pages are checked against. 186,378 lots county-wide (from the 2026-11-30 inventory).
- **Fields kept:** `OBJECTID`, `COUNTY_PIN`, `ANUMBERPRE`, `ANUMBER`, `ANUMBERSUF`, `ST_PRE_DIR`, `ST_NAME`, `ST_POS_TYP`, `ST_POS_DIR`, `ZIP`, `OWNER_NAME`, `TAX_NAME`, `TAX_ADD_L1`, `TAX_ADD_L2`, `TAX_ADD_L3`, `TAX_ADD_L4`, `HOMESTEAD`, `EMV_LAND`, `EMV_BLDG`, `EMV_TOTAL`, `YEAR_BUILT`, `NUM_UNITS`, `USECLASS1`, `SALE_DATE`, `SALE_VALUE`, `FIN_SQ_FT`. In detail: Identity `OBJECTID`, `COUNTY_PIN` (baked as `pin`). Site address `ANUMBERPRE`, `ANUMBER`, `ANUMBERSUF`, `ST_PRE_DIR`, `ST_NAME`, `ST_POS_TYP`, `ST_POS_DIR`, `ZIP` (the first seven are assembled into `addr`; `ZIP` is captured but not baked). Names `OWNER_NAME`, `TAX_NAME` (grouped into `owner`, with `aliases`). Mailing address `TAX_ADD_L1` to `TAX_ADD_L4` (baked as the owner group's `mail`). `HOMESTEAD` (baked as `homestead` 0 or 1). Values `EMV_LAND` (`emvLand`), `EMV_BLDG` (`emvBldg`), `EMV_TOTAL` (`emvTotal`). Building facts `YEAR_BUILT` (`yearBuilt`), `NUM_UNITS` (`units`), `USECLASS1` (`useClass`, an index into `useClasses`), `FIN_SQ_FT` (`finSqFt`). Sale `SALE_DATE` (baked as `saleYear`, its last four digits), `SALE_VALUE` (`saleValue`). The outline rings are kept in the cache; the table keeps only the box `cx`, `cy`, `hw`, `hh`.
- **Field notes:** `EMV_*` is the assessor's estimated market value (EMV), an estimate with a vintage, not a sale price; the county's tax year is 2026 and market year 2025 (from the 2026-11-30 inventory). `TAX_NAME` is who gets the tax bill; `OWNER_NAME` is the titleholder as the county writes it, and the bake uses it only when `TAX_NAME` is empty (`scripts/lib/property.mjs:330`). Both names are free text of at most 35 characters, with no owner identifier (from the 2026-11-30 inventory). `HOMESTEAD`: the bake sets the flag when the field holds any non-empty value (`scripts/build-property.mjs:232`); the values seen are `Y` and `F` (from the 2026-11-30 inventory). `NUM_UNITS` is the county's count and is often 0; where it is 0 and the lot has a licence in force, the bake uses a floor from the licence type (single family 1, duplex 2, multi dwelling 3), which is a floor and not a count (`scripts/build-property.mjs:272`). `SALE_DATE` is text; the year is read from its last four digits. `ANUMBER` of 0 or an empty `ST_NAME` gives no address (`siteAddress`, `scripts/lib/property.mjs:102`).
- **Join keys:** `COUNTY_PIN` joins to `MainParcel` of `rental-licences-city`, `inspections-city`, `demolition-permits-city` and to `PRCL_NBR` of `tax-forfeit-county`. Buildings join by position only.
- **Coverage:** St. Louis County, Minnesota, inside the map box. Not covered: the Wisconsin side (Superior and Douglas County); the county data ends at the state line.
- **Freshness:** Captured 2026-11-30. Declared interval 7 days (cadence `weekly`), due again after 2026-12-07. The county can edit at any time. The refresh interval is `PROPERTY_CACHE_MAX_AGE_DAYS` (`scripts/lib/cache-policy.mjs:15`).
- **Terms:** Not stated on the layer (its copyright text is empty); published by the county as Open Data; credit "St. Louis County, MN - Enterprise GIS (Open Data service, Parcels State Standard layer)". The county's data page says the data is provided "as is" with no warranty and states no redistribution terms (from the 2026-11-30 inventory). Credit line the page shows: "St. Louis County, MN - Enterprise GIS (Open Data service, Parcels State Standard layer), captured 2026-11-30. Lot outlines, owners (taxpayer name and mailing address) and values are the county's public record; the Wisconsin (Superior) side of the map is not covered." (`public/property/parcels.json`, `credits`).
- **In this repo:** Capture `scripts/capture-parcels.mjs` (`npm run capture:parcels`); fetched through the updater (`node scripts/update.mjs --only county-lots`); pinned `data/cache/parcels-stlouis.ndjson` (git-ignored cache, 55,038,869 bytes, sha256 `18de511d340ee9efe010ad4175c314554a3e8f0fc2a67c7336180f6bf48c86e1`); manifest `data/raw/parcels-inputs.json`; bake `scripts/build-property.mjs`; baked `public/property/building-parcels.bin` (git-ignored), `public/property/changes.json` (git-ignored), `public/property/parcels-table.json` (git-ignored), `public/property/parcels.json` (git-ignored), `public/property/premises.json` (git-ignored); read by `src/property/contract.ts`; the manifest holds no names; strict row schema `ParcelRowSchema` in `scripts/lib/property.mjs`; the bake writes into `property-table-derived`.
- **Limits:** One lot number can have several map features, so a count of features is not a count of lots: every count and total the project makes is over distinct lot numbers. An estimate with a vintage, not a price and not an appraisal. No owner identifier, so "who owns" is a grouping and not a fact. The taxpayer is not necessarily the owner and neither is the licence holder. No people behind a company. `NUM_UNITS` is unreliable where it is 0. No lot records for Wisconsin. The page never queries the county live.

## City rental licences

- **Key:** rental-licences-city
- **What it is for here:** Marks a lot as a licensed rental when a licence in force matches its lot number or its street address, and carries the licence type, status and holder onto the lot detail card.
- **Publisher:** City of Duluth, Life Safety division of the Fire Department, through the licence and permit portal; the Fire Department division is from the 2026-11-30 inventory, and the portal is Tyler EnerGov Citizen Self Service.
- **Source:** `https://eplace.duluthmn.gov/energov_prod/selfservice/api` (`data/raw/rental-licences-inputs.json`, `baseUrl`). The portal's own public search API: `GET /energov/search/criteria` for the blank search model, then `POST /energov/search/search` (`scripts/lib/rental-roster.mjs`).
- **Access:** Kind `counted-paged` (portal); page size 500; host `duluth-portal`: one request at a time, at least 2 s between requests, a failed request asked once more after 30 s, stops at once on 403 or 429; at most 20 requests in a full run; no key or account. Captured by `scripts/capture-rental-licences.mjs`. The search is read without a keyword, `SearchModule` 1, `FilterModule` 10, 500 per page (`ROSTER_PAGE_SIZE`, `scripts/lib/rental-roster.mjs:10`), sorted by `LicenseNumber.keyword`, 16 requests (from the 2026-11-30 inventory). The server ignores the licence-type filter, so the script keeps the records whose `CaseType` starts with "Rental License" (`isRental`, `scripts/lib/rental-roster.mjs:65`). No session.
- **Unit of record:** One licence case (`CaseId`). A lot can have several, and the active one wins in the bake (`better`, `scripts/lib/property.mjs`).
- **Count:** 7,632 records captured 2026-11-30 (`data/raw/rental-licences-inputs.json`), all with a unique `CaseId`. The portal holds 7,854 licence records of all types (from the 2026-11-30 inventory). Two records whose `MainParcel` holds the text TEST are dropped by the bake, leaving 7,628 (`public/property/parcels.json`, `licencesTotal`). 3,903 are in force (`licencesActive`). Types, counted from `data/cache/rental-licences.json`: Rental License - Single Family 4,624; Rental License - Duplex 1,828; Rental License - Multi Dwelling (3+ Units) 1,178.
- **Fields kept:** `CaseId`, `CaseType`, `CaseStatus`, `IssueDate`, `MainParcel`, `AddressDisplay`, `Address`, `CompanyName`, `HolderCompanyName`, records as returned. In detail: The cache keeps each portal record as returned: 39 keys, 18 of which hold a value in this capture (`CaseId`, `CaseNumber`, `CaseTypeId`, `CaseType`, `CaseWorkclassId`, `CaseWorkclass`, `CaseStatusId`, `CaseStatus`, `IssueDate`, `ApplyDate`, `ExpireDate`, `Address`, `ModuleName`, `AddressDisplay`, `MainParcel`, `CompanyName`, `HolderCompanyName`, `Highlights`). The bake reads `CaseId`, `CaseType`, `CaseStatus`, `IssueDate`, `MainParcel`, `Address.FullAddress`, `AddressDisplay`, `Address.AddressLine1`, `CompanyName`, `HolderCompanyName` (`licenceFields`, `scripts/lib/property.mjs`). The lot table keeps `licType` (1 single family, 2 duplex, 3 multi dwelling), `licStatus` (an index into `licStatuses`) and `licHolder`.
- **Field notes:** `CaseStatus` has 21 values in this capture, counted from the cache: Issued 3,196; In Review 1,490; Withdrawn 1,422; Issued with Comment 498; Transferred 418; Inactive 213; 1st Renewal 133; Revoked 67; Torn Down 46; Renewed 42; Invoiced 42; New License 19; Expired 13; 2nd Renewal 12; Submitted 5; Fees Paid 4; Fees Due 3; Temporary 2; Submitted - Online 2; Vacant 2; On Hold 1. This project counts a licence as in force for exactly these eight statuses: Issued, Issued with Comment, 1st Renewal, 2nd Renewal, Renewed, New License, Temporary and Vacant (`ACTIVE_STATUSES`, `scripts/lib/property.mjs:422`). The status named Vacant is a licence status, not an observation that the house is empty. `MainParcel` holds the county lot number on 7,622 of 7,630 records (99.9%). `CompanyName` is the licence holder, filled on 79.5% of records (it equals `HolderCompanyName` here); it can be a property manager and not the owner. There is no unit count and no contact in this feed; unit counts and contacts are not public (from the 2026-11-30 inventory). `IssueDate` runs from 2011-12-27 to 2028-11-25 in the capture, so some issue dates lie after the capture date: do not read `IssueDate` as "already issued".
- **Join keys:** `MainParcel` joins to `COUNTY_PIN` of `county-lots` (3,896 of 3,903 in-force licences by number). Street address is the fallback when exactly one lot has it (1 licence). 6 in-force licences match no lot.
- **Coverage:** Duluth city licences only. A rental licence is a city licence; rentals not licensed, and rentals outside Duluth, are absent.
- **Freshness:** Captured 2026-11-30. Declared interval 7 days (cadence `weekly`), due again after 2026-12-07. Refreshed with the lot records.
- **Terms:** Not stated by the portal; public records of the city; credit "City of Duluth, MN (licence portal, rental licences)". Credit line the page shows: "City of Duluth, MN (licence portal, rental licences), captured 2026-11-30. A lot is marked as a licensed rental only when an active licence matches its lot number or its street address." (`public/property/parcels.json`, `credits`).
- **In this repo:** Capture `scripts/capture-rental-licences.mjs` (`npm run capture:rental-licences`); fetched through the updater (`node scripts/update.mjs --only rental-licences-city`); pinned `data/cache/rental-licences.json` (git-ignored cache, 11,047,376 bytes, sha256 `abbbbefa038d677277bd40e7947eb6cf3157d59064a047c55563e05de1ae418a`); manifest `data/raw/rental-licences-inputs.json`; bake `scripts/build-property.mjs`; baked `public/property/building-parcels.bin` (git-ignored), `public/property/changes.json` (git-ignored), `public/property/parcels-table.json` (git-ignored), `public/property/parcels.json` (git-ignored), `public/property/premises.json` (git-ignored); read by `src/property/contract.ts`; `--verify-only` pins an existing cache; helper `scripts/lib/rental-roster.mjs`; the manifest holds no holder, address or lot number; the bake writes into `property-table-derived`; the page-side schema covers `licType`, `licStatus`, `licHolder` and `licStatuses`.
- **Limits:** A licence is not occupancy. A lot with no licence may still be rented. The holder is not necessarily the owner and the people behind a company are in no dataset here. A status such as Withdrawn, Transferred, Inactive, Revoked, Expired, Torn Down or In Review is not a licence in force. The type filter must be applied after reading.

## City condemnation and vacant-building inspections

- **Key:** inspections-city
- **What it is for here:** Records which lots have had a condemnation, vacant-building, dilapidated-building, board-up, placard or occupancy inspection, and with what result. The bake reads them to decide a lot's status (condemned, vacant; see `property-table-derived`).
- **Publisher:** City of Duluth, through its licence and permit portal (Tyler EnerGov Citizen Self Service); the office is the Life Safety division of the Fire Department (from the 2026-11-30 inventory), and the portal is the same one as `rental-licences-city` (the inspection module: `FilterModule` 4; `ModuleName` is "4" on every record).
- **Source:** `https://eplace.duluthmn.gov/energov_prod/selfservice/api`, the portal's public search (`GET /energov/search/criteria`, then `POST /energov/search/search` with `SearchModule` 1, `FilterModule` 4, sorted by `InspectionNumber.keyword`; `data/raw/inspections-inputs.json`). The records are found by keyword, one keyword after the other: condemnation, vacant, placard, secured, occupancy, demo, dilapidated, board.
- **Access:** Kind `keyword-fanout`; page size 500; host `duluth-portal`: one request at a time, at least 2 s between requests, a failed request asked once more after 30 s, stops at once on 403 or 429; at most 40 requests in a full run; no key or account. No session; it stops at once on a refusal or an odd answer. The server ignores the type filter, so the answers are de-duplicated by `CaseId` and only the nine inspection types the status rule reads are kept (`scripts/lib/city-records.mjs`). The inspection module holds 238,232 records and only the keyword matches were read (from the 2026-11-30 inventory).
- **Unit of record:** One inspection (`CaseId`).
- **Count:** 2,176 records captured 2026-11-30 (`data/raw/inspections-inputs.json`), all with a distinct `CaseId`; counted from `data/cache/inspections.json`: 741 distinct lot numbers, 2,169 records carrying a lot number in the standard form. The bake placed 2,142 on a lot by lot number, 0 by address, left 34 unmatched, and found 7 with no usable lot number (`public/property/parcels.json`, `status.sources.inspections`). By `CaseType` (manifest `types`): LS Condemnation Inspection 1,405; LS Check Occupancy 193; LS Condemnation Reinspection 151; LS Vacant Building 121; CS Demo Process Inspection 113; LS Dilapidated Bldg 84; LS Dilapidated Bldg Reinspection 52; LS Board Up Reinspection 45; LS Placard 12.
- **Fields kept:** `CaseId`, `CaseType`, `MainParcel`, `AddressDisplay`, records as returned. In detail: The cache record has 39 keys; 13 hold a value: `CaseId`, `CaseNumber`, `CaseTypeId`, `CaseType`, `CaseStatusId`, `CaseStatus`, `RequestDate`, `ScheduleDate`, `Address`, `AddressDisplay`, `ModuleName`, `MainParcel`, `Highlights`. `CaseWorkclass` is empty on all 2,176. The bake reads `CaseId`, `CaseNumber`, `CaseType`, `CaseStatus`, `RequestDate`, `ScheduleDate`, `MainParcel`, `AddressDisplay` and `Address.FullAddress` / `Address.AddressLine1` (`inspectionFields`, `scripts/lib/property-status.mjs`; `InspectionRecord`, `scripts/lib/city-records.mjs`). It keeps no inspection in the table: only the lot's status, its year, a short note and flags (see `property-table-derived`).
- **Field notes:** `CaseType` is the inspection type; the prefixes LS and CS are not expanded anywhere in the records. `CaseStatus` holds the result of the inspection, not a case state. Counted from the cache: In Violation 800; Passed 342; Placard 246; See Notes 158; LS Non-Compliant 140; Default 132; LS Compliant 84; Secured Building 56; Canceled 47; Approved 30; Completed 20; Closed - Legacy 17; Scheduled 17; No Show 14; Unfounded 11; and 17 more values of 9 or fewer records each. The portal gives no definition for result statuses such as Placard. "Condemned" is this project's reading, not a published status: a lot is condemned when the latest record of the condemnation family (LS Condemnation Inspection, LS Condemnation Reinspection, LS Placard) has the result Placard; a later Passed, Approved, LS Compliant or Completed closes it and sets a flag instead. A lot is vacant when its latest LS Vacant Building or LS Board Up Reinspection result is In Violation, Secured Building or Placard (`scripts/lib/property-status.mjs`). `ScheduleDate` runs 2015-06-04 to 2026-11-30 (2,165 records have one); `RequestDate` runs to 2026-11-25 and holds the placeholder 1900-01-01 on 5 records.
- **Join keys:** `MainParcel` joins to `COUNTY_PIN` of `county-lots` (the bake falls back to a street address that only one lot has; it placed none that way here).
- **Coverage:** Duluth city inspections of the nine kept types that the keywords found, 2015-06-04 to 2026-11-30. Not covered: inspections of other types, and any inspection before 2015-06-04 (the earliest `ScheduleDate`).
- **Freshness:** Captured 2026-11-30. Declared interval 7 days (cadence `weekly`), due again after 2026-12-07. Refreshed with the other four property sources (`REFRESH_SOURCES`, `scripts/lib/cache-policy.mjs:22`). The manifest's provenance is `capture`: a live run of the capture script on 2026-11-30 (11 search requests) read the same 2,176 records, CaseIds and type counts as the earlier probe's file (`scripts/capture-inspections.mjs`, header).
- **Terms:** Not stated by the portal; public records of the city; credit "City of Duluth, MN (licence and permit portal, inspections)". Credit line the page shows: "City of Duluth, MN (licence and permit portal, inspections), captured 2026-11-30 ... The status of a lot is read from these records: condemned and vacant are inspection results, not city lists (the city publishes neither)." (`public/property/parcels.json`, `credits`).
- **In this repo:** Capture `scripts/capture-inspections.mjs` (`npm run capture:inspections`); fetched through the updater (`node scripts/update.mjs --only inspections-city`); pinned `data/cache/inspections.json` (git-ignored cache, 3,503,964 bytes, sha256 `23db22a635ab5c8ca51c754f3b435fcc82b644fb92d37555f939595c592cccfd`); manifest `data/raw/inspections-inputs.json`; bake `scripts/build-property.mjs`; baked `public/property/building-parcels.bin` (git-ignored), `public/property/changes.json` (git-ignored), `public/property/parcels-table.json` (git-ignored), `public/property/parcels.json` (git-ignored), `public/property/premises.json` (git-ignored); read by `src/property/contract.ts`; `--verify-only` pins an existing cache; helper `scripts/lib/city-records.mjs`; the manifest holds no address, lot number or name; the bake applies the rule in `scripts/lib/property-status.mjs` and writes into `property-table-derived`; the page-side schema covers the `status` block and the status columns; tests `test/property-status.test.ts`.
- **Limits:** Keyword matches only, and only nine inspection types are kept, so an inspection of another type is absent. A result is not a legal order: no dataset here lists condemned buildings, and the city's vacant-building register is not public. An inspection says what an inspector recorded on a date; it does not say the building is empty today.

## City demolition permits

- **Key:** demolition-permits-city
- **What it is for here:** Records which lots had a wrecking or demolition permit, of what kind and with what outcome, so a lot with a standing building in the lot data can be told apart from one whose building was torn down. The bake reads them to decide a lot's status (demolished; see `property-table-derived`).
- **Publisher:** City of Duluth, through its licence and permit portal (Tyler EnerGov Citizen Self Service); the portal is the same one as `rental-licences-city` (the permit module: `FilterModule` 2; `ModuleName` is "2" on every record). The issuing office is not named in the records.
- **Source:** `https://eplace.duluthmn.gov/energov_prod/selfservice/api`, the portal's public search (`POST /energov/search/search` with `SearchModule` 1, `FilterModule` 2, sorted by `PermitNumber.keyword`; `data/raw/demolition-permits-inputs.json`). The records are found by the keywords "wrecking" and "demolition", one after the other.
- **Access:** Kind `keyword-fanout`; page size 500; host `duluth-portal`: one request at a time, at least 2 s between requests, a failed request asked once more after 30 s, stops at once on 403 or 429; at most 40 requests in a full run; no key or account. No session. The server ignores the type filter, so the answers are de-duplicated by `CaseId` and the permits whose type names a wrecking or demolition are kept (`scripts/lib/city-records.mjs`).
- **Unit of record:** One permit (`CaseId`).
- **Count:** 4,319 records captured 2026-11-30 (`data/raw/demolition-permits-inputs.json`), all with a distinct `CaseId`; counted from `data/cache/demolition-permits.json`: 4,306 carry a lot number in the standard form, 3,702 distinct lot numbers. The bake placed 3,884 on a lot by lot number and 18 by address, left 417 unmatched and found 13 with no usable lot number (`public/property/parcels.json`, `status.sources.permits`). 3,372 lots have a finished full demolition (from the 2026-11-30 inventory); counted from the cache, that figure holds only when accessory-structure permits are included (3,855 finished permits on 3,372 lots), and the bake's whole-building rule, which leaves accessory structures out, gives 3,129 finished permits on 2,741 lots. By `CaseType` (manifest `types`): C Wrecking - C Wrecking 2,450; Wrecking/Demolish Building (Accessory Structure) - 1 & 2 Family Dwelling 796; Wrecking/Demolish Building (Dwelling) - 1 & 2 Family Dwelling 512; Wrecking/Demolish Building - Commercial & 3+ Multi-Family 229; Partial Demolition - Commercial & 3+ Multi-Family 219; Partial Demolition - 1 and 2 Family Dwelling 113.
- **Fields kept:** `CaseId`, `CaseType`, `MainParcel`, `AddressDisplay`, records as returned. In detail: The cache record has 39 keys; 18 hold a value: `CaseId`, `CaseNumber`, `CaseTypeId`, `CaseType`, `CaseWorkclassId`, `CaseWorkclass`, `CaseStatusId`, `CaseStatus`, `ProjectName` (3 records), `IssueDate`, `ApplyDate`, `ExpireDate`, `FinalDate`, `Address`, `AddressDisplay`, `ModuleName`, `MainParcel`, `Highlights`. The bake reads `CaseId`, `CaseNumber`, `CaseType`, `CaseStatus`, `ApplyDate`, `IssueDate`, `FinalDate`, `MainParcel`, `AddressDisplay` and `Address` (`permitFields`, `scripts/lib/property-status.mjs`; `PermitRecord`, `scripts/lib/city-records.mjs`); a permit's year is the year of `FinalDate`, else `IssueDate`, else `ApplyDate`.
- **Field notes:** A permit counts as a whole-building demolition when it is not a partial demolition, not an accessory structure and its `CaseStatus` is Finaled, Torn Down or Complete (`isDemolitionPermit`, `scripts/lib/property-status.mjs`). The bake does not mark a lot demolished when the lot looks rebuilt: the county year built is later than the permit year, or the lot has a licence in force or a homestead flag today, or the county still lists a building value on it and the permit is from an earlier year than the county capture (1,933 lots with a demolition on record were not marked for these reasons, 523 were marked, `status.demolition`). `CaseStatus` counted from the cache: Finaled 2,954; Torn Down 1,062; Issued 161; Void 36; Expired Permit 33; Withdrawn 19; Complete 15; Expired Application 12; In Review 5; Closed with No Final Inspection 4; Letter of Completion 4; Closed 4; Awaiting Applicant Response 3; Awaiting Review 3; Fees Due 2; Unresolved Violation 1; Revoked Permit 1. Torn Down and Finaled are permit outcomes, not an inspection of the lot. `CaseWorkclass` values: C Wrecking 2,450; CS Accessory Structure 796; CS 1 or 2 Unit Dwelling 512; CS Partial Demolition 327; CS 3+ Multi-Family & Commercial 229; CS Residential Partial Demolition 5. The meaning of the "C Wrecking" prefix is not documented in the records. A permit for an accessory structure (a garage or shed) is not a demolition of the house. `ApplyDate` runs 1994-12-05 to 2026-11-25; `IssueDate` is filled on 4,228 records; `FinalDate` on 4,027 (2011-11-28 to 2026-11-24).
- **Join keys:** `MainParcel` joins to `COUNTY_PIN` of `county-lots` (the bake falls back to a street address that only one lot has; 18 permits were placed that way).
- **Coverage:** Duluth city permits whose type names a wrecking or demolition and that the keywords found, 1994-12-05 to 2026-11-25.
- **Freshness:** Captured 2026-11-30. Declared interval 7 days (cadence `weekly`), due again after 2026-12-07. The manifest's provenance is `capture`: a live run of the capture script on 2026-11-30 (9 search requests; keywords wrecking and demolition) read the same 4,319 records, CaseIds and type counts as the earlier probe's file (`scripts/capture-demolition-permits.mjs`, header).
- **Terms:** Not stated by the portal; public records of the city; credit "City of Duluth, MN (licence and permit portal, wrecking and demolition permits)". Credit line the page shows: "City of Duluth, MN (licence and permit portal, wrecking and demolition permits), captured 2026-11-30" (`public/property/parcels.json`, `credits`).
- **In this repo:** Capture `scripts/capture-demolition-permits.mjs` (`npm run capture:demolition-permits`); fetched through the updater (`node scripts/update.mjs --only demolition-permits-city`); pinned `data/cache/demolition-permits.json` (git-ignored cache, 7,683,740 bytes, sha256 `1cca1a7f7523f09f9360a4aa79b78ce017a55e17a0a7448bec2cbf3c8af73f05`); manifest `data/raw/demolition-permits-inputs.json`; bake `scripts/build-property.mjs`; baked `public/property/building-parcels.bin` (git-ignored), `public/property/changes.json` (git-ignored), `public/property/parcels-table.json` (git-ignored), `public/property/parcels.json` (git-ignored), `public/property/premises.json` (git-ignored); read by `src/property/contract.ts`; `--verify-only` pins an existing cache; helper `scripts/lib/city-records.mjs`; the bake applies the rule in `scripts/lib/property-status.mjs` and writes into `property-table-derived`; tests `test/property-status.test.ts`.
- **Limits:** A permit is an application and its outcome, not proof that a building came down or when. Keyword matches only. A partial demolition leaves a building standing. The lot data (`county-lots`) is a snapshot of one date, so a lot demolished after that date or before the county updated its record can disagree with the permit.

## County tax-forfeit lots

- **Key:** tax-forfeit-county
- **What it is for here:** Marks the lots the county lists as tax-forfeit land, and the lots marked delinquent or projected to forfeit, as a recorded designation for the lot's status (county-held) and its flags (see `property-table-derived`).
- **Publisher:** St. Louis County, Minnesota, Enterprise GIS (Open Data service).
- **Source:** `https://gis.stlouiscountymn.gov/server2/rest/services/GeneralUse/Open_Data/MapServer/7`, layer "Parcels" (the manifest's own name for it; `data/raw/tax-forfeit-inputs.json`). Two queries: `Ownership='Tax Forfeit' AND PRCL_NBR like '010-%'`, and `PRCL_NBR like '010-%' AND (DELINQUENT='Y' OR PRJ_FORF_YR IS NOT NULL)` (`scripts/lib/tax-forfeit.mjs`). Duluth lot numbers start with `010-`.
- **Access:** Kind `paged`; page size 2,000; host `stlouis-county`: one request at a time, at least 1.5 s between requests, a failed request asked once more after 10 s, stops at once on 403 or 429; at most 6 requests in a full run; no key or account. Captured by `scripts/capture-tax-forfeit.mjs`; the layer's query operation only, no geometry, 2,000 per page, ordered by `OBJECTID`, one request at a time 1.5 s apart, a failed page tried once more after 10 s; a 403 or 429 stops it; no key or account.
- **Unit of record:** One lot (a parcel record without geometry).
- **Count:** 4,354 records captured 2026-11-30 (`data/raw/tax-forfeit-inputs.json`): 3,738 forfeited records (counted from `data/cache/tax-forfeit.json`: 3,723 distinct lot numbers) and 616 tax-marked records. The bake matched all 3,738 and all 616 to a lot (`public/property/parcels.json`, `status.sources`) and marked 3,718 lots county-held (`perStatus`; a lot with a higher-ranked status, such as demolished or condemned, takes that status instead). Of the 616 tax-marked lots, all 616 are delinquent and 552 also carry a projected forfeiture year (counted from the cache). The table's flag counts are 618 delinquent and 553 projected forfeiture (`status.flags`), two and one more than those records; this index does not explain the difference.
- **Fields kept:** `PRCL_NBR`, `Ownership`, `DELINQUENT`, `PRJ_FORF_YR`. In detail: `PRCL_NBR` (the lot number), `Ownership`, `DELINQUENT`, `PRJ_FORF_YR` (`outFields` of the manifest). Baked: only through the lot's status and `flags` (bit 1 delinquent, bit 2 projected forfeiture) and `forfeitYear` (the projected year, 0 when none) (`src/property/contract.ts`).
- **Field notes:** `Ownership = 'Tax Forfeit'` is the county's own recorded value. `DELINQUENT` holds `Y` on every tax-marked record here. `PRJ_FORF_YR` is an integer year; the values run from 2026 to 3000, so the top of the range is almost certainly a placeholder and not a year (counted from the cache). The county's exact definitions of delinquent and projected forfeiture are not recorded in this repository. The two lists do not overlap: no tax-marked lot is on the forfeited list.
- **Join keys:** `PRCL_NBR` joins to `COUNTY_PIN` of `county-lots` (all matched, so the lot number form is the same).
- **Coverage:** Duluth lots (lot numbers starting `010-`) in St. Louis County. Not covered: other tax districts, and Wisconsin.
- **Freshness:** Captured 2026-11-30. Declared interval 7 days (cadence `weekly`), due again after 2026-12-07. The county edits at any time.
- **Terms:** Not stated on the layer; published by the county as Open Data; credit "St. Louis County, MN - Enterprise GIS (Open Data service, Parcels layer)". Credit line the page shows: "St. Louis County, MN - Enterprise GIS (Open Data service, Parcels layer), captured 2026-11-30" (`public/property/parcels.json`, `credits`).
- **In this repo:** Capture `scripts/capture-tax-forfeit.mjs` (`npm run capture:tax-forfeit`); fetched through the updater (`node scripts/update.mjs --only tax-forfeit-county`); pinned `data/cache/tax-forfeit.json` (git-ignored cache, 250,007 bytes, sha256 `42f7b56886e0f05cda8fc89920d0366722dc76a72f2281f0b0edf2e4d8a20cc5`); manifest `data/raw/tax-forfeit-inputs.json`; bake `scripts/build-property.mjs`; baked `public/property/building-parcels.bin` (git-ignored), `public/property/changes.json` (git-ignored), `public/property/parcels-table.json` (git-ignored), `public/property/parcels.json` (git-ignored), `public/property/premises.json` (git-ignored); read by `src/property/contract.ts`; rules `scripts/lib/tax-forfeit.mjs`; the manifest holds no lot number, name or address; the bake uses `buildForfeitMap` (`scripts/lib/property-status.mjs`) and writes into `property-table-derived`.
- **Limits:** A designation with no date in these fields: it says the county lists the lot as forfeit land, not since when. It is not an occupancy statement. A lot sold or redeemed after the capture still shows.

## City council liquor licence list

- **Key:** liquor-council-list
- **What it is for here:** The only public, machine-readable list of liquor licences in Duluth. The Licensed premises mode of the property layer colours lots by licence category, marks them, lists every licence and shows a lot's licences on its card (see `property-table-derived`).
- **Publisher:** City of Duluth, city council, through its Legistar system (the council's public web API).
- **Source:** `https://webapi.legistar.com/v1/duluth-mn/matters` (the matters whose title holds "LIQUOR LICENSE RENEWALS", newest first), `matters/{id}/attachments`, and the attachment itself, an `.xlsx` workbook on `https://duluth-mn.legistar1.com/duluth-mn/attachments/` (`data/raw/liquor-licences-inputs.json`). On 2026-11-30 the newest renewal resolution was matter 13045, file 26-0541R, introduced 2026-06-05, "RESOLUTION APPROVING 2026/2027 LIQUOR LICENSE RENEWALS", attachment 15566 "Liquor Licenses Up for Renewal 2026" (17,603 bytes). A second request lists the matters whose title holds "LIQUOR" and that were introduced since 2025-01-01. The newest renewal resolution is found by its title, never by a fixed id (`pickRenewalMatter`, `scripts/lib/liquor-licences.mjs`).
- **Access:** Kind `chained`; host `legistar-api`: one request at a time, at least 1.3 s between requests, a failed request asked once more after 10 s, stops at once on 403 or 429; host `legistar-files`: one request at a time, at least 1.3 s between requests, a failed request asked once more after 10 s, stops at once on 403 or 429; at most 8 requests in a full run; no key or account. Captured by `scripts/capture-liquor-licences.mjs` (`npm run capture:liquor-licences`): four GET requests (the renewal search, the attachment list, the workbook, the matters), one at a time and at least 1.3 s apart, each asking for named fields only (`$select`). A 403 or 429 stops the capture at once; any other failure is tried once more after 10 s. No key or account. The workbook is read with a small zip and XML reader written for this project (`readZip`, `sheetRows`); no dependency was added.
- **Unit of record:** One licence (a row of the workbook) and, separately, one council matter.
- **Count:** 176 records captured 2026-11-30 (`data/raw/liquor-licences-inputs.json`), in 8 categories (On Sale Intoxicating 96; Combination Wine & Beer 21; Off Sale 3.2% Malt Liquor 18; Off Sale 17; Brewer/Microdistiller/Cidery 12; On Sale Club 7; On Sale Theater 3; On Sale 3.2% Malt Liquor 2), of which 18 rows carry an address note; and 62 liquor-titled council matters since 2025-01-01 (4 of them in the 90 days before the capture). The bake placed 91 of the 176 licences on 84 lots (12 by address, 78 by the name of an OpenStreetMap place, 1 by a council matter); 4 are ambiguous and 81 are unmatched (`public/property/parcels.json`, `liquor`).
- **Fields kept:** `MatterId`, `MatterFile`, `MatterTitle`, `MatterTypeName`, `MatterStatusName`, `MatterIntroDate`, `MatterAttachmentId`, `MatterAttachmentName`, `MatterAttachmentHyperlink`, `MatterAttachmentIsHyperlink`. In detail: Per licence: category, licensee, trade name (the workbook's DBA column), address note, sheet row. Per matter: `MatterId`, `MatterFile`, `MatterTitle`, `MatterTypeName`, `MatterStatusName`, `MatterIntroDate` (the six fields of `MATTER_FIELDS`). Baked (`premises.json`): category, trade name, licensee, lot, method, near flag, point; nothing else.
- **Field notes:** The category is the section header of the sheet ("On Sale Intoxicating Licensee Name"; one header is spelled "Liecensee"), the licensee is column A, the trade name column B ("DBA") and the address note column C. An address note is a full street address on some rows, only a street name or a district on others ("Woodland", "307 Canal Park"). A trade name is sometimes the company and the licensee the shop (at least one row has them swapped) and a few are misspelled; the bake keeps them as written. The council also keeps a staff e-mail address on a matter record and a staff name in the workbook's document properties: neither is requested or read, and the matter schema is strict, so an answer that carries one fails the capture. Matter titles run over several lines and are kept on one.
- **Join keys:** None. A licence has no licence number and no lot number. The bake places it on a lot by three methods in this order, and records the method: the row's own address note when one lot has that address; the trade name (then the licensee name) matched to a named place of `places-osm` and that place's point put on the lot that holds it (else the nearest lot within 25 m, flagged); or a council matter whose title (not a temporary licence) names the business and a street address that one lot has (`scripts/lib/liquor-match.mjs`). Only lots with a lot number starting `010-` (the City of Duluth) can hold a licence.
- **Coverage:** Licences of the City of Duluth that were up for renewal in the 2026/2027 cycle (the renewal date in the agenda title is 8/31/2026).
- **Freshness:** Captured 2026-11-30. Declared interval 7 days (cadence `weekly`), due again after 2026-12-07. The council posts a new list each June; a licence issued, transferred or ended after that appears only as a council matter, not on the list.
- **Terms:** Public record published by the city council; no licence text is stated by the service; credit "City of Duluth city council (Legistar)". Credit line the page shows: "City of Duluth city council (Legistar), captured 2026-11-30: the yearly liquor licence renewal list (council file 26-0541R, 2026-06-05)" and a warning that a placement can be wrong (`public/property/parcels.json`, `credits`).
- **In this repo:** Capture `scripts/capture-liquor-licences.mjs` (`npm run capture:liquor-licences`); fetched through the updater (`node scripts/update.mjs --only liquor-council-list`); pinned `data/cache/liquor-licences.json` (git-ignored cache, 36,663 bytes, sha256 `d2891cf42bce0687b86b5cc4d6773364c1d4bc0765ab2224a31e52a769c90fec`); manifest `data/raw/liquor-licences-inputs.json`; bake `scripts/build-property.mjs`; baked `public/property/building-parcels.bin` (git-ignored), `public/property/changes.json` (git-ignored), `public/property/parcels-table.json` (git-ignored), `public/property/parcels.json` (git-ignored), `public/property/premises.json` (git-ignored); read by `src/property/contract.ts`, `src/property/premises.ts`; rules `scripts/lib/liquor-licences.mjs` and `scripts/lib/liquor-match.mjs`; the manifest holds the matter's file number and day, the workbook's address, size and sha256, and counts, and no licensee, trade name or address; the bake also writes the liquor columns of `property-table-derived`; page-side schemas `src/property/contract.ts` (`PremisesJsonSchema`) and rules `src/property/premises.ts`; tests `test/liquor-licences.test.ts`, `test/liquor-match.test.ts`, `test/premises-*.test.ts`. The real workbook is not committed (its document properties name a staff member and a folder); the tests build a synthetic workbook of the same layout.
- **Limits:** Occupant capacity (capacity ratings) is published nowhere as data (see "Not available or not used"). The list gives no licence number, no expiry beyond the renewal cycle and no lot, so a placement is by name or address note and can be wrong: 81 of 176 licences are not placed at all, mostly because the business is not on OpenStreetMap under that name, and the matcher does no fuzzy matching (a misspelled trade name is not matched). A licence placed by the name of a place sits where a contributor put that place. A lot can carry several licences (a bar that also brews). Of the 78 licences placed by the name of a place, 58 had a house number on the place to compare with the lot's: 42 agree, 10 are within ten numbers and 6 differ (counted from the bake output of 2026-11-30, not a published figure). The state's own lookup is closed to automated search and is not used.

## OpenStreetMap named places

- **Key:** places-osm
- **What it is for here:** The names and positions of bars, restaurants, shops, hotels, breweries and similar places, so a liquor licence's trade name can be matched to a place and the place's point put on a lot (see `liquor-council-list`).
- **Publisher:** OpenStreetMap contributors, read through the Overpass API.
- **Source:** `https://overpass-api.de/api/interpreter`; one query for the map box, nodes and ways with a `name` and one of: `amenity` bar, pub, restaurant, cafe, fast_food, nightclub, biergarten, theatre, cinema, casino, social_club; `shop` alcohol, convenience, supermarket, wine, beverages; `craft` brewery, distillery, winery, cidery; any `club`; `tourism` hotel, motel; `leisure` bowling_alley, golf_course (the query as sent is in `data/raw/places-inputs.json`; `PLACE_QUALIFIERS`, `scripts/lib/places.mjs`).
- **Access:** Kind `overpass`; host `overpass-main`: one request at a time, at least 5 s between requests, a failed request asked once more after 60 s, stops at once on 403 or 429; at most 2 requests in a full run; no key or account. Captured by `scripts/capture-places.mjs` (`npm run capture:places`); one Overpass request, `out tags center;`, never `out meta`. A busy or refused answer is waited out once, for 60 s; a second refusal stops the capture.
- **Unit of record:** One named OpenStreetMap node or way.
- **Count:** 434 records captured 2026-11-30 (`data/raw/places-inputs.json`); 209 nodes and 225 ways, database snapshot 2026-11-30T18:30:51Z. By tag: restaurant 110, fast_food 70, convenience 47, cafe 42, bar 37, hotel 37, supermarket 18, alcohol 13, theatre 12, motel 12, pub 9, brewery 7, golf_course 7, cinema 4, and a few others (counted from `data/cache/places-osm.json`). 266 carry a house number and a street; 15 an `alt_name`, 168 a `brand`, 1 an `old_name`.
- **Fields kept:** `name`, `alt_name`, `old_name`, `brand`, `addr:housenumber`, `addr:street`. In detail: Node or way, id, the tag that qualified it (`key=value`), `name`, `alt_name`, `old_name`, `brand`, `addr:housenumber`, `addr:street` and the position (a way's centre). Every other tag, and every attribute of the contributors' editing (user, uid, changeset, time stamp, version), is dropped or refused.
- **Field notes:** A way is given by its centre point. A place with several qualifying tags records the first in the order of the list above. The matcher reads the name, each part of `alt_name` (`;` separates), `old_name` and `brand` as the place's names.
- **Join keys:** The type and id of the element identify a place. A place joins to `county-lots` by position (its point inside a lot outline, else the nearest lot within 25 m) and to `liquor-council-list` by normalised name. Not baked into any page file.
- **Coverage:** The map box (west -92.45, east -91.85, south 46.60, north 46.95), which includes Superior, Wisconsin; a place there is on no Duluth lot and is never used.
- **Freshness:** Captured 2026-11-30. Declared interval 7 days (cadence `weekly`), due again after 2026-12-07.
- **Terms:** ODbL; credit "OpenStreetMap contributors" (the page shows "© OpenStreetMap contributors"; `public/property/parcels.json`, `credits`).
- **In this repo:** Capture `scripts/capture-places.mjs` (`npm run capture:places`); fetched through the updater (`node scripts/update.mjs --only places-osm`); pinned `data/cache/places-osm.json` (git-ignored cache, 89,430 bytes, sha256 `752c2a5bb77cfc269abda4568e149fe313062e0e8f70b9f68a0b412aee2c6d68`); manifest `data/raw/places-inputs.json`; bake `scripts/build-property.mjs`; baked `public/property/building-parcels.bin` (git-ignored), `public/property/changes.json` (git-ignored), `public/property/parcels-table.json` (git-ignored), `public/property/parcels.json` (git-ignored), `public/property/premises.json` (git-ignored); read by `scripts/lib/liquor-match.mjs`; rules `scripts/lib/places.mjs`; tests `test/places-capture.test.ts`, `test/liquor-match.test.ts`.
- **Limits:** Contributor-mapped, and only 434 named places of these kinds are mapped in the whole box. Many licensed businesses are not mapped, or are mapped under another name, so most unmatched licences are a gap in this dataset and not in the council's list. A place can be mapped on the wrong lot (one licensed bar is mapped on a lot whose street number differs from its own address tag). Not an authority for where a business is.

## Derived property table and building link

- **Key:** property-table-derived
- **What it is for here:** The three baked files the page loads for the property layer: the lot table, the owner groups and the building-to-lot link. They are the only property files the page reads.
- **Publisher:** not applicable: derived by this project; each source keeps its publisher and credit (inputs: `county-lots`, `rental-licences-city`, `inspections-city`, `demolition-permits-city`, `tax-forfeit-county`, `liquor-council-list`, `places-osm`, `buildings-overture`).
- **Source:** `scripts/build-property.mjs`, reading `data/cache/parcels-stlouis.ndjson`, `data/cache/rental-licences.json`, `data/cache/inspections.json`, `data/cache/demolition-permits.json`, `data/cache/tax-forfeit.json`, `data/cache/liquor-licences.json`, `data/cache/places-osm.json`, `public/terrain/duluth-buildings.bin` and `public/terrain/duluth.json`. The status columns are made only when all three status sources are present, else none; the liquor columns and `premises.json` are made only when the council's liquor list is present (`scripts/build-property.mjs`, header).
- **Access:** Baked by `npm run build:property`; run after a refresh by `npm run refresh:property`. The page loads the files from `public/property/`.
- **Unit of record:** Three files. `parcels-table.json`: one columnar row per county map feature (a lot number on several features has several rows; the `piece` column says which row is the lot's primary row). `parcels.json`: the sidecar (counts, credits, input hashes, cache block). `building-parcels.bin`: one little-endian `Uint32` per building record of `duluth-buildings.bin`, the index of the lot the building stands on, or `0xffffffff` (`NO_PARCEL`) for none.
- **Count:** On 2026-11-30 (`public/property/parcels.json`): 68,378 lots (`counts.lots`, distinct lot numbers) on 69,214 table rows (`counts.features` and `counts.parcels`, one per county map feature), so 836 rows are a further piece of a lot counted on another row (`counts.piecesOfRepeatedLots`, from 365 repeated lot numbers); 36,392 owner groups; 90,142 buildings, 62,224 linked to a lot; 3,802 lots marked as licensed rentals (`RENTAL_LICENSED`); 7,886 lots marked as stand-in rentals (`RENTAL_STAND_IN`); 3,903 licences in force; 3,897 of them matched to a lot (3,896 by number, 1 by address); 6 unmatched. The matched licences exceed the licensed lots by 95 because a lot keeps only its one best licence. Lots per status (`status.perStatus`): demolished 523; condemned 51; vacant 33; county-held 3,703; rental 3,781; homestead 33,028; unknown 27,259 (68,378 in all). 21 condemned or vacant lots also carry an active rental licence (`condemnedOrVacantAlsoLicensed`). Every count and total here, and every owner total, is over distinct lot numbers (the table's primary rows); only `counts.parcels` and `counts.features` count rows.
- **Fields kept:** Lot columns: `pin`, `addr`, `owner` (an index into `owners`), `emvTotal`, `emvLand`, `emvBldg`, `yearBuilt`, `units`, `useClass` (an index into `useClasses`), `homestead`, `saleYear`, `saleValue`, `finSqFt`, `rental`, `cx`, `cy`, `hw`, `hh`, and optionally `licType`, `licStatus`, `licHolder`, `licStatuses` (the licence columns) and `status`, `statusDate`, `statusNote`, `flags`, `forfeitYear`, `statuses` (the status columns) and `piece` (0 for a lot's primary row, 1 for a further piece of it) and optionally `liquor`, `liquorTypes`, `liquorCategories` (the liquor columns) (`src/property/contract.ts`). Owner group: `name`, `aliases`, `mail`, `parcels`, `units`, `value`, `rentalParcels`, `rentalUnits`, `rentalValue`. `premises.json` (one record per licence of `liquor-council-list`, in the council's order): `category` (an index into the file's `categories`), `trade`, `licensee`, `lot` (the lot's primary row, or -1), `method` (`address`, `place-name`, `matter-address`, `ambiguous`, `unmatched`), `near` (1 when the nearest lot within 25 m was taken), `point` (1/8 pixel of the inner grid, null when not placed); the file also carries the renewal matter's file number and day.
- **Field notes:** `status` is one designation per lot, the first match in this order (`STATUSES`, `scripts/lib/property-status.mjs`): demolished (a finished whole-building wrecking permit or a rental licence record with status Torn Down, unless the lot looks rebuilt); condemned (the latest condemnation-family inspection is a Placard); vacant (an open vacant-building or board-up inspection, or a licence record with status Vacant); county-held (listed as tax forfeit land); rental (a licence in force); homestead (the county's homestead flag); unknown. `statusDate` is the year of the deciding record (0 for none), `statusNote` is short plain text naming that record, `forfeitYear` is the county's projected forfeiture year (0 for none). `flags` bits: 1 delinquent tax, 2 projected forfeiture, 4 an older demolition on record, 8 a condemnation inspection on record that is now closed. Condemned and vacant are stand-ins read from inspection results; the city publishes neither list. "Unknown" is the absence of any of the six designations, not a finding. `rental`: 0 not a rental, 1 licensed (a licence in force matches the lot), 2 stand-in. The stand-in is a guess: a residential lot with no homestead flag and no licence in force (`standInRental`, `scripts/lib/property.mjs`). Residential use classes (the county's `USECLASS1` text): Residential 1 unit; Residential 2-3 units; Residential Non-hstd 1-3 Units not 4bb; Residential 1-3 units Previously SRR; Non-Homestead Qualifying Single Res Unit; Apartment (4 or more units); Qual Low Income Rental Housing - 4+ units; Short Term Rental (`RESIDENTIAL_CLASSES`, `scripts/lib/property.mjs:405`). The sidecar's `rentalBasis` is `roster` when the licence roster was present, else `stand-in`. Owner totals count licensed lots on a roster basis and stand-in lots otherwise (`rankOwners`). Owners are sorted by rental lots, then rental units, then value, largest first, ties by name in code-unit order. `piece`: for each distinct lot number one row is primary, the one with the largest `emvTotal` (a tie goes to the lowest `OBJECTID`; no lot differed in `EMV_TOTAL`, so the lowest `OBJECTID` decided all 365), and the other rows are pieces; a piece takes the primary row's whole record (owner, values, licence, status, flags, and the sale value) and keeps only its own box `cx`, `cy`, `hw`, `hh`, so a click on any piece opens the same record, and the licences and the city and county records are placed on the primary rows only. 396 of the 836 pieces have exactly the box of an earlier row of the same lot (counted from the table); the page draws one ground box for such rows. Money is whole US dollars; a missing number is 0 and a missing text is ''. `liquor` is the number of licences placed on the lot, `liquorTypes` a bit mask over `liquorCategories` (bit i for category i of the council's list), and every piece of a lot carries its lot's values; a lot's licence count and mask are counted over primary rows (`scripts/build-property.mjs`). Positions are integers of 1/8 pixel of the inner grid, x east, y south.
- **Join keys:** Row index in the table is the map feature's index; the entry at building index i in `building-parcels.bin` is a row index into the table (a building links to the row whose outline holds its centre, so a lot with several pieces can have buildings on any of them). `pin` joins to every lot-number key in the join map.
- **Coverage:** Lots of the Minnesota side of the map box; buildings of the whole box, 69% of which fall on a lot.
- **Freshness:** Cadence `manual`: no request, rebuilt by its bake. Baked 2026-11-30 from captures of 2026-11-30. The sidecar records the sha256 of each input and each code file; `npm run refresh:property` runs the bake again when a source is fetched, an input hash differs from the sidecar's or a baked file is missing.
- **Terms:** Inherits the terms of its sources; credit "see public/property/parcels.json, credits". The files are git-ignored because they carry names, mailing addresses and values; they are not stored in this repository and are built by `npm run refresh:property`, locally or by the deploy workflow. Credit lines: `public/property/parcels.json`, `credits`.
- **In this repo:** baked `public/property/parcels.json` (git-ignored cache); baked `public/property/parcels-table.json` (git-ignored cache); baked `public/property/building-parcels.bin` (git-ignored cache); baked `public/property/changes.json` (git-ignored cache); baked `public/property/premises.json` (git-ignored cache); bake `scripts/build-property.mjs`; read by `src/property/contract.ts`; rules `scripts/lib/property.mjs` and `scripts/lib/property-status.mjs`; cache policy `scripts/lib/cache-policy.mjs`; refresh `scripts/refresh-property.mjs`; all of these files are built by `npm run refresh:property` (on the live site by the deploy workflow); the page-side schemas are `ParcelsJsonSchema`, `ParcelTableSchema` and `PremisesJsonSchema` in `src/property/contract.ts`, and the rules are `src/property/premises.ts`; tests `test/property-*.test.ts` and `test/premises-*.test.ts`.
- **Limits:** Every limit of its sources applies. One lot number can have several rows (map pieces): the rows are not lots, every count and total is over distinct lot numbers, and a piece's sale value is the primary row's, not its own. Units are the county's count with a licence-type floor where the county gives 0, so a unit total mixes counts and floors. Owner groups are a grouping rule and not owners. The stand-in mark is not a licence. A status is a designation with a year, not an observation: no dataset says whether anyone lives in a lot's building today. The status places each city record on a lot by lot number, else by an address that only one lot has, so the unmatched records (34 inspections, 417 permits) are not on any lot. The lot table keeps a box, not an outline.

---

# Group: Streets, paths and water

## TIGERweb roads and railroads

- **Key:** roads-rail-tiger
- **What it is for here:** Draws the interstates, US and state highways and the railroads, and Lake Avenue to the Aerial Lift Bridge, as the map's main road and rail lines.
- **Publisher:** US Census Bureau, TIGER/Line, through the TIGERweb service.
- **Source:** `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer`, layers 2, 6, 9 and 8: layer 2 is the primary roads, layer 6 the secondary roads, layer 9 the railroads and layer 8 the local roads (Lake Avenue only) (`data/raw/roads-rail-tiger-inputs.json`).
- **Access:** Kind `document`; host `tigerweb`: one request at a time, at least 1 s between requests, a failed request not repeated, stops at once on 403 or 429; at most 4 requests in a full run; no key or account. Captured through the updater (`node scripts/update.mjs --only roads-rail-tiger`; `scripts/capture-lines.mjs` is a wrapper over it): one GET per layer, one request at a time and 1 s apart, no repeat of a failed request, the map box as an envelope, `outFields` limited to what the bake reads, `f=geojson`. Layer 8 is asked for a small box round the Aerial Lift Bridge and the names `Lake Ave S` and `S Lake Ave`.
- **Unit of record:** One road or rail segment (a line feature).
- **Count:** 703 records captured 2026-11-30 (`data/raw/roads-rail-tiger-inputs.json`) in all four layers (the answers were byte for byte those of the earlier captures): layer 2, 14 features; layer 6, 103; layer 9, 583; layer 8, 3. Baked (`public/terrain/duluth-lines.json`): 61 roads, 570 rail lines, 304 bridges.
- **Fields kept:** `NAME`, `RTTYP`, `MTFCC`. In detail: Roads `NAME`, `RTTYP`, `MTFCC`; railroads `NAME`, `MTFCC`. Baked: a road's `ref` (for example "I-35", "US 53", "MN 61") and `class` (`interstate`, `us`, `state`, `street`); a rail line's `operator` (BNSF, CN, CPKC, UP, North Shore Scenic, other) from its `NAME` (`railOperator`, `scripts/lib/lines.mjs`).
- **Field notes:** `RTTYP` is the route type; only type I, U and S roads are kept, and a state route number is mapped to its state by a committed table (an unknown number stops the bake). County and municipal roads are dropped. Where two kept routes run on identical geometry only the higher class is kept (I-535 and US 53 over the Blatnik Bridge). The request asks for no generalisation; the bake simplifies to 10 m.
- **Join keys:** none; by position only.
- **Coverage:** The map box, roads and rail that meet it. Not covered: local streets (`ways-osm` covers them).
- **Freshness:** Captured 2026-11-30. Declared interval 180 days (cadence `quarterly`), due again after 2027-05-29. The page does not refresh it; it changes when the capture is run again.
- **Terms:** Public domain; credit "US Census Bureau TIGER/Line" (the page shows "Highways and railroads: US Census Bureau TIGER/Line."; `src/ui/sources.ts`, `LINES_CREDIT`).
- **In this repo:** Capture `scripts/capture-lines.mjs` (`npm run capture:lines`); fetched through the updater (`node scripts/update.mjs --only roads-rail-tiger`); pinned `data/raw/lines-roads-primary.geojson` (committed, 127,544 bytes, sha256 `dc646a756459423bcec2cff650e86e5ba2e476b6e1f7d5ddd82233baecd6f803`); pinned `data/raw/lines-roads-secondary.geojson` (committed); pinned `data/raw/lines-rail.geojson` (committed); pinned `data/raw/lines-streets-local.geojson` (committed); manifest `data/raw/roads-rail-tiger-inputs.json`; bake `scripts/build-lines.mjs`, `scripts/build-openspace.mjs`; baked `public/terrain/duluth-lines.json`, `public/property/paper-lanes.json`, `public/property/parks.json`; read by `src/scene/lineData.ts` (`LinesJsonSchema`).
- **Limits:** A drawing layer, not a road inventory: generalised, clipped to the grid, no street names for local roads. It cannot say who maintains a road.

## OpenStreetMap bridges

- **Key:** bridges-osm
- **What it is for here:** Draws road and rail bridges, including the five named landmark bridges (Aerial Lift, Blatnik, Bong, Oliver and Grassy Point), and says which cross water.
- **Publisher:** OpenStreetMap contributors, read through the Overpass API (the OpenStreetMap Foundation project).
- **Source:** `https://overpass-api.de/api/interpreter` and `https://overpass.kumi.systems/api/interpreter`. The query asks for ways with a `bridge` tag other than `no` that are `highway` motorway, motorway_link, trunk, trunk_link, primary, secondary or tertiary, or `railway` rail, narrow_gauge or preserved, inside the map box, with `out geom tags;` (`data/raw/bridges-osm-inputs.json`).
- **Access:** Kind `overpass`; host `overpass-main`: one request at a time, at least 5 s between requests, a failed request asked once more after 60 s, stops at once on 403 or 429; host `overpass-kumi`: one request at a time, at least 5 s between requests, a failed request not repeated, stops at once on 403 or 429; at most 3 requests in a full run; no key or account. Captured through the updater (`node scripts/update.mjs --only bridges-osm`; `scripts/capture-lines.mjs` is a wrapper over it); one Overpass request to the main server, asked once more after 60 s when it is refused or fails, then the source stops. Never `out meta`, so no user, uid, changeset or timestamp is received.
- **Unit of record:** One OpenStreetMap way (a bridge segment).
- **Count:** 327 records captured 2026-11-30 (`data/raw/bridges-osm-inputs.json`); the file is the answer as received, header included, so it records the server's database time (2026-11-30T20:47:38Z) and its bytes differ on every capture although the ways did not (the same 327 ways as the capture of 2026-11-28). Baked: 304 bridges, 41 over water (`public/terrain/duluth-lines.json`).
- **Fields kept:** the answer as returned (out geom tags). In detail: The capture pins every tag of every way (108 distinct tag keys in the committed file, counted from it) and the geometry. The bake reads `highway`, `bridge`, `bridge:name`, `name` (`scripts/lib/lines.mjs`). Baked: `kind`, `name`, `movable`, `lengthKm`, `overWater`, `landmark`, `ways` (the OpenStreetMap way ids), `points`.
- **Field notes:** A bridge with a deck per direction has an entry per deck. `overWater` is true when any vertex sits on a cell at or below the water level plus 1 m. Free-text tags such as `note` and `fixme` are pinned as received (the seams manifest lists this as an open gap, `docs/contract-seams.json`, `hand-raw-bridges`).
- **Join keys:** none; the baked bridge keeps the OpenStreetMap way ids it was chained from. By position otherwise.
- **Coverage:** Major road and rail bridges in the map box. Not covered: bridges of local streets, pedestrian bridges.
- **Freshness:** Captured 2026-11-30. Declared interval 90 days (cadence `quarterly`), due again after 2027-02-28. OpenStreetMap is edited continuously.
- **Terms:** ODbL; credit "OpenStreetMap contributors". The page credit: "Bridges, airport runways, taxiways and aprons: OpenStreetMap contributors (ODbL).".
- **In this repo:** Capture `scripts/capture-lines.mjs` (`npm run capture:lines`); fetched through the updater (`node scripts/update.mjs --only bridges-osm`); pinned `data/raw/lines-bridges-osm.json` (committed, 250,805 bytes, sha256 `caa8a24717788f5aec1132cf96554895c50210bb105de2a3d15f7d7d2b4248d1`); manifest `data/raw/bridges-osm-inputs.json`; bake `scripts/build-lines.mjs`; baked `public/terrain/duluth-lines.json`; read by `src/scene/lineData.ts`.
- **Limits:** Whatever contributors have tagged; completeness and the `bridge` and `name` tags vary by place. Not a bridge inspection record.

## OpenStreetMap ways: streets, alleys and paths

- **Key:** ways-osm
- **What it is for here:** Draws every ordinary street, and the alleys, service roads, footpaths, tracks, steps and cycleways, which no other layer draws. Also used by the paper-lane rule as built roads.
- **Publisher:** OpenStreetMap contributors, read through the Overpass API.
- **Source:** `https://overpass-api.de/api/interpreter`, the query `way["highway"]` in the map box (with the stream and river ways of `streams-osm` in the same answer) with `out tags geom;` (`data/raw/ways-inputs.json`).
- **Access:** Kind `overpass`; host `overpass-main`: one request at a time, at least 5 s between requests, a failed request asked once more after 60 s, stops at once on 403 or 429; at most 2 requests in a full run; no key or account. Captured by `scripts/capture-ways.mjs`; one Overpass request; a refused request (HTTP 429, 502, 504 or any non-2xx) is tried once more after 60 s.
- **Unit of record:** One OpenStreetMap way.
- **Count:** 30,609 features captured 2026-11-30 (`data/raw/ways-inputs.json`): 28,035 `highway` ways in the box (counted from `data/cache/ways-osm.json`) and 2,574 waterway ways in the same answer. Database snapshot 2026-11-30T15:42:51Z. Baked (`public/property/streets.json`, `public/property/ways.json`): 3,569 street lines and 7,219 way lines.
- **Fields kept:** `access`, `bicycle`, `bridge`, `foot`, `footway`, `highway`, `name`, `service`, `surface`, `tunnel`, `waterway`. In detail: The cache keeps per way the `id`, the tags in `WAY_TAG_KEYS` only (`access`, `bicycle`, `bridge`, `foot`, `footway`, `highway`, `name`, `service`, `surface`, `tunnel`, `waterway`; `scripts/lib/ways.mjs:69`) and the node positions. Baked: `class`, `points` (a street or way has no `name` in these files).
- **Field notes:** Streets by `highway` class: residential 2,676; unclassified 253; tertiary 332; secondary 199; primary 72; trunk 37; link roads fold into their base class (baked counts). Ways by class: alley 770; service 3,194; pedestrian 175; living_street 9; track 190; footway 1,645; path 688; steps 168; cycleway 380. Left out of the streets file: motorway (351), tunnels (7), and trunk, primary or secondary ways already drawn by `roads-rail-tiger` (110 + 51 + 571). Left out of the ways file: every road class drawn elsewhere (6,602), sidewalks and crossings (7,406), parking aisles, drive-throughs and driveways (4,846), tunnels (164) and 40 of another class. A way is "already drawn" when 70% of points sampled every 30 m lie within 20 m of a baked highway route; it is cut where 30% to under 70% do.
- **Join keys:** none; by position only.
- **Coverage:** The map box (Duluth, Superior and surroundings), clipped to the inner grid. Not covered: the outer disc.
- **Freshness:** Captured 2026-11-30. Declared interval 90 days (cadence `quarterly`), due again after 2027-02-28. Database snapshot 2026-11-30T15:42:51Z. OpenStreetMap is edited continuously.
- **Terms:** ODbL; credit "OpenStreetMap contributors". Page credit: "Streets, alleys, footpaths, tracks, cycleways and streams outside the city: © OpenStreetMap contributors (ODbL)." (`src/ui/sources.ts`, `EXTRA_LINES_CREDIT`).
- **In this repo:** Capture `scripts/capture-ways.mjs` (`npm run capture:ways`); pinned `data/cache/ways-osm.json` (git-ignored cache, 9,903,461 bytes, sha256 `7ad48ed5e2ab556d74054360ecf3bc0e428103f0131bc444ce55ec0ed355b820`); manifest `data/raw/ways-inputs.json`; bake `scripts/build-ways.mjs`, `scripts/build-openspace.mjs`; baked `public/property/streams.json`, `public/property/streets.json`, `public/property/trails.json`, `public/property/ways.json`, `public/property/paper-lanes.json`, `public/property/parks.json`; read by `src/scene/extraLineData.ts`; rules `scripts/lib/ways.mjs`; `npm run build:ways` runs the ways bake.
- **Limits:** No street names in the baked files, no one-way or speed data, no ownership (public, county, city or private roads are not distinguished). An alley in OpenStreetMap is an alley in use, not a right-of-way on record.

## City trails

- **Key:** trails-city
- **What it is for here:** Draws the City of Duluth's official trails, coloured by their main use (hike, bike, multi-use, ski, other).
- **Publisher:** City of Duluth, Parks and Recreation.
- **Source:** `https://utility.arcgis.com/usrsvcs/servers/085f4309eec943a8998e801f7849b1b8/rest/services/Parks/TrailsDuluthService/MapServer/14` (`Parks/TrailsDuluthService/MapServer/14` on the city's ArcGIS gateway; `trails-city` in `scripts/lib/update/registry.mjs`).
- **Access:** Kind `document`; host `arcgis-utility`: one request at a time, at least 1.5 s between requests, a failed request asked once more after 10 s, stops at once on 403 or 429; at most 2 requests in a full run; no key or account. Captured by `scripts/capture-ways.mjs`; one query with `outFields` limited to four fields, `outSR=4326`, `f=geojson`, ordered by `OBJECTID`, one page (the layer's limit is 1,000).
- **Unit of record:** One trail segment (a line feature).
- **Count:** 800 records captured 2026-11-30 (`data/raw/trails-city-inputs.json`). Baked (`public/property/trails.json`): 739 lines (hike 330, multi 249, ski 100, bike 39, other 21).
- **Fields kept:** `Name`, `Hiking`, `MountainBiking`, `XCountrySkiing` (`TRAIL_FIELDS`, `scripts/lib/ways.mjs:20`). Baked: `class`, `name`, `points`.
- **Field notes:** The three use flags hold `Y` or `N`. Class rule (`trailClass`, `scripts/lib/ways.mjs:414`): hiking and mountain biking both `Y` is `multi`; mountain biking only is `bike`; hiking only is `hike`; cross-country skiing only is `ski`; none is `other`. A segment that allows both skiing and hiking is `hike` or `multi`, so `ski` means skiing only.
- **Join keys:** none; by position only.
- **Coverage:** Official city trails inside Duluth. Not covered: trails of other agencies, unofficial trails, and trails outside the city (`ways-osm` draws footways and paths).
- **Freshness:** Captured 2026-11-30. Declared interval 90 days (cadence `quarterly`), due again after 2027-02-28.
- **Terms:** No licence stated by the service; credit "City of Duluth". Page credit: "Official trails and streams inside the city: City of Duluth.".
- **In this repo:** Capture `scripts/capture-ways.mjs` (`npm run capture:ways`); fetched through the updater (`node scripts/update.mjs --only trails-city`); pinned `data/raw/ways-trails.json` (committed, 3,755,777 bytes, sha256 `df5a02fb3ef901c0fb5a7d06c21a01a25ff79775abe760b55e896e92577fc524`); manifest `data/raw/trails-city-inputs.json`; bake `scripts/build-ways.mjs`; baked `public/property/streams.json`, `public/property/streets.json`, `public/property/trails.json`, `public/property/ways.json`; read by `src/scene/extraLineData.ts`.
- **Limits:** The flags are the city's use flags, not a statement of legal access, surface or difficulty. The layer holds editor fields that the capture never requests.

## City streams

- **Key:** streams-city
- **What it is for here:** Draws the City of Duluth's stream segments, with trout streams marked apart.
- **Publisher:** City of Duluth (the TrakIT service).
- **Source:** `https://maps.duluthmn.gov/prodags/rest/services/TrakIT/TrakIT/MapServer/1` (`streams-city` in `scripts/lib/update/registry.mjs`).
- **Access:** Kind `paged`; page size 1,000; host `duluth-maps`: one request at a time, at least 3 s between requests, a failed request asked once more after 5 s, stops at once on 403 or 429; at most 5 requests in a full run; no key or account. Captured by `scripts/capture-ways.mjs`; three pages of 1,000, ordered by `OBJECTID`, `outFields` limited to two fields, `outSR=4326`, `f=geojson`, a 3 s pause between pages.
- **Unit of record:** One stream segment (a line feature).
- **Count:** 2,387 records captured 2026-11-30 (`data/raw/streams-city-inputs.json`). Baked: part of the 1,549 lines of `public/property/streams.json` (1,324 `stream`, 225 `trout`), together with `streams-osm`.
- **Fields kept:** `STRM_NAME`, `TROUT_FLAG` (`STREAM_FIELDS`, `scripts/lib/ways.mjs:21`). Baked: `class` (`trout` when `TROUT_FLAG` is 1, else `stream`; `streamClass`, `scripts/lib/ways.mjs:425`), `name`, `points`.
- **Field notes:** The layer also carries state stream identifiers (Kittle numbers) and more fields; this project does not capture them (from the 2026-11-30 inventory). Streams are cut where they run over water (cells at or below the water level 183.5 m plus 1 m margin) and culverts and tunnels are dropped.
- **Join keys:** none; by position only.
- **Coverage:** Streams inside the City of Duluth. Outside the city the map draws `streams-osm`.
- **Freshness:** Captured 2026-11-30. Declared interval 90 days (cadence `quarterly`), due again after 2027-02-28.
- **Terms:** No licence stated by the service; credit "City of Duluth". Page credit: "Official trails and streams inside the city: City of Duluth.".
- **In this repo:** Capture `scripts/capture-ways.mjs` (`npm run capture:ways`); fetched through the updater (`node scripts/update.mjs --only streams-city`); pinned `data/raw/ways-streams.json` (committed, 1,683,457 bytes, sha256 `2cf3b61f588f394daad723b922ffadd9504fdf20ad0f3d29e205b79c216a4c74`); manifest `data/raw/streams-city-inputs.json`; bake `scripts/build-ways.mjs`; baked `public/property/streams.json`, `public/property/streets.json`, `public/property/trails.json`, `public/property/ways.json`; read by `src/scene/extraLineData.ts`.
- **Limits:** The Kittle number is not captured, so a stream cannot be matched to the state's stream register from this data. The trout flag is the city's, not the Minnesota Department of Natural Resources' designation. Culverted stretches are dropped, so a drawn stream can look broken.

## OpenStreetMap streams and rivers outside the city

- **Key:** streams-osm
- **What it is for here:** Draws streams and rivers where the city layer does not reach (outside Duluth), and nowhere inside the city.
- **Publisher:** OpenStreetMap contributors, read through the Overpass API.
- **Source:** `https://overpass-api.de/api/interpreter`, the query `way["waterway"~"^(stream|river)$"]` in the map box, in the same answer as `ways-osm` (`data/raw/ways-inputs.json`).
- **Access:** Kind `overpass`; host `overpass-main`: one request at a time, at least 5 s between requests, a failed request asked once more after 60 s, stops at once on 403 or 429; no key or account. As `ways-osm` (one request, `scripts/capture-ways.mjs`).
- **Unit of record:** One OpenStreetMap way tagged `waterway` stream or river.
- **Count:** 2,574 waterway ways captured 2026-11-30 (river 274, stream 2,300; counted from `data/cache/ways-osm.json`). Baked: counted together with `streams-city` in 1,549 lines. For the whole streams file the bake's dropped counts are 614 `inside-city-or-over-water` and 609 `tunnel` (`public/property/streams.json`, `counts.dropped`).
- **Fields kept:** `access`, `bicycle`, `bridge`, `foot`, `footway`, `highway`, `name`, `service`, `surface`, `tunnel`, `waterway`. In detail: The tags `waterway`, `name`, `tunnel`, `bridge` and the others in `WAY_TAG_KEYS` (see `ways-osm`). Baked: `class` (`stream`), `name`, `points`.
- **Field notes:** OpenStreetMap streams inside the city boundary are dropped in favour of the city's layer; every stream is cut where it runs over water.
- **Join keys:** none; by position only.
- **Coverage:** The map box outside the City of Duluth boundary (the 31 official neighborhoods, `neighborhoods-city`).
- **Freshness:** Captured 2026-11-30. Declared interval 90 days (cadence `quarterly`), due again after 2027-02-28. Database snapshot 2026-11-30T15:42:51Z.
- **Terms:** ODbL; credit "OpenStreetMap contributors".
- **In this repo:** Capture `scripts/capture-ways.mjs` (`npm run capture:ways`); manifest `data/raw/ways-inputs.json`; bake `scripts/build-ways.mjs`; baked `public/property/streams.json`, `public/property/streets.json`, `public/property/trails.json`, `public/property/ways.json`; read by `src/scene/extraLineData.ts`; its pinned raw file is `data/cache/ways-osm.json` (git-ignored cache), the one of `ways-osm`.
- **Limits:** Contributor-mapped; no trout designation. The boundary between the two stream sources is the city outline, so a stream crossing it is two layers.

---

# Group: Open space and right-of-way

## City parks

- **Key:** parks-city
- **What it is for here:** Draws the City of Duluth's park boundaries on the ground so a person can see where public parkland lies.
- **Publisher:** City of Duluth, Parks and Recreation (ParkBoundaryService).
- **Source:** `https://utility.arcgis.com/usrsvcs/servers/b132d6d3b1864dc8a8c8493c46bb71f9/rest/services/Parks/ParkBoundaryService/MapServer/0` (`Parks/ParkBoundaryService/MapServer/0` on the city's ArcGIS gateway; `parks-city` in `scripts/lib/update/registry.mjs`).
- **Access:** Kind `counted-paged` (arcgis-count); page size 1,000; host `arcgis-utility`: one request at a time, at least 1.5 s between requests, a failed request asked once more after 10 s, stops at once on 403 or 429; at most 13 requests in a full run; no key or account. Captured by `scripts/capture-openspace.mjs`; the map box as an envelope, 1,000 features per request, ordered by `OBJECTID`, `geometryPrecision=6`, `f=geojson`; read-only, one request at a time with a pause, stops after two refusals. The capture checks that the pages add up to the layer's own count for the box.
- **Unit of record:** One park (a polygon feature, possibly several polygons).
- **Count:** 165 records captured 2026-11-30 (`data/raw/parks-city-inputs.json`); baked 165 parks, 219 polygons, 220 rings, 3,483 points (`public/property/parks.json`).
- **Fields kept:** `PARK_NAME`, `PARK_TYPE`, `DISTRICT`, `ACRES` (`OPEN_SPACE_LAYERS`, `scripts/lib/openspace-capture.mjs:17`). Baked: `name`, `type`, `district`, `acres`, `polygons`, and `id` (the park's position in the city's layer, from 1).
- **Field notes:** `PARK_TYPE` is free text in 16 spellings in this capture, including a trailing-space variant ("Destination "), a typo ("Communty Park"), case variants ("undeveloped", "Special use") and question marks ("Plaza?", "Garden Plot?  "); the page keeps them as written. `DISTRICT` is a text number ("8"). `ACRES` is the city's own figure. The layer holds editor fields (`created_user`, `last_edited_user`) that this public repository never requests; the schema refuses an answer that carries one.
- **Join keys:** none; by position only.
- **Coverage:** City-managed parks inside Duluth. Not covered: county, state or school land, and parks of other towns.
- **Freshness:** Captured 2026-11-30. Declared interval 90 days (cadence `quarterly`), due again after 2027-02-28.
- **Terms:** Public data published by the agency named in the credit; no licence text is stated by the service; credit "City of Duluth, Parks and Recreation (ParkBoundaryService)".
- **In this repo:** Capture `scripts/capture-openspace.mjs` (`npm run capture:openspace`); fetched through the updater (`node scripts/update.mjs --only parks-city`); pinned `data/raw/openspace-parks.geojson` (committed, 434,142 bytes, sha256 `133c4cd7fc7763c38ceb5dc0b96440c331b1ad3d8dbb2bf4beb2a6f544004f99`); manifest `data/raw/parks-city-inputs.json`; bake `scripts/build-openspace.mjs`; baked `public/property/paper-lanes.json`, `public/property/parks.json`; read by `src/scene/openSpaceData.ts`; `npm run build:openspace` runs the bake; the baked file uses a 1/16 pixel quantum; the page-side schema is `ParksJsonSchema`.
- **Limits:** A park boundary is not a statement of public access or hours. A trail or a street may cross it. The baked outline is simplified at 3 m and rounded.

## County right-of-way, active

- **Key:** row-active-county
- **What it is for here:** The input to the paper-lane rule: public road right-of-way the county lists as active, from which this project derives the stretches with no built road.
- **Publisher:** St. Louis County, Minnesota (Cadastral service, Road right-of-way).
- **Source:** `https://gis.stlouiscountymn.gov/server2/rest/services/GeneralUse/Cadastral/MapServer/11`, layer "Road", filtered to `ROW_STATUS = 'Active'` (`row-active-county` in `scripts/lib/update/registry.mjs`).
- **Access:** Kind `counted-paged` (arcgis-count); page size 2,000; host `stlouis-county`: one request at a time, at least 1.5 s between requests, a failed request asked once more after 10 s, stops at once on 403 or 429; at most 13 requests in a full run; no key or account. Captured by `scripts/capture-openspace.mjs`; envelope, 2,000 per request, ordered by `OBJECTID`, `f=geojson`; read-only.
- **Unit of record:** One right-of-way feature (a polygon, possibly in several parts).
- **Count:** 5,077 records captured 2026-11-30 (`data/raw/row-active-county-inputs.json`), which split into 5,092 parts (`public/property/paper-lanes.json`, `counts.activeParts`).
- **Fields kept:** `ROAD_JURIS`, `ROW_STATUS`, `ROW_TYPE`, `FILE_NUM`.
- **Field notes:** `ROW_TYPE` is free text: 151 distinct values in this capture, counting an empty value as one, and 1,629 features have an empty `ROW_TYPE` (counted from the raw file). The county's own ROW type does not say whether a road is built or unbuilt. This project classifies the text into street, alley, pedestrian, easement, other or unspecified (`classifyRowType`, `scripts/lib/openspace.mjs:66`). `ROAD_JURIS` (jurisdiction) counted from the raw file: City 3,480; County 653; Township 419; Federal 211; State 86; Private 21; empty 200; the text `<Null>` 7. `FILE_NUM` is the county's right-of-way file number, kept as the lane's `fileNum`. A few polygons have degenerate rings that the bake drops and counts.
- **Join keys:** `FILE_NUM` is carried into the paper lane; it joins to no other dataset here. By position only.
- **Coverage:** County right-of-way records inside the map box; the Wisconsin side is not covered.
- **Freshness:** Captured 2026-11-30. Declared interval 90 days (cadence `quarterly`), due again after 2027-02-28.
- **Terms:** Public data published by the agency named in the credit; no licence text is stated by the service; credit "St. Louis County, Minnesota (Cadastral service, Road right-of-way)".
- **In this repo:** Capture `scripts/capture-openspace.mjs` (`npm run capture:openspace`); fetched through the updater (`node scripts/update.mjs --only row-active-county`); pinned `data/raw/openspace-row-active.geojson` (committed, 4,720,565 bytes, sha256 `0413ebd17f894a438197d5b2cf0b305512367570d3acab089dc1dfc33830912d`); manifest `data/raw/row-active-county-inputs.json`; bake `scripts/build-openspace.mjs`; baked `public/property/paper-lanes.json`, `public/property/parks.json`; the bake writes into `paper-lanes-derived`; the strict capture schema is `scripts/lib/openspace-capture.mjs`. No page file of its own.
- **Limits:** Active on record is not built, open to the public or passable. The county records no built or unbuilt flag. A polygon with an empty type says only that a right-of-way exists.

## County right-of-way, vacated

- **Key:** row-vacated-county
- **What it is for here:** The input that removes right-of-way the county has vacated (given up) from the paper-lane rule, because a vacated right-of-way is no longer public.
- **Publisher:** St. Louis County, Minnesota (Cadastral service, Vacated Road ROW).
- **Source:** `https://gis.stlouiscountymn.gov/server2/rest/services/GeneralUse/Cadastral/MapServer/17`, layer "Vacated Road ROW" (`row-vacated-county` in `scripts/lib/update/registry.mjs`).
- **Access:** Kind `counted-paged` (arcgis-count); page size 2,000; host `stlouis-county`: one request at a time, at least 1.5 s between requests, a failed request asked once more after 10 s, stops at once on 403 or 429; at most 13 requests in a full run; no key or account. As `row-active-county` (no `where` narrowing: `1=1`).
- **Unit of record:** One vacated right-of-way feature (a polygon).
- **Count:** 1,919 records captured 2026-11-30 (`data/raw/row-vacated-county-inputs.json`), counted from the raw file: 56 distinct `ROW_TYPE` values, 135 with none.
- **Fields kept:** `ROW_STATUS`, `ROW_TYPE`, `FILE_NUM` (no `ROAD_JURIS` on this layer).
- **Field notes:** Same free-text `ROW_TYPE` problem as `row-active-county`. A part of an active right-of-way is treated as vacated when at least 50% of its ground lies inside a vacated polygon (`vacatedShare`, `public/property/paper-lanes.json`, `rule`).
- **Join keys:** `FILE_NUM`; joins to no other dataset here. By position only.
- **Coverage:** As `row-active-county`.
- **Freshness:** Captured 2026-11-30. Declared interval 90 days (cadence `quarterly`), due again after 2027-02-28.
- **Terms:** Public data published by the agency named in the credit; no licence text is stated by the service; credit "St. Louis County, Minnesota (Cadastral service, Vacated Road ROW)".
- **In this repo:** Capture `scripts/capture-openspace.mjs` (`npm run capture:openspace`); fetched through the updater (`node scripts/update.mjs --only row-vacated-county`); pinned `data/raw/openspace-row-vacated.geojson` (committed, 1,099,818 bytes, sha256 `6ac633de7457aa15df88a8dbe4c2539f18b73ed89656921b68771986fa09b0a9`); manifest `data/raw/row-vacated-county-inputs.json`; bake `scripts/build-openspace.mjs`; baked `public/property/paper-lanes.json`, `public/property/parks.json`. No page file of its own.
- **Limits:** The vacation date is not in the fields kept. A vacation recorded after the capture is missing. Vacated land may now belong to a neighbouring lot.

## County road centrelines

- **Key:** road-centrelines-county
- **What it is for here:** The county's built roads, used by the paper-lane rule to decide whether a right-of-way polygon has a road in it.
- **Publisher:** St. Louis County Sheriff Office 9-1-1 Communications (Open Data service).
- **Source:** `https://gis.stlouiscountymn.gov/server2/rest/services/GeneralUse/Open_Data/MapServer/18`, layer "Road Centerlines" (`road-centrelines-county` in `scripts/lib/update/registry.mjs`).
- **Access:** Kind `counted-paged` (arcgis-count); page size 2,000; host `stlouis-county`: one request at a time, at least 1.5 s between requests, a failed request asked once more after 10 s, stops at once on 403 or 429; at most 13 requests in a full run; no key or account. As `row-active-county`, 2,000 per request, line geometry. The raw file is under 5 MB and sits in `data/raw/`.
- **Unit of record:** One road centreline segment.
- **Count:** 9,012 records captured 2026-11-30 (`data/raw/road-centrelines-county-inputs.json`).
- **Fields kept:** `FeatureType`, `SURF_TYPE`.
- **Field notes:** `FeatureType` counted from the raw file: Thoroughfare 8,902; Virtual: addressed 72; Virtual 14; Virtual: signed 13; Virtual: signed, addressed 10; Shoreline 1. `SURF_TYPE`: Bituminous 7,754; Gravel 582; Concrete 526; Unknown 82; Unknown: non-trafficway 65; Aggregate 2; Shoreline 1. A "Virtual" feature is an address-routing line, not necessarily a road on the ground (the layer's own meaning is not recorded here).
- **Join keys:** none; by position only.
- **Coverage:** The county's addressed road network in the map box; the Wisconsin side is not covered.
- **Freshness:** Captured 2026-11-30. Declared interval 90 days (cadence `quarterly`), due again after 2027-02-28.
- **Terms:** Public data published by the agency named in the credit; no licence text is stated by the service; credit "St. Louis County Sheriff Office 9-1-1 Communications (Open_Data service, Road Centerlines)".
- **In this repo:** Capture `scripts/capture-openspace.mjs` (`npm run capture:openspace`); fetched through the updater (`node scripts/update.mjs --only road-centrelines-county`); pinned `data/raw/openspace-centrelines.geojson` (committed, 2,397,258 bytes, sha256 `d7d7aa5126eff7c8b70e5f3fbd4ee9885c6d936945691edf8e6f487fdb1b64aa`); manifest `data/raw/road-centrelines-county-inputs.json`; bake `scripts/build-openspace.mjs`; baked `public/property/paper-lanes.json`, `public/property/parks.json`. No page file of its own.
- **Limits:** A centreline is the county's line for dispatch and addressing; it can lie several metres off the road. The paper-lane rule forgives 6 m.

## Paper lanes (derived)

- **Key:** paper-lanes-derived
- **What it is for here:** Shows stretches of public right-of-way that the county lists as active and in which no built road was found: platted alleys and street stubs that exist on paper.
- **Publisher:** not applicable: derived by this project (inputs: `row-active-county`, `row-vacated-county`, `road-centrelines-county`, `roads-rail-tiger`, `ways-osm`); `ways-osm` is an input only where the map has it.
- **Source:** `scripts/build-openspace.mjs` and the rule in `scripts/lib/openspace.mjs:20` (`PAPER_LANE_DEFAULTS`).
- **Access:** Baked by `npm run build:openspace` from pinned inputs only; the page loads the baked file.
- **Unit of record:** One lane (one part of one right-of-way feature).
- **Count:** 289 lanes on 2026-11-30: 215 alleys and 74 streets (`public/property/paper-lanes.json`). 271 are inside Duluth; a spot check of ten found 7 right, 1 unclear and 2 wrong (from the 2026-11-30 inventory). Of 5,092 active parts: 2,159 excluded, 460 slivers, 5 vacated, 2,072 built, 39 partly built, 68 strips, 15 touching (`counts`). 1,902 right-of-way parts with no recorded type are left out (from the 2026-11-30 inventory).
- **Fields kept:** Baked per lane: `id`, `class` (`street`, `alley` or `pedestrian`; no pedestrian lane was baked), `fileNum` (the county's `FILE_NUM`), `ring`, `axis`, `lengthM`, `widthM`.
- **Field notes:** A part is, in order: `excluded` (its `ROW_TYPE` says it is not a street right-of-way, or says nothing, or `ROAD_JURIS` is State, Federal or Private); `sliver` (under 150 m2 or narrower than 3 m by 2A/P); `vacated` (at least 50% inside a vacated polygon); `built` (a centreline within 6 m for at least 50% of its length); `partly-built`; `strip` (a road within 16 m, or 28 m for a street-class lane, along at least 60% of its length: the other half of a road's right-of-way); else `paper`. `touching` counts paper lanes a road only crosses. The numbers are in `rule` in the baked file. Lane geometry is stored at 1/64 pixel (about 0.8 m).
- **Join keys:** `fileNum` is the county's right-of-way file number; it joins to no other dataset here. By position only.
- **Coverage:** Minnesota side of the map box.
- **Freshness:** Cadence `manual`: no request, rebuilt by its bake. Baked 2026-11-30 from the captures of 2026-11-30.
- **Terms:** Inherits the terms of its inputs; credit "derived, not recorded (public/property/paper-lanes.json, note)". Not a published dataset. The note the page shows: "Derived, not recorded: stretches of public right-of-way that St. Louis County lists as active and in which no built road was found... It is not a survey and not legal advice on access." (`public/property/paper-lanes.json`, `note`).
- **In this repo:** baked `public/property/paper-lanes.json` (committed); bake `scripts/build-openspace.mjs`; baked `public/property/parks.json`; read by `src/scene/openSpaceData.ts`; rules `scripts/lib/openspace.mjs`; the page-side schema is `PaperLanesJsonSchema`; tests `test/openspace-rules.test.ts`, `test/openspace-asset.test.ts`.
- **Limits:** "No built road found here", not "unbuilt" and not "walkable" or "open to the public". No legal finding. Polygons that hold a road for part of their length and strips beside a road are left out. A wrong `ROW_TYPE` text or a misplaced centreline yields a wrong lane.

---

# Group: Buildings and airports

## Overture building footprints

- **Key:** buildings-overture
- **What it is for here:** Draws every building as a box with a modelled height, and gives the property layer the buildings it colours by lot.
- **Publisher:** Overture Maps Foundation, with OpenStreetMap contributors and Microsoft (machine-learned building footprints).
- **Source:** Overture Maps buildings theme, release `2026-11-18.0`, public Parquet at `s3://overturemaps-us-west-2/release/2026-11-18.0/theme=buildings/type=building/*` (`data/raw/buildings-inputs.json`).
- **Access:** Kind `engine-query`; host `overture-s3`: one request at a time, no pause between requests, a failed request not repeated, stops at once on 403 or 429; at most 1 requests in a full run; no key or account. Captured through the data updater (`scripts/capture-buildings.mjs` is a thin entry point to `node scripts/update.mjs --only buildings-overture`): the engine runs one DuckDB query (v1.5.5 on 2026-11-30), no account, as one staged batch, and pins the query's own output; the rows whose bounding box meets the map box. Selected columns: `id`, `height`, `num_floors`, `subtype`, `class`, the first source's dataset name, the geometry. Never `*`, never `names` or free text.
- **Unit of record:** One building footprint (a polygon).
- **Count:** 98,145 records captured 2026-11-30 (`data/raw/buildings-inputs.json`); of them 62,209 from Microsoft ML Buildings and 35,936 from OpenStreetMap (counted from `data/cache/buildings-overture.ndjson`). Baked: 90,142 records after dropping 7,950 under 40 m2, 41 on open water and 12 under an airport model (`public/terrain/duluth-buildings.json`, `counts`). 84,069 captured rows have a `height`; 363 have `num_floors`. Roof shape is filled on 7 of 98,145 buildings (from the 2026-11-30 inventory); the capture does not select a roof column.
- **Fields kept:** `id`, `height`, `num_floors`, `subtype`, `class`, `primary_source`, `geometry`. In detail: `id`, `height`, `num_floors`, `subtype`, `class`, `primary_source` (the first source's dataset name), geometry. Baked per building (8 bytes): centre x and y, side lengths, angle and height. The baked file carries no id.
- **Field notes:** The baked box is the minimum-area rectangle of the largest polygon part, scaled to the footprint's area. Height: `height` when at least 2.5 m, else `num_floors` times 3.2 m, else 4, 6 or 9 m by footprint area (under 150 m2, up to 1,000 m2, over); clamped to 2.5 to 120 m. Of the baked buildings 76,180 took the source height, 149 the floor count and 13,813 the area default (`byHeightPath`). Heights are modelled, not surveyed. `subtype` and `class` are mostly empty (86,662 and 86,912 of 98,145).
- **Join keys:** none; buildings join to lots by position only (`building-parcels.bin`).
- **Coverage:** The map box, including the Wisconsin side. 62,209 of the 98,145 footprints are machine-detected (Microsoft ML Buildings).
- **Freshness:** Captured 2026-11-30. Declared interval 180 days (cadence `quarterly`), due again after 2027-05-29. Release 2026-11-18.0, first captured 2026-11-28 by the old script and captured again on 2026-11-30 through the updater (`capturedOn` in `data/raw/buildings-inputs.json`): the same 35,075,967 bytes and the same sha256. The release is pinned by name, so the bytes should not change.
- **Terms:** ODbL 1.0 (Open Database License); credit "Overture Maps Foundation; OpenStreetMap contributors; Microsoft (ML building footprints)" (the page shows "Building footprints and heights: Overture Maps Foundation, with OpenStreetMap contributors and Microsoft (ODbL). Heights are modelled, not surveyed."; `src/ui/sources.ts`, `BUILDINGS_CREDIT`).
- **In this repo:** Capture `scripts/capture-buildings.mjs` (`npm run capture:buildings`); fetched through the updater (`node scripts/update.mjs --only buildings-overture`); pinned `data/cache/buildings-overture.ndjson` (git-ignored cache, 35,075,967 bytes, sha256 `d41692be0661292c7dcc7786203e2463a8d20ed7245012e5dae6452a2bac7621`); manifest `data/raw/buildings-inputs.json`; bake `scripts/build-buildings.mjs`; baked `public/terrain/duluth-buildings.bin`, `public/terrain/duluth-buildings.json`; read by `src/scene/buildingData.ts`; the capture needs DuckDB; rules `scripts/lib/buildings.mjs`; the page-side schema is `BuildingsJsonSchema`.
- **Limits:** True roof shapes are not available (see "Not available or not used"). A box is not an outline: an L-shaped building is a rectangle of the same area. Height is modelled, so no storey or floor-area claims. Buildings under 40 m2 are dropped. Use of a building (house, garage, shed) is mostly unknown.

## OpenStreetMap airports

- **Key:** airports-osm
- **What it is for here:** Draws the runways, taxiways and aprons of Duluth International, Sky Harbor and Richard I. Bong airports, and models 12 Duluth International buildings.
- **Publisher:** OpenStreetMap contributors, read through the Overpass API.
- **Source:** `https://overpass-api.de/api/interpreter` and `https://overpass.kumi.systems/api/interpreter`; ways with `aeroway` runway, taxiway, apron, terminal or hangar in the map box, and building ways inside a small box round Duluth International (`data/raw/airports-osm-inputs.json`).
- **Access:** Kind `overpass`; host `overpass-main`: one request at a time, at least 5 s between requests, a failed request asked once more after 60 s, stops at once on 403 or 429; host `overpass-kumi`: one request at a time, at least 5 s between requests, a failed request not repeated, stops at once on 403 or 429; at most 3 requests in a full run; no key or account. Captured through the updater (`node scripts/update.mjs --only airports-osm`; `scripts/capture-airports.mjs` is a wrapper over it); one Overpass request to the main server, asked once more after 60 s when it is refused or fails, then the source stops; `out tags geom;`, never `out meta`.
- **Unit of record:** One OpenStreetMap way.
- **Count:** 401 records captured 2026-11-30 (`data/raw/airports-osm-inputs.json`); 400 on 2026-11-29 (the one new way is a building). By type: apron 13; building 279; hangar 38; runway 10; taxiway 60; terminal 1. Baked (`public/terrain/duluth-airports.json`): 5 runways, 59 taxiways, 13 aprons, 12 models, 3 airports.
- **Fields kept:** `aeroway`, `building`, `building:levels`, `height`, `military`, `name`, `ref`, `roof:shape`, `surface`, `width`. In detail: The tags `aeroway`, `building`, `building:levels`, `height`, `military`, `name`, `ref`, `roof:shape`, `surface`, `width` (`AIRPORT_TAG_KEYS`, `scripts/lib/airports.mjs:12`) and node positions.
- **Field notes:** A runway is drawn straight between its first and last node, `width` metres wide (default 23 m), with the painted numbers from `ref`. Features farther than 3 km from the three airports, unpaved runways and aprons that are not closed rings are dropped (`counts.dropped`). Airport building sizes are mostly estimates.
- **Join keys:** none; by position only. `buildings-overture` leaves out the generic boxes under a modelled airport building.
- **Coverage:** The three airports named; other airfields are dropped as far away.
- **Freshness:** Captured 2026-11-30. Declared interval 90 days (cadence `quarterly`), due again after 2027-02-28.
- **Terms:** ODbL; credit "OpenStreetMap contributors". Page credit: "Bridges, airport runways, taxiways and aprons: OpenStreetMap contributors (ODbL)."
- **In this repo:** Capture `scripts/capture-airports.mjs` (`npm run capture:airports`); fetched through the updater (`node scripts/update.mjs --only airports-osm`); pinned `data/raw/airports-osm.json` (committed, 111,302 bytes, sha256 `1bd7b4cf68695e3b18a433e6e0a7edd8ebee7e7a755b19635c7e54bf388793e2`); manifest `data/raw/airports-osm-inputs.json`; bake `scripts/build-airports.mjs`, `scripts/build-buildings.mjs`; baked `public/terrain/duluth-airports.json`, `public/terrain/duluth-buildings.bin`, `public/terrain/duluth-buildings.json`; read by `src/scene/airportData.ts` (`AirportsJsonSchema`).
- **Limits:** Contributor-mapped. Not an airport authority's survey; not an airspace or procedure source.

---

# Group: Areas

## City neighborhoods

- **Key:** neighborhoods-city
- **What it is for here:** The 31 official Duluth neighborhoods: shaded by the average of the readings inside each and used to name the place a point is in.
- **Publisher:** City of Duluth, Planning Division, through ArcGIS Online.
- **Source:** `https://services.arcgis.com/DgKyOSWnVuXUe0Jp/arcgis/rest/services/Neighborhoods_Duluth/FeatureServer/0` (`data/raw/neighborhoods-city-inputs.json`).
- **Access:** Kind `document`; host `arcgis-online`: one request at a time, no pause between requests, a failed request not repeated, stops at once on 403 or 429; at most 1 requests in a full run; no key or account. Captured through the updater (`node scripts/update.mjs --only neighborhoods-city`; `scripts/capture-neighborhoods.mjs` is a wrapper over it): one response with `outFields=NAME,ID`, `outSR=4326`, `f=geojson`; the bytes are written as received.
- **Unit of record:** One neighborhood (a polygon).
- **Count:** 31 records captured 2026-11-30 (`data/raw/neighborhoods-city-inputs.json`); the answer was byte for byte that of 2026-11-28; 31 baked as `official` areas of 84 in all (`public/terrain/duluth-neighborhoods.json`).
- **Fields kept:** `NAME`, `ID`. Baked: `name`, `id`, plus `label`, `kind`, `rank`, `prep`, `polygons`, `areaKm2`, `anchor`, `angleDeg`, `lengthKm`, `widthKm`.
- **Field notes:** `ID` runs 1 to 31. The layer also carries edit-tracking fields (`created_user`, `last_edited_user`, dates) that hold account names and an email address; the capture never requests them and its schema refuses a response that holds them. The area is measured on the sphere from the raw outline before any clipping or simplification. The bake simplifies to 12 m and rounds to 1/8 pixel.
- **Join keys:** baked `id` (1 to 31); a point belongs to the area of the lowest `rank` holding it (`KIND_PRECEDENCE`, `scripts/build-neighborhoods.mjs:89`: unofficial, official, town-neighborhood, town). Not joined to lots in the lot table.
- **Coverage:** The City of Duluth, Minnesota.
- **Freshness:** Captured 2026-11-30. Declared interval 180 days (cadence `quarterly`), due again after 2027-05-29.
- **Terms:** CC BY-NC-ND; credit "City of Duluth Planning Division" (the ArcGIS Online item's licence field, recorded as found in the registry entry `neighborhoods-city`; the page shows "Neighborhood boundaries: City of Duluth Planning Division.").
- **In this repo:** Capture `scripts/capture-neighborhoods.mjs` (`npm run capture:neighborhoods`); fetched through the updater (`node scripts/update.mjs --only neighborhoods-city`); pinned `data/raw/neighborhoods.geojson` (committed, 1,186,448 bytes, sha256 `1f4a24de27a9aa786ffdc956bc7a64ddda1f9fb622abec51316e3cefcd821de0`); manifest `data/raw/neighborhoods-city-inputs.json`; bake `scripts/build-neighborhoods.mjs`, `scripts/build-ways.mjs`; baked `public/terrain/duluth-neighborhoods.json`, `public/property/streams.json`, `public/property/streets.json`, `public/property/trails.json`, `public/property/ways.json`; read by `src/scene/neighborhoodData.ts` (`NeighborhoodsJsonSchema`).
- **Limits:** The licence field forbids commercial use and derivatives as stated on the item; this project gives no legal advice. Official neighborhood boundaries are the planning division's, not a postal or school boundary.

## Superior neighborhoods

- **Key:** neighborhoods-superior
- **What it is for here:** The 9 official neighborhoods of Superior, Wisconsin, drawn and shaded in place of the single Census outline of Superior.
- **Publisher:** City of Superior and Douglas County, Wisconsin GIS.
- **Source:** `https://portal.superiordcgis.org/server/rest/services/Superior_Neighborhoods/FeatureServer/2` (`data/raw/neighborhoods-superior-inputs.json`).
- **Access:** Kind `document`; host `superior-gis`: one request at a time, no pause between requests, a failed request not repeated, stops at once on 403 or 429; at most 1 requests in a full run; no key or account. Captured through the updater (`node scripts/update.mjs --only neighborhoods-superior`; `scripts/capture-areas.mjs` is a wrapper over it); one read-only query, `outFields=OBJECTID,NBRHOOD`, `outSR=4326`, `f=geojson`. The service advertises editing; no request here uses it.
- **Unit of record:** One neighborhood (a polygon).
- **Count:** 9 records captured 2026-11-30 (`data/raw/neighborhoods-superior-inputs.json`); the answer was byte for byte that of 2026-11-29.
- **Fields kept:** `OBJECTID`, `NBRHOOD`. Baked: `id` is 2000 plus `OBJECTID` (2001 to 2009); `name` is `NBRHOOD`; `label` comes from an explicit table (`NorthEnd`, `SouthEnd` and `Allouez\Itasca` get clean labels; an unknown name stops the bake).
- **Field notes:** `NBRHOOD` values in this capture: CBD, Wade Bowl, Central Park, East End, Pattison School, NorthEnd, SouthEnd, Billings Park, Allouez\Itasca. After the nine are cut out of the Census outline of Superior under 3 km2 of land is left, so the bake drops that single area and records the measure as `replaced`.
- **Join keys:** baked `id`; by position.
- **Coverage:** The City of Superior, Wisconsin.
- **Freshness:** Captured 2026-11-30. Declared interval 180 days (cadence `quarterly`), due again after 2027-05-29.
- **Terms:** None published; credit "City of Superior and Douglas County, Wisconsin GIS". The server publishes no robots.txt (404) and no licence.
- **In this repo:** Capture `scripts/capture-areas.mjs` (`npm run capture:areas`); fetched through the updater (`node scripts/update.mjs --only neighborhoods-superior`); pinned `data/raw/areas-superior-neighborhoods.geojson` (committed, 15,023 bytes, sha256 `38bbbc55df113f323f0823b5c4503147f7f9d6128096c5953d7369db925ed190`); manifest `data/raw/neighborhoods-superior-inputs.json`; bake `scripts/build-neighborhoods.mjs`; baked `public/terrain/duluth-neighborhoods.json`; read by `src/scene/neighborhoodData.ts`.
- **Limits:** No lot, owner or licence data exists for Superior in this project.

## Census places, county subdivisions and census designated places

- **Key:** places-census
- **What it is for here:** Draws the towns and townships around Duluth (Hermantown, Proctor, Rice Lake, Oliver, Esko, Cloquet and the townships) as one area each.
- **Publisher:** US Census Bureau, through the TIGERweb service (Places_CouSub_ConCity_SubMCD).
- **Source:** `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Places_CouSub_ConCity_SubMCD/MapServer`, layers 4, 5 and 1: layer 4 is the incorporated places, layer 5 the census designated places and layer 1 the county subdivisions (townships and Wisconsin towns) (`data/raw/places-census-inputs.json`).
- **Access:** Kind `document`; host `tigerweb`: one request at a time, at least 1 s between requests, a failed request not repeated, stops at once on 403 or 429; at most 3 requests in a full run; no key or account. Captured through the updater (`node scripts/update.mjs --only places-census`; `scripts/capture-areas.mjs` is a wrapper over it); one GET per layer, one request at a time and 1 s apart, the map box as an envelope, `outFields=NAME,GEOID`, `maxAllowableOffset=0.00005` (about 5 m), `geometryPrecision=5`, `f=geojson`.
- **Unit of record:** One place, census designated place or county subdivision (a polygon).
- **Count:** 44 records captured 2026-11-30 (`data/raw/places-census-inputs.json`) in three layers (the answers were byte for byte those of 2026-11-29): layer 4, 11 features; layer 5, 1 (Esko CDP); layer 1, 32. Baked: 29 `town` areas of 84 (`public/terrain/duluth-neighborhoods.json`).
- **Fields kept:** `NAME`, `GEOID`. Baked: `id` is the `GEOID` (7 digits for a place, 10 for a county subdivision).
- **Field notes:** The City of Duluth itself and the "not defined" water subdivisions are left out. Where a place and a county subdivision overlap, the place wins; a subdivision with a place's name is dropped; a place inside another subdivision is cut out of it as a hole; a partial overlap stops the bake. An area under 1 km2 inside the frame is dropped.
- **Join keys:** baked `id` (the `GEOID`); by position.
- **Coverage:** The map box, both sides of the state line.
- **Freshness:** Captured 2026-11-30. Declared interval 180 days (cadence `quarterly`), due again after 2027-05-29.
- **Terms:** Public domain; credit "US Census Bureau TIGERweb" (the page shows "Town and township boundaries: US Census Bureau TIGERweb (public domain).").
- **In this repo:** Capture `scripts/capture-areas.mjs` (`npm run capture:areas`); fetched through the updater (`node scripts/update.mjs --only places-census`); pinned `data/raw/areas-towns-places.geojson` (committed, 27,500 bytes, sha256 `23a905e98040be104ee813120aaa56004518edea1813931de954153c5b49fbcf`); pinned `data/raw/areas-towns-cdp.geojson` (committed); pinned `data/raw/areas-towns-cousub.geojson` (committed); manifest `data/raw/places-census-inputs.json`; bake `scripts/build-neighborhoods.mjs`; baked `public/terrain/duluth-neighborhoods.json`; read by `src/scene/neighborhoodData.ts`.
- **Limits:** Generalised outlines. A Census place is a statistical or incorporated area, not a neighborhood. No neighborhood layer exists for the towns (Hermantown and the others stay one area each).

## Authored districts, version 3

- **Key:** districts-authored-v3
- **What it is for here:** The outlines of the 14 unofficial Duluth districts (for example Canal Park, Miller Hill, the Craft District, Goat Hill, Rice's Point), which have no public boundary.
- **Publisher:** not applicable: authored for this project (the authored file names its author as "claude-fable-5-2 (2026-11-30)", a dated model id).
- **Source:** `data/authored/areas-v3.json` (format `duluth-authored-districts`, version 3), with each district's OpenStreetMap place node as its anchor point.
- **Access:** Read by `scripts/build-neighborhoods.mjs` from the repository. Authored inputs are written once and never edited; a change is a new version file.
- **Unit of record:** One district: a ring of vertices, each the crossing of two named streets (`cross`) or, where no named crossing exists, an explicit point with a reason (`at`).
- **Count:** 14 districts (the airport adds a 15th unofficial area from `aerodrome-osm`); 15 areas of kind `unofficial` are baked.
- **Fields kept:** Per district: `key`, `label`, `prep`, `nodes` (the OpenStreetMap node name, latitude and longitude), `basis` (a one-line reason), `ring`.
- **Field notes:** Outlines are straight lines between vertices and are "a believable reading, not a survey". Confidence is low for Goat Hill and Miller Creek. Neighbouring districts share vertices along a common edge. Version 3 changed four districts of version 2 (Goat Hill, Miller Creek, Rice's Point and Canal Park) and carried the other ten over exactly (`data/authored/areas-v3.json`, `method`). Versions 1 (`data/authored/areas-v1.geojson`) and 2 (`data/authored/areas-v2.json`) stay unedited in the repository and are no longer read.
- **Join keys:** baked `id` (1001 and up, fixed in `UNOFFICIAL_IDS`); by position.
- **Coverage:** Inside Duluth only. They take precedence over the official neighborhood under them.
- **Freshness:** Cadence `manual`: authored once and never edited. Authored 2026-11-30. sha256 of the file `bb2f9ef747e3160d3e1e3ccba8e702c6698f47be42718d2ddd14c20d820756af`; the hash is in the baked file's header.
- **Terms:** Authored for this project; its street intersections come from OpenStreetMap (ODbL); credit "District outlines drawn for this map between street intersections taken from OpenStreetMap contributors (ODbL)".
- **In this repo:** authored `data/authored/areas-v3.json` (committed); bake `scripts/build-neighborhoods.mjs`; baked `public/terrain/duluth-neighborhoods.json`; read by `scripts/capture-areas.mjs`; rules `scripts/lib/districts.mjs`; resolved against `data/raw/areas-streets-osm.json`; the page-side schema is `src/scene/neighborhoodData.ts`.
- **Limits:** Not an official boundary of any agency. Do not use for assigning a lot to a district as a finding.

## OpenStreetMap streets used for district outlines

- **Key:** district-streets-osm
- **What it is for here:** The street geometry from which the bake resolves the crossings that make up the authored district outlines.
- **Publisher:** OpenStreetMap contributors, read through the Overpass API.
- **Source:** `https://overpass-api.de/api/interpreter` and `https://overpass.kumi.systems/api/interpreter`; named `highway` ways whose names match the district file's 66 street names, inside a box of west -92.215, east -92.08, south 46.70, north 46.845 (`data/raw/district-streets-osm-inputs.json`).
- **Access:** Kind `overpass`; host `overpass-main`: one request at a time, at least 5 s between requests, a failed request asked once more after 60 s, stops at once on 403 or 429; host `overpass-kumi`: one request at a time, at least 5 s between requests, a failed request not repeated, stops at once on 403 or 429; at most 3 requests in a full run; no key or account. Captured through the updater (`node scripts/update.mjs --only district-streets-osm`; `scripts/capture-areas.mjs` is a wrapper over it); one request to the main server, tags `name` and `highway` and geometry only; the source stops when a street name of the district file has no way in the answer.
- **Unit of record:** One OpenStreetMap way.
- **Count:** 646 records captured 2026-11-30 (`data/raw/district-streets-osm-inputs.json`): 648 on the earlier capture of the same day, which also asked for "North 17th Avenue West"; the two ways of that street are the only difference.
- **Fields kept:** `id`, `name`, `highway`, `geometry`. In detail: `id`, `name`, `highway` and geometry.
- **Field notes:** The query names the 66 streets the district definition yields (`streetQuery`, `scripts/lib/districts.mjs`); the earlier pinned capture asked for 67 and held two ways of "North 17th Avenue West", which the bake never resolved and a fresh capture does not return (`test/areas-capture.test.ts`). The baked districts did not change. The bake stops when a street pair does not meet within 15 m.
- **Join keys:** none; by position.
- **Coverage:** The streets named in the district file, inside the box.
- **Freshness:** Captured 2026-11-30. Declared interval 90 days (cadence `quarterly`), due again after 2027-02-28.
- **Terms:** ODbL; credit "OpenStreetMap contributors".
- **In this repo:** Capture `scripts/capture-areas.mjs` (`npm run capture:areas`); fetched through the updater (`node scripts/update.mjs --only district-streets-osm`); pinned `data/raw/areas-streets-osm.json` (committed, 291,541 bytes, sha256 `52fb0c15bb9db18493449f6e78625a8051d05302e6504e0672c0d01a1dc46798`); manifest `data/raw/district-streets-osm-inputs.json`; bake `scripts/build-neighborhoods.mjs`; baked `public/terrain/duluth-neighborhoods.json`. No page file of its own.
- **Limits:** Only the named streets, not the street network. See `ways-osm` for the street network.

## OpenStreetMap aerodrome boundary

- **Key:** aerodrome-osm
- **What it is for here:** The outline of Duluth International Airport, drawn as an area of its own (an `unofficial` area that takes precedence over Duluth Heights).
- **Publisher:** OpenStreetMap contributors, read through the Overpass API (the main server `overpass-api.de`; the earlier capture of 2026-06-01 used the mirror `overpass.kumi.systems`).
- **Source:** `https://overpass-api.de/api/interpreter` and `https://overpass.kumi.systems/api/interpreter`; the way `aeroway=aerodrome` with `icao=KDLH` in the map box (`data/raw/aerodrome-osm-inputs.json`).
- **Access:** Kind `overpass`; host `overpass-main`: one request at a time, at least 5 s between requests, a failed request asked once more after 60 s, stops at once on 403 or 429; host `overpass-kumi`: one request at a time, at least 5 s between requests, a failed request not repeated, stops at once on 403 or 429; at most 3 requests in a full run; no key or account. `out tags geom;`, never `out meta`. No key or account. Fetched through the updater (`node scripts/update.mjs --only aerodrome-osm`; `scripts/capture-areas.mjs` is a wrapper over it). A capture on 2026-11-30 found the same way with three of its 102 nodes moved (32.7 m at most), the baked Airport area changed by 0.09 percent (4.196 to 4.193 km2) and no station, label or lot fell on another area, so it was accepted and replaced the capture of 2026-06-01.
- **Unit of record:** One OpenStreetMap way (the aerodrome polygon).
- **Count:** 1 record captured 2026-11-30 (`data/raw/aerodrome-osm-inputs.json`), database snapshot 2026-11-30T22:09:06Z (the capture it replaced was of 2026-06-01).
- **Fields kept:** the aerodrome way: tags and geometry. In detail: Tags and geometry for the single way (the Overpass header, which carries the database time, is dropped).
- **Field notes:** The airport takes its readings from Duluth Heights because the airport is a smaller area of higher precedence over it.
- **Join keys:** baked `id` of the airport area (an unofficial id); by position.
- **Coverage:** One airport.
- **Freshness:** Captured 2026-11-30. Declared interval 90 days (cadence `quarterly`), due again after 2027-02-28. Database snapshot 2026-11-30T22:09:06Z.
- **Terms:** ODbL; credit "OpenStreetMap contributors" (the page shows "Airport outline: OpenStreetMap contributors (ODbL)").
- **In this repo:** Capture `scripts/capture-areas.mjs` (`npm run capture:areas`); fetched through the updater (`node scripts/update.mjs --only aerodrome-osm`); pinned `data/raw/areas-airport-osm.json` (committed, 8,475 bytes, sha256 `d5951aa3835e7a3ed0db1730edf55de06245643da66aae91b735ac32ecb73cbb`); manifest `data/raw/aerodrome-osm-inputs.json`; bake `scripts/build-neighborhoods.mjs`; baked `public/terrain/duluth-neighborhoods.json`; read by `src/scene/neighborhoodData.ts`; the manifest is `data/raw/aerodrome-osm-inputs.json`; registry assembly `finishAerodrome` (`scripts/lib/areas-capture.mjs`).
- **Limits:** One airport, a contributor-drawn boundary. Not the airport authority's legal boundary.

---

# Group: Terrain, canopy and imagery

## Elevation tiles

- **Key:** elevation-terrarium
- **What it is for here:** The ground the whole map stands on: the inner map (zoom 11) and the wider outer disc (zoom 9), plus the water test every other layer uses (a cell at or below 183.5 m plus 1 m is water).
- **Publisher:** Mapzen/Tilezen terrain tiles hosted on AWS Open Data (elevation from USGS 3DEP and other public sources).
- **Source:** `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` (`public/terrain/duluth.json`, `source`).
- **Access:** Kind `tiles`; host `terrarium-s3`: 4 at a time, no pause between requests, a failed request asked once more after 0 s, stops at once on 403 or 429; at most 28 requests in a full run; no key or account. Fetched once through the data updater (`node scripts/update.mjs --only elevation-terrarium --force`, one request per tile) and pinned: the tile files are a git-ignored cache under `data/cache/terrain-tiles` that can be fetched again, and `data/raw/terrain-tiles-inputs.json` lists every tile's z, x, y, byte count and sha256. The tiles are those that cover the map box at zoom 11 (16 tiles) and the disc's square at zoom 9 (12 tiles). `scripts/build-terrain.mjs` reads only the pinned tiles and checks each against the manifest. Each tile's sha256 is also recorded in the sidecar.
- **Unit of record:** One map pixel of elevation (Terrarium encoding).
- **Count:** 28 tiles captured 2026-11-30 (`data/raw/terrain-tiles-inputs.json`). Inner crop 875 by 745 pixels; outer crop 657 by 657 pixels (`public/terrain/duluth.json`, `public/terrain/duluth-outer.json`).
- **Fields kept:** terrarium-encoded elevation pixels. In detail: Terrarium RGB pixels, lossless; sidecar fields `zoom`, `originPx`, `width`, `height`, `bounds`, `encoding`, `minElevM`, `maxElevM`, `waterLevelM`, `tiles` (with hashes), `outputSha256`, `source`, `attribution`; the outer sidecar adds `discRadiusInnerWidths` and `despike`.
- **Field notes:** Elevation in metres is `R * 256 + G + B / 256 - 32768`. Inner range 177.8 to 467.07 m; outer 113 to 594 m. `waterLevelM` is 183.5 (Lake Superior). On the outer crop only, a pixel more than 60 m from the median of its 3 by 3 neighbourhood is replaced by that median (93 pixels), because the zoom 9 tiles hold stray pits and spikes. The inner crop is never filtered.
- **Join keys:** the grid itself: every baked layer carries a copy of the inner grid's identity (`zoom`, `originPx`, `width`, `height`) and the page refuses a file whose copy differs.
- **Coverage:** Inner: the map box. Outer: a disc about 69 km in radius round the map centre (west -93.05 to east -91.25, south 46.15 to north 47.39 for the square).
- **Freshness:** Captured 2026-11-30. Cadence `manual`: a routine run never fetches it. All 28 tiles had the same sha256 as those the committed terrain was baked from, and the four baked files came out byte-identical. The sidecars record no vintage of the underlying elevation data. The bake reads only pinned tiles, so a re-bake does not change.
- **Terms:** Mapzen/Tilezen terrain tiles on AWS Open Data; credit "Terrain: Mapzen/Tilezen terrain tiles hosted on AWS Open Data; elevation from USGS 3DEP and other public sources." (`public/terrain/duluth.json`, `attribution`).
- **In this repo:** Capture `scripts/capture-terrain-tiles.mjs` (`npm run capture:terrain-tiles`); fetched through the updater (`node scripts/update.mjs --only elevation-terrarium`); pinned `data/cache/terrain-tiles` (git-ignored cache, 1,996,357 bytes, sha256 `6a0b38983252bb9e5d9af8c76a3ab7df8497fd1ffad3901840ca204ce77b594f`); manifest `data/raw/terrain-tiles-inputs.json`; bake `scripts/build-terrain.mjs`; baked `public/terrain/duluth-outer.json`, `public/terrain/duluth-outer.png`, `public/terrain/duluth.json`, `public/terrain/duluth.png`; read by `src/scene/terrain.ts`; `npm run build:terrain` runs the bake; libraries `scripts/lib/terrain-tiles.mjs`, `scripts/lib/terrarium.mjs`, `scripts/lib/despike.mjs`; the page-side schemas are `TerrainJsonSchema` and `OuterTerrainJsonSchema`.
- **Limits:** About 52 m ground resolution at the inner grid; sand bars such as Sky Harbor read partly as lake. Not a survey and not lake bathymetry.

## USGS 3DEP lidar canopy

- **Key:** canopy-lidar
- **What it is for here:** Tells the page where forest stands and how tall it is, so simulated trees and the forest-textured ground follow measured canopy.
- **Publisher:** US Geological Survey, 3D Elevation Program (3DEP), Entwine Point Tiles in the usgs-lidar-public bucket.
- **Source:** EPT resources `MN_FullState`, `USGS_LPC_WI_Bayfield_2016`, `WI_12County_10_B22` and `WI_12County_12_B22` under `https://s3-us-west-2.amazonaws.com/usgs-lidar-public/<name>/ept.json`; footprint index `https://raw.githubusercontent.com/hobuinc/usgs-lidar/master/boundaries/resources.geojson` (`data/raw/canopy-inputs.json`).
- **Access:** Kind `engine-query`; host `usgs-lidar`: one request at a time, no pause between requests, a failed request not repeated, stops at once on 403 or 429; host `github-raw`: one request at a time, no pause between requests, a failed request not repeated, stops at once on 403 or 429; at most 1 requests in a full run; no key or account. Captured by `scripts/build-canopy.mjs` through PDAL 2.10.2 (and GDAL); a thinned sample of points per chunk (EPT resolution 25 m inner, 80 m outer). No key or account. Manual only: the updater never runs it on a schedule (hundreds of megabytes through an external tool, and the archive can be reprocessed); its registry entry holds the reason, the command and what to check afterwards, and `node scripts/update.mjs --only canopy-lidar --force` is the one way it starts. The footprint index and the point count PDAL reports are parsed with strict schemas (`scripts/lib/canopy-reads.mjs`).
- **Unit of record:** One elevation cell (the grid's pixel) with a cover share and a mean canopy height.
- **Count:** 59,740,342 points read in 124 chunks, captured 2026-11-28 (`data/raw/canopy-inputs.json`); inner 875 by 745 cells (516,832 land cells, 99.92% with a lidar answer), outer 657 by 657 cells (195,956 land cells, 99.93%). Mean land cover 0.5496 inner and 0.6127 outer; mean canopy height 12.01 m inner and 15.3 m outer.
- **Fields kept:** canopy cover and height, reduced to two grids. In detail: Per cell in `data/raw/canopy-inner.png` and `canopy-outer.png`: R = cover x 255, G = mean canopy height in metres x 4, B = 255 with a lidar answer else 0. Baked maps: R = cover in 16 levels, G = height in 2 m steps, B = 0 (`public/terrain/duluth-canopy.json`, `encoding`).
- **Field notes:** Cover is canopy first returns divided by all first returns in the cell; canopy is 3 to 60 m above ground; at least 3 first returns are needed; noise classes 7 and 18 are dropped; cells at or below 184.5 m are forced to cover 0 and height 0. The baked map is 3 by 3 box-smoothed. The outer map's cover is moved toward the inner map's near the inner map's edge (`blendSeam`, `scripts/lib/canopy-map.mjs`). One outer chunk has no ground (`noGroundChunks`).
- **Join keys:** the grid (one pixel per elevation cell).
- **Coverage:** Inner: the map box. Outer: only cells whose centre is outside the inner rectangle and within 0.88 of the disc radius.
- **Freshness:** Captured 2026-11-28. Cadence `manual`: a routine run never fetches it. The lidar collection dates are those of the named USGS projects (only `USGS_LPC_WI_Bayfield_2016` names a year); they are not recorded in this repository.
- **Terms:** USGS 3DEP lidar, public domain; credit "Tree cover is simulated from USGS 3DEP lidar canopy cover and height.".
- **In this repo:** Capture `scripts/build-canopy.mjs`; pinned `data/raw/canopy-inner.png` (committed); pinned `data/raw/canopy-outer.png` (committed); manifest `data/raw/canopy-inputs.json`; bake `scripts/build-canopy-map.mjs`; baked `public/terrain/duluth-canopy.png`, `public/terrain/duluth-outer-canopy.png`; read by `src/scene/forest.ts`; baked sidecars `public/terrain/duluth-canopy.json` and `public/terrain/duluth-outer-canopy.json`; sha256 of `data/raw/canopy-inner.png` `d5777b43103ab060793aac0877988fbcd5a8e34a688aad6fd78c25f448493074`, of `data/raw/canopy-outer.png` `26bf1417b35bfce6e85e13a4abc39a2c3f069ade4ae290770cce066dd21d3502`; `npm run build:canopy` runs the capture and reduction; the page-side schema is `CanopyMapJsonSchema`.
- **Limits:** Cover and mean height per 52 m cell (inner) or 210 m cell (outer), from a thinned point sample. Not a tree inventory; no species. The trees drawn are simulated from it. The header of `scripts/build-canopy-map.mjs` says 32 cover levels; the baked sidecar says 16, and the sidecar is the file the page reads.

## NAIP aerial photo

- **Key:** imagery-naip
- **What it is for here:** The aerial photo draped on the land (not on open water, which is painted from the elevation data).
- **Publisher:** US Geological Survey, National Agriculture Imagery Program (NAIP), USGS NAIPPlus image service.
- **Source:** `https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage` (`public/terrain/duluth-photo.json`, `requestUrl`).
- **Access:** Kind `document`; host `naip`: one request at a time, no pause between requests, a failed request not repeated, stops at once on 403 or 429; at most 2 requests in a full run; no key or account. Captured by `scripts/build-imagery.mjs --date YYYY-MM-DD`: one `exportImage` request per crop, Web Mercator box computed from the crop's grid, `format=jpg`, `compressionQuality=80`. The JPEG file is the bytes the server sent. No key or account. Manual only: the updater never runs it on a schedule (the mosaic can be re-flown, so a new download may not be identical); its registry entry holds the reason, the command and what to check afterwards, and its plan lists the two addresses (`scripts/lib/imagery.mjs`).
- **Unit of record:** One image (inner 1,750 by 1,490 pixels, about 26 m a pixel; outer 1,024 by 1,024).
- **Count:** 2 images captured 2026-11-28 (inner 501,351 bytes, outer 194,255 bytes).
- **Fields kept:** JPEG pixels. In detail: The JPEG bytes; the sidecar's `source`, `requestUrl`, `width`, `height`, `bboxSR`, `bbox`, `grid`, `sha256`, `bytes`, `quality`, `capturedOn`, `licence`, `attribution`.
- **Field notes:** The image mosaic has flight-line seams and black no-data blocks over open water and a faint tone seam between flight strips on land. The photo is sharper inside the inner map than outside.
- **Join keys:** the grid.
- **Coverage:** The inner map box and the outer square.
- **Freshness:** Cadence `manual`: a routine run never fetches it. Captured 2026-11-28. The flight year of the imagery is not recorded in the sidecar. The service's mosaic can change; a changed hash stops the bake unless `--update`.
- **Terms:** Public domain (USGS NAIP); credit "Aerial imagery: USGS National Agriculture Imagery Program (NAIP), public domain.".
- **In this repo:** Capture `scripts/build-imagery.mjs`; pinned `public/terrain/duluth-photo.jpg` (committed); pinned `public/terrain/duluth-photo.json` (committed); pinned `public/terrain/duluth-outer-photo.jpg` (committed); pinned `public/terrain/duluth-outer-photo.json` (committed); read by `src/scene/photo.ts`; `npm run build:imagery` runs the capture and bake; the page-side schema is `PhotoJsonSchema`.
- **Limits:** Not dated in this repository; do not use to say what stood on a lot on a given day.

---

# Group: Weather

All live weather feeds are read by the visitor's browser, with no key and no server of this project in between. They refresh every 5 minutes (`SNAPSHOT_EVERY_MS`, `src/ui/refresh.ts:10`). A reading older than 90 minutes is drawn dimmed and one older than 24 hours is left out and counted (`STALE_AFTER_MIN`, `EXPIRED_AFTER_MIN`, `src/contract.ts:302`, `src/contract.ts:304`). The station keys that join one physical station across feeds are `canonicalStationKey` (`src/data/keys.ts:19`). Terms for these feeds are the publishers' own; this repository records no licence text for them except where a block says so.

## National Weather Service stations

- **Key:** weather-nws
- **What it is for here:** Air temperature and wind from airport stations, road-sensor stations and citizen stations that report through the Citizen Weather Observer Program and the Automatic Packet Reporting System (CWOP/APRS).
- **Publisher:** National Weather Service (NOAA).
- **Source:** `https://api.weather.gov/stations/{id}/observations/latest`, one request per station in the inventory (`src/data/sources/nws.ts`).
- **Access:** Kind `browser-live`; asked every 5 minutes; 20 s timeout; no key or account. Live by the browser, at most 6 requests at once, no key; a 404 or a failed request counts as unreachable.
- **Unit of record:** One latest observation of one station.
- **Count:** 28 stations in the committed inventory (captured 2026-11-29; `src/data/inventory.json`), inside the inner map box. By `provider`: empty 6; APRSWXNET 8; MesoWest 8; OTHER-MTR 2; NOS-NWLON 1; ASOS-HFM 1; MARITIME 1; HADS 1.
- **Fields kept:** `temperature`, `windSpeed`, `windDirection`, `windGust`, `timestamp`. In detail: `properties.timestamp`, `properties.temperature` (`{ unitCode, value }`, unit `wmoUnit:degC`, value may be null), `properties.windSpeed`, `properties.windDirection`, `properties.windGust` (each `{ unitCode, value }`). Position, name and elevation come from the inventory, not the observation (`src/data/schemas.ts`, `NwsObservationSchema`, `NwsWindSchema`).
- **Field notes:** A provider `APRSWXNET` station is a citizen station (CWOP/APRS); a 4-character `K???` id is an airport ASOS/AWOS; `MN###` is a MnDOT road sensor (`nwsNetwork`, `src/data/sources/nws.ts`). A null temperature counts as "without temperature". An NWS id `K???` loses its K for the cross-source key (`KDLH` is `DLH`).
- **Join keys:** `stationKey` (`canonicalStationKey`); NWS and IEM share one namespace.
- **Coverage:** The inner map box (one request per station is too costly beyond it).
- **Freshness:** Live, every 5 minutes (cadence `now`). The inventory is dated 2026-11-29; a weekly workflow refreshes it.
- **Terms:** Not recorded in this repository; credit "National Weather Service".
- **In this repo:** read by `src/data/sources/nws.ts` (the fetcher); schemas `src/data/schemas.ts`; inventory `src/data/inventory.json`; fixtures `test/fixtures/nws-observations.json`, `nws-observations-wind.json`, `nws-stations-page.json` (captured 2026-11-28).
- **Limits:** Citizen station readings are unverified (a sensor on a sunny wall reads high). Not a historical record: only the latest observation.

## Iowa Environmental Mesonet

- **Key:** weather-iem
- **What it is for here:** Air and road-pavement temperature and wind from MnDOT and WisDOT road sensors, airport and river and fire-weather stations, including stations on the outer disc.
- **Publisher:** Iowa Environmental Mesonet (mesonet.agron.iastate.edu), a research service that relays government station networks (README: "Government and research").
- **Source:** `https://mesonet.agron.iastate.edu/api/1/currents.json?station={id}&station={id}...` with one `station` parameter per inventory station (`src/data/sources/iem.ts`).
- **Access:** Kind `browser-live`; asked every 5 minutes; 20 s timeout; no key or account. Live by the browser, one request for every station, no key.
- **Unit of record:** One current-conditions row of one station.
- **Count:** 33 stations in the committed inventory (captured 2026-11-29; `src/data/inventory.json`), of which 13 lie outside the inner map. By network: MN_RWIS 13; MN_DCP 7; MN_ASOS 4; WI_DCP 3; MN_COOP 2; WI_ASOS 2; WI_RWIS 1; WI_COOP 1.
- **Fields kept:** `station`, `network`, `name`, `lat`, `lon`, `utc_valid`, `tmpf`, `tsf0`, `tsf1`, `tsf2`, `tsf3`, `sknt`, `drct`, `gust`. In detail: `station`, `name`, `network`, `lat`, `lon`, `utc_valid`, `tmpf` (air, degrees Fahrenheit), `tsf0` to `tsf3` (pavement, degrees Fahrenheit, road sensors only), `sknt` (wind speed, knots), `drct` (direction the wind blows from, degrees), `gust` (knots) (`IemRowSchema`, `IemWindSchema`).
- **Field notes:** The feed carries no elevation. A pavement reading comes from the first non-null of `tsf0` to `tsf3`. A station id can exist in another state's network, so a row is used only when station and network both match the inventory. The Lake Superior National Estuarine Research Reserve station `PKBW3` is marked a research operator.
- **Join keys:** `stationKey`; shared namespace with NWS (an IEM id passes through unchanged).
- **Coverage:** The outer box (west -93.05, east -91.25, south 46.15, north 47.39) within 60 km of the map centre, kept only when the station carries an air temperature at capture time (`src/contract.ts:24`, `:36`).
- **Freshness:** Live, every 5 minutes (cadence `now`).
- **Terms:** Not recorded in this repository; credit "Iowa Environmental Mesonet".
- **In this repo:** read by `src/data/sources/iem.ts` (the fetcher); schemas `src/data/schemas.ts`; inventory capture `scripts/capture-inventory.mjs`; fixtures `test/fixtures/iem-currents.json`, `iem-currents-wind.json`.
- **Limits:** Values are relayed from other networks and carry the Iowa service's latency. A pavement temperature is not an air temperature.

## Ambient Weather Network

- **Key:** weather-ambient
- **What it is for here:** Air temperature and wind from privately owned backyard stations that their owners made public.
- **Publisher:** Ambient Weather Network (stations owned by private individuals).
- **Source:** `https://lightning.ambientweather.net/devices?$publicBox=<box>&$limit=500` (`src/data/sources/ambient.ts`).
- **Access:** Kind `browser-live`; asked every 5 minutes; 20 s timeout; no key or account. Live by the browser, no key. The inner box is asked every 5 minutes; a second, larger request for the outer box is asked about every 15 minutes (README).
- **Unit of record:** One public device.
- **Count:** About 100 stations in the inner map and more on the outer disc (README); the count varies with each reply.
- **Fields kept:** `_id`, `info.name`, `info.slug`, `info.coords.coords.lat`, `info.coords.coords.lon`, `info.coords.elevation`, `lastData.tempf`, `lastData.dateutc`, `lastData.windspeedmph`, `lastData.winddir`, `lastData.windgustmph`. In detail: An allow-list only: `_id`, `info.name`, `info.slug`, `info.coords.coords.lat`, `info.coords.coords.lon`, `info.coords.elevation`, `lastData.tempf` (degrees Fahrenheit), `lastData.dateutc` (epoch milliseconds), and for wind `lastData.windspeedmph`, `lastData.winddir`, `lastData.windgustmph` (`AmbientDeviceSchema`, `AmbientWindSchema`). The device's MAC address and street address are stripped by the parse and never reach the page.
- **Field notes:** Some devices send an empty string for elevation; it reads as no elevation. A device with no temperature or no time counts as "without temperature". Ambient's per-station page answers 404 for every public slug (checked 2026-11-28), so a reading links to the network's home page.
- **Join keys:** `stationKey` is `ambient:<_id>`. A station seen at the geocoded centre of Duluth, or at the same spot as another citizen station with a different name, is flagged "position not set" (`src/data/position.ts`).
- **Coverage:** The inner map box and, in the second request, the outer box.
- **Freshness:** Live, every 5 minutes (cadence `now`).
- **Terms:** Not recorded in this repository; credit "Ambient Weather Network".
- **In this repo:** read by `src/data/sources/ambient.ts` (the fetcher); schemas `src/data/schemas.ts`; fixtures `test/fixtures/ambient-devices.json`, `ambient-devices-wind.json`.
- **Limits:** Citizen readings are unverified and owners can place a station anywhere. Not a calibrated network.

## NOAA CO-OPS harbor gauge

- **Key:** weather-coops
- **What it is for here:** Air and water temperature and wind at the Duluth harbor gauge.
- **Publisher:** NOAA, Center for Operational Oceanographic Products and Services (CO-OPS), Tides and Currents.
- **Source:** `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?date=latest&station={id}&product={product}&units=metric&time_zone=gmt&format=json&application=duluth-temp-map`, products `air_temperature`, `water_temperature` and `wind` (`src/data/sources/coops.ts`).
- **Access:** Kind `browser-live`; asked every 5 minutes; 20 s timeout; no key or account. Live by the browser, one request per gauge and product, no key.
- **Unit of record:** One latest value of one product at one gauge.
- **Count:** 1 gauge (`9099064`, `COOPS_STATIONS`, `src/data/sources/coops.ts:14`), 3 products.
- **Fields kept:** `metadata.id`, `metadata.name`, `metadata.lat`, `metadata.lon`, `data.t`, `data.v`, `data.s`, `data.d`, `data.g`. In detail: `metadata.id`, `metadata.name`, `metadata.lat`, `metadata.lon` (text numbers), `data[].t` (GMT `YYYY-MM-DD HH:mm`), `data[].v` (text); for wind `data[].s`, `data[].d`, `data[].g`. A missing product answers an error envelope `{ error: { message } }`, kept apart from data (`CoopsResponseSchema`, `CoopsWindResponseSchema`).
- **Field notes:** Metric units: degrees Celsius and metres per second. Values arrive as text and may be empty. The gauge's cross-source key is its NWS location id `DULM5` (`COOPS_ALIASES`, `src/data/keys.ts`).
- **Join keys:** `stationKey` `DULM5`.
- **Coverage:** One gauge in Duluth harbor.
- **Freshness:** Live, every 5 minutes (cadence `now`).
- **Terms:** Not recorded in this repository; credit "NOAA CO-OPS".
- **In this repo:** read by `src/data/sources/coops.ts` (the fetcher); schemas `src/data/schemas.ts`; fixtures `test/fixtures/coops-air.json`, `coops-water.json`, `coops-wind.json`.
- **Limits:** One point. The water reading is a harbor gauge, not the lake.

## USGS water services

- **Key:** weather-usgs
- **What it is for here:** Water temperature (and air temperature where a gauge reports it) from active river gauges.
- **Publisher:** US Geological Survey, Water Services (National Water Information System).
- **Source:** `https://waterservices.usgs.gov/nwis/iv/?format=json&bBox=<west>,<south>,<east>,<north>&parameterCd=00010,00020&siteStatus=active` (`src/data/sources/usgs.ts`).
- **Access:** Kind `browser-live`; asked every 5 minutes; 20 s timeout; no key or account. Live by the browser, one request, no key.
- **Unit of record:** One time series (one site, one parameter); the last value is the reading.
- **Count:** Varies with the active gauges in the box on the day; an empty list is a real answer, not an error.
- **Fields kept:** `sourceInfo.siteName`, `sourceInfo.siteCode`, `sourceInfo.geoLocation.geogLocation.latitude`, `sourceInfo.geoLocation.geogLocation.longitude`, `variable.variableCode`, `variable.noDataValue`, `values.value.value`, `values.value.dateTime`. In detail: `sourceInfo.siteName`, `sourceInfo.siteCode[0]`, `sourceInfo.geoLocation.geogLocation.latitude` and `longitude`, `variable.variableCode[0]`, `variable.noDataValue`, `values[0].value[]` items `{ value, dateTime }` (`UsgsTimeSeriesSchema`).
- **Field notes:** Parameter `00010` is water temperature and `00020` is air temperature; the page takes the value as degrees Celsius without conversion (`src/data/sources/usgs.ts`). A value equal to `noDataValue` is dropped.
- **Join keys:** `stationKey` `usgs:<site code>`.
- **Coverage:** The inner map box.
- **Freshness:** Live, every 5 minutes (cadence `now`).
- **Terms:** Not recorded in this repository; credit "USGS Water Services".
- **In this repo:** read by `src/data/sources/usgs.ts` (the fetcher); schemas `src/data/schemas.ts`; fixture `test/fixtures/usgs-iv.json`.
- **Limits:** A river gauge's water temperature is not an air temperature. Few active gauges report temperature.

## Open-Meteo model grid (inner)

- **Key:** openmeteo-grid
- **What it is for here:** The model-estimate layer over the inner map: a 13 by 11 grid of the weather model's 2 m air temperature and 10 m wind. A model estimate, not a measurement.
- **Publisher:** Open-Meteo (a weather model service).
- **Source:** `https://api.open-meteo.com/v1/forecast?latitude=<143 values>&longitude=<143 values>&current=...&wind_speed_unit=ms`, with `current=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m` (`src/data/openMeteo.ts`).
- **Access:** Kind `browser-live`; asked every 1 hour; 20 s timeout; 143 grid points per request; no key or account. Live by the browser, one request, no key. Asked every hour while the Model layer is on (`MODEL_EVERY_MS`, `src/ui/refresh.ts:25`); the page counts the points it has asked for in the last 24 hours and skips the request past 9,000 (the provider's free limit is 10,000 points a day).
- **Unit of record:** One grid point (a model cell).
- **Count:** 143 points per request (`points` of the registry entry); the page constant is `MODEL_GRID_POINTS` (`src/data/schemas.ts:325`), with edges on the map box.
- **Fields kept:** `temperature_2m`, `wind_speed_10m`, `wind_direction_10m`, `wind_gusts_10m`. In detail: `latitude`, `longitude`, `elevation`, `current.time`, `current.temperature_2m`, `current.wind_speed_10m`, `current.wind_direction_10m`, `current.wind_gusts_10m` (`OpenMeteoPointSchema`).
- **Field notes:** `current.time` is GMT with no zone suffix. Wind is in metres per second. A response of other than 143 points is rejected, because the grid is rebuilt from request order. One bad wind cell makes the whole wind grid null.
- **Join keys:** none; by position.
- **Coverage:** The inner map box.
- **Freshness:** Live, every hour (cadence `hourly`).
- **Terms:** CC BY 4.0; credit "Model estimate: Open-Meteo (CC BY 4.0)" (README table; `src/ui/sources.ts`).
- **In this repo:** read by `src/data/openMeteo.ts`, `src/ui/refresh.ts` (the fetcher and the budget); schemas `src/data/schemas.ts`; fixtures `test/fixtures/openmeteo-grid.json`, `openmeteo-grid-wind.json`.
- **Limits:** A model estimate; always labelled as one. It does not know the shore breeze at a street.

## Open-Meteo point estimate

- **Key:** openmeteo-point
- **What it is for here:** The model's temperature at the exact point a person clicks on bare ground, shown with the three nearest real measurements.
- **Publisher:** Open-Meteo.
- **Source:** `https://api.open-meteo.com/v1/forecast?latitude=<lat>&longitude=<lon>&current=temperature_2m` (`src/data/openMeteo.ts`, `pointEstimateUrl`).
- **Access:** Kind `browser-live`; asked on demand (a click); 20 s timeout; 1 grid point per request; no key or account. Live by the browser on a click, one point, no key; counts against the same daily budget.
- **Unit of record:** One point.
- **Count:** 1 point per request (`points` of the registry entry); one per click.
- **Fields kept:** `temperature_2m`. In detail: `latitude`, `longitude`, `elevation` (the model's height, `modelElevM`), `current.time`, `current.temperature_2m` (`OpenMeteoPointSchema`).
- **Field notes:** The model uses its own ground height, which can differ from the map's.
- **Join keys:** none; by position.
- **Coverage:** Anywhere.
- **Freshness:** Live, at click time (cadence `now`).
- **Terms:** CC BY 4.0; credit "Model estimate: Open-Meteo (CC BY 4.0)".
- **In this repo:** read by `src/data/openMeteo.ts` (`parsePointEstimate`); fixtures `test/fixtures/openmeteo-point.json`, `openmeteo-point-wind.json`.
- **Limits:** A model estimate, not a measurement.

## Open-Meteo outer grid

- **Key:** openmeteo-outer
- **What it is for here:** The background of the continuous temperature field over the outer disc: a 17 by 17 grid of the model's 2 m air temperature, brought to the ground's height and pulled toward nearby stations. It also gives area estimates (`~`) where no station lies inside an area.
- **Publisher:** Open-Meteo.
- **Source:** `https://api.open-meteo.com/v1/forecast?latitude=<289 values>&longitude=<289 values>&current=temperature_2m` (`src/data/outerModel.ts`).
- **Access:** Kind `browser-live`; asked every 90 minutes; 20 s timeout; 289 grid points per request; no key or account. Live by the browser, one request, no key. Asked about every 90 minutes while Areas is on (`OUTER_FIELD_EVERY_MS`, `src/ui/refresh.ts:26`); a failed request is retried after 5 minutes. The request URL stays under 7,500 characters (the provider refused a 9,148-character one with HTTP 414).
- **Unit of record:** One grid point.
- **Count:** 289 points per request (`points` of the registry entry); the page constant is `OUTER_GRID_POINTS` (`src/data/schemas.ts:337`), with edges on the outer box, about 8.5 km apart.
- **Fields kept:** `temperature_2m`. In detail: The same point fields as `openmeteo-grid`; wind is not asked for.
- **Field notes:** `current.time` is GMT with no zone suffix; every point must carry the same time or the response is rejected.
- **Join keys:** none; by position.
- **Coverage:** The outer box (west -93.05, east -91.25, south 46.15, north 47.39).
- **Freshness:** Live, every 90 minutes (cadence `hourly`).
- **Terms:** CC BY 4.0; credit "Model estimate: Open-Meteo (CC BY 4.0)".
- **In this repo:** read by `src/data/outerModel.ts`, `src/ui/refresh.ts` (the fetcher and the budget); schemas `src/data/schemas.ts`.
- **Limits:** A model estimate. The shading outside every named area is an estimate and is labelled as one.

## Station inventory capture

- **Key:** station-inventory
- **What it is for here:** The list of stations the live NWS and IEM requests are driven by (ids, names, positions, elevations, providers), so the page asks only for stations that exist.
- **Publisher:** National Weather Service (the station list) and Iowa Environmental Mesonet (its networks), assembled by this project.
- **Source:** `https://api.weather.gov/stations` and `https://mesonet.agron.iastate.edu/api/1/currents.json`: stations of `state=MN,WI` with `limit=500` from the first, and the networks MN_ASOS, MN_RWIS, MN_DCP, MN_COOP, WI_ASOS, WI_RWIS, WI_DCP and WI_COOP (`network=<network>`) from the second (`scripts/capture-inventory.mjs`).
- **Access:** Kind `paged`; page size 500; host `nws`: one request at a time, no pause between requests, a failed request asked once more after 0 s, stops at once on 403 or 429; host `iem`: one request at a time, no pause between requests, a failed request asked once more after 0 s, stops at once on 403 or 429; at most 20 requests in a full run; no key or account. Captured by `scripts/capture-inventory.mjs --date YYYY-MM-DD`, a wrapper over `node scripts/update.mjs --date YYYY-MM-DD --only station-inventory --force --no-bake` (the registry entry `station-inventory`, fetched through the updater's engine with its guard); refreshed every Monday by `.github/workflows/inventory.yml`, which refuses a change that loses more than 20 percent of a network's stations.
- **Unit of record:** One station.
- **Count:** 28 NWS stations and 33 IEM stations, captured 2026-11-29.
- **Fields kept:** `id`, `name`, `lat`, `lon`, `elevM`, `provider`, `network`. In detail: NWS: `id`, `name`, `lat`, `lon`, `elevM`, `provider`. IEM: `id`, `network`, `name`, `lat`, `lon`. Plus `capturedOn`, `bounds`, `iemBounds` (`InventorySchema`, `src/data/schemas.ts:359`).
- **Field notes:** NWS keeps stations in the inner map. IEM keeps stations in the outer box within the outer disc and, outside the inner map, only those with an air temperature at capture time, so river gauges and dead stations stay out. A nonsense elevation (a buoy reports 1.037e+38) becomes null.
- **Join keys:** `id` is the key the live feeds use; the cross-source key is `canonicalStationKey`.
- **Coverage:** The inner box for NWS; the outer box for IEM.
- **Freshness:** Captured 2026-11-29. Declared interval 7 days (cadence `weekly`), due again after 2026-12-06.
- **Terms:** Not recorded in this repository; credit "National Weather Service; Iowa Environmental Mesonet".
- **In this repo:** Capture `scripts/capture-inventory.mjs` (`npm run capture:inventory`); fetched through the updater (`node scripts/update.mjs --only station-inventory`); pinned `src/data/inventory.json` (committed); read by `src/data/stationInventory.ts`, `scripts/check-inventory-change.mjs`, `scripts/capture-fixtures.mjs`; parsed with `InventorySchema` in `src/data/schemas.ts`.
- **Limits:** A station that exists but is silent shows as unreachable. Key-gated networks are not in it (see "Not available or not used").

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
| `data/raw/areas-airport-osm.json`, `data/raw/aerodrome-osm-inputs.json`; seam node `x-overpass` | `aerodrome-osm` |
| `data/raw/canopy-inputs.json`, `canopy-inner.png`, `canopy-outer.png`; seam node `x-lidar` | `canopy-lidar` |
| `data/raw/terrain-tiles-inputs.json` (cache `data/cache/terrain-tiles`), `public/terrain/duluth.json`, `duluth-outer.json`; seam node `x-terrarium` | `elevation-terrarium` |
| `public/terrain/duluth-photo.jpg`, `duluth-photo.json`, `duluth-outer-photo.jpg`, `duluth-outer-photo.json`; seam node `x-naip` | `imagery-naip` |
| `src/data/inventory.json`; seam node `f-inventory` | `station-inventory` |
| seam nodes `x-nws`, `x-iem`, `x-ambient`, `x-coops`, `x-usgs`, `x-openmeteo` | `weather-nws`, `weather-iem`, `weather-ambient`, `weather-coops`, `weather-usgs`, `openmeteo-grid`, `openmeteo-point`, `openmeteo-outer` |
| `test/fixtures/*` (seam node `f-fixtures`) | not a dataset: trimmed copies of the weather responses for tests, captured 2026-11-28 (`test/fixtures/manifest.json`) |
| seam nodes `x-device`, `x-storage`, `x-vite`, `x-operator` | not datasets: the browser's location and storage, build constants, the operator's command line |
