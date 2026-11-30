// The capture side of the areas (issue #58, items migrate-light-sources and migrate-heavy-sources): the pure steps that turn the answers of the updater's plan
// into the pinned files `scripts/capture-areas.mjs` used to write. The registry sources `places-census` (three TIGERweb answers, three files),
// `neighborhoods-superior`, `aerodrome-osm` and `district-streets-osm` name these functions as their `assembly.finish`; the strict parse and the reduction are
// the capture's own (scripts/lib/areas.mjs, scripts/lib/districts.mjs). Nothing here reads the clock or the network.
import { parseAirportFile, parseOverpassAirport, parseSuperiorNeighborhoods, parseTigerAreas, reducedAirportText } from './areas.mjs';
import { missingStreetNames, parseOverpassStreets, parseStreetFile, reducedStreetElements, streetPattern } from './districts.mjs';

/** The map box the area captures ask for (the same one every box-shaped capture uses). */
export const AREAS_BOX = Object.freeze({ west: -92.45, east: -91.85, south: 46.6, north: 46.95 });
/** The district definition whose street names the street capture asks for. */
export const DISTRICT_FILE = 'data/authored/areas-v3.json';
/** Around every district, from RiverWest in the south-west to the Airpark in the north and the Medical District in the east, with a margin. */
export const STREET_BOX = Object.freeze({ west: -92.215, east: -92.08, south: 46.7, north: 46.845 });

const TIGER_BASE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Places_CouSub_ConCity_SubMCD/MapServer';
/**
 * The address of one TIGERweb places layer in the map box: NAME and GEOID only, WGS84 GeoJSON. The geometry is generalised by the server (`maxAllowableOffset` 0.00005
 * degrees, about 5 m, five decimals): the bake simplifies to 12 m anyway, and the committed files stay small.
 */
export const tigerAreaUrl = (layer) =>
  `${TIGER_BASE}/${layer}/query?geometry=${AREAS_BOX.west},${AREAS_BOX.south},${AREAS_BOX.east},${AREAS_BOX.north}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=NAME,GEOID&outSR=4326&maxAllowableOffset=0.00005&geometryPrecision=5&f=geojson`;

/** The City of Superior and Douglas County GIS layer of neighborhoods: OBJECTID and NBRHOOD only, WGS84 GeoJSON, a read-only query. */
export const SUPERIOR_URL =
  'https://portal.superiordcgis.org/server/rest/services/Superior_Neighborhoods/FeatureServer/2/query?where=1%3D1&outFields=OBJECTID,NBRHOOD&outSR=4326&orderByFields=OBJECTID&f=geojson';

/** The Overpass query of the aerodrome way of Duluth International Airport (ICAO KDLH): tags and geometry, `out tags geom;` and never `out meta`. */
export const AERODROME_QUERY = `[out:json][timeout:90];
way["aeroway"="aerodrome"]["icao"="KDLH"](${AREAS_BOX.south},${AREAS_BOX.west},${AREAS_BOX.north},${AREAS_BOX.east});
out tags geom;
`;

/** The three pinned files of `places-census`, in plan order: incorporated places (layer 4), census designated places (layer 5), county subdivisions (layer 1). */
export const PLACES_CENSUS_FILES = Object.freeze(['data/raw/areas-towns-places.geojson', 'data/raw/areas-towns-cdp.geojson', 'data/raw/areas-towns-cousub.geojson']);

/**
 * The three pinned census files, from the answers of the updater's plan (`assembly.finish` of `places-census`): one answer per file, in plan order, each
 * parsed with the strict schema (NAME and GEOID only, no truncated answer) and written as received. The first is `text`, the other two are `files`.
 */
export function finishPlacesCensus(answers, { source }) {
  const outputs = source.outputs.map((o) => o.path);
  if (JSON.stringify(outputs) !== JSON.stringify(PLACES_CENSUS_FILES)) throw new Error(`${source.key} writes ${outputs.join(', ')}, and the areas capture writes ${PLACES_CENSUS_FILES.join(', ')}`);
  if (answers.length !== PLACES_CENSUS_FILES.length) throw new Error(`${source.key} has ${answers.length} answers, and the areas capture reads ${PLACES_CENSUS_FILES.length}`);
  const records = answers.reduce((n, text) => n + parseTigerAreas(text).features.length, 0);
  return { text: answers[0] ?? '', records, files: PLACES_CENSUS_FILES.slice(1).map((path, i) => ({ path, text: answers[i + 1] ?? '' })) };
}

/** The pinned Superior neighborhoods, from the answer of the updater's plan: the response as received, parsed with the strict schema (OBJECTID and NBRHOOD only) first. */
export function finishSuperiorNeighborhoods(answers) {
  const parsed = parseSuperiorNeighborhoods(answers[0] ?? '');
  return { text: answers[0] ?? '', records: parsed.features.length };
}

/**
 * The pinned aerodrome, from the answer of the updater's plan: the elements of the Overpass answer without its header (the header carries the database time,
 * which would make the bytes differ with no change in the map data), written as `reducedAirportText` writes them and read back with the strict file schema.
 */
export function finishAerodrome(answers) {
  const { elements } = parseOverpassAirport(answers[0] ?? '');
  const text = reducedAirportText(elements);
  parseAirportFile(text);
  return { text, records: elements.length };
}

/** The unescaped alternatives of a name pattern as `streetPattern` writes it. The inverse of its three steps; `finishDistrictStreets` checks the round trip. */
function patternNames(pattern) {
  const names = [];
  let name = '';
  for (let i = 0; i < pattern.length;) {
    if (pattern.startsWith('\\\\\\\\', i)) {
      name += '\\';
      i += 4;
    } else if (pattern.startsWith('\\\\', i) && i + 2 < pattern.length && pattern[i + 2] !== '\\') {
      name += pattern[i + 2];
      i += 3;
    } else if (pattern.startsWith('\\"', i)) {
      name += '"';
      i += 2;
    } else if (pattern[i] === '|') {
      names.push(name);
      name = '';
      i += 1;
    } else {
      name += pattern[i];
      i += 1;
    }
  }
  names.push(name);
  return names;
}

/**
 * The street names an Overpass street query (`streetQuery` of scripts/lib/districts.mjs) asks for, in the query's order. Throws when the query is not of that
 * form or when writing the names back does not give the same pattern, so a name that cannot be read back exactly is refused and never guessed.
 */
export function streetNamesOfQuery(query) {
  const found = /\["name"~"\^\((.*)\)\$"\]/.exec(query);
  if (found === null) throw new Error('the street query has no name pattern of the form ["name"~"^(...)$"]');
  const names = patternNames(found[1] ?? '');
  if (streetPattern(names) !== found[1]) throw new Error('the names of the street query cannot be read back exactly');
  return names;
}

/**
 * The pinned district streets, from the answer of the updater's plan (`assembly.finish` of `district-streets-osm`): the answer must carry a way for every
 * name the query asked for, and is reduced to each way's id, `name` and `highway` tags and geometry, sorted by id, without the answer's header. A name with
 * no way stops the source, as the capture did. The file is read back with the strict street schema.
 */
export function finishDistrictStreets(answers, { source }) {
  if (source.request.kind !== 'overpass') throw new Error(`${source.key} is not an Overpass source`);
  const names = streetNamesOfQuery(source.request.query);
  const { elements } = parseOverpassStreets(answers[0] ?? '');
  const missing = missingStreetNames(names, elements);
  if (missing.length > 0) throw new Error(`the street answer has no way named ${missing.map((n) => JSON.stringify(n)).join(', ')}`);
  const text = reducedStreetElements(elements);
  parseStreetFile(text);
  return { text, records: elements.length };
}
