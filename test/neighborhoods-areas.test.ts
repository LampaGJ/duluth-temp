import { describe, expect, it } from 'vitest';
import type { Station } from '../src/contract';
import { hoodAverages, hoodTableRows, placePhrase, windByNeighborhood, AREA_KIND_TITLES } from '../src/scene/hoods';
import { NEIGHBORHOOD_QUANTUM, meanByNeighborhood, neighborhoodAt, toQuantisedPx, type Neighborhood } from '../src/scene/neighborhoodData';
import { paintOverlay } from '../src/scene/hoodOverlay';
import { placesCoveredByAreas } from '../src/scene/places';
import { clipRingToRect, ringWithinRing } from '../scripts/lib/areas.mjs';

// Areas of three kinds. The rule under test: a point belongs to the lowest-rank area that holds it (a more specific area wins
// over the one it sits in), and every consumer goes through that one lookup.

const GRID = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 };
const Q = NEIGHBORHOOD_QUANTUM;

function square(id: number, label: string, kind: 'official' | 'unofficial' | 'town', rank: number, x0: number, y0: number, x1: number, y1: number): Neighborhood {
  const ring = [x0 * Q, y0 * Q, x1 * Q, y0 * Q, x1 * Q, y1 * Q, x0 * Q, y1 * Q];
  return { id, name: label, label, kind, rank, prep: 'in', polygons: [[ring]], areaKm2: 1, anchor: { x: ((x0 + x1) / 2) * Q, y: ((y0 + y1) / 2) * Q }, angleDeg: 0, lengthKm: 2, widthKm: 1 };
}
// A big official square, a small unofficial one inside it, a town beside it. Listed in the order that would let the official win by accident.
const OFFICIAL = square(5, 'Duluth Heights', 'official', 1, 0, 0, 100, 100);
const UNOFFICIAL = square(1001, 'Airport', 'unofficial', 0, 40, 40, 60, 60);
const TOWN = square(2731, 'Hermantown', 'town', 2, 200, 0, 300, 100);
const LIST = [OFFICIAL, UNOFFICIAL, TOWN];
const q = (x: number, y: number) => ({ xQ: x * Q, yQ: y * Q });

describe('neighborhoodAt precedence', () => {
  it('gives a point in the unofficial area to it, not to the official one under it', () => {
    expect(neighborhoodAt(LIST, 50 * Q, 50 * Q)?.label).toBe('Airport');
    expect(neighborhoodAt(LIST, 10 * Q, 10 * Q)?.label).toBe('Duluth Heights');
    expect(neighborhoodAt(LIST, 250 * Q, 50 * Q)?.label).toBe('Hermantown');
    expect(neighborhoodAt(LIST, 150 * Q, 50 * Q)).toBeNull();
  });
  it('does not depend on the order of the list', () => {
    expect(neighborhoodAt([UNOFFICIAL, OFFICIAL, TOWN], 50 * Q, 50 * Q)?.label).toBe('Airport');
    expect(neighborhoodAt([TOWN, UNOFFICIAL, OFFICIAL], 50 * Q, 50 * Q)?.label).toBe('Airport');
  });
  it('is general: any area with a lower rank wins over the area it sits in, whatever its kind is called', () => {
    const district = square(3001, 'Superior East', 'town', 1, 220, 20, 240, 40); // a future town neighborhood, ranked over its town
    expect(neighborhoodAt([TOWN, district], 230 * Q, 30 * Q)?.label).toBe('Superior East');
    expect(neighborhoodAt([district, TOWN], 260 * Q, 30 * Q)?.label).toBe('Hermantown');
  });
  it('counts an area without a rank as official, so older data still works', () => {
    const { rank: _rank, kind: _kind, prep: _prep, ...bare } = OFFICIAL;
    expect(neighborhoodAt([bare, TOWN], 10 * Q, 10 * Q)?.label).toBe('Duluth Heights');
    expect(neighborhoodAt([bare, UNOFFICIAL], 50 * Q, 50 * Q)?.label).toBe('Airport');
  });
});

describe('averages and wind honour the precedence', () => {
  it('stops Duluth Heights counting the readings the Airport claims', () => {
    const readings = [
      { ...q(50, 50), tempC: 10 },
      { ...q(10, 10), tempC: 2 },
      { ...q(250, 50), tempC: 6 },
    ];
    const m = meanByNeighborhood(LIST, readings);
    expect(m.find((x) => x.id === 5)).toEqual({ id: 5, count: 1, meanC: 2 });
    expect(m.find((x) => x.id === 1001)).toEqual({ id: 1001, count: 1, meanC: 10 });
    expect(m.find((x) => x.id === 2731)).toEqual({ id: 2731, count: 1, meanC: 6 });
  });

  const stationAt = (key: string, xPx: number, yPx: number, speedMs: number): Station => {
    // The inverse of toQuantisedPx for a test point: global pixel to lon/lat at the grid zoom.
    const n = 256 * 2 ** GRID.zoom;
    const gx = GRID.originPx.x + xPx;
    const gy = GRID.originPx.y + yPx;
    const lon = (gx / n) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI;
    const reading = {
      id: `nws:${key}:air`,
      source: 'nws' as const,
      network: 'ASOS',
      stationId: key,
      stationKey: key,
      name: key,
      lat,
      lon,
      stationElevM: null,
      kind: 'air' as const,
      operator: 'government' as const,
      tempC: 1,
      observedAt: '2026-01-15T16:00:00Z',
      sourceUrl: 'https://example.test',
    };
    return {
      key,
      name: key,
      lat,
      lon,
      stationElevM: null,
      operator: 'government',
      readings: [reading],
      headline: reading,
      stale: false,
      suspect: false,
      wind: { speedMs, gustMs: null, fromDeg: 90, observedAt: '2026-01-15T16:00:00Z' },
    };
  };

  it('gives the wind of a station inside the Airport to the Airport only', () => {
    const wind = windByNeighborhood(LIST, [stationAt('A', 50, 50, 7), stationAt('B', 10, 10, 3)], GRID);
    expect(wind.get(1001)?.speedMs).toBe(7);
    expect(wind.get(5)?.speedMs).toBe(3);
  });

  it('averages the temperature of the stations by area through the same lookup', () => {
    const m = hoodAverages(LIST, [stationAt('A', 50, 50, 1), stationAt('B', 10, 10, 1)], GRID);
    expect(m.map((x) => [x.id, x.count])).toEqual([
      [5, 1],
      [1001, 1],
      [2731, 0],
    ]);
  });
});

describe('every kind is an area for the place phrase and the table', () => {
  const at = (xPx: number, yPx: number) => {
    const n = 256 * 2 ** GRID.zoom;
    const gx = GRID.originPx.x + xPx;
    const gy = GRID.originPx.y + yPx;
    return { lon: (gx / n) * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI };
  };
  it('names a town and an unofficial area with the words the area asks for', () => {
    const hoods = { neighborhoods: [OFFICIAL, { ...UNOFFICIAL, prep: 'at the' as const }, TOWN], grid: GRID };
    expect(placePhrase(at(250, 50), hoods)).toBe('in Hermantown');
    expect(placePhrase(at(50, 50), hoods)).toBe('at the Airport');
    expect(placePhrase(at(10, 10), hoods)).toBe('in Duluth Heights');
    expect(toQuantisedPx(GRID, at(10, 10).lon, at(10, 10).lat).xQ).toBe(10 * Q);
  });
  it('reads naturally for a district with "in the" and for a hill or a point with "on"', () => {
    const craft = { neighborhoods: [OFFICIAL, { ...UNOFFICIAL, label: 'Craft District', prep: 'in the' as const }, TOWN], grid: GRID };
    expect(placePhrase(at(50, 50), craft)).toBe('in the Craft District');
    const point = { neighborhoods: [OFFICIAL, { ...UNOFFICIAL, label: "Rice's Point", prep: 'on' as const }, TOWN], grid: GRID };
    expect(placePhrase(at(50, 50), point)).toBe("on Rice's Point");
  });
  it('lists the kinds in groups, official first, each by name, and says which kind a row is', () => {
    const rows = hoodTableRows(LIST, [], 'C');
    expect(rows.map((r) => [r.kind, r.name])).toEqual([
      ['official', 'Duluth Heights'],
      ['unofficial', 'Airport'],
      ['town', 'Hermantown'],
    ]);
    expect(Object.keys(AREA_KIND_TITLES)).toEqual(['official', 'unofficial', 'town-neighborhood', 'town']);
    expect(AREA_KIND_TITLES['town-neighborhood']).toBe('Superior neighborhoods');
  });
});

describe('the town names the map hides while their flags are on', () => {
  it('lists the place labels that a town area also carries', () => {
    const areas = [
      square(2731, 'Hermantown', 'town', 2, 0, 0, 1, 1),
      square(2799, 'Midway Township', 'town', 2, 0, 0, 1, 1),
      square(1001, 'Airport', 'unofficial', 0, 0, 0, 1, 1),
      square(7, 'Superior', 'official', 1, 0, 0, 1, 1),
    ];
    expect([...placesCoveredByAreas(areas)].sort()).toEqual(['Hermantown']); // only a town; Superior here is not a town area, Midway is not a place
  });
});

describe('ring helpers for the bake', () => {
  const sq = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const area = (r: [number, number][]) => Math.abs(r.reduce((s, a, i) => s + (a[0] * (r[(i + 1) % r.length] as [number, number])[1] - (r[(i + 1) % r.length] as [number, number])[0] * a[1]), 0)) / 2;
  it('clips a ring to the frame, keeps one inside, and drops one outside', () => {
    expect(area(clipRingToRect(sq(-10, -10, 10, 10), 100, 100))).toBeCloseTo(100, 6);
    expect(clipRingToRect(sq(10, 10, 20, 20), 100, 100)).toHaveLength(4);
    expect(clipRingToRect(sq(200, 200, 300, 300), 100, 100)).toEqual([]);
    expect(area(clipRingToRect(sq(90, 90, 200, 200), 100, 100))).toBeCloseTo(100, 6);
  });
  it('tells a ring inside another from one that crosses it', () => {
    expect(ringWithinRing(sq(10, 10, 20, 20), sq(0, 0, 100, 100))).toBe(true);
    expect(ringWithinRing(sq(90, 90, 120, 120), sq(0, 0, 100, 100))).toBe(false);
    expect(ringWithinRing(sq(200, 200, 220, 220), sq(0, 0, 100, 100))).toBe(false);
    expect(ringWithinRing(sq(0, 0, 100, 100), sq(0, 0, 100, 100))).toBe(true); // a shared edge still counts as inside
  });
});

describe('paintOverlay with areas over areas', () => {
  it('paints the least specific first and lets each area clear its own shape, so a fill replaces the one under it', () => {
    const calls: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (o, k) =>
        k in o
          ? o[k as string]
          : (..._a: unknown[]) => {
              calls.push(k === 'fill' ? `fill ${String(o.fillStyle)}` : String(k));
            },
      set: (o, k, v) => {
        o[k as string] = v;
        return true;
      },
    });
    const target = { canvas: { width: 100, height: 100 }, ctx, texture: { needsUpdate: false }, scale: 1 } as unknown as Parameters<typeof paintOverlay>[0];
    const styles = [
      { id: 5, fill: [10, 10, 10] as const },
      { id: 1001, fill: [200, 0, 0] as const },
      { id: 2731, fill: [0, 0, 200] as const },
    ];
    paintOverlay(target, LIST, styles);
    const fills = calls.filter((c) => c.startsWith('fill '));
    expect(fills.map((c) => c.slice(5, 14))).toEqual(['rgba(0, 0', 'rgba(10, ', 'rgba(200,']); // town, then official, then unofficial last: on top
    expect(calls.filter((c) => c === 'clip')).toHaveLength(3); // one clear of its own shape before each fill
  });
});
