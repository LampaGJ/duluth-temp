/** Pure display formatting. Temperatures arrive in Celsius; units and time zones are applied here only. */
import type { Wind } from '../contract';
import { beaufortScale, compassWord, msToMph } from '../data/wind';

export type Unit = 'F' | 'C';

const MINUS = '−';
const DISPLAY_TZ = 'America/Chicago';

export const cToF = (c: number): number => (c * 9) / 5 + 32;
export const metresToFeet = (m: number): number => m * 3.280839895;
export const kmToMiles = (km: number): number => km * 0.621371192;

/** A number with `decimals` places and a true minus sign; never "−0". */
function signed(n: number, decimals: number): string {
  const text = n.toFixed(decimals);
  const isZero = Number(text) === 0;
  if (isZero) return (0).toFixed(decimals);
  return text.startsWith('-') ? MINUS + text.slice(1) : text;
}

/** `38°` / `38.1°` in the chosen unit. */
export function formatTemp(tempC: number, unit: Unit, decimals = 0): string {
  const v = unit === 'F' ? cToF(tempC) : tempC;
  return `${signed(v, decimals)}°`;
}

/** An estimated temperature, `~38°`: the tilde says it is not a reading, and reads without colour. */
export function formatEstimate(tempC: number, unit: Unit, decimals = 0): string {
  return `~${formatTemp(tempC, unit, decimals)}`;
}

/** `38.1 °F · 3.4 °C`, one decimal each. */
export function formatBothUnits(tempC: number): string {
  return `${signed(cToF(tempC), 1)} °F · ${signed(tempC, 1)} °C`;
}

/** `46.78670, −92.10050` (for display). */
export function formatCoords(lat: number, lon: number): string {
  return `${signed(lat, 5)}, ${signed(lon, 5)}`;
}

/** `46.78670,-92.10050` (plain hyphen, no space, for the clipboard). */
export function formatCoordsPlain(lat: number, lon: number): string {
  return `${lat.toFixed(5)},${lon.toFixed(5)}`;
}

/** `3.2 km (2.0 mi)`. */
export function formatDistance(km: number): string {
  return `${km.toFixed(1)} km (${kmToMiles(km).toFixed(1)} mi)`;
}

/** `9 min ago`, `2 h 5 min ago`, `1 d 3 h ago`. */
export function formatAge(observedAt: string, now: Date): string {
  const t = Date.parse(observedAt);
  if (Number.isNaN(t)) return 'time unknown';
  const min = Math.floor((now.getTime() - t) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  const restMin = min % 60;
  if (hours < 24) return restMin === 0 ? `${hours} h ago` : `${hours} h ${restMin} min ago`;
  const days = Math.floor(hours / 24);
  const restH = hours % 24;
  return restH === 0 ? `${days} d ago` : `${days} d ${restH} h ago`;
}

const clockFormats = new Map<boolean, Intl.DateTimeFormat>();
function clockFormat(withZone: boolean): Intl.DateTimeFormat {
  let f = clockFormats.get(withZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: DISPLAY_TZ,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      ...(withZone ? { timeZoneName: 'short' as const } : {}),
    });
    clockFormats.set(withZone, f);
  }
  return f;
}

/** `10:14 AM` or `10:14 AM CST`, in America/Chicago. */
export function formatClock(iso: string, withZone: boolean): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 'time unknown';
  // Newer ICU puts a narrow no-break space before AM/PM; use a plain space.
  // eslint-disable-next-line no-irregular-whitespace -- the class holds a narrow no-break space and a no-break space on purpose (the clock format emits them)
  return clockFormat(withZone).format(new Date(t)).replace(/[  ]/g, ' ');
}

// ---------------------------------------------------------------------------
// Wind. Speeds arrive in metres per second; the page's unit switch picks miles or kilometres per hour.
// ---------------------------------------------------------------------------

export type WindUnit = 'mph' | 'km/h';

/** The parts of a wind the compact forms read; a neighborhood's wind fits too. */
type WindLike = Pick<Wind, 'speedMs' | 'fromDeg'> & { gustMs?: number | null };

/** The wind unit that goes with the page's temperature unit: mph with Fahrenheit, km/h with Celsius. The one place this is decided. */
export const windUnit = (unit: Unit): WindUnit => (unit === 'F' ? 'mph' : 'km/h');

/** A wind speed (m/s) as a whole number in the unit the page shows. */
const windSpeedIn = (ms: number, unit: Unit): number => Math.round(unit === 'F' ? msToMph(ms) : ms * 3.6);

/** `13 mph` or `22 km/h`, from metres per second. */
export const formatWindSpeed = (ms: number, unit: Unit): string => `${windSpeedIn(ms, unit)} ${windUnit(unit)}`;

/**
 * The station detail's wind line: `Wind: 13 mph from the north-west, gusts 20 mph (moderate breeze)`, `Wind: calm`, or
 * `Wind: 4 mph, direction not reported (light breeze)`. A gust that rounds to the same number as the speed is left out.
 */
export function formatWindLine(wind: Pick<Wind, 'speedMs' | 'fromDeg' | 'gustMs'>, unit: Unit): string {
  const { force, word } = beaufortScale(wind.speedMs);
  if (force === 0) return 'Wind: calm';
  const from = compassWord(wind.fromDeg);
  const gusts = wind.gustMs !== null && windSpeedIn(wind.gustMs, unit) > windSpeedIn(wind.speedMs, unit) ? `, gusts ${formatWindSpeed(wind.gustMs, unit)}` : '';
  const where = from === null ? ', direction not reported' : ` from the ${from}`;
  return `Wind: ${formatWindSpeed(wind.speedMs, unit)}${where}${gusts} (${word})`;
}

/** True when the wind was measured more than 10 minutes before or after the temperature, so the wind gets its own age. */
export function windAgeDiffers(windObservedAt: string, tempObservedAt: string): boolean {
  const w = Date.parse(windObservedAt);
  const t = Date.parse(tempObservedAt);
  if (Number.isNaN(w) || Number.isNaN(t)) return false;
  return Math.abs(w - t) > 10 * 60_000;
}

/** `13 mph NW`, `13 mph` with no direction, `calm`, and an empty string when there is no wind. */
export function formatWindCompact(wind: WindLike | null | undefined, unit: Unit): string {
  if (!wind) return '';
  if (beaufortScale(wind.speedMs).force === 0) return 'calm';
  const from = compassWord(wind.fromDeg);
  const abbreviation =
    from === null
      ? ''
      : ` ${from
          .split('-')
          .map((p) => p.charAt(0).toUpperCase())
          .join('')}`;
  return `${formatWindSpeed(wind.speedMs, unit)}${abbreviation}`;
}

/** A neighborhood's wind for its table: the compact form, or `no wind data`. */
export const formatHoodWind = (wind: WindLike | null | undefined, unit: Unit): string => (wind ? formatWindCompact(wind, unit) : 'no wind data');
