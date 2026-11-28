import { describe, expect, it } from 'vitest';
import { nearestStations, type NearestCandidate } from '../../src/ui/nearest';

const s = (key: string, lat: number, lon: number, extra: Partial<NearestCandidate> = {}): NearestCandidate => ({
  key,
  lat,
  lon,
  stale: false,
  suspect: false,
  headline: { kind: 'air' },
  ...extra,
});

describe('nearestStations', () => {
  const point = { lat: 46.78, lon: -92.1 };

  it('returns the n nearest, closest first, with distance and compass direction', () => {
    const list = [
      s('far', 46.9, -92.1), // ~13 km north
      s('near', 46.79, -92.1), // ~1.1 km north
      s('mid', 46.78, -92.05), // ~3.8 km east
      s('mid2', 46.7, -92.1), // ~8.9 km south
    ];
    const out = nearestStations(point, list, 3);
    expect(out.map((r) => r.station.key)).toEqual(['near', 'mid', 'mid2']);
    expect(out[0]?.km).toBeCloseTo(1.11, 1);
    expect(out[0]?.compass).toBe('N');
    expect(out[1]?.compass).toBe('E');
    expect(out[2]?.compass).toBe('S');
  });

  it('skips stale, suspect and non-air stations', () => {
    const list = [
      s('stale', 46.7801, -92.1, { stale: true }),
      s('suspect', 46.7802, -92.1, { suspect: true }),
      s('water', 46.7803, -92.1, { headline: { kind: 'water' } }),
      s('ok', 46.85, -92.1),
    ];
    expect(nearestStations(point, list, 3).map((r) => r.station.key)).toEqual(['ok']);
  });

  it('returns fewer than n when there are not enough, and [] for none', () => {
    expect(nearestStations(point, [s('a', 46.8, -92.1)], 3)).toHaveLength(1);
    expect(nearestStations(point, [], 3)).toEqual([]);
  });

  it('defaults to three', () => {
    const list = [1, 2, 3, 4, 5].map((i) => s(`s${i}`, 46.78 + i * 0.01, -92.1));
    expect(nearestStations(point, list)).toHaveLength(3);
  });

  it('breaks distance ties by key so the order is stable', () => {
    const out = nearestStations(point, [s('b', 46.79, -92.1), s('a', 46.79, -92.1)], 2);
    expect(out.map((r) => r.station.key)).toEqual(['a', 'b']);
  });
});
