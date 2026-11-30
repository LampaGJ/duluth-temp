// @pocTriage: not a throwaway. This is the survey register behind scripts/build-contract-seams.mjs: the nodes, the seam instances, the
// rankings and the searches that were run, each tied to a source line by an ANCHOR (a text that must appear on the line), never by a
// hand-typed line number, so the generator re-finds every `path:line` and fails loudly when the code it cites has moved or gone.
//
// Method (the data-contract survey): producers first (every write site), then schemas, then each of the nine seam kinds, both
// directions per producer. Nothing here was assumed: every anchor was read in the file it names on 2026-11-30.
//
// BROWSER FORM OF "THE FAILURE CHANGES CONTROL FLOW". This is a static page with no process exit code, so a gate counts as `gated`
// when the parse failure (a) stops the data reaching its consumer AND (b) ends in a state the reader can see: a SourceReport with
// status `error` and one sentence, a layer switch turned off with a reason, a status line, a fallback message. A failure that only
// reaches `console.warn` (or a store flag nothing reads) is `soft-gate`. A per-record parse that counts the bad record and carries
// on, raising an error only if every record failed, is `soft-gate` too: a partial break still reads as a healthy source. In the
// scripts the plain rule applies: an uncaught throw or a non-zero `process.exit` is a gate.

export const DESCRIBES = {
  project: 'duluth-temp',
  root: '.',
  commit: 'the working tree that follows 3b344c0',
  date: '2026-11-30',
  generatedAt: '2026-11-30T00:00:00Z',
  workingTreeNote:
    'The survey was refreshed on 2026-11-30, the same day, after the gaps of issue #54 were closed. It describes that working tree: the code at that commit plus the uncommitted changes that closed those gaps. Which authored version each script reads is taken from the code by the generator (see the authored-files family). A file in a git-ignored folder is never read from disk, so the manifest is the same on every checkout.',
};

/** Cite: [path, anchor, nth]. `nth` picks the nth line holding the anchor (default the first). */
const c = (path, anchor, nth = 1) => ({ path, anchor, nth });
const SD = 'src/data';
const SS = 'src/scene';
const SC = 'scripts';
const SL = 'scripts/lib';

// ---------------------------------------------------------------------------------------------------------------------------
// Nodes. `group` is the column of the coverage matrix.
// ---------------------------------------------------------------------------------------------------------------------------
export const GROUPS = ['external service or device', 'data file', 'src/data', 'src/scene', 'src/ui', 'scripts/capture-*', 'scripts/build-*', 'CI and tests'];

const ext = (id, module) => ({ kind: 'module', id, module, group: 'external service or device' });
const file = (id, module) => ({ kind: 'module', id, module, group: 'data file' });
const mod = (id, module, group) => ({ kind: 'module', id, module, group });

// Hazard sweep: `scan` lists the script file; its ./lib imports are added by the generator. `captureFetch` marks a script whose
// network fetch IS the capture (the raw bytes are then pinned), so a fetch hit is listed as information, not as a hazard.
const man = (id, path, headerAnchor, group, o) => ({
  kind: 'manipulation',
  id,
  module: path,
  group,
  cite: c(path, headerAnchor),
  ...o,
});

export const NODES = [
  ext('x-nws', 'api.weather.gov (National Weather Service)'),
  ext('x-iem', 'mesonet.agron.iastate.edu (Iowa Environmental Mesonet)'),
  ext('x-ambient', 'lightning.ambientweather.net (Ambient Weather Network)'),
  ext('x-coops', 'api.tidesandcurrents.noaa.gov (NOAA CO-OPS)'),
  ext('x-usgs', 'waterservices.usgs.gov (USGS Water Services)'),
  ext('x-openmeteo', 'api.open-meteo.com (Open-Meteo model)'),
  ext('x-terrarium', 'Terrarium elevation tiles'),
  ext('x-naip', 'USGS NAIPPlus ImageServer'),
  ext('x-lidar', 'USGS 3DEP lidar (EPT) and its footprint index'),
  ext('x-tiger', 'US Census TIGERweb'),
  ext('x-overpass', 'OpenStreetMap Overpass'),
  ext('x-duluthgis', 'City of Duluth ArcGIS Online'),
  ext('x-superiorgis', 'City of Superior and Douglas County GIS'),
  ext('x-overture', 'Overture Maps buildings (Parquet, read through DuckDB)'),
  ext('x-device', 'browser Geolocation API'),
  ext('x-storage', 'browser localStorage'),
  ext('x-model', 'model-authored district files (the authoring step)'),
  ext('x-vite', 'Vite build constants (vite.config.ts)'),
  ext('x-operator', 'the operator or the workflow shell (command line)'),

  mod('p-data', 'src/data (live feeds, inventory, normalisers)', 'src/data'),
  mod('p-scene', 'src/scene loaders (baked artifacts)', 'src/scene'),
  mod('p-ui', 'src/ui (storage, device position, theme)', 'src/ui'),
  mod('p-map', 'MapScene and the UI panels (consumers of src/contract.ts)', 'src/scene'),
  mod('p-geo', 'src/geo.ts (TerrainMeta)', 'src/scene'),
  mod('p-page-schemas', 'src/scene page schemas (read by the bakes through scripts/lib/page-schemas.mjs)', 'src/scene'),
  mod('n-tests', 'test/ (Vitest, run by pages.yml before every deploy)', 'CI and tests'),
  mod('n-check-inventory', 'scripts/check-inventory-change.mjs (not a manipulation: it writes nothing)', 'CI and tests'),

  file('f-inventory', 'src/data/inventory.json'),
  file('f-fixtures', 'test/fixtures/*.json'),
  file('f-raw-hoods', 'data/raw/neighborhoods.geojson + neighborhoods-city-inputs.json'),
  file('f-raw-areas', 'data/raw/areas-*.json|geojson + places-census-inputs.json, neighborhoods-superior-inputs.json, district-streets-osm-inputs.json and areas-inputs.json (the held aerodrome)'),
  file('f-raw-lines', 'data/raw/lines-*.json|geojson + roads-rail-tiger-inputs.json, bridges-osm-inputs.json'),
  file('f-raw-buildings', 'data/cache/buildings-overture.ndjson (not committed) + data/raw/buildings-inputs.json'),
  file('f-raw-airports', 'data/raw/airports-osm.json + airports-osm-inputs.json'),
  file('f-raw-canopy', 'data/raw/canopy-inner.png, canopy-outer.png + canopy-inputs.json'),
  file('f-authored', 'data/authored/areas-v*.json'),
  file('f-terrain', 'public/terrain/duluth.json|png, duluth-outer.json|png'),
  file('f-photo', 'public/terrain/duluth-photo.json|jpg, duluth-outer-photo.json|jpg'),
  file('f-canopy-map', 'public/terrain/duluth-canopy.json|png, duluth-outer-canopy.json|png'),
  file('f-hoods', 'public/terrain/duluth-neighborhoods.json'),
  file('f-lines', 'public/terrain/duluth-lines.json'),
  file('f-buildings', 'public/terrain/duluth-buildings.json + duluth-buildings.bin'),
  file('f-airports', 'public/terrain/duluth-airports.json'),

  man('m-capture-inventory', 'scripts/capture-inventory.mjs', '// @manipulation capture-inventory', 'scripts/capture-*', {
    inSchema: 'NwsStationsPageSchema, NwsStationFeatureSchema, IemCurrentsSchema, IemRowSchema (src/data/schemas.ts)',
    outSchema: 'InventorySchema (src/data/schemas.ts)',
    effect: 'reduces',
    captureFetch: true,
    replayKept:
      'Not kept. The file carries `capturedOn` and its bounds, but no input hash, code hash or output hash; the input is a live service. The weekly workflow (.github/workflows/update.yml) re-captures and diffs.',
  }),
  man('m-capture-fixtures', 'scripts/capture-fixtures.mjs', '// @manipulation capture-fixtures', 'scripts/capture-*', {
    inSchema: 'the page raw schemas of the seven feeds (src/data/schemas.ts, through scripts/lib/fixtures.mjs): every record of a trimmed response must parse; InventorySchema for the inventory',
    outSchema: 'FixtureManifestSchema (scripts/lib/fixtures.mjs) for test/fixtures/manifest.json; each fixture is parsed with its feed schema before any file is written',
    effect: 'reduces',
    captureFetch: true,
    replayKept: 'Not kept. test/fixtures/manifest.json carries the capture date (and is now parsed with its schema); there is no input hash, code hash or output hash.',
  }),
  man('m-capture-neighborhoods', 'scripts/capture-neighborhoods.mjs', '// @manipulation capture-neighborhoods', 'scripts/capture-*', {
    inSchema: 'NeighborhoodCollection (strict properties; scripts/lib/geojson.mjs)',
    outSchema:
      'NeighborhoodCollection (the parsed bytes are written unchanged); InputsManifestSchema (the `duluth-updater-inputs` form, scripts/lib/inputs-manifest.mjs) for neighborhoods-city-inputs.json, checked before either file is moved into place; the script is a thin entry point to the updater, whose assembly does both',
    effect: 'preserves',
    captureFetch: true,
    replayKept:
      'data/raw/neighborhoods-city-inputs.json (duluth-updater-inputs) records the plan hash (which covers the exact address), the date, bytes, sha256, feature count and the code hashes of the planner, the assembly and scripts/lib/neighborhoods-capture.mjs. Replayed through the engine on 2026-11-30: the same sha256. The updater stops a changed answer (--hold-changes) unless --update is passed.',
  }),
  man('m-capture-areas', 'scripts/capture-areas.mjs', '// @manipulation capture-areas', 'scripts/capture-*', {
    inSchema: 'parseTigerAreas, parseSuperiorNeighborhoods, parseOverpassAirport, parseOverpassStreets, parseDistrictDefinition (scripts/lib/areas.mjs, districts.mjs; strict)',
    outSchema:
      'StreetFile (strict, read back after reduction); TIGERweb and Superior files are the parsed bytes unchanged; InputsManifestSchema (the `duluth-updater-inputs` form) for places-census-inputs.json, neighborhoods-superior-inputs.json and district-streets-osm-inputs.json, checked before the files are moved into place; the script is a thin entry point to the updater, whose assembly does both',
    effect: 'reduces',
    effectDeclared: 'preserves for the TIGERweb and Superior files; reduces for the street file (header, scripts/capture-areas.mjs:13-15)',
    captureFetch: true,
    replayKept:
      'One duluth-updater-inputs manifest per source records the plan hash (which covers the exact addresses and the street query), the date, bytes, sha256 (the census places also list their two further files) and the code hashes of the planner, the assembly and scripts/lib/areas-capture.mjs. Replayed through the engine on 2026-11-30: the census places and the Superior neighborhoods gave the same sha256; the street file lost the two ways of a street the district file no longer uses. The aerodrome is still pinned by data/raw/areas-inputs.json (url or query, date, bytes, sha256 per file, no code hash): its capture through the engine moved three nodes and was not kept.',
  }),
  man('m-capture-lines', 'scripts/capture-lines.mjs', '// @manipulation capture-lines', 'scripts/capture-*', {
    inSchema:
      'the strict per-layer TIGERweb schema built from TIGER_LINE_LAYERS (scripts/lib/geojson.mjs), OverpassAnswer (scripts/lib/geojson.mjs; NOT strict: the tags are free-form), StreetCollection (scripts/lib/lines.mjs; strict)',
    outSchema:
      'the same schemas applied to bytes written unchanged; InputsManifestSchema (the `duluth-updater-inputs` form) for roads-rail-tiger-inputs.json and bridges-osm-inputs.json, checked before the files are moved into place; the script is a thin entry point to the updater, whose assembly does both',
    effect: 'preserves',
    captureFetch: true,
    replayKept:
      'data/raw/roads-rail-tiger-inputs.json and data/raw/bridges-osm-inputs.json (duluth-updater-inputs) record the plan hash (which covers the exact addresses and the Overpass query), the date, bytes, sha256 (the roads list their three further files), record count and the code hashes of the planner, the assembly and scripts/lib/lines-capture.mjs. Replayed through the engine on 2026-11-30: the four TIGERweb files gave the same sha256; the Overpass answer differed only in the header time of its database.',
  }),
  man('m-capture-buildings', 'scripts/capture-buildings.mjs', '// @manipulation capture-buildings', 'scripts/capture-*', {
    inSchema: 'BuildingRowSchema (strict; scripts/lib/buildings.mjs)',
    outSchema:
      'BuildingRowSchema per line (rows are written as returned); InputsManifestSchema (the `duluth-updater-inputs` form) for buildings-inputs.json, checked before the cache is moved into place; the script is a thin entry point to the updater, whose assembly does both',
    effect: 'preserves',
    captureFetch: true,
    replayKept:
      'data/raw/buildings-inputs.json (duluth-updater-inputs) records the plan hash (which covers the release and the exact SQL), row count, bytes, sha256 and the code hashes of the planner, the assembly and buildings-capture.mjs. The DuckDB version is no longer recorded. Replayed through the engine on 2026-11-30: the same sha256.',
  }),
  man('m-capture-airports', 'scripts/capture-airports.mjs', '// @manipulation capture-airports', 'scripts/capture-*', {
    inSchema: 'OverpassAnswer (scripts/lib/airports.mjs)',
    outSchema:
      'AirportsPinnedSchema (strict; scripts/lib/airports.mjs); InputsManifestSchema (the `duluth-updater-inputs` form) for airports-osm-inputs.json, checked before the file is moved into place; the script is a thin entry point to the updater, whose assembly does both',
    effect: 'reduces',
    captureFetch: true,
    replayKept:
      'data/raw/airports-osm-inputs.json (duluth-updater-inputs) records the plan hash (which covers the exact query), the date, bytes, sha256 of the pinned file, way count and the code hashes of the planner, the assembly and scripts/lib/airports-capture.mjs. The answer header (its database time) is not recorded. Replayed through the engine on 2026-11-30: one way (a building) more than the committed file.',
  }),
  man('m-build-terrain', 'scripts/build-terrain.mjs', '// @manipulation build-terrain', 'scripts/build-*', {
    inSchema:
      'the tile manifest data/raw/terrain-tiles-inputs.json (parseInputsManifest, format duluth-tile-store-inputs); each pinned tile file is checked against its byte count and sha256, then decoded and its size checked',
    outSchema:
      'TerrainJsonSchema, OuterTerrainJsonSchema (src/scene/terrain.ts); applied at write through assertPageCanRead (scripts/lib/bake-gate.mjs). Re-run on the pinned tiles on 2026-11-30: the four outputs came out byte-identical',
    effect: 'reduces',
    effectDeclared: 'reduces, in the script header (scripts/build-terrain.mjs): the crop drops the pixels outside it, and on the outer crop only the despike step replaces spikes with the 3x3 median.',
    replayKept:
      'Yes for the input: data/raw/terrain-tiles-inputs.json pins every source tile by sha256, and the sidecar records each tile sha256 and `outputSha256` of the PNG. No code hash, no commit. The tile files are a git-ignored cache that the updater fetches again.',
  }),
  man('m-build-imagery', 'scripts/build-imagery.mjs', '// @manipulation build-imagery', 'scripts/build-*', {
    inSchema:
      'TerrainJsonSchema, OuterTerrainJsonSchema (the elevation sidecars, through parseTerrainSidecar, scripts/lib/bake-gate.mjs); the JPEG header size is checked; there is no pinned input for the photo',
    outSchema:
      'PhotoJsonSchema (src/scene/photo.ts); applied at write through assertPageCanRead for both sidecars before either photo is written. Not re-run since the gate was added: the bake downloads',
    effect: 'preserves',
    replayKept: 'The sidecar records the sha256 and byte count of the JPEG. No code hash. A changed answer stops the script (build-imagery.mjs STOP) unless --update.',
  }),
  man('m-build-canopy', 'scripts/build-canopy.mjs', '// @manipulation build-canopy', 'scripts/build-*', {
    inSchema:
      'TerrainJsonSchema, OuterTerrainJsonSchema (the elevation sidecars, through parseTerrainSidecar). The PDAL raster header and byte count are checked; the footprint index is parsed with FootprintIndexSchema and FootprintFeatureSchema and the PDAL point count with PdalStatsSchema (scripts/lib/canopy-reads.mjs)',
    outSchema:
      'CanopyInputsSchema (scripts/lib/inputs-manifest.mjs) for data/raw/canopy-inputs.json, checked by serialiseCanopyInputs before any file is written; the two PNGs have no schema (their size and sha256 are pinned in the manifest). Not re-run since the gate was added: the bake downloads',
    effect: 'reduces',
    replayKept: 'data/raw/canopy-inputs.json records sha256 and bytes per output and the footprint index sha256. No code hash found. A changed bake stops the script.',
  }),
  man('m-build-canopy-map', 'scripts/build-canopy-map.mjs', '// @manipulation build-canopy-map', 'scripts/build-*', {
    inSchema:
      'CanopyInputsSchema (parseCanopyInputs) for data/raw/canopy-inputs.json; TerrainJsonSchema, OuterTerrainJsonSchema (parseTerrainSidecar) for the elevation sidecars; sha256 and size checks of the PNGs',
    outSchema: 'CanopyMapJsonSchema (src/scene/forest.ts); applied at write through assertPageCanRead, for both maps before either is written',
    effect: 'reduces',
    replayKept: 'The sidecar carries `inputHash` and `codeSha256` (scripts/build-canopy-map.mjs) and the PNG sha256 and byte count. No commit.',
  }),
  man('m-build-neighborhoods', 'scripts/build-neighborhoods.mjs', '// @manipulation build-neighborhoods', 'scripts/build-*', {
    inSchema:
      'NeighborhoodCollection, parseTigerAreas, parseSuperiorNeighborhoods, parseAirportFile, parseStreetFile, parseDistrictDefinition (all strict except the first two); InputsManifestSchema for both manifests; TerrainJsonSchema for the elevation sidecar',
    outSchema: 'NeighborhoodsJsonSchema (src/scene/neighborhoodData.ts); applied at write through assertPageCanRead',
    effect: 'reduces',
    replayKept: 'The output header lists each input file and sha256 and a `code` map of file sha256s (scripts/build-neighborhoods.mjs). No output hash inside the file; no commit.',
  }),
  man('m-build-lines', 'scripts/build-lines.mjs', '// @manipulation build-lines', 'scripts/build-*', {
    inSchema:
      'the strict per-layer TIGERweb schema (scripts/lib/geojson.mjs), OverpassAnswer, StreetCollection (scripts/lib/lines.mjs); InputsManifestSchema; TerrainJsonSchema for the elevation sidecar',
    outSchema: 'LinesJsonSchema (src/scene/lineData.ts); applied at write through assertPageCanRead',
    effect: 'reduces',
    replayKept: 'The output header lists each source rawSha256 and a `code` map of file sha256s (scripts/build-lines.mjs). No output hash inside the file; no commit.',
  }),
  man('m-build-buildings', 'scripts/build-buildings.mjs', '// @manipulation build-buildings', 'scripts/build-*', {
    inSchema: 'BuildingRowSchema (strict) per cached row; AirportsPinnedSchema (via parseAirportsPinned); InputsManifestSchema for both manifests; TerrainJsonSchema for the elevation sidecar',
    outSchema:
      'BuildingsJsonSchema (src/scene/buildingData.ts) applied at write through assertPageCanRead, and the 8-byte record layout read back with the page decodeBuildings, both before either file is written',
    effect: 'reduces',
    replayKept: 'The sidecar header carries `source.rawSha256`, `airportModels.rawSha256`, `bin.sha256` and a `code` map (scripts/build-buildings.mjs). No commit.',
  }),
  man('m-build-airports', 'scripts/build-airports.mjs', '// @manipulation build-airports', 'scripts/build-*', {
    inSchema: 'AirportsPinnedSchema (strict; via parseAirportsPinned); InputsManifestSchema; TerrainJsonSchema for the elevation sidecar',
    outSchema: 'AirportsJsonSchema (src/scene/airportData.ts); applied at write through assertPageCanRead',
    effect: 'reduces',
    replayKept: 'The output header lists `rawSha256` and a `code` map of file sha256s (scripts/build-airports.mjs). No output hash inside the file; no commit.',
  }),
];

// ---------------------------------------------------------------------------------------------------------------------------
// Seam instances. Each has an emitter side (em) and a consumer side (co). A side is a gate record:
//   { state: covered | not covered | not applicable, status, schema?, parse?, fail?, cite, note }
// `cite` is where the crossing happens; `parse` the schema-backed call; `fail` the line proving what the failure does.
// ---------------------------------------------------------------------------------------------------------------------------

const EXT = { state: 'not applicable', status: 'not-applicable', note: 'The emitter is an external service or device: nothing in this repository can gate it.' };
const FEED_FAIL =
  'loadSnapshot never rejects (src/data/snapshot.ts): a failed feed becomes a SourceReport with status `error` and one sentence, which the sources panel shows; the other feeds still draw. A bad record is counted in SourceCounts and left out.';
const REFUSED_RULE =
  'Since the gaps of issue #54 were closed, the record parse is counted by one shared rule (gateRefusals, src/data/sources/common.ts): when every record that arrived is refused the report is status `error` with one plain sentence that names how many were refused and the first problem; when only some are, the source stays ok and the Sources panel line shows "N refused (unexpected shape)" (src/ui/summary.ts sourceCountsLine). The total break is gated; the partial break is a visible count on an ok source, so this entry stays a soft-gate by the rule at the top of this register.';
const LAND_PINS = 'a station pin on the canvas, the station table and detail text (DOM text), the sources panel counts';
const WARN_ONLY = 'one console.warn; the map keeps drawing without the layer and the reader sees nothing';

const BAKE_GATE =
  "The bake parses the text it is about to write with the page's own schema (assertPageCanRead, scripts/lib/bake-gate.mjs) before any file is written. A parse failure throws, or in build-airports and build-buildings is caught and sent to fail(), which prints the message and calls process.exit(1), so a file the page would refuse is never written and the script ends non-zero. The page schemas drop unknown keys, so the bake writes its own bytes and the parse only proves the page can read them. The CI parse of the committed file stays as a second check.";
const NOT_RERUN =
  ' This bake downloads its input, so it was not re-run after the gate was added: the gate is read from the code, and test/bake-gate.test.ts runs the same function against every committed artifact.';
const BAKE_FAIL = { path: 'scripts/lib/bake-gate.mjs', anchor: 'the page could not read it (observed top-level keys', nth: 1 };
const gate = (state, status, o) => ({ state, status, ...o });

export const INSTANCES = [
  // ===== Seam 3: live feeds read by the page ===========================================================================
  {
    id: 'feed-nws-station',
    kind: '3-external-source-response',
    title: 'NWS latest observation, one request per inventory station',
    emitter: 'x-nws',
    consumer: 'p-data',
    em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'NwsObservationSchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const NwsObservationSchema'),
      parse: c(`${SD}/sources/nws.ts`, 'NwsObservationSchema.safeParse(outcome.json)'),
      fail: c(`${SD}/sources/nws.ts`, 'counts.unreachable += 1;', 3),
      cite: c(`${SD}/sources/nws.ts`, 'NwsObservationSchema.safeParse(outcome.json)'),
      note: `A station whose body fails the parse is tallied as refused (tallyRecord) and counted \`unreachable\`, and the failure branch then only counts. A 404 or a failed request is not a record and is not tallied as refused. ${REFUSED_RULE} A renamed field that fails 40 of 41 stations therefore still reads as an ok source, with "40 refused" on its line.`,
      escalation: c(`${SD}/sources/nws.ts`, 'if (broken) return broken;'),
    }),
    failure: FEED_FAIL,
    lands: LAND_PINS,
  },
  {
    id: 'feed-nws-wind',
    kind: '3-external-source-response',
    title: 'NWS observation wind (parsed apart from the temperature)',
    emitter: 'x-nws',
    consumer: 'p-data',
    em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'NwsWindSchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const NwsWindSchema'),
      parse: c(`${SD}/sources/nws.ts`, 'NwsWindSchema.safeParse(json)'),
      fail: c(`${SD}/sources/nws.ts`, 'windCounts.badSpeed += 1;'),
      cite: c(`${SD}/sources/nws.ts`, 'NwsWindSchema.safeParse(json)'),
      note: 'Deliberate: a bad wind must never sink the temperature (schemas.ts says so). The failure is counted in windCounts.badSpeed and shown by the sources panel (src/ui/sources.ts windCountsSentence). It never raises an error.',
    }),
    failure: 'The wind sock for that station is not drawn; the count of bad winds rises in the sources panel.',
    lands: 'a wind sock on the canvas and the wind line in the sources panel',
  },
  {
    id: 'feed-iem-envelope',
    kind: '3-external-source-response',
    title: 'IEM `currents` envelope',
    emitter: 'x-iem',
    consumer: 'p-data',
    em: EXT,
    co: gate('covered', 'gated', {
      schema: 'IemCurrentsSchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const IemCurrentsSchema'),
      parse: c(`${SD}/sources/iem.ts`, 'IemCurrentsSchema.safeParse(json)'),
      fail: c(`${SD}/sources/iem.ts`, "if (!envelope.success) return errorReport('iem'"),
      cite: c(`${SD}/sources/iem.ts`, 'IemCurrentsSchema.safeParse(json)'),
      note: 'A response that is not a `data` list returns a report with status `error` (browser form of a gate: the feed is dropped and the reason is shown).',
    }),
    failure: FEED_FAIL,
    lands: LAND_PINS,
  },
  {
    id: 'feed-iem-row',
    kind: '3-external-source-response',
    title: 'IEM `currents` row, one per station',
    emitter: 'x-iem',
    consumer: 'p-data',
    em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'IemRowSchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const IemRowSchema'),
      parse: c(`${SD}/sources/iem.ts`, 'IemRowSchema.safeParse(raw)'),
      fail: c(`${SD}/sources/iem.ts`, 'if (!parsed.success) continue;'),
      cite: c(`${SD}/sources/iem.ts`, 'IemRowSchema.safeParse(raw)'),
      note: `A bad row is tallied as refused and skipped. A station with no valid row is counted \`unreachable\`. ${REFUSED_RULE}`,
      escalation: c(`${SD}/sources/iem.ts`, 'if (broken) return broken;'),
    }),
    failure: FEED_FAIL,
    lands: LAND_PINS,
  },
  {
    id: 'feed-iem-wind',
    kind: '3-external-source-response',
    title: 'IEM row wind columns',
    emitter: 'x-iem',
    consumer: 'p-data',
    em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'IemWindSchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const IemWindSchema'),
      parse: c(`${SD}/sources/iem.ts`, 'IemWindSchema.safeParse(raw)'),
      fail: c(`${SD}/sources/iem.ts`, 'windCounts.badSpeed += 1;'),
      cite: c(`${SD}/sources/iem.ts`, 'IemWindSchema.safeParse(raw)'),
      note: 'Deliberate and counted, as for NWS wind.',
    }),
    failure: 'No wind sock for that station; windCounts.badSpeed rises.',
    lands: 'a wind sock on the canvas',
  },
  ...['in', 'out'].flatMap((box) => {
    const outer = box === 'out';
    const url = outer ? 'ambientUrl(OUTER_BOUNDS)' : 'ambientUrl()';
    const label = outer ? 'outer box' : 'inner box';
    const crossing = outer
      ? c(`${SD}/sources/ambient.ts`, 'return parseAmbientOuter(await fetchJson(ambientUrl(OUTER_BOUNDS)), now);')
      : c(`${SD}/sources/ambient.ts`, 'return parseAmbient(await fetchJson(ambientUrl()), now);');
    void url;
    return [
      {
        id: `feed-ambient-${box}-envelope`,
        kind: '3-external-source-response',
        title: `Ambient Weather devices envelope (${label})`,
        emitter: 'x-ambient',
        consumer: 'p-data',
        em: EXT,
        co: gate('covered', 'gated', {
          schema: 'AmbientResponseSchema',
          schemaCite: c(`${SD}/schemas.ts`, 'export const AmbientResponseSchema'),
          parse: c(`${SD}/sources/ambient.ts`, 'AmbientResponseSchema.safeParse(json)'),
          fail: c(`${SD}/sources/ambient.ts`, "if (!envelope.success) return errorReport('ambient'"),
          cite: crossing,
          note: `The ${label} request runs the same parseAmbient. A response that is not a \`data\` list returns a report with status \`error\`.${outer ? ' A failed outer report is dropped, the inner map never depends on it (src/data/snapshot.ts combineAmbient), and main.ts sets a plain-words note for the Sources list (outerAmbientNote, src/ui/mapNotes.ts) so the failure is no longer silent.' : ''}`,
        }),
        failure: FEED_FAIL,
        lands: LAND_PINS,
      },
      {
        id: `feed-ambient-${box}-device`,
        kind: '3-external-source-response',
        title: `Ambient Weather device (${label})`,
        emitter: 'x-ambient',
        consumer: 'p-data',
        em: EXT,
        co: gate('not covered', 'soft-gate', {
          schema: 'AmbientDeviceSchema',
          schemaCite: c(`${SD}/schemas.ts`, 'export const AmbientDeviceSchema'),
          parse: c(`${SD}/sources/ambient.ts`, 'AmbientDeviceSchema.safeParse(raw)'),
          fail: c(`${SD}/sources/ambient.ts`, 'counts.unreachable += 1;'),
          cite: crossing,
          escalation: c(`${SD}/sources/ambient.ts`, 'if (broken) return broken;'),
          note: `A device of the wrong shape is tallied as refused, counted unreachable and skipped. If every device is refused, parseAmbient now returns an error report instead of an ok report with zero readings (the "zero from a broken instrument" shape is closed). ${REFUSED_RULE} The allow-list parse also strips the MAC and street address, which is the privacy gate.`,
        }),
        failure:
          'When every device is refused the Ambient row of the sources panel shows an error sentence. When some are, citizen stations vanish from the map and the table, and the panel line shows how many were refused; status stays ok.',
        lands: LAND_PINS,
      },
      {
        id: `feed-ambient-${box}-wind`,
        kind: '3-external-source-response',
        title: `Ambient Weather device wind (${label})`,
        emitter: 'x-ambient',
        consumer: 'p-data',
        em: EXT,
        co: gate('not covered', 'soft-gate', {
          schema: 'AmbientWindSchema',
          schemaCite: c(`${SD}/schemas.ts`, 'export const AmbientWindSchema'),
          parse: c(`${SD}/sources/ambient.ts`, 'AmbientWindSchema.safeParse(raw)'),
          fail: c(`${SD}/sources/ambient.ts`, 'windCounts.badSpeed += 1;'),
          cite: crossing,
          note: 'Deliberate and counted, as for NWS wind.',
        }),
        failure: 'No wind sock for that device; windCounts.badSpeed rises.',
        lands: 'a wind sock on the canvas',
      },
    ];
  }),
  {
    id: 'feed-coops-product',
    kind: '3-external-source-response',
    title: 'NOAA CO-OPS air and water temperature (data or error envelope)',
    emitter: 'x-coops',
    consumer: 'p-data',
    em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'CoopsResponseSchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const CoopsResponseSchema'),
      parse: c(`${SD}/sources/coops.ts`, 'CoopsResponseSchema.safeParse(outcome.json)'),
      fail: c(`${SD}/sources/coops.ts`, 'firstFailure ??= describeError(parsed.error);'),
      cite: c(`${SD}/sources/coops.ts`, 'CoopsResponseSchema.safeParse(outcome.json)'),
      note: `A product answer that fails the parse is tallied as refused, records the first failure and moves on; a failed request or an API error envelope is not a refusal. ${REFUSED_RULE} One gauge today, so a partial break is a break of one of two products.`,
      escalation: c(`${SD}/sources/coops.ts`, 'if (broken) return broken;'),
    }),
    failure: FEED_FAIL,
    lands: 'the harbor gauge pin, station table and detail text',
  },
  {
    id: 'feed-coops-wind',
    kind: '3-external-source-response',
    title: 'NOAA CO-OPS wind product',
    emitter: 'x-coops',
    consumer: 'p-data',
    em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'CoopsWindResponseSchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const CoopsWindResponseSchema'),
      parse: c(`${SD}/sources/coops.ts`, 'CoopsWindResponseSchema.safeParse(outcome.json)'),
      fail: c(`${SD}/sources/coops.ts`, 'windCounts.badSpeed += 1;'),
      cite: c(`${SD}/sources/coops.ts`, 'CoopsWindResponseSchema.safeParse(outcome.json)'),
      note: 'Deliberate and counted: a wind probe never makes the source fail (src/data/sources/coops.ts parseCoops comment).',
    }),
    failure: 'No wind sock for the gauge; windCounts rises.',
    lands: 'a wind sock on the canvas',
  },
  {
    id: 'feed-usgs-envelope',
    kind: '3-external-source-response',
    title: 'USGS instantaneous-values envelope',
    emitter: 'x-usgs',
    consumer: 'p-data',
    em: EXT,
    co: gate('covered', 'gated', {
      schema: 'UsgsResponseSchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const UsgsResponseSchema'),
      parse: c(`${SD}/sources/usgs.ts`, 'UsgsResponseSchema.safeParse(json)'),
      fail: c(`${SD}/sources/usgs.ts`, "if (!envelope.success) return errorReport('usgs'"),
      cite: c(`${SD}/sources/usgs.ts`, 'UsgsResponseSchema.safeParse(json)'),
      note: 'A response that is not WaterML-JSON returns a report with status `error`. An empty `timeSeries` is accepted as "no active gauges" (src/data/sources/usgs.ts comment).',
    }),
    failure: FEED_FAIL,
    lands: LAND_PINS,
  },
  {
    id: 'feed-usgs-series',
    kind: '3-external-source-response',
    title: 'USGS time series, one per site and parameter',
    emitter: 'x-usgs',
    consumer: 'p-data',
    em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'UsgsTimeSeriesSchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const UsgsTimeSeriesSchema'),
      parse: c(`${SD}/sources/usgs.ts`, 'UsgsTimeSeriesSchema.safeParse(raw)'),
      fail: c(`${SD}/sources/usgs.ts`, 'counts.unreachable += 1;'),
      cite: c(`${SD}/sources/usgs.ts`, 'UsgsTimeSeriesSchema.safeParse(raw)'),
      escalation: c(`${SD}/sources/usgs.ts`, 'if (broken) return broken;'),
      note: `A series of the wrong shape is tallied as refused, counted unreachable and skipped. If every series is refused, parseUsgs now returns an error report instead of an ok report with zero readings and \`stationsInArea\` at 0; an empty \`timeSeries\` list stays a real answer. ${REFUSED_RULE}`,
    }),
    failure: 'When every series is refused the USGS row shows an error sentence. When some are, those gauges vanish and the panel line shows the refused count.',
    lands: LAND_PINS,
  },
  {
    id: 'feed-openmeteo-grid',
    kind: '3-external-source-response',
    title: 'Open-Meteo model grid (143 points: temperature and wind)',
    emitter: 'x-openmeteo',
    consumer: 'p-data',
    em: EXT,
    co: gate('covered', 'gated', {
      schema: 'OpenMeteoGridSchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const OpenMeteoGridSchema'),
      parse: c(`${SD}/openMeteo.ts`, 'OpenMeteoGridSchema.parse(json)'),
      fail: c('src/main.ts', "if (!store.get().field) store.set({ fieldStatus: 'error', fieldError: errorText(err) });"),
      cite: c(`${SD}/openMeteo.ts`, 'return parseModelField(await fetchJson(modelFieldUrl()), now);'),
      note: 'The parse throws (loadModelField rethrows with a plain sentence); main.ts turns it into fieldStatus `error` with the sentence when no earlier field exists. With an earlier field the old one stays on screen with its own valid time, which is the stated design. Wind is parsed inside the same schema with `.catch(null)` (schemas.ts modelWindNumber), a deliberate soft path: a bad wind never rejects the temperature, and one bad cell makes the whole wind grid null (src/data/openMeteo.ts windGrid).',
    }),
    failure: 'The Model layer shows an error sentence (or keeps the older field with its own time). Everything else is unaffected. The values are labelled model estimates.',
    lands: 'the model temperature field texture on the canvas and the Model legend text',
  },
  {
    id: 'feed-openmeteo-point',
    kind: '3-external-source-response',
    title: 'Open-Meteo point estimate (a clicked point)',
    emitter: 'x-openmeteo',
    consumer: 'p-data',
    em: EXT,
    co: gate('covered', 'gated', {
      schema: 'OpenMeteoPointSchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const OpenMeteoPointSchema'),
      parse: c(`${SD}/openMeteo.ts`, 'OpenMeteoPointSchema.parse(json)'),
      fail: c('src/ui/detail.ts', ".catch((err: unknown) => ({ key, status: 'error'"),
      cite: c(`${SD}/openMeteo.ts`, 'return parsePointEstimate(await fetchJson(pointEstimateUrl(lat, lon)), lat, lon);'),
      note: 'The parse throws; the detail panel shows the error message for that point.',
    }),
    failure: 'The detail card for the clicked point shows an error sentence instead of a model estimate.',
    lands: 'DOM text in the detail panel',
  },
  {
    id: 'feed-openmeteo-outer',
    kind: '3-external-source-response',
    title: 'Open-Meteo outer model grid (289 points)',
    emitter: 'x-openmeteo',
    consumer: 'p-data',
    em: EXT,
    co: gate('covered', 'gated', {
      schema: 'OpenMeteoOuterGridSchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const OpenMeteoOuterGridSchema'),
      parse: c(`${SD}/outerModel.ts`, 'OpenMeteoOuterGridSchema.parse(json)'),
      fail: c('src/main.ts', "if (!store.get().outerField) store.set({ outerFieldStatus: 'error', outerFieldError: errorText(err) });"),
      cite: c(`${SD}/outerModel.ts`, 'return parseOuterField(await fetchJson(outerFieldUrl()), now);'),
      note: 'The parse throws; main.ts sets outerFieldStatus `error` when no earlier grid exists and retries after a short delay. An earlier grid stays.',
    }),
    failure: 'The continuous temperature field under the area fills is not drawn; the status line says why.',
    lands: 'the continuous temperature field texture on the canvas',
  },

  // ===== Seam 1: artifacts the page loads ==================================================================================
  {
    id: 'art-inventory',
    kind: '1-artifact-contract',
    title: 'src/data/inventory.json (dated station capture driving the live requests)',
    emitter: 'm-capture-inventory',
    carrier: 'f-inventory',
    consumer: 'p-data',
    em: gate('covered', 'gated', {
      schema: 'InventorySchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const InventorySchema'),
      parse: c(`${SL}/inventory-capture.mjs`, 'return InventorySchema.parse({ capturedOn'),
      fail: c(`${SL}/inventory-capture.mjs`, 'return InventorySchema.parse({ capturedOn'),
      cite: c(`${SL}/update/run.mjs`, 'pinAtomically(root, ['),
      note: 'The inventory is parsed with the page schema before it is written; a parse failure is an uncaught throw (non-zero exit) and the weekly workflow fails the job, so nothing is committed (update.yml comment "A network or schema failure fails the job"). The empty-inventory refusal is a second throw.',
    }),
    co: gate('covered', 'gated', {
      schema: 'InventorySchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const InventorySchema'),
      parse: c(`${SD}/stationInventory.ts`, 'parsed ??= InventorySchema.parse(raw);'),
      fail: c(`${SD}/sources/nws.ts`, "return failureReport('nws', now, e);"),
      cite: c(`${SD}/stationInventory.ts`, "import raw from './inventory.json';"),
      note: 'Parsed once on first use inside fetchNws/fetchIem; a bad file throws into their catch and becomes a status `error` report instead of a crash at import time (stationInventory.ts header comment). CI backstop: test/data/inventory.test.ts parses the committed file.',
      ci: c('test/data/inventory.test.ts', 'InventorySchema.safeParse(raw).success'),
    }),
    failure: 'NWS and IEM both report status `error`; the other three feeds still draw.',
    lands: 'which stations are asked for (a request list: the network), then pins on the canvas',
  },
  {
    id: 'art-terrain',
    kind: '1-artifact-contract',
    title: 'public/terrain/duluth.json + duluth.png (inner elevation grid)',
    emitter: 'm-build-terrain',
    carrier: 'f-terrain',
    consumer: 'p-scene',
    em: gate('covered', 'gated', {
      schema: 'TerrainJsonSchema',
      schemaCite: c(`${SS}/terrain.ts`, 'export const TerrainJsonSchema'),
      parse: c(`${SC}/build-terrain.mjs`, 'assertPageCanRead(TerrainJsonSchema, innerText'),
      fail: BAKE_FAIL,
      cite: c(`${SC}/build-terrain.mjs`, "writeFileSync(join(outDir, 'duluth.json')"),
      note: BAKE_GATE + NOT_RERUN + ' The PNG pixels are not parsed.',
      ci: c('test/ui/outer.test.ts', 'TerrainJsonSchema.parse(innerJson)'),
    }),
    co: gate('covered', 'gated', {
      schema: 'TerrainJsonSchema',
      schemaCite: c(`${SS}/terrain.ts`, 'export const TerrainJsonSchema'),
      parse: c(`${SS}/terrain.ts`, 'const parsed = schema.safeParse(await metaRes.json());'),
      fail: c('src/main.ts', 'showFallback(`The terrain map could not be loaded'),
      cite: c(`${SS}/terrain.ts`, 'const metaRes = await fetch(assetUrl(`terrain/${name}.json`));'),
      note: 'A bad sidecar throws; main.ts shows the fallback message and the readings table. The PNG is checked for size only (terrain.ts "terrain image is"); its pixel values and the sidecar `outputSha256` are not checked at load.',
    }),
    failure: 'No 3D map; the page shows a fallback message and the readings table.',
    lands: 'the terrain mesh on the canvas (every height on the map)',
  },
  {
    id: 'art-terrain-outer',
    kind: '1-artifact-contract',
    title: 'public/terrain/duluth-outer.json + .png (outer disc grid)',
    emitter: 'm-build-terrain',
    carrier: 'f-terrain',
    consumer: 'p-scene',
    em: gate('covered', 'gated', {
      schema: 'OuterTerrainJsonSchema',
      schemaCite: c(`${SS}/terrain.ts`, 'export const OuterTerrainJsonSchema'),
      parse: c(`${SC}/build-terrain.mjs`, 'assertPageCanRead(OuterTerrainJsonSchema, outerText'),
      fail: BAKE_FAIL,
      cite: c(`${SC}/build-terrain.mjs`, "writeFileSync(join(outDir, 'duluth-outer.json')"),
      note: BAKE_GATE + NOT_RERUN,
      ci: c('test/ui/outer.test.ts', 'OuterTerrainJsonSchema.parse(outerJson)'),
    }),
    co: gate('covered', 'gated', {
      schema: 'OuterTerrainJsonSchema',
      schemaCite: c(`${SS}/terrain.ts`, 'export const OuterTerrainJsonSchema'),
      parse: c(`${SS}/outer.ts`, "const grid = await loadBakedGrid('duluth-outer', OuterTerrainJsonSchema);"),
      fail: c('src/main.ts', 'store.set({ outerTerrainNote: outerTerrainNote(errorText(err)) });'),
      cite: c(`${SS}/outer.ts`, "const grid = await loadBakedGrid('duluth-outer', OuterTerrainJsonSchema);"),
      note: 'A bad outer file throws and no outer mesh is drawn. main.ts then still warns once, and also sets outerTerrainNote (src/ui/mapNotes.ts), a plain sentence with the reason that the legend (src/ui/legend.ts) and the Sources list (src/ui/sources.ts) show; test/ui/mapNotes.test.ts pins the wording. The reader is told the outer land is missing and that stations beyond the inner map are listed only in the readings table.',
    }),
    failure: 'The outer disc is not drawn; the legend and the Sources list say so, with the reason.',
    lands: 'the outer terrain mesh on the canvas and the station heights beyond the inner map',
  },
  {
    id: 'art-photo-inner',
    kind: '1-artifact-contract',
    title: 'public/terrain/duluth-photo.json + .jpg (aerial photo, inner)',
    emitter: 'm-build-imagery',
    carrier: 'f-photo',
    consumer: 'p-scene',
    em: gate('covered', 'gated', {
      schema: 'PhotoJsonSchema',
      schemaCite: c(`${SS}/photo.ts`, 'export const PhotoJsonSchema'),
      parse: c(`${SC}/build-imagery.mjs`, 'assertPageCanRead(PhotoJsonSchema, metaText'),
      fail: BAKE_FAIL,
      cite: c(`${SC}/build-imagery.mjs`, 'writeFileSync(p.jsonPath, metaText);'),
      note: BAKE_GATE + ' Both sidecars are parsed before either photo is written. The JPEG header size is also checked (build-imagery.mjs "the JPEG is").' + NOT_RERUN,
      ci: c('test/ui/photo.test.ts', "PhotoJsonSchema.parse(baked('duluth-photo'))"),
    }),
    co: gate('not covered', 'soft-gate', {
      schema: 'PhotoJsonSchema',
      schemaCite: c(`${SS}/photo.ts`, 'export const PhotoJsonSchema'),
      parse: c(`${SS}/photo.ts`, 'PhotoJsonSchema.safeParse(await metaRes.json())'),
      fail: c('src/main.ts', 'The aerial photo could not be added'),
      cite: c(`${SS}/photo.ts`, 'const metaRes = await fetch(assetUrl(`terrain/${name}.json`));'),
      note: 'photo.ts says "A photo that cannot be used is never an error for the page": one console.warn and plain colours. The JPEG is checked for size, and the sidecar `sha256` is not compared with the bytes.',
    }),
    failure: WARN_ONLY,
    lands: 'the aerial photo texture on the ground (canvas)',
  },
  {
    id: 'art-photo-outer',
    kind: '1-artifact-contract',
    title: 'public/terrain/duluth-outer-photo.json + .jpg (aerial photo, outer)',
    emitter: 'm-build-imagery',
    carrier: 'f-photo',
    consumer: 'p-scene',
    em: gate('covered', 'gated', {
      schema: 'PhotoJsonSchema',
      schemaCite: c(`${SS}/photo.ts`, 'export const PhotoJsonSchema'),
      parse: c(`${SC}/build-imagery.mjs`, 'assertPageCanRead(PhotoJsonSchema, metaText'),
      fail: BAKE_FAIL,
      cite: c(`${SC}/build-imagery.mjs`, 'writeFileSync(p.jpgPath, p.bytes);'),
      note: 'As the inner photo (one call covers both sidecars).' + NOT_RERUN,
      ci: c('test/ui/photo.test.ts', "PhotoJsonSchema.parse(baked('duluth-outer-photo'))"),
    }),
    co: gate('not covered', 'soft-gate', {
      schema: 'PhotoJsonSchema',
      schemaCite: c(`${SS}/photo.ts`, 'export const PhotoJsonSchema'),
      parse: c(`${SS}/photo.ts`, 'PhotoJsonSchema.safeParse(await metaRes.json())'),
      fail: c('src/main.ts', 'The outer aerial photo could not be added'),
      cite: c('src/main.ts', "const photo = await loadPhoto('duluth-outer-photo', outer.meta);"),
      note: 'One console.warn, the outer terrain keeps plain colours.',
    }),
    failure: WARN_ONLY,
    lands: 'the outer photo texture (canvas)',
  },
  ...[
    ['inner', 'duluth-canopy', 'f-canopy-map'],
    ['outer', 'duluth-outer-canopy', 'f-canopy-map'],
  ].map(([which, name, carrier]) => ({
    id: `art-canopy-${which}`,
    kind: '1-artifact-contract',
    title: `public/terrain/${name}.json + .png (canopy map, ${which})`,
    emitter: 'm-build-canopy-map',
    carrier,
    consumer: 'p-scene',
    em: gate('covered', 'gated', {
      schema: 'CanopyMapJsonSchema',
      schemaCite: c(`${SS}/forest.ts`, 'export const CanopyMapJsonSchema'),
      parse: c(`${SC}/build-canopy-map.mjs`, 'assertPageCanRead(CanopyMapJsonSchema, baked.json'),
      fail: BAKE_FAIL,
      cite: c(`${SC}/build-canopy-map.mjs`, 'writeFileSync(jsonPath, json);'),
      note:
        BAKE_GATE +
        ' Both maps are baked and parsed before either file is written. The bake also checks its pinned inputs by sha256 and its PNG by byte budget; the PNG pixels are not parsed. The gate is read from the code; test/bake-gate.test.ts runs the same function against every committed artifact.',
      ci: c('test/canopy-map-asset.test.ts', 'CanopyMapJsonSchema.parse('),
    }),
    co: gate('covered', 'gated', {
      schema: 'CanopyMapJsonSchema',
      schemaCite: c(`${SS}/forest.ts`, 'export const CanopyMapJsonSchema'),
      parse: c(`${SS}/forest.ts`, 'CanopyMapJsonSchema.safeParse(await res.json())'),
      fail: c('src/main.ts', "store.set({ forest: { status: 'failed', reason: errorText(err) } });"),
      cite: c(`${SS}/forest.ts`, "const res = await fetch(assetUrl(`terrain/${name}.json`), { cache: 'no-cache' });"),
      note: 'A bad sidecar throws; main.ts sets the forest status `failed` with the reason (the tree-status line shows it) and the map draws without forest and trees. The PNG size is checked against the sidecar (forest.ts "is ${img?.width}"); its pixels are not.',
    }),
    failure: 'No forest texture and no tree sprites; the status line names the reason.',
    lands: 'the forest colour and tree sprites on the canvas',
  })),
  {
    id: 'art-neighborhoods',
    kind: '1-artifact-contract',
    title: 'public/terrain/duluth-neighborhoods.json (areas in inner-grid pixels)',
    emitter: 'm-build-neighborhoods',
    carrier: 'f-hoods',
    consumer: 'p-scene',
    em: gate('covered', 'gated', {
      schema: 'NeighborhoodsJsonSchema',
      schemaCite: c(`${SS}/neighborhoodData.ts`, 'export const NeighborhoodsJsonSchema'),
      parse: c(`${SC}/build-neighborhoods.mjs`, 'assertPageCanRead(NeighborhoodsJsonSchema, text'),
      fail: BAKE_FAIL,
      cite: c(`${SC}/build-neighborhoods.mjs`, "writeFileSync(here('public/terrain/duluth-neighborhoods.json'), bytes);"),
      note: BAKE_GATE + ' The bake also throws on its own invariants (duplicate ids, a crossing outline, an anchor outside its polygon).',
      ci: c('test/neighborhoods-asset.test.ts', 'NeighborhoodsJsonSchema.parse('),
    }),
    co: gate('covered', 'gated', {
      schema: 'NeighborhoodsJsonSchema',
      schemaCite: c(`${SS}/neighborhoodData.ts`, 'export const NeighborhoodsJsonSchema'),
      parse: c(`${SS}/neighborhoodData.ts`, 'NeighborhoodsJsonSchema.safeParse(await res.json())'),
      fail: c('src/main.ts', "controls.failLayer('hoods', errorText(err));"),
      cite: c(`${SS}/neighborhoodData.ts`, "const res = await fetch(assetUrl('terrain/duluth-neighborhoods.json')"),
      note: 'A bad file throws; main.ts sets hoodsStatus `failed`, turns the Neighborhoods switch off with the reason (src/ui/controls.ts failLayer) and the table says the outlines did not load (src/ui/hoodsTable.ts).',
    }),
    failure: 'The Neighborhoods switch is disabled with the reason; no area fills, flags or area table.',
    lands: 'area fills, flags and the area table (canvas and DOM text)',
  },
  {
    id: 'art-lines',
    kind: '1-artifact-contract',
    title: 'public/terrain/duluth-lines.json (roads, rail, bridges)',
    emitter: 'm-build-lines',
    carrier: 'f-lines',
    consumer: 'p-scene',
    em: gate('covered', 'gated', {
      schema: 'LinesJsonSchema',
      schemaCite: c(`${SS}/lineData.ts`, 'export const LinesJsonSchema'),
      parse: c(`${SC}/build-lines.mjs`, 'assertPageCanRead(LinesJsonSchema, used.bytes'),
      fail: BAKE_FAIL,
      cite: c(`${SC}/build-lines.mjs`, "writeFileSync(here('public/terrain/duluth-lines.json'), used.bytes);"),
      note: BAKE_GATE,
      ci: c('test/lines-asset.test.ts', 'LinesJsonSchema.parse('),
    }),
    co: gate('covered', 'gated', {
      schema: 'LinesJsonSchema',
      schemaCite: c(`${SS}/lineData.ts`, 'export const LinesJsonSchema'),
      parse: c(`${SS}/lineData.ts`, 'LinesJsonSchema.safeParse(await res.json())'),
      fail: c('src/main.ts', 'linesFailed(errorText(err));'),
      cite: c(`${SS}/lineData.ts`, "const res = await fetch(assetUrl('terrain/duluth-lines.json')"),
      note: 'A bad file throws; main.ts sets linesStatus `failed` and turns the Roads switch off with the reason.',
    }),
    failure: 'The Roads switch is disabled with the reason; no roads, rail or bridges.',
    lands: 'road and rail ribbons on the canvas',
  },
  {
    id: 'art-buildings',
    kind: '1-artifact-contract',
    title: 'public/terrain/duluth-buildings.json + .bin (8-byte building records)',
    emitter: 'm-build-buildings',
    carrier: 'f-buildings',
    consumer: 'p-scene',
    em: gate('covered', 'gated', {
      schema: 'BuildingsJsonSchema',
      schemaCite: c(`${SS}/buildingData.ts`, 'export const BuildingsJsonSchema'),
      parse: c(`${SC}/build-buildings.mjs`, 'assertPageCanRead(BuildingsJsonSchema, jsonBytes'),
      fail: c(`${SC}/build-buildings.mjs`, 'fail(err instanceof Error ? err.message : String(err));'),
      cite: c(`${SC}/build-buildings.mjs`, "writeFileSync(here('public/terrain/duluth-buildings.json'), jsonBytes);"),
      note:
        BAKE_GATE +
        ' The record file is also read back with the page decodeBuildings (pageDecodeBuildings in the same try), which refuses a length that is not count times 8 bytes. The record values are not range-checked.',
      ci: c('test/buildings-asset.test.ts', 'BuildingsJsonSchema.parse(rawHeader)'),
    }),
    co: gate('covered', 'gated', {
      schema: 'BuildingsJsonSchema',
      schemaCite: c(`${SS}/buildingData.ts`, 'export const BuildingsJsonSchema'),
      parse: c(`${SS}/buildingData.ts`, 'BuildingsJsonSchema.safeParse(await metaRes.json())'),
      fail: c('src/main.ts', 'buildingsFailed(errorText(err));'),
      cite: c(`${SS}/buildingData.ts`, "const metaRes = await fetch(assetUrl('terrain/duluth-buildings.json')"),
      note: 'A bad sidecar, or a record file whose length disagrees with the sidecar (buildingData.ts decodeBuildings and fetchBuildingRecords), throws; main.ts turns the Buildings switch off with the reason. The record values are not range-checked and the sidecar `bin.sha256` is used only as a cache-busting URL suffix.',
    }),
    failure: 'The Buildings switch is disabled with the reason; no buildings.',
    lands: 'instanced building boxes on the canvas',
  },
  {
    id: 'art-airports',
    kind: '1-artifact-contract',
    title: 'public/terrain/duluth-airports.json (runways, taxiways, aprons, modelled buildings)',
    emitter: 'm-build-airports',
    carrier: 'f-airports',
    consumer: 'p-scene',
    em: gate('covered', 'gated', {
      schema: 'AirportsJsonSchema',
      schemaCite: c(`${SS}/airportData.ts`, 'export const AirportsJsonSchema'),
      parse: c(`${SC}/build-airports.mjs`, 'assertPageCanRead(AirportsJsonSchema, bytes'),
      fail: c(`${SC}/build-airports.mjs`, 'fail(err instanceof Error ? err.message : String(err));'),
      cite: c(`${SC}/build-airports.mjs`, "writeFileSync(here('public/terrain/duluth-airports.json'), bytes);"),
      note: BAKE_GATE,
      ci: c('test/airports-asset.test.ts', 'AirportsJsonSchema.parse('),
    }),
    co: gate('covered', 'gated', {
      schema: 'AirportsJsonSchema',
      schemaCite: c(`${SS}/airportData.ts`, 'export const AirportsJsonSchema'),
      parse: c(`${SS}/airportData.ts`, 'AirportsJsonSchema.safeParse(await res.json())'),
      fail: c('src/main.ts', "store.set({ airportStatus: 'failed', airportNote: airportNote(errorText(err)) });"),
      cite: c(`${SS}/airportData.ts`, "const res = await fetch(assetUrl('terrain/duluth-airports.json')"),
      note: 'A bad file throws and no airport is drawn. main.ts sets `airportStatus` to `failed` and airportNote (src/ui/mapNotes.ts), a plain sentence with the reason that the legend (src/ui/legend.ts) and the Sources list (src/ui/sources.ts) show; a shader that does not compile sets the same note (main.ts onAirportShaderError). test/ui/mapNotes.test.ts pins the wording.',
    }),
    failure: 'No runways or airport buildings; the legend and the Sources list say the airports could not be drawn, with the reason. The rest of the map is not affected.',
    lands: 'runways and airport buildings on the canvas',
  },

  // ===== Seam 7: inter-tool file handoffs ================================================================================
  {
    id: 'hand-raw-hoods',
    kind: '7-inter-tool-file-handoff',
    title: 'capture-neighborhoods to build-neighborhoods (data/raw/neighborhoods.geojson)',
    emitter: 'm-capture-neighborhoods',
    carrier: 'f-raw-hoods',
    consumer: 'm-build-neighborhoods',
    em: gate('covered', 'gated', {
      schema: 'NeighborhoodCollection',
      schemaCite: c(`${SL}/geojson.mjs`, 'const NeighborhoodCollection = z.object({'),
      parse: c(`${SL}/neighborhoods-capture.mjs`, "const parsed = parseNeighborhoodsGeoJson(answers[0] ?? '');"),
      fail: c(`${SL}/geojson.mjs`, 'is not what the script expects (observed top-level keys'),
      cite: c(`${SL}/update/run.mjs`, 'pinAtomically(root, ['),
      note: 'The bytes written are the bytes parsed, and the property schema is strict (geojson.mjs "Strict on purpose"), so an unexpected attribute (an editor account or email) fails the capture with an uncaught throw before anything is written. The updater (finishNeighborhoods, scripts/lib/neighborhoods-capture.mjs) parses the answer first, and the manifest is checked with serialiseInputsManifest before the file and the manifest are moved into place together.',
    }),
    co: gate('covered', 'gated', {
      schema: 'NeighborhoodCollection',
      schemaCite: c(`${SL}/geojson.mjs`, 'const NeighborhoodCollection = z.object({'),
      parse: c(`${SC}/build-neighborhoods.mjs`, 'const collection = parseNeighborhoodsGeoJson(pinned('),
      fail: c(`${SL}/geojson.mjs`, 'is not what the script expects (observed top-level keys'),
      cite: c(`${SC}/build-neighborhoods.mjs`, "pinned('data/raw/neighborhoods.geojson', manifest)"),
      note: 'The manifest is parsed with its schema (readSourcePin, which calls parseInputsManifest), sha256 and byte count are checked against it (STOP and process.exit(1)), then the file is parsed (a throw).',
    }),
    failure: 'The bake stops with a plain message and writes nothing.',
    lands: 'public/terrain/duluth-neighborhoods.json (a committed file, then the deployed page)',
  },
  {
    id: 'hand-raw-areas',
    kind: '7-inter-tool-file-handoff',
    title: 'capture-areas to build-neighborhoods (data/raw/areas-*)',
    emitter: 'm-capture-areas',
    carrier: 'f-raw-areas',
    consumer: 'm-build-neighborhoods',
    em: gate('covered', 'gated', {
      schema: 'AirportFile, StreetFile, TIGER areas and Superior schemas (strict)',
      schemaCite: c(`${SL}/areas.mjs`, 'const AirportFile = z.strictObject({'),
      parse: c(`${SL}/areas-capture.mjs`, 'parseStreetFile(text);'),
      fail: c(`${SL}/areas.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      cite: c(`${SL}/update/run.mjs`, 'pinAtomically(root, ['),
      note: 'The reduced street file is read back through its strict schema before the write (areas-capture.mjs finishDistrictStreets); the TIGERweb and Superior files are written as parsed, with strict properties (areas.mjs). The source stops before writing if the street answer lacks a named way (finishDistrictStreets, the updater reports it as invalid). The aerodrome is the one areas file the updater did not take over (its entry is held): its committed file is the earlier capture, read back through AirportFile by the bake.',
    }),
    co: gate('covered', 'gated', {
      schema: 'parseTigerAreas, parseSuperiorNeighborhoods, parseAirportFile, parseStreetFile',
      schemaCite: c(`${SL}/areas.mjs`, 'const AirportFile = z.strictObject({'),
      parse: c(`${SC}/build-neighborhoods.mjs`, 'features: parseTigerAreas(pinned(file, entry)'),
      fail: c(`${SL}/areas.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      cite: c(`${SC}/build-neighborhoods.mjs`, 'const pinOf = (key) => readSourcePin(key, { readText:'),
      note: 'The manifest of each source is parsed with its schema every time a source reads it (pinOf, which calls readSourcePin), sha256 and byte count are checked first (STOP and process.exit(1)), then each file is parsed (a throw); the aerodrome is read through the old areas manifest the same way. The updater checks every manifest with serialiseInputsManifest before any file is moved into place.',
    }),
    failure: 'The bake stops with a plain message and writes nothing.',
    lands: 'public/terrain/duluth-neighborhoods.json',
  },
  {
    id: 'hand-raw-lines',
    kind: '7-inter-tool-file-handoff',
    title: 'capture-lines to build-lines (data/raw/lines-*)',
    emitter: 'm-capture-lines',
    carrier: 'f-raw-lines',
    consumer: 'm-build-lines',
    em: gate('covered', 'gated', {
      schema: 'the strict per-layer TIGERweb schema (tigerCollectionSchema), StreetCollection',
      schemaCite: c(`${SL}/geojson.mjs`, 'function tigerCollectionSchema(fields) {'),
      parse: c(`${SL}/lines-capture.mjs`, "parseTigerLines(answers[i] ?? '', layer)"),
      fail: c(`${SL}/geojson.mjs`, 'is not what the script expects (observed top-level keys'),
      cite: c(`${SL}/update/run.mjs`, 'pinAtomically(root, ['),
      note: 'The capture asks TIGERweb for exactly the fields the bake reads (tigerLinesUrl: outFields NAME,RTTYP,MTFCC for roads and NAME,MTFCC for railroads, from TIGER_LINE_LAYERS in geojson.mjs), and the response schema is built from the same list as a strict object, so an unexpected attribute fails the capture with an uncaught throw before any file is written. The committed roads and rail files, re-captured 2026-11-30, carry only those fields (read from the files for this survey). The local-streets file uses its own strict schema (lines.mjs StreetFeature). The updater (finishTigerLines, scripts/lib/lines-capture.mjs) parses all four answers before it pins any, and the manifest is checked with serialiseInputsManifest before the four files and the manifest are moved into place together. The Overpass bridges file is the next entry (hand-raw-bridges).',
    }),
    co: gate('covered', 'gated', {
      schema: 'the strict per-layer TIGERweb schema (tigerCollectionSchema), StreetCollection',
      schemaCite: c(`${SL}/geojson.mjs`, 'function tigerCollectionSchema(fields) {'),
      parse: c(`${SC}/build-lines.mjs`, "const primary = parseTigerLines(rawText['data/raw/lines-roads-primary.geojson']"),
      fail: c(`${SL}/geojson.mjs`, 'is not what the script expects (observed top-level keys'),
      cite: c(`${SC}/build-lines.mjs`, "const pins = ['roads-rail-tiger', 'bridges-osm'].map((key) => readSourcePin(key, { readText }));"),
      note: 'The manifests are parsed with their schema (readSourcePin, which calls parseInputsManifest), sha256 and byte count are checked (STOP and process.exit(1)), then each TIGER file is parsed with the strict schema of its layer (the layer number is passed in: 2, 6, 9) and the local streets with their own (a throw).',
    }),
    failure: 'The bake stops with a plain message and writes nothing.',
    lands: 'the committed raw files in a public repository (emitter side); public/terrain/duluth-lines.json (consumer side)',
  },
  {
    id: 'hand-raw-bridges',
    kind: '7-inter-tool-file-handoff',
    title: 'capture-lines to build-lines (data/raw/lines-bridges-osm.json, the OpenStreetMap bridge ways)',
    emitter: 'm-capture-lines',
    carrier: 'f-raw-lines',
    consumer: 'm-build-lines',
    em: gate('not covered', 'gap', {
      schema: 'OverpassAnswer',
      schemaCite: c(`${SL}/geojson.mjs`, 'const OverpassAnswer = z.object({'),
      cite: c(`${SL}/lines-capture.mjs`, 'out geom tags;'),
      note: 'Open. The query ends `out geom tags;` (never `out meta`, so no user, uid, changeset or timestamp is requested) and the response schema keeps `tags` as a free record of strings (geojson.mjs OverpassWay), so every tag of every bridge way is pinned. The committed file holds 327 ways with 108 distinct tag keys; the bake reads four (highway, bridge, bridge:name and name, scripts/lib/lines.mjs). No key names a person or an account, but free-text tags such as `note` and `fixme` are there and nothing would stop one from naming someone. The project rule asks for a minimal capture and a strict schema; an Overpass answer cannot be narrowed by the query, so the fix is an allow-list of tags in the schema, as capture-airports does (AIRPORT_TAG_KEYS, scripts/lib/airports.mjs).',
    }),
    co: gate('covered', 'gated', {
      schema: 'OverpassAnswer',
      schemaCite: c(`${SL}/geojson.mjs`, 'const OverpassAnswer = z.object({'),
      parse: c(`${SC}/build-lines.mjs`, "const osm = parseOverpassBridges(rawText['data/raw/lines-bridges-osm.json']);"),
      fail: c(`${SL}/geojson.mjs`, 'is not what the script expects (observed top-level keys'),
      cite: c(`${SC}/build-lines.mjs`, "const osm = parseOverpassBridges(rawText['data/raw/lines-bridges-osm.json']);"),
      note: 'Read after the manifest sha256 check, like the other raw files; a wrong shape, an empty answer or a partial answer (a `remark`) is an uncaught throw.',
    }),
    failure: 'The capture writes more tags than the bake reads (emitter side); the bake stops with a plain message and writes nothing (consumer side).',
    lands: 'the committed raw file in a public repository',
  },
  {
    id: 'hand-raw-airports',
    kind: '7-inter-tool-file-handoff',
    title: 'capture-airports to build-airports and build-buildings (data/raw/airports-osm.json)',
    emitter: 'm-capture-airports',
    carrier: 'f-raw-airports',
    consumer: 'm-build-airports',
    em: gate('covered', 'gated', {
      schema: 'AirportsPinnedSchema',
      schemaCite: c(`${SL}/airports.mjs`, 'export const AirportsPinnedSchema = z.strictObject({'),
      parse: c(`${SL}/airports.mjs`, "return check(AirportsPinnedSchema, { format: 'duluth-airports-osm'"),
      fail: c(`${SL}/airports.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      cite: c(`${SL}/update/run.mjs`, 'pinAtomically(root, ['),
      note: 'pinAirportAnswer builds the pinned elements from an allow-list of tags and parses the result with a strict schema before the write, so a key the bake does not read cannot be in the file. The call is `pinAirportAnswer(answers[0] ...)` in finishAirports (scripts/lib/airports-capture.mjs), run by the updater before it pins.',
    }),
    co: gate('covered', 'gated', {
      schema: 'AirportsPinnedSchema',
      schemaCite: c(`${SL}/airports.mjs`, 'export const AirportsPinnedSchema = z.strictObject({'),
      parse: c(`${SC}/build-airports.mjs`, 'const pinned = parseAirportsPinned(rawBytes.toString'),
      fail: c(`${SL}/airports.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      cite: c(`${SC}/build-airports.mjs`, "const manifest = readSourcePin('airports-osm',"),
      note: 'The manifest is parsed with its schema (readSourcePin, which calls parseInputsManifest), sha256 and byte count are checked (fail and process.exit(1)), then the strict parse (a throw). The updater checks the manifest with serialiseInputsManifest before the file and the manifest are moved into place. build-buildings.mjs reads the same file the same way (sha256 check at its `airportsManifest` line, then parseAirportsPinned).',
    }),
    failure: 'The bake stops with a plain message and writes nothing.',
    lands: 'public/terrain/duluth-airports.json and the building bake',
  },
  {
    id: 'hand-raw-buildings',
    kind: '7-inter-tool-file-handoff',
    title: 'capture-buildings to build-buildings (data/cache/buildings-overture.ndjson)',
    emitter: 'm-capture-buildings',
    carrier: 'f-raw-buildings',
    consumer: 'm-build-buildings',
    em: gate('covered', 'gated', {
      schema: 'BuildingRowSchema',
      schemaCite: c(`${SL}/buildings.mjs`, 'export const BuildingRowSchema = z.strictObject({'),
      parse: c(`${SL}/buildings-capture.mjs`, 'const parsed = BuildingRowSchema.safeParse(raw);'),
      fail: c(`${SL}/buildings-capture.mjs`, 'throw new Error(`line ${i + 1} is not a building row'),
      cite: c(`${SL}/update/run.mjs`, 'pinAtomically(root, ['),
      note: "Every line is parsed with a strict row schema (the updater's assembly, finishBuildings) before the cache and its manifest are moved into place together; a bad row, an id out of order or fewer than 50,000 rows stops the source with a plain message and nothing is kept.",
    }),
    co: gate('covered', 'gated', {
      schema: 'BuildingRowSchema',
      schemaCite: c(`${SL}/buildings.mjs`, 'export const BuildingRowSchema = z.strictObject({'),
      parse: c(`${SC}/build-buildings.mjs`, 'const parsed = BuildingRowSchema.safeParse(JSON.parse(lines[i]));'),
      fail: c(`${SC}/build-buildings.mjs`, 'if (!parsed.success) fail(`${manifest.file} line'),
      cite: c(`${SC}/build-buildings.mjs`, "const manifest = parseInputsManifest(readFileSync(here('data/raw/buildings-inputs.json')"),
      note: 'The cache is not committed (.gitignore data/cache/); the bake parses the committed manifest with its schema, checks the cache sha256 and byte count against it, then re-parses every row. A fresh checkout has no cache, so the bake cannot run without re-running the capture.',
    }),
    failure: 'The bake stops with a plain message and writes nothing.',
    lands: 'public/terrain/duluth-buildings.json and .bin',
  },
  {
    id: 'hand-raw-canopy',
    kind: '7-inter-tool-file-handoff',
    title: 'build-canopy to build-canopy-map (data/raw/canopy-*.png + canopy-inputs.json)',
    emitter: 'm-build-canopy',
    carrier: 'f-raw-canopy',
    consumer: 'm-build-canopy-map',
    em: gate('covered', 'gated', {
      schema: 'CanopyInputsSchema',
      schemaCite: c(`${SL}/inputs-manifest.mjs`, 'export const CanopyInputsSchema = z.strictObject({'),
      parse: c(`${SC}/build-canopy.mjs`, "const manifestText = serialiseCanopyInputs(manifest, 'data/raw/canopy-inputs.json');"),
      fail: c(`${SL}/inputs-manifest.mjs`, 'is not a valid inputs manifest (observed top-level keys'),
      cite: c(`${SC}/build-canopy.mjs`, 'writeFileSync(manifestPath, manifestText);'),
      note: 'The manifest is checked against a strict schema before any output is written; a failure throws and the PNGs and the manifest stay as they were. The two PNGs have no schema: their size is checked and their sha256 is pinned in the manifest, and a changed bake stops the script (build-canopy.mjs STOP, exit 1) unless the bytes are identical. The two chunk lists are sorted in code-unit order (scripts/lib/order.mjs). The bake downloads its input and was not re-run after the gate was added.',
    }),
    co: gate('covered', 'gated', {
      schema: 'CanopyInputsSchema',
      schemaCite: c(`${SL}/inputs-manifest.mjs`, 'export const CanopyInputsSchema = z.strictObject({'),
      parse: c(`${SC}/build-canopy-map.mjs`, "const manifest = parseCanopyInputs(readFileSync(join(rawDir, 'canopy-inputs.json')"),
      fail: c(`${SL}/inputs-manifest.mjs`, 'is not a valid inputs manifest (observed top-level keys'),
      cite: c(`${SC}/build-canopy-map.mjs`, 'if (sha256(bytes) !== entry.sha256 || bytes.length !== entry.bytes) {'),
      note: 'The manifest is parsed with the same strict schema (an uncaught throw), then the PNG is checked against its pinned sha256 and byte count and decoded. The PNG pixel values have no schema.',
    }),
    failure: 'The bake stops with a plain message and writes nothing.',
    lands: 'public/terrain/duluth-canopy.png and the outer canopy PNG',
  },
  {
    id: 'hand-manifests',
    kind: '7-inter-tool-file-handoff',
    title: 'the sha256 manifests data/raw/*-inputs.json (capture writes, build reads)',
    emitter: 'm-capture-lines',
    carrier: 'f-raw-lines',
    consumer: 'm-build-lines',
    em: gate('covered', 'gated', {
      schema: 'InputsManifestSchema',
      schemaCite: c(`${SL}/inputs-manifest.mjs`, 'export const InputsManifestSchema = z.discriminatedUnion'),
      parse: c(`${SL}/update/assemble.mjs`, 'serialiseInputsManifest(manifest, `${source.key} manifest`)'),
      fail: c(`${SL}/inputs-manifest.mjs`, 'is not a valid inputs manifest (observed top-level keys'),
      cite: c(`${SL}/update/run.mjs`, 'pinAtomically(root, ['),
      note: 'The assembly of the updater (every source it fetches: the buildings, the terrain tiles, the lines, the neighborhoods, the airports and the rest; scripts/capture-ways.mjs still writes the ways manifest itself, and the aerodrome is pinned by the old areas manifest) calls serialiseInputsManifest, which parses the object against a strict schema and throws before any file is written, so a renamed or extra field stops the script that made it. The canopy manifest is the previous entry. test/inputs-manifest.test.ts parses every committed manifest and checks that writing one back gives the committed bytes.',
      ci: c('test/inputs-manifest.test.ts', 'all parse unchanged, and writing one back gives the committed bytes'),
    }),
    co: gate('covered', 'gated', {
      schema: 'InputsManifestSchema',
      schemaCite: c(`${SL}/inputs-manifest.mjs`, 'export const InputsManifestSchema = z.discriminatedUnion'),
      parse: c(`${SC}/build-lines.mjs`, "const pins = ['roads-rail-tiger', 'bridges-osm'].map((key) => readSourcePin(key, { readText }));"),
      fail: c(`${SL}/inputs-manifest.mjs`, 'is not a valid inputs manifest (observed top-level keys'),
      cite: c(`${SL}/update/pinned.mjs`, 'const manifest = parseInputsManifest(text, path'),
      note: "Every bake that reads a manifest (build-lines, build-neighborhoods, build-airports, build-buildings) parses it with parseInputsManifest (the updater manifests through readSourcePin), which also stops a reader handed another source's manifest (its `format` must be the one the script reads); the capture scripts parse it back on an --only run. The credit, licence and capturedOn fields that are copied into the baked header and reach the page are required, non-empty fields of the schema, so an undefined credit can no longer be copied.",
    }),
    failure: 'The script that wrote or read the manifest stops with a message that names the file and the keys that arrived.',
    lands: 'the source credits in the baked artifact header (DOM text in the sources panel)',
  },
  {
    id: 'hand-terrain-grid',
    kind: '7-inter-tool-file-handoff',
    title: 'build-terrain to every later bake (public/terrain/duluth.json + duluth.png as the shared grid)',
    emitter: 'm-build-terrain',
    carrier: 'f-terrain',
    consumer: 'm-build-lines',
    em: gate('covered', 'gated', {
      schema: 'TerrainJsonSchema',
      schemaCite: c(`${SS}/terrain.ts`, 'export const TerrainJsonSchema'),
      parse: c(`${SC}/build-terrain.mjs`, 'assertPageCanRead(TerrainJsonSchema, innerText'),
      fail: c(`${SL}/bake-gate.mjs`, 'the page could not read it (observed top-level keys'),
      cite: c(`${SC}/build-terrain.mjs`, "writeFileSync(join(outDir, 'duluth.png'), inner.pngBytes);"),
      note: 'As the page seam: the sidecar is parsed with the page schema before any file is written (the bake downloads, and was not re-run after the gate was added).',
    }),
    co: gate('covered', 'gated', {
      schema: 'TerrainJsonSchema, OuterTerrainJsonSchema',
      schemaCite: c(`${SS}/terrain.ts`, 'export const TerrainJsonSchema'),
      parse: c(`${SL}/bake-gate.mjs`, 'const parsed = schema.safeParse(value);', 2),
      fail: c(`${SL}/bake-gate.mjs`, "does not fit the page's terrain schema (observed top-level keys"),
      cite: c(`${SC}/build-lines.mjs`, "const gridJson = parseTerrainSidecar(TerrainJsonSchema, readFileSync(here('public/terrain/duluth.json')"),
      note: "The seven bakes that read the elevation sidecar (build-airports, build-buildings, build-lines, build-neighborhoods, build-imagery, build-canopy, build-canopy-map) all call parseTerrainSidecar, which parses it with the page's own TerrainJsonSchema (OuterTerrainJsonSchema for the outer pair), imported through scripts/lib/page-schemas.mjs, and reads the PNG sha256 beside it (the page schema drops it). A failure is an uncaught throw. Several bakes also compare the PNG sha256 with the sidecar `outputSha256` and check its size, so a stale pair fails closed. build-imagery, build-canopy and build-terrain were not re-run after the change: they download.",
    }),
    failure: 'A bake stops with a message that names the file and the keys that arrived.',
    lands: 'every baked artifact (grid pixel positions)',
  },
  {
    id: 'hand-fixtures',
    kind: '7-inter-tool-file-handoff',
    title: 'capture-fixtures to the tests (test/fixtures/*.json)',
    emitter: 'm-capture-fixtures',
    carrier: 'f-fixtures',
    consumer: 'n-tests',
    em: gate('covered', 'gated', {
      schema: 'the page raw schemas of the seven feeds (CHECKS in scripts/lib/fixtures.mjs)',
      schemaCite: c(`${SL}/fixtures.mjs`, 'const CHECKS = {'),
      parse: c(`${SL}/fixtures-assemble.mjs`, 'assertFixtureReadable(name, value);'),
      fail: c(`${SL}/fixtures.mjs`, 'would not be read by the page (observed top-level keys'),
      cite: c(`${SL}/fixtures-assemble.mjs`, 'pinAtomically(root, files);'),
      note: "Each trimmed response is parsed with the page's own raw schema for its feed the moment it is made, and nothing is written until every fixture and the manifest have passed, so a response the page could not read stops the run with a message that names the fixture, the path and the keys that arrived. The check is stricter than the page: every record must parse and there must be at least one. A name with no schema is refused, so a new fixture cannot be saved unchecked. The Ambient allow-list `pick` is still the privacy gate: the committed Ambient fixtures hold only the allow-listed keys (checked 2026-11-30).",
    }),
    co: gate('covered', 'gated', {
      schema: 'the page raw schemas of the seven feeds (CHECKS in scripts/lib/fixtures.mjs)',
      schemaCite: c(`${SL}/fixtures.mjs`, 'const CHECKS = {'),
      parse: c('test/capture-fixtures.test.ts', 'assertFixtureReadable(name, read(name));'),
      fail: c('test/capture-fixtures.test.ts', 'expect(refused).toEqual([]);'),
      cite: c('test/capture-fixtures.test.ts', "it('every one parses with the page schema for its feed'"),
      note: 'The test suite parses every committed fixture with the schema of its feed, and a test checks that the fixtures on disk are exactly the files the capture has a schema for. A failing test fails `npm test`, which pages.yml runs before every deploy. The same tests also feed fixtures to the parse functions of the live code (test/data/schemas.test.ts and the source tests).',
    }),
    failure: 'The capture stops before it saves a fixture the page could not read; a committed fixture that no longer parses fails the test run.',
    lands: 'the test suite only (no reader sees it)',
  },
  {
    id: 'hand-inventory-diff',
    kind: '7-inter-tool-file-handoff',
    title: 'old and new inventory.json to check-inventory-change (a check run by hand)',
    emitter: 'm-capture-inventory',
    carrier: 'f-inventory',
    consumer: 'n-check-inventory',
    em: gate('covered', 'gated', {
      schema: 'InventorySchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const InventorySchema'),
      parse: c(`${SL}/inventory-capture.mjs`, 'return InventorySchema.parse({ capturedOn'),
      fail: c(`${SL}/inventory-capture.mjs`, 'return InventorySchema.parse({ capturedOn'),
      cite: c(`${SL}/update/run.mjs`, 'pinAtomically(root, ['),
      note: 'As the page seam: the schema runs before the write.',
    }),
    co: gate('covered', 'gated', {
      schema: 'InventorySchema',
      schemaCite: c(`${SD}/schemas.ts`, 'export const InventorySchema'),
      parse: c(`${SC}/check-inventory-change.mjs`, 'const parsed = InventorySchema.safeParse(json);'),
      fail: c(`${SC}/check-inventory-change.mjs`, 'console.error(`${path} does not match InventorySchema'),
      cite: c(`${SC}/check-inventory-change.mjs`, 'const diff = diffInventory(load(oldPath), load(newPath));'),
      note: 'Both files are parsed before they are compared; a failure exits 2. The scheduled workflow (.github/workflows/update.yml) does not run this script: the updater guard of `station-inventory` applies the same rule (scripts/lib/inventory-diff.mjs) before it pins.',
    }),
    failure: 'The check exits 2 and says which file does not parse; nothing is written.',
    lands: 'the committed inventory (then the live request list)',
  },

  // ===== Seam 3 (script side): external responses read by capture and bake scripts ========================================
  ...[
    [
      'cap-inventory',
      'x-nws',
      'm-capture-inventory',
      'NWS station list and IEM currents, read by capture-inventory',
      'gated',
      'NwsStationsPageSchema, NwsStationFeatureSchema, IemCurrentsSchema, IemRowSchema',
      c(`${SD}/schemas.ts`, 'export const NwsStationsPageSchema'),
      c(`${SL}/inventory-capture.mjs`, 'const page = NwsStationsPageSchema.parse(answer);'),
      c(`${SL}/inventory-capture.mjs`, 'const page = NwsStationsPageSchema.parse(answer);'),
      'Each page and each feature is parsed with `.parse` (a throw). The updater reports the throw as an invalid source and writes nothing, and an empty result is refused. IEM is read the same way (inventory-capture.mjs `IemCurrentsSchema.parse`).',
    ],
    [
      'cap-hoods',
      'x-duluthgis',
      'm-capture-neighborhoods',
      'City of Duluth ArcGIS neighborhoods, read by capture-neighborhoods',
      'gated',
      'NeighborhoodCollection',
      c(`${SL}/geojson.mjs`, 'const NeighborhoodCollection = z.object({'),
      c(`${SL}/neighborhoods-capture.mjs`, "const parsed = parseNeighborhoodsGeoJson(answers[0] ?? '');"),
      c(`${SL}/geojson.mjs`, 'is not what the script expects (observed top-level keys'),
      'Strict properties: the layer carries editor fields and an email, and only `NAME` and `ID` may arrive (geojson.mjs "Strict on purpose"). A breach is an uncaught throw.',
    ],
    [
      'cap-areas',
      'x-tiger',
      'm-capture-areas',
      'TIGERweb areas, Superior GIS and Overpass answers, read by capture-areas',
      'gated',
      'parseTigerAreas, parseSuperiorNeighborhoods, parseOverpassAirport, parseOverpassStreets',
      c(`${SL}/areas.mjs`, 'const SuperiorNeighborhoodFeature = z.strictObject({'),
      c(`${SL}/areas-capture.mjs`, 'parseTigerAreas(text)'),
      c(`${SL}/areas.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      'Strict schemas (properties and tags), a truncated TIGERweb answer is refused (areas.mjs "transfer limit"), a partial Overpass answer is refused (areas.mjs "partial answer"). A breach is an uncaught throw.',
    ],
    [
      'cap-lines',
      'x-tiger',
      'm-capture-lines',
      'TIGERweb roads, rail and Overpass bridges, read by capture-lines',
      'gated',
      'the strict per-layer TIGERweb schema (tigerCollectionSchema), OverpassAnswer, StreetCollection',
      c(`${SL}/geojson.mjs`, 'function tigerCollectionSchema(fields) {'),
      c(`${SL}/lines-capture.mjs`, "parseTigerLines(answers[i] ?? '', layer)"),
      c(`${SL}/geojson.mjs`, 'is not what the script expects (observed top-level keys'),
      'The parse throws on a wrong shape, a truncated answer, a partial Overpass answer and, for the TIGERweb layers, an attribute the request did not ask for (the schema is strict and built from the same field list as the request). The Overpass tags are free-form and not narrowed (see hand-raw-bridges).',
    ],
    [
      'cap-buildings',
      'x-overture',
      'm-capture-buildings',
      'Overture Maps rows read through DuckDB by capture-buildings',
      'gated',
      'BuildingRowSchema',
      c(`${SL}/buildings.mjs`, 'export const BuildingRowSchema = z.strictObject({'),
      c(`${SL}/buildings-capture.mjs`, 'const parsed = BuildingRowSchema.safeParse(raw);'),
      c(`${SL}/buildings-capture.mjs`, 'throw new Error(`line ${i + 1} is not a building row'),
      'Strict per-row schema, order check and a minimum row count; a breach stops the source with a plain message (the updater reports it as invalid). A DuckDB failure also stops it, staging nothing (runners.mjs "duckdb failed").',
    ],
    [
      'cap-airports',
      'x-overpass',
      'm-capture-airports',
      'Overpass aeroway and building ways, read by capture-airports',
      'gated',
      'OverpassAnswer',
      c(`${SL}/airports.mjs`, 'const OverpassAnswer = z.object({'),
      c(`${SL}/airports.mjs`, "const answer = check(OverpassAnswer, raw, 'the Overpass answer');"),
      c(`${SL}/update/engine.mjs`, "return { stop: { code: transient ? 'retries-exhausted' : 'status'"),
      'A partial answer is refused and a wrong shape throws; when the host refuses twice (the request and its one repeat after the host wait) the engine stops the source as retries-exhausted and nothing is written (engine.mjs).',
    ],
    [
      'cap-fixtures',
      'x-nws',
      'm-capture-fixtures',
      'All seven feeds, read by capture-fixtures',
      'gated',
      'the page raw schemas of the seven feeds (CHECKS in scripts/lib/fixtures.mjs)',
      c(`${SL}/fixtures.mjs`, 'const CHECKS = {'),
      c(`${SL}/fixtures-assemble.mjs`, 'assertFixtureReadable(name, value);'),
      c(`${SL}/fixtures.mjs`, 'would not be read by the page (observed top-level keys'),
      'The HTTP status is checked, then the trimmed response is parsed with the page schema of its feed before anything is written; a renamed upstream key now stops the capture with a message naming the fixture, the path and the keys that arrived.',
    ],
    [
      'cap-terrain',
      'x-terrarium',
      'm-build-terrain',
      'Terrarium PNG tiles, pinned by the updater and read by build-terrain',
      'gated',
      'TileStoreManifest (duluth-tile-store-inputs: every tile z/x/y, bytes and sha256, strict)',
      c(`${SL}/inputs-manifest.mjs`, "format: z.literal('duluth-tile-store-inputs'),"),
      c(`${SC}/build-terrain.mjs`, 'const pinned = readPinnedTiles(wanted'),
      c(`${SL}/terrain-tiles.mjs`, 'throw new Error(storeProblem(`tile ${label} has ${bytes.length} bytes'),
      'The bake no longer fetches. The updater (assemble.mjs, shape `store`) checks each answer is a PNG of the tile size and pins it with a committed manifest; the bake parses the manifest and checks every tile file against its byte count and sha256 before it reads a pixel, so a changed or missing tile stops it with a message that names the updater command. The elevation values are not checked.',
    ],
    [
      'cap-imagery',
      'x-naip',
      'm-build-imagery',
      'NAIPPlus JPEG, read by build-imagery',
      'no-schema',
      null,
      null,
      c(`${SC}/build-imagery.mjs`, 'if (size.width !== width || size.height !== height) throw new Error(`the JPEG is'),
      null,
      'The JPEG header is read for its size; the pixels are not checked. A different answer than the committed file stops the bake (build-imagery.mjs STOP) unless --update.',
    ],
    [
      'cap-canopy',
      'x-lidar',
      'm-build-canopy',
      'USGS lidar (EPT, through PDAL) and the footprint index, read by build-canopy',
      'gated',
      'FootprintIndexSchema and FootprintFeatureSchema (the footprint index), PdalStatsSchema (the point count), in scripts/lib/canopy-reads.mjs',
      c(`${SL}/canopy-reads.mjs`, 'export const FootprintFeatureSchema = z.looseObject('),
      c(`${SC}/build-canopy.mjs`, 'const resources = parseFootprintIndex(bytes.toString'),
      c(`${SL}/canopy-reads.mjs`, 'throw new Error(`the footprint of ${name} does not fit'),
      'Closed. The footprint index is parsed with a strict schema (its envelope, then each wanted resource with a strict polygon geometry) and fails with a plain message; the PDAL point count is read by `parsePointCount` and an answer without the statistic is an error, never zero points (build-canopy.mjs, the pointsRead line). The PDAL raster is checked for its header and byte count (build-canopy.mjs "unexpected raster header"). The two parsers are unit-tested with a good and a broken value (test/canopy-reads.test.ts); a real run was not made (the updater lists the bake as manual).',
    ],
  ].map(([id, from, to, title, status, schema, schemaCite, parseOrCite, failOrCite, note]) => {
    const covered = status === 'gated';
    return {
      id,
      kind: '3-external-source-response',
      title,
      emitter: from,
      consumer: to,
      em: EXT,
      co: covered ? gate('covered', 'gated', { schema, schemaCite, parse: parseOrCite, fail: failOrCite, cite: parseOrCite, note }) : gate('not covered', 'no-schema', { cite: parseOrCite, note }),
      failure: covered ? 'The script stops with a plain message and writes nothing.' : 'The script writes a weaker or stale file, or stops without naming a contract.',
      lands: 'a committed file in a public repository',
    };
  }),

  // ===== Seam 8: model output captured as an authored input =============================================================
  {
    id: 'llm-authored-districts',
    kind: '8-llm-subagent-output',
    title: 'model-authored district outlines (data/authored/areas-v*.json), captured once with the author and date',
    emitter: 'x-model',
    carrier: 'f-authored',
    consumer: 'm-build-neighborhoods',
    em: EXT,
    co: gate('covered', 'gated', {
      schema: 'DistrictFile (strict)',
      schemaCite: c(`${SL}/districts.mjs`, 'const DistrictFile = z.strictObject({'),
      parse: c(`${SC}/build-neighborhoods.mjs`, 'const data = parseDistrictDefinition(bytes.toString'),
      fail: c(`${SL}/districts.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      cite: c(`${SC}/build-neighborhoods.mjs`, 'const bytes = readFileSync(here(AUTHORED_FILE));'),
      note: 'The file is a captured model answer (its `author` field is a dated model id; the schema requires it). The bake parses it with a strict schema and throws on a wrong shape, a repeated key or label. No model call runs inside the bake or the page. The same file is read by capture-areas.mjs to learn the street names (capture-areas.mjs parseDistrictDefinition).',
    }),
    failure: 'The bake stops with a plain message.',
    lands: 'the district outlines on the canvas (public/terrain/duluth-neighborhoods.json)',
  },

  // ===== Seam 2: module boundaries ======================================================================================
  {
    id: 'mod-contract',
    kind: '2-module-boundary',
    title: 'src/contract.ts: the shapes the data layer hands to the map and the UI (Snapshot, SourceReport, ModelField, ...)',
    emitter: 'p-data',
    consumer: 'p-map',
    em: gate('not applicable', 'not-applicable', {
      cite: c('src/contract.ts', 'export interface Snapshot {'),
      note: 'Emitter-gate out taken, recorded here: every value is derived from an already-parsed source (the schemas in src/data/schemas.ts) and handed over in process to code in the same bundle with one owner. A second gate would only repeat the first.',
    }),
    co: gate('not covered', 'no-schema', {
      cite: c('src/contract.ts', 'export interface DataApi {'),
      note: 'The contract is TypeScript types, checked by `tsc --noEmit` in `npm run build` (package.json build script). There is no runtime parse at this boundary, by design: same process, same owner, no trust line crosses. Nothing here is foreign data.',
    }),
    failure: 'A shape drift is a compile error, not a runtime one.',
    lands: 'every pin, label and table row',
  },
  {
    id: 'mod-shared-schemas',
    kind: '2-module-boundary',
    title: 'scripts import the page schemas (src/data/schemas.ts) instead of restating them',
    emitter: 'p-data',
    consumer: 'm-capture-inventory',
    em: gate('not applicable', 'not-applicable', {
      note: 'The emitter side is the canonical declaration itself (InventorySchema, src/data/schemas.ts), so there is nothing to derive on this side. schemas.ts imports only zod so that Node scripts can import it directly (its header).',
    }),
    co: gate('covered', 'derived', {
      cite: c(`${SC}/capture-inventory.mjs`, "} from '../src/data/schemas.ts';"),
      note: 'The importing line re-uses the canonical declaration (no copy); the next import takes MAP_BOUNDS, OUTER_BOUNDS and OUTER_DISC from src/contract.ts the same way. test/data/inventory.test.ts checks the written bounds equal MAP_BOUNDS and OUTER_BOUNDS.',
      derivedFrom: c(`${SD}/schemas.ts`, 'export const InventorySchema'),
    }),
    failure: 'A drift cannot occur: there is one declaration.',
    lands: 'the inventory file',
  },
  {
    id: 'mod-fixture-schemas',
    kind: '2-module-boundary',
    title: 'the fixture capture imports the page raw feed schemas (src/data/schemas.ts) instead of restating them',
    emitter: 'p-data',
    consumer: 'm-capture-fixtures',
    em: gate('not applicable', 'not-applicable', {
      note: 'The emitter side is the canonical declaration itself (the raw schemas of the seven feeds in src/data/schemas.ts), so there is nothing to derive on this side.',
    }),
    co: gate('covered', 'derived', {
      cite: c(`${SL}/fixtures.mjs`, "} from '../../src/data/schemas.ts';"),
      note: 'scripts/lib/fixtures.mjs imports sixteen schemas by name and declares none of them; the only shapes it declares itself are the fixture manifest and the wind-present check, which the page does not carry. Node reads the TypeScript file directly (schemas.ts imports only zod, as its header says).',
      derivedFrom: c(`${SD}/schemas.ts`, 'export const NwsObservationSchema'),
    }),
    failure: 'A drift cannot occur: there is one declaration.',
    lands: 'the fixture files, then the tests',
  },
  {
    id: 'mod-page-schemas',
    kind: '2-module-boundary',
    title: 'the bakes import the page schemas (src/scene) through one resolve hook, scripts/lib/page-schemas.mjs',
    emitter: 'p-page-schemas',
    consumer: 'm-build-lines',
    em: gate('not applicable', 'not-applicable', {
      note: 'The emitter side is the canonical declarations themselves (TerrainJsonSchema, PhotoJsonSchema, CanopyMapJsonSchema, NeighborhoodsJsonSchema, LinesJsonSchema, BuildingsJsonSchema, AirportsJsonSchema), so there is nothing to derive on this side.',
    }),
    co: gate('covered', 'derived', {
      cite: c(`${SL}/page-schemas.mjs`, 'export const { TerrainJsonSchema, OuterTerrainJsonSchema } = terrain;'),
      note: 'The module registers one resolve hook (node:module registerHooks) that finishes an extensionless relative import under src/ with .ts, imports seven page files and re-exports their schemas; the eight bakes (build-terrain, build-imagery, build-canopy, build-canopy-map, build-neighborhoods, build-lines, build-buildings, build-airports) parse their sidecars and their own output through these exports. There is no copy of any shape on the script side. The boundary is a dependency, not a parse: a page file that imports something plain Node cannot load would stop every bake at import time, with a plain error, never silently. test/bake-gate.test.ts (the page schemas load under plain Node) is the guard. The consumer is recorded against build-lines as a representative of the eight.',
      derivedFrom: c(`${SS}/terrain.ts`, 'export const TerrainJsonSchema'),
    }),
    failure: 'A drift cannot occur: there is one declaration; a page file Node cannot load stops the bake at import.',
    lands: 'every baked artifact (the parse of the sidecar and of the output)',
  },
  {
    id: 'mod-refused-count',
    kind: '2-module-boundary',
    title: 'SourceCounts.refused: the count of records a feed refused, from the feed parsers to the Sources panel (src/contract.ts)',
    emitter: 'p-data',
    consumer: 'p-map',
    em: gate('not applicable', 'not-applicable', {
      cite: c(`${SD}/sources/common.ts`, 'export function gateRefusals('),
      note: 'Emitter-gate out taken, recorded here: the count is derived from already-parsed records (tallyRecord counts the result of each safeParse) and handed over in process to code in the same bundle with one owner.',
    }),
    co: gate('not covered', 'no-schema', {
      cite: c('src/ui/summary.ts', 'return c.refused ? '),
      note: 'The field is an optional number in src/contract.ts (SourceCounts), checked by `tsc --noEmit`; combineAmbient adds the inner and outer counts (src/data/snapshot.ts) and test/data/refused.test.ts pins the sum and the Sources panel line. No runtime parse at this boundary, by design: same process, same owner, no trust line crosses. Nothing here is foreign data.',
    }),
    failure: 'A shape drift is a compile error, not a runtime one. A feed that refuses some records shows the count on its line; one that refuses all of them shows an error.',
    lands: 'the counts line of a feed in the Sources panel (DOM text)',
  },

  // ===== Seam 9: configuration, environment, storage, device ===============================================================
  {
    id: 'cfg-theme',
    kind: '9-config-and-environment',
    title: 'localStorage `duluth-temp:theme`',
    emitter: 'x-storage',
    consumer: 'p-ui',
    em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'StoredTheme',
      schemaCite: c('src/ui/theme.ts', 'const StoredTheme = z.enum'),
      parse: c('src/ui/theme.ts', 'return StoredTheme.parse(raw);'),
      fail: c('src/ui/theme.ts', "const StoredTheme = z.enum(['light', 'dark']).catch(THEME_DEFAULT);"),
      cite: c('src/ui/theme.ts', 'return parseTheme(localStorage.getItem(THEME_KEY));'),
      note: 'A bad stored value is silently replaced by the default (`.catch`), which is the "default silently wins" shape, here harmless by design: the value is a two-word enum used as a CSS attribute. index.html repeats the key and a hand-written check before first paint (index.html localStorage line); the two are kept in step by a comment.',
    }),
    failure: 'The page opens in the default (light) theme.',
    lands: 'a `data-theme` attribute on the root element (DOM)',
  },
  {
    id: 'cfg-exaggeration',
    kind: '9-config-and-environment',
    title: 'localStorage `duluth-temp:exaggeration`',
    emitter: 'x-storage',
    consumer: 'p-ui',
    em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'StoredExaggeration',
      schemaCite: c('src/ui/exaggeration.ts', 'const StoredExaggeration = z.coerce.number()'),
      parse: c('src/ui/exaggeration.ts', 'const value = StoredExaggeration.parse(raw);'),
      fail: c('src/ui/exaggeration.ts', 'const StoredExaggeration = z.coerce.number()'),
      cite: c('src/ui/exaggeration.ts', 'return parseExaggeration(localStorage.getItem(KEY));'),
      note: 'A value outside 1 to 10 or not a number is silently replaced by the default 5 (`.catch`). Harmless by design; the value is then snapped and clamped.',
    }),
    failure: 'The terrain opens at the default height.',
    lands: 'the vertical scale of the terrain mesh (canvas)',
  },
  {
    id: 'cfg-unit',
    kind: '9-config-and-environment',
    title: 'localStorage `duluth-temp:unit`',
    emitter: 'x-storage',
    consumer: 'p-ui',
    em: EXT,
    co: gate('not covered', 'no-schema', {
      cite: c('src/ui/state.ts', "return localStorage.getItem(UNIT_KEY) === 'C' ? 'C' : 'F';"),
      note: 'A hand-written comparison, not a schema: anything other than `C` becomes `F`. The value space is two letters, so no bad value can pass, but the project rule asks for a schema on every stored value. Still open after the gaps of issue #54 were closed (it is not among them).',
    }),
    failure: 'The page opens in Fahrenheit.',
    lands: 'every temperature in DOM text and the legend',
  },
  {
    id: 'cfg-script-args',
    kind: '9-config-and-environment',
    title: 'command-line arguments of the capture and build scripts (--date, --update, --only, --zoom, --quality, --min-area)',
    emitter: 'x-operator',
    consumer: 'm-capture-lines',
    em: { state: 'not applicable', status: 'not-applicable', note: 'The emitter is the operator, or the workflow shell (update.yml passes `$(date -u +%F)`).' },
    co: gate('not covered', 'no-schema', {
      cite: c(`${SL}/capture.mjs`, 'if (!date || !/^\\d{4}-\\d{2}-\\d{2}$/.test(date)) {'),
      note: 'Hand-written regex and range checks that print a usage line and exit 2 (capture.mjs captureArgs; the same date regex is repeated in capture-inventory.mjs, capture-fixtures.mjs, build-canopy.mjs and build-imagery.mjs; build-terrain.mjs checks its zoom flags by range). They fail closed, but there is no schema and the date check is repeated in five scripts (capture.mjs, capture-inventory.mjs, capture-fixtures.mjs, build-canopy.mjs, build-imagery.mjs). No `process.env` read exists in scripts/ or src/ (see nullSearches).',
    }),
    failure: 'The script prints its usage line and exits 2, or (for a value that passes the regex but is nonsense, such as 2026-13-45) writes that text as the capture date.',
    lands: 'the `capturedOn` field of a committed file',
  },
  {
    id: 'cfg-build-constants',
    kind: '9-config-and-environment',
    title: 'Vite build constants (`import.meta.env.BASE_URL`, `import.meta.env.DEV`)',
    emitter: 'x-vite',
    consumer: 'p-scene',
    em: EXT,
    co: gate('not applicable', 'not-applicable', {
      cite: c(`${SS}/terrain.ts`, 'return `${import.meta.env.BASE_URL}${path}`;'),
      note: "Fixed at build time from vite.config.ts (`base: './'`), not read from a user, a URL or a file at run time. Not a foreign value.",
    }),
    failure: 'A wrong base would make every asset URL fail; each loader then reports its own failure.',
    lands: 'the prefix of every asset URL',
  },

  // ===== Device input, treated as an external payload (seam 3) ===========================================================
  {
    id: 'dev-geolocation',
    kind: '3-external-source-response',
    title: 'Geolocation API position (the "My location" fix; kept in memory only)',
    emitter: 'x-device',
    consumer: 'p-ui',
    em: EXT,
    co: gate('covered', 'gated', {
      schema: 'FixSchema',
      schemaCite: c('src/ui/locate.ts', 'const FixSchema = z.object({'),
      parse: c('src/ui/locate.ts', 'const parsed = FixSchema.safeParse({'),
      fail: c('src/ui/locate.ts', "if (!hasFix()) fail('position-unavailable');"),
      cite: c('src/ui/locate.ts', 'const fix = parseFix(position);'),
      note: 'Latitude, longitude and accuracy must be finite and in range. A bad first reading sets state `unavailable` with a reason the location card shows. A bad reading after a good fix is ignored on purpose ("a good fix is never thrown away for one bad reading"). The browser error message is cleaned by a hand-written function (locate.ts browserErrorOf) and set as text, not HTML. The position is never sent, stored, logged or put in a URL (project CLAUDE.md; searches for storage and URL writes found only the three stored preferences).',
    }),
    failure: 'The location card says the position is unavailable; no marker is drawn.',
    lands: 'the "you are here" marker on the canvas and DOM text on the card',
  },

  // ===== Seam 5: duplication (parity view, not a flow) ===================================================================
  {
    id: 'dup-terrain-meta',
    kind: '5-ui-type-mirror',
    title: 'TerrainMeta (hand-written interface) restates TerrainJsonSchema, guarded by a two-way compile-time check',
    emitter: 'p-geo',
    consumer: 'p-scene',
    em: gate('not covered', 'gap', {
      cite: c('src/geo.ts', 'export interface TerrainMeta {'),
      note: 'The second declaration still exists, so this side stays a gap: src/geo.ts keeps its own structural TerrainMeta (zoom, originPx, width, height, bounds, waterLevelM). It cannot be deleted yet, because the committed bakes record the sha256 of src/geo.ts in their `code` map and the asset tests compare it (the comment above terrainJsonMatchesGeo in src/scene/terrain.ts); deleting it needs the bakes re-run first. The code now names the schema as the canonical declaration: TerrainJson is z.infer of the schema alone, with no intersection with TerrainMeta.',
    }),
    co: gate('covered', 'gated', {
      schema: 'TerrainJsonSchema against TerrainMeta (a type-level equality, not a runtime parse)',
      schemaCite: c(`${SS}/terrain.ts`, 'export const TerrainJsonSchema'),
      parse: c(`${SS}/terrain.ts`, 'export const terrainJsonMatchesGeo'),
      fail: c(`${SS}/terrain.ts`, 'export const terrainJsonMatchesGeo'),
      cite: c(`${SS}/terrain.ts`, 'export const terrainJsonMatchesGeo'),
      note: 'Not derived: two declarations remain. The closest status the taxonomy has is gated, with this meaning: `terrainJsonMatchesGeo` is typed `Same<Pick<TerrainJson, keyof TerrainMeta>, TerrainMeta> = true`, an equality of the two types in both directions, so a field renamed, retyped or dropped on either side stops compiling, and `tsc --noEmit` is the first half of `npm run build`, which pages.yml runs before every deploy. The check covers types, not value ranges: the schema is stricter (zoom 1 to 22 as an integer, width and height positive integers) than the interface (plain numbers), which is the safe direction. A field the schema adds beyond the keys of TerrainMeta is allowed (the elevation range, the encoding, the attribution). This survey read the check and did not break it to watch it fail.',
    }),
    failure: 'A drift on a shared field fails the build; the two declarations still have to be kept by hand until the interface is deleted.',
    lands: 'terrain frame maths (every map position)',
    parity: {
      left: { title: 'TerrainMeta', cite: c('src/geo.ts', 'export interface TerrainMeta {') },
      right: { title: 'TerrainJsonSchema', cite: c(`${SS}/terrain.ts`, 'export const TerrainJsonSchema') },
      rows: [
        ['zoom', 'number', 'int 1 to 22 (from GridSchema)', true],
        ['originPx', '{ x: number; y: number }', '{ x: number; y: number } (from GridSchema)', false],
        ['width', 'number', 'int, positive (from GridSchema)', true],
        ['height', 'number', 'int, positive (from GridSchema)', true],
        ['bounds', '{ west; east; south; north: number }', '{ west; east; south; north: number }', false],
        ['waterLevelM', 'number | null', 'number, nullable', false],
        ['encoding, minElevM, maxElevM, attribution, source', '(not declared)', 'declared', true],
      ],
    },
  },
  {
    id: 'dup-grid-identity',
    kind: '5-ui-type-mirror',
    title: 'The grid identity is declared once (GridSchema) and the page files import it',
    emitter: 'p-scene',
    consumer: 'p-map',
    em: gate('covered', 'derived', {
      cite: c(`${SS}/gridSchema.ts`, 'export type GridIdentity = z.infer<typeof GridSchema>;'),
      note: 'GridIdentity is the inference of the schema, not a second declaration; photo.ts re-exports it for the files that import it from there. This replaces the interface in photo.ts and the five private GridSchema copies of the first survey.',
      derivedFrom: c(`${SS}/gridSchema.ts`, 'export const GridSchema = z.object({'),
    }),
    co: gate('covered', 'derived', {
      cite: c(`${SS}/forest.ts`, "import { GridSchema, type GridIdentity } from './gridSchema';"),
      note: 'Seven page files take the declaration by import: airportData, buildingData, forest, lineData, neighborhoodData and photo use it as their `grid` field, and terrain.ts builds TerrainJsonSchema with GridSchema.extend. A search of src and scripts for `zoom: z.` finds the declaration in gridSchema.ts and one more in scripts (the next entry). The ruling the first survey asked for is no longer owed: the code names gridSchema.ts.',
      derivedFrom: c(`${SS}/gridSchema.ts`, 'export const GridSchema = z.object({'),
    }),
    failure: 'A drift cannot occur: there is one declaration.',
    lands: 'the grid match check that decides whether an artifact fits the terrain',
    parity: {
      left: { title: 'GridSchema (gridSchema.ts)', cite: c(`${SS}/gridSchema.ts`, 'export const GridSchema = z.object({') },
      right: { title: 'the importing page files', cite: c(`${SS}/terrain.ts`, 'export const TerrainJsonSchema = GridSchema.extend({') },
      copies: [
        c(`${SS}/airportData.ts`, "import { GridSchema, type GridIdentity } from './gridSchema';"),
        c(`${SS}/buildingData.ts`, "import { GridSchema, type GridIdentity } from './gridSchema';"),
        c(`${SS}/forest.ts`, "import { GridSchema, type GridIdentity } from './gridSchema';"),
        c(`${SS}/lineData.ts`, "import { GridSchema, type GridIdentity } from './gridSchema';"),
        c(`${SS}/neighborhoodData.ts`, "import { GridSchema, type GridIdentity } from './gridSchema';"),
        c(`${SS}/photo.ts`, "import { GridSchema, type GridIdentity } from './gridSchema';"),
        c(`${SS}/terrain.ts`, "import { GridSchema } from './gridSchema';"),
      ],
      rows: [
        ['zoom', 'int 1 to 22', 'the same declaration (seven imports)', false],
        ['originPx', '{ x: number; y: number }', 'the same declaration (seven imports)', false],
        ['width', 'int, positive', 'the same declaration (seven imports)', false],
        ['height', 'int, positive', 'the same declaration (seven imports)', false],
      ],
    },
  },
  {
    id: 'dup-grid-in-manifest',
    kind: '5-ui-type-mirror',
    title: 'The canopy manifest restates the grid identity (ElevationGrid in scripts/lib/inputs-manifest.mjs)',
    emitter: 'p-page-schemas',
    consumer: 'm-build-canopy',
    em: gate('not covered', 'gap', {
      cite: c(`${SL}/inputs-manifest.mjs`, 'const ElevationGrid = z.strictObject({'),
      note: 'A second declaration of the same four fields, new with the manifest schemas: zoom and the positive width and height match GridSchema, but originPx must be an integer pair and the object is strict (GridSchema accepts any numbers and drops unknown keys). build-canopy writes the copy from the sidecar it parsed with the page schema (build-canopy.mjs elevationGrid line), so the two agree today; nothing makes the copy follow a change to GridSchema. The page file src/scene/gridSchema.ts is the canonical declaration.',
    }),
    co: gate('not applicable', 'not-applicable', {
      note: 'The copy is written by build-canopy and parsed back by the same schema; build-canopy-map reads the manifest hash of the elevation PNG and no field of this copy.',
    }),
    failure: 'A change to GridSchema (a new field, a wider zoom range) leaves the manifest schema refusing or ignoring it until it is edited by hand.',
    lands: 'data/raw/canopy-inputs.json (the committed manifest)',
    parity: {
      left: { title: 'GridSchema (page)', cite: c(`${SS}/gridSchema.ts`, 'export const GridSchema = z.object({') },
      right: { title: 'ElevationGrid (manifest)', cite: c(`${SL}/inputs-manifest.mjs`, 'const ElevationGrid = z.strictObject({') },
      rows: [
        ['zoom', 'int 1 to 22', 'int 1 to 22', false],
        ['originPx', '{ x: number; y: number }', '{ x: int; y: int }', true],
        ['width', 'int, positive', 'int, positive', false],
        ['height', 'int, positive', 'int, positive', false],
        ['unknown keys', 'dropped', 'refused (strict)', true],
      ],
    },
  },
  {
    id: 'dup-dmts',
    kind: '5-ui-type-mirror',
    title: 'scripts/lib/*.d.mts restate the types of scripts/lib/*.mjs',
    emitter: 'p-geo',
    consumer: 'n-tests',
    em: gate('not covered', 'gap', {
      cite: c(`${SL}/areas.d.mts`, 'export function parseTigerAreas(text: string)'),
      note: "Nineteen hand-written declaration files sit beside the .mjs libraries in scripts/lib (counted on disk on 2026-11-30: the thirteen of the first survey, the generator's own, and five for the libraries added by the gaps of issue #54: bake-gate, fixtures, inputs-manifest, order and page-schemas). They exist so the tests can import the libraries. `tsc` checks the tests against the .d.mts, not the .d.mts against the .mjs, so a changed return shape in a library is not caught by a type error. A lower-weight duplication: the values are test inputs, not user-visible.",
    }),
    co: gate('not covered', 'gap', {
      cite: c('test/areas-capture.test.ts', "from '../scripts/lib/areas.mjs'"),
      note: 'Consumed by the unit tests only.',
    }),
    failure: 'A test compiles against a shape the library no longer returns.',
    lands: 'the test suite only',
    parity: {
      left: { title: 'scripts/lib/areas.d.mts', cite: c(`${SL}/areas.d.mts`, 'export function parseTigerAreas(text: string)') },
      right: { title: 'scripts/lib/areas.mjs', cite: c(`${SL}/areas.mjs`, 'export function parseTigerAreas(text) {') },
      rows: [['parseTigerAreas', 'returns { type, features: TigerAreaFeature[] }', 'returns the parsed schema output', false]],
    },
  },
];

// ---------------------------------------------------------------------------------------------------------------------------
// Seam kinds with nothing (or little) in this project: the searches that were run, with the counts they returned.
// ---------------------------------------------------------------------------------------------------------------------------
export const NOT_APPLICABLE = {
  '4-http-response-shape': {
    reason: 'A static page: no server, no route handler, no response this project emits over HTTP. The deployed files are static (pages.yml builds `dist/`).',
    searches: [
      {
        query: 'grep -a -rn --exclude=contract-seams* -E "app\\.(get|post|put|delete|use)\\(|router\\.|createServer|Hono|fastify|express\\(|\\.listen\\(" src scripts vite.config.ts',
        count: 0,
        wouldHaveMatched: 'a route registration or an HTTP server start in the page, a script or the Vite config',
      },
    ],
  },
  '6-database-row-shape': {
    reason:
      'No database: the page keeps state in memory and three small values in localStorage; the scripts write files. DuckDB appears only as a read-only query engine over Overture Parquet in capture-buildings.mjs; its rows are parsed as seam 3.',
    searches: [
      {
        query:
          'grep -a -rn --exclude=contract-seams* -i -E "drizzle|better-sqlite3|from \'pg\'|prisma|sqlite|\\.insert\\(|\\.upsert\\(|CREATE TABLE|indexedDB|typeorm|mysql" src scripts package.json vite.config.ts | grep -v -i duckdb',
        count: 0,
        wouldHaveMatched: 'an ORM import, a SQL insert or an IndexedDB use anywhere outside the DuckDB capture',
      },
    ],
  },
};

export const EXTRA_NULL_SEARCHES = [
  {
    seam: '8-llm-subagent-output',
    query: 'grep -a -rn --exclude=contract-seams* -i -E "anthropic|openai|\\.messages\\.create|chat\\.completions|generateText|gemini|ollama|\\bllm\\b" src scripts package.json .github',
    wouldHaveMatched: 'a model client, a model call or an LLM-output parse at run time or in a script (the one model-authored input is a committed capture: llm-authored-districts)',
  },
  {
    seam: '9-config-and-environment',
    query: 'grep -a -rn --exclude=contract-seams* -E "process\\.env|loadEnv" src scripts vite.config.ts .github',
    wouldHaveMatched: 'an environment-variable read in the page, a script or the Vite config',
  },
  {
    seam: '9-config-and-environment',
    query: 'grep -a -rn --exclude=contract-seams* -E "location\\.(search|hash|href)|sessionStorage|document\\.cookie|history\\.(push|replace)State|postMessage|BroadcastChannel" src index.html',
    wouldHaveMatched: 'a read of the page URL, a query string, a cookie or session storage',
  },
  {
    seam: '7-inter-tool-file-handoff',
    query: 'grep -a -rn "parseAuthoredAreas" scripts src (the reader of data/authored/areas-v1.geojson)',
    wouldHaveMatched: 'a bake that still reads areas-v1.geojson; only the definition and a unit test were found, so v1 is retired',
  },
];

// Searches that were run for each kind (the named instrument per seam, recorded verbatim with its result).
export const SEARCHES_RUN = {
  '1-artifact-contract': [
    'grep -a -rn -E "(writeFileSync|renameSync|copyFileSync|appendFileSync|createWriteStream|writeFile)\\(" scripts src vite.config.ts .github index.html, comment lines and the generator excluded (34 write calls in 15 scripts, none in src; re-counted 2026-11-30 after the gaps of issue #54 were closed)',
    'grep -a -rn -E "fetch\\(|TextureLoader|new Image\\(|from .*\\.json" src (consumers: 12 loader sites)',
  ],
  '2-module-boundary': [
    'grep -a -n -E "^export (interface|type|const|function)" src/contract.ts',
    'grep -a -n "from \'../src/" scripts/*.mjs (scripts import src/data/schemas.ts, src/contract.ts, src/geo.ts)',
  ],
  '3-external-source-response': ['grep -a -rn -E "\\.safeParse\\(|\\.parse\\(" src/data scripts/lib scripts/*.mjs', 'grep -a -rn -E "fetchJson\\(|fetchOutcome\\(|fetchBytes\\(|fetch\\(" src scripts'],
  '4-http-response-shape': ['see notApplicable searches'],
  '5-ui-type-mirror': [
    'grep -a -rn -E "z\\.infer<" src',
    'grep -a -rn -E "zoom: z\\.|z\\.int\\(\\)\\.min\\(1\\)\\.max\\(22\\)" src scripts (the declaration in src/scene/gridSchema.ts and one restatement in scripts/lib/inputs-manifest.mjs)',
    'grep -a -rn "from \'./gridSchema\'" src (seven page files)',
    'ls scripts/lib/*.d.mts (19 files)',
  ],
  '6-database-row-shape': ['see notApplicable searches'],
  '7-inter-tool-file-handoff': [
    'grep -a -n -E "readFileSync|JSON\\.parse|process\\.exit|sha256" scripts/build-*.mjs',
    'grep -a -n -E "parse[A-Z][A-Za-z]*\\(|\\.safeParse|writeFileSync|process\\.exit|throw " scripts/capture-*.mjs',
  ],
  '8-llm-subagent-output': ['see nullSearches (runtime) and the author field of data/authored/*.json (authoring-time capture)'],
  '9-config-and-environment': [
    'grep -a -rn -E "localStorage|sessionStorage|location\\.(search|hash|href)|URLSearchParams|document\\.cookie|navigator\\.(geolocation|clipboard)" src index.html vite.config.ts',
    'grep -a -rn -E "import\\.meta\\.env|process\\.env|define:|loadEnv" src vite.config.ts scripts .github',
  ],
};

// ---------------------------------------------------------------------------------------------------------------------------
// Ranking. Asymmetric and weak seams first, weighted by where the value lands (a committed public file or a request list above
// a canvas mark above a console line). Each id is an instance id; the generator checks it exists and is not covered on both sides.
// ---------------------------------------------------------------------------------------------------------------------------
export const RANKING = [
  [
    'hand-raw-bridges@out',
    'emitter side: the Overpass bridge capture pins every tag of every bridge way (108 distinct keys, the bake reads four) in a committed file of a public repository, and the schema cannot refuse an unexpected tag. No personal field was found, but free-text tags such as `note` and `fixme` are there, and a value that lands in git history is the hardest landing to undo.',
  ],
  [
    'feed-ambient-in-device',
    'a partial break (some devices of the wrong shape) leaves the source ok with a refused count on its line; a total break is now an error. The same code serves the outer box (feed-ambient-out-device). Lands on the canvas, the table and the detail text.',
  ],
  ['feed-usgs-series', 'a partial break leaves the source ok with a refused count; a total break is now an error. The gauges that failed vanish from the map.'],
  [
    'feed-nws-station',
    'a partial break (most stations failing the parse) reads as an ok source with a large refused count; only a total break becomes an error. The same holds for feed-iem-row and feed-coops-product.',
  ],
  [
    'art-photo-inner@in',
    'consumer side: a bad aerial photo file ends in one console.warn and plain colours; the reader is told nothing. The outer photo (art-photo-outer) ends the same way. Only the colours of the ground change.',
  ],
  ['cap-imagery', 'the aerial photo is fetched live on every run with no pinned input; only its header size is checked. Its output is now gated.'],
  ['cfg-script-args', 'five copies of the same hand-written date check, no schema; a nonsense date such as 2026-13-45 passes the regex.'],
  ['cfg-unit', 'a stored value with no schema (the value space is two letters, so the harm is nil).'],
  [
    'dup-terrain-meta',
    'duplication: TerrainMeta still exists beside TerrainJsonSchema. A compile-time equality check makes drift fail the build, and the interface cannot be deleted until the bakes that pin its file hash are re-run.',
  ],
  ['dup-grid-in-manifest', 'duplication: one restatement of the grid shape remains, in the canopy manifest schema, stricter than the page one.'],
  ['mod-contract', 'by design: in-process types with no runtime parse; recorded so the choice is visible.'],
  ['mod-refused-count', 'by design: an in-process optional count with no runtime parse; recorded so the choice is visible.'],
  ['dup-dmts', 'duplication: hand-written type declarations of the script libraries, now nineteen.'],
  ['cfg-theme', 'a stored value falls back to the default silently; harmless by design.'],
  ['cfg-exaggeration', 'a stored value falls back to the default silently; harmless by design.'],
];

// Whole-graph observations. They change no status and no coverage number.
export const OBSERVATIONS = [
  {
    rank: 1,
    text: 'Every external feed is gated on one side only, because the emitter is external. That is not a defect. Inside the repository the earlier asymmetry is gone: the capture scripts gate what they write and what they read (strict schemas, an uncaught throw, a manifest checked before any file is written), and the bake scripts now gate what they read (the manifest, the raw file and the elevation sidecar parsed with a schema) and what they write (the page schema run on the text before any file is written). The page parses every artifact it loads, and CI parses the committed artifact with the same schema before every deploy, so the artifact seams are enforced on both sides, not at the receiver alone. Three of the bakes that carry the new output gate download their input and were not re-run.',
    cite: c(`${SC}/build-airports.mjs`, 'assertPageCanRead(AirportsJsonSchema, bytes'),
  },
  {
    rank: 2,
    text: 'Producers whose input direction is gated and whose output direction has no schema (the shape that makes a covered-looking producer read as safe), as the survey finds them now: capture-lines for the Overpass bridges (the answer is parsed for its shape, and its free-form tags are all pinned: hand-raw-bridges), and build-canopy for its two PNGs (the manifest is gated, the pixels are not). Its two inputs that had no schema, the lidar footprint index and the PDAL statistics, are now parsed with strict schemas (scripts/lib/canopy-reads.mjs).',
    cite: c(`${SC}/build-canopy.mjs`, 'const pointsRead = parsePointCount('),
  },
  {
    rank: 3,
    text: "The five live feeds now share one rule for a record that fails its schema (gateRefusals): all refused is an error, some refused is an ok source with a count. The same `counts` fields now hold four meanings of a bad record (unreachable, withoutTemperature, expired, refused), and a refused record that stands for a station is also in unreachable. The parses stay soft-gates by this register's own rule, because a partial break still reads as an ok source.",
    cite: c(`${SD}/sources/common.ts`, 'export function gateRefusals('),
  },
  {
    rank: 4,
    text: 'The elevation grid (zoom, originPx, width, height) crosses at least ten seams: the page loaders, the bakes and the photo and canopy sidecars. It is now declared once for the page (GridSchema) and read through that declaration by the eight bakes (page-schemas.mjs). Two other declarations of the same shape remain: TerrainMeta in src/geo.ts (guarded by a compile-time equality) and ElevationGrid in the canopy manifest schema (not guarded).',
    cite: c(`${SS}/gridSchema.ts`, 'export const GridSchema = z.object({'),
  },
  {
    rank: 5,
    text: 'build-terrain.mjs now carries its @manipulation header (effect reduces) and reads only pinned tiles, so it replays like the other bakes. build-imagery and build-canopy still fetch live data with no pinned input, so they cannot be replayed from the repository alone, and the output gates they carry were not exercised by a run; the updater lists both as manual sources.',
    cite: c(`${SC}/build-terrain.mjs`, '// @manipulation build-terrain'),
  },
  {
    rank: 6,
    text: 'data/authored/areas-v1.geojson is no longer read by any script (only the schema and a unit test remain); which version the bake and the capture read is one constant in each script (AUTHORED_FILE, DISTRICT_FILE), and the generator reads both constants from the code each time it runs (see the authored-files family: at the last run both named the same file). The two constants are separate declarations of one choice.',
    cite: c(`${SC}/build-neighborhoods.mjs`, 'const AUTHORED_FILE ='),
  },
  {
    rank: 7,
    text: 'One boundary crossed exactly once could be internal: `src/data/index.ts` re-exports three functions as the data layer surface and main.ts also imports the outer-area loaders directly (CLAUDE.md says so). Nominated for the principal to rule; nothing was collapsed.',
    cite: c('src/main.ts', "import { loadOuterField, OUTER_GRID_POINTS } from './data/outerModel';"),
  },
  {
    rank: 8,
    text: 'Orphan check: every manipulation node has a downstream reader in the graph; the fixtures file has the test suite as its reader. The runtime page transforms (parsers in src/data/sources, merge.ts buildStations) are not graphed as manipulation nodes: they produce in-memory values that are never written down, so there is nothing to replay. Noted, not nominated.',
    cite: c(`${SD}/merge.ts`, 'export function buildStations('),
  },
  {
    rank: 9,
    text: 'scripts/lib/page-schemas.mjs now joins src/ and scripts/: the bakes run page code under plain Node through a resolve hook. That is one more place where a change in src/ (an import Node cannot load) can stop every bake at import time, with a plain error. test/bake-gate.test.ts loads it on every test run, so the break shows before a bake is needed.',
    cite: c(`${SL}/page-schemas.mjs`, 'registerHooks({'),
  },
  {
    rank: 10,
    text: "scripts/update.mjs (which the capture-lines.mjs wrapper runs) loads an optional progress helper from outside the repository, found through the operator's home folder, and runs without it when it is absent. It is executable code that no commit pins; it writes only a progress file and changes no captured byte. Nominated for the principal to rule on whether a public repository should carry that import.",
    cite: c(`${SC}/update.mjs`, 'async function loadProgress()'),
  },
];

// Handoffs owed to others.
export const NEEDS_FROM_OTHERS = [
  'package.json (a shared file this survey did not edit): add the script line `"check:contract-seams": "node scripts/build-contract-seams.mjs --check"` (exit 1 when docs/contract-seams.json or .html differs from what the current source produces), and optionally `"build:contract-seams": "node scripts/build-contract-seams.mjs"`. The repository owner decides whether pages.yml should run the check; the test test/contract-seams.test.ts already runs it inside `npm test`.',
  'A gate-writing task for the named seams that remain, in this order: an allow-list of tags for the Overpass bridges capture (hand-raw-bridges); a schema, or a loud failure, for the lidar footprint index and the PDAL statistics in build-canopy (cap-canopy); a schema for the stored temperature unit (cfg-unit). This survey wrote no gate. (The footprint index and the PDAL statistics of build-canopy were gated afterwards: scripts/lib/canopy-reads.mjs.)',
  'No ruling on schema quality is needed from this survey; it judged no schema.',
  'A coordinated re-bake: the committed bakes pin the sha256 of src/geo.ts, so the TerrainMeta interface (dup-terrain-meta) can be deleted only after the bakes are re-run. The canopy manifest schema could then take its grid shape from the page declaration (dup-grid-in-manifest).',
  'A real run of build-imagery and build-canopy, which download their input and were not run after their gates were added (build-terrain now reads pinned tiles and was re-run); until then those two gates are read from the code and exercised only by test/bake-gate.test.ts and test/canopy-reads.test.ts.',
  'Optional: replace the vendored scripts/vendor/d3-*.min.js with devDependencies (d3-array, d3-path, d3-shape, d3-sankey); the generator only needs them to lay out the drawing.',
];
