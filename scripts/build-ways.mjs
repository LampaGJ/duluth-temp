#!/usr/bin/env node
// @manipulation build-ways
//   in:     the three pinned captures data/cache/ways-osm.json (OpenStreetMap highway and waterway ways via Overpass; a git-ignored cache),
//           (checked against data/raw/ways-inputs.json first), data/raw/ways-trails.json and data/raw/ways-streams.json (City of Duluth, each checked
//           against the updater manifest of its source, data/raw/trails-city-inputs.json and data/raw/streams-city-inputs.json, first);
//           data/raw/neighborhoods.geojson (the 31 official neighborhoods, checked against data/raw/neighborhoods-inputs.json: the city's outline);
//           public/terrain/duluth.json and duluth.png (the inner elevation grid and its Terrarium heights, for the water test),
//           public/terrain/duluth-lines.json (the baked highway routes, read for the streets' overlap rule only; parsed with the page's LinesJsonSchema)
//           (the manifests are parsed with their schema, scripts/lib/inputs-manifest.mjs; each pinned file with its strict schema, scripts/lib/ways.mjs;
//           the sidecar with the page's TerrainJsonSchema, scripts/lib/bake-gate.mjs)
//   out:    public/property/streets.json (every ordinary street: residential, unclassified, tertiary, secondary, primary and trunk, links folded in),
//           public/property/ways.json (alleys, service roads, pedestrian and living streets, tracks, footways, paths, steps and cycleways),
//           public/property/trails.json (the city's official trails by main use), public/property/streams.json (the city's streams, and
//           OpenStreetMap's outside the city), each in inner-grid pixel space as 1/8 pixel integers, the record format of duluth-lines.json;
//           each parsed with the page's own schema (src/scene/extraLineData.ts) before it is written, and nothing is written if the page could not read it
//   effect: reduces (streets: a motorway is dropped (the lines layer draws the interstates), a tunnel is dropped, and a trunk, primary or secondary
//           way is dropped when 70% of the points sampled every 30 m along it lie within 20 m of a baked highway route, or has the stretch along
//           a route cut out when 30% to under 70% do (scripts/lib/ways.mjs, `isAlreadyDrawn`, `partsAwayFromRoutes`); links fold into their base class;
//           ways: every road class from motorway to residential is dropped as drawn elsewhere (by the streets layer or the lines layer); sidewalks, crossings, tunnels, parking aisles,
//           drive-throughs and driveways are dropped; streams: culverts and tunnels are dropped, OpenStreetMap streams inside the city are dropped,
//           and every stream is cut where it runs over water; all lines are clipped to the grid, joined where exactly two meet end to end,
//           simplified with Douglas-Peucker at TOLERANCES_M and rounded to 1/8 pixel). The kept and dropped counts are printed and stored in the header.
// @pocTriage: not a throwaway. This is the committed, deterministic bake behind `npm run build:ways`.
//
//   node scripts/build-ways.mjs
//
// PIXEL SPACE. Same as scripts/build-lines.mjs: x east, y south, pixels of the inner elevation grid from its north-west corner, projected
// with `lonLatToGlobalPx` of src/geo.ts, stored as integers of 1/8 pixel in flat [x0, y0, x1, y1, ...] arrays. Lines are cut at the grid's
// edge (0 to width, 0 to height): the outer ring of terrain is not covered by these layers.
//
// DETERMINISM. No clock, no Math.random, no network, no locale-sensitive sort. The same pinned inputs give the same bytes.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';
import { assertPageCanRead, parseTerrainSidecar } from './lib/bake-gate.mjs';
import { parseNeighborhoodsGeoJson } from './lib/geojson.mjs';
import { parseInputsManifest } from './lib/inputs-manifest.mjs';
import { makeIsWater } from './lib/lines.mjs';
import { LinesJsonSchema, StreamsJsonSchema, StreetsJsonSchema, TerrainJsonSchema, TrailsJsonSchema, WaysJsonSchema } from './lib/page-schemas.mjs';
import { terrariumMetres } from './lib/terrarium.mjs';
import { readSourcePin } from './lib/update/pinned.mjs';
import { gridProjector, metresPerPixel, pointInRings, polylineLength } from './lib/vector.mjs';
import {
  OVERLAP_CLASSES,
  OVERLAP_CUT_SHARE,
  OVERLAP_RADIUS_M,
  OVERLAP_SHARE,
  OVERLAP_STEP_M,
  STREET_CLASSES,
  classifyStreet,
  classifyWaterway,
  classifyWay,
  cutAndFinish,
  makeRouteIndex,
  parseStreamsPinned,
  parseTrailsPinned,
  parseWaysPinned,
  partsAwayFromRoutes,
  runsWhere,
  shareAlongRoutes,
  streamClass,
  trailClass,
} from './lib/ways.mjs';

/** Class order is the order lines are written in; a class later in the list is written later. */
const WAY_CLASSES = ['alley', 'service', 'pedestrian', 'living_street', 'track', 'footway', 'path', 'steps', 'cycleway'];
const TRAIL_CLASSES = ['other', 'ski', 'hike', 'bike', 'multi'];
const STREAM_CLASSES = ['stream', 'trout'];
/**
 * Simplification tolerance, metres, by class: a fine path keeps more of its bends than a service road. A street is simplified at 2 m, which is
 * under half a stored step (1/8 pixel, about 6.5 m): the street grid keeps its corners and straight blocks, and only the nodes a surveyor
 * would not notice (a gentle curve's extra points) go.
 */
const TOLERANCES_M = {
  residential: 2,
  unclassified: 2,
  tertiary: 2,
  secondary: 2,
  primary: 2,
  trunk: 2,
  alley: 4,
  service: 4,
  pedestrian: 4,
  living_street: 4,
  track: 4,
  footway: 3,
  path: 3,
  steps: 3,
  cycleway: 3,
  other: 4,
  ski: 4,
  hike: 4,
  bike: 4,
  multi: 4,
  stream: 5,
  trout: 5,
};
const WATER_MARGIN_M = 1;

/** The shared pollable-progress helper (reports/.progress/build-ways.json); a no-op where it is not installed, so the script still runs on another machine. */
async function loadProgress() {
  const file = join(homedir(), '.claude', 'lib', 'progress.mjs');
  if (!existsSync(file)) return () => ({ tick() {}, done() {} });
  return (await import(pathToFileURL(file).href)).progress;
}
const progress = await loadProgress();
const stages = progress('build-ways', { total: 5, everyN: 1 });

const here = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const round = (v, places) => Math.round(v * 10 ** places) / 10 ** places;
/** Code-unit order: never `localeCompare`, whose order depends on the machine's locale. */
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---- inputs ------------------------------------------------------------------------------------------------------------------

/** A pinned file read and checked against its manifest entry (`entry.file`, `bytes`, `sha256`); `manifestPath` is named in the message when it does not match. */
function pinnedBytes(entry, manifestPath) {
  const file = entry.file;
  const path = here(file);
  if (!existsSync(path)) {
    console.error(`STOP: ${file} is missing. It is a pinned capture: run \`npm run capture:ways -- --date YYYY-MM-DD\` first.`);
    process.exit(1);
  }
  const bytes = readFileSync(path);
  if (sha256(bytes) !== entry.sha256 || bytes.length !== entry.bytes) {
    console.error(`STOP: ${file} does not match ${manifestPath} (sha256 ${sha256(bytes)}, manifest ${entry.sha256}). Re-run capture:ways, or restore the file.`);
    process.exit(1);
  }
  return { bytes, entry };
}

// The OpenStreetMap capture is still pinned by the old capture's manifest; the city layers are registry sources the updater pins (scripts/lib/update/pinned.mjs).
const manifest = parseInputsManifest(readFileSync(here('data/raw/ways-inputs.json'), 'utf8'), 'data/raw/ways-inputs.json', 'duluth-ways-inputs');
const readText = (rel) => (existsSync(here(rel)) ? readFileSync(here(rel), 'utf8') : null);
const osmPin = manifest.files.find((f) => f.file === 'data/cache/ways-osm.json');
if (!osmPin) throw new Error('data/cache/ways-osm.json is not listed in data/raw/ways-inputs.json');
const osmIn = pinnedBytes(osmPin, 'data/raw/ways-inputs.json');
const trailsIn = pinnedBytes(readSourcePin('trails-city', { readText }), 'data/raw/trails-city-inputs.json');
const streamsIn = pinnedBytes(readSourcePin('streams-city', { readText }), 'data/raw/streams-city-inputs.json');
const osm = parseWaysPinned(osmIn.bytes.toString('utf8'));
const trails = parseTrailsPinned(trailsIn.bytes.toString('utf8'));
const streams = parseStreamsPinned(streamsIn.bytes.toString('utf8'));

const hoodsManifest = parseInputsManifest(readFileSync(here('data/raw/neighborhoods-inputs.json'), 'utf8'), 'data/raw/neighborhoods-inputs.json', 'duluth-neighborhoods-inputs');
const hoodsBytes = readFileSync(here('data/raw/neighborhoods.geojson'));
if (sha256(hoodsBytes) !== hoodsManifest.sha256) {
  console.error(`STOP: data/raw/neighborhoods.geojson does not match data/raw/neighborhoods-inputs.json (sha256 ${sha256(hoodsBytes)}, manifest ${hoodsManifest.sha256}).`);
  process.exit(1);
}
const hoods = parseNeighborhoodsGeoJson(hoodsBytes.toString('utf8'));

const gridJson = parseTerrainSidecar(TerrainJsonSchema, readFileSync(here('public/terrain/duluth.json'), 'utf8'), 'public/terrain/duluth.json');
const grid = { zoom: gridJson.zoom, originPx: { x: gridJson.originPx.x, y: gridJson.originPx.y }, width: gridJson.width, height: gridJson.height };
const pngBytes = readFileSync(here('public/terrain/duluth.png'));
const png = PNG.sync.read(pngBytes);
if (png.width !== grid.width || png.height !== grid.height) throw new Error(`duluth.png is ${png.width}x${png.height}, the grid is ${grid.width}x${grid.height}`);
const heights = new Float32Array(grid.width * grid.height);
for (let i = 0; i < heights.length; i++) heights[i] = terrariumMetres(png.data[4 * i], png.data[4 * i + 1], png.data[4 * i + 2]);
const isWater = makeIsWater(heights, grid.width, grid.height, gridJson.waterLevelM, WATER_MARGIN_M);

const project = gridProjector(grid);
const mPerPx = metresPerPixel(grid);
const kmPerPx = mPerPx / 1000;
const toPx = (lonLat) => lonLat.map(([lon, lat]) => project(lon, lat));

/** The city's outline in pixel space: one entry per polygon (outer ring first, then holes) with its bounding box, for a quick reject. */
const cityPolygons = hoods.features.flatMap((f) =>
  (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).map((rings) => {
    const px = rings.map(toPx);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of px[0]) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    return { rings: px, minX, minY, maxX, maxY };
  }),
);
const inCity = (x, y) => cityPolygons.some((p) => x >= p.minX && x <= p.maxX && y >= p.minY && y <= p.maxY && pointInRings(x, y, p.rings));

// ---- helpers -------------------------------------------------------------------------------------------------------------------

const tally = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n);
const sortedObject = (map, order) => Object.fromEntries((order ? order.filter((k) => map.has(k)) : [...map.keys()].sort(compare)).map((k) => [k, map.get(k)]));

/**
 * Group pixel lines by `${class}|${name}`, cut and finish each group, and return `{ class, name?, points }` records: classes in `order`,
 * then names in code-unit order. `items` is `[{ cls, name, line }]`.
 */
function finishGroups(items, order) {
  const groups = new Map();
  for (const it of items) {
    const key = `${order.indexOf(it.cls)}|${it.name ?? ''}`;
    const g = groups.get(key) ?? { cls: it.cls, name: it.name, lines: [] };
    g.lines.push(it.line);
    groups.set(key, g);
  }
  const keys = [...groups.keys()].sort((a, b) => Number(a.split('|')[0]) - Number(b.split('|')[0]) || compare(a, b));
  const out = [];
  for (const key of keys) {
    const g = groups.get(key);
    for (const points of cutAndFinish(g.lines, grid, TOLERANCES_M[g.cls] / mPerPx)) out.push({ class: g.cls, ...(g.name ? { name: g.name } : {}), points });
  }
  return out;
}

// ---- ways ----------------------------------------------------------------------------------------------------------------------

const wayItems = [];
const wayKept = new Map(); // class -> OSM ways kept
const wayDroppedByReason = new Map(); // reason -> count
const wayDroppedByHighway = new Map(); // `${highway}: ${reason}` -> count
for (const e of osm.elements) {
  if (e.tags.highway === undefined) continue;
  const verdict = classifyWay(e.tags);
  if (verdict.keep) {
    tally(wayKept, verdict.class);
    wayItems.push({ cls: verdict.class, name: null, line: toPx(e.geometry) });
  } else {
    tally(wayDroppedByReason, verdict.reason);
    tally(wayDroppedByHighway, `${e.tags.highway}: ${verdict.reason}`);
  }
}
const wayLines = finishGroups(wayItems, WAY_CLASSES);
stages.tick(1, { stage: 'ways' });

// ---- streets -------------------------------------------------------------------------------------------------------------------

// The highway routes the lines layer draws already: its roads, and its road bridges (a bridge deck is drawn as part of the route). A trunk,
// primary or secondary way that runs along one is left out, or the same road would be drawn twice a few metres apart.
const routesBytes = readFileSync(here('public/terrain/duluth-lines.json'));
const routesParsed = LinesJsonSchema.safeParse(JSON.parse(routesBytes.toString('utf8')));
if (!routesParsed.success) throw new Error('STOP: public/terrain/duluth-lines.json is not what the page reads, so the routes the streets are compared with are unknown');
const routesGrid = routesParsed.data.grid;
if (routesGrid.zoom !== grid.zoom || routesGrid.originPx.x !== grid.originPx.x || routesGrid.originPx.y !== grid.originPx.y || routesGrid.width !== grid.width || routesGrid.height !== grid.height) {
  throw new Error('STOP: public/terrain/duluth-lines.json was cut for another elevation grid than public/terrain/duluth.json');
}
const flatToPx = (flat) => {
  const out = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i] / 8, flat[i + 1] / 8]);
  return out;
};
const routeLines = [...routesParsed.data.roads.map((r) => flatToPx(r.points)), ...routesParsed.data.bridges.filter((b) => b.kind === 'road').map((b) => flatToPx(b.points))];
const routeIndex = makeRouteIndex(routeLines, mPerPx, OVERLAP_RADIUS_M);

const streetItems = [];
const streetConsidered = new Map(); // class -> OSM ways that are streets (before the overlap rule)
const streetKept = new Map(); // class -> OSM ways kept
const streetDropped = new Map(); // reason -> count: `tunnel`, `motorway`, `already-drawn-${class}`
const streetPartial = new Map(); // class -> { ways, km }: kept, but with the stretch along a route cut out (30% to under 70% of the way was along one); km = what was cut
for (const e of osm.elements) {
  if (e.tags.highway === undefined) continue;
  const verdict = classifyStreet(e.tags);
  if (!verdict.keep) {
    if (verdict.reason !== 'not-a-street') tally(streetDropped, verdict.reason);
    continue;
  }
  tally(streetConsidered, verdict.class);
  const line = toPx(e.geometry);
  let parts = [line];
  if (OVERLAP_CLASSES.has(verdict.class)) {
    const share = shareAlongRoutes(line, routeIndex, OVERLAP_STEP_M);
    if (share >= OVERLAP_SHARE) {
      tally(streetDropped, `already-drawn-${verdict.class}`);
      continue;
    }
    if (share >= OVERLAP_CUT_SHARE) {
      // Along a route for part of its length: the stretch along it is cut out, so the road is not drawn twice.
      parts = partsAwayFromRoutes(line, routeIndex, OVERLAP_STEP_M);
      const cut = streetPartial.get(verdict.class) ?? { ways: 0, km: 0 };
      cut.ways++;
      cut.km += (polylineLength(line) - parts.reduce((s, p) => s + polylineLength(p), 0)) * kmPerPx;
      streetPartial.set(verdict.class, cut);
    }
  }
  tally(streetKept, verdict.class);
  for (const part of parts) streetItems.push({ cls: verdict.class, name: null, line: part });
}
const streetLines = finishGroups(streetItems, STREET_CLASSES);
stages.tick(2, { stage: 'streets' });

// ---- trails --------------------------------------------------------------------------------------------------------------------

const trailItems = [];
const trailKept = new Map();
for (const f of trails.features) {
  const cls = trailClass(f.properties);
  tally(trailKept, cls);
  for (const part of f.parts) trailItems.push({ cls, name: f.properties.Name && f.properties.Name.length > 0 ? f.properties.Name : null, line: toPx(part) });
}
const trailLines = finishGroups(trailItems, TRAIL_CLASSES);
stages.tick(3, { stage: 'trails' });

// ---- streams -------------------------------------------------------------------------------------------------------------------

const streamItems = [];
const cityStreamKept = new Map();
for (const f of streams.features) {
  const cls = streamClass(f.properties);
  tally(cityStreamKept, cls);
  const name = f.properties.STRM_NAME && f.properties.STRM_NAME.length > 0 ? f.properties.STRM_NAME : null;
  for (const part of f.parts) for (const run of runsWhere(toPx(part), ([x, y]) => !isWater(x, y))) streamItems.push({ cls, name, line: run });
}
const osmStreamKept = new Map();
const osmStreamDropped = new Map();
for (const e of osm.elements) {
  if (e.tags.waterway === undefined) continue;
  const verdict = classifyWaterway(e.tags);
  if (!verdict.keep) {
    tally(osmStreamDropped, verdict.reason);
    continue;
  }
  // The city's own layer draws the streams inside the city: OpenStreetMap's only where a point is outside it and over land.
  const runs = runsWhere(toPx(e.geometry), ([x, y]) => !isWater(x, y) && !inCity(x, y));
  if (runs.length === 0) {
    tally(osmStreamDropped, 'inside-city-or-over-water');
    continue;
  }
  tally(osmStreamKept, verdict.class);
  for (const run of runs) streamItems.push({ cls: verdict.class, name: e.tags.name ?? null, line: run });
}
const streamLines = finishGroups(streamItems, STREAM_CLASSES);
stages.tick(4, { stage: 'streams' });

// ---- the files -----------------------------------------------------------------------------------------------------------------

const code = {};
for (const p of ['scripts/build-ways.mjs', 'scripts/lib/ways.mjs', 'scripts/lib/vector.mjs', 'scripts/lib/lines.mjs', 'scripts/lib/terrarium.mjs', 'src/geo.ts'])
  code[p] = sha256(readFileSync(here(p)));

const sourceOf = (id, entry) => ({
  id,
  ...(entry.url ? { url: entry.url } : { query: entry.query }),
  capturedOn: entry.capturedOn ?? manifest.capturedOn,
  rawSha256: entry.sha256,
  credit: entry.credit,
  licence: entry.licence,
});
const terrain = { file: 'public/terrain/duluth.png', sha256: sha256(pngBytes), waterLevelM: gridJson.waterLevelM, waterMarginM: WATER_MARGIN_M };
const pointsOf = (lines) => lines.reduce((s, l) => s + l.points.length / 2, 0);

/** The highway routes the streets were compared with, and the rule: written into the streets file only. */
const routes = {
  file: 'public/terrain/duluth-lines.json',
  sha256: sha256(routesBytes),
  radiusM: OVERLAP_RADIUS_M,
  stepM: OVERLAP_STEP_M,
  share: OVERLAP_SHARE,
  cutShare: OVERLAP_CUT_SHARE,
  classes: [...OVERLAP_CLASSES].sort(compare),
};

function assemble({ format, order, lines, sources, withTerrain, withRoutes = false, dropped }) {
  const byClass = new Map();
  for (const l of lines) tally(byClass, l.class);
  const header = {
    format,
    version: 1,
    grid,
    quantum: 8,
    tolerancesM: Object.fromEntries(order.map((c) => [c, TOLERANCES_M[c]])),
    ...(withTerrain ? { terrain } : {}),
    ...(withRoutes ? { routes } : {}),
    sources,
    code,
    counts: { lines: lines.length, points: pointsOf(lines), byClass: sortedObject(byClass, order), ...(dropped ? { dropped: sortedObject(dropped) } : {}) },
  };
  const text = `${JSON.stringify(header).slice(0, -1)},"lines":[\n${lines.map((l) => JSON.stringify(l)).join(',\n')}\n]}\n`;
  return { bytes: Buffer.from(text), header };
}

const osmEntry = osmIn.entry;
const trailsEntry = trailsIn.entry;
const streamsEntry = streamsIn.entry;
const outputs = [
  {
    name: 'streets',
    schema: StreetsJsonSchema,
    ...assemble({ format: 'duluth-streets', order: STREET_CLASSES, lines: streetLines, sources: [sourceOf('osm-streets', osmEntry)], withTerrain: false, withRoutes: true, dropped: streetDropped }),
  },
  {
    name: 'ways',
    schema: WaysJsonSchema,
    ...assemble({ format: 'duluth-ways', order: WAY_CLASSES, lines: wayLines, sources: [sourceOf('osm-ways', osmEntry)], withTerrain: false, dropped: wayDroppedByReason }),
  },
  {
    name: 'trails',
    schema: TrailsJsonSchema,
    ...assemble({ format: 'duluth-trails', order: TRAIL_CLASSES, lines: trailLines, sources: [sourceOf('city-trails', trailsEntry)], withTerrain: false, dropped: null }),
  },
  {
    name: 'streams',
    schema: StreamsJsonSchema,
    ...assemble({
      format: 'duluth-streams',
      order: STREAM_CLASSES,
      lines: streamLines,
      sources: [
        sourceOf('city-streams', streamsEntry),
        sourceOf('osm-waterways', osmEntry),
        { id: 'city-outline', url: hoodsManifest.url, capturedOn: hoodsManifest.capturedOn, rawSha256: hoodsManifest.sha256, credit: hoodsManifest.credit, licence: hoodsManifest.licence },
      ],
      withTerrain: true,
      dropped: osmStreamDropped,
    }),
  },
];

// The page's own schema parses what is about to be written; a defect stops the bake here, before any file changes.
for (const o of outputs) assertPageCanRead(o.schema, o.bytes.toString('utf8'), `public/property/${o.name}.json`);
mkdirSync(here('public/property'), { recursive: true });
for (const o of outputs) writeFileSync(here(`public/property/${o.name}.json`), o.bytes);
stages.done({ files: outputs.length });

// ---- report ---------------------------------------------------------------------------------------------------------------------

const kmOf = (lines, cls) =>
  round(
    lines.filter((l) => l.class === cls).reduce((s, l) => s + (polylineLength(chunk(l.points)) * kmPerPx) / 8, 0),
    1,
  );
function chunk(flat) {
  const out = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}
for (const o of outputs) console.log(`wrote public/property/${o.name}.json: ${o.bytes.length} bytes, sha256 ${sha256(o.bytes)}`);
console.log('ways: OSM ways kept -> lines after joining (class, ways, lines, km):');
for (const c of WAY_CLASSES)
  console.log(`  ${c.padEnd(14)} ${String(wayKept.get(c) ?? 0).padStart(5)} ways -> ${String(wayLines.filter((l) => l.class === c).length).padStart(5)} lines, ${kmOf(wayLines, c)} km`);
console.log('ways dropped (reason: count):');
for (const [k, v] of [...wayDroppedByReason].sort((a, b) => b[1] - a[1] || compare(a[0], b[0]))) console.log(`  ${k.padEnd(24)} ${v}`);
console.log('ways dropped by highway class (class: reason, count):');
for (const [k, v] of [...wayDroppedByHighway].sort((a, b) => b[1] - a[1] || compare(a[0], b[0]))) console.log(`  ${k.padEnd(40)} ${v}`);
console.log('streets: OSM ways considered / dropped by the overlap rule / kept -> lines after joining (class, ways, dropped, kept, lines, km):');
for (const c of STREET_CLASSES) {
  console.log(
    `  ${c.padEnd(14)} ${String(streetConsidered.get(c) ?? 0).padStart(5)} ways, ${String(streetDropped.get(`already-drawn-${c}`) ?? 0).padStart(4)} already drawn, ${String(streetKept.get(c) ?? 0).padStart(5)} kept -> ${String(streetLines.filter((l) => l.class === c).length).padStart(5)} lines, ${kmOf(streetLines, c)} km`,
  );
}
console.log(`streets dropped (reason: count): ${JSON.stringify(sortedObject(streetDropped))}`);
console.log(
  `streets kept with the stretch along a route cut out (class: ways, km cut):${JSON.stringify(Object.fromEntries([...streetPartial].sort((a, b) => compare(a[0], b[0])).map(([k, v]) => [k, [v.ways, round(v.km, 1)]])))}`,
);
console.log('trails (class, features, lines, km):');
for (const c of TRAIL_CLASSES)
  console.log(`  ${c.padEnd(8)} ${String(trailKept.get(c) ?? 0).padStart(4)} features -> ${String(trailLines.filter((l) => l.class === c).length).padStart(4)} lines, ${kmOf(trailLines, c)} km`);
console.log('streams (class, city segments, lines, km):');
for (const c of STREAM_CLASSES)
  console.log(
    `  ${c.padEnd(8)} ${String(cityStreamKept.get(c) ?? 0).padStart(5)} city segments -> ${String(streamLines.filter((l) => l.class === c).length).padStart(4)} lines, ${kmOf(streamLines, c)} km`,
  );
console.log(`  OpenStreetMap streams kept outside the city: ${osmStreamKept.get('stream') ?? 0}; dropped: ${JSON.stringify(sortedObject(osmStreamDropped))}`);
