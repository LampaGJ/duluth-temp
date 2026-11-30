// The capture side of the lines (issue #58, item migrate-light-sources and migrate-heavy-sources): the pure steps that turn the answers of the updater's plan
// into the pinned files `scripts/capture-lines.mjs` used to write. The registry sources `roads-rail-tiger` (four TIGERweb answers, four files) and
// `bridges-osm` (one Overpass answer, one file) name these functions as their `assembly.finish`; the strict parse is the capture's own (scripts/lib/geojson.mjs,
// scripts/lib/lines.mjs), and the pinned files are the response bytes, unchanged. Nothing here reads the clock or the network.
import { parseOverpassBridges, parseTigerLines } from './geojson.mjs';
import { STREET_NAMES, parseTigerStreets } from './lines.mjs';

/** The map box the lines are asked for (the same one every box-shaped capture uses). */
export const LINES_BOX = Object.freeze({ west: -92.45, east: -91.85, south: 46.6, north: 46.95 });

const TIGER_BASE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer';
// Lake Avenue: the local-roads layer (8, "Local Roads"), a small box round the Aerial Lift Bridge (46.7790, -92.0929), the two TIGER names of Lake Avenue (downtown to
// Canal Park, and over the bridge onto Park Point), and ONLY the fields the bake reads: never outFields=*.
const STREET_BOX = { west: -92.105, east: -92.081, south: 46.767, north: 46.791 };

/** The address of the local-streets request (Lake Avenue, TIGERweb layer 8, NAME and MTFCC only). */
export function streetsUrl() {
  const where = `NAME IN (${STREET_NAMES.map((n) => `'${n}'`).join(',')})`;
  return `${TIGER_BASE}/8/query?where=${encodeURIComponent(where)}&geometry=${STREET_BOX.west},${STREET_BOX.south},${STREET_BOX.east},${STREET_BOX.north}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=NAME,MTFCC&outSR=4326&f=geojson`;
}

const bbox = `${LINES_BOX.south},${LINES_BOX.west},${LINES_BOX.north},${LINES_BOX.east}`;
/** The Overpass query of the bridges: bridge ways of the roads from motorway to tertiary and of the railways in the map box, `out geom tags;` and never `out meta`. */
export const BRIDGES_QUERY = `[out:json][timeout:90];
(
  way["bridge"]["bridge"!="no"]["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|secondary|tertiary)$"](${bbox});
  way["bridge"]["bridge"!="no"]["railway"~"^(rail|narrow_gauge|preserved)$"](${bbox});
);
out geom tags;
`;

/** The TIGERweb Transportation layer of each of the first three requests of `roads-rail-tiger`, in plan order (the fourth is the local streets, layer 8). */
export const LINES_TIGER_LAYERS = Object.freeze([2, 6, 9]);

/** The four pinned files of `roads-rail-tiger`, in plan order: primary roads, secondary roads, railroads, local streets (Lake Avenue). */
export const LINES_TIGER_FILES = Object.freeze([
  'data/raw/lines-roads-primary.geojson',
  'data/raw/lines-roads-secondary.geojson',
  'data/raw/lines-rail.geojson',
  'data/raw/lines-streets-local.geojson',
]);

/**
 * The four pinned files of the roads and rail, from the answers of the updater's plan (`assembly.finish` of `roads-rail-tiger`): one answer per file, in
 * plan order. Each is parsed with the strict schema of its layer, as the capture parsed it, and written as received. The first answer is `text`, the other
 * three are `files` for the registry's further outputs; `records` is the number of features in all four.
 */
export function finishTigerLines(answers, { source }) {
  const outputs = source.outputs.map((o) => o.path);
  if (JSON.stringify(outputs) !== JSON.stringify(LINES_TIGER_FILES)) throw new Error(`${source.key} writes ${outputs.join(', ')}, and the lines capture writes ${LINES_TIGER_FILES.join(', ')}`);
  if (answers.length !== LINES_TIGER_FILES.length) throw new Error(`${source.key} has ${answers.length} answers, and the lines capture reads ${LINES_TIGER_FILES.length}`);
  let records = 0;
  LINES_TIGER_LAYERS.forEach((layer, i) => {
    records += parseTigerLines(answers[i] ?? '', layer).features.length;
  });
  records += parseTigerStreets(answers[3] ?? '').features.length;
  return { text: answers[0] ?? '', records, files: LINES_TIGER_FILES.slice(1).map((path, i) => ({ path, text: answers[i + 1] ?? '' })) };
}

/**
 * The pinned bridges, from the answer of the updater's plan (`assembly.finish` of `bridges-osm`): the Overpass answer as received (its header carries the
 * server's database time, so the bytes differ whenever the server's data does), parsed with the strict bridge schema first. A partial answer (a `remark`)
 * and an answer with no way are refused.
 */
export function finishBridges(answers) {
  const parsed = parseOverpassBridges(answers[0] ?? '');
  return { text: answers[0] ?? '', records: parsed.elements.length };
}
