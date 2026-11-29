/**
 * A tiny animation ticker for a page that renders on demand: while at least one registered layer is active (visible) and the
 * document is not hidden, it calls every active layer's `update(t)` (seconds) and `requestRender()` once per animation frame;
 * otherwise it stops and costs nothing. Under `prefers-reduced-motion` it never runs: each layer is set once to a frozen time.
 */

export interface AnimatedLayer {
  /** True while the layer is visible and wants frames. */
  readonly active: boolean;
  update(timeSeconds: number): void;
  /** Set by the ticker; the layer calls it when `active` changes. */
  onActiveChange?: () => void;
}

/** The time a layer is held at under reduced motion, seconds (a still, gently curved pose for the flags). */
export const REDUCED_MOTION_TIME = 1.3;

/** Whether the ticker should run: a shown animated layer, a visible page, and motion allowed. */
export function shouldTick(s: { anyActive: boolean; hidden: boolean; reduced: boolean }): boolean {
  return s.anyActive && !s.hidden && !s.reduced;
}

export interface TickerDeps {
  requestRender(): void;
  raf?: (cb: (ms: number) => void) => unknown;
  cancelRaf?: (handle: unknown) => void;
  isHidden?: () => boolean;
  reducedMotion?: () => boolean;
  /** Registers a callback for the document's visibility changes. */
  onVisibilityChange?: (fn: () => void) => void;
}

export interface Ticker {
  /** Register a layer; returns its removal. */
  add(layer: AnimatedLayer): () => void;
  /** Re-check whether to run (after a layer's visibility changed without its `onActiveChange`). */
  refresh(): void;
  readonly running: boolean;
  dispose(): void;
}

export function createTicker(deps: TickerDeps): Ticker {
  const raf = deps.raf ?? ((cb: (ms: number) => void) => requestAnimationFrame(cb));
  const cancel = deps.cancelRaf ?? ((h: unknown) => cancelAnimationFrame(h as number));
  const hidden = deps.isHidden ?? (() => typeof document !== 'undefined' && document.hidden);
  const reduced =
    deps.reducedMotion ?? (() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const layers = new Set<AnimatedLayer>();
  let handle: unknown = null;
  let disposed = false;

  const wanted = (): boolean => !disposed && shouldTick({ anyActive: [...layers].some((l) => l.active), hidden: hidden(), reduced: reduced() });
  const frame = (ms: number): void => {
    handle = null;
    if (!wanted()) return;
    const t = ms / 1000;
    for (const l of layers) if (l.active) l.update(t);
    deps.requestRender();
    handle = raf(frame);
  };
  const refresh = (): void => {
    if (wanted()) {
      if (handle === null) handle = raf(frame);
    } else if (handle !== null) {
      cancel(handle);
      handle = null;
    }
  };
  if (deps.onVisibilityChange) deps.onVisibilityChange(refresh);
  else if (typeof document !== 'undefined') document.addEventListener('visibilitychange', refresh);

  return {
    add(layer) {
      layers.add(layer);
      layer.onActiveChange = refresh;
      if (reduced()) {
        layer.update(REDUCED_MOTION_TIME);
        deps.requestRender();
      }
      refresh();
      return () => {
        layers.delete(layer);
        if (layer.onActiveChange === refresh) delete layer.onActiveChange;
        refresh();
      };
    },
    refresh,
    get running() {
      return handle !== null;
    },
    dispose() {
      disposed = true;
      layers.clear();
      refresh();
      if (!deps.onVisibilityChange && typeof document !== 'undefined') document.removeEventListener('visibilitychange', refresh);
    },
  };
}
