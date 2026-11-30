import { describe, expect, it, vi } from 'vitest';
import { createStore } from '../../src/ui/store';
import { isDue, SNAPSHOT_EVERY_MS, MODEL_EVERY_MS } from '../../src/ui/refresh';

describe('isDue', () => {
  it('uses 5 minutes for stations and 60 for the model (the daily point budget, see pointBudget.test.ts)', () => {
    expect(SNAPSHOT_EVERY_MS).toBe(5 * 60_000);
    expect(MODEL_EVERY_MS).toBe(60 * 60_000);
  });

  it('is due when never fetched', () => {
    expect(isDue(1000, null, SNAPSHOT_EVERY_MS, false)).toBe(true);
  });

  it('is due once the interval has passed and not before', () => {
    expect(isDue(SNAPSHOT_EVERY_MS - 1, 0, SNAPSHOT_EVERY_MS, false)).toBe(false);
    expect(isDue(SNAPSHOT_EVERY_MS, 0, SNAPSHOT_EVERY_MS, false)).toBe(true);
  });

  it('is never due while the page is hidden', () => {
    expect(isDue(10 * SNAPSHOT_EVERY_MS, 0, SNAPSHOT_EVERY_MS, true)).toBe(false);
    expect(isDue(0, null, SNAPSHOT_EVERY_MS, true)).toBe(false);
  });
});

describe('createStore', () => {
  it('merges partial updates and notifies subscribers with the new and old state', () => {
    const store = createStore({ a: 1, b: 'x' });
    const fn = vi.fn();
    store.subscribe(fn);
    store.set({ a: 2 });
    expect(store.get()).toEqual({ a: 2, b: 'x' });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith({ a: 2, b: 'x' }, { a: 1, b: 'x' });
  });

  it('does not notify when nothing changed', () => {
    const store = createStore({ a: 1 });
    const fn = vi.fn();
    store.subscribe(fn);
    store.set({ a: 1 });
    expect(fn).not.toHaveBeenCalled();
  });

  it('stops notifying after unsubscribe', () => {
    const store = createStore({ a: 1 });
    const fn = vi.fn();
    const off = store.subscribe(fn);
    off();
    store.set({ a: 2 });
    expect(fn).not.toHaveBeenCalled();
  });
});
