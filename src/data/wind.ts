// Wind: the validity rules (one place), unit conversions, and the small pure helpers the wind-sock
// drawing reads. Everything here is pure: `now` is an argument and nothing reads the clock.
//
// Conventions (also in src/contract.ts, `Wind`): speeds are metres per second; a direction is the one the
// wind blows FROM, in degrees clockwise from north (0 = from the north, 90 = from the east).
import type { Wind, WindCounts } from '../contract';
import { isExpired } from './sources/common';
import { round2 } from './util';

/** A speed above this is not a wind (the strongest gusts ever measured on Earth are about 113 m/s; 75 m/s is a hurricane's top). */
export const MAX_WIND_MS = 75;
/** A speed below this is calm: it has no direction. */
export const CALM_BELOW_MS = 0.3;

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

const MS_PER_KNOT = 1852 / 3600;
const MS_PER_MPH = 1609.344 / 3600;

export const knotsToMs = (kt: number): number => kt * MS_PER_KNOT;
export const mphToMs = (mph: number): number => mph * MS_PER_MPH;
export const kmhToMs = (kmh: number): number => kmh / 3.6;
export const msToKnots = (ms: number): number => ms / MS_PER_KNOT;
export const msToMph = (ms: number): number => ms / MS_PER_MPH;

/** The speed units the NWS API is known to use, by `unitCode`, as a factor to metres per second. */
const NWS_SPEED_UNITS: Readonly<Record<string, (v: number) => number>> = {
  'wmoUnit:km_h-1': kmhToMs,
  'wmoUnit:m_s-1': (v) => v,
  'wmoUnit:kt': knotsToMs,
  'wmoUnit:mi_h-1': mphToMs,
};

/**
 * An NWS `{ unitCode, value }` speed in m/s, converted by its unit code (never assumed). Null when the
 * quantity or its value is missing; NaN when the unit code is one this code does not know, so the
 * caller counts it as unreadable instead of guessing.
 */
export function nwsQuantityToMs(q: { unitCode: string; value: number | null } | null | undefined): number | null {
  if (q === null || q === undefined || q.value === null) return null;
  const convert = NWS_SPEED_UNITS[q.unitCode];
  return convert ? convert(q.value) : Number.NaN;
}

// ---------------------------------------------------------------------------
// Validity
// ---------------------------------------------------------------------------

export const emptyWindCounts = (): WindCounts => ({
  reporting: 0,
  absent: 0,
  badSpeed: 0,
  expired: 0,
  unattached: 0,
  badDirection: 0,
  droppedGust: 0,
});

/** A wind as a source gave it, already in m/s and degrees. Missing values are null or undefined; garbage is NaN. */
export interface WindInput {
  speedMs: number | null | undefined;
  fromDeg?: number | null | undefined;
  gustMs?: number | null | undefined;
  /** ISO-8601 UTC. */
  observedAt: string;
}

interface Cleaned {
  /** Null when there is no usable speed. */
  wind: Pick<Wind, 'speedMs' | 'fromDeg' | 'gustMs'> | null;
  absent: boolean;
  badSpeed: boolean;
  badDirection: boolean;
  droppedGust: boolean;
}

const validSpeed = (v: number) => Number.isFinite(v) && v >= 0 && v <= MAX_WIND_MS;

/**
 * The clock-free rules. Speed 0 to 75 m/s (anything else is no wind); direction 0 to 360 with 360 read as 0
 * (anything else becomes "no direction"); a speed under 0.3 m/s is calm and has no direction; a gust below
 * the speed, or not a believable speed, is dropped and the wind stays.
 */
function clean(speed: number | null | undefined, dir: number | null | undefined, gust: number | null | undefined): Cleaned {
  const none = { wind: null, absent: false, badSpeed: false, badDirection: false, droppedGust: false };
  if (speed === null || speed === undefined) return { ...none, absent: true };
  if (!validSpeed(speed)) return { ...none, badSpeed: true };
  const speedMs = round2(speed);

  let fromDeg: number | null = null;
  let badDirection = false;
  if (speedMs >= CALM_BELOW_MS && dir !== null && dir !== undefined) {
    if (Number.isFinite(dir) && dir >= 0 && dir <= 360) fromDeg = dir === 360 ? 0 : dir;
    else badDirection = true;
  }

  let gustMs: number | null = null;
  let droppedGust = false;
  if (gust !== null && gust !== undefined) {
    const g = validSpeed(gust) ? round2(gust) : Number.NaN;
    if (Number.isFinite(g) && g >= speedMs) gustMs = g;
    else droppedGust = true;
  }
  return { wind: { speedMs, fromDeg, gustMs }, absent: false, badSpeed: false, badDirection, droppedGust };
}

/** The validity rules without the clock: used for the model grid, where nothing is counted. Null when there is no usable speed. */
export function cleanWindValues(
  speed: number | null | undefined,
  dir: number | null | undefined,
  gust: number | null | undefined,
): Pick<Wind, 'speedMs' | 'fromDeg' | 'gustMs'> | null {
  return clean(speed, dir, gust).wind;
}

/**
 * The one place a wind is judged. Returns the wind to keep, or null, and adds exactly one count to `counts`
 * for a dropped wind (`absent`, `badSpeed` or `expired`, checked in that order) or a repair (`badDirection`,
 * `droppedGust`) to a kept one. A kept wind is not yet counted `reporting`: that happens when an air reading
 * carries it (see `attachWind` in sources/common.ts). It never touches a temperature.
 */
export function checkWind(input: WindInput, now: Date, counts: WindCounts): Wind | null {
  const c = clean(input.speedMs, input.fromDeg, input.gustMs);
  if (c.absent) {
    counts.absent += 1;
    return null;
  }
  if (c.badSpeed || c.wind === null) {
    counts.badSpeed += 1;
    return null;
  }
  if (isExpired(input.observedAt, now)) {
    counts.expired += 1;
    return null;
  }
  if (c.badDirection) counts.badDirection += 1;
  if (c.droppedGust) counts.droppedGust += 1;
  return { ...c.wind, observedAt: input.observedAt };
}

// ---------------------------------------------------------------------------
// Helpers for drawing and words
// ---------------------------------------------------------------------------

/**
 * The way the air MOVES, as east and north components in the same units as the speed. A wind from the north
 * (0 degrees) moves south, so `windToVector(10, 0)` is about `{ east: 0, north: -10 }`. A calm wind or one
 * with no direction gives a zero vector.
 */
export function windToVector(speedMs: number, fromDeg: number | null): { east: number; north: number } {
  if (fromDeg === null || !(speedMs > 0)) return { east: 0, north: 0 };
  const rad = (fromDeg * Math.PI) / 180;
  return { east: -speedMs * Math.sin(rad), north: -speedMs * Math.cos(rad) };
}

/** Lower edge of each Beaufort force 0 to 12, m/s, and its plain name. */
const BEAUFORT: readonly (readonly [number, string])[] = [
  [0, 'calm'],
  [0.3, 'light air'],
  [1.6, 'light breeze'],
  [3.4, 'gentle breeze'],
  [5.5, 'moderate breeze'],
  [8, 'fresh breeze'],
  [10.8, 'strong breeze'],
  [13.9, 'near gale'],
  [17.2, 'gale'],
  [20.8, 'strong gale'],
  [24.5, 'storm'],
  [28.5, 'violent storm'],
  [32.7, 'hurricane force'],
];

/** The Beaufort force (0 to 12) and its plain word for a speed in m/s. */
export function beaufortScale(speedMs: number): { force: number; word: string } {
  let force = 0;
  for (let i = 0; i < BEAUFORT.length; i++) if (speedMs >= BEAUFORT[i]![0]) force = i;
  return { force, word: BEAUFORT[force]![1] };
}

const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const;

/** The compass word for a from-direction ("north-west"), eight points, or null when there is no direction. */
export function compassWord(fromDeg: number | null): string | null {
  if (fromDeg === null || !Number.isFinite(fromDeg)) return null;
  const d = ((fromDeg % 360) + 360) % 360;
  return POINTS[Math.floor((d + 22.5) / 45) % 8]!;
}

/** One plain phrase: "moderate breeze from the west", "calm", or "gentle breeze, direction not reported". */
export function describeWind(speedMs: number, fromDeg: number | null): string {
  const { word, force } = beaufortScale(speedMs);
  if (force === 0) return word;
  const from = compassWord(fromDeg);
  return from === null ? `${word}, direction not reported` : `${word} from the ${from}`;
}
