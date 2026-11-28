/** Pure display formatting. Temperatures arrive in Celsius; units and time zones are applied here only. */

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
  return clockFormat(withZone).format(new Date(t)).replace(/[  ]/g, ' ');
}
