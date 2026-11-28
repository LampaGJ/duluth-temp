import { describe, expect, it } from 'vitest';
import {
  bearingDeg,
  compassPoint,
  createTerrainFrame,
  globalPxToLonLat,
  haversineKm,
  lonLatToGlobalPx,
  type TerrainMeta,
} from '../src/geo';

const CITY_HALL = { lat: 46.7867, lon: -92.1005 };

/** A small synthetic terrain at zoom 11 around Duluth: 5 x 4 pixels. */
function smallMeta(): TerrainMeta {
  const zoom = 11;
  const x0 = 127900;
  const y0 = 184700;
  const nw = globalPxToLonLat(x0, y0, zoom);
  const se = globalPxToLonLat(x0 + 5, y0 + 4, zoom);
  return {
    zoom,
    originPx: { x: x0, y: y0 },
    width: 5,
    height: 4,
    bounds: { west: nw.lon, east: se.lon, south: se.lat, north: nw.lat },
    waterLevelM: null,
  };
}

describe('Web-Mercator pixels', () => {
  it('round-trips lon/lat through global pixels at several zooms', () => {
    for (const zoom of [8, 11, 12, 14]) {
      const px = lonLatToGlobalPx(CITY_HALL.lon, CITY_HALL.lat, zoom);
      const back = globalPxToLonLat(px.x, px.y, zoom);
      expect(back.lon).toBeCloseTo(CITY_HALL.lon, 9);
      expect(back.lat).toBeCloseTo(CITY_HALL.lat, 9);
    }
  });

  it('puts lon -180 at pixel 0 and lon 0 at the world centre', () => {
    expect(lonLatToGlobalPx(-180, 0, 3).x).toBeCloseTo(0, 6);
    expect(lonLatToGlobalPx(0, 0, 3).x).toBeCloseTo(1024, 6);
    expect(lonLatToGlobalPx(0, 0, 3).y).toBeCloseTo(1024, 6);
  });

  it('matches the known Mercator tile for Duluth at zoom 11 (tile 500/722 covers it)', () => {
    const px = lonLatToGlobalPx(CITY_HALL.lon, CITY_HALL.lat, 11);
    expect(Math.floor(px.x / 256)).toBe(500);
    expect(Math.floor(px.y / 256)).toBe(722);
  });
});

describe('TerrainFrame', () => {
  const frame = createTerrainFrame(smallMeta());

  it('round-trips lon/lat through world coordinates', () => {
    const w = frame.lonLatToWorld(CITY_HALL.lon, CITY_HALL.lat);
    const back = frame.worldToLonLat(w.x, w.z);
    expect(back.lon).toBeCloseTo(CITY_HALL.lon, 9);
    expect(back.lat).toBeCloseTo(CITY_HALL.lat, 9);
  });

  it('puts the crop centre at the world origin', () => {
    const m = smallMeta();
    const c = globalPxToLonLat(m.originPx.x + m.width / 2, m.originPx.y + m.height / 2, m.zoom);
    const w = frame.lonLatToWorld(c.lon, c.lat);
    expect(w.x).toBeCloseTo(0, 9);
    expect(w.z).toBeCloseTo(0, 9);
  });

  it('puts east at +x and north at -z', () => {
    const a = frame.lonLatToWorld(CITY_HALL.lon, CITY_HALL.lat);
    const east = frame.lonLatToWorld(CITY_HALL.lon + 0.01, CITY_HALL.lat);
    const north = frame.lonLatToWorld(CITY_HALL.lon, CITY_HALL.lat + 0.01);
    expect(east.x).toBeGreaterThan(a.x);
    expect(north.z).toBeLessThan(a.z);
  });

  it('places two points 1 km apart about 1 world unit apart (km units)', () => {
    // 1 km east at this latitude
    const dLon = 1 / (111.32 * Math.cos((CITY_HALL.lat * Math.PI) / 180));
    const a = frame.lonLatToWorld(CITY_HALL.lon, CITY_HALL.lat);
    const b = frame.lonLatToWorld(CITY_HALL.lon + dLon, CITY_HALL.lat);
    const world = Math.hypot(b.x - a.x, b.z - a.z);
    const real = haversineKm(CITY_HALL.lat, CITY_HALL.lon, CITY_HALL.lat, CITY_HALL.lon + dLon);
    expect(Math.abs(world - real) / real).toBeLessThan(0.01);
    expect(Math.abs(world - 1)).toBeLessThan(0.01);
  });

  it('has the expected km per pixel at zoom 11 near 46.8 N', () => {
    // 40075.016686 * cos(46.8 deg) / (256 * 2048) is about 0.0523 km
    expect(frame.kmPerPx).toBeGreaterThan(0.052);
    expect(frame.kmPerPx).toBeLessThan(0.0527);
  });

  it('contains points inside the crop and rejects points outside', () => {
    const m = smallMeta();
    const mid = globalPxToLonLat(m.originPx.x + 2.5, m.originPx.y + 2, m.zoom);
    expect(frame.contains(mid.lon, mid.lat)).toBe(true);
    expect(frame.contains(mid.lon - 1, mid.lat)).toBe(false);
    expect(frame.contains(mid.lon, mid.lat + 1)).toBe(false);
  });

  it('contains Duluth city hall inside the real baked bounds', () => {
    const real = createTerrainFrame({
      zoom: 11,
      originPx: { x: 127503, y: 184512 },
      width: 875,
      height: 745,
      bounds: { west: -92.45063781738281, east: -91.84982299804688, south: 46.59992125316104, north: 46.950262242185616 },
      waterLevelM: 183.5,
    });
    expect(real.contains(CITY_HALL.lon, CITY_HALL.lat)).toBe(true);
    const w = real.lonLatToWorld(CITY_HALL.lon, CITY_HALL.lat);
    expect(Math.abs(w.x)).toBeLessThan(real.widthKm / 2);
    expect(Math.abs(w.z)).toBeLessThan(real.depthKm / 2);
  });
});

describe('elevationAt', () => {
  // 5 x 4 grid, value = 100 + 10 * col + 1 * row  (a plane, so bilinear is exact)
  const heights = new Float32Array(5 * 4);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 5; i++) heights[j * 5 + i] = 100 + 10 * i + j;
  const meta = smallMeta();
  const frame = createTerrainFrame(meta, heights);
  const at = (i: number, j: number) => {
    // pixel centre of sample (i, j) is at global px origin + index + 0.5
    const p = globalPxToLonLat(meta.originPx.x + i + 0.5, meta.originPx.y + j + 0.5, meta.zoom);
    return frame.elevationAt(p.lon, p.lat);
  };

  it('returns the sample value at a pixel centre', () => {
    expect(at(0, 0)).toBeCloseTo(100, 3);
    expect(at(3, 2)).toBeCloseTo(132, 3);
    expect(at(4, 3)).toBeCloseTo(143, 3);
  });

  it('interpolates bilinearly between samples', () => {
    const p = globalPxToLonLat(meta.originPx.x + 1.5 + 0.25, meta.originPx.y + 1.5 + 0.5, meta.zoom);
    // i = 1.25, j = 1.5 -> 100 + 12.5 + 1.5
    expect(frame.elevationAt(p.lon, p.lat)).toBeCloseTo(114, 3);
  });

  it('clamps inside the outer half pixel and returns null outside the crop', () => {
    const edge = globalPxToLonLat(meta.originPx.x + 0.1, meta.originPx.y + 0.1, meta.zoom);
    expect(frame.elevationAt(edge.lon, edge.lat)).toBeCloseTo(100, 3);
    expect(frame.elevationAt(meta.bounds.west - 0.5, meta.bounds.south)).toBeNull();
    expect(frame.elevationAt(meta.bounds.west, meta.bounds.north + 0.5)).toBeNull();
  });

  it('returns null when no height grid was supplied', () => {
    const bare = createTerrainFrame(meta);
    expect(bare.elevationAt(CITY_HALL.lon, CITY_HALL.lat)).toBeNull();
  });
});

describe('haversineKm, bearingDeg, compassPoint', () => {
  it('measures one degree of latitude as about 111.2 km', () => {
    expect(haversineKm(46, -92, 47, -92)).toBeCloseTo(111.2, 0);
  });

  it('is zero for the same point and symmetric', () => {
    expect(haversineKm(46.7, -92.1, 46.7, -92.1)).toBe(0);
    expect(haversineKm(46.7, -92.1, 46.9, -92.3)).toBeCloseTo(haversineKm(46.9, -92.3, 46.7, -92.1), 9);
  });

  it('gives cardinal bearings', () => {
    expect(bearingDeg(46, -92, 47, -92)).toBeCloseTo(0, 5);
    expect(bearingDeg(46, -92, 46, -91)).toBeCloseTo(90, 0);
    expect(bearingDeg(47, -92, 46, -92)).toBeCloseTo(180, 5);
    expect(bearingDeg(46, -91, 46, -92)).toBeCloseTo(270, 0);
  });

  it('returns 0..360 only', () => {
    const b = bearingDeg(46.7, -92.1, 46.8, -92.2);
    expect(b).toBeGreaterThanOrEqual(0);
    expect(b).toBeLessThan(360);
  });

  it('names the 16 compass points', () => {
    expect(compassPoint(0)).toBe('N');
    expect(compassPoint(22.5)).toBe('NNE');
    expect(compassPoint(45)).toBe('NE');
    expect(compassPoint(90)).toBe('E');
    expect(compassPoint(135)).toBe('SE');
    expect(compassPoint(180)).toBe('S');
    expect(compassPoint(225)).toBe('SW');
    expect(compassPoint(270)).toBe('W');
    expect(compassPoint(292.5)).toBe('WNW');
    expect(compassPoint(315)).toBe('NW');
    expect(compassPoint(348.74)).toBe('NNW');
    expect(compassPoint(348.76)).toBe('N');
    expect(compassPoint(359.9)).toBe('N');
    expect(compassPoint(-10)).toBe('N');
    expect(compassPoint(-20)).toBe('NNW');
    expect(compassPoint(360)).toBe('N');
  });
});
