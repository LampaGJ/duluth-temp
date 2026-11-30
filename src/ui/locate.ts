/**
 * "My location": which reading is nearest to the device, and the controller around the browser's position service.
 * Pure and injectable: no DOM, no global state. The position lives in memory only. It is never sent anywhere,
 * never put in a URL, never stored, and never written to the console.
 */
import { z } from 'zod';
import type { Station } from '../contract';
import { ELEVATION_WEIGHT, GRADE, locateCost } from '../data/nearness';
import { bearingDeg, compassPoint, haversineKm } from '../geo';
import { airHeadlineStations } from './summary';

// ---- the nearest rule ------------------------------------------------------------------------------------------

// The cost rule lives in `src/data/nearness.ts`, shared with the estimate for an area with no station; these exports keep their meaning.
export { ELEVATION_WEIGHT, GRADE, locateCost };

/** The parts of a station the rule reads. */
export type LocateCandidate = Pick<Station, 'key' | 'lat' | 'lon' | 'stale' | 'suspect' | 'headline' | 'positionNotSet'>;

export interface Reach<T> {
  station: T;
  /** Horizontal distance from the person, metres. */
  horizontalM: number;
  /** Station height minus the person's, metres: positive when the station is higher. */
  elevDiffM: number;
  /** Compass bearing from the person to the station, degrees clockwise from north. */
  bearingDeg: number;
  /** The 16-point compass name of that bearing. */
  compass: string;
  /** `locateCost` of the two differences. */
  cost: number;
}

export interface NearestByCost<T> extends Reach<T> {
  /** The second-best station, which shows how close the call was; null when there was only one. */
  runnerUp: Reach<T> | null;
}

/**
 * The reading nearest to a person by `locateCost`. The candidates are the fresh, non-suspect air readings
 * (`airHeadlineStations`) minus stations with no set position, whose coordinates are a guess.
 *
 * `elevationAt` must be the map's own terrain for BOTH the person and every station, not the device's GPS altitude and
 * not the feed's station elevation: the two heights then come from one surface and are comparable. A station whose
 * terrain height is unknown is left out; so is everything when the person's is unknown. Ties break on the station key.
 */
export function nearestByCost<T extends LocateCandidate>(
  person: { lon: number; lat: number },
  stations: readonly T[],
  elevationAt: (lon: number, lat: number) => number | null,
): NearestByCost<T> | null {
  const ground = elevationAt(person.lon, person.lat);
  if (ground === null) return null;
  const reaches: Reach<T>[] = [];
  for (const station of airHeadlineStations(stations)) {
    if (station.positionNotSet) continue;
    const height = elevationAt(station.lon, station.lat);
    if (height === null) continue;
    const horizontalM = haversineKm(person.lat, person.lon, station.lat, station.lon) * 1000;
    const elevDiffM = height - ground;
    const bearing = bearingDeg(person.lat, person.lon, station.lat, station.lon);
    reaches.push({ station, horizontalM, elevDiffM, bearingDeg: bearing, compass: compassPoint(bearing), cost: locateCost(horizontalM, elevDiffM) });
  }
  reaches.sort((a, b) => a.cost - b.cost || (a.station.key < b.station.key ? -1 : a.station.key > b.station.key ? 1 : 0));
  const best = reaches[0];
  if (!best) return null;
  return { ...best, runnerUp: reaches[1] ?? null };
}

// ---- the browser's position ------------------------------------------------------------------------------------

/**
 * The options for `watchPosition`: ask for the best fix (GPS), accept a fix up to 30 s old, and let no single wait run past 20 s.
 * None of the three can make a browser refuse: a refusal (`PERMISSION_DENIED`) comes from the permission, never from
 * these values. Only a `timeout` of 0 would fail at once, and that with a timeout error, not a refusal. The values stay.
 */
export const WATCH_OPTIONS = { enableHighAccuracy: true, maximumAge: 30_000, timeout: 20_000 } as const;

/** The same watch without the GPS request, used after the fallback request has found a position. */
export const LOW_ACCURACY_WATCH_OPTIONS = { enableHighAccuracy: false, maximumAge: 30_000, timeout: 20_000 } as const;

/**
 * The one fallback request made after an instant refusal: network-grade accuracy is enough, a position up to 10 minutes
 * old is fine, and the wait is bounded so a hung request ends in the refusal card instead of a spinner.
 */
export const FALLBACK_OPTIONS = { enableHighAccuracy: false, maximumAge: 600_000, timeout: 10_000 } as const;

/** The most characters of the browser's error message kept on a state. */
export const MESSAGE_MAX = 120;

/** The page stops watching when it has been hidden this long (ms). */
export const HIDDEN_STOP_MS = 60_000;

export interface Fix {
  lon: number;
  lat: number;
  accuracyM: number;
}

/**
 * @displayName Browser position fix
 * @strategicPurpose The device's position is foreign data; nothing enters the store before this schema accepts it.
 * @tacticalObjective Accept finite latitude, longitude and accuracy inside plausible ranges; reject everything else.
 */
const FixSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(1_000_000),
});

/**
 * A `GeolocationPosition` as a plain fix, or null when it is not one. The fields are copied out first because a real
 * position's coordinates are getters on a prototype, which a schema may not see.
 */
export function parseFix(raw: unknown): Fix | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const coords = (raw as { coords?: unknown }).coords;
  if (typeof coords !== 'object' || coords === null) return null;
  const c = coords as Record<string, unknown>;
  const parsed = FixSchema.safeParse({ latitude: c.latitude, longitude: c.longitude, accuracy: c.accuracy });
  return parsed.success ? { lat: parsed.data.latitude, lon: parsed.data.longitude, accuracyM: parsed.data.accuracy } : null;
}

/** Why there is no position: no GPS support in this browser, no answer in time, or the device could not tell. */
export type UnavailableReason = 'no-support' | 'timeout' | 'position-unavailable';

/**
 * A refusal that arrives this soon after the request (ms) cannot have waited for a person to read and answer a prompt:
 * the device or the browser refused without showing one. A person needs more than about a second and a half to read a
 * system prompt and tap an answer. It was 600, but the first refusal after a page load took 762 ms in iOS Safari (the
 * Simulator, location revoked), so a cold first refusal was taken for a person's answer. Later refusals took 2 to 200 ms,
 * and 1500 leaves room above the cold one and still sits below the time a person needs.
 */
export const QUICK_REFUSAL_MS = 1500;

/** After this long (ms) with no answer, the card suggests the phone may not have asked at all. */
export const SLOW_ASK_MS = 6000;

/** `not-asked`: the device refused without a prompt. `declined`: a person answered a prompt, now or earlier. */
export type RefusalKind = 'not-asked' | 'declined';

/** Which refusal it was, from how long it took to arrive after the request. */
export function refusalKind(afterMs: number): RefusalKind {
  return afterMs < QUICK_REFUSAL_MS ? 'not-asked' : 'declined';
}

/** What the browser's permissions API says about location; `unknown` when it said something else or failed. */
export type GeoPermission = 'granted' | 'prompt' | 'denied' | 'unknown';

/**
 * What the browser's own error said, kept so the card can show it: the numeric `code` (1 refused, 2 position unavailable,
 * 3 timed out) and the `message` text. The message differs by cause in WebKit, so it tells the causes apart. It is shown
 * as text on the card only; it is never logged, sent or stored.
 */
export interface BrowserError {
  code?: number;
  message?: string;
}

/** What "my location" is doing. A fix is kept in memory only. */
export type LocationState =
  | { status: 'idle' }
  /** `permission` is what the browser reports, once its answer is in; `slow` is set when no answer came in `SLOW_ASK_MS`. */
  | { status: 'asking'; permission?: GeoPermission; slow?: boolean }
  | { status: 'tracking'; lon: number; lat: number; accuracyM: number; at: number }
  /** `afterMs` is the time from the request to the first refusal; see `refusalKind`. `code` and `message` are the latest error's. */
  /**
   * `permissionBefore` is what the browser reported before the request was made (read when the page loaded); `permission`
   * is what it reported after. Safari reports "denied" after a refusal whatever the cause, so the answer from before is
   * the one that tells a blocked site from a phone whose own location switch is off.
   */
  | ({ status: 'denied'; afterMs: number; permission?: GeoPermission; permissionBefore?: GeoPermission } & BrowserError)
  | ({ status: 'unavailable'; reason: UnavailableReason } & BrowserError)
  /** A fix that falls outside the inner map; the position is kept. */
  | { status: 'outside'; lon: number; lat: number; accuracyM: number; at: number };

/** The error object a browser passes to the failure callback (`GeolocationPositionError`). */
export interface GeoErrorLike {
  code: number;
  message?: string;
}

/** The part of `navigator.geolocation` the controller uses, so a test can pass a fake. */
export interface GeoApi {
  watchPosition(success: (position: unknown) => void, error: (error: GeoErrorLike) => void, options: object): number;
  getCurrentPosition(success: (position: unknown) => void, error: (error: GeoErrorLike) => void, options: object): void;
  clearWatch(id: number): void;
}

/**
 * The code and message of a browser error, ready for a state. The code is kept only when it is a whole number. The
 * message is kept only when it is a string with text in it: control and line-break characters become spaces, the ends
 * are trimmed, and it is cut to `MESSAGE_MAX` characters. It stays plain text; the card sets it as text, never as HTML.
 */
export function browserErrorOf(raw: unknown): BrowserError {
  if (typeof raw !== 'object' || raw === null) return {};
  const { code, message } = raw as { code?: unknown; message?: unknown };
  const out: BrowserError = {};
  if (typeof code === 'number' && Number.isInteger(code)) out.code = code;
  if (typeof message === 'string') {
    // \p{Cc} is the control characters; \p{Zl} and \p{Zp} are the Unicode line and paragraph separators.
    let text = message
      .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')
      .trim()
      .slice(0, MESSAGE_MAX);
    if (/[\ud800-\udbff]$/.test(text)) text = text.slice(0, -1); // never end on half of a surrogate pair
    text = text.trimEnd();
    if (text !== '') out.message = text;
  }
  return out;
}

/** The part of `navigator.permissions` the controller uses, so a test can pass a fake. */
export interface PermissionsApi {
  query(descriptor: { name: 'geolocation' }): Promise<{ state: string; addEventListener?: (type: 'change', listener: () => void) => void }>;
}

/** The browser's word for a permission as a `GeoPermission`; `unknown` for any other word. */
const permissionOf = (answer: string): GeoPermission => (answer === 'granted' || answer === 'prompt' || answer === 'denied' ? answer : 'unknown');

export interface LocatorOptions {
  /** `navigator.geolocation`, or null when the browser has none. */
  api: GeoApi | null;
  /** True when a position is inside the inner map (the terrain frame's `contains`). */
  contains(lon: number, lat: number): boolean;
  /** The clock, in ms; stamps each fix with the time it arrived. */
  now(): number;
  /** `navigator.permissions`, when the browser has it. Its answer is shown on the card; it never delays the request. */
  permissions?: PermissionsApi;
  onChange(state: LocationState): void;
  /** Runs `fn` after `ms`; returns a function that cancels it. Defaults to `setTimeout`. */
  schedule?(fn: () => void, ms: number): () => void;
}

export interface Locator {
  state(): LocationState;
  /** Asks for the position and keeps watching. Does nothing while a watch runs. */
  start(): void;
  /** Stops watching and goes back to idle. */
  stop(): void;
  /** Starts when nothing is running (including after a refusal or a failure); stops otherwise. */
  toggle(): void;
  /** Tell the controller the page was hidden or shown; it stops once the page has been hidden for `HIDDEN_STOP_MS`. */
  setHidden(hidden: boolean): void;
}

const defaultSchedule = (fn: () => void, ms: number): (() => void) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};

const PERMISSION_DENIED = 1;
const TIMEOUT = 3;

export function createLocator(opts: LocatorOptions): Locator {
  const schedule = opts.schedule ?? defaultSchedule;
  let state: LocationState = { status: 'idle' };
  let watchId: number | null = null;
  /** Identifies the running watch; a callback from an older one is ignored. */
  let session: object | null = null;
  let cancelHide: (() => void) | null = null;
  let cancelSlow: (() => void) | null = null;
  /** Identifies the current try, so a permission answer from an earlier try is dropped. */
  let attempt: object | null = null;

  const set = (next: LocationState) => {
    state = next;
    opts.onChange(next);
  };
  const running = () => state.status === 'asking' || state.status === 'tracking' || state.status === 'outside';
  const hasFix = () => state.status === 'tracking' || state.status === 'outside';

  const endWatch = () => {
    session = null;
    if (watchId !== null && opts.api) opts.api.clearWatch(watchId);
    watchId = null;
    cancelHide?.();
    cancelHide = null;
    cancelSlow?.();
    cancelSlow = null;
  };

  const fail = (reason: UnavailableReason, error?: unknown) => {
    endWatch();
    set({ status: 'unavailable', reason, ...browserErrorOf(error) });
  };

  /** The browser's permission for location, or null when it has no permissions API. Never throws. */
  const readPermission = async (): Promise<GeoPermission | null> => {
    if (!opts.permissions) return null;
    try {
      const { state: answer } = await opts.permissions.query({ name: 'geolocation' });
      return permissionOf(answer);
    } catch {
      return 'unknown';
    }
  };

  /**
   * The permission as it stood before any request: read once when the locator is created, and kept fresh from the status
   * object's `change` event where the browser has one. Null until the first answer arrives, and for an answer that is not
   * granted, prompt or denied. A tap never waits for it.
   */
  let before: GeoPermission | null = null;
  const keepBefore = async () => {
    if (!opts.permissions) return;
    try {
      const status = await opts.permissions.query({ name: 'geolocation' });
      const known = (): GeoPermission | null => {
        const answer = permissionOf(status.state);
        return answer === 'unknown' ? null : answer;
      };
      before = known();
      status.addEventListener?.('change', () => {
        const next = known();
        // A refused request makes Safari report "denied" and fire this event; that is a result of the request, not the
        // state before it, so it is not taken while a request runs or has just been refused.
        if (next === 'denied' && (state.status === 'asking' || state.status === 'denied')) return;
        before = next;
      });
    } catch {
      /* no answer from before the request: the card falls back to the answer after it */
    }
  };
  void keepBefore();

  const start = () => {
    if (running()) return;
    if (!opts.api) {
      set({ status: 'unavailable', reason: 'no-support' });
      return;
    }
    const api = opts.api;
    const mine = {};
    session = mine;
    attempt = mine;
    let permission: GeoPermission | null = null;
    /** What the browser said before this request, when that answer had arrived by the tap. */
    const permissionBefore = before;
    const requestedAt = opts.now();
    /** The one fallback request is made at most once per tap. */
    let fellBack = false;
    /** Identifies the watch whose callbacks count; an older watch's late callbacks are ignored. */
    let activeWatch: object | null = null;
    set({ status: 'asking' });

    /** Takes a position from the watch or the fallback; true when it was a good fix. */
    const takePosition = (position: unknown): boolean => {
      cancelSlow?.();
      cancelSlow = null;
      const fix = parseFix(position);
      if (!fix) {
        if (!hasFix()) fail('position-unavailable'); // a good fix is never thrown away for one bad reading
        return false;
      }
      const at = opts.now();
      set(opts.contains(fix.lon, fix.lat) ? { status: 'tracking', ...fix, at } : { status: 'outside', ...fix, at });
      return true;
    };

    const refuse = (afterMs: number, error: unknown) => {
      endWatch();
      set({
        status: 'denied',
        afterMs,
        ...(permissionBefore ? { permissionBefore } : {}),
        ...(permission ? { permission } : {}),
        ...browserErrorOf(error),
      });
    };

    /**
     * A refusal that came at once, before any prompt could be answered, gets one low-accuracy request before the card
     * shows it. A success carries on as a normal fix; a failure shows the refusal with the first error's timing and the
     * latest error's code and message.
     */
    const fallBack = (afterMs: number) => {
      fellBack = true;
      if (watchId !== null) api.clearWatch(watchId);
      watchId = null;
      activeWatch = null;
      let answered = false;
      api.getCurrentPosition(
        (position) => {
          if (session !== mine || answered) return;
          answered = true;
          if (takePosition(position)) watch(LOW_ACCURACY_WATCH_OPTIONS);
        },
        (error) => {
          if (session !== mine || answered) return;
          answered = true;
          refuse(afterMs, error);
        },
        FALLBACK_OPTIONS,
      );
    };

    const watch = (options: object) => {
      const mark = {};
      activeWatch = mark;
      watchId = api.watchPosition(
        (position) => {
          if (session !== mine || activeWatch !== mark) return;
          takePosition(position);
        },
        (error) => {
          if (session !== mine || activeWatch !== mark) return;
          if (error.code === PERMISSION_DENIED) {
            const afterMs = opts.now() - requestedAt;
            if (!fellBack && !hasFix() && refusalKind(afterMs) === 'not-asked') fallBack(afterMs);
            else refuse(afterMs, error);
          } else if (!hasFix()) {
            fail(error.code === TIMEOUT ? 'timeout' : 'position-unavailable', error);
          }
          // After a fix, a timeout or a lost signal keeps the last fix; its age on the card tells the person.
        },
        options,
      );
    };

    watch(WATCH_OPTIONS);
    // Only after the request is made, so it stays inside the tap's own turn.
    cancelSlow = schedule(() => {
      if (session !== mine || state.status !== 'asking') return;
      set({ ...state, slow: true });
    }, SLOW_ASK_MS);
    void readPermission().then((answer) => {
      if (answer === null || attempt !== mine) return;
      permission = answer;
      if (state.status === 'asking' || state.status === 'denied') set({ ...state, permission: answer });
    });
  };

  const stop = () => {
    if (state.status === 'idle') return;
    endWatch();
    attempt = null;
    set({ status: 'idle' });
  };

  return {
    state: () => state,
    start,
    stop,
    toggle: () => (running() ? stop() : start()),
    setHidden(hidden) {
      cancelHide?.();
      cancelHide = null;
      if (hidden && running()) cancelHide = schedule(stop, HIDDEN_STOP_MS);
    },
  };
}
