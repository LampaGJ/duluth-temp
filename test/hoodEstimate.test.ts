import { describe, expect, it } from 'vitest';
import type { Snapshot, Station } from '../src/contract';
import { ELEVATION_WEIGHT, GRADE, locateCost } from '../src/data/nearness';
import * as locateModule from '../src/ui/locate';
import { ESTIMATE_MIN_COST_M, ESTIMATE_NEAREST_COUNT, estimateAreaTemps, type AreaPoint, type EstimateStation } from '../src/scene/hoodEstimate';
import { hoodAverages, hoodEstimateNote, hoodTableRows, measuredMeans, placePhrase } from '../src/scene/hoods';
import { toQuantisedPx, type Neighborhood, type NeighborhoodMean } from '../src/scene/neighborhoodData';
import { titleLine } from '../src/ui/summary';

const GRID = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 };
const KM_LAT = 1 / 111.195; // degrees of latitude per kilometre

/** A station `km` kilometres north of the origin point, `elev` metres up. */
const at = (key: string, km: number, elev: number, tempC: number): EstimateStation => ({ key, lon: -92.1, lat: 46.8 + km * KM_LAT, elevationM: elev, tempC });
const area = <K extends string | number>(id: K, km: number, elev: number): AreaPoint<K> => ({ id, lon: -92.1, lat: 46.8 + km * KM_LAT, elevationM: elev });

describe('the shared nearness rule', () => {
  it('keeps its constants in one module and lets the location card keep exporting them', () => {
    expect(ELEVATION_WEIGHT).toBe(2);
    expect(GRADE).toBe(10);
    expect(locateModule.ELEVATION_WEIGHT).toBe(ELEVATION_WEIGHT);
    expect(locateModule.GRADE).toBe(GRADE);
    expect(locateModule.locateCost).toBe(locateCost);
    expect(locateCost(0, 100)).toBe(2000);
  });
});

describe('estimateAreaTemps', () => {
  it('averages the nearest four with weights 1 / cost squared', () => {
    const stations = [at('a', 1, 0, 10), at('b', 2, 0, 20), at('c', 4, 0, 30), at('d', 8, 0, 40), at('e', 16, 0, 50)];
    const [r] = estimateAreaTemps([area(1, 0, 0)], stations);
    expect(r?.source).toBe('estimate');
    expect(r?.count).toBe(ESTIMATE_NEAREST_COUNT);
    expect(r?.used.map((u) => u.key)).toEqual(['a', 'b', 'c', 'd']);
    // costs are about 1000, 2000, 4000, 8000 m: weights 1, 1/4, 1/16, 1/64
    const w = [1, 1 / 4, 1 / 16, 1 / 64];
    const expected = (10 * w[0]! + 20 * w[1]! + 30 * w[2]! + 40 * w[3]!) / (w[0]! + w[1]! + w[2]! + w[3]!);
    expect(r?.meanC).toBeCloseTo(expected, 3);
  });

  it('floors the cost at 500 m, so a station on top of the point does not swamp the rest', () => {
    expect(ESTIMATE_MIN_COST_M).toBe(500);
    const stations = [at('on', 0, 0, 0), at('near', 0.4, 0, 10)];
    const [r] = estimateAreaTemps([area(1, 0, 0)], stations);
    // both costs are under 500 m, so both weigh the same
    expect(r?.meanC).toBeCloseTo(5, 6);
    const [far] = estimateAreaTemps([area(1, 0, 0)], [at('on', 0, 0, 0), at('far', 1, 0, 10)]);
    // weights 1/500^2 and 1/1000^2: the mean sits at 10 * 0.25 / 1.25 = 2
    expect(far?.meanC).toBeCloseTo(2, 3);
  });

  it('counts height difference double: a station 1 km away and 150 m lower ranks behind one 2.5 km away at the same height', () => {
    const stations = [at('low', 1, -150, 0), at('level', 2.5, 0, 10)];
    const [r] = estimateAreaTemps([area(1, 0, 0)], stations);
    expect(r?.used.map((u) => u.key)).toEqual(['level', 'low']);
    expect(r?.used[1]?.cost).toBeGreaterThan(3000); // hypot(1000, 3000)
    expect(r?.used[0]?.elevDiffM).toBe(0);
    expect(r?.used[1]?.elevDiffM).toBe(-150);
    expect(r?.used[1]?.horizontalM).toBeGreaterThan(990);
    expect(r?.used[1]?.horizontalM).toBeLessThan(1010);
  });

  it('never lies outside the range of the stations it used', () => {
    let outside = 0;
    for (let i = 0; i < 200; i++) {
      const stations = [0, 1, 2, 3, 4, 5].map((k) => at(`s${k}`, ((i * 7 + k * 13) % 23) / 3, ((i * 5 + k * 31) % 41) * 4, -20 + ((i * 11 + k * 17) % 60)));
      const [r] = estimateAreaTemps([area(1, ((i * 3) % 11) / 4, ((i * 9) % 50) * 2)], stations);
      if (!r || r.meanC === null || r.used.length === 0) {
        outside += 1;
        continue;
      }
      const temps = r.used.map((u) => u.tempC);
      if (r.meanC < Math.min(...temps) || r.meanC > Math.max(...temps)) outside += 1;
    }
    expect(outside).toBe(0);
  });

  it('uses fewer than four when fewer report, and one station gives its own value', () => {
    const [one] = estimateAreaTemps([area(1, 0, 0)], [at('only', 30, 500, 7.5)]);
    expect(one).toMatchObject({ source: 'estimate', count: 1, meanC: 7.5 });
    const [three] = estimateAreaTemps([area(1, 0, 0)], [at('a', 1, 0, 1), at('b', 2, 0, 2), at('c', 3, 0, 3)]);
    expect(three?.count).toBe(3);
  });

  it('has no cut-off distance', () => {
    const [r] = estimateAreaTemps([area(1, 0, 0)], [at('far', 400, 0, 3)]);
    expect(r?.meanC).toBe(3);
  });

  it('gives no estimate when no station reports', () => {
    const [r] = estimateAreaTemps([area(1, 0, 0)], []);
    expect(r).toMatchObject({ id: 1, meanC: null, source: 'none', count: 0, used: [] });
  });

  it('gives no estimate for an area whose ground height is unknown', () => {
    const [r] = estimateAreaTemps([{ id: 1, lon: -92.1, lat: 46.8, elevationM: null }], [at('a', 1, 0, 1)]);
    expect(r?.source).toBe('none');
  });

  it('keeps a measured area as it is and records how many stations it holds', () => {
    const [r] = estimateAreaTemps([{ ...area(1, 0, 0), measuredC: 4, measuredCount: 3 }], [at('a', 1, 0, 40)]);
    expect(r).toMatchObject({ meanC: 4, source: 'measured', count: 3, used: [] });
  });

  it('takes string and number ids alike and returns them as given', () => {
    const numbers = estimateAreaTemps([area(7, 0, 0), area(1007, 1, 0)], [at('a', 2, 0, 5)]);
    const strings = estimateAreaTemps([area('x-9', 0, 0), area('y', 1, 0)], [at('a', 2, 0, 5)]);
    expect(numbers.map((r) => r.id)).toEqual([7, 1007]);
    expect(strings.map((r) => r.id)).toEqual(['x-9', 'y']);
    expect([...numbers, ...strings].every((r) => r.source === 'estimate')).toBe(true);
  });

  it('breaks an exact tie on the station key, so the order of the input does not matter', () => {
    const a = [at('b', 1, 0, 1), at('a', 1, 0, 9), at('c', 1, 0, 5), at('d', 1, 0, 3), at('e', 1, 0, 7)];
    const [x] = estimateAreaTemps([area(1, 0, 0)], a);
    const [y] = estimateAreaTemps([area(1, 0, 0)], [...a].reverse());
    expect(x?.used.map((u) => u.key)).toEqual(['a', 'b', 'c', 'd']);
    expect(y?.used.map((u) => u.key)).toEqual(['a', 'b', 'c', 'd']);
    expect(x?.meanC).toBe(y?.meanC);
  });
});

// ---- areas on the map -----------------------------------------------------------------------------------------

function hoodAround(id: number, label: string, lon: number, lat: number, halfQ = 100): Neighborhood {
  const { xQ, yQ } = toQuantisedPx(GRID, lon, lat);
  const ring = [xQ - halfQ, yQ - halfQ, xQ + halfQ, yQ - halfQ, xQ + halfQ, yQ + halfQ, xQ - halfQ, yQ + halfQ];
  return { id, name: label, label, polygons: [[ring]], areaKm2: 1, anchor: { x: xQ, y: yQ }, angleDeg: 0, lengthKm: 2, widthKm: 1 };
}

function station(key: string, lon: number, lat: number, tempC: number, extra: Partial<Station> = {}): Station {
  return {
    key,
    name: `Station ${key}`,
    lat,
    lon,
    operator: 'agency',
    stale: false,
    suspect: false,
    headline: { kind: 'air', tempC, readingId: `r:${key}` },
    readings: [],
    ...extra,
  } as unknown as Station;
}

describe('hoodAverages with an elevation source', () => {
  const west = { lon: -92.2, lat: 46.8 };
  const east = { lon: -92.0, lat: 46.8 };
  const mid = { lon: -92.1, lat: 46.8 };
  const hoods = [hoodAround(1, 'West', west.lon, west.lat), hoodAround(2, 'East', east.lon, east.lat), hoodAround(3, 'Middle', mid.lon, mid.lat)];
  const stations = [station('w', west.lon, west.lat, 2), station('e', east.lon, east.lat, 10)];
  const flat = () => 100;

  it('fills an area with no station and marks it as an estimate', () => {
    const means = hoodAverages(hoods, stations, GRID, flat);
    expect(means[0]).toEqual({ id: 1, count: 1, meanC: 2 });
    expect(means[1]).toEqual({ id: 2, count: 1, meanC: 10 });
    const m = means[2] as NeighborhoodMean;
    expect(m.source).toBe('estimate');
    expect(m.count).toBe(0);
    expect(m.estimateCount).toBe(2);
    expect(m.meanC).toBeGreaterThan(2);
    expect(m.meanC).toBeLessThan(10);
  });

  it('stays measured only without an elevation source, as before', () => {
    expect(hoodAverages(hoods, stations, GRID)[2]).toEqual({ id: 3, count: 0, meanC: null });
  });

  it('leaves out stale, suspect and no-set-position stations from the estimate, like the averages', () => {
    const more = [
      ...stations,
      station('s', mid.lon, mid.lat, 50, { stale: true }),
      station('q', mid.lon, mid.lat, 50, { suspect: true }),
      station('p', mid.lon, mid.lat, 50, { positionNotSet: true }),
    ];
    const m = hoodAverages(hoods, more, GRID, flat)[2] as NeighborhoodMean;
    expect(m.meanC).toBeLessThan(10);
    expect(m.estimateCount).toBe(2);
  });

  it('is none for every area when no station reports', () => {
    const means = hoodAverages(hoods, [], GRID, flat);
    expect(means.every((m) => m.meanC === null && m.source === undefined)).toBe(true);
  });

  it('lets height decide: a hilltop area takes the hilltop station, not the nearer lakeshore one', () => {
    const heightOf = (lon: number) => (lon < -92.15 ? 20 : 280);
    // the middle area stands 280 m up; the west station is at the lake (20 m), the east one on the hill (280 m), both about 8 km away
    const level = hoodAverages(hoods, stations, GRID, flat)[2] as NeighborhoodMean;
    const hilly = hoodAverages(hoods, stations, GRID, heightOf)[2] as NeighborhoodMean;
    expect(level.meanC).toBeCloseTo(6, 0);
    expect(hilly.meanC).toBeGreaterThan((level.meanC as number) + 0.5);
  });
});

describe('the table, the card and the measured-only rule', () => {
  const hoods = [hoodAround(1, 'Lakeside', -92.2, 46.8), hoodAround(2, 'Cody', -92.1, 46.8)];
  const means: NeighborhoodMean[] = [
    { id: 1, count: 2, meanC: 5 },
    { id: 2, count: 0, meanC: 3, source: 'estimate', estimateCount: 4 },
  ];

  it('marks an estimate row, says 0 stations inside, and keeps measured rows exactly as they were', () => {
    const rows = hoodTableRows(hoods, means, 'C');
    expect(rows.find((r) => r.id === 1)).toEqual({ id: 1, name: 'Lakeside', kind: 'official', count: 2, average: '5.0°' });
    const cody = rows.find((r) => r.id === 2);
    expect(cody).toMatchObject({ count: 0, average: '~3.0°', estimate: true });
    expect(cody?.note?.label).toBe('estimate');
    expect(cody?.note?.title).toBe('Estimate: the average of the 4 nearest stations, counting height difference double');
  });

  it('words one station as the nearest station', () => {
    expect(hoodEstimateNote({ source: 'estimate', estimateCount: 1 })?.title).toBe('Estimate: the nearest station, counting height difference double');
    expect(hoodEstimateNote({})).toBeNull();
    expect(hoodEstimateNote(null)).toBeNull();
  });

  it('keeps estimates out of any min or max over areas', () => {
    expect(measuredMeans(means).map((m) => m.id)).toEqual([1]);
  });

  it('never names an estimated area on the low and high card', () => {
    // Cody (no station) lies between a cold station in Lakeside and a warm one in Piedmont; its estimate is between the two.
    const piedmont = hoodAround(3, 'Piedmont', -92.0, 46.8);
    const all = [...hoods, piedmont];
    const cold = station('cold', -92.2, 46.8, -3);
    const warm = station('warm', -92.0, 46.8, 9);
    const snap = {
      generatedAt: '2026-01-15T16:05:00Z',
      sources: [],
      stations: [cold, warm],
      summary: { freshAirStations: 2, minAirC: -3, maxAirC: 9, minAirStationKey: 'cold', maxAirStationKey: 'warm' },
    } as unknown as Snapshot;
    const filled = hoodAverages(all, snap.stations, GRID, () => 100);
    expect(filled.find((m) => m.id === 2)?.source).toBe('estimate');
    const line = titleLine(snap, 'C', (s) => placePhrase(s, { neighborhoods: all, grid: GRID }));
    expect(line).toBe('2 live readings · low -3° in Lakeside · high 9° in Piedmont'.replace('-3', '−3'));
    expect(line.includes('Cody')).toBe(false);
  });
});
