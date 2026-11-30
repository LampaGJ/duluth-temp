# Duluth temperature map

A single-purpose page: a 3D elevation map of Duluth, Minnesota, with the live temperature at every public weather station in the area, each pinned at its GPS coordinates.

**Live site:** https://lampagj.github.io/duluth-temp/

Duluth climbs about 250 metres from the Lake Superior shore to the top of the hill in under three kilometres, and the lake keeps the shore cooler in summer and milder in winter. One number for "the temperature in Duluth" hides that. This page shows every reading it can find, where it was taken.

## What you see

- The terrain of greater Duluth and Superior, WI, in 3D, with an aerial photo draped on the land. Drag to orbit, scroll to zoom. The height is drawn 5 times taller than life by default; a slider in the settings panel sets it from 1x to 10x.
- Simulated tree cover: the page makes its tree shapes itself from the USGS 3DEP lidar canopy map, up to about 295,000 at once. A patch's chance of getting a tree equals its measured canopy cover, and its tree takes the measured canopy height; the same patch always gets the same tree. Near the camera a patch is 13 m, about one crown, and the tree is drawn at its real size times the buildings' height exaggeration; farther away a tree stands for a larger patch (up to 832 m) and is drawn larger than life. No tree stands inside a building or on the airports' runways, taxiways, aprons and buildings. Trees take the brightness of the ground under them and its neighborhood or temperature-field tint. Farther away, the ground itself is drawn as forest: a small canopy map from the same lidar tells the ground's shader where the forest is, and the shader draws treetops with a lit and a shaded side, ragged forest edges and short shadows. Tree shapes shrink away where they would be only a few pixels tall, so the forest texture takes over. Switches in the settings panel turn the photo and the trees (both kinds) off.
- Around that detailed area, a wider disc of coarser terrain about 69 km in radius, for context. Its rim fades out. Stations are shown out to about 60 km from the centre, so the disc carries readings too.
- One value per station, printed in bold at the station's position and coloured by temperature (blue for cold, red for hot). An underlined value is an agency station, a plain value is a privately owned citizen station, and `≈` marks a water temperature. Where values would overlap, some hide until you zoom in.
- The Areas switch draws 84 areas: the 31 official neighborhoods of Duluth, 15 unofficial districts (the airport and 14 districts such as Canal Park and Miller Hill), the 9 neighborhoods of Superior, WI, and 29 towns and townships. Each is shaded with the average of the readings inside it and has a flag on a pole with its name only; the average stands above the pole in the colour scale. With Areas on, no individual station value draws except the selected one.
- An area with no station inside shows an estimate, written with a `~` (for example `~41°`) and marked "estimate" in the table: the weighted mean of its 4 nearest stations, where height counts double (as in "My location"). The LOW and HIGH figures use measured readings only.
- Flags stand on poles of up to four height tiers, so neighbours do not cut through one another, and each pole rises over the relief around it as drawn. A flag hides while its area is small on screen. The flag streams in the direction the measured wind blows and flaps harder in stronger wind. An area with no wind station inside takes the weighted mean of the nearest stations within 15 km, else the model's wind grid, else the nearest stations at any distance.
- With Areas on, the land outside every named area is shaded too, with no hard edge: the Open-Meteo model grid over the outer area (17 by 17 points, asked for about every 90 minutes) gives the shape, brought to the ground's height, and stations within about 18 km pull it toward their readings. The shading fades out toward the rim of the disc. The LOW and HIGH figures cover the inner map only.
- Duluth International, Sky Harbor and Richard I. Bong airports are drawn from OpenStreetMap: 5 runways with centre lines, threshold bars and numbers, 59 taxiways and 13 aprons come with the Roads switch. 12 modelled Duluth International buildings (terminal, garage, control tower, maintenance hangar, the Air National Guard hangars and the Cirrus plant buildings) come with the Buildings switch. Sky Harbor lies on a sand bar that the 52 m elevation grid reads partly as lake, so where its runway, taxiways or apron would stand over ground the map paints as water, the page lays a sand bank beside the pavement that slopes down to the water (`src/scene/airportPad.ts`).
- The wind is also written out: a station's card says, for example, "Wind: 13 mph from the north-west, gusts 20 mph (moderate breeze)" (miles per hour with °F, kilometres per hour with °C), the readings table has a Wind column, the neighborhood table shows the wind each flag uses, and the Sources list says how many stations report wind and why others do not.
- A station that reports a default position (the geocoded centre of Duluth, or exactly the same spot as another citizen station with a different name) is drawn with a dashed frame and listed, and its temperature still counts for the colour scale. It is left out of the neighborhood averages and wind, and the summary never names a place for it. The rule is in `src/data/position.ts`.
- Click a value for the reading, when it was measured, its GPS coordinates, its elevation, and a link back to the source.
- Click bare ground for a model estimate at that exact point, plus the three nearest real measurements. An estimate is always labelled as an estimate.
- A round "My location" button under the compass shows where you are, if you allow it: a blue dot and a ring as wide as the position's accuracy on the map, and a card that says which place you are in, the ground height there, and the nearest reading. "Nearest" counts height as well as distance: 100 m of height counts like 2 km of distance (the weight is 2 and one metre of climb counts as ten metres of ground, `src/ui/locate.ts`), and both heights come from the map's own terrain. Your position stays in the page's memory: it is never sent anywhere, put in a link or stored. When a phone refuses without asking, the card says so, shows the browser's own error text and names the phone's location switch (`src/ui/locateText.ts`).
- A bar at the top holds the menu button, the coldest and warmest readings with the place each is in (press one to show it on the map), and the compass (press it to face north). The menu button opens a settings panel: a sheet from the bottom on a phone, a card at the left on a wide screen. It holds the units (°F or °C), the theme (light, the default, or dark; both remembered), the colour scale with a key, the layer switches, the height slider, the simulated weather, and buttons for the readings table and the Sources list. Readings refresh by themselves every 5 minutes. On the first load the values appear feed by feed, and the status line says how many feeds it is still reading.
- Simulated weather: snow, rain and fog, each Off, Min, Med or Max, set by hand in the settings panel. It is not the real weather and is not remembered. Snow and rain drift with the mean wind of the stations.
- The page's typeface is Inter by Rasmus Andersson (SIL Open Font License 1.1), bundled with the page.

## Where the data comes from

Every feed is read by your browser, live, with no key and no server of ours in between.

| Source | What it adds | Operator |
|---|---|---|
| [National Weather Service API](https://www.weather.gov/documentation/services-web-api) | Airports, plus citizen stations that report through CWOP/APRS | Government and citizen |
| [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) | MnDOT and WisDOT road sensors (air and pavement), river gauges, fire-weather stations; the committed list reaches the outer area (13 of its 33 stations lie outside the inner map) | Government and research |
| [Ambient Weather Network](https://ambientweather.net/) | About 100 privately owned backyard stations in the inner map, and more on the outer disc (a second, larger request about every 15 minutes) | Citizen |
| [NOAA CO-OPS](https://tidesandcurrents.noaa.gov/stationhome.html?id=9099064) | The Duluth harbor gauge: air and water temperature | Government |
| [USGS Water Services](https://waterservices.usgs.gov/) | River water temperature | Government |
| [Open-Meteo](https://open-meteo.com/) | The model estimate layer, the click-anywhere estimate, and the background of the continuous temperature field (a 17 by 17 point grid over the outer area, about every 90 minutes while Areas is on; the Model layer's 13 by 11 grid is asked for hourly while it is on; a page open all day stays under 9,000 of the provider's 10,000 free points a day, and skips the Model layer's request when a rolling 24 hour count says otherwise; the count lives in memory, per browser tab, so a reload starts it again) (CC BY 4.0) | Weather model, not a measurement |

Terrain: Mapzen/Tilezen terrain tiles hosted on AWS Open Data; elevation from USGS 3DEP and other public sources.

Aerial photo on the land: USGS National Agriculture Imagery Program (NAIP), public domain, fetched once from the USGS NAIPPlus image service and committed. Lake Superior keeps a painted colour, because the photo mosaic has seams and gaps over open water.

Unofficial areas and towns: the airport outline is from OpenStreetMap contributors (ODbL); the boundaries of Hermantown, Proctor, Rice Lake, Oliver, Esko and the townships are from the US Census Bureau TIGERweb service (public domain); the 9 neighborhoods of Superior, Wisconsin are from City of Superior and Douglas County, Wisconsin GIS (the layer publishes no licence); the outlines of the 14 unofficial districts (Canal Park, Miller Hill, the Craft District, the HART District, the Medical District, Goat Hill, Observation Hill, Rice's Point, Miller Creek, Parkwood, Harbor Highlands, the Airpark, Fremont and Indian Point, RiverWest) are drawn for this map between street intersections taken from OpenStreetMap contributors (ODbL).

Building footprints and heights: Overture Maps Foundation, with OpenStreetMap contributors and Microsoft (ODbL). Heights are modelled, not surveyed.

Airports (runways, taxiways, aprons and the modelled Duluth International buildings): OpenStreetMap contributors (ODbL), captured with `npm run capture:airports` and baked with `npm run build:airports`.

Neighborhood outlines: City of Duluth Planning Division (item licence field: CC BY-NC-ND), fetched once from the City's ArcGIS Online service and committed. Highways and railroads: US Census Bureau TIGER/Line, public domain. Bridges: OpenStreetMap contributors, ODbL. All three are fetched once and committed under `data/raw/`.

Areas beyond the 31 official neighborhoods (`npm run capture:areas`, then `npm run build:neighborhoods`): the airport's boundary comes from OpenStreetMap (`aeroway=aerodrome`, asked from Overpass with tags and geometry only, so no editor names or edit times are fetched or committed), and the towns and townships come from the Census TIGERweb Places and County Subdivisions layers (name and GEOID only), clipped to the map frame. A township has its place cut out of it, the City of Duluth itself is left out, and an area with less than 1 km2 inside the frame is dropped. The City of Superior, Wisconsin is its 9 official neighborhoods instead of one area: they come from the City and Douglas County GIS server (`npm run capture:areas -- --date YYYY-MM-DD --only superior-neighborhoods`; a read-only query for `OBJECTID` and `NBRHOOD` only, as WGS84 GeoJSON, with a strict schema), `NorthEnd`, `SouthEnd` and `Allouez\Itasca` get clean labels from an explicit table (a name the table does not know stops the bake), and their ids are 2000 plus the `OBJECTID`. Once they are cut out of the Census outline of Superior, under 3 km2 of land is left (the rest of the outline is bay water), so the bake drops that single area and writes the measure into the header as `replaced`; land is judged from the elevation grid, 0.6 m or more over the lake. Hermantown and the other towns stay one area each: no neighborhood layer exists for them. The unofficial districts have no public boundary: OpenStreetMap holds each only as a point. Their outlines are authored in `data/authored/areas-v3.json`, which records the author (a dated model id), the date and, per district, its OpenStreetMap point, a one-line basis and a ring of vertices. A vertex is either the crossing of two named streets or, only where no named crossing exists (a shore, a pier end), an explicit point with the reason. The streets come from one Overpass query for exactly the names the file uses, tags `name` and `highway` and geometry only (`npm run capture:areas -- --date YYYY-MM-DD --only streets-osm`, pinned as `data/raw/areas-streets-osm.json`). The bake resolves each crossing from that geometry (a pair that does not meet within 15 m stops it), draws straight lines between the vertices, and stops on a ring that crosses itself or two districts that overlap. The file is never edited (a change is a new version file), and its sha256 is in the header of the baked file. The earlier versions, `data/authored/areas-v1.geojson` (Miller Hill and Canal Park traced by eye) and `data/authored/areas-v2.json` (the same 14 districts before version 3 redrew Goat Hill, Miller Creek, Rice's Point and Canal Park), stay in the repository but are no longer read. Every area carries a kind (`official`, `unofficial`, `town-neighborhood`, `town`) and a rank; the area with the lowest rank that holds a point owns it, so the airport takes its readings from Duluth Heights.

Buildings: the Overture Maps release 2026-11-18.0 (credited above). Only the baked records and the capture manifest (`data/raw/buildings-inputs.json`) are committed.

Property records: the Property layer shows public records of St. Louis County (lot records, with owner names, mailing addresses and values, and tax records) and of the City of Duluth (rental licences, inspections and wrecking permits). Its Licensed premises mode puts the liquor licences of the city council's yearly renewal list on lots, by an address note, by the name of a place on OpenStreetMap or by a council record, and says plainly which ones could not be placed; occupant capacity is not published as data, so it is not shown. The records are not stored in this repository: `data/cache/` and the baked files `public/property/parcels.json`, `parcels-table.json`, `building-parcels.bin`, `changes.json` and `premises.json` are git-ignored. The update workflow builds them. `.github/workflows/update.yml` runs once a day: it restores the last cached copy, runs `npm run refresh:property -- --date YYYY-MM-DD`, saves the cache whatever the result, and starts the deploy when the baked files changed. The command asks a publisher for a record set only when the cached copy is missing or more than 7 days old, one request at a time, so a copy is read again on the first run after its seventh day and most runs make no request. The deploy (`.github/workflows/pages.yml`, on every push to `main` and when the update workflow starts it) only restores the cache and publishes the baked files; with no cache it publishes the site without them and its summary says so. If a refresh fails, the cache keeps what it had, the job summary says which step failed, and the panel says when the copy is past its refresh date. For a local build, run `npm run refresh:property -- --date YYYY-MM-DD` and then `npm run dev`.

Icons: [Material Symbols](https://fonts.google.com/icons) by Google, Apache License 2.0. The few icons the page uses are bundled into it as inline SVG from the `@material-symbols/svg-400` package at build time; the page loads nothing from an icon or font host.

### How readings are treated

- A reading older than 90 minutes is drawn dimmed. A reading older than 24 hours is left out and counted.
- A reading is marked with a `?` and kept out of the colour scale when it is more than 10 °C away from the median of its eight nearest neighbours, or more than 5 °C away while fewer than two of those neighbours read within 3 °C of it. The second test keeps a lone faulty station from slipping through and spares a station on one side of a real lake-breeze front. A station with fewer than three neighbours within 10 km is never marked. A marked reading is still shown.
- The same station seen through two sources becomes one pin that lists both readings. Nothing is merged away.
- The Sources list in the settings panel shows, per feed, how many stations answered, how many had no temperature, and how many could not be reached. A feed that fails says so; it never looks like a feed that found nothing.
- Citizen station readings are unverified. A sensor on a sunny wall reads high.

### What is not included, and why

Tempest, Weather Underground, PurpleAir, Netatmo and Synoptic each refuse a request without a private key, and a static public page cannot keep a key secret. The maintainer decided on 2026-11-30 to keep them out. See [issue #3](https://github.com/LampaGJ/duluth-temp/issues/3).

### Known limits

- Airport building sizes are mostly estimates, not surveyed.
- The towns around Duluth (Hermantown, Proctor, Cloquet and the others) are one area each. Three searches found no public neighborhood outlines inside them; the last one read all 1,195 items of the regional planning commission's catalogue and the state catalogue. One Wisconsin catalogue refused automated search and stays unsearched.
- The outlines of the 14 unofficial districts are drawn from street crossings: a believable reading, not a survey. Confidence is low for Goat Hill and Miller Creek, because no source gives a boundary.
- The ground photo is sharper inside the inner map than outside, so a faint change in sharpness can show at the edge.
- In the Snow weather effect, the thin wall at the inner map's edge takes no snow.
- Frame rate on a real phone was not measured. Checks ran in a desktop browser at phone size and in a phone simulator; the maintainer confirmed on their own phone that trees show.
- The click-anywhere number, the Model layer, the area estimates (marked `~`) and the shading outside the areas are model estimates, not thermometer readings.

## Run it

```sh
npm install
npm run dev        # local dev server
npm test           # unit tests
npm run lint       # ESLint, zero warnings allowed (npm run lint:fix applies the safe fixes)
npm run format     # Prettier writes the whole repository (npm run format:check only checks, as CI does)
npm run build      # type-check and build to dist/
```

Requires Node 22.18 or later.

Committed scripts produce the checked-in data files. Each is deterministic and takes its date as an argument instead of reading the clock.

One command runs every update. `npm run update -- --date YYYY-MM-DD` decides from each source's interval what is due, fetches it through one engine (one request at a time per host, the host's pace and retry rules, a journal that a stopped run resumes from), pins the answer all or nothing with a hash manifest, and re-bakes what depends on it. Narrow it with `--class weekly|quarterly|...` or `--only key,key`; add `--plan` to see what it would ask, how many requests, about how many bytes and at least how long, with no request. `npm run update:status -- --date YYYY-MM-DD` lists every source: fresh until, or due since. `npm run update:explain -- <key>` explains one source: publisher, host rules, first request, last capture, guard, and the bakes that read it. Every source is declared once, in `scripts/lib/update/registry.mjs`. The `capture:*` scripts below are thin entry points to the same engine, with the arguments they always had; only the two manual-only sources (the lidar canopy and the aerial photo) still use their own script.

```sh
npm run capture:terrain-tiles -- --date YYYY-MM-DD # data/cache/terrain-tiles + data/raw/terrain-tiles-inputs.json (the 28 elevation tiles, through the updater; only when the elevation should be re-read)
npm run build:terrain                          # public/terrain/duluth*.png + duluth*.json (inner and outer; reads only the pinned tiles, makes no request)
npm run build:imagery   -- --date YYYY-MM-DD # public/terrain/duluth*-photo.jpg + .json (aerial photo)
npm run build:canopy    -- --date YYYY-MM-DD # data/raw/canopy-*.png (lidar canopy cover and height; needs PDAL and GDAL)
npm run build:canopy-map                       # public/terrain/duluth-canopy.png + .json, duluth-outer-canopy.png + .json (forest texture; the page also generates its tree sprites from it; the outer map's cover is blended toward the inner map's near the inner map's edge, where the two lidar reads differ by a fifth)
npm run capture:inventory -- --date YYYY-MM-DD # src/data/inventory.json (which stations exist)
npm run capture:fixtures  -- --date YYYY-MM-DD # test/fixtures/ (re-running needs matching test updates)
npm run capture:neighborhoods -- --date YYYY-MM-DD # data/raw/neighborhoods.geojson + neighborhoods-city-inputs.json (City of Duluth neighborhood outlines, through the updater)
npm run capture:areas     -- --date YYYY-MM-DD # data/raw/areas-*.json|geojson + one manifest per source (towns, Superior neighborhoods and street geometry for the unofficial districts and the airport outline, through the updater); add --only <source keys> to re-capture some
npm run build:neighborhoods                    # public/terrain/duluth-neighborhoods.json (all 84 areas in grid pixels, with label placement)
npm run capture:lines     -- --date YYYY-MM-DD # data/raw/lines-*.geojson|json + roads-rail-tiger-inputs.json, bridges-osm-inputs.json (TIGER roads, rail and Lake Avenue, OpenStreetMap bridges, through the updater); add --only <source keys> (roads-rail-tiger, bridges-osm) to re-capture one
npm run build:lines                            # public/terrain/duluth-lines.json (highways, rail by operator, bridges, water spans)
npm run capture:buildings  -- --date YYYY-MM-DD # data/raw/buildings-inputs.json + data/cache/buildings-overture.ndjson (Overture Maps building footprints; the cache is not committed; needs DuckDB)
npm run build:buildings                        # public/terrain/duluth-buildings.bin + .json (8-byte building records, largest first)
npm run capture:airports   -- --date YYYY-MM-DD # data/raw/airports-osm.json + airports-osm-inputs.json (OpenStreetMap runways, taxiways, aprons and airport buildings, through the updater)
npm run build:airports                         # public/terrain/duluth-airports.json (runways, taxiways, aprons and the modelled Duluth International buildings)
npm run refresh:property -- --date YYYY-MM-DD  # data/cache/ + public/property/parcels*.json, building-parcels.bin, changes.json, premises.json (public property records, only when the cache is missing or older than 7 days; git-ignored)
npm run capture:liquor-licences -- --date YYYY-MM-DD # data/cache/liquor-licences.json + data/raw/liquor-licences-inputs.json (the council's yearly liquor licence list; the refresh runs it)
npm run capture:places -- --date YYYY-MM-DD    # data/cache/places-osm.json + data/raw/places-inputs.json (named OpenStreetMap places, one Overpass request; the refresh runs it)
```

The station list refreshes itself. `.github/workflows/update.yml` checks it every day, before the property refresh, through `npm run update -- --only station-inventory`, which fetches the lists only once the committed copy is more than 7 days old, so they are read weekly (and on demand from the Actions tab, where `force` fetches them at once). A fetch that found the same stations commits only the new capture date, so the 7 days start again. Otherwise the updater's guard (the rule of `scripts/lib/inventory-diff.mjs`) compares the new list with the committed one and refuses the change when NWS or IEM loses more than 20 percent of its stations, or a network is left with none, because a partial outage upstream must not empty the map. A refusal commits nothing, is named in the job summary and fails the job at its end, after the property records were refreshed. An accepted change runs the tests, commits only `src/data/inventory.json` as `github-actions[bot]` with the updater's change counts, pushes to `main` and starts the Pages workflow. Started by hand with class `quarterly`, the same workflow runs the quarterly sources through `npm run update`, commits nothing, and uploads the run report and the list of changed pinned files for a person to review and commit.

## How it is put together

- `src/contract.ts` is the one shared contract between the data layer and the map.
- `src/data/` reads each feed, parses it with a [Zod](https://zod.dev/) schema at the boundary, and merges readings into stations.
- `src/scene/` is the [three.js](https://threejs.org/) terrain, pins and labels. `src/ui/` is the panels. No UI framework.
- `.github/workflows/pages.yml` tests, restores the property cache, builds and deploys to GitHub Pages on every push to `main` and when the update workflow starts it.
- `.github/workflows/update.yml` checks the property records and the station inventory every day, fetches each only once its 7 days are past, and starts the deploy when something changed.

## Read more

- [What it does](docs/public/what-it-does.md)
- [How we built it](docs/public/how-we-built-it.md)
- [The Claude Code setup behind it](docs/public/claude-code-setup.md)
- [Datasets index](docs/datasets.md): every dataset the project gathers, who publishes it, what it is for, its fields, counts, joins, freshness and terms
- [Data-seams map](docs/contract-seams.html): every place outside data enters the project and whether it is checked there. At its first run it lists 86 crossings: 35 are checked so that a failure stops the data and shows, 17 are checked but a failure only warns or skips a record, and the rest are open gaps, ranked in the file. `node scripts/build-contract-seams.mjs` regenerates it, and a test fails when it is stale
- [Schema and artifact registry](docs/schema-registry.md): every data file, feed response and capture or bake script, with why it exists, what it does, and who writes and reads it. `node scripts/build-schema-registry.mjs` regenerates it from the TSDoc tags in the source, and a test fails when it is stale

## Licence

MIT. See [LICENSE](LICENSE). Data belongs to its sources; follow their terms when you reuse it.
