/**
 * How the four extra line layers look: one style per class, as plain data (`extraLineLayer.ts` hands the table to the shader, the legend reads
 * the trail colours from it). Colours are 0..1 RGB as the shader mixes them, like `ROAD_STYLE` in `lines.ts`.
 *
 * The intent, by layer. Streets: pale ribbons like a paper street map, a step wider and warmer from tertiary up. Ways: an alley and a service road are thin pale ribbons like the local streets; a track, a footway, a path and steps are fine
 * dashed or dotted light lines (steps a tight ladder); a cycleway is a solid teal line no other way uses. Trails: bold, coloured by main use,
 * with a dark casing so a bright line reads over forest. Streams: thin blue lines, a flagged trout stream slightly bolder.
 */

import type { ExtraLayerKey } from './extraLineData';
import type { STREAM_CLASSES, STREET_CLASSES, TRAIL_CLASSES, WAY_CLASSES } from './extraLineData';

type Rgb = readonly [number, number, number];

export interface ExtraStyle {
  /** Half the ribbon width close up, km. */
  halfKm: number;
  /** Least on-screen width, pixels: the vertex shader widens a far ribbon to this, so it never flickers away. */
  minPx: number;
  /** Lift above the drawn surface, metres (before the exaggeration): the higher style lies on top where two lines cross. */
  liftM: number;
  core: Rgb;
  casing: Rgb;
  /** Dash length and the period it repeats at, metres along the line; null for a solid line. */
  dash: { onM: number; periodM: number } | null;
}

type Styles<C extends readonly string[]> = Record<C[number], ExtraStyle>;

export const EXTRA_STYLES: {
  streets: Styles<typeof STREET_CLASSES>;
  ways: Styles<typeof WAY_CLASSES>;
  trails: Styles<typeof TRAIL_CLASSES>;
  streams: Styles<typeof STREAM_CLASSES>;
} = {
  // Streets: a paper street map. A residential or unclassified street is a thin pale ribbon a little wider than an alley; a collector and
  // above (tertiary, secondary, primary, trunk) is a step wider and warmer, each class a little more than the one before. All of them are
  // lighter and thinner than the highways of the lines layer (`HALF_KM`, `MIN_PX` in `lines.ts`) and lie just under them (lift under 2 m).
  streets: {
    residential: { halfKm: 0.0036, minPx: 1.3, liftM: 1.4, core: [0.9, 0.89, 0.86], casing: [0.45, 0.44, 0.42], dash: null },
    unclassified: { halfKm: 0.0036, minPx: 1.3, liftM: 1.4, core: [0.86, 0.85, 0.81], casing: [0.43, 0.42, 0.39], dash: null },
    tertiary: { halfKm: 0.0045, minPx: 1.6, liftM: 1.5, core: [0.93, 0.9, 0.82], casing: [0.42, 0.39, 0.33], dash: null },
    secondary: { halfKm: 0.005, minPx: 1.75, liftM: 1.6, core: [0.94, 0.89, 0.78], casing: [0.41, 0.37, 0.3], dash: null },
    primary: { halfKm: 0.0055, minPx: 1.9, liftM: 1.7, core: [0.95, 0.88, 0.74], casing: [0.4, 0.35, 0.27], dash: null },
    trunk: { halfKm: 0.006, minPx: 2, liftM: 1.8, core: [0.95, 0.87, 0.7], casing: [0.39, 0.33, 0.25], dash: null },
  },
  ways: {
    alley: { halfKm: 0.0028, minPx: 1.2, liftM: 1.3, core: [0.85, 0.84, 0.8], casing: [0.4, 0.39, 0.37], dash: null },
    service: { halfKm: 0.003, minPx: 1.2, liftM: 1.3, core: [0.8, 0.79, 0.76], casing: [0.4, 0.39, 0.37], dash: null },
    pedestrian: { halfKm: 0.0035, minPx: 1.2, liftM: 1.3, core: [0.9, 0.86, 0.8], casing: [0.5, 0.45, 0.4], dash: null },
    living_street: { halfKm: 0.003, minPx: 1.2, liftM: 1.3, core: [0.8, 0.79, 0.76], casing: [0.4, 0.39, 0.37], dash: null },
    track: { halfKm: 0.0018, minPx: 1.1, liftM: 1.2, core: [0.86, 0.74, 0.5], casing: [0.3, 0.22, 0.12], dash: { onM: 14, periodM: 22 } },
    footway: { halfKm: 0.0012, minPx: 1, liftM: 1.2, core: [0.99, 0.98, 0.92], casing: [0.28, 0.25, 0.2], dash: { onM: 3, periodM: 7 } },
    path: { halfKm: 0.0013, minPx: 1, liftM: 1.2, core: [0.99, 0.96, 0.86], casing: [0.28, 0.25, 0.2], dash: { onM: 6, periodM: 10 } },
    steps: { halfKm: 0.0016, minPx: 1.1, liftM: 1.2, core: [0.97, 0.97, 0.97], casing: [0.28, 0.25, 0.2], dash: { onM: 1, periodM: 2.4 } },
    cycleway: { halfKm: 0.0018, minPx: 1.3, liftM: 1.4, core: [0.1, 0.72, 0.78], casing: [0.04, 0.22, 0.3], dash: null },
  },
  trails: {
    other: { halfKm: 0.0022, minPx: 1.5, liftM: 1.5, core: [0.72, 0.72, 0.7], casing: [0.12, 0.12, 0.12], dash: null },
    ski: { halfKm: 0.0028, minPx: 1.9, liftM: 1.7, core: [0.3, 0.7, 1], casing: [0.05, 0.12, 0.25], dash: null },
    hike: { halfKm: 0.003, minPx: 2, liftM: 1.9, core: [1, 0.9, 0.2], casing: [0.2, 0.14, 0.02], dash: null },
    bike: { halfKm: 0.003, minPx: 2, liftM: 2.1, core: [1, 0.4, 0.1], casing: [0.25, 0.07, 0.02], dash: null },
    multi: { halfKm: 0.0034, minPx: 2.2, liftM: 2.3, core: [0.95, 0.25, 0.8], casing: [0.25, 0.04, 0.2], dash: null },
  },
  streams: {
    stream: { halfKm: 0.002, minPx: 1.3, liftM: 1.4, core: [0.3, 0.62, 1], casing: [0.08, 0.2, 0.45], dash: null },
    trout: { halfKm: 0.0028, minPx: 1.7, liftM: 1.5, core: [0.2, 0.5, 1], casing: [0.05, 0.15, 0.4], dash: null },
  },
};

/** The styles of a layer in the order of its class list, and the index of each class in that list (the `aKind` of its vertices). */
export function styleTable(layer: ExtraLayerKey, classes: readonly string[]): { styles: ExtraStyle[]; index: Record<string, number> } {
  const byClass = EXTRA_STYLES[layer] as Record<string, ExtraStyle>;
  const index: Record<string, number> = {};
  const styles = classes.map((c, i) => {
    const s = byClass[c];
    if (!s) throw new Error(`no style for ${layer} class ${c}`);
    index[c] = i;
    return s;
  });
  return { styles, index };
}

const hex = (c: Rgb) =>
  `#${c
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/** The trails' legend: each main use with the colour it is drawn in (the colour comes from `EXTRA_STYLES`, so the two cannot drift). */
export const TRAIL_LEGEND: readonly { cls: 'hike' | 'bike' | 'multi' | 'ski'; label: string; css: string }[] = [
  { cls: 'hike', label: 'hiking', css: hex(EXTRA_STYLES.trails.hike.core) },
  { cls: 'bike', label: 'mountain bike', css: hex(EXTRA_STYLES.trails.bike.core) },
  { cls: 'multi', label: 'hike and bike', css: hex(EXTRA_STYLES.trails.multi.core) },
  { cls: 'ski', label: 'ski', css: hex(EXTRA_STYLES.trails.ski.core) },
];

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * The coverage (0..1) of a dashed line at `distM` metres along it, the dash being `onM` of every `periodM`, seen at `mPerPx` metres per screen
 * pixel. It is the rule the ribbon shader applies: a soft edge about a pixel wide, and when a period is under about three pixels the average
 * coverage instead, so a far dotted line reads as a faint steady line and not as noise.
 */
export function dashCoverage(distM: number, onM: number, periodM: number, mPerPx: number): number {
  const duty = onM / periodM;
  const cyc = (((distM / periodM) % 1) + 1) % 1;
  const dk = mPerPx / periodM;
  const w = Math.min(0.5, Math.max(0.0005, dk));
  const m = 1 - smoothstep(duty - w, duty + w, cyc);
  const fade = smoothstep(0.25, 0.5, dk);
  return m + (duty - m) * fade;
}
