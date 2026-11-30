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
  commit: '2ddd572',
  date: '2026-11-30',
  generatedAt: '2026-11-30T00:00:00Z',
  workingTreeNote:
    'The survey describes commit 2ddd572 plus the uncommitted edits other agents had in the working tree on 2026-11-30 (a few source files were being edited, and data/authored/areas-v3.json was an untracked new file). Which authored version each script reads is taken from the code by the generator (see the authored-files family).',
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
  mod('n-tests', 'test/ (Vitest, run by pages.yml before every deploy)', 'CI and tests'),
  mod('n-check-inventory', 'scripts/check-inventory-change.mjs (not a manipulation: it writes nothing)', 'CI and tests'),

  file('f-inventory', 'src/data/inventory.json'),
  file('f-fixtures', 'test/fixtures/*.json'),
  file('f-raw-hoods', 'data/raw/neighborhoods.geojson + neighborhoods-inputs.json'),
  file('f-raw-areas', 'data/raw/areas-*.json|geojson + areas-inputs.json'),
  file('f-raw-lines', 'data/raw/lines-*.json|geojson + lines-inputs.json'),
  file('f-raw-buildings', 'data/cache/buildings-overture.ndjson (not committed) + data/raw/buildings-inputs.json'),
  file('f-raw-airports', 'data/raw/airports-osm.json + airports-inputs.json'),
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
      'Not kept. The file carries `capturedOn` and its bounds, but no input hash, code hash or output hash; the input is a live service. The weekly workflow (.github/workflows/inventory.yml) re-captures and diffs.',
  }),
  man('m-capture-fixtures', 'scripts/capture-fixtures.mjs', '// @manipulation capture-fixtures', 'scripts/capture-*', {
    inSchema: 'none (a response is trimmed with an allow-list `pick`; only InventorySchema is parsed, for the inventory)',
    outSchema: 'none (trimmed fixtures are read by the tests through the same parsers as the live code)',
    effect: 'reduces',
    captureFetch: true,
    replayKept: 'Not kept. test/fixtures/manifest.json carries the capture date; there is no input hash, code hash or output hash.',
  }),
  man('m-capture-neighborhoods', 'scripts/capture-neighborhoods.mjs', '// @manipulation capture-neighborhoods', 'scripts/capture-*', {
    inSchema: 'NeighborhoodCollection (strict properties; scripts/lib/geojson.mjs)',
    outSchema: 'NeighborhoodCollection (the parsed bytes are written unchanged)',
    effect: 'preserves',
    captureFetch: true,
    replayKept: 'data/raw/neighborhoods-inputs.json records url, date, bytes, sha256 of the pinned file. No code hash. comparePinned (scripts/lib/capture.mjs) stops a changed answer.',
  }),
  man('m-capture-areas', 'scripts/capture-areas.mjs', '// @manipulation capture-areas', 'scripts/capture-*', {
    inSchema: 'parseTigerAreas, parseSuperiorNeighborhoods, parseOverpassAirport, parseOverpassStreets, parseDistrictDefinition (scripts/lib/areas.mjs, districts.mjs; strict)',
    outSchema: 'AirportFile, StreetFile (strict, read back after reduction); TIGERweb and Superior files are the parsed bytes unchanged',
    effect: 'reduces',
    effectDeclared: 'preserves for the TIGERweb and Superior files; reduces for the airport and street files (header, scripts/capture-areas.mjs:11-13)',
    captureFetch: true,
    replayKept: 'data/raw/areas-inputs.json records url or query, date, bytes, sha256 per file. No code hash. comparePinned stops a changed answer.',
  }),
  man('m-capture-lines', 'scripts/capture-lines.mjs', '// @manipulation capture-lines', 'scripts/capture-*', {
    inSchema: 'TigerCollection, OverpassAnswer (scripts/lib/geojson.mjs; NOT strict), StreetCollection (scripts/lib/lines.mjs; strict)',
    outSchema: 'the same schemas applied to bytes written unchanged',
    effect: 'preserves',
    captureFetch: true,
    replayKept: 'data/raw/lines-inputs.json records url or query, date, bytes, sha256 per file. No code hash. comparePinned stops a changed answer.',
  }),
  man('m-capture-buildings', 'scripts/capture-buildings.mjs', '// @manipulation capture-buildings', 'scripts/capture-*', {
    inSchema: 'BuildingRowSchema (strict; scripts/lib/buildings.mjs)',
    outSchema: 'BuildingRowSchema per line (rows are written as returned)',
    effect: 'preserves',
    captureFetch: true,
    replayKept: 'data/raw/buildings-inputs.json records the release, exact SQL, DuckDB version, row count, bytes, sha256. No code hash.',
  }),
  man('m-capture-airports', 'scripts/capture-airports.mjs', '// @manipulation capture-airports', 'scripts/capture-*', {
    inSchema: 'OverpassAnswer (scripts/lib/airports.mjs)',
    outSchema: 'AirportsPinnedSchema (strict; scripts/lib/airports.mjs)',
    effect: 'reduces',
    captureFetch: true,
    replayKept: 'data/raw/airports-inputs.json records query, server, date, bytes and sha256 of the answer and of the pinned file. No code hash.',
  }),
  man('m-build-terrain', 'scripts/build-terrain.mjs', 'DESPIKE (outer terrain only)', 'scripts/build-*', {
    inSchema: 'none (Terrarium tile PNGs are decoded and their size checked; there is no pinned input)',
    outSchema: 'TerrainJsonSchema, OuterTerrainJsonSchema (src/scene/terrain.ts); not applied at write',
    effect: 'reduces',
    effectDeclared: 'The script has no @manipulation header. Its prose says the despike step "REDUCES and CHANGES data" (scripts/build-terrain.mjs, the DESPIKE paragraph).',
    replayKept:
      'Partly. The sidecar records each source tile sha256 and `outputSha256` of the PNG. No code hash, no commit. The input is fetched live, so a replay needs the network.',
  }),
  man('m-build-imagery', 'scripts/build-imagery.mjs', '// @manipulation build-imagery', 'scripts/build-*', {
    inSchema: 'none (the JPEG header size is checked; there is no pinned input)',
    outSchema: 'PhotoJsonSchema (src/scene/photo.ts); not applied at write',
    effect: 'preserves',
    replayKept: 'The sidecar records the sha256 and byte count of the JPEG. No code hash. A changed answer stops the script (build-imagery.mjs STOP) unless --update.',
  }),
  man('m-build-canopy', 'scripts/build-canopy.mjs', '// @manipulation build-canopy', 'scripts/build-*', {
    inSchema: 'none (the PDAL raster header and byte count are checked; the footprint index is JSON.parse with a resource lookup)',
    outSchema: 'none (data/raw/canopy-inputs.json and the PNGs have no schema)',
    effect: 'reduces',
    replayKept: 'data/raw/canopy-inputs.json records sha256 and bytes per output and the footprint index sha256. No code hash found. A changed bake stops the script.',
  }),
  man('m-build-canopy-map', 'scripts/build-canopy-map.mjs', '// @manipulation build-canopy-map', 'scripts/build-*', {
    inSchema: 'none (sha256 and size checks against data/raw/canopy-inputs.json and the elevation sidecar)',
    outSchema: 'CanopyMapJsonSchema (src/scene/forest.ts); not applied at write',
    effect: 'reduces',
    replayKept: 'The sidecar carries `inputHash` and `codeSha256` (scripts/build-canopy-map.mjs) and the PNG sha256 and byte count. No commit.',
  }),
  man('m-build-neighborhoods', 'scripts/build-neighborhoods.mjs', '// @manipulation build-neighborhoods', 'scripts/build-*', {
    inSchema: 'NeighborhoodCollection, parseTigerAreas, parseSuperiorNeighborhoods, parseAirportFile, parseStreetFile, parseDistrictDefinition (all strict except the first two)',
    outSchema: 'NeighborhoodsJsonSchema (src/scene/neighborhoodData.ts); not applied at write',
    effect: 'reduces',
    replayKept: 'The output header lists each input file and sha256 and a `code` map of file sha256s (scripts/build-neighborhoods.mjs). No output hash inside the file; no commit.',
  }),
  man('m-build-lines', 'scripts/build-lines.mjs', '// @manipulation build-lines', 'scripts/build-*', {
    inSchema: 'TigerCollection, OverpassAnswer, StreetCollection (scripts/lib/geojson.mjs, lines.mjs)',
    outSchema: 'LinesJsonSchema (src/scene/lineData.ts); not applied at write',
    effect: 'reduces',
    replayKept: 'The output header lists each source rawSha256 and a `code` map of file sha256s (scripts/build-lines.mjs). No output hash inside the file; no commit.',
  }),
  man('m-build-buildings', 'scripts/build-buildings.mjs', '// @manipulation build-buildings', 'scripts/build-*', {
    inSchema: 'BuildingRowSchema (strict) per cached row; AirportsPinnedSchema (via parseAirportsPinned)',
    outSchema: 'BuildingsJsonSchema (src/scene/buildingData.ts) and the 8-byte record layout; not applied at write',
    effect: 'reduces',
    replayKept: 'The sidecar header carries `source.rawSha256`, `airportModels.rawSha256`, `bin.sha256` and a `code` map (scripts/build-buildings.mjs). No commit.',
  }),
  man('m-build-airports', 'scripts/build-airports.mjs', '// @manipulation build-airports', 'scripts/build-*', {
    inSchema: 'AirportsPinnedSchema (strict; via parseAirportsPinned)',
    outSchema: 'AirportsJsonSchema (src/scene/airportData.ts); not applied at write',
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
const LAND_PINS = 'a station pin on the canvas, the station table and detail text (DOM text), the sources panel counts';
const WARN_ONLY = 'one console.warn; the map keeps drawing without the layer and the reader sees nothing';

const gate = (state, status, o) => ({ state, status, ...o });

export const INSTANCES = [
  // ===== Seam 3: live feeds read by the page ===========================================================================
  {
    id: 'feed-nws-station', kind: '3-external-source-response', title: 'NWS latest observation, one request per inventory station',
    emitter: 'x-nws', consumer: 'p-data', em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'NwsObservationSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const NwsObservationSchema'),
      parse: c(`${SD}/sources/nws.ts`, 'NwsObservationSchema.safeParse(outcome.json)'),
      fail: c(`${SD}/sources/nws.ts`, 'firstProblem ??= describeError(parsed.error);'),
      cite: c(`${SD}/sources/nws.ts`, 'NwsObservationSchema.safeParse(outcome.json)'),
      note: 'A station whose body fails the parse is counted `unreachable` and skipped (the failure branch only counts). The source becomes status `error` only when no station answered (src/data/sources/nws.ts, the `answered === 0` branch). A partial break, such as a renamed field that fails 40 of 41 stations, still reads as an ok source.',
      escalation: c(`${SD}/sources/nws.ts`, "return errorReport('nws', now, firstProblem"),
    }),
    failure: FEED_FAIL, lands: LAND_PINS,
  },
  {
    id: 'feed-nws-wind', kind: '3-external-source-response', title: 'NWS observation wind (parsed apart from the temperature)',
    emitter: 'x-nws', consumer: 'p-data', em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'NwsWindSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const NwsWindSchema'),
      parse: c(`${SD}/sources/nws.ts`, 'NwsWindSchema.safeParse(json)'),
      fail: c(`${SD}/sources/nws.ts`, 'windCounts.badSpeed += 1;'),
      cite: c(`${SD}/sources/nws.ts`, 'NwsWindSchema.safeParse(json)'),
      note: 'Deliberate: a bad wind must never sink the temperature (schemas.ts says so). The failure is counted in windCounts.badSpeed and shown by the sources panel (src/ui/sources.ts windCountsSentence). It never raises an error.',
    }),
    failure: 'The wind sock for that station is not drawn; the count of bad winds rises in the sources panel.', lands: 'a wind sock on the canvas and the wind line in the sources panel',
  },
  {
    id: 'feed-iem-envelope', kind: '3-external-source-response', title: 'IEM `currents` envelope',
    emitter: 'x-iem', consumer: 'p-data', em: EXT,
    co: gate('covered', 'gated', {
      schema: 'IemCurrentsSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const IemCurrentsSchema'),
      parse: c(`${SD}/sources/iem.ts`, 'IemCurrentsSchema.safeParse(json)'),
      fail: c(`${SD}/sources/iem.ts`, "if (!envelope.success) return errorReport('iem'"),
      cite: c(`${SD}/sources/iem.ts`, 'IemCurrentsSchema.safeParse(json)'),
      note: 'A response that is not a `data` list returns a report with status `error` (browser form of a gate: the feed is dropped and the reason is shown).',
    }),
    failure: FEED_FAIL, lands: LAND_PINS,
  },
  {
    id: 'feed-iem-row', kind: '3-external-source-response', title: 'IEM `currents` row, one per station',
    emitter: 'x-iem', consumer: 'p-data', em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'IemRowSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const IemRowSchema'),
      parse: c(`${SD}/sources/iem.ts`, 'IemRowSchema.safeParse(raw)'),
      fail: c(`${SD}/sources/iem.ts`, 'badRows += 1;'),
      cite: c(`${SD}/sources/iem.ts`, 'IemRowSchema.safeParse(raw)'),
      note: 'A bad row is counted and skipped. The source is an error only when no inventory station answered, and the message then names the first shape problem (src/data/sources/iem.ts, the `answered.size === 0` branch). A partial break is counted as stations `unreachable`.',
      escalation: c(`${SD}/sources/iem.ts`, "return errorReport('iem', now, why, inventory.length);"),
    }),
    failure: FEED_FAIL, lands: LAND_PINS,
  },
  {
    id: 'feed-iem-wind', kind: '3-external-source-response', title: 'IEM row wind columns',
    emitter: 'x-iem', consumer: 'p-data', em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'IemWindSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const IemWindSchema'),
      parse: c(`${SD}/sources/iem.ts`, 'IemWindSchema.safeParse(raw)'),
      fail: c(`${SD}/sources/iem.ts`, 'windCounts.badSpeed += 1;'),
      cite: c(`${SD}/sources/iem.ts`, 'IemWindSchema.safeParse(raw)'),
      note: 'Deliberate and counted, as for NWS wind.',
    }),
    failure: 'No wind sock for that station; windCounts.badSpeed rises.', lands: 'a wind sock on the canvas',
  },
  ...['in', 'out'].flatMap((box) => {
    const outer = box === 'out';
    const url = outer ? 'ambientUrl(OUTER_BOUNDS)' : 'ambientUrl()';
    const label = outer ? 'outer box' : 'inner box';
    const crossing = outer ? c(`${SD}/sources/ambient.ts`, 'return parseAmbientOuter(await fetchJson(ambientUrl(OUTER_BOUNDS)), now);') : c(`${SD}/sources/ambient.ts`, 'return parseAmbient(await fetchJson(ambientUrl()), now);');
    void url;
    return [
      {
        id: `feed-ambient-${box}-envelope`, kind: '3-external-source-response', title: `Ambient Weather devices envelope (${label})`,
        emitter: 'x-ambient', consumer: 'p-data', em: EXT,
        co: gate('covered', 'gated', {
          schema: 'AmbientResponseSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const AmbientResponseSchema'),
          parse: c(`${SD}/sources/ambient.ts`, 'AmbientResponseSchema.safeParse(json)'),
          fail: c(`${SD}/sources/ambient.ts`, "if (!envelope.success) return errorReport('ambient'"),
          cite: crossing,
          note: `The ${label} request runs the same parseAmbient. A response that is not a \`data\` list returns a report with status \`error\`.${outer ? ' A failed outer report is dropped and the inner map never depends on it (src/data/snapshot.ts combineAmbient).' : ''}`,
        }),
        failure: FEED_FAIL, lands: LAND_PINS,
      },
      {
        id: `feed-ambient-${box}-device`, kind: '3-external-source-response', title: `Ambient Weather device (${label})`,
        emitter: 'x-ambient', consumer: 'p-data', em: EXT,
        co: gate('not covered', 'soft-gate', {
          schema: 'AmbientDeviceSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const AmbientDeviceSchema'),
          parse: c(`${SD}/sources/ambient.ts`, 'AmbientDeviceSchema.safeParse(raw)'),
          fail: c(`${SD}/sources/ambient.ts`, 'counts.unreachable += 1;'),
          cite: crossing,
          note: 'A device of the wrong shape is counted unreachable and skipped. There is no escalation: if every device fails, parseAmbient still returns okReport with zero readings (src/data/sources/ambient.ts, the final `return okReport`). That is the "zero from a broken instrument" shape. The allow-list parse also strips the MAC and street address, which is the privacy gate.',
        }),
        failure: 'Citizen stations vanish from the map and the table; the sources panel shows them as unreachable, status stays ok.', lands: LAND_PINS,
      },
      {
        id: `feed-ambient-${box}-wind`, kind: '3-external-source-response', title: `Ambient Weather device wind (${label})`,
        emitter: 'x-ambient', consumer: 'p-data', em: EXT,
        co: gate('not covered', 'soft-gate', {
          schema: 'AmbientWindSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const AmbientWindSchema'),
          parse: c(`${SD}/sources/ambient.ts`, 'AmbientWindSchema.safeParse(raw)'),
          fail: c(`${SD}/sources/ambient.ts`, 'windCounts.badSpeed += 1;'),
          cite: crossing,
          note: 'Deliberate and counted, as for NWS wind.',
        }),
        failure: 'No wind sock for that device; windCounts.badSpeed rises.', lands: 'a wind sock on the canvas',
      },
    ];
  }),
  {
    id: 'feed-coops-product', kind: '3-external-source-response', title: 'NOAA CO-OPS air and water temperature (data or error envelope)',
    emitter: 'x-coops', consumer: 'p-data', em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'CoopsResponseSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const CoopsResponseSchema'),
      parse: c(`${SD}/sources/coops.ts`, 'CoopsResponseSchema.safeParse(outcome.json)'),
      fail: c(`${SD}/sources/coops.ts`, 'firstFailure ??= describeError(parsed.error);'),
      cite: c(`${SD}/sources/coops.ts`, 'CoopsResponseSchema.safeParse(outcome.json)'),
      note: 'A product that fails the parse records the first failure and moves on. The source is an error only when no product answered (src/data/sources/coops.ts, `!anyAnswered`). One gauge today, so a partial break is a break of one of two products.',
      escalation: c(`${SD}/sources/coops.ts`, "return errorReport('coops', now, firstFailure"),
    }),
    failure: FEED_FAIL, lands: 'the harbor gauge pin, station table and detail text',
  },
  {
    id: 'feed-coops-wind', kind: '3-external-source-response', title: 'NOAA CO-OPS wind product',
    emitter: 'x-coops', consumer: 'p-data', em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'CoopsWindResponseSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const CoopsWindResponseSchema'),
      parse: c(`${SD}/sources/coops.ts`, 'CoopsWindResponseSchema.safeParse(outcome.json)'),
      fail: c(`${SD}/sources/coops.ts`, 'windCounts.badSpeed += 1;'),
      cite: c(`${SD}/sources/coops.ts`, 'CoopsWindResponseSchema.safeParse(outcome.json)'),
      note: 'Deliberate and counted: a wind probe never makes the source fail (src/data/sources/coops.ts parseCoops comment).',
    }),
    failure: 'No wind sock for the gauge; windCounts rises.', lands: 'a wind sock on the canvas',
  },
  {
    id: 'feed-usgs-envelope', kind: '3-external-source-response', title: 'USGS instantaneous-values envelope',
    emitter: 'x-usgs', consumer: 'p-data', em: EXT,
    co: gate('covered', 'gated', {
      schema: 'UsgsResponseSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const UsgsResponseSchema'),
      parse: c(`${SD}/sources/usgs.ts`, 'UsgsResponseSchema.safeParse(json)'),
      fail: c(`${SD}/sources/usgs.ts`, "if (!envelope.success) return errorReport('usgs'"),
      cite: c(`${SD}/sources/usgs.ts`, 'UsgsResponseSchema.safeParse(json)'),
      note: 'A response that is not WaterML-JSON returns a report with status `error`. An empty `timeSeries` is accepted as "no active gauges" (src/data/sources/usgs.ts comment).',
    }),
    failure: FEED_FAIL, lands: LAND_PINS,
  },
  {
    id: 'feed-usgs-series', kind: '3-external-source-response', title: 'USGS time series, one per site and parameter',
    emitter: 'x-usgs', consumer: 'p-data', em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'UsgsTimeSeriesSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const UsgsTimeSeriesSchema'),
      parse: c(`${SD}/sources/usgs.ts`, 'UsgsTimeSeriesSchema.safeParse(raw)'),
      fail: c(`${SD}/sources/usgs.ts`, 'counts.unreachable += 1;'),
      cite: c(`${SD}/sources/usgs.ts`, 'UsgsTimeSeriesSchema.safeParse(raw)'),
      note: 'A series of the wrong shape is counted unreachable and skipped. There is no escalation: if every series fails, parseUsgs returns okReport with zero readings, and `stationsInArea` (set from the sites that parsed) stays at 0, so the counts do not show the break.',
    }),
    failure: 'Water and air gauges vanish; the sources panel may show nothing wrong because the failed series are not counted as stations.', lands: LAND_PINS,
  },
  {
    id: 'feed-openmeteo-grid', kind: '3-external-source-response', title: 'Open-Meteo model grid (143 points: temperature and wind)',
    emitter: 'x-openmeteo', consumer: 'p-data', em: EXT,
    co: gate('covered', 'gated', {
      schema: 'OpenMeteoGridSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const OpenMeteoGridSchema'),
      parse: c(`${SD}/openMeteo.ts`, 'OpenMeteoGridSchema.parse(json)'),
      fail: c('src/main.ts', "if (!store.get().field) store.set({ fieldStatus: 'error', fieldError: errorText(err) });"),
      cite: c(`${SD}/openMeteo.ts`, 'return parseModelField(await fetchJson(modelFieldUrl()), now);'),
      note: 'The parse throws (loadModelField rethrows with a plain sentence); main.ts turns it into fieldStatus `error` with the sentence when no earlier field exists. With an earlier field the old one stays on screen with its own valid time, which is the stated design. Wind is parsed inside the same schema with `.catch(null)` (schemas.ts modelWindNumber), a deliberate soft path: a bad wind never rejects the temperature, and one bad cell makes the whole wind grid null (src/data/openMeteo.ts windGrid).',
    }),
    failure: 'The Model layer shows an error sentence (or keeps the older field with its own time). Everything else is unaffected. The values are labelled model estimates.', lands: 'the model temperature field texture on the canvas and the Model legend text',
  },
  {
    id: 'feed-openmeteo-point', kind: '3-external-source-response', title: 'Open-Meteo point estimate (a clicked point)',
    emitter: 'x-openmeteo', consumer: 'p-data', em: EXT,
    co: gate('covered', 'gated', {
      schema: 'OpenMeteoPointSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const OpenMeteoPointSchema'),
      parse: c(`${SD}/openMeteo.ts`, 'OpenMeteoPointSchema.parse(json)'),
      fail: c('src/ui/detail.ts', ".catch((err: unknown) => ({ key, status: 'error'"),
      cite: c(`${SD}/openMeteo.ts`, 'return parsePointEstimate(await fetchJson(pointEstimateUrl(lat, lon)), lat, lon);'),
      note: 'The parse throws; the detail panel shows the error message for that point.',
    }),
    failure: 'The detail card for the clicked point shows an error sentence instead of a model estimate.', lands: 'DOM text in the detail panel',
  },
  {
    id: 'feed-openmeteo-outer', kind: '3-external-source-response', title: 'Open-Meteo outer model grid (289 points)',
    emitter: 'x-openmeteo', consumer: 'p-data', em: EXT,
    co: gate('covered', 'gated', {
      schema: 'OpenMeteoOuterGridSchema', schemaCite: c(`${SD}/schemas.ts`, 'export const OpenMeteoOuterGridSchema'),
      parse: c(`${SD}/outerModel.ts`, 'OpenMeteoOuterGridSchema.parse(json)'),
      fail: c('src/main.ts', "if (!store.get().outerField) store.set({ outerFieldStatus: 'error', outerFieldError: errorText(err) });"),
      cite: c(`${SD}/outerModel.ts`, 'return parseOuterField(await fetchJson(outerFieldUrl()), now);'),
      note: 'The parse throws; main.ts sets outerFieldStatus `error` when no earlier grid exists and retries after a short delay. An earlier grid stays.',
    }),
    failure: 'The continuous temperature field under the area fills is not drawn; the status line says why.', lands: 'the continuous temperature field texture on the canvas',
  },

  // ===== Seam 1: artifacts the page loads ==================================================================================
  {
    id: 'art-inventory', kind: '1-artifact-contract', title: 'src/data/inventory.json (dated station capture driving the live requests)',
    emitter: 'm-capture-inventory', carrier: 'f-inventory', consumer: 'p-data',
    em: gate('covered', 'gated', {
      schema: 'InventorySchema', schemaCite: c(`${SD}/schemas.ts`, 'export const InventorySchema'),
      parse: c(`${SC}/capture-inventory.mjs`, 'const inventory = InventorySchema.parse({'),
      fail: c(`${SC}/capture-inventory.mjs`, 'const inventory = InventorySchema.parse({'),
      cite: c(`${SC}/capture-inventory.mjs`, 'writeFileSync(OUT,'),
      note: 'The inventory is parsed with the page schema before it is written; a parse failure is an uncaught throw (non-zero exit) and the weekly workflow fails the job, so nothing is committed (inventory.yml comment "A network or schema failure fails the job"). The empty-inventory refusal is a second throw.',
    }),
    co: gate('covered', 'gated', {
      schema: 'InventorySchema', schemaCite: c(`${SD}/schemas.ts`, 'export const InventorySchema'),
      parse: c(`${SD}/stationInventory.ts`, 'parsed ??= InventorySchema.parse(raw);'),
      fail: c(`${SD}/sources/nws.ts`, "return failureReport('nws', now, e);"),
      cite: c(`${SD}/stationInventory.ts`, "import raw from './inventory.json';"),
      note: 'Parsed once on first use inside fetchNws/fetchIem; a bad file throws into their catch and becomes a status `error` report instead of a crash at import time (stationInventory.ts header comment). CI backstop: test/data/inventory.test.ts parses the committed file.',
      ci: c('test/data/inventory.test.ts', 'InventorySchema.safeParse(raw).success'),
    }),
    failure: 'NWS and IEM both report status `error`; the other three feeds still draw.', lands: 'which stations are asked for (a request list: the network), then pins on the canvas',
  },
  {
    id: 'art-terrain', kind: '1-artifact-contract', title: 'public/terrain/duluth.json + duluth.png (inner elevation grid)',
    emitter: 'm-build-terrain', carrier: 'f-terrain', consumer: 'p-scene',
    em: gate('not covered', 'gap', {
      schema: 'TerrainJsonSchema', schemaCite: c(`${SS}/terrain.ts`, 'export const TerrainJsonSchema'),
      cite: c(`${SC}/build-terrain.mjs`, "writeFileSync(join(outDir, 'duluth.json')"),
      note: 'scripts/build-terrain.mjs writes the sidecar and PNG with no parse against the page schema. CI backstop: test/ui/outer.test.ts parses the committed sidecar with TerrainJsonSchema before every deploy.',
      ci: c('test/ui/outer.test.ts', 'TerrainJsonSchema.parse(innerJson)'),
    }),
    co: gate('covered', 'gated', {
      schema: 'TerrainJsonSchema', schemaCite: c(`${SS}/terrain.ts`, 'export const TerrainJsonSchema'),
      parse: c(`${SS}/terrain.ts`, 'const parsed = schema.safeParse(await metaRes.json());'),
      fail: c('src/main.ts', 'showFallback(`The terrain map could not be loaded'),
      cite: c(`${SS}/terrain.ts`, 'const metaRes = await fetch(assetUrl(`terrain/${name}.json`));'),
      note: 'A bad sidecar throws; main.ts shows the fallback message and the readings table. The PNG is checked for size only (terrain.ts "terrain image is"); its pixel values and the sidecar `outputSha256` are not checked at load.',
    }),
    failure: 'No 3D map; the page shows a fallback message and the readings table.', lands: 'the terrain mesh on the canvas (every height on the map)',
  },
  {
    id: 'art-terrain-outer', kind: '1-artifact-contract', title: 'public/terrain/duluth-outer.json + .png (outer disc grid)',
    emitter: 'm-build-terrain', carrier: 'f-terrain', consumer: 'p-scene',
    em: gate('not covered', 'gap', {
      schema: 'OuterTerrainJsonSchema', schemaCite: c(`${SS}/terrain.ts`, 'export const OuterTerrainJsonSchema'),
      cite: c(`${SC}/build-terrain.mjs`, "writeFileSync(join(outDir, 'duluth-outer.json')"),
      note: 'No parse at write. CI backstop: test/ui/outer.test.ts parses the committed outer sidecar.',
      ci: c('test/ui/outer.test.ts', 'OuterTerrainJsonSchema.parse(outerJson)'),
    }),
    co: gate('not covered', 'soft-gate', {
      schema: 'OuterTerrainJsonSchema', schemaCite: c(`${SS}/terrain.ts`, 'export const OuterTerrainJsonSchema'),
      parse: c(`${SS}/outer.ts`, "const grid = await loadBakedGrid('duluth-outer', OuterTerrainJsonSchema);"),
      fail: c('src/main.ts', 'The outer terrain could not be added'),
      cite: c(`${SS}/outer.ts`, "const grid = await loadBakedGrid('duluth-outer', OuterTerrainJsonSchema);"),
      note: 'The failure ends in one console.warn and the veil is released; no switch, status line or message tells the reader the outer disc is missing.',
    }),
    failure: WARN_ONLY, lands: 'the outer terrain mesh on the canvas and the station heights beyond the inner map',
  },
  {
    id: 'art-photo-inner', kind: '1-artifact-contract', title: 'public/terrain/duluth-photo.json + .jpg (aerial photo, inner)',
    emitter: 'm-build-imagery', carrier: 'f-photo', consumer: 'p-scene',
    em: gate('not covered', 'gap', {
      schema: 'PhotoJsonSchema', schemaCite: c(`${SS}/photo.ts`, 'export const PhotoJsonSchema'),
      cite: c(`${SC}/build-imagery.mjs`, 'writeFileSync(p.jsonPath, JSON.stringify(meta, null, 2)'),
      note: 'No parse of the sidecar at write; the JPEG header size is checked (build-imagery.mjs "the JPEG is"). CI backstop: test/ui/photo.test.ts parses the committed sidecars.',
      ci: c('test/ui/photo.test.ts', "PhotoJsonSchema.parse(baked('duluth-photo'))"),
    }),
    co: gate('not covered', 'soft-gate', {
      schema: 'PhotoJsonSchema', schemaCite: c(`${SS}/photo.ts`, 'export const PhotoJsonSchema'),
      parse: c(`${SS}/photo.ts`, 'PhotoJsonSchema.safeParse(await metaRes.json())'),
      fail: c('src/main.ts', 'The aerial photo could not be added'),
      cite: c(`${SS}/photo.ts`, 'const metaRes = await fetch(assetUrl(`terrain/${name}.json`));'),
      note: 'photo.ts says "A photo that cannot be used is never an error for the page": one console.warn and plain colours. The JPEG is checked for size, and the sidecar `sha256` is not compared with the bytes.',
    }),
    failure: WARN_ONLY, lands: 'the aerial photo texture on the ground (canvas)',
  },
  {
    id: 'art-photo-outer', kind: '1-artifact-contract', title: 'public/terrain/duluth-outer-photo.json + .jpg (aerial photo, outer)',
    emitter: 'm-build-imagery', carrier: 'f-photo', consumer: 'p-scene',
    em: gate('not covered', 'gap', {
      schema: 'PhotoJsonSchema', schemaCite: c(`${SS}/photo.ts`, 'export const PhotoJsonSchema'),
      cite: c(`${SC}/build-imagery.mjs`, 'writeFileSync(p.jpgPath, p.bytes);'),
      note: 'As the inner photo. CI backstop: test/ui/photo.test.ts.',
      ci: c('test/ui/photo.test.ts', "PhotoJsonSchema.parse(baked('duluth-outer-photo'))"),
    }),
    co: gate('not covered', 'soft-gate', {
      schema: 'PhotoJsonSchema', schemaCite: c(`${SS}/photo.ts`, 'export const PhotoJsonSchema'),
      parse: c(`${SS}/photo.ts`, 'PhotoJsonSchema.safeParse(await metaRes.json())'),
      fail: c('src/main.ts', 'The outer aerial photo could not be added'),
      cite: c('src/main.ts', "const photo = await loadPhoto('duluth-outer-photo', outer.meta);"),
      note: 'One console.warn, the outer terrain keeps plain colours.',
    }),
    failure: WARN_ONLY, lands: 'the outer photo texture (canvas)',
  },
  ...[['inner', 'duluth-canopy', 'f-canopy-map'], ['outer', 'duluth-outer-canopy', 'f-canopy-map']].map(([which, name, carrier]) => ({
    id: `art-canopy-${which}`, kind: '1-artifact-contract', title: `public/terrain/${name}.json + .png (canopy map, ${which})`,
    emitter: 'm-build-canopy-map', carrier, consumer: 'p-scene',
    em: gate('not covered', 'gap', {
      schema: 'CanopyMapJsonSchema', schemaCite: c(`${SS}/forest.ts`, 'export const CanopyMapJsonSchema'),
      cite: c(`${SC}/build-canopy-map.mjs`, 'writeFileSync(jsonPath, json);'),
      note: 'The bake checks its pinned inputs by sha256 and its output by byte budget; it does not parse its sidecar with the page schema. CI backstop: test/canopy-map-asset.test.ts.',
      ci: c('test/canopy-map-asset.test.ts', 'CanopyMapJsonSchema.parse('),
    }),
    co: gate('covered', 'gated', {
      schema: 'CanopyMapJsonSchema', schemaCite: c(`${SS}/forest.ts`, 'export const CanopyMapJsonSchema'),
      parse: c(`${SS}/forest.ts`, 'CanopyMapJsonSchema.safeParse(await res.json())'),
      fail: c('src/main.ts', "store.set({ forest: { status: 'failed', reason: errorText(err) } });"),
      cite: c(`${SS}/forest.ts`, 'const res = await fetch(assetUrl(`terrain/${name}.json`), { cache: \'no-cache\' });'),
      note: 'A bad sidecar throws; main.ts sets the forest status `failed` with the reason (the tree-status line shows it) and the map draws without forest and trees. The PNG size is checked against the sidecar (forest.ts "is ${img?.width}"); its pixels are not.',
    }),
    failure: 'No forest texture and no tree sprites; the status line names the reason.', lands: 'the forest colour and tree sprites on the canvas',
  })),
  {
    id: 'art-neighborhoods', kind: '1-artifact-contract', title: 'public/terrain/duluth-neighborhoods.json (areas in inner-grid pixels)',
    emitter: 'm-build-neighborhoods', carrier: 'f-hoods', consumer: 'p-scene',
    em: gate('not covered', 'gap', {
      schema: 'NeighborhoodsJsonSchema', schemaCite: c(`${SS}/neighborhoodData.ts`, 'export const NeighborhoodsJsonSchema'),
      cite: c(`${SC}/build-neighborhoods.mjs`, "writeFileSync(here('public/terrain/duluth-neighborhoods.json'), bytes);"),
      note: 'The bake throws on its own invariants (duplicate ids, a crossing outline, an anchor outside its polygon) but does not run the page schema on its output. CI backstop: test/neighborhoods-asset.test.ts and test/districts-asset.test.ts.',
      ci: c('test/neighborhoods-asset.test.ts', 'NeighborhoodsJsonSchema.parse('),
    }),
    co: gate('covered', 'gated', {
      schema: 'NeighborhoodsJsonSchema', schemaCite: c(`${SS}/neighborhoodData.ts`, 'export const NeighborhoodsJsonSchema'),
      parse: c(`${SS}/neighborhoodData.ts`, 'NeighborhoodsJsonSchema.safeParse(await res.json())'),
      fail: c('src/main.ts', "controls.failLayer('hoods', errorText(err));"),
      cite: c(`${SS}/neighborhoodData.ts`, "const res = await fetch(assetUrl('terrain/duluth-neighborhoods.json')"),
      note: 'A bad file throws; main.ts sets hoodsStatus `failed`, turns the Neighborhoods switch off with the reason (src/ui/controls.ts failLayer) and the table says the outlines did not load (src/ui/hoodsTable.ts).',
    }),
    failure: 'The Neighborhoods switch is disabled with the reason; no area fills, flags or area table.', lands: 'area fills, flags and the area table (canvas and DOM text)',
  },
  {
    id: 'art-lines', kind: '1-artifact-contract', title: 'public/terrain/duluth-lines.json (roads, rail, bridges)',
    emitter: 'm-build-lines', carrier: 'f-lines', consumer: 'p-scene',
    em: gate('not covered', 'gap', {
      schema: 'LinesJsonSchema', schemaCite: c(`${SS}/lineData.ts`, 'export const LinesJsonSchema'),
      cite: c(`${SC}/build-lines.mjs`, "writeFileSync(here('public/terrain/duluth-lines.json'), used.bytes);"),
      note: 'No parse at write. CI backstop: test/lines-asset.test.ts.',
      ci: c('test/lines-asset.test.ts', 'LinesJsonSchema.parse('),
    }),
    co: gate('covered', 'gated', {
      schema: 'LinesJsonSchema', schemaCite: c(`${SS}/lineData.ts`, 'export const LinesJsonSchema'),
      parse: c(`${SS}/lineData.ts`, 'LinesJsonSchema.safeParse(await res.json())'),
      fail: c('src/main.ts', 'linesFailed(errorText(err));'),
      cite: c(`${SS}/lineData.ts`, "const res = await fetch(assetUrl('terrain/duluth-lines.json')"),
      note: 'A bad file throws; main.ts sets linesStatus `failed` and turns the Roads switch off with the reason.',
    }),
    failure: 'The Roads switch is disabled with the reason; no roads, rail or bridges.', lands: 'road and rail ribbons on the canvas',
  },
  {
    id: 'art-buildings', kind: '1-artifact-contract', title: 'public/terrain/duluth-buildings.json + .bin (8-byte building records)',
    emitter: 'm-build-buildings', carrier: 'f-buildings', consumer: 'p-scene',
    em: gate('not covered', 'gap', {
      schema: 'BuildingsJsonSchema', schemaCite: c(`${SS}/buildingData.ts`, 'export const BuildingsJsonSchema'),
      cite: c(`${SC}/build-buildings.mjs`, "writeFileSync(here('public/terrain/duluth-buildings.json'), jsonBytes);"),
      note: 'No parse of the sidecar at write; the record layout is written by the bake itself. CI backstop: test/buildings-asset.test.ts.',
      ci: c('test/buildings-asset.test.ts', 'BuildingsJsonSchema.parse(rawHeader)'),
    }),
    co: gate('covered', 'gated', {
      schema: 'BuildingsJsonSchema', schemaCite: c(`${SS}/buildingData.ts`, 'export const BuildingsJsonSchema'),
      parse: c(`${SS}/buildingData.ts`, 'BuildingsJsonSchema.safeParse(await metaRes.json())'),
      fail: c('src/main.ts', 'buildingsFailed(errorText(err));'),
      cite: c(`${SS}/buildingData.ts`, "const metaRes = await fetch(assetUrl('terrain/duluth-buildings.json')"),
      note: 'A bad sidecar, or a record file whose length disagrees with the sidecar (buildingData.ts decodeBuildings and fetchBuildingRecords), throws; main.ts turns the Buildings switch off with the reason. The record values are not range-checked and the sidecar `bin.sha256` is used only as a cache-busting URL suffix.',
    }),
    failure: 'The Buildings switch is disabled with the reason; no buildings.', lands: 'instanced building boxes on the canvas',
  },
  {
    id: 'art-airports', kind: '1-artifact-contract', title: 'public/terrain/duluth-airports.json (runways, taxiways, aprons, modelled buildings)',
    emitter: 'm-build-airports', carrier: 'f-airports', consumer: 'p-scene',
    em: gate('not covered', 'gap', {
      schema: 'AirportsJsonSchema', schemaCite: c(`${SS}/airportData.ts`, 'export const AirportsJsonSchema'),
      cite: c(`${SC}/build-airports.mjs`, "writeFileSync(here('public/terrain/duluth-airports.json'), bytes);"),
      note: 'No parse at write. CI backstop: test/airports-asset.test.ts.',
      ci: c('test/airports-asset.test.ts', 'AirportsJsonSchema.parse('),
    }),
    co: gate('not covered', 'soft-gate', {
      schema: 'AirportsJsonSchema', schemaCite: c(`${SS}/airportData.ts`, 'export const AirportsJsonSchema'),
      parse: c(`${SS}/airportData.ts`, 'AirportsJsonSchema.safeParse(await res.json())'),
      fail: c('src/main.ts', 'The airports could not be added'),
      cite: c(`${SS}/airportData.ts`, "const res = await fetch(assetUrl('terrain/duluth-airports.json')"),
      note: 'The failure sets `airportStatus` to `failed` and warns once. A search for readers of `airportStatus` outside main.ts and state.ts found none (see nullSearches), so no switch, legend line or message shows it.',
    }),
    failure: WARN_ONLY, lands: 'runways and airport buildings on the canvas',
  },

  // ===== Seam 7: inter-tool file handoffs ================================================================================
  {
    id: 'hand-raw-hoods', kind: '7-inter-tool-file-handoff', title: 'capture-neighborhoods to build-neighborhoods (data/raw/neighborhoods.geojson)',
    emitter: 'm-capture-neighborhoods', carrier: 'f-raw-hoods', consumer: 'm-build-neighborhoods',
    em: gate('covered', 'gated', {
      schema: 'NeighborhoodCollection', schemaCite: c(`${SL}/geojson.mjs`, 'const NeighborhoodCollection = z.object({'),
      parse: c(`${SC}/capture-neighborhoods.mjs`, 'const parsed = parseNeighborhoodsGeoJson(bytes.toString'),
      fail: c(`${SL}/geojson.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      cite: c(`${SC}/capture-neighborhoods.mjs`, 'writeFileSync(rawPath, bytes);'),
      note: 'The bytes written are the bytes parsed, and the property schema is strict (geojson.mjs "Strict on purpose"), so an unexpected attribute (an editor account or email) fails the capture with an uncaught throw before anything is written.',
    }),
    co: gate('covered', 'gated', {
      schema: 'NeighborhoodCollection', schemaCite: c(`${SL}/geojson.mjs`, 'const NeighborhoodCollection = z.object({'),
      parse: c(`${SC}/build-neighborhoods.mjs`, 'const collection = parseNeighborhoodsGeoJson(pinned('),
      fail: c(`${SL}/geojson.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      cite: c(`${SC}/build-neighborhoods.mjs`, "pinned('data/raw/neighborhoods.geojson', manifest)"),
      note: 'sha256 and byte count are checked against the manifest first (STOP and process.exit(1)), then the file is parsed (a throw).',
    }),
    failure: 'The bake stops with a plain message and writes nothing.', lands: 'public/terrain/duluth-neighborhoods.json (a committed file, then the deployed page)',
  },
  {
    id: 'hand-raw-areas', kind: '7-inter-tool-file-handoff', title: 'capture-areas to build-neighborhoods (data/raw/areas-*)',
    emitter: 'm-capture-areas', carrier: 'f-raw-areas', consumer: 'm-build-neighborhoods',
    em: gate('covered', 'gated', {
      schema: 'AirportFile, StreetFile, TIGER areas and Superior schemas (strict)', schemaCite: c(`${SL}/areas.mjs`, 'const AirportFile = z.strictObject({'),
      parse: c(`${SC}/capture-areas.mjs`, 'parseAirportFile(airportBytes.toString'),
      fail: c(`${SL}/areas.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      cite: c(`${SC}/capture-areas.mjs`, 'for (const f of files) writeFileSync(rawPath(f.name), f.bytes);'),
      note: 'The reduced airport and street files are read back through their strict schemas before the write (capture-areas.mjs "what is written reads back"); the TIGERweb and Superior files are written as parsed, with strict properties (areas.mjs). The capture stops before writing if the street answer lacks a named way (capture-areas.mjs STOP, exit 1).',
    }),
    co: gate('covered', 'gated', {
      schema: 'parseTigerAreas, parseSuperiorNeighborhoods, parseAirportFile, parseStreetFile', schemaCite: c(`${SL}/areas.mjs`, 'const AirportFile = z.strictObject({'),
      parse: c(`${SC}/build-neighborhoods.mjs`, 'features: parseTigerAreas(pinned(file, entry)'),
      fail: c(`${SL}/areas.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      cite: c(`${SC}/build-neighborhoods.mjs`, "const manifest = JSON.parse(readFileSync(here('data/raw/areas-inputs.json'), 'utf8'));"),
      note: 'sha256 and byte count are checked first (STOP and process.exit(1)), then each file is parsed (a throw).',
    }),
    failure: 'The bake stops with a plain message and writes nothing.', lands: 'public/terrain/duluth-neighborhoods.json',
  },
  {
    id: 'hand-raw-lines', kind: '7-inter-tool-file-handoff', title: 'capture-lines to build-lines (data/raw/lines-*)',
    emitter: 'm-capture-lines', carrier: 'f-raw-lines', consumer: 'm-build-lines',
    em: gate('not covered', 'gap', {
      schema: 'TigerCollection, OverpassAnswer', schemaCite: c(`${SL}/geojson.mjs`, 'const TigerCollection = z.object({'),
      parse: c(`${SC}/capture-lines.mjs`, 'const parsed = parseTigerLines(bytes.toString'),
      cite: c(`${SC}/capture-lines.mjs`, 'for (const f of files) writeFileSync(rawPath(f.name), f.bytes);'),
      note: 'The capture parses the answer but writes the bytes unchanged, and the TIGERweb and Overpass schemas are not strict (geojson.mjs TigerFeature and OverpassWay are `z.object`, which strips an unknown key from the parsed copy and leaves it in the bytes). The query asks `outFields=*` (capture-lines.mjs tigerUrl), and the committed roads files carry 18 properties although the bake reads 3 (NAME, RTTYP, MTFCC). The project rule says request only the fields the bake reads and make the schema strict so an unexpected attribute fails the capture. Today the extra fields are Census attributes, not personal data, but nothing would stop an editor field or an OpenStreetMap user or uid from being committed. The local-streets file does use a strict schema (lines.mjs StreetFeature).',
    }),
    co: gate('covered', 'gated', {
      schema: 'TigerCollection, OverpassAnswer, StreetCollection', schemaCite: c(`${SL}/geojson.mjs`, 'const TigerCollection = z.object({'),
      parse: c(`${SC}/build-lines.mjs`, "const primary = parseTigerLines(rawText['data/raw/lines-roads-primary.geojson']);"),
      fail: c(`${SL}/geojson.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      cite: c(`${SC}/build-lines.mjs`, "const manifest = JSON.parse(readFileSync(here('data/raw/lines-inputs.json'), 'utf8'));"),
      note: 'sha256 and byte count are checked first (STOP and process.exit(1)), then each file is parsed (a throw).',
    }),
    failure: 'The bake stops with a plain message and writes nothing.', lands: 'the committed raw files in a public repository (emitter side); public/terrain/duluth-lines.json (consumer side)',
  },
  {
    id: 'hand-raw-airports', kind: '7-inter-tool-file-handoff', title: 'capture-airports to build-airports and build-buildings (data/raw/airports-osm.json)',
    emitter: 'm-capture-airports', carrier: 'f-raw-airports', consumer: 'm-build-airports',
    em: gate('covered', 'gated', {
      schema: 'AirportsPinnedSchema', schemaCite: c(`${SL}/airports.mjs`, 'export const AirportsPinnedSchema = z.strictObject({'),
      parse: c(`${SL}/airports.mjs`, "return check(AirportsPinnedSchema, { format: 'duluth-airports-osm'"),
      fail: c(`${SL}/airports.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      cite: c(`${SC}/capture-airports.mjs`, 'writeFileSync(rawPath(name), out);'),
      note: 'pinAirportAnswer builds the pinned elements from an allow-list of tags and parses the result with a strict schema before the write, so a key the bake does not read cannot be in the file. The call is capture-airports.mjs `pinAirportAnswer(bytes...)`.',
    }),
    co: gate('covered', 'gated', {
      schema: 'AirportsPinnedSchema', schemaCite: c(`${SL}/airports.mjs`, 'export const AirportsPinnedSchema = z.strictObject({'),
      parse: c(`${SC}/build-airports.mjs`, 'const pinned = parseAirportsPinned(rawBytes.toString'),
      fail: c(`${SL}/airports.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      cite: c(`${SC}/build-airports.mjs`, "const manifest = JSON.parse(readFileSync(here('data/raw/airports-inputs.json'), 'utf8'));"),
      note: 'sha256 and byte count are checked first (fail and process.exit(1)), then the strict parse (a throw). build-buildings.mjs reads the same file the same way (sha256 check at its `airportsManifest` line, then parseAirportsPinned).',
    }),
    failure: 'The bake stops with a plain message and writes nothing.', lands: 'public/terrain/duluth-airports.json and the building bake',
  },
  {
    id: 'hand-raw-buildings', kind: '7-inter-tool-file-handoff', title: 'capture-buildings to build-buildings (data/cache/buildings-overture.ndjson)',
    emitter: 'm-capture-buildings', carrier: 'f-raw-buildings', consumer: 'm-build-buildings',
    em: gate('covered', 'gated', {
      schema: 'BuildingRowSchema', schemaCite: c(`${SL}/buildings.mjs`, 'export const BuildingRowSchema = z.strictObject({'),
      parse: c(`${SC}/capture-buildings.mjs`, 'const parsed = BuildingRowSchema.safeParse(raw);'),
      fail: c(`${SC}/capture-buildings.mjs`, 'throw new Error(`line ${i + 1} is not a building row'),
      cite: c(`${SC}/capture-buildings.mjs`, 'renameSync(tmpPath, cachePath);'),
      note: 'Every line is parsed with a strict row schema before the cache is renamed into place; a bad row, an id out of order or fewer than 50,000 rows throws (uncaught, non-zero exit) and nothing is kept.',
    }),
    co: gate('covered', 'gated', {
      schema: 'BuildingRowSchema', schemaCite: c(`${SL}/buildings.mjs`, 'export const BuildingRowSchema = z.strictObject({'),
      parse: c(`${SC}/build-buildings.mjs`, 'const parsed = BuildingRowSchema.safeParse(JSON.parse(lines[i]));'),
      fail: c(`${SC}/build-buildings.mjs`, 'if (!parsed.success) fail(`${manifest.file} line'),
      cite: c(`${SC}/build-buildings.mjs`, "const manifest = JSON.parse(readFileSync(here('data/raw/buildings-inputs.json'), 'utf8'));"),
      note: 'The cache is not committed (.gitignore data/cache/); the bake checks its sha256 and byte count against the committed manifest, then re-parses every row. A fresh checkout has no cache, so the bake cannot run without re-running the capture.',
    }),
    failure: 'The bake stops with a plain message and writes nothing.', lands: 'public/terrain/duluth-buildings.json and .bin',
  },
  {
    id: 'hand-raw-canopy', kind: '7-inter-tool-file-handoff', title: 'build-canopy to build-canopy-map (data/raw/canopy-*.png + canopy-inputs.json)',
    emitter: 'm-build-canopy', carrier: 'f-raw-canopy', consumer: 'm-build-canopy-map',
    em: gate('not covered', 'no-schema', {
      cite: c(`${SC}/build-canopy.mjs`, "writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\\n');"),
      note: 'The manifest and the PNGs are written with no schema. A changed bake stops the script (build-canopy.mjs STOP, exit 1) unless the bytes are identical.',
    }),
    co: gate('not covered', 'no-schema', {
      cite: c(`${SC}/build-canopy-map.mjs`, 'if (sha256(bytes) !== entry.sha256 || bytes.length !== entry.bytes) {'),
      note: 'The manifest is read with JSON.parse and used by field name (`entry.sha256`, `entry.elevationSha256`). A renamed field makes the comparison fail, so it fails closed, but no schema names the contract. The PNG is decoded and its size checked.',
    }),
    failure: 'The bake stops with a STOP message.', lands: 'public/terrain/duluth-canopy.png and the outer canopy PNG',
  },
  {
    id: 'hand-manifests', kind: '7-inter-tool-file-handoff', title: 'the sha256 manifests data/raw/*-inputs.json (capture writes, build reads)',
    emitter: 'm-capture-lines', carrier: 'f-raw-lines', consumer: 'm-build-lines',
    em: gate('not covered', 'no-schema', {
      cite: c(`${SC}/capture-lines.mjs`, 'writeFileSync(manifestPath,'),
      note: 'Every capture writes its `*-inputs.json` from an object literal, with no schema. The same holds for capture-areas, capture-neighborhoods, capture-airports and capture-buildings.',
    }),
    co: gate('not covered', 'no-schema', {
      cite: c(`${SC}/build-lines.mjs`, "const manifest = JSON.parse(readFileSync(here('data/raw/lines-inputs.json'), 'utf8'));"),
      note: 'Every bake reads the manifest with JSON.parse and compares by field name (`entry.sha256`, `entry.bytes`). A renamed field fails closed (the comparison is false and the bake STOPs), so the risk is a missing explanation, not a silent pass. The credit, licence and capturedOn fields are copied into the baked header and so reach the page.',
    }),
    failure: 'The bake stops, or copies an undefined credit or licence into the header.', lands: 'the source credits in the baked artifact header (DOM text in the sources panel)',
  },
  {
    id: 'hand-terrain-grid', kind: '7-inter-tool-file-handoff', title: 'build-terrain to every later bake (public/terrain/duluth.json + duluth.png as the shared grid)',
    emitter: 'm-build-terrain', carrier: 'f-terrain', consumer: 'm-build-lines',
    em: gate('not covered', 'gap', {
      schema: 'TerrainJsonSchema', schemaCite: c(`${SS}/terrain.ts`, 'export const TerrainJsonSchema'),
      cite: c(`${SC}/build-terrain.mjs`, "writeFileSync(join(outDir, 'duluth.png'), inner.pngBytes);"),
      note: 'No parse at write (as for the page seam).',
    }),
    co: gate('not covered', 'no-schema', {
      cite: c(`${SC}/build-lines.mjs`, "const gridJson = JSON.parse(readFileSync(here('public/terrain/duluth.json'), 'utf8'));"),
      note: 'build-airports, build-buildings, build-lines, build-neighborhoods, build-imagery, build-canopy and build-canopy-map all read the sidecar with JSON.parse and use its fields by name; none imports TerrainJsonSchema. Several compare the PNG sha256 with the sidecar `outputSha256` (build-buildings.mjs, build-canopy-map.mjs, build-canopy.mjs) and check its size (build-lines.mjs "is ${png.width}"), so a stale pair fails closed.',
    }),
    failure: 'A bake stops, or a missing field becomes `undefined` inside the bake.', lands: 'every baked artifact (grid pixel positions)',
  },
  {
    id: 'hand-fixtures', kind: '7-inter-tool-file-handoff', title: 'capture-fixtures to the tests (test/fixtures/*.json)',
    emitter: 'm-capture-fixtures', carrier: 'f-fixtures', consumer: 'n-tests',
    em: gate('not covered', 'no-schema', {
      cite: c(`${SC}/capture-fixtures.mjs`, 'writeFileSync(fileURLToPath(new URL(name, FIXTURES))'),
      note: 'Fixtures are trimmed with an allow-list `pick`; no schema runs on a response or on a fixture. A renamed upstream field makes `pick` leave the key out and the fixture silently weaker. The Ambient allow-list is the privacy gate: the committed Ambient fixtures hold only the allow-listed keys (checked 2026-11-30).',
    }),
    co: gate('not covered', 'gap', {
      cite: c('test/data/schemas.test.ts', 'NwsStationsPageSchema.parse(nwsStations)'),
      note: 'Some fixtures are parsed with their schemas in test/data/schemas.test.ts (the NWS station page, IEM currents and Ambient devices at its parse calls); other tests feed fixtures to the parse functions of the live code. Not every fixture file was shown to be parsed with its schema (the wind variants, USGS and CO-OPS were not traced), so this side is recorded as a gap, not as covered.',
    }),
    failure: 'A test passes against a weaker fixture than the live feed.', lands: 'the test suite only (no reader sees it)',
  },
  {
    id: 'hand-inventory-diff', kind: '7-inter-tool-file-handoff', title: 'old and new inventory.json to check-inventory-change (scheduled workflow)',
    emitter: 'm-capture-inventory', carrier: 'f-inventory', consumer: 'n-check-inventory',
    em: gate('covered', 'gated', {
      schema: 'InventorySchema', schemaCite: c(`${SD}/schemas.ts`, 'export const InventorySchema'),
      parse: c(`${SC}/capture-inventory.mjs`, 'const inventory = InventorySchema.parse({'),
      fail: c(`${SC}/capture-inventory.mjs`, 'const inventory = InventorySchema.parse({'),
      cite: c(`${SC}/capture-inventory.mjs`, 'writeFileSync(OUT,'),
      note: 'As the page seam: the schema runs before the write.',
    }),
    co: gate('covered', 'gated', {
      schema: 'InventorySchema', schemaCite: c(`${SD}/schemas.ts`, 'export const InventorySchema'),
      parse: c(`${SC}/check-inventory-change.mjs`, 'const parsed = InventorySchema.safeParse(json);'),
      fail: c(`${SC}/check-inventory-change.mjs`, "console.error(`${path} does not match InventorySchema"),
      cite: c(`${SC}/check-inventory-change.mjs`, 'const diff = diffInventory(load(oldPath), load(newPath));'),
      note: 'Both files are parsed before they are compared; a failure exits 2, and the workflow step passes the status through (`exit "$status"` in .github/workflows/inventory.yml), so nothing is committed.',
    }),
    failure: 'The scheduled job fails and the committed inventory stays.', lands: 'the committed inventory (then the live request list)',
  },

  // ===== Seam 3 (script side): external responses read by capture and bake scripts ========================================
  ...[
    ['cap-inventory', 'x-nws', 'm-capture-inventory', 'NWS station list and IEM currents, read by capture-inventory', 'gated', 'NwsStationsPageSchema, NwsStationFeatureSchema, IemCurrentsSchema, IemRowSchema', c(`${SD}/schemas.ts`, 'export const NwsStationsPageSchema'), c(`${SC}/capture-inventory.mjs`, 'const page = NwsStationsPageSchema.parse(await getJson(url));'), c(`${SC}/capture-inventory.mjs`, 'const page = NwsStationsPageSchema.parse(await getJson(url));'), 'Each page and each feature is parsed with `.parse` (a throw). An uncaught throw is a non-zero exit, and an empty result is refused. IEM is read the same way (capture-inventory.mjs `IemCurrentsSchema.parse`).'],
    ['cap-hoods', 'x-duluthgis', 'm-capture-neighborhoods', 'City of Duluth ArcGIS neighborhoods, read by capture-neighborhoods', 'gated', 'NeighborhoodCollection', c(`${SL}/geojson.mjs`, 'const NeighborhoodCollection = z.object({'), c(`${SC}/capture-neighborhoods.mjs`, 'const parsed = parseNeighborhoodsGeoJson(bytes.toString'), c(`${SL}/geojson.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'), 'Strict properties: the layer carries editor fields and an email, and only `NAME` and `ID` may arrive (geojson.mjs "Strict on purpose"). A breach is an uncaught throw.'],
    ['cap-areas', 'x-tiger', 'm-capture-areas', 'TIGERweb areas, Superior GIS and Overpass answers, read by capture-areas', 'gated', 'parseTigerAreas, parseSuperiorNeighborhoods, parseOverpassAirport, parseOverpassStreets', c(`${SL}/areas.mjs`, 'const SuperiorNeighborhoodFeature = z.strictObject({'), c(`${SC}/capture-areas.mjs`, 'const parsed = parseTigerAreas(bytes.toString'), c(`${SL}/areas.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'), 'Strict schemas (properties and tags), a truncated TIGERweb answer is refused (areas.mjs "transfer limit"), a partial Overpass answer is refused (areas.mjs "partial answer"). A breach is an uncaught throw.'],
    ['cap-lines', 'x-tiger', 'm-capture-lines', 'TIGERweb roads, rail and Overpass bridges, read by capture-lines', 'gated', 'TigerCollection, OverpassAnswer, StreetCollection', c(`${SL}/geojson.mjs`, 'const TigerCollection = z.object({'), c(`${SC}/capture-lines.mjs`, 'const parsed = parseTigerLines(bytes.toString'), c(`${SL}/geojson.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'), 'The parse throws on a wrong shape, a truncated answer or a partial Overpass answer. It does not fail on an extra attribute (see the lines handoff gap).'],
    ['cap-buildings', 'x-overture', 'm-capture-buildings', 'Overture Maps rows read through DuckDB by capture-buildings', 'gated', 'BuildingRowSchema', c(`${SL}/buildings.mjs`, 'export const BuildingRowSchema = z.strictObject({'), c(`${SC}/capture-buildings.mjs`, 'const parsed = BuildingRowSchema.safeParse(raw);'), c(`${SC}/capture-buildings.mjs`, 'throw new Error(`line ${i + 1} is not a building row'), 'Strict per-row schema, order check and a minimum row count; a breach is an uncaught throw. A DuckDB failure also throws (capture-buildings.mjs "duckdb exited with status").'],
    ['cap-airports', 'x-overpass', 'm-capture-airports', 'Overpass aeroway and building ways, read by capture-airports', 'gated', 'OverpassAnswer', c(`${SL}/airports.mjs`, 'const OverpassAnswer = z.object({'), c(`${SL}/airports.mjs`, "const answer = check(OverpassAnswer, raw, 'the Overpass answer');"), c(`${SC}/capture-airports.mjs`, 'process.exit(1);'), 'A partial answer is refused and a wrong shape throws; after three failed attempts the capture stops with process.exit(1) (capture-airports.mjs STOP).'],
    ['cap-fixtures', 'x-nws', 'm-capture-fixtures', 'All seven feeds, read by capture-fixtures', 'no-schema', null, null, c(`${SC}/capture-fixtures.mjs`, 'if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);'), null, 'Only the HTTP status is checked; a response is trimmed with `pick` and no schema is applied. A renamed upstream key leaves the fixture without that key and raises nothing.'],
    ['cap-terrain', 'x-terrarium', 'm-build-terrain', 'Terrarium PNG tiles, read by build-terrain', 'no-schema', null, null, c(`${SC}/build-terrain.mjs`, "if (png.width !== TILE || png.height !== TILE) throw new Error(`unexpected tile size"), null, 'A tile is decoded and its size checked; the elevation values are not checked. The tile sha256 is recorded in the sidecar but there is no pinned expected hash, so the bake reads live data on every run.'],
    ['cap-imagery', 'x-naip', 'm-build-imagery', 'NAIPPlus JPEG, read by build-imagery', 'no-schema', null, null, c(`${SC}/build-imagery.mjs`, "if (size.width !== width || size.height !== height) throw new Error(`the JPEG is"), null, 'The JPEG header is read for its size; the pixels are not checked. A different answer than the committed file stops the bake (build-imagery.mjs STOP) unless --update.'],
    ['cap-canopy', 'x-lidar', 'm-build-canopy', 'USGS lidar (EPT, through PDAL) and the footprint index, read by build-canopy', 'no-schema', null, null, c(`${SC}/build-canopy.mjs`, 'const index = JSON.parse(bytes.toString'), null, 'The footprint index is read with JSON.parse and a resource lookup that throws if a name is missing; the PDAL raster is checked for its header and byte count (build-canopy.mjs "unexpected raster header"). No schema.'],
  ].map(([id, from, to, title, status, schema, schemaCite, parseOrCite, failOrCite, note]) => {
    const covered = status === 'gated';
    return {
      id, kind: '3-external-source-response', title, emitter: from, consumer: to, em: EXT,
      co: covered
        ? gate('covered', 'gated', { schema, schemaCite, parse: parseOrCite, fail: failOrCite, cite: parseOrCite, note })
        : gate('not covered', 'no-schema', { cite: parseOrCite, note }),
      failure: covered ? 'The script stops with a plain message and writes nothing.' : 'The script writes a weaker or stale file, or stops without naming a contract.',
      lands: 'a committed file in a public repository',
    };
  }),

  // ===== Seam 8: model output captured as an authored input =============================================================
  {
    id: 'llm-authored-districts', kind: '8-llm-subagent-output', title: 'model-authored district outlines (data/authored/areas-v*.json), captured once with the author and date',
    emitter: 'x-model', carrier: 'f-authored', consumer: 'm-build-neighborhoods', em: EXT,
    co: gate('covered', 'gated', {
      schema: 'DistrictFile (strict)', schemaCite: c(`${SL}/districts.mjs`, 'const DistrictFile = z.strictObject({'),
      parse: c(`${SC}/build-neighborhoods.mjs`, 'const data = parseDistrictDefinition(bytes.toString'),
      fail: c(`${SL}/districts.mjs`, 'if (!parsed.success) throw new Error(`${what} is not what the script expects'),
      cite: c(`${SC}/build-neighborhoods.mjs`, 'const bytes = readFileSync(here(AUTHORED_FILE));'),
      note: 'The file is a captured model answer (its `author` field is a dated model id; the schema requires it). The bake parses it with a strict schema and throws on a wrong shape, a repeated key or label. No model call runs inside the bake or the page. The same file is read by capture-areas.mjs to learn the street names (capture-areas.mjs parseDistrictDefinition).',
    }),
    failure: 'The bake stops with a plain message.', lands: 'the district outlines on the canvas (public/terrain/duluth-neighborhoods.json)',
  },

  // ===== Seam 2: module boundaries ======================================================================================
  {
    id: 'mod-contract', kind: '2-module-boundary', title: 'src/contract.ts: the shapes the data layer hands to the map and the UI (Snapshot, SourceReport, ModelField, ...)',
    emitter: 'p-data', consumer: 'p-map',
    em: gate('not applicable', 'not-applicable', {
      cite: c('src/contract.ts', 'export interface Snapshot {'),
      note: 'Emitter-gate out taken, recorded here: every value is derived from an already-parsed source (the schemas in src/data/schemas.ts) and handed over in process to code in the same bundle with one owner. A second gate would only repeat the first.',
    }),
    co: gate('not covered', 'no-schema', {
      cite: c('src/contract.ts', 'export interface DataApi {'),
      note: 'The contract is TypeScript types, checked by `tsc --noEmit` in `npm run build` (package.json build script). There is no runtime parse at this boundary, by design: same process, same owner, no trust line crosses. Nothing here is foreign data.',
    }),
    failure: 'A shape drift is a compile error, not a runtime one.', lands: 'every pin, label and table row',
  },
  {
    id: 'mod-shared-schemas', kind: '2-module-boundary', title: 'scripts import the page schemas (src/data/schemas.ts) instead of restating them',
    emitter: 'p-data', consumer: 'm-capture-inventory',
    em: gate('not applicable', 'not-applicable', {
      note: 'The emitter side is the canonical declaration itself (InventorySchema, src/data/schemas.ts), so there is nothing to derive on this side. schemas.ts imports only zod so that Node scripts can import it directly (its header).',
    }),
    co: gate('covered', 'derived', {
      cite: c(`${SC}/capture-inventory.mjs`, "} from '../src/data/schemas.ts';"),
      note: 'The importing line re-uses the canonical declaration (no copy); the next import takes MAP_BOUNDS, OUTER_BOUNDS and OUTER_DISC from src/contract.ts the same way. test/data/inventory.test.ts checks the written bounds equal MAP_BOUNDS and OUTER_BOUNDS.',
      derivedFrom: c(`${SD}/schemas.ts`, 'export const InventorySchema'),
    }),
    failure: 'A drift cannot occur: there is one declaration.', lands: 'the inventory file',
  },

  // ===== Seam 9: configuration, environment, storage, device ===============================================================
  {
    id: 'cfg-theme', kind: '9-config-and-environment', title: 'localStorage `duluth-temp:theme`',
    emitter: 'x-storage', consumer: 'p-ui', em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'StoredTheme', schemaCite: c('src/ui/theme.ts', 'const StoredTheme = z.enum'),
      parse: c('src/ui/theme.ts', 'return StoredTheme.parse(raw);'),
      fail: c('src/ui/theme.ts', "const StoredTheme = z.enum(['light', 'dark']).catch(THEME_DEFAULT);"),
      cite: c('src/ui/theme.ts', 'return parseTheme(localStorage.getItem(THEME_KEY));'),
      note: 'A bad stored value is silently replaced by the default (`.catch`), which is the "default silently wins" shape, here harmless by design: the value is a two-word enum used as a CSS attribute. index.html repeats the key and a hand-written check before first paint (index.html localStorage line); the two are kept in step by a comment.',
    }),
    failure: 'The page opens in the default (light) theme.', lands: 'a `data-theme` attribute on the root element (DOM)',
  },
  {
    id: 'cfg-exaggeration', kind: '9-config-and-environment', title: 'localStorage `duluth-temp:exaggeration`',
    emitter: 'x-storage', consumer: 'p-ui', em: EXT,
    co: gate('not covered', 'soft-gate', {
      schema: 'StoredExaggeration', schemaCite: c('src/ui/exaggeration.ts', 'const StoredExaggeration = z.coerce.number()'),
      parse: c('src/ui/exaggeration.ts', 'const value = StoredExaggeration.parse(raw);'),
      fail: c('src/ui/exaggeration.ts', 'const StoredExaggeration = z.coerce.number()'),
      cite: c('src/ui/exaggeration.ts', 'return parseExaggeration(localStorage.getItem(KEY));'),
      note: 'A value outside 1 to 10 or not a number is silently replaced by the default 5 (`.catch`). Harmless by design; the value is then snapped and clamped.',
    }),
    failure: 'The terrain opens at the default height.', lands: 'the vertical scale of the terrain mesh (canvas)',
  },
  {
    id: 'cfg-unit', kind: '9-config-and-environment', title: 'localStorage `duluth-temp:unit`',
    emitter: 'x-storage', consumer: 'p-ui', em: EXT,
    co: gate('not covered', 'no-schema', {
      cite: c('src/ui/state.ts', "return localStorage.getItem(UNIT_KEY) === 'C' ? 'C' : 'F';"),
      note: 'A hand-written comparison, not a schema: anything other than `C` becomes `F`. The value space is two letters, so no bad value can pass, but the project rule asks for a schema on every stored value. src/ui/state.ts is a shared file and was being edited by another agent at survey time.',
    }),
    failure: 'The page opens in Fahrenheit.', lands: 'every temperature in DOM text and the legend',
  },
  {
    id: 'cfg-script-args', kind: '9-config-and-environment', title: 'command-line arguments of the capture and build scripts (--date, --update, --only, --zoom, --quality, --min-area)',
    emitter: 'x-operator', consumer: 'm-capture-lines', em: { state: 'not applicable', status: 'not-applicable', note: 'The emitter is the operator, or the workflow shell (inventory.yml passes `$(date -u +%F)`).' },
    co: gate('not covered', 'no-schema', {
      cite: c(`${SL}/capture.mjs`, "if (!date || !/^\\d{4}-\\d{2}-\\d{2}$/.test(date)) {"),
      note: 'Hand-written regex and range checks that print a usage line and exit 2 (capture.mjs captureArgs; the same date regex is repeated in capture-inventory.mjs, capture-fixtures.mjs, build-canopy.mjs and build-imagery.mjs; build-terrain.mjs checks its zoom flags by range). They fail closed, but there is no schema and the date check is repeated in five scripts (capture.mjs, capture-inventory.mjs, capture-fixtures.mjs, build-canopy.mjs, build-imagery.mjs). No `process.env` read exists in scripts/ or src/ (see nullSearches).',
    }),
    failure: 'The script prints its usage line and exits 2, or (for a value that passes the regex but is nonsense, such as 2026-13-45) writes that text as the capture date.', lands: 'the `capturedOn` field of a committed file',
  },
  {
    id: 'cfg-build-constants', kind: '9-config-and-environment', title: 'Vite build constants (`import.meta.env.BASE_URL`, `import.meta.env.DEV`)',
    emitter: 'x-vite', consumer: 'p-scene', em: EXT,
    co: gate('not applicable', 'not-applicable', {
      cite: c(`${SS}/terrain.ts`, 'return `${import.meta.env.BASE_URL}${path}`;'),
      note: 'Fixed at build time from vite.config.ts (`base: \'./\'`), not read from a user, a URL or a file at run time. Not a foreign value.',
    }),
    failure: 'A wrong base would make every asset URL fail; each loader then reports its own failure.', lands: 'the prefix of every asset URL',
  },

  // ===== Device input, treated as an external payload (seam 3) ===========================================================
  {
    id: 'dev-geolocation', kind: '3-external-source-response', title: 'Geolocation API position (the "My location" fix; kept in memory only)',
    emitter: 'x-device', consumer: 'p-ui', em: EXT,
    co: gate('covered', 'gated', {
      schema: 'FixSchema', schemaCite: c('src/ui/locate.ts', 'const FixSchema = z.object({'),
      parse: c('src/ui/locate.ts', 'const parsed = FixSchema.safeParse({'),
      fail: c('src/ui/locate.ts', "if (!hasFix()) fail('position-unavailable');"),
      cite: c('src/ui/locate.ts', 'const fix = parseFix(position);'),
      note: 'Latitude, longitude and accuracy must be finite and in range. A bad first reading sets state `unavailable` with a reason the location card shows. A bad reading after a good fix is ignored on purpose ("a good fix is never thrown away for one bad reading"). The browser error message is cleaned by a hand-written function (locate.ts browserErrorOf) and set as text, not HTML. The position is never sent, stored, logged or put in a URL (project CLAUDE.md; searches for storage and URL writes found only the three stored preferences).',
    }),
    failure: 'The location card says the position is unavailable; no marker is drawn.', lands: 'the "you are here" marker on the canvas and DOM text on the card',
  },

  // ===== Seam 5: duplication (parity view, not a flow) ===================================================================
  {
    id: 'dup-terrain-meta', kind: '5-ui-type-mirror', title: 'TerrainMeta (hand-written interface) restates TerrainJsonSchema',
    emitter: 'p-geo', consumer: 'p-scene',
    em: gate('not covered', 'gap', {
      cite: c('src/geo.ts', 'export interface TerrainMeta {'),
      note: 'Two declarations of one truth: the interface (zoom, originPx, width, height, bounds, waterLevelM) and TerrainJsonSchema. src/scene/terrain.ts joins them with an intersection (`z.infer<typeof TerrainJsonSchema> & TerrainMeta`), which compiles whether or not they agree. The project gives no signal about which is canonical: geo.ts calls the interface "the part of duluth.json the projection needs", terrain.ts calls the schema the boundary. Recorded as an unresolved gap (option c of the canonical-declaration gate); a ruling is owed.',
    }),
    co: gate('not covered', 'gap', {
      cite: c(`${SS}/terrain.ts`, 'export type TerrainJson = z.infer<typeof TerrainJsonSchema> & TerrainMeta;'),
      note: 'The schema is stricter (zoom int 1 to 22, width and height positive int) than the interface (plain number).',
    }),
    failure: 'A field added to one and not the other compiles.', lands: 'terrain frame maths (every map position)',
    parity: {
      left: { title: 'TerrainMeta', cite: c('src/geo.ts', 'export interface TerrainMeta {') },
      right: { title: 'TerrainJsonSchema', cite: c(`${SS}/terrain.ts`, 'export const TerrainJsonSchema') },
      rows: [
        ['zoom', 'number', 'int 1 to 22', true],
        ['originPx', '{ x: number; y: number }', '{ x: number; y: number }', false],
        ['width', 'number', 'int, positive', true],
        ['height', 'number', 'int, positive', true],
        ['bounds', '{ west; east; south; north: number }', '{ west; east; south; north: number }', false],
        ['waterLevelM', 'number | null', 'number, nullable', false],
        ['encoding, minElevM, maxElevM, attribution, source', '(not declared)', 'declared', true],
      ],
    },
  },
  {
    id: 'dup-grid-identity', kind: '5-ui-type-mirror', title: 'The grid identity is declared six times (five GridSchema copies and the GridIdentity interface)',
    emitter: 'p-scene', consumer: 'p-map',
    em: gate('not covered', 'gap', {
      cite: c(`${SS}/photo.ts`, 'export interface GridIdentity {'),
      note: 'The same four fields (zoom, originPx, width, height) are declared in photo.ts (interface, no refinements) and as a private `const GridSchema` in airportData.ts, buildingData.ts, forest.ts, lineData.ts and neighborhoodData.ts. The five copies are identical today; nothing keeps them so. The canonical declaration is not named by the project, so this is an unresolved gap.',
    }),
    co: gate('not covered', 'gap', {
      cite: c(`${SS}/forest.ts`, 'const GridSchema = z.object({'),
      note: 'Fix the declaration once (for example in terrain.ts) and delete the copies; the parity table shows the six side by side.',
    }),
    failure: 'A change to one copy (a new field, a different zoom range) leaves five loaders disagreeing.', lands: 'the grid match check that decides whether an artifact fits the terrain',
    parity: {
      left: { title: 'GridIdentity (photo.ts)', cite: c(`${SS}/photo.ts`, 'export interface GridIdentity {') },
      right: { title: 'GridSchema (x5)', cite: c(`${SS}/airportData.ts`, 'const GridSchema = z.object({') },
      copies: [
        c(`${SS}/airportData.ts`, 'const GridSchema = z.object({'),
        c(`${SS}/buildingData.ts`, 'const GridSchema = z.object({'),
        c(`${SS}/forest.ts`, 'const GridSchema = z.object({'),
        c(`${SS}/lineData.ts`, 'const GridSchema = z.object({'),
        c(`${SS}/neighborhoodData.ts`, 'const GridSchema = z.object({'),
      ],
      rows: [
        ['zoom', 'number', 'int 1 to 22 (all five)', true],
        ['originPx', '{ x: number; y: number }', '{ x: number; y: number } (all five)', false],
        ['width', 'number', 'int, positive (all five)', true],
        ['height', 'number', 'int, positive (all five)', true],
      ],
    },
  },
  {
    id: 'dup-dmts', kind: '5-ui-type-mirror', title: 'scripts/lib/*.d.mts restate the types of scripts/lib/*.mjs',
    emitter: 'p-geo', consumer: 'n-tests',
    em: gate('not covered', 'gap', {
      cite: c(`${SL}/areas.d.mts`, 'export function parseTigerAreas(text: string)'),
      note: 'Thirteen hand-written declaration files describe the .mjs libraries so the tests can import them. `tsc` checks the tests against the .d.mts, not the .d.mts against the .mjs, so a changed return shape in a library is not caught by a type error. A lower-weight duplication: the values are test inputs, not user-visible.',
    }),
    co: gate('not covered', 'gap', {
      cite: c('test/areas-capture.test.ts', "from '../scripts/lib/areas.mjs'"),
      note: 'Consumed by the unit tests only.',
    }),
    failure: 'A test compiles against a shape the library no longer returns.', lands: 'the test suite only',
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
      { query: 'grep -a -rn --exclude=contract-seams* -E "app\\.(get|post|put|delete|use)\\(|router\\.|createServer|Hono|fastify|express\\(|\\.listen\\(" src scripts vite.config.ts', count: 0, wouldHaveMatched: 'a route registration or an HTTP server start in the page, a script or the Vite config' },
    ],
  },
  '6-database-row-shape': {
    reason: 'No database: the page keeps state in memory and three small values in localStorage; the scripts write files. DuckDB appears only as a read-only query engine over Overture Parquet in capture-buildings.mjs; its rows are parsed as seam 3.',
    searches: [
      { query: 'grep -a -rn --exclude=contract-seams* -i -E "drizzle|better-sqlite3|from \'pg\'|prisma|sqlite|\\.insert\\(|\\.upsert\\(|CREATE TABLE|indexedDB|typeorm|mysql" src scripts package.json vite.config.ts | grep -v -i duckdb', count: 0, wouldHaveMatched: 'an ORM import, a SQL insert or an IndexedDB use anywhere outside the DuckDB capture' },
    ],
  },
};

export const EXTRA_NULL_SEARCHES = [
  { seam: '8-llm-subagent-output', query: 'grep -a -rn --exclude=contract-seams* -i -E "anthropic|openai|\\.messages\\.create|chat\\.completions|generateText|gemini|ollama|\\bllm\\b" src scripts package.json .github', wouldHaveMatched: 'a model client, a model call or an LLM-output parse at run time or in a script (the one model-authored input is a committed capture: llm-authored-districts)' },
  { seam: '9-config-and-environment', query: 'grep -a -rn --exclude=contract-seams* -E "process\\.env|loadEnv" src scripts vite.config.ts .github', wouldHaveMatched: 'an environment-variable read in the page, a script or the Vite config' },
  { seam: '9-config-and-environment', query: 'grep -a -rn --exclude=contract-seams* -E "location\\.(search|hash|href)|sessionStorage|document\\.cookie|history\\.(push|replace)State|postMessage|BroadcastChannel" src index.html', wouldHaveMatched: 'a read of the page URL, a query string, a cookie or session storage' },
  { seam: '3-external-source-response', query: 'grep -a -rn -E "airportStatus" src --include=*.ts (excluding src/main.ts and src/ui/state.ts)', wouldHaveMatched: 'a legend line, switch or message that reads the airports failure flag' },
  { seam: '7-inter-tool-file-handoff', query: 'grep -a -rn "parseAuthoredAreas" scripts src (the reader of data/authored/areas-v1.geojson)', wouldHaveMatched: 'a bake that still reads areas-v1.geojson; only the definition and a unit test were found, so v1 is retired' },
];

// Searches that were run for each kind (the named instrument per seam, recorded verbatim with its result).
export const SEARCHES_RUN = {
  '1-artifact-contract': ['grep -a -rn -E "writeFileSync|writeFile\\(|createWriteStream|process\\.stdout\\.write|appendFile|renameSync|copyFileSync|fs\\.promises" scripts src vite.config.ts .github index.html (30 write sites in 15 scripts, none in src)', 'grep -a -rn -E "fetch\\(|TextureLoader|new Image\\(|from .*\\.json" src (consumers: 12 loader sites)'],
  '2-module-boundary': ['grep -a -n -E "^export (interface|type|const|function)" src/contract.ts', 'grep -a -n "from \'../src/" scripts/*.mjs (scripts import src/data/schemas.ts, src/contract.ts, src/geo.ts)'],
  '3-external-source-response': ['grep -a -rn -E "\\.safeParse\\(|\\.parse\\(" src/data scripts/lib scripts/*.mjs', 'grep -a -rn -E "fetchJson\\(|fetchOutcome\\(|fetchBytes\\(|fetch\\(" src scripts'],
  '4-http-response-shape': ['see notApplicable searches'],
  '5-ui-type-mirror': ['grep -a -rn -E "z\\.infer<" src', 'grep -a -n -E "^const GridSchema|^export interface GridIdentity" src/scene/*.ts', 'ls scripts/lib/*.d.mts (13 files)'],
  '6-database-row-shape': ['see notApplicable searches'],
  '7-inter-tool-file-handoff': ['grep -a -n -E "readFileSync|JSON\\.parse|process\\.exit|sha256" scripts/build-*.mjs', 'grep -a -n -E "parse[A-Z][A-Za-z]*\\(|\\.safeParse|writeFileSync|process\\.exit|throw " scripts/capture-*.mjs'],
  '8-llm-subagent-output': ['see nullSearches (runtime) and the author field of data/authored/*.json (authoring-time capture)'],
  '9-config-and-environment': ['grep -a -rn -E "localStorage|sessionStorage|location\\.(search|hash|href)|URLSearchParams|document\\.cookie|navigator\\.(geolocation|clipboard)" src index.html vite.config.ts', 'grep -a -rn -E "import\\.meta\\.env|process\\.env|define:|loadEnv" src vite.config.ts scripts .github'],
};

// ---------------------------------------------------------------------------------------------------------------------------
// Ranking. Asymmetric and weak seams first, weighted by where the value lands (a committed public file or a request list above
// a canvas mark above a console line). Each id is an instance id; the generator checks it exists and is not covered on both sides.
// ---------------------------------------------------------------------------------------------------------------------------
export const RANKING = [
  ['hand-raw-lines', 'emitter side: the capture asks for every TIGERweb field (`outFields=*`) and its schema is not strict, so an unexpected attribute is written into a public repository instead of failing the capture. This breaks the project rule, and a value that lands in git history is the hardest landing to undo.'],
  ['feed-ambient-in-device', 'a renamed or reshaped Ambient field fails every device, the source still says ok with zero readings (the "zero from a broken instrument" shape). The same code serves the outer box (feed-ambient-out-device). Lands on the canvas, the table and the detail text.'],
  ['feed-usgs-series', 'every series can fail and the source stays ok; `stationsInArea` is set from the sites that parsed, so the counts do not show the loss either.'],
  ['feed-nws-station', 'a partial break (most stations failing the parse) reads as an ok source with a larger unreachable count; only a total break becomes an error. The same holds for feed-iem-row and feed-coops-product.'],
  ['art-terrain-outer@in', 'consumer side: a bad outer terrain file ends in one console.warn; the reader is told nothing and station heights beyond the inner map change. The photo seams (art-photo-inner, art-photo-outer) end the same way but only change the colours.'],
  ['art-airports@in', 'consumer side: the failure flag is set and nothing reads it, so the reader is told nothing.'],
  ['hand-manifests', 'both sides: the sha256 manifests have no schema; a renamed field fails closed but without naming the contract, and credits and licences copied from them reach the page.'],
  ['hand-terrain-grid@in', 'consumer side: seven bakes read the elevation sidecar by field name with no schema; some compare hashes, none parse. The page parses the same file with TerrainJsonSchema, so the schema exists and is not used by the scripts.'],
  ['cap-fixtures', 'the fixture capture applies no schema to the live responses; a renamed upstream key silently thins a fixture and the tests keep passing.'],
  ['hand-fixtures', 'the fixture capture applies no schema, and the tests parse only some fixtures with their schemas (test/data/schemas.test.ts); coverage of the rest was not traced.'],
  ['art-terrain', 'emitter side of every baked artifact (art-terrain, art-lines, art-buildings, art-neighborhoods, art-airports, the canopy maps, the photos): no bake runs the page schema on its output. The CI tests (named in each entry) run it on the committed file before every deploy, so a bad artifact is caught before the site is built, but at the receiving end, not at the code that wrote it.'],
  ['cfg-script-args', 'five copies of the same hand-written date check, no schema; a nonsense date such as 2026-13-45 passes the regex.'],
  ['cfg-unit', 'a stored value with no schema (the value space is two letters, so the harm is nil).'],
  ['hand-raw-canopy', 'both sides: manifest and PNGs have no schema; changed bakes stop the script.'],
  ['cap-terrain', 'the Terrarium tiles are fetched live on every run with no pinned input, so the terrain bake cannot be replayed from a pinned input (see the manipulation nodes).'],
  ['dup-terrain-meta', 'duplication: TerrainMeta and TerrainJsonSchema; the canonical declaration is not named (an escalation owed).'],
  ['dup-grid-identity', 'duplication: six declarations of one four-field shape.'],
  ['mod-contract', 'by design: in-process types with no runtime parse; recorded so the choice is visible.'],
  ['dup-dmts', 'duplication: hand-written type declarations of the script libraries.'],
  ['cfg-theme', 'a stored value falls back to the default silently; harmless by design.'],
  ['cfg-exaggeration', 'a stored value falls back to the default silently; harmless by design.'],
];

// Whole-graph observations. They change no status and no coverage number.
export const OBSERVATIONS = [
  { rank: 1, text: 'Every external feed is gated on one side only, because the emitter is external. That is not a defect. The measurable asymmetry is inside the repository: the capture scripts gate what they write and what they read (strict schemas, an uncaught throw), while the bake scripts gate what they read (sha256 and a parse of the pinned raw file) and do not run the page schema on what they write. The page parses every artifact it loads, and CI parses the committed artifact with the same schema before every deploy.', cite: c(`${SC}/build-airports.mjs`, "writeFileSync(here('public/terrain/duluth-airports.json'), bytes);") },
  { rank: 2, text: 'Producers whose input direction is gated and whose output direction has no schema (the shape that makes a covered-looking producer read as safe): build-airports, build-buildings, build-lines, build-neighborhoods (all input gated, output gap), and capture-lines (input gated, output not strict).', cite: c(`${SC}/build-lines.mjs`, "const primary = parseTigerLines(rawText['data/raw/lines-roads-primary.geojson']);") },
  { rank: 3, text: 'The five live feeds all end in the same report type, and the same `counts` fields hold three different meanings of "bad record" (unreachable, withoutTemperature, expired). The Ambient and USGS record parses never raise an error, so they are the two feeds where a total break looks healthy.', cite: c(`${SD}/sources/ambient.ts`, 'return okReport(\'ambient\', now, counts, readings, windCounts);') },
  { rank: 4, text: 'The elevation grid (zoom, originPx, width, height) crosses at least ten seams: the page loaders, seven bakes and the photo and canopy sidecars. It is declared six times in the page and not at all as a schema in the scripts.', cite: c(`${SS}/photo.ts`, 'export interface GridIdentity {') },
  { rank: 5, text: 'build-terrain.mjs has no @manipulation header (the project rule asks for one on every script that changes data); its prose declares the despike step as REDUCES and CHANGES data. build-terrain, build-imagery and build-canopy fetch live data with no pinned input, so unlike the other bakes they cannot be replayed from the repository alone.', cite: c(`${SC}/build-terrain.mjs`, 'DESPIKE (outer terrain only)') },
  { rank: 6, text: 'data/authored/areas-v1.geojson is no longer read by any script (only the schema and a unit test remain); which version the bake and the capture read is one constant in each script (AUTHORED_FILE, DISTRICT_FILE), and the generator reads both constants from the code each time it runs (see the authored-files family: at the last run both named the same file). The two constants are separate declarations of one choice.', cite: c(`${SC}/build-neighborhoods.mjs`, 'const AUTHORED_FILE =') },
  { rank: 7, text: 'One boundary crossed exactly once could be internal: `src/data/index.ts` re-exports three functions as the data layer surface and main.ts also imports the outer-area loaders directly (CLAUDE.md says so). Nominated for the principal to rule; nothing was collapsed.', cite: c('src/main.ts', "import { loadOuterField, OUTER_GRID_POINTS } from './data/outerModel';") },
  { rank: 8, text: 'Orphan check: every manipulation node has a downstream reader in the graph; the fixtures file has only the test suite as reader. The runtime page transforms (normalisers in src/data/sources, merge.ts buildStations) are not graphed as manipulation nodes: they produce in-memory values that are never written down, so there is nothing to replay. Noted, not nominated.', cite: c(`${SD}/merge.ts`, 'export function buildStations(') },
];

// Handoffs owed to others.
export const NEEDS_FROM_OTHERS = [
  'package.json (a shared file this survey did not edit): add the script line `"check:contract-seams": "node scripts/build-contract-seams.mjs --check"` (exit 1 when docs/contract-seams.json or .html differs from what the current source produces), and optionally `"build:contract-seams": "node scripts/build-contract-seams.mjs"`. The repository owner decides whether pages.yml should run the check; the test test/contract-seams.test.ts already runs it inside `npm test`.',
  'A gate-writing task for the named seams, starting with a strict schema and minimal `outFields` for the TIGERweb roads and rail capture (hand-raw-lines), then an escalating status for the Ambient and USGS record parses. This survey wrote no gate.',
  'No ruling on schema quality is needed from this survey; it judged no schema.',
  'A ruling on which declaration is canonical for the elevation grid shape (dup-terrain-meta and dup-grid-identity).',
  'Optional: replace the vendored scripts/vendor/d3-*.min.js with devDependencies (d3-array, d3-path, d3-shape, d3-sankey); the generator only needs them to lay out the drawing.',
];
