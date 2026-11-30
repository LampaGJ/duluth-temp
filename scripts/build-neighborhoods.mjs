#!/usr/bin/env node
// @manipulation build-neighborhoods
//   in:     the pinned City of Duluth response data/raw/neighborhoods.geojson (31 official neighborhoods; sha256 checked against data/raw/neighborhoods-city-inputs.json),
//           the pinned area captures data/raw/areas-airport-osm.json (sha256 checked against data/raw/areas-inputs.json, the old areas manifest: only its aerodrome entry is read now) and
//           data/raw/areas-towns-{places,cdp,cousub}.geojson (sha256 checked against data/raw/places-census-inputs.json),
//           the pinned capture data/raw/areas-superior-neighborhoods.geojson (the 9 official neighborhoods of the City of Superior, WI; sha256 checked against data/raw/neighborhoods-superior-inputs.json),
//           the authored district definition data/authored/areas-v3.json (14 districts, Canal Park and Miller Hill among them, each a ring of street
//           intersections; its sha256 goes into the output header) and the pinned OpenStreetMap street capture data/raw/areas-streets-osm.json it is
//           resolved against (sha256 checked against data/raw/district-streets-osm-inputs.json). data/authored/areas-v2.json (the same 14 districts with the older outlines of
//           Goat Hill, Miller Creek, Rice's Point and Canal Park) and data/authored/areas-v1.geojson (the traced outlines of Miller Hill and Canal Park) stay in
//           the repository unedited and are no longer read,
//           public/terrain/duluth.json (the inner elevation grid: zoom, originPx, width, height, waterLevelM) and public/terrain/duluth.png (its elevations, to tell land from bay water)
//           (the manifests are updater manifests, parsed with their schema through scripts/lib/update/pinned.mjs; the sidecar with the page's TerrainJsonSchema, scripts/lib/bake-gate.mjs)
//   out:    public/terrain/duluth-neighborhoods.json (every area in inner-grid pixel space, 1/8 pixel integers, with a label anchor and long axis for each; parsed with the page's own
//           NeighborhoodsJsonSchema before it is written, and nothing is written if the page could not read it)
//   effect: reduces (about 40,000 outline points become a few thousand: clip to the grid, Douglas-Peucker at 12 m, then rounding to 1/8 pixel; rings under 3 points are
//           dropped, holes are kept; the area of an official or unofficial area is measured on the sphere from the raw outline, before any clipping or simplification, and the
//           area of a town from its clipped outline in pixels; a town under MIN_TOWN_KM2 inside the grid is left out; a town that another source's areas replace
//           is left out when under KEEP_REMAINDER_KM2 of land is left of it, the numbers going in the header as `replaced`)
// @pocTriage: not a throwaway. This is the committed, deterministic area bake, wired as `npm run build:neighborhoods` in package.json; nothing further to promote.
//
//   node scripts/build-neighborhoods.mjs
//
// KINDS AND PRECEDENCE. Every area has a `kind`: `official` (the City's 31 neighborhoods), `unofficial` (inside Duluth, drawn over the official polygon
// under it: the airport and the 14 districts of data/authored/areas-v3.json), `town-neighborhood` (a neighborhood of a town outside Duluth: the 9 of Superior, WI, which replace the single
// Superior area) or `town` (outside Duluth: a place or a township from the Census). KIND_PRECEDENCE below is the ONE place
// the order is defined: a point belongs to the area of the lowest rank that holds it (rank = the index of its kind), so a more specific area wins over the
// area it sits in. The page reads the rank from each area and never knows the order itself. A new kind is added to KIND_PRECEDENCE before the kind it
// sits in, to AREA_KINDS in src/scene/neighborhoodData.ts and to AREA_KIND_TITLES in src/scene/hoods.ts.
//
// SOURCES. SOURCES is the list of polygon sources; each is a function that checks its pinned inputs and returns `{ source, drafts }` (the header entry that
// credits it and its areas as lon/lat polygons, and optionally `replaces`, the names of towns its areas stand in for). To add a source, write one such function
// and put it in the list; nothing else in this file changes.
// Ids never collide: the City's IDs are 1 to 31, an unofficial area has a fixed id from UNOFFICIAL_IDS (1001 and up), a town neighborhood has 2000 plus its
// source OBJECTID (2001 to 2999), and a town takes its Census GEOID (7 digits for a place, 10 for a county subdivision, so at least 1,000,000).
//
// TOWNS. Every place (incorporated, or census designated) and every county subdivision (township, Wisconsin town) of the Census layers that touches the grid,
// except the City of Duluth itself (the official polygons cover it) and the "not defined" water subdivisions. Where a place and a county subdivision overlap,
// the place wins: a subdivision with the name of a place is dropped (the same ground), and a place that lies inside another subdivision is cut out of it as a hole.
// A place that only partly overlaps a subdivision stops the bake (nothing here can cut it cleanly). The grid is the map frame: everything is clipped to it.
//
// PIXEL SPACE. x east and y south, in pixels of the inner elevation grid measured from the crop's north-west corner, so a point on
// this file's map lies on the same ground as the terrain. The projection is `lonLatToGlobalPx` of src/geo.ts. Stored coordinates are
// integers of 1/8 pixel (about 6.5 m). A ring is flat [x0, y0, x1, y1, ...] and closed implicitly; the outer ring comes first, then holes.
//
// LABEL PLACEMENT. `anchor` is the pole of inaccessibility of the largest polygon (the interior point farthest from the outline), found by
// the grid-refinement search in scripts/lib/vector.mjs on the stored (rounded) outline, so it is inside the stored polygon. An area that sits under a
// higher-precedence one (Duluth Heights under the airport) leaves that area's outline out of its ground for this search (and for the label room), so its
// flag stands where the area still owns the ground. `angleDeg` is the long axis from a principal-axis fit of that polygon's outline, in (-90, 90] clockwise from east: text along it reads left to
// right on a north-up map. `lengthKm` and `widthKm` are the chords through the anchor along and across that axis, which is how much room a label has.
//
// DETERMINISM. No clock, no Math.random, no network. The same inputs give the same bytes. The output is refused when it passes MAX_BYTES.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { clipRingToRect, landRemainder, parseAirportFile, parseSuperiorNeighborhoods, parseTigerAreas, poleExcluding, ringWithinRing, superiorNeighborhoodLabel } from './lib/areas.mjs';
import { overlapAreaKm2, parseDistrictDefinition, parseStreetFile, resolveRing, ringSelfIntersects } from './lib/districts.mjs';
import { assertPageCanRead, parseTerrainSidecar } from './lib/bake-gate.mjs';
import { parseNeighborhoodsGeoJson } from './lib/geojson.mjs';
import { parseInputsManifest } from './lib/inputs-manifest.mjs';
import { NeighborhoodsJsonSchema, TerrainJsonSchema } from './lib/page-schemas.mjs';
import { terrariumMetres } from './lib/terrarium.mjs';
import { readSourcePin } from './lib/update/pinned.mjs';
import {
  dequantise,
  distanceToRings,
  extentThrough,
  gridProjector,
  metresPerPixel,
  normaliseAxisDeg,
  pointInRings,
  polylabel,
  principalAxisDeg,
  quantise,
  ringArea,
  simplifyRing,
  sphericalRingAreaKm2,
} from './lib/vector.mjs';

const MAX_BYTES = 160_000;
const SIMPLIFY_M = 12;
const POLYLABEL_PRECISION_PX = 0.02;
/** A town with less than this much of its area inside the map frame is left out (a sliver the size of a few blocks). */
const MIN_TOWN_KM2 = 1;
/** Two outlines closer than this many pixels (about 20 m) along a shared edge touch; they do not overlap. */
const TOUCH_PX = 0.4;

/** The kinds in the order they win a point: first wins. Each area's `rank` is its kind's index here. */
const KIND_PRECEDENCE = ['unofficial', 'official', 'town-neighborhood', 'town'];
const rankOfKind = (kind) => {
  const rank = KIND_PRECEDENCE.indexOf(kind);
  if (rank < 0) throw new Error(`kind ${kind} is not in KIND_PRECEDENCE`);
  return rank;
};

/**
 * The ids of the unofficial areas, by the key the source gives them. A new unofficial area needs an id here (the bake stops without one).
 * Fixed and never reused: 1001 to 1003 are the first three; 1004 and up are the districts added with data/authored/areas-v2.json (and kept in v3), in the
 * order the maintainer's request listed them. A new district takes the next free number at the end.
 */
const UNOFFICIAL_IDS = new Map([
  ['airport', 1001],
  ['canal-park', 1002],
  ['miller-hill', 1003],
  ['craft-district', 1004],
  ['hart-district', 1005],
  ['medical-district', 1006],
  ['goat-hill', 1007],
  ['observation-hill', 1008],
  ['rices-point', 1009],
  ['miller-creek', 1010],
  ['parkwood', 1011],
  ['harbor-highlands', 1012],
  ['airpark', 1013],
  ['fremont-indian-point', 1014],
  ['riverwest', 1015],
]);
/** A `cross` vertex whose two streets come within this many metres counts as their meeting (a shared node, or a way that stops short). */
const CROSS_SNAP_M = 15;
/** Two unofficial areas may share more than this much ground only by mistake: the bake stops. Neighbours that share an edge share none. */
const SLIVER_KM2 = 0.005;
/** Sampling step of that overlap measure, in pixels of the grid (about 13 m). */
const OVERLAP_STEP_PX = 0.25;
/** A neighborhood of a town takes the id 2000 plus its source OBJECTID (1 to 999): above the unofficial ids (1001 and up) and below every Census GEOID (7 digits or more). */
const TOWN_NEIGHBORHOOD_ID_BASE = 2000;
/** The town whose neighborhoods the City of Superior's layer gives; its single area gives way (see `replaces` below). */
const SUPERIOR_TOWN_NAME = 'Superior city';
/**
 * A town the neighborhoods replace is dropped when less than this much LAND is left of its outline after they are cut out of it. The
 * Census outline of a harbor city includes bay water, so water does not count: the ground is the page's own water notion, a point
 * less than WATER_ABOVE_M over the lake level is water (`wxWater` in src/scene/weatherGlsl.ts: 0.6 m, and the lake is flat, so the slope test never differs).
 * A town with more land than this left needs a real cut-out (a polygon difference) the bake does not have, so it stops instead of guessing.
 */
const KEEP_REMAINDER_KM2 = 3;
const WATER_ABOVE_M = 0.6;
/** Sampling step of the remainder measure, in pixels of the grid (about 13 m). */
const REMAINDER_STEP_PX = 0.25;

/**
 * The authored district definition in use. It is never edited: a change is a new version file, and this name moves to it.
 * data/authored/areas-v2.json and data/authored/areas-v1.geojson (Miller Hill and Canal Park traced by eye) stay in the repository unedited and are no longer read.
 */
const AUTHORED_FILE = 'data/authored/areas-v3.json';
const STREET_FILE = 'data/raw/areas-streets-osm.json';
const AUTHORED_CREDIT = 'District outlines drawn for this map between street intersections taken from OpenStreetMap';

/** Display names that differ from the City's `NAME`; every other name is shown as it is. */
const LABELS = new Map([
  ['CBD', 'Downtown'],
  ['Morley Hts/Parkview', 'Morley Heights / Parkview'],
  ['Fond Du Lac', 'Fond du Lac'],
]);

const here = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Read a pinned input and stop when it no longer matches the manifest entry that pins it. */
function pinned(file, entry) {
  const bytes = readFileSync(here(file));
  if (sha256(bytes) !== entry.sha256 || bytes.length !== entry.bytes) {
    console.error(`STOP: ${file} does not match its manifest (sha256 ${sha256(bytes)}, manifest ${entry.sha256}). Re-run the capture, or restore the file.`);
    process.exit(1);
  }
  return bytes;
}
const geoPolygons = (geometry) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates);

// ---- the sources ---------------------------------------------------------------------------------------------------------

/** The pin of a registry source the updater fetches: its updater manifest, parsed with its schema (scripts/lib/update/pinned.mjs). */
const pinOf = (key) => readSourcePin(key, { readText: (rel) => (existsSync(here(rel)) ? readFileSync(here(rel), 'utf8') : null) });

function officialSource() {
  const manifest = pinOf('neighborhoods-city');
  const collection = parseNeighborhoodsGeoJson(pinned('data/raw/neighborhoods.geojson', manifest).toString('utf8'));
  const drafts = [...collection.features]
    .sort((a, b) => a.properties.ID - b.properties.ID)
    .map((f) => ({
      id: f.properties.ID,
      name: f.properties.NAME,
      label: LABELS.get(f.properties.NAME) ?? f.properties.NAME,
      kind: 'official',
      prep: 'in',
      geoPolys: geoPolygons(f.geometry),
    }));
  const source = {
    name: 'official',
    kind: 'official',
    inputs: [{ file: manifest.file, sha256: manifest.sha256 }],
    capturedOn: manifest.capturedOn,
    credit: manifest.credit,
    licence: manifest.licence,
  };
  return { source, drafts };
}

// The aerodrome is the one area source still pinned by the old areas manifest: its capture through the updater found the outline moved by three nodes (the
// Airport area is a baked neighborhood), so the pinned file and this manifest were kept and the registry entry is not flipped (see `aerodrome-osm` in
// scripts/lib/update/registry.mjs).
function airportSource() {
  const manifest = parseInputsManifest(readFileSync(here('data/raw/areas-inputs.json'), 'utf8'), 'data/raw/areas-inputs.json', 'duluth-areas-inputs');
  const entry = manifest.files.find((e) => e.file === 'data/raw/areas-airport-osm.json');
  if (!entry) throw new Error('data/raw/areas-inputs.json has no entry for the airport file');
  const way = parseAirportFile(pinned(entry.file, entry).toString('utf8')).elements[0];
  const ring = way.geometry.map((g) => [g.lon, g.lat]);
  const drafts = [{ id: UNOFFICIAL_IDS.get('airport'), name: 'Airport', label: 'Airport', kind: 'unofficial', prep: 'at the', geoPolys: [[ring]] }];
  const source = { name: 'airport', kind: 'unofficial', inputs: [{ file: entry.file, sha256: entry.sha256 }], capturedOn: manifest.capturedOn, credit: entry.credit, licence: entry.licence };
  return { source, drafts };
}

/**
 * The districts: each outline is a ring of street intersections (and a few explicit points on shores and lot edges) from the authored
 * definition, resolved against the pinned OpenStreetMap street capture (scripts/lib/districts.mjs). A pair of streets that does not meet
 * within CROSS_SNAP_M stops the bake, naming the district and the pair; so does a ring that crosses itself (checked in pixels below).
 */
function districtSource() {
  const bytes = readFileSync(here(AUTHORED_FILE));
  const data = parseDistrictDefinition(bytes.toString('utf8'));
  const entry = pinOf('district-streets-osm');
  if (entry.file !== STREET_FILE) throw new Error(`${entry.file} is not the street file ${STREET_FILE}`);
  const ways = parseStreetFile(pinned(entry.file, entry).toString('utf8')).elements;
  const drafts = data.districts.map((d) => {
    const id = UNOFFICIAL_IDS.get(d.key);
    if (id === undefined) throw new Error(`district ${d.key} has no id in UNOFFICIAL_IDS`);
    const ring = resolveRing(d, ways, CROSS_SNAP_M);
    return { id, name: d.label, label: d.label, kind: 'unofficial', prep: d.prep, geoPolys: [[[...ring, ring[0]]]] };
  });
  const source = {
    name: 'districts',
    kind: 'unofficial',
    inputs: [
      { file: AUTHORED_FILE, sha256: sha256(bytes) },
      { file: entry.file, sha256: entry.sha256 },
    ],
    capturedOn: data.date,
    credit: `${AUTHORED_CREDIT} (${entry.credit}, ${entry.licence})`,
    licence: 'MIT (this repository)',
    author: data.author,
  };
  return { source, drafts };
}

/** "Hermantown city" to "Hermantown", "Midway township" to "Midway Township", "Superior town" to "Town of Superior"; a village keeps the bare name unless another area has it. */
function townLabel(name) {
  const m = /^(.+) (city|CDP|village|township|town)$/.exec(name);
  if (!m) return name;
  const [, base, lsad] = m;
  if (lsad === 'township') return `${base} Township`;
  if (lsad === 'town') return `Town of ${base}`;
  return base;
}

function townSource() {
  const manifest = pinOf('places-census');
  const read = (file) => {
    const entry = manifest.files.find((e) => e.file === file);
    if (!entry) throw new Error(`data/raw/places-census-inputs.json has no entry for ${file}`);
    return { entry, features: parseTigerAreas(pinned(file, entry).toString('utf8')).features };
  };
  const places = read('data/raw/areas-towns-places.geojson');
  const cdps = read('data/raw/areas-towns-cdp.geojson');
  const cousubs = read('data/raw/areas-towns-cousub.geojson');
  const notDuluth = (f) => f.properties.NAME !== 'Duluth city';
  const placeFeatures = [...places.features, ...cdps.features].filter(notDuluth);
  const placeNames = new Set(placeFeatures.map((f) => f.properties.NAME));
  const subdivisions = cousubs.features.filter((f) => notDuluth(f) && !f.properties.NAME.startsWith('County subdivisions not defined') && !placeNames.has(f.properties.NAME));
  const toDraft = (f) => ({ id: Number(f.properties.GEOID), name: f.properties.NAME, label: townLabel(f.properties.NAME), kind: 'town', prep: 'in', geoPolys: geoPolygons(f.geometry) });
  const placeDrafts = placeFeatures.map(toDraft);
  // A subdivision gives way to every place: any place inside it is cut out of it.
  const subdivisionDrafts = subdivisions.map((f) => ({ ...toDraft(f), yieldsTo: placeDrafts.map((d) => d.id) }));
  const drafts = [...placeDrafts, ...subdivisionDrafts].sort((a, b) => a.id - b.id);
  // A village that shares its bare name with another area ("Superior village" and "Superior city") is written out.
  const bare = new Map();
  for (const d of drafts) bare.set(d.label, (bare.get(d.label) ?? 0) + 1);
  for (const d of drafts) if (/ village$/.test(d.name) && (bare.get(d.label) ?? 0) > 1) d.label = `Village of ${d.label}`;
  const source = {
    name: 'towns',
    kind: 'town',
    inputs: [places.entry, cdps.entry, cousubs.entry].map((e) => ({ file: e.file, sha256: e.sha256 })),
    capturedOn: manifest.capturedOn,
    credit: 'US Census Bureau TIGERweb',
    licence: 'public domain',
  };
  return { source, drafts };
}

/**
 * The 9 official neighborhoods of the City of Superior, Wisconsin. Their names are mapped to labels by SUPERIOR_NEIGHBORHOOD_LABELS (a raw name that is
 * not listed stops the bake). `replaces` names the town area they stand in for. The elevation grid is an input too: the decision to drop that town depends on it.
 */
function superiorNeighborhoodSource() {
  const entry = pinOf('neighborhoods-superior');
  const collection = parseSuperiorNeighborhoods(pinned(entry.file, entry).toString('utf8'));
  const drafts = [...collection.features]
    .sort((a, b) => a.properties.OBJECTID - b.properties.OBJECTID)
    .map((f) => {
      if (!(f.properties.OBJECTID >= 1 && f.properties.OBJECTID <= 999))
        throw new Error(`Superior neighborhood ${f.properties.NBRHOOD}: the OBJECTID ${f.properties.OBJECTID} is outside 1 to 999, so its id would leave the 2001 to 2999 range`);
      return {
        id: TOWN_NEIGHBORHOOD_ID_BASE + f.properties.OBJECTID,
        name: f.properties.NBRHOOD,
        label: superiorNeighborhoodLabel(f.properties.NBRHOOD),
        kind: 'town-neighborhood',
        prep: 'in',
        geoPolys: geoPolygons(f.geometry),
      };
    });
  const source = {
    name: 'superior-neighborhoods',
    kind: 'town-neighborhood',
    inputs: [
      { file: entry.file, sha256: entry.sha256 },
      { file: 'public/terrain/duluth.png', sha256: sha256(readFileSync(here('public/terrain/duluth.png'))) },
    ],
    capturedOn: entry.capturedOn,
    credit: entry.credit,
    licence: entry.licence,
  };
  return { source, drafts, replaces: [SUPERIOR_TOWN_NAME] };
}

/** Every source of polygons. Add a source here and the rest of the bake takes its areas like any other. */
const SOURCES = [officialSource, airportSource, districtSource, townSource, superiorNeighborhoodSource];

// ---- the grid ------------------------------------------------------------------------------------------------------------

const gridJson = parseTerrainSidecar(TerrainJsonSchema, readFileSync(here('public/terrain/duluth.json'), 'utf8'), 'public/terrain/duluth.json');
const grid = { zoom: gridJson.zoom, originPx: { x: gridJson.originPx.x, y: gridJson.originPx.y }, width: gridJson.width, height: gridJson.height };
const project = gridProjector(grid);
const mPerPx = metresPerPixel(grid);
const kmPerPx = mPerPx / 1000;
const tolPx = SIMPLIFY_M / mPerPx;

const openGeo = (ring) => {
  const last = ring[ring.length - 1];
  return last[0] === ring[0][0] && last[1] === ring[0][1] ? ring.slice(0, -1) : ring;
};

/** A pixel ring to a stored ring: simplified, rounded to 1/8 pixel, consecutive repeats removed. Null under three points. */
function storeRing(px) {
  const q = simplifyRing(px, tolPx).map(([x, y]) => [quantise(x), quantise(y)]);
  const out = [];
  for (const p of q) {
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return out.length >= 3 ? out : null;
}

const toPx = (ring) => ring.map(([x, y]) => [dequantise(x), dequantise(y)]);
const round = (v, places) => Math.round(v * 10 ** places) / 10 ** places;
const polygonAreaPx = (rings) => Math.abs(ringArea(rings[0])) - rings.slice(1).reduce((s, r) => s + Math.abs(ringArea(r)), 0);

// ---- read, clip -----------------------------------------------------------------------------------------------------------

const sources = [];
let drafts = [];
/** Towns that another source's areas stand in for: `{ name, by }`, `by` being the ids of the areas that replace it. */
const replacements = [];
for (const make of SOURCES) {
  const made = make();
  sources.push(made.source);
  drafts.push(...made.drafts);
  for (const name of made.replaces ?? []) replacements.push({ name, by: made.drafts.map((d) => d.id) });
}
{
  const ids = new Set();
  for (const d of drafts) {
    if (!Number.isSafeInteger(d.id)) throw new Error(`area ${d.name}: the id is not an integer`);
    if (ids.has(d.id)) throw new Error(`two areas share the id ${d.id} (${d.name})`);
    ids.add(d.id);
  }
}

for (const d of drafts) {
  // Spherical area of the raw outline (official and unofficial areas lie inside the frame, so clipping changes nothing for them).
  d.rawAreaKm2 = d.geoPolys.reduce((s, poly) => s + sphericalRingAreaKm2(poly[0]) - poly.slice(1).reduce((t, h) => t + sphericalRingAreaKm2(h), 0), 0);
  // Projected, clipped to the frame (an outer ring that leaves nothing inside drops its polygon).
  d.pxPolys = [];
  for (const poly of d.geoPolys) {
    const [outer, ...holes] = poly.map((ring) =>
      clipRingToRect(
        openGeo(ring).map(([lon, lat]) => project(lon, lat)),
        grid.width,
        grid.height,
      ),
    );
    // A polygon whose outer ring has nothing inside the frame is gone; a hole clipped away entirely is gone too.
    if (outer && outer.length >= 3) d.pxPolys.push([outer, ...holes.filter((r) => r.length >= 3)]);
  }
}

// The unofficial areas: no ring may cross itself, and no two may share more than a sliver of ground (they all have the same rank, so an
// overlap would leave the owner of a point to the order of the file).
{
  const unofficial = drafts.filter((d) => d.kind === 'unofficial');
  for (const d of unofficial) for (const rings of d.pxPolys) if (ringSelfIntersects(rings[0])) throw new Error(`unofficial area ${d.name}: its outline crosses itself`);
  for (let i = 0; i < unofficial.length; i++)
    for (let j = i + 1; j < unofficial.length; j++)
      for (const a of unofficial[i].pxPolys)
        for (const b of unofficial[j].pxPolys) {
          const km2 = overlapAreaKm2(a[0], b[0], kmPerPx, OVERLAP_STEP_PX);
          if (km2 > SLIVER_KM2) throw new Error(`unofficial areas ${unofficial[i].name} and ${unofficial[j].name} overlap by ${round(km2, 4)} km2 (limit ${SLIVER_KM2})`);
        }
}

// A town with too little of itself inside the frame is left out, before anything is cut from or by it.
const dropped = [];
drafts = drafts.filter((d) => {
  if (d.kind !== 'town') return true;
  const km2 = d.pxPolys.reduce((s, rings) => s + polygonAreaPx(rings), 0) * kmPerPx * kmPerPx;
  d.frameAreaKm2 = km2;
  if (km2 < MIN_TOWN_KM2) {
    dropped.push(`${d.name} (${round(km2, 2)} km2)`);
    return false;
  }
  return true;
});

// Place wins: a place inside a subdivision is cut out of it as a hole.
const byId = new Map(drafts.map((d) => [d.id, d]));
for (const d of drafts) {
  for (const otherId of d.yieldsTo ?? []) {
    const other = byId.get(otherId);
    if (!other) continue; // the place was dropped as a sliver
    for (const otherRings of other.pxPolys) {
      const outer = otherRings[0];
      let cut = false;
      for (const rings of d.pxPolys) {
        if (ringWithinRing(outer, rings[0])) {
          rings.push(outer);
          cut = true;
          break;
        }
      }
      // Neighbours share an edge that two generalised outlines draw a few metres apart: only a vertex well inside means an overlap.
      if (!cut && d.pxPolys.some((rings) => outer.some(([x, y]) => pointInRings(x, y, [rings[0]]) && distanceToRings(x, y, [rings[0]]) > TOUCH_PX))) {
        throw new Error(`${other.name} only partly overlaps ${d.name}: the bake cannot cut a place out of a subdivision it crosses`);
      }
    }
  }
}

// A town that other areas stand in for: cut them out of it and see what land is left. Done after the places are cut out of the
// subdivisions, so a subdivision keeps the hole of the town it surrounds when that town goes.
const replaced = [];
if (replacements.length > 0) {
  const gridPng = PNG.sync.read(readFileSync(here('public/terrain/duluth.png')));
  if (gridPng.width !== grid.width || gridPng.height !== grid.height) throw new Error('public/terrain/duluth.png does not have the size of the grid in public/terrain/duluth.json');
  const waterLevelM = gridJson.waterLevelM;
  if (!Number.isFinite(waterLevelM)) throw new Error('public/terrain/duluth.json has no waterLevelM');
  const isLand = (x, y) => {
    const at = (Math.min(grid.height - 1, Math.max(0, Math.floor(y))) * grid.width + Math.min(grid.width - 1, Math.max(0, Math.floor(x)))) * 4;
    return terrariumMetres(gridPng.data[at], gridPng.data[at + 1], gridPng.data[at + 2]) - waterLevelM >= WATER_ABOVE_M;
  };
  for (const { name, by } of replacements) {
    const town = drafts.find((d) => d.kind === 'town' && d.name === name);
    if (!town) throw new Error(`${name} is replaced by other areas but is not a town of this bake`);
    const cutters = drafts.filter((d) => by.includes(d.id)).flatMap((d) => d.pxPolys);
    const m = landRemainder(town.pxPolys, cutters, isLand, { step: REMAINDER_STEP_PX, kmPerPx });
    const numbers = { town: name, remainderKm2: round(m.remainderKm2, 2), landKm2: round(m.landKm2, 2), waterKm2: round(m.waterKm2, 2), largestLandPieceKm2: round(m.largestLandPieceKm2, 2) };
    if (m.landKm2 >= KEEP_REMAINDER_KM2) {
      throw new Error(
        `${name}: ${numbers.landKm2} km2 of land is left after its neighborhoods are cut out (limit ${KEEP_REMAINDER_KM2}). Keeping it needs a polygon difference this bake does not have.`,
      );
    }
    drafts = drafts.filter((d) => d !== town);
    replaced.push(numbers);
  }
}

// ---- store ----------------------------------------------------------------------------------------------------------------

for (const d of drafts) {
  d.polygons = [];
  for (const rings of d.pxPolys) {
    const outer = storeRing(rings[0]);
    if (!outer) continue; // holes without an outer ring mean nothing
    d.polygons.push([
      outer,
      ...rings
        .slice(1)
        .map(storeRing)
        .filter((r) => r !== null),
    ]);
  }
  if (d.polygons.length === 0) throw new Error(`area ${d.name}: no polygon is left after clipping and simplification`);
  d.rank = rankOfKind(d.kind);
}

// The owner of a stored point: the lowest rank that holds it (what the page's `neighborhoodAt` does).
const holds = (d, x, y) => d.polygons.some((rings) => pointInRings(x, y, rings.map(toPx)));

/** Whether two outlines overlap (a vertex of one well inside the other); outlines that only touch along an edge do not. */
const deepInside = (ring, x, y) => pointInRings(x, y, [ring]) && distanceToRings(x, y, [ring]) > TOUCH_PX;
const overlaps = (a, b) => a.some(([x, y]) => deepInside(b, x, y)) || b.some(([x, y]) => deepInside(a, x, y));

const areas = [];
for (const d of drafts) {
  // The largest polygon (outer area minus holes, in stored pixels) carries the label.
  const areaPx = (rings) => polygonAreaPx(rings.map(toPx));
  const largest = d.polygons.reduce((best, p) => (areaPx(p) > areaPx(best) ? p : best));
  const ringsPx = largest.map(toPx);
  // An area under a higher-precedence one (lower rank) leaves that area's outline out of its own ground for the label search: the pole is
  // searched where the area still owns the ground, and the outlines above it stop the chords of the label room.
  const shadows = [];
  for (const above of drafts) {
    if (above.rank >= d.rank) continue;
    for (const rings of above.polygons) {
      const outline = toPx(rings[0]);
      if (overlaps(outline, ringsPx[0])) shadows.push(outline);
    }
  }
  const pole = shadows.length === 0 ? polylabel(ringsPx, POLYLABEL_PRECISION_PX) : poleExcluding(ringsPx, shadows, POLYLABEL_PRECISION_PX);
  const anchor = [quantise(pole.x), quantise(pole.y)];
  const anchorPx = [dequantise(anchor[0]), dequantise(anchor[1])];
  if (!pointInRings(anchorPx[0], anchorPx[1], ringsPx)) throw new Error(`area ${d.name}: the label anchor fell outside its polygon`);
  for (const above of drafts) {
    if (above.rank < d.rank && holds(above, anchorPx[0], anchorPx[1])) throw new Error(`area ${d.name}: the label anchor fell inside ${above.name}, which takes precedence`);
  }
  // Rounded last (normalising after rounding leaves float noise such as 23.900000000000006); -90 means 90, the range is (-90, 90].
  let angleDeg = round(normaliseAxisDeg(principalAxisDeg(ringsPx[0])), 1);
  if (angleDeg <= -90) angleDeg = 90;
  const room = extentThrough([...ringsPx, ...shadows], anchorPx, angleDeg);
  const lengthKm = round(room.along * kmPerPx, 3);
  const widthKm = round(room.across * kmPerPx, 3);
  if (!(lengthKm > 0 && widthKm > 0)) throw new Error(`area ${d.name}: the label room along or across the long axis is empty`);
  const areaKm2 = d.kind === 'town' ? d.polygons.reduce((s, rings) => s + polygonAreaPx(rings.map(toPx)), 0) * kmPerPx * kmPerPx : d.rawAreaKm2;
  areas.push({
    id: d.id,
    name: d.name,
    label: d.label,
    kind: d.kind,
    rank: d.rank,
    prep: d.prep,
    polygons: d.polygons.map((rings) => rings.map((ring) => ring.flat())),
    areaKm2: round(areaKm2, 3),
    anchor: { x: anchor[0], y: anchor[1] },
    angleDeg,
    lengthKm,
    widthKm,
  });
}
{
  const labels = new Set();
  for (const a of areas) {
    if (labels.has(a.label)) throw new Error(`two areas are labelled ${a.label}`);
    labels.add(a.label);
  }
}

// ---- write ----------------------------------------------------------------------------------------------------------------

const code = {};
for (const p of [
  'scripts/build-neighborhoods.mjs',
  'scripts/lib/areas.mjs',
  'scripts/lib/districts.mjs',
  'scripts/lib/vector.mjs',
  'scripts/lib/geojson.mjs',
  'scripts/lib/terrarium.mjs',
  'src/geo.ts',
])
  code[p] = sha256(readFileSync(here(p)));

const ringCount = areas.reduce((s, n) => s + n.polygons.reduce((t, p) => t + p.length, 0), 0);
const pointCount = areas.reduce((s, n) => s + n.polygons.reduce((t, p) => t + p.reduce((u, r) => u + r.length / 2, 0), 0), 0);
const byKind = Object.fromEntries(KIND_PRECEDENCE.map((k) => [k, areas.filter((a) => a.kind === k).length]));
const header = {
  format: 'duluth-neighborhoods',
  version: 2,
  grid,
  quantum: 8,
  precedence: KIND_PRECEDENCE,
  sources,
  replaced,
  code,
  counts: { neighborhoods: areas.length, polygons: areas.reduce((s, n) => s + n.polygons.length, 0), rings: ringCount, points: pointCount, byKind },
};
// One area per line keeps the committed file readable in a diff.
const text = `${JSON.stringify(header).slice(0, -1)},"neighborhoods":[\n${areas.map((n) => JSON.stringify(n)).join(',\n')}\n]}\n`;
const bytes = Buffer.from(text);
if (bytes.length > MAX_BYTES) {
  console.error(`STOP: the file would be ${bytes.length} bytes, over the ${MAX_BYTES} byte budget. Raise SIMPLIFY_M only after reporting it.`);
  process.exit(1);
}
// The page's own schema parses what is about to be written; a defect stops the bake here, before the file changes.
assertPageCanRead(NeighborhoodsJsonSchema, text, 'public/terrain/duluth-neighborhoods.json');
writeFileSync(here('public/terrain/duluth-neighborhoods.json'), bytes);
console.log(`wrote public/terrain/duluth-neighborhoods.json: ${bytes.length} bytes, sha256 ${sha256(bytes)}`);
console.log(`${areas.length} areas (${KIND_PRECEDENCE.map((k) => `${byKind[k]} ${k}`).join(', ')}), ${header.counts.polygons} polygons, ${ringCount} rings, ${pointCount} points`);
if (dropped.length > 0) console.log(`left out under ${MIN_TOWN_KM2} km2 inside the frame: ${dropped.join(', ')}`);
