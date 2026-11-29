import { describe, expect, it } from 'vitest';
import { EXPIRED_AFTER_MIN, type WindCounts } from '../../src/contract';
import {
  beaufortScale,
  CALM_BELOW_MS,
  checkWind,
  cleanWindValues,
  compassWord,
  describeWind,
  emptyWindCounts,
  knotsToMs,
  kmhToMs,
  MAX_WIND_MS,
  mphToMs,
  msToKnots,
  msToMph,
  nwsQuantityToMs,
  windToVector,
} from '../../src/data/wind';

const NOW = new Date('2026-11-29T02:45:00Z');
const FRESH = '2026-11-29T02:30:00.000Z';
const run = (input: Parameters<typeof checkWind>[0]) => {
  const counts = emptyWindCounts();
  return { wind: checkWind(input, NOW, counts), counts };
};
/** Only the counters that are not zero, so a test names what it expects and nothing else. */
const nonZero = (c: WindCounts) => Object.fromEntries(Object.entries(c).filter(([, v]) => v !== 0));

describe('unit conversion', () => {
  it('converts knots, miles per hour and kilometres per hour to metres per second', () => {
    expect(knotsToMs(10)).toBeCloseTo(5.14444, 4);
    expect(mphToMs(10)).toBeCloseTo(4.4704, 4);
    expect(kmhToMs(36)).toBeCloseTo(10, 10);
  });

  it('converts back for display', () => {
    expect(msToKnots(knotsToMs(23))).toBeCloseTo(23, 10);
    expect(msToMph(mphToMs(7.6))).toBeCloseTo(7.6, 10);
  });

  it('reads an NWS quantity by its unit code, not by assumption', () => {
    expect(nwsQuantityToMs({ unitCode: 'wmoUnit:km_h-1', value: 36 })).toBeCloseTo(10, 10);
    expect(nwsQuantityToMs({ unitCode: 'wmoUnit:m_s-1', value: 10 })).toBe(10);
    expect(nwsQuantityToMs({ unitCode: 'wmoUnit:kt', value: 10 })).toBeCloseTo(5.14444, 4);
    expect(nwsQuantityToMs({ unitCode: 'wmoUnit:mi_h-1', value: 10 })).toBeCloseTo(4.4704, 4);
  });

  it('gives null for a missing value and NaN for a unit it does not know', () => {
    expect(nwsQuantityToMs({ unitCode: 'wmoUnit:km_h-1', value: null })).toBeNull();
    expect(nwsQuantityToMs(null)).toBeNull();
    expect(nwsQuantityToMs(undefined)).toBeNull();
    expect(Number.isNaN(nwsQuantityToMs({ unitCode: 'wmoUnit:furlong_fortnight-1', value: 3 }))).toBe(true);
  });
});

describe('checkWind: the validity rules', () => {
  it('keeps a good wind and rounds speeds to hundredths', () => {
    const { wind, counts } = run({ speedMs: 6.173328, fromDeg: 290, gustMs: 11.832212, observedAt: FRESH });
    expect(wind).toEqual({ speedMs: 6.17, fromDeg: 290, gustMs: 11.83, observedAt: FRESH });
    expect(counts).toEqual(emptyWindCounts());
  });

  it('counts a station that reported no speed as absent', () => {
    for (const speedMs of [null, undefined]) {
      const { wind, counts } = run({ speedMs, fromDeg: 90, gustMs: 5, observedAt: FRESH });
      expect(wind).toBeNull();
      expect(nonZero(counts)).toEqual({ absent: 1 });
    }
  });

  it('rejects a speed above 75 m/s, a negative speed and a non-number, and counts each', () => {
    const bad = [75.01, 200, -1, Number.NaN, Number.POSITIVE_INFINITY];
    const outcomes = bad.map((speedMs) => run({ speedMs, fromDeg: 90, gustMs: null, observedAt: FRESH }));
    expect(outcomes.filter((o) => o.wind !== null)).toHaveLength(0);
    expect(outcomes.filter((o) => o.counts.badSpeed !== 1)).toHaveLength(0);
  });

  it('accepts the limits: 0 and exactly 75 m/s', () => {
    expect(MAX_WIND_MS).toBe(75);
    expect(run({ speedMs: 75, fromDeg: 10, gustMs: null, observedAt: FRESH }).wind?.speedMs).toBe(75);
    expect(run({ speedMs: 0, fromDeg: 10, gustMs: null, observedAt: FRESH }).wind?.speedMs).toBe(0);
  });

  it('turns direction 360 into 0 and keeps other directions', () => {
    expect(run({ speedMs: 5, fromDeg: 360, gustMs: null, observedAt: FRESH }).wind?.fromDeg).toBe(0);
    expect(run({ speedMs: 5, fromDeg: 0, gustMs: null, observedAt: FRESH }).wind?.fromDeg).toBe(0);
    expect(run({ speedMs: 5, fromDeg: 359.5, gustMs: null, observedAt: FRESH }).wind?.fromDeg).toBe(359.5);
  });

  it('keeps the wind but drops an out-of-range direction, and counts it', () => {
    const outcomes = [-1, 360.5, 720, Number.NaN].map((fromDeg) =>
      run({ speedMs: 5, fromDeg, gustMs: null, observedAt: FRESH }),
    );
    expect(outcomes.filter((o) => o.wind?.speedMs !== 5 || o.wind.fromDeg !== null)).toHaveLength(0);
    expect(outcomes.filter((o) => o.counts.badDirection !== 1)).toHaveLength(0);
  });

  it('gives a null direction, uncounted, when the source reports none', () => {
    const { wind, counts } = run({ speedMs: 5, fromDeg: null, gustMs: null, observedAt: FRESH });
    expect(wind?.fromDeg).toBeNull();
    expect(counts).toEqual(emptyWindCounts());
  });

  it('drops a gust below the speed, keeps the wind, and counts it', () => {
    const { wind, counts } = run({ speedMs: 8, fromDeg: 90, gustMs: 7.99, observedAt: FRESH });
    expect(wind).toEqual({ speedMs: 8, fromDeg: 90, gustMs: null, observedAt: FRESH });
    expect(nonZero(counts)).toEqual({ droppedGust: 1 });
  });

  it('keeps a gust equal to the speed, and a missing gust without a count', () => {
    expect(run({ speedMs: 8, fromDeg: 90, gustMs: 8, observedAt: FRESH }).wind?.gustMs).toBe(8);
    const { wind, counts } = run({ speedMs: 8, fromDeg: 90, gustMs: null, observedAt: FRESH });
    expect(wind?.gustMs).toBeNull();
    expect(counts.droppedGust).toBe(0);
  });

  it('drops a gust above 75 m/s or not a number, keeps the wind', () => {
    const outcomes = [80, Number.NaN].map((gustMs) => run({ speedMs: 8, fromDeg: 90, gustMs, observedAt: FRESH }));
    expect(outcomes.filter((o) => o.wind?.gustMs !== null || o.counts.droppedGust !== 1)).toHaveLength(0);
  });

  it('calls a wind under 0.3 m/s calm: direction null', () => {
    expect(CALM_BELOW_MS).toBe(0.3);
    const calm = run({ speedMs: 0.29, fromDeg: 123, gustMs: null, observedAt: FRESH });
    expect(calm.wind).toEqual({ speedMs: 0.29, fromDeg: null, gustMs: null, observedAt: FRESH });
    expect(calm.counts.badDirection).toBe(0);
    expect(run({ speedMs: 0.3, fromDeg: 123, gustMs: null, observedAt: FRESH }).wind?.fromDeg).toBe(123);
  });

  it('does not count a bad direction on a calm wind, where direction means nothing', () => {
    const { wind, counts } = run({ speedMs: 0, fromDeg: 999, gustMs: null, observedAt: FRESH });
    expect(wind?.fromDeg).toBeNull();
    expect(counts.badDirection).toBe(0);
  });

  it('drops a wind older than the freshness limit the temperature uses, and counts it', () => {
    const justInside = new Date(NOW.getTime() - (EXPIRED_AFTER_MIN - 1) * 60_000).toISOString();
    const justOutside = new Date(NOW.getTime() - (EXPIRED_AFTER_MIN + 1) * 60_000).toISOString();
    expect(run({ speedMs: 5, fromDeg: 90, gustMs: null, observedAt: justInside }).wind).not.toBeNull();
    const old = run({ speedMs: 5, fromDeg: 90, gustMs: null, observedAt: justOutside });
    expect(old.wind).toBeNull();
    expect(nonZero(old.counts)).toEqual({ expired: 1 });
  });

  it('drops a wind stamped more than ten minutes in the future, as temperature does', () => {
    const future = new Date(NOW.getTime() + 11 * 60_000).toISOString();
    expect(nonZero(run({ speedMs: 5, fromDeg: 90, gustMs: null, observedAt: future }).counts)).toEqual({ expired: 1 });
  });

  it('counts each dropped wind once: a bad speed that is also old is a bad speed', () => {
    const old = '2026-01-01T00:00:00.000Z';
    expect(nonZero(run({ speedMs: 999, fromDeg: 90, gustMs: null, observedAt: old }).counts)).toEqual({ badSpeed: 1 });
  });
});

describe('cleanWindValues (the rules without the clock, for the model grid)', () => {
  it('applies the speed, direction, calm and gust rules', () => {
    expect(cleanWindValues(4.03, 288, 11.1)).toEqual({ speedMs: 4.03, fromDeg: 288, gustMs: 11.1 });
    expect(cleanWindValues(0.1, 90, null)).toEqual({ speedMs: 0.1, fromDeg: null, gustMs: null });
    expect(cleanWindValues(5, 360, 3)).toEqual({ speedMs: 5, fromDeg: 0, gustMs: null });
    expect(cleanWindValues(76, 90, null)).toBeNull();
    expect(cleanWindValues(null, 90, null)).toBeNull();
  });
});

describe('windToVector', () => {
  const near = (v: { east: number; north: number }, east: number, north: number) => {
    expect(v.east).toBeCloseTo(east, 10);
    expect(v.north).toBeCloseTo(north, 10);
  };

  it('moves the air toward the opposite side of where it comes from', () => {
    near(windToVector(10, 0), 0, -10); // from the north: blows south
    near(windToVector(10, 90), -10, 0); // from the east: blows west
    near(windToVector(10, 180), 0, 10); // from the south: blows north
    near(windToVector(10, 270), 10, 0); // from the west: blows east
  });

  it('splits a diagonal evenly', () => {
    const k = 10 / Math.SQRT2;
    near(windToVector(10, 315), k, -k); // from the north-west: blows south-east
  });

  it('returns a zero vector for a calm or direction-less wind', () => {
    expect(windToVector(5, null)).toEqual({ east: 0, north: 0 });
    expect(windToVector(0, 90)).toEqual({ east: 0, north: 0 });
  });

  it('keeps the speed as the vector length', () => {
    const v = windToVector(7.3, 123);
    expect(Math.hypot(v.east, v.north)).toBeCloseTo(7.3, 10);
  });
});

describe('beaufortScale and describeWind', () => {
  it('maps the edges of each force', () => {
    const table: [number, number, string][] = [
      [0, 0, 'calm'],
      [0.2, 0, 'calm'],
      [0.3, 1, 'light air'],
      [1.6, 2, 'light breeze'],
      [3.4, 3, 'gentle breeze'],
      [5.5, 4, 'moderate breeze'],
      [8, 5, 'fresh breeze'],
      [10.8, 6, 'strong breeze'],
      [13.9, 7, 'near gale'],
      [17.2, 8, 'gale'],
      [20.8, 9, 'strong gale'],
      [24.5, 10, 'storm'],
      [28.5, 11, 'violent storm'],
      [32.7, 12, 'hurricane force'],
      [75, 12, 'hurricane force'],
    ];
    const wrong = table.filter(([ms, force, word]) => {
      const b = beaufortScale(ms);
      return b.force !== force || b.word !== word;
    });
    expect(wrong).toEqual([]);
  });

  it('takes the force just below an edge', () => {
    expect(beaufortScale(1.59).force).toBe(1);
    expect(beaufortScale(13.89).force).toBe(6);
  });

  it('describes a wind in one plain phrase with its from-direction', () => {
    expect(describeWind(6.7, 280)).toBe('moderate breeze from the west');
    expect(describeWind(2, 315)).toBe('light breeze from the north-west');
    expect(describeWind(0.1, 90)).toBe('calm');
    expect(describeWind(5, null)).toBe('gentle breeze, direction not reported');
  });
});

describe('compassWord', () => {
  it('names the eight points, with 45 degrees on the point and 22.5 degrees each way', () => {
    const table: [number, string][] = [
      [0, 'north'],
      [22.4, 'north'],
      [22.5, 'north-east'],
      [45, 'north-east'],
      [90, 'east'],
      [135, 'south-east'],
      [180, 'south'],
      [225, 'south-west'],
      [270, 'west'],
      [315, 'north-west'],
      [337.5, 'north'],
      [359.9, 'north'],
      [360, 'north'],
    ];
    expect(table.filter(([deg, word]) => compassWord(deg) !== word)).toEqual([]);
  });

  it('gives null for no direction', () => {
    expect(compassWord(null)).toBeNull();
  });
});
