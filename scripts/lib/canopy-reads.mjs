// The two foreign reads of scripts/build-canopy.mjs that had no schema (open in docs/contract-seams.json): the public footprint index of the USGS lidar
// resources, and the statistics the point-cloud tool (PDAL) writes about the points it read. Each is parsed here with a strict Zod 4 schema and fails with a
// plain message that names what is wrong, so a changed index or an answer without its statistic can never read as "no lidar here" or "zero points".
// Pure: no clock, no network, no file access. (A sibling of scripts/lib/canopy.mjs, not part of it, because canopy.mjs is hashed into the canopy map sidecars.)
import { z } from 'zod';

const Position = z.array(z.number()).min(2, { error: 'a position needs an x and a y' });
const Ring = z.array(Position).min(4, { error: 'a polygon ring needs at least four positions' });
const Polygon = z.strictObject({ type: z.literal('Polygon'), coordinates: z.array(Ring).min(1) });
const MultiPolygon = z.strictObject({ type: z.literal('MultiPolygon'), coordinates: z.array(z.array(Ring).min(1)).min(1) });

/**
 * The envelope of the lidar footprint index (hobuinc/usgs-lidar `boundaries/resources.geojson`): a `features` list. Only the features the bake asks for are
 * read further (`parseFootprintIndex`), so an odd shape elsewhere in the index does not stop a run that does not need it.
 *
 * @displayName Lidar footprint index envelope
 * @strategicPurpose The canopy bake decides which lidar resources to ask for from a public index it does not own; an index that changed shape must stop the bake with a plain message, not read as an index with no resources.
 * @tacticalObjective Reads the downloaded `resources.geojson` as an object with a `features` list; the features the bake needs are then parsed one by one with `FootprintFeatureSchema`.
 */
export const FootprintIndexSchema = z.looseObject({ features: z.array(z.unknown()) });

/**
 * One resource of the footprint index: its name (the index's other properties are not read) and a Polygon or MultiPolygon footprint, strict in its geometry.
 *
 * @displayName Lidar resource footprint
 * @strategicPurpose The bake asks a lidar resource for a map chunk only when its footprint meets the chunk, so the footprint must be a real polygon of closed rings, not a shape that happens to have a coordinates key.
 * @tacticalObjective Parses one feature of the footprint index: `properties.name` and a `geometry` that is a Polygon or MultiPolygon with rings of at least four positions; any other geometry key fails.
 */
export const FootprintFeatureSchema = z.looseObject({ properties: z.looseObject({ name: z.string() }), geometry: z.discriminatedUnion('type', [Polygon, MultiPolygon]) });

/**
 * The part of PDAL's metadata the bake reads: the first statistic of the `filters.stats` stage, which carries the count of points read.
 *
 * @displayName Point-cloud tool statistics
 * @strategicPurpose The bake records how many lidar points each chunk read; an answer without the statistic must stop the chunk with a plain message instead of counting as zero points.
 * @tacticalObjective Reads PDAL's `--metadata` file as `stages['filters.stats'].statistic[0].count`, a whole number of zero or more; the statistic's other fields (average, minimum and so on) are not read.
 */
export const PdalStatsSchema = z.looseObject({
  stages: z.looseObject({ 'filters.stats': z.looseObject({ statistic: z.array(z.looseObject({ count: z.int().nonnegative() })).min(1) }) }),
});

/**
 * The footprints of the wanted lidar resources, from the text of the index: `[{ name, rings }]` in the order of `names`, `rings` the outer ring of every
 * polygon. Throws a plain message when the text is not JSON, the index has no features list, a wanted resource is absent, or its footprint does not fit.
 */
export function parseFootprintIndex(text, names) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (err) {
    throw new Error(`the lidar footprint index is not JSON (${err instanceof Error ? err.message : String(err)}): ${text.slice(0, 80).replace(/\s+/g, ' ')}`);
  }
  const envelope = FootprintIndexSchema.safeParse(value);
  if (!envelope.success) throw new Error(`the lidar footprint index does not fit (it needs a features list):\n${z.prettifyError(envelope.error)}`);
  return names.map((name) => {
    const found = envelope.data.features.find((f) => typeof f === 'object' && f !== null && f.properties?.name === name);
    if (found === undefined) throw new Error(`the footprint index has no resource named ${name}`);
    const parsed = FootprintFeatureSchema.safeParse(found);
    if (!parsed.success) throw new Error(`the footprint of ${name} does not fit:\n${z.prettifyError(parsed.error)}`);
    const g = parsed.data.geometry;
    const polygons = g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates];
    return { name, rings: polygons.map((p) => p[0]) };
  });
}

/** The count of points PDAL read, from its parsed `--metadata` file. Throws a plain message when the statistic is missing or its count is not a whole number of zero or more. */
export function parsePointCount(metadata) {
  const parsed = PdalStatsSchema.safeParse(metadata);
  if (!parsed.success) throw new Error(`the point-cloud tool's statistics do not hold a point count (stages.filters.stats.statistic[0].count):\n${z.prettifyError(parsed.error)}`);
  return parsed.data.stages['filters.stats'].statistic[0].count;
}
