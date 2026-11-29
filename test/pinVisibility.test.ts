import { describe, expect, it } from 'vitest';
import type { Station } from '../src/contract';
import { toQuantisedPx, type Neighborhood } from '../src/scene/neighborhoodData';
import { drawnKeys, drawsValue, stationsInsideNeighborhoods } from '../src/scene/pinVisibility';

// The rule for which station values the map prints: a value inside a neighborhood is left out while the Neighborhoods
// layer shows that neighborhood's average, unless the station is selected.

const GRID = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 };

const sq = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];

function hood(id: number, polygons: number[][][]): Neighborhood {
  return { id, name: `N${id}`, label: `Label ${id}`, polygons, areaKm2: 1, anchor: { x: 0, y: 0 }, angleDeg: 0, lengthKm: 1, widthKm: 1 };
}

function station(key: string, lon: number, lat: number, over: Partial<Station> = {}): Station {
  return { key, lon, lat, ...over } as Station;
}

// A downtown point and a square of 1600 quanta (200 px of the grid) around it.
const HERE = { lon: -92.1, lat: 46.78 };
const HERE_Q = toQuantisedPx(GRID, HERE.lon, HERE.lat);
const AROUND = hood(1, [[sq(HERE_Q.xQ - 800, HERE_Q.yQ - 800, HERE_Q.xQ + 800, HERE_Q.yQ + 800)]]);

describe('drawsValue', () => {
  const inputs = [false, true];
  const cases = inputs.flatMap((hoodsVisible) =>
    inputs.flatMap((insideNeighborhood) => inputs.map((selected) => ({ hoodsVisible, insideNeighborhood, selected }))),
  );
  it('is false only when the layer is on, the station is inside a neighborhood, and it is not selected', () => {
    const table = cases.map((c) => [c.hoodsVisible, c.insideNeighborhood, c.selected, drawsValue(c)]);
    expect(table).toEqual([
      [false, false, false, true],
      [false, false, true, true],
      [false, true, false, true],
      [false, true, true, true],
      [true, false, false, true],
      [true, false, true, true],
      [true, true, false, false],
      [true, true, true, true],
    ]);
  });
});

describe('stationsInsideNeighborhoods', () => {
  const hoods = { neighborhoods: [AROUND], grid: GRID };

  it('holds the stations inside a polygon and leaves out the ones outside', () => {
    const stations = [station('in', HERE.lon, HERE.lat), station('out', -92.4, 46.6)];
    expect([...stationsInsideNeighborhoods(stations, hoods)]).toEqual(['in']);
  });

  it('judges a station with no set position from its reported position', () => {
    const stations = [
      station('unset-in', HERE.lon, HERE.lat, { positionNotSet: true }),
      station('unset-out', -92.4, 46.6, { positionNotSet: true }),
    ];
    expect([...stationsInsideNeighborhoods(stations, hoods)]).toEqual(['unset-in']);
  });

  it('holds nothing when the neighborhood data is not loaded or failed', () => {
    expect(stationsInsideNeighborhoods([station('in', HERE.lon, HERE.lat)], null).size).toBe(0);
  });

  it('counts a point in a hole as outside', () => {
    const holed = hood(2, [[sq(HERE_Q.xQ - 800, HERE_Q.yQ - 800, HERE_Q.xQ + 800, HERE_Q.yQ + 800), sq(HERE_Q.xQ - 100, HERE_Q.yQ - 100, HERE_Q.xQ + 100, HERE_Q.yQ + 100)]]);
    expect(stationsInsideNeighborhoods([station('hole', HERE.lon, HERE.lat)], { neighborhoods: [holed], grid: GRID }).size).toBe(0);
  });
});

describe('drawnKeys', () => {
  const keys = ['a', 'b', 'c', 'd'];
  const inside = new Set(['a', 'b']);

  it('drops the stations inside a neighborhood while the layer is on', () => {
    expect(drawnKeys(keys, inside, true, null)).toEqual(['c', 'd']);
  });

  it('adds the selected station back while the layer is on', () => {
    expect(drawnKeys(keys, inside, true, 'a')).toEqual(['a', 'c', 'd']);
  });

  it('keeps every station while the layer is off', () => {
    expect(drawnKeys(keys, inside, false, 'a')).toEqual(keys);
  });

  it('keeps every station when nothing is inside', () => {
    expect(drawnKeys(keys, new Set(), true, null)).toEqual(keys);
  });
});
