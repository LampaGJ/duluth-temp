/**
 * The black veil over the map at start-up. It hides the loading steps (empty terrain, the outer
 * ring arriving, values appearing) and then lifts as a vignette: the centre clears first.
 * The veil carries the loading status (a spinner and "Reading stations…") and takes it away when it is removed.
 */
import { byId } from './dom';
import { icon } from './icons';

/** Longest the veil waits for readings, outer terrain, the inner photo and the inner trees once the map itself is ready, ms. */
export const VEIL_MAX_WAIT_MS = 4000;
/** Longest the veil stays down at all, ms, so a hung request cannot leave the page black. */
export const VEIL_HARD_CAP_MS = 10_000;
/** Length of the lift, ms. Matches the transition in style.css (`.veil`). */
export const VEIL_LIFT_MS = 1500;

export type VeilPart = 'map' | 'snapshot' | 'outer' | 'photo' | 'trees';

export interface VeilProgress {
  /** The 3D map is drawn. */
  map: boolean;
  /** The first readings request has finished, with or without readings. */
  snapshot: boolean;
  /** The outer terrain has been added, or has failed. */
  outer: boolean;
  /** The inner aerial photo has been painted onto the terrain, or has failed (so the texture does not pop in after the lift). */
  photo: boolean;
  /** The inner trees are in the scene, or have failed (so they do not pop in after the lift). */
  trees: boolean;
  msSinceStart: number;
  /** `null` until the map is ready. */
  msSinceMap: number | null;
}

/** Pure: is it time to lift the veil? */
export function shouldLift(p: VeilProgress): boolean {
  if (p.msSinceStart >= VEIL_HARD_CAP_MS) return true;
  if (!p.map) return false;
  if (p.snapshot && p.outer && p.photo && p.trees) return true;
  return p.msSinceMap !== null && p.msSinceMap >= VEIL_MAX_WAIT_MS;
}

export interface Veil {
  /** Report that one start-up part has finished (or failed). */
  settle(part: VeilPart): void;
  /** Lift now, whatever has settled. Used when there is no map to wait for. */
  lift(): void;
}

/** Whether the browser can animate the vignette radius; without it the veil does a plain fade. */
function registerRadius(): boolean {
  try {
    CSS.registerProperty({ name: '--veil-open', syntax: '<percentage>', inherits: false, initialValue: '0%' });
    return true;
  } catch {
    return false;
  }
}

export function bindVeil(): Veil {
  const el = byId('veil');
  // The spinner is built here (not in index.html) so it is the same bundled icon as everywhere else.
  byId('veil-status').prepend(icon('progress_activity', 'spin'));
  const start = performance.now();
  const done = { map: false, snapshot: false, outer: false, photo: false, trees: false };
  let mapAt: number | null = null;
  let lifted = false;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion || !registerRadius()) el.classList.add('veil--plain');

  const lift = () => {
    if (lifted) return;
    lifted = true;
    // Two frames, so the scene has painted what was just added before the veil starts to clear.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        el.classList.add('is-lifting');
        setTimeout(() => el.remove(), VEIL_LIFT_MS + 100);
      }),
    );
  };

  const check = () => {
    const now = performance.now();
    const progress = { ...done, msSinceStart: now - start, msSinceMap: mapAt === null ? null : now - mapAt };
    if (shouldLift(progress)) lift();
  };

  // A little past each limit, so a timer that fires a hair early still passes the check.
  setTimeout(check, VEIL_HARD_CAP_MS + 20);

  return {
    settle(part) {
      done[part] = true;
      if (part === 'map' && mapAt === null) {
        mapAt = performance.now();
        setTimeout(check, VEIL_MAX_WAIT_MS + 20);
      }
      check();
    },
    lift,
  };
}
