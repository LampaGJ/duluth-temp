import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Snapshot, Station } from '../src/contract';
import {
  LETTER_MAX_KM,
  atlasUv,
  packAtlas,
  type AtlasRect,
  LETTER_MIN_KM,
  buildLabelStrip,
  hoodAverages,
  hoodLabelSize,
  hoodLabelText,
  hoodTableRows,
  meshHeightM,
  overlayStyles,
  placePhrase,
  splitName,
  stripAxes,
  stripSegments,
  windByNeighborhood,
} from '../src/scene/hoods';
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

describe('label text', () => {
  it('splits a name at the space nearest its middle', () => {
    expect(splitName('PIEDMONT HEIGHTS')).toEqual(['PIEDMONT', 'HEIGHTS']);
    expect(splitName('LAKESIDE')).toBeNull();
  });
  it('gives the average in the current unit, or no line without one', () => {
    expect(hoodLabelText(['DOWNTOWN'], 5, 'F')).toEqual({ nameLines: ['DOWNTOWN'], avgLine: 'AVG 41°' });
    expect(hoodLabelText(['DOWNTOWN'], 5, 'C').avgLine).toBe('AVG 5°');
    expect(hoodLabelText(['DOWNTOWN'], -3.4, 'C').avgLine).toBe('AVG −3°');
    expect(hoodLabelText(['DOWNTOWN'], null, 'F').avgLine).toBeNull();
  });
});

describe('hoodLabelSize', () => {
  it('writes the name in capitals and sizes it to the room', () => {
    const s = hoodLabelSize('Lakeside', 3, 1.5);
    expect(s.nameLines).toEqual(['LAKESIDE']);
    expect(s.widthKm).toBeLessThanOrEqual(3);
    expect(s.heightKm).toBeLessThanOrEqual(1.5);
  });
  it('caps the letters in a big area and floors them in a tiny one', () => {
    expect(hoodLabelSize('Ely', 40, 40).letterKm).toBe(LETTER_MAX_KM);
    expect(hoodLabelSize('Very Long Neighborhood Name', 0.3, 0.1).letterKm).toBe(LETTER_MIN_KM);
  });
  it('puts a long name on two lines when the room is short and deep', () => {
    expect(hoodLabelSize('Piedmont Heights', 1.2, 1.5).nameLines).toEqual(['PIEDMONT', 'HEIGHTS']);
    expect(hoodLabelSize('Piedmont Heights', 6, 0.5).nameLines).toEqual(['PIEDMONT HEIGHTS']);
  });
  it('fits every real neighborhood label inside its room unless the floor forces it', () => {
    const file = JSON.parse(readFileSync(join(__dirname, '..', 'public', 'terrain', 'duluth-neighborhoods.json'), 'utf8')) as { neighborhoods: Neighborhood[] };
    let bad = 0;
    for (const n of file.neighborhoods) {
      const s = hoodLabelSize(n.label, n.lengthKm, n.widthKm);
      const fits = s.widthKm <= n.lengthKm && s.heightKm <= n.widthKm;
      if (!(fits || s.letterKm === LETTER_MIN_KM)) bad++;
    }
    expect(bad).toBe(0);
  });
});

describe('buildLabelStrip', () => {
  const ground = (x: number, z: number) => 0.2 + 0.05 * Math.sin(x * 3) + 0.03 * z;
  const spec = { cx: 1, cz: -2, angleDeg: 30, widthKm: 2, heightKm: 0.6, cols: 40, rows: 3, groundKm: ground, liftKm: 0.004 };
  const strip = buildLabelStrip(spec);
  it('has (cols + 1) x (rows + 1) vertices and two triangles per cell', () => {
    expect(strip.positions.length).toBe(41 * 4 * 3);
    expect(strip.index.length).toBe(40 * 3 * 6);
  });
  it('puts every vertex at the ground under it plus the lift', () => {
    let bad = 0;
    for (let k = 0; k < strip.positions.length; k += 3) {
      const x = strip.positions[k] as number;
      const y = strip.positions[k + 1] as number;
      const z = strip.positions[k + 2] as number;
      if (!(Math.abs(y - ground(x, z) - 0.004) < 1e-5)) bad++;
    }
    expect(bad).toBe(0);
  });
  it('runs along angleDeg, clockwise from east (toward +z, the south), with the letters\' top toward the north', () => {
    const p = strip.positions;
    const last = 40 * 3; // the end of the top row
    const dx = (p[last] as number) - (p[0] as number);
    const dz = (p[last + 2] as number) - (p[2] as number);
    expect(Math.atan2(dz, dx) * (180 / Math.PI)).toBeCloseTo(30, 4);
    expect(Math.hypot(dx, dz)).toBeCloseTo(2, 4);
    expect(stripAxes(0).up).toEqual([0, -1]);
    expect(strip.uvs[1]).toBe(1); // the first row is the top of the letters
  });
  it('takes about one segment per ground cell', () => {
    expect(stripSegments(2, 0.3, 0.1)).toEqual({ cols: 20, rows: 3 });
    expect(stripSegments(0.1, 0.05, 0.1)).toEqual({ cols: 4, rows: 2 });
  });
});

describe('meshHeightM', () => {
  // 5 x 3 grid, step 2: mesh vertices at columns 0, 2, 4 and rows 0, 2; heights = column index x 10.
  const w = 5;
  const h = 3;
  const heights = new Float32Array(w * h).map((_, k) => (k % w) * 10);
  it('interpolates between the mesh\'s own vertices', () => {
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
      { name: 'Central Hillside', count: 0, average: 'no readings' },
      { name: 'Lakeside', count: 2, average: '41.0°' },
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
  it('maps a strip\'s corners to its rectangle', () => {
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
  it('falls back to the nearest station with a direction within 5 km, then the model grid, then none', () => {
    const hoods = [hoodAround(1, 'Downtown', DT.lon, DT.lat, 10)];
    const near = windByNeighborhood(hoods, [windAt('F', HILL.lon, HILL.lat + 0.01, 9, 90), windAt('N', HILL.lon, HILL.lat, 3, 200, 5), windAt('C', DT.lon + 0.01, DT.lat, 7, null)], GRID);
    expect(near.get(1)).toEqual({ speedMs: 3, fromDeg: 200, gustMs: 5 });
    const far = [windAt('Z', DT.lon + 0.2, DT.lat + 0.2, 3, 90)];
    expect(windByNeighborhood(hoods, far, GRID).has(1)).toBe(false);
    const model = {
      cols: 2, rows: 1, lats: [DT.lat], lons: [DT.lon - 0.3, DT.lon + 0.001],
      wind: { speedMs: [1, 8], fromDeg: [0, 270], gustMs: [null, 12] },
    };
    expect(windByNeighborhood(hoods, far, GRID, model).get(1)).toEqual({ speedMs: 8, fromDeg: 270, gustMs: 12 });
  });
});

describe('paintOverlay without strokes', () => {
  function fakeTarget(): { target: Parameters<typeof paintOverlay>[0]; calls: string[]; fills: unknown[] } {
    const calls: string[] = [];
    const fills: unknown[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (o, k) => (k in o ? o[k as string] : (...a: unknown[]) => { calls.push(String(k)); if (k === 'fill') fills.push(o.fillStyle); return a.length < 0 ? null : undefined; }),
      set: (o, k, v) => { o[k as string] = v; return true; },
    });
    const target = { canvas: { width: 100, height: 100 }, ctx, texture: { needsUpdate: false }, scale: 2 } as unknown as Parameters<typeof paintOverlay>[0];
    return { target, calls, fills };
  }
  it('fills every neighborhood once and draws no outline', () => {
    const hoods = [hoodAround(1, 'A', DT.lon, DT.lat), hoodAround(2, 'B', HILL.lon, HILL.lat)];
    const { target, calls, fills } = fakeTarget();
    paintOverlay(target, hoods, [{ id: 1, fill: [200, 10, 10] }, { id: 2, fill: null }]);
    expect(calls.filter((c) => c === 'stroke' || c === 'strokeRect').length).toBe(0);
    expect(fills.length).toBe(2);
    expect(fills[0]).toBe(`rgba(200, 10, 10, ${FILL_ALPHA})`);
  });
  it('keeps the no-data look faint: well under a fill', () => {
    expect(NO_DATA_ALPHA).toBeLessThan(FILL_ALPHA * 0.5);
    expect(NO_DATA_ALPHA).toBeGreaterThan(0);
  });
});
