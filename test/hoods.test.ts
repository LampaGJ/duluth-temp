import { describe, expect, it } from 'vitest';
import type { ModelField, Snapshot, Station } from '../src/contract';
import { hoodWindFor } from '../src/ui/state';
import { atlasUv, packAtlas, type AtlasRect, hoodAverages, hoodTableRows, meshHeightM, overlayStyles, hoodWindNote, placePhrase, windByNeighborhood } from '../src/scene/hoods';
import { FILL_ALPHA, FILL_LIGHT, NO_DATA_ALPHA, RELIEF_MAX, RELIEF_MIN, RELIEF_REF_LUM, fillPaint, paintOverlay } from '../src/scene/hoodOverlay';
import { toQuantisedPx, type Neighborhood } from '../src/scene/neighborhoodData';
import { titleLine } from '../src/ui/summary';

const GRID = { zoom: 11, originPx: { x: 127503, y: 184512 }, width: 875, height: 745 };

/** A square neighborhood of `halfQ` quanta around a lon/lat. */
function hoodAround(id: number, label: string, lon: number, lat: number, halfQ = 100): Neighborhood {
  const { xQ, yQ } = toQuantisedPx(GRID, lon, lat);
  const ring = [xQ - halfQ, yQ - halfQ, xQ + halfQ, yQ - halfQ, xQ + halfQ, yQ + halfQ, xQ - halfQ, yQ + halfQ];
  return { id, name: label, label, polygons: [[ring]], areaKm2: 1, anchor: { x: xQ, y: yQ }, angleDeg: 0, lengthKm: 2, widthKm: 1 };
}

function station(key: string, lon: number, lat: number, tempC: number, extra: Partial<Station> = {}): Station {
  const reading = {
    id: `nws:${key}:air`,
    source: 'nws' as const,
    network: 'ASOS',
    stationId: key,
    stationKey: key,
    name: `Station ${key}`,
    lat,
    lon,
    stationElevM: null,
    kind: 'air' as const,
    operator: 'government' as const,
    tempC,
    observedAt: '2026-01-15T16:00:00Z',
    sourceUrl: 'https://example.test',
  };
  return { key, name: `Station ${key}`, lat, lon, stationElevM: null, operator: 'government', readings: [reading], headline: reading, stale: false, suspect: false, ...extra };
}

// Downtown Duluth and a point about 3 km up the hill.
const DT = { lon: -92.1005, lat: 46.7867 };
const HILL = { lon: -92.12, lat: 46.81 };

describe('hoodAverages', () => {
  const hoods = [hoodAround(1, 'Downtown', DT.lon, DT.lat), hoodAround(2, 'Hillside', HILL.lon, HILL.lat), hoodAround(3, 'Empty', -92.0, 46.85)];
  it('averages the colour scale readings inside each neighborhood and leaves an empty one without an average', () => {
    const stations = [station('a', DT.lon, DT.lat, 2), station('b', DT.lon + 0.001, DT.lat, 4), station('c', HILL.lon, HILL.lat, -1)];
    const m = hoodAverages(hoods, stations, GRID);
    expect(m).toEqual([
      { id: 1, count: 2, meanC: 3 },
      { id: 2, count: 1, meanC: -1 },
      { id: 3, count: 0, meanC: null },
    ]);
  });
  it('leaves out stale, suspect and water readings, as the colour scale does', () => {
    const water = station('w', DT.lon, DT.lat, 10);
    const waterStation = { ...water, headline: { ...water.headline, kind: 'water' as const } };
    const stations = [station('a', DT.lon, DT.lat, 2), station('s', DT.lon, DT.lat, 20, { stale: true }), station('q', DT.lon, DT.lat, 20, { suspect: true }), waterStation];
    expect(hoodAverages(hoods, stations, GRID)[0]).toEqual({ id: 1, count: 1, meanC: 2 });
  });
});

describe('stations whose position is not set', () => {
  const hoods = [hoodAround(1, 'Downtown', DT.lon, DT.lat)];
  it('are left out of the neighborhood average and its count, though they stay in the data', () => {
    const stations = [station('a', DT.lon, DT.lat, 2), station('d', DT.lon, DT.lat, 30, { positionNotSet: true })];
    expect(hoodAverages(hoods, stations, GRID)).toEqual([{ id: 1, count: 1, meanC: 2 }]);
  });
  it('leave a neighborhood with only such stations without an average', () => {
    expect(hoodAverages(hoods, [station('d', DT.lon, DT.lat, 30, { positionNotSet: true })], GRID)).toEqual([{ id: 1, count: 0, meanC: null }]);
  });
  it('are left out of the neighborhood wind, inside and as the nearest-station fallback', () => {
    const windy = (key: string, lon: number, lat: number, speedMs: number, extra: Partial<Station> = {}): Station =>
      station(key, lon, lat, 0, { wind: { speedMs, gustMs: null, fromDeg: 90, observedAt: '2026-01-15T16:00:00Z' }, ...extra });
    const inside = windByNeighborhood(hoods, [windy('A', DT.lon, DT.lat, 4), windy('D', DT.lon, DT.lat, 20, { positionNotSet: true })], GRID);
    expect(inside.get(1)?.speedMs).toBe(4);
    const onlyUnset = windByNeighborhood(hoods, [windy('D', DT.lon, DT.lat, 20, { positionNotSet: true })], GRID);
    expect(onlyUnset.has(1)).toBe(false);
  });
});

describe('meshHeightM', () => {
  // 5 x 3 grid, step 2: mesh vertices at columns 0, 2, 4 and rows 0, 2; heights = column index x 10.
  const w = 5;
  const h = 3;
  const heights = new Float32Array(w * h).map((_, k) => (k % w) * 10);
  it("interpolates between the mesh's own vertices", () => {
    expect(meshHeightM(heights, w, h, 2, 1.5, 1.5)).toBeCloseTo(10, 6);
    expect(meshHeightM(heights, w, h, 2, 4.5, 2.5)).toBeCloseTo(40, 6);
    expect(meshHeightM(heights, w, h, 2, 99, 99)).toBeCloseTo(40, 6);
  });
});

describe('overlayStyles', () => {
  it('fills a neighborhood with the scale colour of its average and gives one without readings the no-data look', () => {
    const hoods = [hoodAround(1, 'A', DT.lon, DT.lat), hoodAround(2, 'B', HILL.lon, HILL.lat)];
    const means = [
      { id: 1, count: 1, meanC: 5 },
      { id: 2, count: 0, meanC: null },
    ];
    const styles = overlayStyles(hoods, means, (c) => [c * 10, 0, 0]);
    expect(styles).toEqual([
      { id: 1, fill: [50, 0, 0] },
      { id: 2, fill: null },
    ]);
  });
});

describe('hoodTableRows', () => {
  it('lists every neighborhood by name with its count and average', () => {
    const hoods = [hoodAround(1, 'Lakeside', DT.lon, DT.lat), hoodAround(2, 'Central Hillside', HILL.lon, HILL.lat)];
    const means = [
      { id: 1, count: 2, meanC: 5 },
      { id: 2, count: 0, meanC: null },
    ];
    expect(hoodTableRows(hoods, means, 'F')).toEqual([
      { id: 2, name: 'Central Hillside', kind: 'official', count: 0, average: 'no readings' },
      { id: 1, name: 'Lakeside', kind: 'official', count: 2, average: '41.0°' },
    ]);
    expect(hoodTableRows(hoods, means, 'C')[1]?.average).toBe('5.0°');
  });
});

describe('placePhrase and the summary low and high', () => {
  const hoods = { neighborhoods: [hoodAround(1, 'Piedmont Heights', HILL.lon, HILL.lat)], grid: GRID };
  it('names the neighborhood a point is in', () => {
    expect(placePhrase(HILL, hoods)).toBe('in Piedmont Heights');
  });
  it('names a nearby town when the point is in no neighborhood', () => {
    expect(placePhrase({ lon: -92.245, lat: 46.81 }, hoods)).toBe('near Hermantown');
  });
  it('falls back to a compass phrase from downtown far from everything', () => {
    expect(placePhrase({ lon: -92.25, lat: 46.95 }, hoods)).toBe('21 km north-west of downtown');
  });
  it('uses the town or compass fallback while there is no neighborhood data', () => {
    expect(placePhrase(HILL, null)).toBe('near Duluth');
    expect(placePhrase({ lon: -92.245, lat: 46.81 }, null)).toBe('near Hermantown');
  });
  it('words the low and high by place, never by station name, also when both are in one neighborhood', () => {
    const a = station('a', HILL.lon, HILL.lat, 1.1);
    const b = station('b', HILL.lon + 0.002, HILL.lat, 7.2);
    const snap: Snapshot = {
      generatedAt: '2026-01-15T16:05:00Z',
      sources: [],
      stations: [a, b],
      summary: { freshAirStations: 2, minAirC: 1.1, maxAirC: 7.2, minAirStationKey: 'a', maxAirStationKey: 'b' },
    } as unknown as Snapshot;
    const line = titleLine(snap, 'F', (s) => placePhrase(s, hoods));
    expect(line).toBe('2 live readings · low 34° in Piedmont Heights · high 45° in Piedmont Heights');
    expect(line.includes('Station')).toBe(false);
  });
});

describe('label atlas', () => {
  const sizes = Array.from({ length: 31 }, (_, i) => ({ w: 100 + ((i * 37) % 400), h: 40 + ((i * 13) % 90) }));
  const packed = packAtlas(sizes, 1024);
  it('packs every label inside the atlas without overlaps, the same way every time', () => {
    expect(packed).not.toBeNull();
    if (!packed) return;
    const r = packed.rects;
    let bad = 0;
    for (let i = 0; i < r.length; i++) {
      const a = r[i] as AtlasRect;
      if (!(a.x >= 0 && a.y >= 0 && a.x + a.w <= packed.width && a.y + a.h <= packed.height && packed.width <= 1024 && packed.height <= 1024)) bad++;
      if (!(a.w === sizes[i]?.w && a.h === sizes[i]?.h)) bad++;
      for (let j = i + 1; j < r.length; j++) {
        const b = r[j] as AtlasRect;
        if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) bad++;
      }
    }
    expect(bad).toBe(0);
    expect(packAtlas(sizes, 1024)).toEqual(packed);
  });
  it('says so when the labels do not fit', () => {
    expect(packAtlas([{ w: 3000, h: 10 }], 2048)).toBeNull();
    expect(packAtlas(sizes, 256)).toBeNull();
  });
  it("maps a cloth's corners to its rectangle", () => {
    const r = { x: 10, y: 20, w: 100, h: 50 };
    expect(atlasUv(r, 200, 100, 0, 1)).toEqual([0.05, 0.8]);
    const [u, v] = atlasUv(r, 200, 100, 1, 0);
    expect(u).toBeCloseTo(0.55, 9);
    expect(v).toBeCloseTo(0.3, 9);
  });
});

describe('fillPaint', () => {
  it('shows the scale colour on typical ground and keeps a limited relief', () => {
    const hood: [number, number, number] = [0.3, 0.6, 0.8];
    const typical = fillPaint([RELIEF_REF_LUM, RELIEF_REF_LUM, RELIEF_REF_LUM], hood);
    expect(typical[1] / typical[2]).toBeCloseTo(0.75, 6);
    expect(typical[2]).toBeCloseTo(0.8 * FILL_LIGHT, 6);
    expect(fillPaint([0, 0, 0], hood)[2]).toBeCloseTo(0.8 * RELIEF_MIN * FILL_LIGHT, 6);
    expect(fillPaint([1, 1, 1], hood)[2]).toBeCloseTo(0.8 * RELIEF_MAX * FILL_LIGHT, 6);
  });
});

describe('windByNeighborhood', () => {
  const windAt = (key: string, lon: number, lat: number, speedMs: number, fromDeg: number | null, gustMs: number | null = null): Station =>
    station(key, lon, lat, 0, { wind: { speedMs, gustMs, fromDeg, observedAt: '2026-01-15T16:00:00Z' } });
  const close = (x: number | null | undefined, want: number) => Math.abs((((x ?? NaN) - want + 540) % 360) - 180) < 1e-6;
  it('averages the stations inside as vectors: 350 and 10 degrees give 0, not 180; speeds and gusts are means', () => {
    const hoods = [hoodAround(1, 'Downtown', DT.lon, DT.lat)];
    const out = windByNeighborhood(hoods, [windAt('A', DT.lon, DT.lat, 4, 350, 8), windAt('B', DT.lon + 0.0005, DT.lat, 6, 10)], GRID);
    expect(out.get(1)?.speedMs).toBe(5);
    expect(out.get(1)?.gustMs).toBe(8);
    expect(close(out.get(1)?.fromDeg, 0)).toBe(true);
  });
  it('marks the wind of the stations inside as such, with how many were used', () => {
    const hoods = [hoodAround(1, 'Downtown', DT.lon, DT.lat)];
    const out = windByNeighborhood(hoods, [windAt('A', DT.lon, DT.lat, 4, 350, 8), windAt('B', DT.lon + 0.0005, DT.lat, 6, 10)], GRID);
    expect(out.get(1)).toMatchObject({ source: 'inside', count: 2 });
  });

  // One kilometre of longitude at downtown's latitude, so a test can put a station a known distance from the anchor.
  const KM_LON = 1 / (111.32 * Math.cos((DT.lat * Math.PI) / 180));
  const hoods = [hoodAround(1, 'Downtown', DT.lon, DT.lat, 10)];
  const east = (km: number, key: string, speedMs: number, fromDeg: number | null, gustMs: number | null = null) => windAt(key, DT.lon + km * KM_LON, DT.lat, speedMs, fromDeg, gustMs);

  it('with no station inside, takes the inverse-distance-squared mean of the nearest stations with a direction within 15 km', () => {
    // 1 km and 2 km away: weights 1 and 1/4, so the speed is (10 + 4 / 4) / 1.25 = 8.8.
    const out = windByNeighborhood(hoods, [east(1, 'A', 10, 90, 20), east(2, 'B', 4, 90, 10)], GRID).get(1);
    expect(out?.source).toBe('nearby');
    expect(out?.count).toBe(2);
    expect(out?.speedMs).toBeCloseTo(8.8, 1);
    expect(out?.gustMs).toBeCloseTo(18, 1);
    expect(close(out?.fromDeg, 90)).toBe(true);
  });
  it('averages the direction as a weighted vector: 350 and 10 degrees at equal distance give 0, not 180', () => {
    const out = windByNeighborhood(hoods, [east(3, 'A', 2, 350), windAt('B', DT.lon - 3 * KM_LON, DT.lat, 6, 10)], GRID).get(1);
    expect(out?.speedMs).toBeCloseTo(4, 1);
    // Equal distances up to the rounding of the anchor to an eighth of a pixel, so the direction is 0 within a small fraction of a degree.
    expect(Math.abs((((out?.fromDeg ?? NaN) + 180) % 360) - 180)).toBeLessThan(0.5);
  });
  it('floors the distance at 0.5 km, so one very close station cannot swamp the rest', () => {
    const out = windByNeighborhood(hoods, [east(0.2, 'A', 10, 90), windAt('B', DT.lon - 0.5 * KM_LON, DT.lat, 2, 90)], GRID).get(1);
    expect(out?.source).toBe('nearby');
    expect(out?.speedMs).toBeCloseTo(6, 0); // 0.2 km counts as 0.5 km, so both weigh the same (the anchor sits within a few metres of its exact place)
  });
  it('uses at most the 4 nearest, and leaves out a station without a direction', () => {
    const stations = [east(1, 'A', 1, 90), east(2, 'B', 1, 90), east(3, 'C', 1, 90), east(4, 'D', 1, 90), east(5, 'E', 100, 90), east(0.6, 'N', 50, null)];
    const out = windByNeighborhood(hoods, stations, GRID).get(1);
    expect(out?.count).toBe(4);
    expect(out?.speedMs).toBe(1);
  });
  it('leaves out a station farther than 15 km from the nearby average, and a station with no set position anywhere', () => {
    const far = east(16, 'Z', 3, 90);
    expect(windByNeighborhood(hoods, [far], GRID).get(1)?.source).toBe('distant');
    const unset = station('U', DT.lon + KM_LON, DT.lat, 0, { positionNotSet: true, wind: { speedMs: 20, gustMs: null, fromDeg: 90, observedAt: '2026-01-15T16:00:00Z' } });
    expect(windByNeighborhood(hoods, [unset], GRID).has(1)).toBe(false);
  });
  it('with none within 15 km takes the nearest cell of the model grid, then the nearest stations at any distance', () => {
    const far = [east(40, 'Z', 3, 90), east(60, 'Y', 9, 90)];
    const model = {
      cols: 2,
      rows: 1,
      lats: [DT.lat],
      lons: [DT.lon - 0.3, DT.lon + 0.001],
      wind: { speedMs: [1, 8], fromDeg: [0, 270], gustMs: [null, 12] },
    };
    expect(windByNeighborhood(hoods, far, GRID, model).get(1)).toEqual({ speedMs: 8, fromDeg: 270, gustMs: 12, source: 'model', count: 0 });
    const distant = windByNeighborhood(hoods, far, GRID).get(1);
    expect(distant?.source).toBe('distant');
    expect(distant?.count).toBe(2);
    expect(distant?.speedMs).toBeGreaterThan(3);
    expect(distant?.speedMs).toBeLessThan(9);
  });
  it('gives every area a wind whenever one station reports a direction, and none when no station does', () => {
    const many = [hoodAround(1, 'A', DT.lon, DT.lat), hoodAround(2, 'B', HILL.lon, HILL.lat), hoodAround(3, 'C', -92.0, 46.85)];
    expect(windByNeighborhood(many, [east(30, 'Z', 3, 90)], GRID).size).toBe(3);
    expect(windByNeighborhood(many, [east(30, 'Z', 3, null)], GRID).size).toBe(0);
    expect(windByNeighborhood(many, [], GRID).size).toBe(0);
  });
});

describe('hoodWindNote (what the table says about where a wind came from)', () => {
  it('says nothing for stations inside, and calls every other source an estimate in plain words', () => {
    expect(hoodWindNote({ source: 'inside', count: 2 })).toBeNull();
    expect(hoodWindNote({ source: 'nearby', count: 3 })).toMatchObject({ label: 'estimate', title: 'Estimate: the average of the 3 nearest stations, within 15 km' });
    expect(hoodWindNote({ source: 'nearby', count: 1 })?.title).toBe('Estimate: the nearest station, within 15 km');
    expect(hoodWindNote({ source: 'model', count: 0 })?.title).toBe('Estimate: the weather model, because no station is within 15 km');
    expect(hoodWindNote({ source: 'distant', count: 4 })?.title).toBe('Estimate: the average of the 4 nearest stations, all more than 15 km away');
    expect(hoodWindNote(undefined)).toBeNull();
  });
});

describe('paintOverlay without strokes', () => {
  function fakeTarget(): { target: Parameters<typeof paintOverlay>[0]; calls: string[]; fills: unknown[] } {
    const calls: string[] = [];
    const fills: unknown[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (o, k) =>
        k in o
          ? o[k as string]
          : (...a: unknown[]) => {
              calls.push(String(k));
              if (k === 'fill') fills.push(o.fillStyle);
              return a.length < 0 ? null : undefined;
            },
      set: (o, k, v) => {
        o[k as string] = v;
        return true;
      },
    });
    const target = { canvas: { width: 100, height: 100 }, ctx, texture: { needsUpdate: false }, scale: 2 } as unknown as Parameters<typeof paintOverlay>[0];
    return { target, calls, fills };
  }
  it('fills every neighborhood once and draws no outline', () => {
    const hoods = [hoodAround(1, 'A', DT.lon, DT.lat), hoodAround(2, 'B', HILL.lon, HILL.lat)];
    const { target, calls, fills } = fakeTarget();
    paintOverlay(target, hoods, [
      { id: 1, fill: [200, 10, 10] },
      { id: 2, fill: null },
    ]);
    expect(calls.filter((c) => c === 'stroke' || c === 'strokeRect').length).toBe(0);
    expect(fills.length).toBe(2);
    expect(fills[0]).toBe(`rgba(200, 10, 10, ${FILL_ALPHA})`);
  });
  it('keeps the no-data look faint: well under a fill', () => {
    expect(NO_DATA_ALPHA).toBeLessThan(FILL_ALPHA * 0.5);
    expect(NO_DATA_ALPHA).toBeGreaterThan(0);
  });
});

describe('hoodWindFor (the wind the flags get)', () => {
  const hoodsData = { neighborhoods: [hoodAround(1, 'Downtown', DT.lon, DT.lat)], grid: GRID };
  const withWind = station('A', DT.lon, DT.lat, 0, { wind: { speedMs: 4, gustMs: null, fromDeg: 270, observedAt: '2026-01-15T16:00:00Z' } });
  const snapshot = { stations: [withWind] } as unknown as Snapshot;
  it('recomputes only when the snapshot, the outlines or the model field change', () => {
    const a = hoodWindFor({ snapshot, hoodsData, field: null });
    expect(a.get(1)).toEqual({ speedMs: 4, fromDeg: 270, gustMs: null, source: 'inside', count: 1 });
    expect(hoodWindFor({ snapshot, hoodsData, field: null })).toBe(a);
    const field = { cols: 1, rows: 1, lats: [DT.lat], lons: [DT.lon], wind: { speedMs: [9], fromDeg: [0], gustMs: [null] } } as unknown as ModelField;
    expect(hoodWindFor({ snapshot, hoodsData, field })).not.toBe(a);
  });
  it('is empty without the outlines', () => {
    expect(hoodWindFor({ snapshot, hoodsData: null, field: null }).size).toBe(0);
  });
});
