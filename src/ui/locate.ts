/**
 * "My location": which reading is nearest to the device, and the controller around the browser's position service.
 * Pure and injectable: no DOM, no global state. The position lives in memory only. It is never sent anywhere,
 * never put in a URL, never stored, and never written to the console.
 */
import { z } from 'zod';
import type { Station } from '../contract';
import { bearingDeg, compassPoint, haversineKm } from '../geo';
import { airHeadlineStations } from './summary';

// ---- the nearest rule ------------------------------------------------------------------------------------------

/** The maintainer's "elevation mattering 2x": a metre of height difference counts twice a metre along the ground. */
export const ELEVATION_WEIGHT = 2;

/**
 * One metre of climb counted as ten metres along the ground: roughly the grade of Duluth's hillside. Without a scale
 * like this, metres of height would be negligible against kilometres of distance. With the weight above, 100 m of
 * height counts like 2 km of distance (`ELEVATION_WEIGHT * GRADE * 100` = 2,000 m).
 */
export const GRADE = 10;

/**
 * The cost of reaching a station from the person: `sqrt(dH^2 + (ELEVATION_WEIGHT * GRADE * dZ)^2)`, in metres of
 * ground. `dH` is the horizontal distance and `dZ` the height difference, both in metres. Only `|dZ|` matters.
 */
export function locateCost(horizontalM: number, elevDiffM: number): number {
  return Math.hypot(horizontalM, ELEVATION_WEIGHT * GRADE * elevDiffM);
}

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

/** The options for `watchPosition`: a fix up to 30 s old is fine, and no single wait runs past 20 s. */
export const WATCH_OPTIONS = { enableHighAccuracy: true, maximumAge: 30_000, timeout: 20_000 } as const;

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

/** What "my location" is doing. A fix is kept in memory only. */
export type LocationState =
  | { status: 'idle' }
  | { status: 'asking' }
  | { status: 'tracking'; lon: number; lat: number; accuracyM: number; at: number }
  | { status: 'denied' }
  | { status: 'unavailable'; reason: UnavailableReason }
  /** A fix that falls outside the inner map; the position is kept. */
  | { status: 'outside'; lon: number; lat: number; accuracyM: number; at: number };

/** The part of `navigator.geolocation` the controller uses, so a test can pass a fake. */
export interface GeoApi {
  watchPosition(success: (position: unknown) => void, error: (error: { code: number }) => void, options: object): number;
  clearWatch(id: number): void;
}

export interface LocatorOptions {
  /** `navigator.geolocation`, or null when the browser has none. */
  api: GeoApi | null;
  /** True when a position is inside the inner map (the terrain frame's `contains`). */
  contains(lon: number, lat: number): boolean;
  /** The clock, in ms; stamps each fix with the time it arrived. */
  now(): number;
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
  };

  const fail = (reason: UnavailableReason) => {
    endWatch();
    set({ status: 'unavailable', reason });
  };

  const start = () => {
    if (running()) return;
    if (!opts.api) {
      set({ status: 'unavailable', reason: 'no-support' });
      return;
    }
    const mine = {};
    session = mine;
    set({ status: 'asking' });
    watchId = opts.api.watchPosition(
      (position) => {
        if (session !== mine) return;
        const fix = parseFix(position);
        if (!fix) {
          if (!hasFix()) fail('position-unavailable'); // a good fix is never thrown away for one bad reading
          return;
        }
        const at = opts.now();
        set(opts.contains(fix.lon, fix.lat) ? { status: 'tracking', ...fix, at } : { status: 'outside', ...fix, at });
      },
      (error) => {
        if (session !== mine) return;
        if (error.code === PERMISSION_DENIED) {
          endWatch();
          set({ status: 'denied' });
        } else if (!hasFix()) {
          fail(error.code === TIMEOUT ? 'timeout' : 'position-unavailable');
        }
        // After a fix, a timeout or a lost signal keeps the last fix; its age on the card tells the person.
      },
      WATCH_OPTIONS,
    );
  };

  const stop = () => {
    if (state.status === 'idle') return;
    endWatch();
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
