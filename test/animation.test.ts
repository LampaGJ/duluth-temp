import { describe, expect, it } from 'vitest';
import { REDUCED_MOTION_TIME, createTicker, shouldTick, type AnimatedLayer } from '../src/scene/animation';

function harness(opts: { reduced?: boolean } = {}) {
  const frames: ((ms: number) => void)[] = [];
  const env = { hidden: false, listeners: [] as (() => void)[] };
  let renders = 0;
  const ticker = createTicker({
    requestRender: () => void renders++,
    raf: (cb) => frames.push(cb),
    cancelRaf: () => void (frames.length = 0),
    isHidden: () => env.hidden,
    reducedMotion: () => opts.reduced === true,
    onVisibilityChange: (fn) => void env.listeners.push(fn),
  });
  const step = (ms: number) => frames.splice(0).forEach((f) => f(ms));
  return { ticker, frames, env, step, renders: () => renders };
}

function layer(active = true): AnimatedLayer & { times: number[]; active: boolean } {
  return {
    active,
    times: [] as number[],
    update(t: number) {
      this.times.push(t);
    },
  };
}

describe('animation ticker', () => {
  it('runs while a layer is visible, updating it in seconds and asking for a render each frame', () => {
    const h = harness();
    const l = layer();
    h.ticker.add(l);
    expect(h.ticker.running).toBe(true);
    h.step(1000);
    h.step(1500);
    expect(l.times).toEqual([1, 1.5]);
    expect(h.renders()).toBe(2);
  });
  it('stops when no layer is visible, and again when the last one is removed', () => {
    const h = harness();
    const l = layer();
    const remove = h.ticker.add(l);
    l.active = false;
    l.onActiveChange?.();
    expect(h.ticker.running).toBe(false);
    l.active = true;
    l.onActiveChange?.();
    expect(h.ticker.running).toBe(true);
    remove();
    expect(h.ticker.running).toBe(false);
    expect(h.frames.length).toBe(0);
  });
  it('never starts with only hidden layers', () => {
    const h = harness();
    h.ticker.add(layer(false));
    expect(h.ticker.running).toBe(false);
  });
  it('stops while the document is hidden and resumes when it shows', () => {
    const h = harness();
    h.ticker.add(layer());
    h.env.hidden = true;
    h.env.listeners.forEach((f) => f());
    expect(h.ticker.running).toBe(false);
    h.env.hidden = false;
    h.env.listeners.forEach((f) => f());
    expect(h.ticker.running).toBe(true);
  });
  it('never starts under reduced motion and holds the layer at a frozen time', () => {
    const h = harness({ reduced: true });
    const l = layer();
    h.ticker.add(l);
    expect(h.ticker.running).toBe(false);
    expect(h.frames.length).toBe(0);
    expect(l.times).toEqual([REDUCED_MOTION_TIME]);
    expect(h.renders()).toBe(1);
  });
});

describe('shouldTick', () => {
  it('runs only with a shown layer, a visible page and motion allowed', () => {
    const cases: [boolean, boolean, boolean, boolean][] = [
      [true, false, false, true],
      [false, false, false, false],
      [true, true, false, false],
      [true, false, true, false],
    ];
    const wrong = cases.filter(([anyActive, hidden, reduced, want]) => shouldTick({ anyActive, hidden, reduced }) !== want);
    expect(wrong).toEqual([]);
  });
});
