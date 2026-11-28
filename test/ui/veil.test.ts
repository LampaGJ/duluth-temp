import { describe, expect, it } from 'vitest';
import { shouldLift, VEIL_HARD_CAP_MS, VEIL_MAX_WAIT_MS, type VeilProgress } from '../../src/ui/veil';

const base: VeilProgress = { map: false, snapshot: false, outer: false, msSinceStart: 0, msSinceMap: null };

describe('shouldLift', () => {
  it('stays down while nothing has settled', () => {
    expect(shouldLift(base)).toBe(false);
  });

  it('stays down while the map itself is not ready, even with the data in', () => {
    expect(shouldLift({ ...base, snapshot: true, outer: true, msSinceStart: 2000 })).toBe(false);
  });

  it('lifts as soon as the map, the readings and the outer terrain have all settled', () => {
    expect(shouldLift({ ...base, map: true, snapshot: true, outer: true, msSinceMap: 0 })).toBe(true);
  });

  it('waits for slow readings, but only for a limited time after the map is ready', () => {
    const waiting = { ...base, map: true, outer: true };
    expect(shouldLift({ ...waiting, msSinceMap: VEIL_MAX_WAIT_MS - 1 })).toBe(false);
    expect(shouldLift({ ...waiting, msSinceMap: VEIL_MAX_WAIT_MS })).toBe(true);
  });

  it('waits for a slow outer terrain for the same limited time', () => {
    const waiting = { ...base, map: true, snapshot: true };
    expect(shouldLift({ ...waiting, msSinceMap: 100 })).toBe(false);
    expect(shouldLift({ ...waiting, msSinceMap: VEIL_MAX_WAIT_MS })).toBe(true);
  });

  it('lifts at the hard cap even when the map never became ready', () => {
    expect(shouldLift({ ...base, msSinceStart: VEIL_HARD_CAP_MS - 1 })).toBe(false);
    expect(shouldLift({ ...base, msSinceStart: VEIL_HARD_CAP_MS })).toBe(true);
  });

  it('keeps the short wait below the hard cap', () => {
    expect(VEIL_MAX_WAIT_MS).toBeLessThan(VEIL_HARD_CAP_MS);
  });
});
