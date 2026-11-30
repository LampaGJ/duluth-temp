/**
 * The four extra line layers, as baked by `scripts/build-ways.mjs` into `public/property/`: streets (every ordinary street, OpenStreetMap
 * contributors, ODbL), minor ways (alleys, service roads, paths, tracks, steps, cycleways: OpenStreetMap contributors, ODbL), the City of
 * Duluth's official trails, and streams (the City of Duluth's, and OpenStreetMap's outside the city). Each file is in the record format of `duluth-lines.json` (`lineData.ts`): coordinates are integers in
 * eighths of a pixel of the inner elevation grid, x east, y south, from the crop's north-west corner, and a line's `points` are a flat
 * `[x0, y0, x1, y1, ...]` array. Each layer loads the first time its switch is turned on, so the start of the page does not wait for them.
 * Everything here is pure except `loadExtraLines`.
 */

import { z } from 'zod';
import { GridSchema, type GridIdentity } from './gridSchema';
import { FlatPointsSchema, LINE_QUANTUM, SourceSchema } from './lineData';
import { gridMismatch } from './neighborhoodData';
import { assetUrl } from './terrain';

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/, { error: 'expected a sha256 in lower-case hex' });

/** Minor ways: an alley and a service road are pale thin ribbons; the rest are drawn as fine dashed or dotted lines. */
export const WAY_CLASSES = ['alley', 'service', 'pedestrian', 'living_street', 'track', 'footway', 'path', 'steps', 'cycleway'] as const;
/** A city trail by its main use. */
export const TRAIL_CLASSES = ['hike', 'bike', 'multi', 'ski', 'other'] as const;
/** A stream; `trout` is a segment the city flags as a trout stream. */
export const STREAM_CLASSES = ['stream', 'trout'] as const;

/**
 * An ordinary street by its OpenStreetMap road class, quietest first (a link road is folded into its base class): the County and City streets
 * that no other layer draws. The numbered highway routes are the lines layer's, and a trunk, primary or secondary way that runs along one is
 * left out of the file by the bake.
 */
export const STREET_CLASSES = ['residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'trunk'] as const;

export const EXTRA_LAYER_KEYS = ['streets', 'ways', 'trails', 'streams'] as const;
export type ExtraLayerKey = (typeof EXTRA_LAYER_KEYS)[number];

/** The baked file of each layer, relative to the site root, and the `format` it carries. */
export const EXTRA_LAYERS: Record<ExtraLayerKey, { file: string; format: string }> = {
  streets: { file: 'property/streets.json', format: 'duluth-streets' },
  ways: { file: 'property/ways.json', format: 'duluth-ways' },
  trails: { file: 'property/trails.json', format: 'duluth-trails' },
  streams: { file: 'property/streams.json', format: 'duluth-streams' },
};

/**
 * Builds the schema of one baked line file (streets, ways, trails or streams) for its `format` and its list of classes.
 *
 * @displayName Extra line layer file
 * @strategicPurpose The four extra line layers share one baked shape, so one builder keeps them identical and a file of the wrong format or class fails on load instead of drawing wrong lines.
 * @tacticalObjective Returns a schema for a file carrying the format and version, the grid, the quantum, the simplification tolerances, its sources and code hashes, its counts and its lines (class, optional name, flat points).
 */
function fileSchema<const C extends readonly [string, ...string[]]>(format: string, classes: C) {
  const LineSchema = z.object({
    class: z.enum(classes),
    /** A trail's or a stream's own name, when it has one. */
    name: z.string().min(1).optional(),
    points: FlatPointsSchema,
  });
  return z
    .object({
      format: z.literal(format, { error: `this is not a ${format} file` }),
      version: z.literal(1, { error: `unsupported ${format} version` }),
      grid: GridSchema,
      quantum: z.literal(LINE_QUANTUM),
      /** The simplification tolerance used for each class, metres. */
      tolerancesM: z.record(z.string(), z.number().positive()),
      /** The elevation PNG the water test used, when the bake cut lines at the water's edge (streams). */
      terrain: z.object({ file: z.string(), sha256: Hex64, waterLevelM: z.number(), waterMarginM: z.number() }).optional(),
      /** The highway routes file the bake dropped already-drawn ways against, and the rule it used (streets only). */
      routes: z
        .object({
          file: z.string().min(1),
          sha256: Hex64,
          radiusM: z.number().positive(),
          stepM: z.number().positive(),
          share: z.number().gt(0).lte(1),
          /** A way along a route for this share or more (under `share`) has that stretch cut out. */
          cutShare: z.number().gt(0).lt(1),
          classes: z.array(z.string()).min(1),
        })
        .optional(),
      sources: z.array(SourceSchema).min(1),
      code: z.record(z.string(), Hex64),
      counts: z.object({
        lines: z.int().nonnegative(),
        points: z.int().nonnegative(),
        byClass: z.record(z.string(), z.int().nonnegative()),
        /** What the bake left out, by reason (ways only). */
        dropped: z.record(z.string(), z.int().nonnegative()).optional(),
      }),
      lines: z.array(LineSchema),
    })
    .refine((f) => f.counts.lines === f.lines.length, { error: 'counts.lines does not match the list' })
    .refine((f) => f.counts.points === f.lines.reduce((s, l) => s + l.points.length / 2, 0), { error: 'counts.points does not match the lines' })
    .refine(
      (f) => {
        const by: Record<string, number> = {};
        for (const l of f.lines) by[l.class] = (by[l.class] ?? 0) + 1;
        const keys = new Set([...Object.keys(by), ...Object.keys(f.counts.byClass)]);
        for (const k of keys) if ((by[k] ?? 0) !== (f.counts.byClass[k] ?? 0)) return false;
        return true;
      },
      { error: 'counts.byClass does not match the lines' },
    );
}

export const WaysJsonSchema = fileSchema('duluth-ways', WAY_CLASSES);
export const TrailsJsonSchema = fileSchema('duluth-trails', TRAIL_CLASSES);
export const StreamsJsonSchema = fileSchema('duluth-streams', STREAM_CLASSES);
export const StreetsJsonSchema = fileSchema('duluth-streets', STREET_CLASSES);

/** The parsed file of any of the four layers (the classes differ, the shape does not). */
export type ExtraLinesJson = Omit<z.infer<typeof WaysJsonSchema>, 'format' | 'lines'> & {
  format: string;
  lines: { class: string; name?: string | undefined; points: number[] }[];
};

const SCHEMAS: Record<ExtraLayerKey, z.ZodType<ExtraLinesJson>> = {
  streets: StreetsJsonSchema as unknown as z.ZodType<ExtraLinesJson>,
  ways: WaysJsonSchema as unknown as z.ZodType<ExtraLinesJson>,
  trails: TrailsJsonSchema as unknown as z.ZodType<ExtraLinesJson>,
  streams: StreamsJsonSchema as unknown as z.ZodType<ExtraLinesJson>,
};

/** Check a layer's parsed JSON against its schema and the terrain it goes on. Throws with a plain reason. */
export function readExtraLines(key: ExtraLayerKey, json: unknown, innerGrid: GridIdentity): ExtraLinesJson {
  const parsed = SCHEMAS[key].safeParse(json);
  if (!parsed.success) throw new Error(`line file ${EXTRA_LAYERS[key].file} is not valid: ${z.prettifyError(parsed.error)}`);
  const mismatch = gridMismatch(parsed.data.grid, innerGrid);
  if (mismatch) throw new Error(`the line file ${EXTRA_LAYERS[key].file} does not fit the terrain: ${mismatch}`);
  return parsed.data;
}

/** Fetch and check one baked line file. Throws with a plain reason on any failure; the caller warns once and the layer stays off. */
export async function loadExtraLines(key: ExtraLayerKey, innerGrid: GridIdentity): Promise<ExtraLinesJson> {
  const res = await fetch(assetUrl(EXTRA_LAYERS[key].file), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${EXTRA_LAYERS[key].file}: HTTP ${res.status}`);
  return readExtraLines(key, await res.json(), innerGrid);
}
