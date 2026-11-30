// The pure steps of scripts/capture-places.mjs (issue #57): the named places of OpenStreetMap that can hold a liquor licence, as one Overpass answer reduced
// to the few tags the licence match reads. A bar, restaurant, hotel, brewery, theatre, golf course or liquor store that a contributor mapped with a name is a
// place; its name (and alternative, old and brand names) is matched to a licence's trade name, and its position puts the licence on a lot.
//
// ODbL: the page credits "(c) OpenStreetMap contributors". Never `out meta`: user names, user ids, change sets and time stamps are not requested, and an
// element that carries one fails the capture. No clock, no Math.random, no I/O.
import { z } from 'zod';

/** The map box of the whole project: west -92.45, east -91.85, south 46.60, north 46.95. */
export const PLACES_BOX = Object.freeze({ west: -92.45, east: -91.85, south: 46.6, north: 46.95 });

/**
 * The tags that make a named element a candidate, in the order the pinned file reads them (the first that fits is the one recorded). `values: null` is any value
 * (`club=*`). Nodes and ways only; a relation is not asked for.
 */
export const PLACE_QUALIFIERS = Object.freeze([
  { key: 'amenity', values: ['bar', 'pub', 'restaurant', 'cafe', 'fast_food', 'nightclub', 'biergarten', 'theatre', 'cinema', 'casino', 'social_club'] },
  { key: 'shop', values: ['alcohol', 'convenience', 'supermarket', 'wine', 'beverages'] },
  { key: 'craft', values: ['brewery', 'distillery', 'winery', 'cidery'] },
  { key: 'club', values: null },
  { key: 'tourism', values: ['hotel', 'motel'] },
  { key: 'leisure', values: ['bowling_alley', 'golf_course'] },
]);

/** The only tags kept, besides the one that qualified the place. Everything else (phone, website, opening hours, notes, source and editor tags) is dropped. */
export const PLACE_TAG_KEYS = Object.freeze(['name', 'alt_name', 'old_name', 'brand', 'addr:housenumber', 'addr:street']);

/** The Overpass QL of the one request: every qualifying named node and way in the box, `out tags center;` (a way is given by its centre point). */
export function placesQuery(box = PLACES_BOX) {
  const bbox = `${box.south},${box.west},${box.north},${box.east}`;
  const lines = [];
  for (const q of PLACE_QUALIFIERS) {
    const filter = q.values === null ? `["${q.key}"]` : `["${q.key}"~"^(${q.values.join('|')})$"]`;
    for (const kind of ['node', 'way']) lines.push(`  ${kind}${filter}["name"](${bbox});`);
  }
  return `[out:json][timeout:180];\n(\n${lines.join('\n')}\n);\nout tags center;\n`;
}

function readJson(text, what) {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${what}: the body is not JSON (${err instanceof Error ? err.message : String(err)})`);
  }
}

function check(schema, value, what) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const keys = value && typeof value === 'object' && !Array.isArray(value) ? `[${Object.keys(value).join(', ')}]` : typeof value;
    throw new Error(`${what} is not what the script expects (observed top-level keys: ${keys}):\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

const Lat = z.number().min(-90).max(90);
const Lon = z.number().min(-180).max(180);
const Tags = z.record(z.string(), z.string());

/**
 * One element of the Overpass answer of `out tags center;`: a node (`lat`, `lon`) or a way (`center`), with its tags. Strict on each element, so an attribute nobody
 * asked for (the `user`, `uid`, `changeset`, `timestamp` and `version` that `out meta;` adds) fails the capture. A relation is not accepted.
 *
 * @displayName Overpass place element
 * @strategicPurpose The repository is public, so the capture refuses an answer that carries the editors' names and time stamps of OpenStreetMap contributors.
 * @tacticalObjective Declares a node with its position or a way with its centre, a positive id and the tags, and nothing else.
 */
const OverpassPlace = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('node'), id: z.int().positive(), lat: Lat, lon: Lon, tags: Tags }),
  z.strictObject({ type: z.literal('way'), id: z.int().positive(), center: z.strictObject({ lat: Lat, lon: Lon }), tags: Tags }),
]);

/**
 * The Overpass answer of the places query.
 *
 * @displayName Overpass places answer
 * @strategicPurpose An answer with no place, or a relation where nodes and ways were asked for, means the capture was wrong, and nothing may be pinned from it.
 * @tacticalObjective Requires at least one element; each is a node or a way with its position or centre and its tags.
 */
const OverpassAnswer = z.object({ elements: z.array(OverpassPlace).min(1, { error: 'the answer holds no place' }) });

/** The qualifying tag of an element as `key=value`, or null when none of the qualifiers fits. */
function qualifiedBy(tags) {
  for (const q of PLACE_QUALIFIERS) {
    const v = tags[q.key];
    if (typeof v === 'string' && v.length > 0 && (q.values === null || q.values.includes(v))) return `${q.key}=${v}`;
  }
  return null;
}

const KeptText = z.string();
/**
 * One named place as the cache keeps it.
 *
 * @displayName Named OpenStreetMap place
 * @strategicPurpose Lets the bake put a liquor licence on a lot by the name of the bar, restaurant, hotel or shop that holds it, without keeping any other tag of the contributors' map.
 * @tacticalObjective One place: node or way, its id, the tag that qualified it, its name, alternative name, old name, brand, house number and street, and its position (a way's centre) in degrees.
 */
export const PlaceSchema = z.strictObject({
  type: z.enum(['node', 'way']),
  id: z.int().positive(),
  qualified: z.string().regex(/^[a-z_]+=[^=]+$/),
  name: z.string().min(1),
  altName: KeptText,
  oldName: KeptText,
  brand: KeptText,
  housenumber: KeptText,
  street: KeptText,
  lat: Lat,
  lon: Lon,
});

export const PLACES_FORMAT = 'duluth-places-osm';

/**
 * The pinned places file: the named places the bake reads, with only the kept tags.
 *
 * @displayName Pinned OpenStreetMap places
 * @strategicPurpose The bake reads only this pinned file, and the strict place record keeps phone numbers, websites and editor tags out of a cache that is re-published.
 * @tacticalObjective Format `duluth-places-osm` version 1: a non-empty list of places, nodes first, each by id.
 */
export const PlacesFileSchema = z.strictObject({
  format: z.literal(PLACES_FORMAT),
  version: z.literal(1),
  places: z.array(PlaceSchema).min(1, { error: 'the places file holds no place' }),
});

/**
 * An Overpass answer as the pinned file: per place only the kept fields, nodes before ways, each by id. The answer's header (its database timestamp) is never
 * copied, so the same map data always pins to the same bytes. A `remark` (a timeout or a memory error with partial content) is refused. An element with no name,
 * or with no qualifying tag any more, is dropped.
 */
export function pinOverpassPlaces(text) {
  const raw = readJson(text, 'Overpass');
  if (raw && typeof raw === 'object' && typeof raw.remark === 'string') throw new Error(`Overpass: partial answer, the server remark reads: ${raw.remark}`);
  const answer = check(OverpassAnswer, raw, 'the Overpass answer');
  const places = [];
  for (const e of answer.elements) {
    const name = (e.tags.name ?? '').trim();
    const qualified = qualifiedBy(e.tags);
    if (name === '' || qualified === null) continue;
    const at = e.type === 'node' ? { lat: e.lat, lon: e.lon } : e.center;
    const tag = (k) => (e.tags[k] ?? '').trim();
    places.push({
      type: e.type,
      id: e.id,
      qualified,
      name,
      altName: tag('alt_name'),
      oldName: tag('old_name'),
      brand: tag('brand'),
      housenumber: tag('addr:housenumber'),
      street: tag('addr:street'),
      lat: at.lat,
      lon: at.lon,
    });
  }
  places.sort((a, b) => (a.type === b.type ? a.id - b.id : a.type === 'node' ? -1 : 1));
  return check(PlacesFileSchema, { format: PLACES_FORMAT, version: 1, places }, 'the pinned places file');
}

/** The pinned file's bytes: a header, then one place per line, so a re-capture differs by place. */
export function serialisePlaces(file) {
  const v = check(PlacesFileSchema, file, 'the pinned places file');
  const head = JSON.stringify({ format: v.format, version: v.version });
  return `${head.slice(0, -1)},"places":[\n${v.places.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`;
}

/** The boundary parse of the pinned file. */
export function parsePlacesFile(text) {
  return check(PlacesFileSchema, readJson(text, 'data/cache/places-osm.json'), 'data/cache/places-osm.json');
}

/**
 * The registry's `finish` for `places-osm` (scripts/capture-places.mjs is now a wrapper over the updater): the one Overpass answer pinned with
 * `pinOverpassPlaces` and written with `serialisePlaces`, so the bytes are the capture's. The answer header (its database timestamp) is never copied.
 */
export function finishPlaces(answers) {
  const pinned = pinOverpassPlaces(answers[0] ?? '');
  return { text: serialisePlaces(pinned), records: pinned.places.length };
}
