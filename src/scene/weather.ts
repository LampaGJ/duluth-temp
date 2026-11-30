/**
 * The weather simulation the viewer sets by hand (not live conditions): snow, rain and fog, each off / min / med / max, combinable.
 * This module is pure: it turns a `Weather` into the numbers the shaders and the particle layer use, mirrors the shader sums that
 * deserve a test (the particle wrap, the snow cover by slope), and picks the sky colour. `MapScene.setWeather` applies the result.
 */

/** 0 off, 1 min, 2 med, 3 max. */
export type Level = 0 | 1 | 2 | 3;
export const LEVELS: readonly Level[] = [0, 1, 2, 3];

export interface Weather {
  snow: Level;
  rain: Level;
  fog: Level;
}

export const WEATHER_OFF: Readonly<Weather> = Object.freeze({ snow: 0, rain: 0, fog: 0 });

/** The numbers the shaders use. Every one is 0 with weather off except the two shape constants (falloff, flake size). */
export interface WeatherParams {
  /** Height-fog density at the lake level, per km of view ray. */
  fogDensity: number;
  /** Height over the lake (true km, before exaggeration) over which the fog thins by a factor e. */
  fogFalloffKm: number;
  /** Distance haze with no height falloff (aerial perspective, falling-snow and rain murk), per km of view ray. */
  haze: number;
  /** 0..1: how far the sky (and the light) goes from blue toward the weather's grey. */
  overcast: number;
  /** 0..1: the ground snow cover (`snowCoverAt`). */
  snowCover: number;
  /** 0..1: snow on the upper side of the tree sprites. */
  treeSnow: number;
  /** 0..1: snow on the building roofs. */
  roofSnow: number;
  /** 0..1: snow on the road ribbons (ploughed: little until max). */
  roadSnow: number;
  /** 0..1: wet ground and roads. */
  wetness: number;
  /** Falling flakes drawn. */
  snowCount: number;
  /** Flake fall speed, volume heights per second (the volume follows the camera and scales with its distance). */
  snowFall: number;
  /** Flake size at the middle of the volume, CSS pixels (clamped near and far in the shader). */
  flakePx: number;
  /** Rain streaks drawn. */
  rainCount: number;
  /** Rain fall speed, volume heights per second. */
  rainFall: number;
  /** Streak length, as a share of the volume size. */
  streakLength: number;
}

/**
 * THE LEVEL TABLE. Each row is indexed by level [off, min, med, max]. Column 0 is the neutral value.
 *
 * Combination rules (applied in `weatherParams`):
 *   - Fog density and falloff come from the fog level only. Haze is the SUM of the fog, snow and rain haze rows (falling snow and
 *     rain thicken the air), so any two together are murkier than either.
 *   - Overcast follows the STRONGEST of the three levels (`OVERCAST[max(snow, rain, fog)]`); its colour is the average of the
 *     weather colours at that strongest level (`skyColour`).
 *   - Sleet: snow and rain together keep both particle kinds but scale the flakes by `SLEET.flakes`, the streak length by
 *     `SLEET.streak`, and the snow cover, tree and roof snow by `SLEET.cover` (wet snow, partly melted). Wetness stays rain's.
 *   - Fog never adds particles, cover or wetness.
 */
export const TABLE = {
  // Fog: lake-level density per km; height scale in true km (about 120 m of murk at max, the hilltop at 250+ m pokes out).
  fogDensity: [0, 0.02, 0.12, 0.42],
  fogFalloffKm: [0.12, 0.08, 0.09, 0.11],
  fogHaze: [0, 0.006, 0.016, 0.034],
  snowHaze: [0, 0.004, 0.012, 0.03],
  rainHaze: [0, 0.004, 0.01, 0.022],
  overcast: [0, 0.5, 0.78, 0.94],
  // Snow.
  snowCover: [0, 0.32, 0.68, 1],
  treeSnow: [0, 0.08, 0.3, 0.5],
  roofSnow: [0, 0.75, 0.95, 1],
  roadSnow: [0, 0.06, 0.14, 0.5],
  snowCount: [0, 5000, 15000, 40000],
  snowFall: [0, 0.09, 0.11, 0.14],
  // Rain.
  wetness: [0, 0.45, 0.75, 1],
  rainCount: [0, 3000, 9000, 22000],
  rainFall: [0, 0.9, 1.1, 1.3],
  streakLength: [0, 0.007, 0.011, 0.017],
} as const satisfies Record<string, readonly [number, number, number, number]>;

/** Snow and rain together: flakes, streak length and snow cover scaled down (sleet). */
export const SLEET = { flakes: 0.45, streak: 0.4, cover: 0.6 } as const;
/** Flake size, CSS pixels at the middle of the volume. */
export const FLAKE_PX = 3.2;

const at = (row: readonly [number, number, number, number], l: Level): number => row[l];

export function weatherParams(w: Weather): WeatherParams {
  const sleet = w.snow > 0 && w.rain > 0;
  const top = Math.max(w.snow, w.rain, w.fog) as Level;
  const cover = sleet ? SLEET.cover : 1;
  return {
    fogDensity: at(TABLE.fogDensity, w.fog),
    fogFalloffKm: at(TABLE.fogFalloffKm, w.fog),
    haze: at(TABLE.fogHaze, w.fog) + at(TABLE.snowHaze, w.snow) + at(TABLE.rainHaze, w.rain),
    overcast: at(TABLE.overcast, top),
    snowCover: at(TABLE.snowCover, w.snow) * cover,
    treeSnow: at(TABLE.treeSnow, w.snow) * cover,
    roofSnow: at(TABLE.roofSnow, w.snow) * cover,
    roadSnow: at(TABLE.roadSnow, w.snow) * cover,
    wetness: at(TABLE.wetness, w.rain),
    snowCount: Math.round(at(TABLE.snowCount, w.snow) * (sleet ? SLEET.flakes : 1)),
    snowFall: at(TABLE.snowFall, w.snow),
    flakePx: FLAKE_PX,
    rainCount: at(TABLE.rainCount, w.rain),
    rainFall: at(TABLE.rainFall, w.rain),
    streakLength: at(TABLE.streakLength, w.rain) * (sleet ? SLEET.streak : 1),
  };
}

/** True when weather is anything but all off. */
export function weatherOn(w: Weather): boolean {
  return w.snow > 0 || w.rain > 0 || w.fog > 0;
}

/** Falling particles are drawn only with snow or rain on and motion allowed (`prefers-reduced-motion` keeps cover, wet, fog, sky). */
export function particlesAllowed(w: Weather, reducedMotion: boolean): boolean {
  return !reducedMotion && (w.snow > 0 || w.rain > 0);
}

/** A level from anything (a menu value, a typo): rounded and clamped to 0..3. */
export function toLevel(v: unknown): Level {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0;
  return Math.min(3, Math.max(0, n)) as Level;
}

// ---- sky ---------------------------------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

/** The weather colours, sRGB 0..1: snow a pale grey-white, rain a darker grey, fog a flat light grey. */
export const SKY = {
  snow: [0.86, 0.88, 0.9] as Rgb,
  rain: [0.5, 0.54, 0.58] as Rgb,
  fog: [0.76, 0.77, 0.78] as Rgb,
} as const;

/**
 * The sky (and fog) colour, sRGB 0..1: the page sky mixed toward the weather colour by the overcast amount. The colour is the
 * average of the kinds at the strongest level. Weather off returns `base` itself.
 */
export function skyColour(base: Rgb, w: Weather): [number, number, number] {
  const top = Math.max(w.snow, w.rain, w.fog) as Level;
  if (top === 0) return [base[0], base[1], base[2]];
  const kinds = (['snow', 'rain', 'fog'] as const).filter((k) => w[k] === top);
  const target = [0, 1, 2].map((i) => kinds.reduce((s, k) => s + (SKY[k][i] ?? 0), 0) / kinds.length);
  const k = at(TABLE.overcast, top);
  return [0, 1, 2].map((i) => (base[i] ?? 0) + ((target[i] ?? 0) - (base[i] ?? 0)) * k) as [number, number, number];
}

/** `#rrggbb` to sRGB 0..1, or null. */
export function parseHex(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m || !m[1]) return null;
  const v = parseInt(m[1], 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

export function toHex(c: Rgb): string {
  return `#${c
    .map((x) =>
      Math.round(Math.min(1, Math.max(0, x)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

// ---- mirrors of the shader sums -----------------------------------------------------------------------------

type P3 = { x: number; y: number; z: number };

/**
 * The particle wrap (`wxWrap` in the particle shader): a point folded into the cube of side `size` centred on `c`, so the volume
 * that follows the camera is always full. Continuous except where a point leaves one face and enters at the opposite one.
 */
export function wrapInVolume(p: P3, c: P3, size: number): P3 {
  const f = (v: number, m: number): number => {
    const q = (v - m) / size + 0.5;
    return m + (q - Math.floor(q) - 0.5) * size;
  };
  return { x: f(p.x, c.x), y: f(p.y, c.y), z: f(p.z, c.z) };
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Slopes from this angle (degrees) start to shed snow, all of it by `SNOW_SHED_TO_DEG`. */
export const SNOW_SHED_FROM_DEG = 30;
export const SNOW_SHED_TO_DEG = 55;

/**
 * The snow on the ground (0..1) for a cover (`WeatherParams.snowCover`), the true slope in degrees and a ground noise 0..1 (the
 * ground shader's mix of band-limited noise and the forest's crowns). Two parts: a thin even dusting, and drifts that fill in from
 * the noise's high side as the cover grows. The ground stage's `wxSnowAt` does the same sum.
 */
export function snowCoverAt(cover: number, slopeDeg: number, noise: number): number {
  if (!(cover > 0)) return 0;
  const keep = 1 - smoothstep(SNOW_SHED_FROM_DEG, SNOW_SHED_TO_DEG, slopeDeg);
  const v = noise * keep;
  const th = 1 - 0.9 * cover;
  const drift = smoothstep(th - 0.15, th + 0.15, v);
  const dust = 0.32 * smoothstep(0, 0.4, cover) * keep;
  return Math.max(drift, dust);
}
