// @pocTriage: not a throwaway. This is the project-specific half of the schema registry (scripts/lib/schema-registry.mjs holds the engine):
// where to look, how to classify a schema by kind, which files a schema describes, and which files a baked sidecar pins by hash.
// Everything here is data. Change it when the project grows a new kind of artifact; the engine stays as it is.
//
// WHERE THE TEXT OF AN ANNOTATION COMES FROM. Not from this file. The three tags live above each schema in the source. This file never
// holds a displayName, a strategicPurpose or a tacticalObjective.

/** Where the generator looks for schemas, as `[directory, extension]` pairs. A path under an entry of `skip` is never read. */
export const SCAN = {
  dirs: [
    ['src', '.ts'],
    ['scripts', '.mjs'],
  ],
  skip: ['scripts/vendor/'],
  /**
   * Files that name schemas without using them: the two generated maps, this registry, and the file that only re-exports the page's
   * schemas to the bakes (the use is in the script that calls the gate). Never counted as a consumer.
   */
  notConsumers: [
    /^scripts\/lib\/page-schemas\.mjs$/,
    /^scripts\/lib\/contract-seams/,
    /^scripts\/lib\/schema-registry/,
    /^scripts\/build-contract-seams\.mjs$/,
    /^scripts\/build-schema-registry\.mjs$/,
  ],
};

/** The scripts that are manipulation nodes: each one carries a `@manipulation` header with `in`, `out` and `effect`. */
export const NODE_SCRIPT = /^scripts\/(?:capture|build)-[^/]+\.mjs$/;

/** The two files the generator writes. */
export const OUTPUT = { json: 'docs/schema-registry.json', markdown: 'docs/schema-registry.md' };

/** The kinds of entry, in the order the human-readable page lists them. */
export const KINDS = ['external response', 'raw capture', 'authored input', 'inputs manifest', 'baked artifact', 'module contract', 'storage value', 'fixture', 'manipulation node'];

/** One line per kind, for the top of the human-readable page. */
export const KIND_MEANING = {
  'external response': 'What a live feed or a browser API sends back; the page or a capture script parses it before anything else touches it.',
  'raw capture': 'A public source pinned once under data/raw/ or data/cache/ by a capture script; a bake reads only the pinned copy.',
  'authored input': 'A file a person wrote under data/authored/; it is never edited afterwards, a change is a new version file.',
  'inputs manifest': 'The record next to the pinned captures: where each came from, its size and its sha256.',
  'baked artifact': 'A file a bake wrote under public/terrain/ (or a committed capture the page imports), read by the page.',
  'module contract': 'A shape shared between modules, declared once so the copies cannot drift apart.',
  'storage value': 'A value the page keeps in the browser between visits, parsed on the way back in.',
  fixture: 'A trimmed real response kept under test/fixtures/, and the record of when it was captured.',
  'manipulation node': 'A capture or bake script: it reads inputs, writes outputs and declares its effect in its `@manipulation` header.',
};

/**
 * The kind of a schema, by the file it is declared in and its name. The first rule that matches wins.
 * @type {{ path: RegExp, name?: RegExp, kind: string }[]}
 */
export const KIND_RULES = [
  { path: /^src\/data\/schemas\.ts$/, name: /^InventorySchema$/, kind: 'baked artifact' },
  { path: /^src\/data\/schemas\.ts$/, kind: 'external response' },
  { path: /^src\/scene\/gridSchema\.ts$/, kind: 'module contract' },
  { path: /^src\/scene\//, kind: 'baked artifact' },
  { path: /^src\/ui\/locate\.ts$/, kind: 'external response' },
  { path: /^src\/ui\//, kind: 'storage value' },
  { path: /^scripts\/lib\/inputs-manifest\.mjs$/, kind: 'inputs manifest' },
  { path: /^scripts\/lib\/fixtures\.mjs$/, kind: 'fixture' },
  { path: /^scripts\/lib\/update\//, kind: 'module contract' },
  { path: /^scripts\/lib\/areas\.mjs$/, name: /^AuthoredFile$/, kind: 'authored input' },
  { path: /^scripts\/lib\/districts\.mjs$/, name: /^DistrictFile$/, kind: 'authored input' },
  { path: /^scripts\/lib\//, kind: 'raw capture' },
  { path: /^scripts\/capture-inventory\.mjs$/, kind: 'raw capture' },
];

/**
 * The files a schema describes, by entry id (`path#Name`). A pattern may end in `*` in its file name. This is the one place the data
 * flow is written down by hand, because a schema does not name the file it reads: the generator then finds the scripts whose header
 * `in` or `out` names that file. A pattern that matches no file of the repository stops the build, so a rename cannot go unnoticed.
 * A value that is not a path (a browser storage key) starts with `localStorage `.
 * @type {Record<string, string[]>}
 */
export const ARTIFACTS = {
  'src/data/schemas.ts#InventorySchema': ['src/data/inventory.json'],
  'src/scene/airportData.ts#AirportsJsonSchema': ['public/terrain/duluth-airports.json'],
  'src/scene/buildingData.ts#BuildingsJsonSchema': ['public/terrain/duluth-buildings.json', 'public/terrain/duluth-buildings.bin'],
  'src/scene/forest.ts#CanopyMapJsonSchema': ['public/terrain/duluth-canopy.json', 'public/terrain/duluth-outer-canopy.json'],
  'src/scene/lineData.ts#LinesJsonSchema': ['public/terrain/duluth-lines.json'],
  'src/scene/neighborhoodData.ts#NeighborhoodsJsonSchema': ['public/terrain/duluth-neighborhoods.json'],
  'src/scene/photo.ts#PhotoJsonSchema': ['public/terrain/duluth-photo.json', 'public/terrain/duluth-outer-photo.json'],
  'src/scene/terrain.ts#TerrainJsonSchema': ['public/terrain/duluth.json'],
  'src/scene/terrain.ts#OuterTerrainJsonSchema': ['public/terrain/duluth-outer.json'],
  'src/ui/exaggeration.ts#StoredExaggeration': ['localStorage duluth-temp:exaggeration'],
  'src/ui/theme.ts#StoredTheme': ['localStorage duluth-temp:theme'],
  'scripts/lib/inputs-manifest.mjs#InputsManifestSchema': [
    'data/raw/aerodrome-osm-inputs.json',
    'data/raw/airports-osm-inputs.json',
    'data/raw/bridges-osm-inputs.json',
    'data/raw/buildings-inputs.json',
    'data/raw/district-streets-osm-inputs.json',
    'data/raw/neighborhoods-city-inputs.json',
    'data/raw/neighborhoods-superior-inputs.json',
    'data/raw/places-census-inputs.json',
    'data/raw/roads-rail-tiger-inputs.json',
  ],
  'scripts/lib/inputs-manifest.mjs#CanopyInputsSchema': ['data/raw/canopy-inputs.json'],
  'scripts/lib/airports.mjs#AirportsPinnedSchema': ['data/raw/airports-osm.json'],
  'scripts/lib/airports.mjs#OverpassAnswer': ['data/raw/airports-osm.json'],
  'scripts/lib/buildings.mjs#BuildingRowSchema': ['data/cache/buildings-overture.ndjson'],
  'scripts/lib/areas.mjs#AirportBody': ['data/raw/areas-airport-osm.json'],
  'scripts/lib/areas.mjs#AirportFile': ['data/raw/areas-airport-osm.json'],
  'scripts/lib/areas.mjs#AuthoredFile': ['data/authored/areas-v1.geojson'],
  'scripts/lib/areas.mjs#SuperiorNeighborhoodCollection': ['data/raw/areas-superior-neighborhoods.geojson'],
  'scripts/lib/areas.mjs#TigerAreaCollection': ['data/raw/areas-towns-cdp.geojson', 'data/raw/areas-towns-cousub.geojson', 'data/raw/areas-towns-places.geojson'],
  'scripts/lib/districts.mjs#OverpassStreetBody': ['data/raw/areas-streets-osm.json'],
  'scripts/lib/districts.mjs#StreetFile': ['data/raw/areas-streets-osm.json'],
  'scripts/lib/districts.mjs#DistrictFile': ['data/authored/areas-v2.json', 'data/authored/areas-v3.json'],
  'scripts/lib/geojson.mjs#NeighborhoodCollection': ['data/raw/neighborhoods.geojson'],
  'scripts/lib/geojson.mjs#OverpassAnswer': ['data/raw/lines-bridges-osm.json'],
  'scripts/lib/geojson.mjs#tigerCollectionSchema': ['data/raw/lines-roads-primary.geojson', 'data/raw/lines-roads-secondary.geojson', 'data/raw/lines-rail.geojson'],
  'scripts/lib/lines.mjs#StreetCollection': ['data/raw/lines-streets-local.geojson'],
  'scripts/lib/fixtures.mjs#FixtureManifestSchema': ['test/fixtures/*'],
};

/**
 * Code files that a sidecar pins by hash but does not list under a `code` key. The canopy-map bake writes one combined `codeSha256`
 * over these four files (scripts/build-canopy-map.mjs, `codeSha`), so the file names are written here once.
 */
export const EXTRA_PINNED = {
  'public/terrain/duluth-canopy.json': ['scripts/build-canopy-map.mjs', 'scripts/lib/canopy-map.mjs', 'scripts/lib/canopy.mjs', 'scripts/lib/terrarium.mjs'],
  'public/terrain/duluth-outer-canopy.json': ['scripts/build-canopy-map.mjs', 'scripts/lib/canopy-map.mjs', 'scripts/lib/canopy.mjs', 'scripts/lib/terrarium.mjs'],
};

/** Where the sidecars that pin code hashes live. */
export const SIDECAR_DIR = 'public/terrain';
