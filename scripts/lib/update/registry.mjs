// @pocTriage: not a throwaway. The source registry of the data updater (issue #58, item source-registry): every source listed in docs/datasets.md,
// declared once, parsed with the strict schema in ./schema.mjs at load.
//
// The registry FOLLOWS TODAY'S SCRIPTS. Where a capture script or lib exports a constant or a builder (a field list, a layer address, a query), the value
// here is imported from it and not retyped; where a script holds a literal, the literal is copied here and test/update-registry.test.ts asserts that the
// script's source (or the manifest the script wrote) still holds the same value. Nothing in the existing scripts reads this file yet.
//
// The live browser feeds are in ./registry-live.mjs, which imports nothing, so the browser's module can be generated from it later. This file is
// Node-side: it reads one authored file (data/authored/areas-v3.json) to build the district street query exactly as scripts/capture-areas.mjs does, and the two
// committed elevation sidecars (public/terrain/duluth.json, duluth-outer.json) to list the two imagery addresses a manual run would fetch.
// Pure otherwise: no clock, no network, no write.
import { readFileSync } from 'node:fs';
import { PROPERTY_CACHE_MAX_AGE_DAYS } from '../cache-policy.mjs';
import { CITY_PAGE_SIZE, CITY_SOURCES } from '../city-records.mjs';
import { definitionStreetNames, parseDistrictDefinition, streetQuery } from '../districts.mjs';
import { TIGER_LINE_LAYERS, tigerLinesUrl } from '../geojson.mjs';
import { AIRPORT_TAG_KEYS } from '../airports.mjs';
import { AIRPORTS_QUERY } from '../airports-capture.mjs';
import { AERODROME_QUERY, DISTRICT_FILE, STREET_BOX, SUPERIOR_URL, tigerAreaUrl } from '../areas-capture.mjs';
import { BUILDINGS_TMP, OVERTURE_RELEASE, buildingsSql } from '../buildings-capture.mjs';
import { imageryRequests } from '../imagery.mjs';
import { BRIDGES_QUERY, streetsUrl } from '../lines-capture.mjs';
import { ATTACHMENT_FIELDS, MATTERS_LIMIT, MATTER_FIELDS, mattersSinceUrl, renewalSearchUrl } from '../liquor-licences.mjs';
import { NEIGHBORHOODS_URL } from '../neighborhoods-capture.mjs';
import { OPEN_SPACE_LAYERS, openSpaceBaseUrl, openSpaceCountUrl } from '../openspace-capture.mjs';
import { PLACE_TAG_KEYS, placesQuery } from '../places.mjs';
import { PARCELS_LAYER_URL, PARCEL_OUT_FIELDS } from '../property.mjs';
import { ROSTER_BASE_URL, ROSTER_PAGE_SIZE } from '../rental-roster.mjs';
import { FORFEIT_FIELDS, FORFEIT_LAYER_URL, FORFEIT_PAGE_SIZE, TAX_FIELDS, forfeitQuery, taxQuery } from '../tax-forfeit.mjs';
import { PAGE_SIZE as STREAM_PAGE_SIZE, STREAM_FIELDS, TRAIL_FIELDS, WAY_TAG_KEYS, streamsUrl, trailsUrl, waysQuery } from '../ways.mjs';
import { HOSTS } from './hosts.mjs';
import { LIVE_SOURCES } from './registry-live.mjs';
import { parseRegistry } from './schema.mjs';

/** The map rectangle every box-shaped capture uses (scripts/capture-*.mjs `BOX`; scripts/lib/openspace-capture.mjs `BOX`). */
export const MAP_BOX = Object.freeze({ west: -92.45, east: -91.85, south: 46.6, north: 46.95 });

/**
 * Freshness intervals in days, by group: the proposal of the spec's open gap (docs/specs/data-updater-spec.md, freshness-policy), set here so the
 * maintainer can change one number. The seven sources of REFRESH_SOURCES keep the cache-policy interval.
 */
export const INTERVAL_DAYS = Object.freeze({
  property: PROPERTY_CACHE_MAX_AGE_DAYS,
  stationInventory: 7,
  ways: 90,
  rare: 180,
});

const days = (value) => ({ unit: 'days', value });
const MANUAL = Object.freeze({ unit: 'manual' });
const OSM_TERMS = 'ODbL';
const OSM_CREDIT = 'OpenStreetMap contributors';
const OVERPASS_ROTATION = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const OVERPASS_MAIN = ['https://overpass-api.de/api/interpreter'];

/** Split `base?k=v&k=v` into the base and its parameters as written (values stay encoded): the `raw` encoding of the request schema. */
export function rawQuery(url) {
  const at = url.indexOf('?');
  if (at < 0) return { url, params: [] };
  const params = url
    .slice(at + 1)
    .split('&')
    .map((kv) => {
      const eq = kv.indexOf('=');
      return eq < 0 ? [kv, ''] : [kv.slice(0, eq), kv.slice(eq + 1)];
    });
  return { url: url.slice(0, at), params };
}

const PAGING = new Set(['resultOffset', 'resultRecordCount']);
const withoutPaging = (pairs) => pairs.filter(([k]) => !PAGING.has(k));

/** The fixed query of scripts/capture-parcels.mjs (`FIXED`), one pair each; the manifest data/raw/parcels-inputs.json records exactly these. */
const PARCEL_FIXED = [
  ['where', '1=1'],
  ['geometry', `${MAP_BOX.west},${MAP_BOX.south},${MAP_BOX.east},${MAP_BOX.north}`],
  ['geometryType', 'esriGeometryEnvelope'],
  ['inSR', '4326'],
  ['spatialRel', 'esriSpatialRelIntersects'],
  ['outFields', PARCEL_OUT_FIELDS.join(',')],
  ['returnGeometry', 'true'],
  ['outSR', '4326'],
  ['geometryPrecision', '6'],
  ['orderByFields', 'OBJECTID'],
  ['f', 'json'],
];
/** The id-only query of scripts/capture-parcels.mjs: the fixed pairs it keeps, then `returnIdsOnly`. */
export const PARCEL_ID_QUERY_KEYS = Object.freeze(['where', 'geometry', 'geometryType', 'inSR', 'spatialRel', 'f']);
const PARCEL_IDS = [...PARCEL_FIXED.filter(([k]) => PARCEL_ID_QUERY_KEYS.includes(k)), ['returnIdsOnly', 'true']];

// The bridges, airports and aerodrome queries, the Lake Avenue and census places addresses and the district street box live in the capture libs of the lines,
// airports and areas (scripts/lib/lines-capture.mjs, airports-capture.mjs, areas-capture.mjs), since their capture scripts became wrappers over the updater.
/** scripts/lib/ways.mjs `waysQuery()`: the highway ways and the stream and river ways in one answer (the query lives in the lib since the capture became a wrapper). */
const WAYS_QUERY = waysQuery();
/** The two exportImage requests of scripts/build-imagery.mjs from the committed elevation sidecars: what a manual run would fetch (scripts/lib/imagery.mjs). */
const imageryRequestList = () => {
  const grid = (name) => JSON.parse(readFileSync(new URL(`../../../public/terrain/${name}.json`, import.meta.url), 'utf8'));
  return imageryRequests({ inner: grid('duluth'), outer: grid('duluth-outer') }).map((r) => ({ method: 'GET', url: r.url, body: null }));
};
/** The district street query: built from the street names of the authored district file (DISTRICT_FILE) with the lib's builder. */
const districtStreetsQuery = () => {
  const definition = parseDistrictDefinition(readFileSync(new URL(`../../../${DISTRICT_FILE}`, import.meta.url), 'utf8'));
  return streetQuery(definitionStreetNames(definition), STREET_BOX);
};

/** The Overture buildings query: the SQL, release and scratch output name are those of scripts/lib/buildings-capture.mjs (the capture script's own). */
const BUILDINGS_SQL = buildingsSql(MAP_BOX);

/** The defaults of a captured source; each entry overrides what differs. */
const source = (over) => ({
  hosts: [],
  budget: 1,
  schemas: [],
  fieldsKept: [],
  outputs: [],
  manifest: null,
  capture: null,
  bakes: [],
  readBy: [],
  fetchedWith: null,
  refreshKey: null,
  note: null,
  ...over,
});

const openSpace = (key, layer, publisher, bakes, readBy) => {
  const spec = OPEN_SPACE_LAYERS[layer];
  const base = rawQuery(openSpaceBaseUrl(layer));
  return source({
    key,
    title: spec.label,
    publisher,
    kind: 'counted-paged',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.ways),
    hosts: [layer === 'parks' ? 'arcgis-utility' : 'stlouis-county'],
    budget: 13,
    request: {
      kind: 'counted-paged',
      mode: 'arcgis-count',
      url: base.url,
      params: base.params,
      countParams: rawQuery(openSpaceCountUrl(layer)).params,
      encoding: 'raw',
      idField: 'OBJECTID',
      pageSize: spec.page,
      maxPages: 12,
      portal: null,
    },
    schemas: [{ name: 'parseOpenSpacePage', path: 'scripts/lib/openspace-capture.mjs' }],
    fieldsKept: [...spec.fields],
    outputs: [{ path: `data/raw/${spec.file}`, store: 'committed' }],
    manifest: { path: `data/raw/${key}-inputs.json`, form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-openspace.mjs',
    bakes,
    readBy,
    terms: 'public data published by the agency named in the credit; no licence text is stated by the service',
    credit: spec.credit,
    note: 'fetched through the engine; a file over 5,000,000 bytes (COMMIT_LIMIT_BYTES) is refused by finishOpenSpace, where the old capture moved it to data/cache; none is that large today',
    viaUpdater: true,
    // The pinned file keeps the capture's own bytes (one FeatureCollection in server order, each feature as the strict schema returns it), so
    // `finishOpenSpace` of the capture's lib writes it; `schema` names the file whose hash the manifest records.
    assembly: {
      records: 'features',
      schema: { name: 'parseOpenSpacePage', path: 'scripts/lib/openspace-capture.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishOpenSpace', path: 'scripts/lib/openspace-capture.mjs' },
    },
  });
};

const portalRecords = (key, citySource, title, refreshKey, cacheFile, manifestFile, format, captureScript, credit) =>
  source({
    key,
    title,
    publisher: 'City of Duluth, through its licence and permit portal (Tyler EnerGov Citizen Self Service)',
    kind: 'keyword-fanout',
    cadence: 'weekly',
    freshness: days(INTERVAL_DAYS.property),
    hosts: ['duluth-portal'],
    budget: Math.min(40, 1 + CITY_SOURCES[citySource].keywords.length * 20), // the page cap of one keyword (maxPagesPerKeyword) plus the criteria request; a real permits run needed more than 7
    request: {
      kind: 'keyword-fanout',
      url: ROSTER_BASE_URL,
      criteriaPath: '/energov/search/criteria',
      searchPath: '/energov/search/search',
      citySource,
      filterModule: CITY_SOURCES[citySource].filterModule,
      keywords: [...CITY_SOURCES[citySource].keywords],
      pageSize: CITY_PAGE_SIZE,
      maxPagesPerKeyword: 20,
    },
    schemas: [{ name: 'CityPageSchema', path: 'scripts/lib/city-records.mjs' }],
    fieldsKept: ['CaseId', 'CaseType', 'MainParcel', 'AddressDisplay', 'records as returned'],
    outputs: [{ path: cacheFile, store: 'cache' }],
    manifest: { path: manifestFile, form: format },
    capture: captureScript,
    bakes: ['scripts/build-property.mjs'],
    readBy: ['src/property/contract.ts'],
    refreshKey,
    terms: 'not stated by the portal; public records of the city',
    credit,
    note: 'the portal ignores type filters: every keyword answer is read and the kept types are chosen after reading (CITY_SOURCES keep rule)',
    viaUpdater: true,
    // One pinned cache file, as the capture wrote it: `finishCityRecords` of the city lib parses every page, de-duplicates by CaseId, keeps the source's types, parses
    // those with the source's record schema and writes one compact JSON array. The manifest is the updater's form since the real run of 2026-11-30.
    assembly: {
      records: 'portal',
      schema: { name: 'finishCityRecords', path: 'scripts/lib/city-records.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishCityRecords', path: 'scripts/lib/city-records.mjs' },
    },
  });

const CAPTURED_SOURCES = () => [
  source({
    key: 'county-lots',
    title: 'County lots with owner and value',
    publisher: 'St. Louis County, Minnesota, Enterprise GIS (Open Data service)',
    kind: 'counted-paged',
    cadence: 'weekly',
    freshness: days(INTERVAL_DAYS.property),
    hosts: ['stlouis-county'],
    budget: 40,
    request: {
      kind: 'counted-paged',
      mode: 'arcgis-ids',
      url: `${PARCELS_LAYER_URL}/query`,
      params: PARCEL_FIXED,
      countParams: PARCEL_IDS,
      encoding: 'search-params',
      idField: 'OBJECTID',
      pageSize: 2000,
      maxPages: 40,
      portal: null,
    },
    schemas: [{ name: 'ParcelRowSchema', path: 'scripts/lib/property.mjs' }],
    fieldsKept: [...PARCEL_OUT_FIELDS],
    outputs: [{ path: 'data/cache/parcels-stlouis.ndjson', store: 'cache' }],
    manifest: { path: 'data/raw/parcels-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-parcels.mjs',
    bakes: ['scripts/build-property.mjs'],
    readBy: ['src/property/contract.ts'],
    refreshKey: 'parcels',
    terms: 'not stated on the layer (its copyright text is empty); published by the county as Open Data',
    credit: 'St. Louis County, MN - Enterprise GIS (Open Data service, Parcels State Standard layer)',
    note: 'returnCountOnly reports one feature more than the service returns, so the ids-only list is the completeness check',
    viaUpdater: true,
    // The pinned file keeps the capture's own bytes (one strict county feature per line in OBJECTID order), so `finishParcels` of the lot lib writes it, with the
    // capture's floor of 50,000 rows. The manifest is the updater's form since the real run of 2026-11-30 (scripts/lib/property-manifests.mjs still reads the old form).
    assembly: {
      records: 'features',
      schema: { name: 'finishParcels', path: 'scripts/lib/property.mjs' },
      fields: null,
      sortBy: [],
      shape: 'ndjson',
      finish: { name: 'finishParcels', path: 'scripts/lib/property.mjs' },
    },
  }),
  source({
    key: 'rental-licences-city',
    title: 'City rental licences',
    publisher: 'City of Duluth, Life Safety division of the Fire Department, through the licence and permit portal',
    kind: 'counted-paged',
    cadence: 'weekly',
    freshness: days(INTERVAL_DAYS.property),
    hosts: ['duluth-portal'],
    budget: 20,
    request: {
      kind: 'counted-paged',
      mode: 'portal',
      url: ROSTER_BASE_URL,
      params: [],
      countParams: [],
      encoding: 'raw',
      idField: 'CaseId',
      pageSize: ROSTER_PAGE_SIZE,
      maxPages: 30,
      portal: { criteriaPath: '/energov/search/criteria', searchPath: '/energov/search/search', body: 'rental-roster', keep: 'rental' },
    },
    schemas: [
      { name: 'RosterPageSchema', path: 'scripts/lib/rental-roster.mjs' },
      { name: 'RosterRecordSchema', path: 'scripts/lib/rental-roster.mjs' },
    ],
    fieldsKept: ['CaseId', 'CaseType', 'CaseStatus', 'IssueDate', 'MainParcel', 'AddressDisplay', 'Address', 'CompanyName', 'HolderCompanyName', 'records as returned'],
    outputs: [{ path: 'data/cache/rental-licences.json', store: 'cache' }],
    manifest: { path: 'data/raw/rental-licences-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-rental-licences.mjs',
    bakes: ['scripts/build-property.mjs'],
    readBy: ['src/property/contract.ts'],
    refreshKey: 'roster',
    terms: 'not stated by the portal; public records of the city',
    credit: 'City of Duluth, MN (licence portal, rental licences)',
    note: 'the server ignores the licence-type filter: every licence is read and the rental ones are kept after reading (isRental)',
    viaUpdater: true,
    // One pinned cache file, as the capture wrote it: `finishRentalLicences` of the roster lib parses every page, checks the unique CaseIds against the reported total
    // and writes the rental licences as one compact JSON array. The manifest is the updater's form since the real run of 2026-11-30.
    assembly: {
      records: 'portal',
      schema: { name: 'finishRentalLicences', path: 'scripts/lib/rental-roster.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishRentalLicences', path: 'scripts/lib/rental-roster.mjs' },
    },
  }),
  portalRecords(
    'inspections-city',
    'inspections',
    'City condemnation and vacant-building inspections',
    'inspections',
    'data/cache/inspections.json',
    'data/raw/inspections-inputs.json',
    'duluth-updater-inputs',
    'scripts/capture-inspections.mjs',
    'City of Duluth, MN (licence and permit portal, inspections)',
  ),
  portalRecords(
    'demolition-permits-city',
    'permits',
    'City demolition permits',
    'permits',
    'data/cache/demolition-permits.json',
    'data/raw/demolition-permits-inputs.json',
    'duluth-updater-inputs',
    'scripts/capture-demolition-permits.mjs',
    'City of Duluth, MN (licence and permit portal, wrecking and demolition permits)',
  ),
  source({
    key: 'tax-forfeit-county',
    title: 'County tax-forfeit lots',
    publisher: 'St. Louis County, Minnesota, Enterprise GIS (Open Data service)',
    kind: 'paged',
    cadence: 'weekly',
    freshness: days(INTERVAL_DAYS.property),
    hosts: ['stlouis-county'],
    budget: 6,
    request: {
      kind: 'paged',
      pageSize: FORFEIT_PAGE_SIZE,
      maxPages: 10,
      stopRule: 'short-page',
      queries: [
        { name: 'forfeited', query: forfeitQuery },
        { name: 'tax', query: taxQuery },
      ].map(({ name, query }) => {
        const pairs = Object.entries(query(0));
        return { name, url: `${FORFEIT_LAYER_URL}/query`, params: withoutPaging(pairs), encoding: 'search-params', paging: 'offset', pagingAt: pairs.findIndex(([k]) => k === 'resultOffset') };
      }),
    },
    schemas: [
      { name: 'FeaturePageSchema', path: 'scripts/lib/tax-forfeit.mjs' },
      { name: 'ForfeitFeatureSchema', path: 'scripts/lib/tax-forfeit.mjs' },
      { name: 'TaxFeatureSchema', path: 'scripts/lib/tax-forfeit.mjs' },
    ],
    fieldsKept: [...new Set([...FORFEIT_FIELDS, ...TAX_FIELDS])],
    outputs: [{ path: 'data/cache/tax-forfeit.json', store: 'cache' }],
    manifest: { path: 'data/raw/tax-forfeit-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-tax-forfeit.mjs',
    bakes: ['scripts/build-property.mjs'],
    readBy: ['src/property/contract.ts'],
    refreshKey: 'tax',
    terms: 'not stated on the layer; published by the county as Open Data',
    credit: 'St. Louis County, MN - Enterprise GIS (Open Data service, Parcels layer)',
    viaUpdater: true,
    // One pinned file `{ forfeited, tax }` in service order, as the capture wrote it: `finishTaxForfeit` of the tax lib cuts the pages into the two queries,
    // parses each feature with its strict schema and keeps the floor of 500 forfeited lots. The manifest is the updater's form since the real run of 2026-11-30.
    assembly: {
      records: 'features',
      schema: { name: 'finishTaxForfeit', path: 'scripts/lib/tax-forfeit.mjs' },
      fields: null,
      sortBy: [],
      shape: 'groups',
      finish: { name: 'finishTaxForfeit', path: 'scripts/lib/tax-forfeit.mjs' },
    },
  }),
  source({
    key: 'liquor-council-list',
    title: 'City council liquor licence list',
    publisher: 'City of Duluth, city council, through its Legistar system',
    kind: 'chained',
    cadence: 'weekly',
    freshness: days(INTERVAL_DAYS.property),
    hosts: ['legistar-api', 'legistar-files'],
    budget: 8,
    request: { kind: 'chained', chain: 'legistar-liquor', firstUrl: renewalSearchUrl(), lastUrl: mattersSinceUrl(), maxTried: 3, listLimit: MATTERS_LIMIT },
    schemas: [
      { name: 'MatterSchema', path: 'scripts/lib/liquor-licences.mjs' },
      { name: 'LiquorFileSchema', path: 'scripts/lib/liquor-licences.mjs' },
    ],
    fieldsKept: [...MATTER_FIELDS, ...ATTACHMENT_FIELDS],
    outputs: [{ path: 'data/cache/liquor-licences.json', store: 'cache' }],
    manifest: { path: 'data/raw/liquor-licences-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-liquor-licences.mjs',
    bakes: ['scripts/build-property.mjs'],
    readBy: ['src/property/contract.ts', 'src/property/premises.ts'],
    refreshKey: 'liquor',
    terms: 'public record published by the city council; no licence text is stated by the service',
    credit: 'City of Duluth city council (Legistar)',
    note: `interval kept at ${INTERVAL_DAYS.property} days while the source is in REFRESH_SOURCES; the proposed interval once it leaves is ${INTERVAL_DAYS.rare}`,
    viaUpdater: true,
    // One cache file, as the capture wrote it: `finishLiquor` of the council lib reads the workbook from the staged bytes of its answer (an .xlsx is binary,
    // so its text is empty), keeps the floor of 50 licences and writes the renewal matter, the licences and the liquor matters. The manifest is the updater's form since the real run of 2026-11-30.
    assembly: {
      records: 'json-array',
      schema: { name: 'finishLiquor', path: 'scripts/lib/liquor-licences.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishLiquor', path: 'scripts/lib/liquor-licences.mjs' },
    },
  }),
  source({
    key: 'places-osm',
    title: 'OpenStreetMap named places',
    publisher: 'OpenStreetMap contributors, read through the Overpass API',
    kind: 'overpass',
    cadence: 'weekly',
    freshness: days(INTERVAL_DAYS.property),
    hosts: ['overpass-main'],
    budget: 2,
    request: { kind: 'overpass', servers: OVERPASS_MAIN, query: placesQuery(), queryFrom: 'lib', timeoutMs: 240_000 },
    schemas: [
      { name: 'PlacesFileSchema', path: 'scripts/lib/places.mjs' },
      { name: 'PlaceSchema', path: 'scripts/lib/places.mjs' },
    ],
    fieldsKept: [...PLACE_TAG_KEYS],
    outputs: [{ path: 'data/cache/places-osm.json', store: 'cache' }],
    manifest: { path: 'data/raw/places-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-places.mjs',
    bakes: ['scripts/build-property.mjs'],
    readBy: ['scripts/lib/liquor-match.mjs'],
    refreshKey: 'places',
    terms: OSM_TERMS,
    credit: OSM_CREDIT,
    note: `interval kept at ${INTERVAL_DAYS.property} days while the source is in REFRESH_SOURCES; the proposed interval once it leaves is ${INTERVAL_DAYS.ways}`,
    viaUpdater: true,
    // The one Overpass answer pinned as the capture pinned it (`finishPlaces` of the places lib: the kept tags only, nodes before ways, each by id, no answer header
    // and so no database timestamp). The manifest is the updater's form since the real run of 2026-11-30.
    assembly: {
      records: 'overpass-elements',
      schema: { name: 'finishPlaces', path: 'scripts/lib/places.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishPlaces', path: 'scripts/lib/places.mjs' },
    },
  }),
  source({
    key: 'property-table-derived',
    title: 'Derived property table and building link',
    publisher: 'not applicable: derived by this project; each source keeps its publisher and credit',
    kind: 'derived',
    cadence: 'manual',
    freshness: MANUAL,
    request: {
      kind: 'derived',
      from: ['county-lots', 'rental-licences-city', 'inspections-city', 'demolition-permits-city', 'tax-forfeit-county', 'liquor-council-list', 'places-osm', 'buildings-overture'],
    },
    schemas: [
      { name: 'ParcelsJsonSchema', path: 'src/property/contract.ts' },
      { name: 'ParcelTableSchema', path: 'src/property/contract.ts' },
      { name: 'PremisesJsonSchema', path: 'src/property/contract.ts' },
    ],
    outputs: ['parcels.json', 'parcels-table.json', 'building-parcels.bin', 'changes.json', 'premises.json'].map((f) => ({ path: `public/property/${f}`, store: 'cache' })),
    bakes: ['scripts/build-property.mjs'],
    readBy: ['src/property/contract.ts'],
    terms: 'inherits the terms of its sources',
    credit: 'see public/property/parcels.json, credits',
    note: 'rebuilt by its bake whenever an input changes; the files carry names and are git-ignored',
    // The lot-table change hook of issue #56, by reference: scripts/build-property.mjs calls it as today; the updater names it and reports it.
    changeHook: { path: 'scripts/lib/property-changes.mjs', name: 'diffLotTables', runBy: 'scripts/build-property.mjs' },
  }),
  source({
    key: 'roads-rail-tiger',
    title: 'TIGERweb roads and railroads',
    publisher: 'US Census Bureau, TIGER/Line, through the TIGERweb service',
    kind: 'document',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.rare),
    hosts: ['tigerweb'],
    budget: 4,
    request: { kind: 'document', requests: [...[2, 6, 9].map((layer) => ({ method: 'GET', url: tigerLinesUrl(layer, MAP_BOX), body: null })), { method: 'GET', url: streetsUrl(), body: null }] },
    schemas: [
      { name: 'tigerCollectionSchema', path: 'scripts/lib/geojson.mjs' },
      { name: 'StreetCollection', path: 'scripts/lib/lines.mjs' },
    ],
    fieldsKept: [...new Set([...TIGER_LINE_LAYERS[2].fields, ...TIGER_LINE_LAYERS[9].fields])],
    outputs: ['lines-roads-primary.geojson', 'lines-roads-secondary.geojson', 'lines-rail.geojson', 'lines-streets-local.geojson'].map((f) => ({ path: `data/raw/${f}`, store: 'committed' })),
    manifest: { path: 'data/raw/roads-rail-tiger-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-lines.mjs',
    bakes: ['scripts/build-lines.mjs', 'scripts/build-openspace.mjs'],
    readBy: ['src/scene/lineData.ts'],
    terms: 'public domain',
    credit: 'US Census Bureau TIGER/Line',
    note: 'four requests, one pinned file each, all pinned together (the manifest lists the first as `file` and the others as `alsoPinned`); the pinned files are the answers as received',
    viaUpdater: true,
    // `finishTigerLines` of the capture's lib writes the four files: each answer parsed with the strict schema of its layer, then kept as received.
    assembly: {
      records: 'features',
      schema: { name: 'finishTigerLines', path: 'scripts/lib/lines-capture.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishTigerLines', path: 'scripts/lib/lines-capture.mjs' },
    },
  }),
  source({
    key: 'bridges-osm',
    title: 'OpenStreetMap bridges',
    publisher: 'OpenStreetMap contributors, read through the Overpass API',
    kind: 'overpass',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.ways),
    hosts: ['overpass-main', 'overpass-kumi'],
    budget: 3,
    request: { kind: 'overpass', servers: OVERPASS_ROTATION, query: BRIDGES_QUERY, queryFrom: 'lib', timeoutMs: 120_000 },
    schemas: [{ name: 'OverpassAnswer', path: 'scripts/lib/geojson.mjs' }],
    fieldsKept: ['the answer as returned (out geom tags)'],
    outputs: [{ path: 'data/raw/lines-bridges-osm.json', store: 'committed' }],
    manifest: { path: 'data/raw/bridges-osm-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-lines.mjs',
    bakes: ['scripts/build-lines.mjs'],
    readBy: ['src/scene/lineData.ts'],
    terms: OSM_TERMS,
    credit: OSM_CREDIT,
    note: 'the pinned file is the Overpass answer as received, header and all: the header carries the server database time, so the bytes differ whenever the server data does, and a capture needs --update; the engine asks the first server only (a refusal is asked once more after the host wait, then the source stops)',
    viaUpdater: true,
    // `finishBridges` of the capture's lib: the answer parsed with the strict bridge schema (a `remark` is refused), kept as received.
    assembly: {
      records: 'overpass-elements',
      schema: { name: 'finishBridges', path: 'scripts/lib/lines-capture.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishBridges', path: 'scripts/lib/lines-capture.mjs' },
    },
  }),
  source({
    key: 'ways-osm',
    title: 'OpenStreetMap ways: streets, alleys and paths',
    publisher: 'OpenStreetMap contributors, read through the Overpass API',
    kind: 'overpass',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.ways),
    hosts: ['overpass-main'],
    budget: 2,
    request: { kind: 'overpass', servers: OVERPASS_MAIN, query: WAYS_QUERY, queryFrom: 'lib', timeoutMs: 240_000 },
    schemas: [
      { name: 'OverpassAnswer', path: 'scripts/lib/ways.mjs' },
      { name: 'PinnedWays', path: 'scripts/lib/ways.mjs' },
    ],
    fieldsKept: [...WAY_TAG_KEYS],
    outputs: [{ path: 'data/cache/ways-osm.json', store: 'cache' }],
    manifest: { path: 'data/raw/ways-inputs.json', form: 'duluth-ways-inputs' },
    capture: 'scripts/capture-ways.mjs',
    bakes: ['scripts/build-ways.mjs', 'scripts/build-openspace.mjs'],
    readBy: ['src/scene/extraLineData.ts'],
    terms: OSM_TERMS,
    credit: OSM_CREDIT,
    note: 'the public map server answered HTTP 502 on both attempts on 2026-11-30, so scripts/capture-ways.mjs still fetches it (one answer carries the streams-osm ways as well)',
    // NOT MIGRATED YET. Two real runs through the engine on 2026-11-30 (the first wave's, then a second one at the end of the vector-sources wave) stopped:
    // Overpass (overpass-api.de) answered 502 twice each time, the host's declared single retry after 60 s included, so nothing was written and the pinned file
    // and manifest are the ones captured earlier that day. The rule is no third try, so this stays `false`, with the manifest of the old capture
    // (scripts/capture-ways.mjs still fetches this one answer itself). The assembly below, its `finishWaysOsm` and the recording test
    // (test/update-light-sources.test.ts) are ready: to migrate, make one real run (`node scripts/update.mjs --date <day> --only ways-osm --force --no-bake`),
    // compare its sha256 with the pinned file, set this to `true`, and give the entry and streams-osm the manifest `data/raw/ways-osm-inputs.json` (form
    // `duluth-updater-inputs`), then move build-ways and build-openspace to it and make scripts/capture-ways.mjs a pure wrapper.
    viaUpdater: false,
    // `finishWaysOsm` of the capture's lib writes the file: only the kept tags, positions as [lon, lat], ways sorted by id, a header line, one way per line.
    assembly: {
      records: 'overpass-elements',
      schema: { name: 'PinnedWays', path: 'scripts/lib/ways.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishWaysOsm', path: 'scripts/lib/ways.mjs' },
    },
  }),
  source({
    key: 'trails-city',
    title: 'City trails',
    publisher: 'City of Duluth, Parks and Recreation',
    kind: 'document',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.ways),
    hosts: ['arcgis-utility'],
    budget: 2,
    request: { kind: 'document', requests: [{ method: 'GET', url: trailsUrl(), body: null }] },
    schemas: [
      { name: 'TrailPage', path: 'scripts/lib/ways.mjs' },
      { name: 'PinnedTrails', path: 'scripts/lib/ways.mjs' },
    ],
    fieldsKept: [...TRAIL_FIELDS],
    outputs: [{ path: 'data/raw/ways-trails.json', store: 'committed' }],
    manifest: { path: 'data/raw/trails-city-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-ways.mjs',
    bakes: ['scripts/build-ways.mjs'],
    readBy: ['src/scene/extraLineData.ts'],
    terms: 'no licence stated by the service',
    credit: 'City of Duluth',
    viaUpdater: true,
    // `finishTrails` of the capture's lib writes the file: the use fields, the line parts to six decimals, a header line, one feature per line.
    assembly: {
      records: 'features',
      schema: { name: 'PinnedTrails', path: 'scripts/lib/ways.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishTrails', path: 'scripts/lib/ways.mjs' },
    },
  }),
  source({
    key: 'streams-city',
    title: 'City streams',
    publisher: 'City of Duluth (the TrakIT service)',
    kind: 'paged',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.ways),
    hosts: ['duluth-maps'],
    budget: 5,
    request: {
      kind: 'paged',
      pageSize: STREAM_PAGE_SIZE,
      maxPages: 5,
      stopRule: 'no-transfer-limit',
      queries: [{ name: 'streams', ...(({ url, params }) => ({ url, params: withoutPaging(params) }))(rawQuery(streamsUrl(0))), encoding: 'raw', paging: 'offset', pagingAt: null }],
    },
    schemas: [
      { name: 'StreamPage', path: 'scripts/lib/ways.mjs' },
      { name: 'PinnedStreams', path: 'scripts/lib/ways.mjs' },
    ],
    fieldsKept: [...STREAM_FIELDS],
    outputs: [{ path: 'data/raw/ways-streams.json', store: 'committed' }],
    manifest: { path: 'data/raw/streams-city-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-ways.mjs',
    bakes: ['scripts/build-ways.mjs'],
    readBy: ['src/scene/extraLineData.ts'],
    terms: 'no licence stated by the service',
    credit: 'City of Duluth',
    viaUpdater: true,
    // `finishStreams` of the capture's lib writes the file: the name and the trout flag, the line parts to six decimals, a header line, one feature per line.
    assembly: {
      records: 'features',
      schema: { name: 'PinnedStreams', path: 'scripts/lib/ways.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishStreams', path: 'scripts/lib/ways.mjs' },
    },
  }),
  source({
    key: 'streams-osm',
    title: 'OpenStreetMap streams and rivers outside the city',
    publisher: 'OpenStreetMap contributors, read through the Overpass API',
    kind: 'overpass',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.ways),
    hosts: ['overpass-main'],
    budget: 0,
    request: { kind: 'overpass', servers: OVERPASS_MAIN, query: WAYS_QUERY, queryFrom: 'lib', timeoutMs: 240_000 },
    schemas: [{ name: 'PinnedWays', path: 'scripts/lib/ways.mjs' }],
    fieldsKept: [...WAY_TAG_KEYS],
    manifest: { path: 'data/raw/ways-inputs.json', form: 'duluth-ways-inputs' },
    capture: 'scripts/capture-ways.mjs',
    bakes: ['scripts/build-ways.mjs'],
    readBy: ['src/scene/extraLineData.ts'],
    fetchedWith: 'ways-osm',
    terms: OSM_TERMS,
    credit: OSM_CREDIT,
    note: 'no request of its own: the ways-osm answer carries these ways, and data/cache/ways-osm.json is owned by ways-osm',
  }),
  openSpace('parks-city', 'parks', 'City of Duluth, Parks and Recreation (ParkBoundaryService)', ['scripts/build-openspace.mjs'], ['src/scene/openSpaceData.ts']),
  openSpace('row-active-county', 'rowActive', 'St. Louis County, Minnesota (Cadastral service, Road right-of-way)', ['scripts/build-openspace.mjs'], []),
  openSpace('row-vacated-county', 'rowVacated', 'St. Louis County, Minnesota (Cadastral service, Vacated Road ROW)', ['scripts/build-openspace.mjs'], []),
  openSpace('road-centrelines-county', 'centrelines', 'St. Louis County Sheriff Office 9-1-1 Communications (Open Data service)', ['scripts/build-openspace.mjs'], []),
  source({
    key: 'paper-lanes-derived',
    title: 'Paper lanes (derived)',
    publisher: 'not applicable: derived by this project',
    kind: 'derived',
    cadence: 'manual',
    freshness: MANUAL,
    request: { kind: 'derived', from: ['row-active-county', 'row-vacated-county', 'road-centrelines-county', 'roads-rail-tiger', 'ways-osm'] },
    schemas: [{ name: 'PaperLanesJsonSchema', path: 'src/scene/openSpaceData.ts' }],
    outputs: [{ path: 'public/property/paper-lanes.json', store: 'committed' }],
    bakes: ['scripts/build-openspace.mjs'],
    readBy: ['src/scene/openSpaceData.ts'],
    terms: 'inherits the terms of its inputs',
    credit: 'derived, not recorded (public/property/paper-lanes.json, note)',
  }),
  source({
    key: 'buildings-overture',
    title: 'Overture building footprints',
    publisher: 'Overture Maps Foundation, with OpenStreetMap contributors and Microsoft',
    kind: 'engine-query',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.rare),
    hosts: ['overture-s3'],
    budget: 1,
    request: { kind: 'engine-query', engine: 'duckdb', text: BUILDINGS_SQL, output: BUILDINGS_TMP },
    schemas: [{ name: 'BuildingRowSchema', path: 'scripts/lib/buildings.mjs' }],
    fieldsKept: ['id', 'height', 'num_floors', 'subtype', 'class', 'primary_source', 'geometry'],
    outputs: [{ path: 'data/cache/buildings-overture.ndjson', store: 'cache' }],
    manifest: { path: 'data/raw/buildings-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-buildings.mjs',
    bakes: ['scripts/build-buildings.mjs'],
    readBy: ['src/scene/buildingData.ts'],
    terms: 'ODbL 1.0 (Open Database License)',
    credit: 'Overture Maps Foundation; OpenStreetMap contributors; Microsoft (ML building footprints)',
    note: `release ${OVERTURE_RELEASE}; a new release is a change to buildings-capture.mjs, not a refresh; one DuckDB query run by the engine as one batch (about two minutes); the pinned bytes are the query's own output`,
    viaUpdater: true,
    // The capture's own parse (every line a strict building row, ids in order, 50,000 rows or more) is the assembly; the manifest records the file that holds it.
    assembly: {
      records: 'json-array',
      schema: { name: 'finishBuildings', path: 'scripts/lib/buildings-capture.mjs' },
      fields: null,
      sortBy: [],
      shape: 'ndjson',
      finish: { name: 'finishBuildings', path: 'scripts/lib/buildings-capture.mjs' },
    },
  }),
  source({
    key: 'airports-osm',
    title: 'OpenStreetMap airports',
    publisher: 'OpenStreetMap contributors, read through the Overpass API',
    kind: 'overpass',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.ways),
    hosts: ['overpass-main', 'overpass-kumi'],
    budget: 3,
    request: { kind: 'overpass', servers: OVERPASS_ROTATION, query: AIRPORTS_QUERY, queryFrom: 'lib', timeoutMs: 150_000 },
    schemas: [
      { name: 'OverpassAnswer', path: 'scripts/lib/airports.mjs' },
      { name: 'AirportsPinnedSchema', path: 'scripts/lib/airports.mjs' },
    ],
    fieldsKept: [...AIRPORT_TAG_KEYS],
    outputs: [{ path: 'data/raw/airports-osm.json', store: 'committed' }],
    manifest: { path: 'data/raw/airports-osm-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-airports.mjs',
    bakes: ['scripts/build-airports.mjs', 'scripts/build-buildings.mjs'],
    readBy: ['src/scene/airportData.ts'],
    terms: OSM_TERMS,
    credit: OSM_CREDIT,
    note: 'the pinned file keeps the tags in AIRPORT_TAG_KEYS and the node positions, ways sorted by id, and not the answer header, so the same map data gives the same bytes; the engine asks the first server only',
    viaUpdater: true,
    // `finishAirports` of the capture's lib writes the file: the answer pinned by `pinAirportAnswer` and written by `serialisePinned`.
    assembly: {
      records: 'overpass-elements',
      schema: { name: 'finishAirports', path: 'scripts/lib/airports-capture.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishAirports', path: 'scripts/lib/airports-capture.mjs' },
    },
  }),
  source({
    key: 'neighborhoods-city',
    title: 'City neighborhoods',
    publisher: 'City of Duluth, Planning Division, through ArcGIS Online',
    kind: 'document',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.rare),
    hosts: ['arcgis-online'],
    budget: 1,
    request: {
      kind: 'document',
      requests: [
        {
          method: 'GET',
          url: NEIGHBORHOODS_URL,
          body: null,
        },
      ],
    },
    schemas: [{ name: 'NeighborhoodCollection', path: 'scripts/lib/geojson.mjs' }],
    fieldsKept: ['NAME', 'ID'],
    outputs: [{ path: 'data/raw/neighborhoods.geojson', store: 'committed' }],
    manifest: { path: 'data/raw/neighborhoods-city-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-neighborhoods.mjs',
    bakes: ['scripts/build-neighborhoods.mjs', 'scripts/build-ways.mjs'],
    readBy: ['src/scene/neighborhoodData.ts'],
    terms: 'CC BY-NC-ND',
    credit: 'City of Duluth Planning Division',
    note: 'the terms are the ArcGIS Online item licence field, recorded as found; the pinned file is the answer as received',
    viaUpdater: true,
    // `finishNeighborhoods` of the capture's lib: the answer parsed with the strict schema (NAME and ID only), kept as received.
    assembly: {
      records: 'features',
      schema: { name: 'finishNeighborhoods', path: 'scripts/lib/neighborhoods-capture.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishNeighborhoods', path: 'scripts/lib/neighborhoods-capture.mjs' },
    },
  }),
  source({
    key: 'neighborhoods-superior',
    title: 'Superior neighborhoods',
    publisher: 'City of Superior and Douglas County, Wisconsin GIS',
    kind: 'document',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.rare),
    hosts: ['superior-gis'],
    budget: 1,
    request: {
      kind: 'document',
      requests: [
        {
          method: 'GET',
          url: SUPERIOR_URL,
          body: null,
        },
      ],
    },
    schemas: [{ name: 'SuperiorNeighborhoodCollection', path: 'scripts/lib/areas.mjs' }],
    fieldsKept: ['OBJECTID', 'NBRHOOD'],
    outputs: [{ path: 'data/raw/areas-superior-neighborhoods.geojson', store: 'committed' }],
    manifest: { path: 'data/raw/neighborhoods-superior-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-areas.mjs',
    bakes: ['scripts/build-neighborhoods.mjs'],
    readBy: ['src/scene/neighborhoodData.ts'],
    terms: 'none published',
    credit: 'City of Superior and Douglas County, Wisconsin GIS',
    note: 'the pinned file is the answer as received',
    viaUpdater: true,
    // `finishSuperiorNeighborhoods` of the capture's lib: the answer parsed with the strict schema (OBJECTID and NBRHOOD only), kept as received.
    assembly: {
      records: 'features',
      schema: { name: 'finishSuperiorNeighborhoods', path: 'scripts/lib/areas-capture.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishSuperiorNeighborhoods', path: 'scripts/lib/areas-capture.mjs' },
    },
  }),
  source({
    key: 'places-census',
    title: 'Census places, county subdivisions and census designated places',
    publisher: 'US Census Bureau, through the TIGERweb service (Places_CouSub_ConCity_SubMCD)',
    kind: 'document',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.rare),
    hosts: ['tigerweb'],
    budget: 3,
    request: { kind: 'document', requests: [4, 5, 1].map((layer) => ({ method: 'GET', url: tigerAreaUrl(layer), body: null })) },
    schemas: [{ name: 'TigerAreaCollection', path: 'scripts/lib/areas.mjs' }],
    fieldsKept: ['NAME', 'GEOID'],
    outputs: ['areas-towns-places.geojson', 'areas-towns-cdp.geojson', 'areas-towns-cousub.geojson'].map((f) => ({ path: `data/raw/${f}`, store: 'committed' })),
    manifest: { path: 'data/raw/places-census-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-areas.mjs',
    bakes: ['scripts/build-neighborhoods.mjs'],
    readBy: ['src/scene/neighborhoodData.ts'],
    terms: 'public domain',
    credit: 'US Census Bureau TIGERweb',
    note: 'three requests, one pinned file each, all pinned together (the manifest lists the first as `file` and the others as `alsoPinned`); the pinned files are the answers as received',
    viaUpdater: true,
    // `finishPlacesCensus` of the capture's lib writes the three files: each answer parsed with the strict schema (NAME and GEOID only), then kept as received.
    assembly: {
      records: 'features',
      schema: { name: 'finishPlacesCensus', path: 'scripts/lib/areas-capture.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishPlacesCensus', path: 'scripts/lib/areas-capture.mjs' },
    },
  }),
  source({
    key: 'districts-authored-v3',
    title: 'Authored districts, version 3',
    publisher: 'not applicable: authored for this project',
    kind: 'authored',
    cadence: 'manual',
    freshness: MANUAL,
    request: { kind: 'authored', file: DISTRICT_FILE },
    schemas: [{ name: 'DistrictFile', path: 'scripts/lib/districts.mjs' }],
    outputs: [{ path: DISTRICT_FILE, store: 'committed' }],
    bakes: ['scripts/build-neighborhoods.mjs'],
    readBy: ['scripts/capture-areas.mjs'],
    terms: 'authored for this project; its street intersections come from OpenStreetMap (ODbL)',
    credit: 'District outlines drawn for this map between street intersections taken from OpenStreetMap contributors (ODbL)',
    note: 'never edited: a change is a new version file and a change to this entry',
  }),
  source({
    key: 'district-streets-osm',
    title: 'OpenStreetMap streets used for district outlines',
    publisher: 'OpenStreetMap contributors, read through the Overpass API',
    kind: 'overpass',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.ways),
    hosts: ['overpass-main', 'overpass-kumi'],
    budget: 3,
    request: { kind: 'overpass', servers: OVERPASS_ROTATION, query: districtStreetsQuery(), queryFrom: 'authored', timeoutMs: 180_000 },
    schemas: [
      { name: 'OverpassStreetBody', path: 'scripts/lib/districts.mjs' },
      { name: 'StreetFile', path: 'scripts/lib/districts.mjs' },
    ],
    fieldsKept: ['id', 'name', 'highway', 'geometry'],
    outputs: [{ path: 'data/raw/areas-streets-osm.json', store: 'committed' }],
    manifest: { path: 'data/raw/district-streets-osm-inputs.json', form: 'duluth-updater-inputs' },
    capture: 'scripts/capture-areas.mjs',
    bakes: ['scripts/build-neighborhoods.mjs'],
    readBy: [],
    terms: OSM_TERMS,
    credit: OSM_CREDIT,
    note: 'the query is built from the street names of data/authored/areas-v3.json; the pinned file keeps each way id, name and highway tag and geometry, sorted by id, and not the answer header; the source stops when a name has no way; the engine asks the first server only',
    viaUpdater: true,
    // `finishDistrictStreets` of the capture's lib writes the file: the answer reduced by `reducedStreetElements`, after the check that every asked name has a way.
    assembly: {
      records: 'overpass-elements',
      schema: { name: 'finishDistrictStreets', path: 'scripts/lib/areas-capture.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishDistrictStreets', path: 'scripts/lib/areas-capture.mjs' },
    },
  }),
  source({
    key: 'aerodrome-osm',
    title: 'OpenStreetMap aerodrome boundary',
    publisher: 'OpenStreetMap contributors, read through the Overpass API',
    kind: 'overpass',
    cadence: 'quarterly',
    freshness: days(INTERVAL_DAYS.ways),
    hosts: ['overpass-main', 'overpass-kumi'],
    budget: 3,
    request: { kind: 'overpass', servers: OVERPASS_ROTATION, query: AERODROME_QUERY, queryFrom: 'lib', timeoutMs: 180_000 },
    schemas: [
      { name: 'AirportBody', path: 'scripts/lib/areas.mjs' },
      { name: 'AirportFile', path: 'scripts/lib/areas.mjs' },
    ],
    fieldsKept: ['the aerodrome way: tags and geometry'],
    outputs: [{ path: 'data/raw/areas-airport-osm.json', store: 'committed' }],
    manifest: { path: 'data/raw/areas-inputs.json', form: 'duluth-areas-inputs' },
    capture: 'scripts/capture-areas.mjs',
    bakes: ['scripts/build-neighborhoods.mjs'],
    readBy: ['src/scene/neighborhoodData.ts'],
    terms: OSM_TERMS,
    credit: OSM_CREDIT,
    note: 'the pinned file keeps the elements of the answer and not its header (the header carries the database time); the committed file came from the second server, from an older snapshot (2026-06-01). HELD, see the comment below: not fetched by the updater yet',
    // NOT FLIPPED YET: the capture is held. The one real run through the engine on 2026-11-30 (`node scripts/update.mjs --date 2026-11-30 --only aerodrome-osm
    // --force --no-bake --hold-changes`, one Overpass request, 102 nodes, way 300587367) answered the same way, tags and bounds as the committed file but with
    // three of the 102 nodes moved (a newer map snapshot than 2026-06-01). Baked, that moves the Airport area of public/terrain/duluth-neighborhoods.json (area
    // 4.196 to 4.193 km2, length 3.184 to 3.181 km), and every other layer is drawn against that outline, so the new capture was not kept: the pinned file and the
    // old manifest (data/raw/areas-inputs.json, whose other five entries are superseded by the manifests of their own sources and not read) are the ones
    // captured before, and scripts/build-neighborhoods.mjs still reads that manifest for this file. The assembly below, its `finishAerodrome` and the recording
    // test (test/update-vector-sources.test.ts) are ready. To migrate once the maintainer accepts the new outline: run
    // `node scripts/update.mjs --date <day> --only aerodrome-osm --force --no-bake`, set `viaUpdater` to `true`, give the entry the manifest
    // `data/raw/aerodrome-osm-inputs.json` (form `duluth-updater-inputs`), add the key to KEYS of scripts/capture-areas.mjs, move airportSource of
    // scripts/build-neighborhoods.mjs to `readSourcePin`, delete data/raw/areas-inputs.json and re-bake.
    // `hold` is what keeps every run off it: it is never due, `--only` naming it is refused, and no capture script is delegated to for it. Remove it with the migration.
    hold: { reason: "a fresh capture moves 3 of the 102 boundary points and would shift the baked Airport area; held for the maintainer's decision" },
    viaUpdater: false,
    // `finishAerodrome` of the capture's lib writes the file: the elements written by `reducedAirportText`, read back with the strict file schema.
    assembly: {
      records: 'overpass-elements',
      schema: { name: 'finishAerodrome', path: 'scripts/lib/areas-capture.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishAerodrome', path: 'scripts/lib/areas-capture.mjs' },
    },
  }),
  source({
    key: 'elevation-terrarium',
    title: 'Elevation tiles',
    publisher: 'Mapzen/Tilezen terrain tiles hosted on AWS Open Data (elevation from USGS 3DEP and other public sources)',
    kind: 'tiles',
    cadence: 'manual',
    freshness: MANUAL,
    hosts: ['terrarium-s3'],
    budget: 28,
    request: {
      kind: 'tiles',
      urlTemplate: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
      tileSize: 256,
      crops: [
        { name: 'duluth', zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 },
        { name: 'duluth-outer', zoom: 9, originPx: { x: 31657, y: 45893 }, width: 657, height: 657 },
      ],
    },
    schemas: [
      { name: 'InputsManifestSchema', path: 'scripts/lib/inputs-manifest.mjs' },
      { name: 'TerrainJsonSchema', path: 'src/scene/terrain.ts' },
      { name: 'OuterTerrainJsonSchema', path: 'src/scene/terrain.ts' },
    ],
    fieldsKept: ['terrarium-encoded elevation pixels'],
    // The pinned form is a folder of tile files (a git-ignored cache that can be fetched again) and a committed manifest of every tile's z/x/y, bytes and
    // sha256. scripts/build-terrain.mjs reads only these, and writes public/terrain/duluth.{png,json} and duluth-outer.{png,json} from them.
    outputs: [{ path: 'data/cache/terrain-tiles', store: 'cache' }],
    manifest: { path: 'data/raw/terrain-tiles-inputs.json', form: 'duluth-tile-store-inputs' },
    capture: 'scripts/capture-terrain-tiles.mjs',
    bakes: ['scripts/build-terrain.mjs'],
    readBy: ['src/scene/terrain.ts'],
    viaUpdater: true,
    assembly: { records: 'tiles', schema: null, fields: null, sortBy: [], shape: 'store' },
    terms: 'Mapzen/Tilezen terrain tiles on AWS Open Data',
    credit: 'Terrain: Mapzen/Tilezen terrain tiles hosted on AWS Open Data; elevation from USGS 3DEP and other public sources.',
    note: 'fetched by the engine, one tile per batch (28 tiles); scripts/build-terrain.mjs reads only the pinned tiles and checks each against the manifest; the crops are those of the committed sidecars',
  }),
  source({
    key: 'canopy-lidar',
    title: 'USGS 3DEP lidar canopy',
    publisher: 'US Geological Survey, 3D Elevation Program (3DEP), Entwine Point Tiles in the usgs-lidar-public bucket',
    kind: 'engine-query',
    cadence: 'manual',
    freshness: MANUAL,
    hosts: ['usgs-lidar', 'github-raw'],
    budget: 1,
    request: {
      kind: 'engine-query',
      engine: 'pdal',
      text: 'footprint index https://raw.githubusercontent.com/hobuinc/usgs-lidar/master/boundaries/resources.geojson, then PDAL reads of https://s3-us-west-2.amazonaws.com/usgs-lidar-public/<resource>/ept.json for the resources that meet the map (scripts/build-canopy.mjs)',
    },
    schemas: [
      { name: 'CanopyInputsSchema', path: 'scripts/lib/inputs-manifest.mjs' },
      { name: 'FootprintIndexSchema', path: 'scripts/lib/canopy-reads.mjs' },
      { name: 'FootprintFeatureSchema', path: 'scripts/lib/canopy-reads.mjs' },
      { name: 'PdalStatsSchema', path: 'scripts/lib/canopy-reads.mjs' },
    ],
    fieldsKept: ['canopy cover and height, reduced to two grids'],
    outputs: ['canopy-inner.png', 'canopy-outer.png'].map((f) => ({ path: `data/raw/${f}`, store: 'committed' })),
    manifest: { path: 'data/raw/canopy-inputs.json', form: null },
    capture: 'scripts/build-canopy.mjs',
    bakes: ['scripts/build-canopy-map.mjs'],
    readBy: ['src/scene/forest.ts'],
    terms: 'USGS 3DEP lidar, public domain',
    credit: 'Tree cover is simulated from USGS 3DEP lidar canopy cover and height.',
    note: 'MANUAL ONLY, not split into a pinned source: the lidar is read and reduced inside scripts/build-canopy.mjs by an external tool (PDAL); the two rasters it writes are the pinned inputs of the offline build-canopy-map; its two foreign reads are parsed with strict schemas (scripts/lib/canopy-reads.mjs)',
    manual: {
      reason:
        'The lidar archive is reprocessed without notice, and the read is a thinned sample of hundreds of megabytes taken through PDAL, an external point-cloud tool, in many chunks over many minutes, so a re-run may not give the same pixels and costs the publisher real bandwidth. data/raw/canopy-inner.png and canopy-outer.png are already pinned rasters that the offline build-canopy-map reads; a routine refresh gains nothing and could change the forest on the map.',
      command: 'npm run build:canopy -- --date YYYY-MM-DD   (needs the pdal command-line tool on PATH; add --update only after the STOP message has been reviewed)',
      check:
        'If the new rasters differ from the pinned ones the script STOPS and writes nothing: read the new hashes and the counts it prints (points read, failed chunks, chunks without ground points), then decide. If you accept the change with --update, the two PNGs and data/raw/canopy-inputs.json are one pinned set: run npm run build:canopy-map, node scripts/build-contract-seams.mjs, node scripts/build-schema-registry.mjs and npm test, and look at the forest on the page.',
    },
  }),
  source({
    key: 'imagery-naip',
    title: 'NAIP aerial photo',
    publisher: 'US Geological Survey, National Agriculture Imagery Program (NAIP), USGS NAIPPlus image service',
    kind: 'document',
    cadence: 'manual',
    freshness: MANUAL,
    hosts: ['naip'],
    budget: 2,
    // The two addresses a manual run would fetch, from the committed elevation sidecars (scripts/lib/imagery.mjs, the function scripts/build-imagery.mjs uses): the plan lists them, nothing asks.
    request: { kind: 'document', requests: imageryRequestList() },
    schemas: [{ name: 'PhotoJsonSchema', path: 'src/scene/photo.ts' }],
    fieldsKept: ['JPEG pixels'],
    outputs: ['duluth-photo.jpg', 'duluth-photo.json', 'duluth-outer-photo.jpg', 'duluth-outer-photo.json'].map((f) => ({ path: `public/terrain/${f}`, store: 'committed' })),
    capture: 'scripts/build-imagery.mjs',
    readBy: ['src/scene/photo.ts'],
    terms: 'public domain (USGS NAIP)',
    credit: 'Aerial imagery: USGS National Agriculture Imagery Program (NAIP), public domain.',
    note: 'MANUAL ONLY, not split into a pinned source: the photo is downloaded inside scripts/build-imagery.mjs and the JPEG bytes are what the server sent; the two exportImage addresses are computed from the elevation sidecars (scripts/lib/imagery.mjs) and each photo sidecar records its requestUrl',
    manual: {
      reason:
        'The image service answers with its current mosaic, which can be re-flown or recoloured without notice, so a new download may not be identical to the photo pinned in public/terrain, and each run is a large image (up to 900 kB) that a routine refresh would ask for again for no reason. The photo is a picture the map drapes over the land, not a measurement.',
      command: 'npm run build:imagery -- --date YYYY-MM-DD   (add --update only after the STOP message has been reviewed)',
      check:
        'If the bytes differ from the committed JPEG the script STOPS and writes nothing: compare the new sha256 and size with public/terrain/duluth-photo.json and duluth-outer-photo.json and look at both photos, then decide. If you accept the change with --update, each photo and its sidecar change together: run npm test and npm run build, and look at the map with the photo on.',
    },
  }),
  ...LIVE_SOURCES,
  source({
    key: 'station-inventory',
    title: 'Station inventory capture',
    publisher: 'National Weather Service (the station list) and Iowa Environmental Mesonet (its networks), assembled by this project',
    kind: 'paged',
    cadence: 'weekly',
    freshness: days(INTERVAL_DAYS.stationInventory),
    hosts: ['nws', 'iem'],
    budget: 20,
    request: {
      kind: 'paged',
      pageSize: 500,
      maxPages: 10,
      stopRule: 'short-page',
      queries: [
        {
          name: 'nws',
          url: 'https://api.weather.gov/stations',
          params: [
            ['state', 'MN,WI'],
            ['limit', '500'],
          ],
          encoding: 'raw',
          paging: 'next-link',
          pagingAt: null,
        },
        ...['MN_ASOS', 'MN_RWIS', 'MN_DCP', 'MN_COOP', 'WI_ASOS', 'WI_RWIS', 'WI_DCP', 'WI_COOP'].map((network) => ({
          name: network,
          url: 'https://mesonet.agron.iastate.edu/api/1/currents.json',
          params: [['network', network]],
          encoding: 'raw',
          paging: 'none',
          pagingAt: null,
        })),
      ],
    },
    schemas: [
      { name: 'NwsStationsPageSchema', path: 'src/data/schemas.ts' },
      { name: 'IemCurrentsSchema', path: 'src/data/schemas.ts' },
      { name: 'InventorySchema', path: 'src/data/schemas.ts' },
    ],
    fieldsKept: ['id', 'name', 'lat', 'lon', 'elevM', 'provider', 'network'],
    outputs: [{ path: 'src/data/inventory.json', store: 'committed' }],
    manifest: { path: 'src/data/inventory.json', form: null },
    capture: 'scripts/capture-inventory.mjs',
    readBy: ['src/data/stationInventory.ts', 'scripts/check-inventory-change.mjs', 'scripts/capture-fixtures.mjs'],
    terms: 'not recorded in this repository',
    credit: 'National Weather Service; Iowa Environmental Mesonet',
    note: 'fetched through the engine; the capture date is the inventory file own capturedOn (the file is its own manifest); the guard is the registry guard below, the rule of scripts/lib/inventory-diff.mjs that .github/workflows/inventory.yml also runs',
    viaUpdater: true,
    // The file keeps its capture's own shape (an object with the two boxes and the two station lists), so scripts/lib/inventory-capture.mjs `finishInventory` writes it.
    assembly: {
      records: 'features',
      schema: { name: 'finishInventory', path: 'scripts/lib/inventory-capture.mjs' },
      fields: null,
      sortBy: [],
      shape: 'array',
      finish: { name: 'finishInventory', path: 'scripts/lib/inventory-capture.mjs' },
    },
    // The rule of scripts/lib/inventory-diff.mjs (MAX_LOSS_FRACTION, per network, an emptied IEM network), as the generic guard of ./hooks.mjs reads it.
    guard: {
      maxLossShare: 0.2,
      noun: 'stations',
      collections: [
        { name: 'NWS', path: 'nws', key: ['id'], groupBy: null, groupLabel: null },
        { name: 'IEM', path: 'iem', key: ['id', 'network'], groupBy: 'network', groupLabel: 'IEM network' },
      ],
    },
  }),
];

/** The registry value before parsing (hosts and sources); `loadRegistry` parses it. */
export function registryValue() {
  return { hosts: structuredClone(HOSTS), sources: structuredClone(CAPTURED_SOURCES()) };
}

let cached = null;
/** The parsed registry (parsed once per process; the same object on every call). Throws, naming every problem, when the data does not fit the schema. */
export function loadRegistry() {
  if (cached === null) cached = parseRegistry(registryValue());
  return cached;
}

/** The source with `key`; throws when there is none, so a typo is never an empty plan. */
export function sourceByKey(registry, key) {
  const s = registry.sources.find((x) => x.key === key);
  if (!s) throw new Error(`the registry has no source ${JSON.stringify(key)}`);
  return s;
}
