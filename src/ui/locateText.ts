/**
 * The words of the "My location" card. Every function is pure, so each state's text is tested without a page.
 * Short, plain sentences; temperatures follow the page's unit switch.
 */
import type { Station } from '../contract';
import { haversineKm, bearingDeg } from '../geo';
import { compassWord } from '../data/wind';
import { DOWNTOWN } from '../scene/hoods';
import { formatAge, formatTemp, metresToFeet, type Unit } from './format';
import { refusalKind, type BrowserError, type GeoPermission, type LocationState, type NearestByCost, type UnavailableReason } from './locate';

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

/** The kind of device, which decides where the settings are. */
export type Platform = 'ios' | 'android' | 'other';

/**
 * The device's platform from its user agent and touch points. An iPad in desktop mode reports as a Mac, so a "Mac"
 * with more than one touch point is an iPad.
 */
export function platformOf(userAgent: string, maxTouchPoints: number): Platform {
  if (/iPhone|iPad|iPod/.test(userAgent)) return 'ios';
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return 'ios';
  if (/Android/.test(userAgent)) return 'android';
  return 'other';
}

/** `iPad` for an iPad (old agent, or a touch "Mac"), else `iPhone`. Only read when `platformOf` says `ios`. */
export function iosDeviceOf(userAgent: string, maxTouchPoints: number): 'iPhone' | 'iPad' {
  if (/iPad/.test(userAgent)) return 'iPad';
  return /Macintosh/.test(userAgent) && maxTouchPoints > 1 ? 'iPad' : 'iPhone';
}

export interface CardInput {
  state: LocationState;
  /** Where the settings are; `other` when not given. */
  platform?: Platform;
  /** The word for an iOS device; `iPhone` when not given. */
  device?: 'iPhone' | 'iPad';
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
  /** Steps to take, shown as a numbered list under the lines; empty when there are none. */
  steps: string[];
  /** Small print about what the browser reports (under a refusal); null when there is none. */
  detail: string | null;
  /** Small print with the browser's own error (`Safari said: "User denied Geolocation" (code 1)`); null when it gave none. Plain text. */
  errorNote: string | null;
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

/** The line shown under "Finding your position…" once `SLOW_ASK_MS` has passed. */
export const SLOW_ASK_LINE =
  'If your phone did not ask for permission, location may be turned off for the browser. Tap the button to stop, check the settings, and try again.';

const DECLINED_TEXT =
  'You chose not to share your location. To change that, allow location for this site in your browser settings, then tap the button again.';

const IOS_SITE_STEP = 'In Safari, open the page menu in the address bar, then Website Settings, and set Location to Ask.';

const RELOAD_STEP = 'Reload this page and tap the button again.';

/** The browser's own word for its permission, in plain words. */
export function permissionWords(permission: GeoPermission | undefined): string {
  switch (permission) {
    case 'granted':
      return 'granted';
    case 'prompt':
      return 'not decided';
    case 'denied':
      return 'blocked';
    default:
      return 'not available';
  }
}

/** The iOS system step, worded for a site that is already allowed: the phone's own switch for Safari decides. */
const IOS_SYSTEM_STEP =
  'Open Settings, then Privacy & Security, then Location Services. Make sure it is on, then open Safari Websites and choose While Using the App.';

/** The same step, as the second one after the per-site step. */
const IOS_SYSTEM_STEP_AFTER_SITE =
  'If it still refuses, open Settings, then Privacy & Security, then Location Services. Make sure it is on, then open Safari Websites and choose While Using the App.';

/** The per-site step when the site itself is set to Deny. */
const IOS_SITE_DENY_STEP = 'In Safari, tap "aA" or the page menu in the address bar, then Website Settings, and set Location to Ask or Allow.';

/** The permission in the words used when two answers are compared: `allowed`, `not decided`, `blocked`. */
function permissionPhrase(permission: GeoPermission | undefined): string {
  return permission === 'granted' ? 'allowed' : permissionWords(permission);
}

/**
 * The "Browser reports" line. One answer reads `location permission blocked.`; when the answer from before the request
 * differs from the one after it, both are named: `allowed before the request, blocked after it.`
 */
export function permissionDetail(before: GeoPermission | undefined, after: GeoPermission | undefined): string {
  if (before === undefined || before === after) return `Browser reports: location permission ${permissionWords(after)}.`;
  if (after === undefined) return `Browser reports: location permission ${permissionPhrase(before)} before the request.`;
  return `Browser reports: location permission ${permissionPhrase(before)} before the request, ${permissionPhrase(after)} after it.`;
}

/** The text of a refusal: the lead lines and the steps, by how it arrived, what the browser reports and where the settings are. */
function refusalText(
  afterMs: number,
  platform: Platform,
  device: 'iPhone' | 'iPad',
  permission: GeoPermission | undefined,
): { lines: string[]; steps: string[] } {
  if (refusalKind(afterMs) === 'declined') {
    return { lines: platform === 'ios' && device === 'iPhone' ? [DECLINED_TEXT, IOS_SITE_STEP] : [DECLINED_TEXT], steps: [] };
  }
  if (platform === 'ios' && permission === 'granted') {
    // The site is allowed, so only the phone's own switch for Safari can have refused.
    return {
      lines: [`Your ${device} refused without asking. This site is allowed to use location, but the phone's location switch for Safari is off.`],
      steps: [IOS_SYSTEM_STEP, RELOAD_STEP],
    };
  }
  if (platform === 'ios' && permission === 'denied') {
    return {
      // Safari also reports "denied" after the request when the phone's own switch refused it (checked in the iOS 26.5
      // Simulator with location revoked), so the line names both causes; the steps take the site first, then the phone.
      lines: [`Your ${device} refused without asking. Safari reports location as blocked: this site is set to Deny, or the phone's location switch for Safari is off.`],
      steps: [IOS_SITE_DENY_STEP, IOS_SYSTEM_STEP_AFTER_SITE, RELOAD_STEP],
    };
  }
  switch (platform) {
    case 'ios':
      return {
        lines: [`Your ${device} refused without asking, so location is turned off for Safari or for this site.`],
        steps: [
          'Open Settings, then Privacy & Security, then Location Services. Turn Location Services on.',
          'In the same list, open Safari Websites and choose Ask Next Time Or When I Share.',
          IOS_SITE_STEP,
          RELOAD_STEP,
        ],
      };
    case 'android':
      return {
        lines: ['Your phone refused without asking, so location is turned off for the browser or for this site.'],
        steps: [
          'Tap the lock or tune icon in the address bar, then Permissions, then Location, and choose Allow.',
          "If Location cannot be changed there, turn Location on in the phone's settings.",
          RELOAD_STEP,
        ],
      };
    case 'other':
      return {
        lines: [
          "Your browser refused without asking, so location is blocked for this site. Allow location for this site in the browser's site settings, then tap the button again.",
        ],
        steps: [],
      };
  }
}

/** "You are in …": the place phrase as a sentence. A distance from downtown names the city. */
const whereLine = (place: string): string => `You are ${place.endsWith(' of downtown') ? `${place} Duluth` : place}.`;

/** `Nearest reading: 41° at Name, 1.2 km north-west and 30 m lower.` */
function nearestLine(n: NearestByCost<CardStation>, unit: Unit): string {
  const dir = compassWord(n.bearingDeg) ?? '';
  const temp = formatTemp(n.station.headline.tempC, unit);
  return `Nearest reading: ${temp} at ${n.station.name}, ${distanceWords(n.horizontalM)} ${dir} and ${heightWords(n.elevDiffM)}.`;
}

/**
 * What the browser said, for the small print: `Safari said: "User denied Geolocation" (code 1)`. `Safari` on an Apple
 * phone or tablet, `The browser` elsewhere. Null when it gave neither a message nor a code.
 */
export function errorNoteOf(error: BrowserError, platform: Platform): string | null {
  const who = platform === 'ios' ? 'Safari' : 'The browser';
  const code = error.code === undefined ? '' : `code ${error.code}`;
  if (error.message !== undefined) return `${who} said: "${error.message}"${code ? ` (${code})` : ''}`;
  return code ? `${who} said: ${code}` : null;
}

/** The card for a state, or null while idle (the card is hidden). */
export function cardContent(input: CardInput): CardContent | null {
  const { state } = input;
  const make = (
    lines: string[],
    tone: CardContent['tone'] = 'info',
    stationKey: string | null = null,
    extra: { steps?: string[]; detail?: string | null; errorNote?: string | null } = {},
  ): CardContent => ({
    lines,
    steps: extra.steps ?? [],
    detail: extra.detail ?? null,
    errorNote: extra.errorNote ?? null,
    stationKey,
    privacy: PRIVACY_NOTE,
    tone,
  });
  switch (state.status) {
    case 'idle':
      return null;
    case 'asking':
      return make(state.slow ? ['Finding your position…', SLOW_ASK_LINE] : ['Finding your position…']);
    case 'denied': {
      const platform = input.platform ?? 'other';
      // The answer from before the request words the card; Safari reports "denied" after any refusal, so the answer
      // from after it cannot tell a blocked site from a phone whose own location switch is off.
      const { lines, steps } = refusalText(state.afterMs, platform, input.device ?? 'iPhone', state.permissionBefore ?? state.permission);
      const detail = permissionDetail(state.permissionBefore, state.permission);
      return make(lines, 'problem', null, { steps, detail, errorNote: errorNoteOf(state, platform) });
    }
    case 'unavailable':
      return make([UNAVAILABLE_TEXT[state.reason]], 'problem', null, { errorNote: errorNoteOf(state, input.platform ?? 'other') });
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
