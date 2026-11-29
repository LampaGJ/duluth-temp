/**
 * The words of the "My location" card. Every function is pure, so each state's text is tested without a page.
 * Short, plain sentences; temperatures follow the page's unit switch.
 */
import type { Station } from '../contract';
import { haversineKm, bearingDeg } from '../geo';
import { compassWord } from '../data/wind';
import { DOWNTOWN } from '../scene/hoods';
import { formatAge, formatTemp, metresToFeet, type Unit } from './format';
import type { LocationState, NearestByCost, UnavailableReason } from './locate';

/** The one line of small print on every card. */
export const PRIVACY_NOTE = 'Your position stays on this device.';

/** A station this close in height to the person is "at the same height", metres. */
export const SAME_HEIGHT_M = 5;

/** A fix older than this gets its age on the card, ms. */
export const SHOW_AGE_AFTER_MS = 60_000;

/** The parts of a station the card reads. */
export interface CardStation {
  key: string;
  name: string;
  headline: Pick<Station['headline'], 'tempC'>;
}

export interface CardInput {
  state: LocationState;
  unit: Unit;
  /** The clock, ms. */
  now: number;
  /** The place phrase for the fix: "in Lakeside-Lester Park", "near Hermantown", "14 km north-west of downtown". */
  place: string;
  /** The map's ground height under the person, metres; null when unknown. */
  groundM: number | null;
  /** The nearest reading by the elevation-weighted rule; null when there is none. */
  nearest: NearestByCost<CardStation> | null;
}

export interface CardContent {
  /** One sentence per line, in order. */
  lines: string[];
  /** The station the "Show station" button selects; null when there is none to show. */
  stationKey: string | null;
  /** The small print. */
  privacy: string;
  /** `problem` for a refusal or a failure. */
  tone: 'info' | 'problem';
}

/** `10 m`, `450 m`, `1.2 km`, `14 km`. */
export function distanceWords(m: number): string {
  if (m < 995) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  const km = m / 1000;
  return km < 9.95 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

/** `at the same height` within `SAME_HEIGHT_M`, else `30 m lower` or `30 m higher` (the station, against the person). */
export function heightWords(elevDiffM: number): string {
  if (Math.abs(elevDiffM) < SAME_HEIGHT_M) return 'at the same height';
  return `${Math.round(Math.abs(elevDiffM))} m ${elevDiffM > 0 ? 'higher' : 'lower'}`;
}

/** `Ground here: 215 m (706 ft).` */
export function groundLine(groundM: number): string {
  return `Ground here: ${Math.round(groundM)} m (${Math.round(metresToFeet(groundM))} ft).`;
}

/** `Position accurate to about 12 m.`, or kilometres when it is coarse. */
export function accuracyWords(accuracyM: number): string {
  const about = accuracyM >= 1000 ? `${(accuracyM / 1000).toFixed(1)} km` : `${Math.max(1, Math.round(accuracyM))} m`;
  return `Position accurate to about ${about}.`;
}

/** `Last updated 3 min ago.` for a fix over a minute old; null for a newer one. */
export function ageLine(at: number, now: number): string | null {
  if (now - at < SHOW_AGE_AFTER_MS) return null;
  const age = formatAge(new Date(at).toISOString(), new Date(now));
  return `Last updated ${age}.`;
}

/** `You are outside the map area, about 85 km south of downtown Duluth.` */
export function outsideLine(lon: number, lat: number): string {
  const km = Math.round(haversineKm(DOWNTOWN.lat, DOWNTOWN.lon, lat, lon));
  const dir = compassWord(bearingDeg(DOWNTOWN.lat, DOWNTOWN.lon, lat, lon)) ?? 'north';
  return `You are outside the map area, about ${km} km ${dir} of downtown Duluth.`;
}

const UNAVAILABLE_TEXT: Record<UnavailableReason, string> = {
  'no-support': 'This browser cannot share a position, so My location is not available here.',
  timeout: 'Your position was not found in time. Check that location is turned on for your device, then tap the button to try again.',
  'position-unavailable': 'Your device could not work out where it is. Try again with a clearer view of the sky, or tap the button to retry.',
};

const DENIED_TEXT = 'Location is turned off for this page. To use it, allow location for this site in your browser settings, then tap the button again.';

/** "You are in …": the place phrase as a sentence. A distance from downtown names the city. */
const whereLine = (place: string): string => `You are ${place.endsWith(' of downtown') ? `${place} Duluth` : place}.`;

/** `Nearest reading: 41° at Name, 1.2 km north-west and 30 m lower.` */
function nearestLine(n: NearestByCost<CardStation>, unit: Unit): string {
  const dir = compassWord(n.bearingDeg) ?? '';
  const temp = formatTemp(n.station.headline.tempC, unit);
  return `Nearest reading: ${temp} at ${n.station.name}, ${distanceWords(n.horizontalM)} ${dir} and ${heightWords(n.elevDiffM)}.`;
}

/** The card for a state, or null while idle (the card is hidden). */
export function cardContent(input: CardInput): CardContent | null {
  const { state } = input;
  const make = (lines: string[], tone: CardContent['tone'] = 'info', stationKey: string | null = null): CardContent => ({
    lines,
    stationKey,
    privacy: PRIVACY_NOTE,
    tone,
  });
  switch (state.status) {
    case 'idle':
      return null;
    case 'asking':
      return make(['Finding your position…']);
    case 'denied':
      return make([DENIED_TEXT], 'problem');
    case 'unavailable':
      return make([UNAVAILABLE_TEXT[state.reason]], 'problem');
    case 'outside':
      return make([outsideLine(state.lon, state.lat)]);
    case 'tracking': {
      const lines = [whereLine(input.place)];
      if (input.groundM !== null) lines.push(groundLine(input.groundM));
      lines.push(input.nearest ? nearestLine(input.nearest, input.unit) : 'No station has a fresh air reading right now.');
      lines.push(accuracyWords(state.accuracyM));
      const age = ageLine(state.at, input.now);
      if (age) lines.push(age);
      return make(lines, 'info', input.nearest?.station.key ?? null);
    }
  }
}
