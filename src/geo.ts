/**
 * Map projection and small geodesy helpers. Pure functions, no DOM.
 *
 * World units are kilometres. `x` is east, `z` is south, `y` is up. The origin
 * is the centre of the baked terrain crop.
 */

const TILE_SIZE = 256;
const EQUATOR_KM = 40075.016686;
const EARTH_RADIUS_KM = 6371.0088;

export interface LonLat {
  lon: number;
  lat: number;
}

/** Global Web-Mercator pixel (fractional) of a point at a zoom level. */
export function lonLatToGlobalPx(lon: number, lat: number, zoom: number): { x: number; y: number } {
  const n = TILE_SIZE * 2 ** zoom;
  const phi = (lat * Math.PI) / 180;
  const x = ((lon + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n;
  return { x, y };
}

/** Inverse of {@link lonLatToGlobalPx}. */
export function globalPxToLonLat(x: number, y: number, zoom: number): LonLat {
  const n = TILE_SIZE * 2 ** zoom;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return { lon, lat };
}

/** The part of `public/terrain/duluth.json` the projection needs. */
export interface TerrainMeta {
  zoom: number;
  /** Global pixel of the crop's north-west corner. */
  originPx: { x: number; y: number };
  width: number;
  height: number;
  bounds: { west: number; east: number; south: number; north: number };
  waterLevelM: number | null;
}

export interface TerrainFrame {
  meta: TerrainMeta;
  /** Kilometres per pixel at the crop's centre latitude. */
  kmPerPx: number;
  widthKm: number;
  depthKm: number;
  lonLatToWorld(lon: number, lat: number): { x: number; z: number };
  worldToLonLat(x: number, z: number): LonLat;
  /** World position of the centre of grid sample (col, row). */
  sampleToWorld(col: number, row: number): { x: number; z: number };
  /** Terrain height in metres, bilinear; null outside the crop or without a height grid. */
  elevationAt(lon: number, lat: number): number | null;
  /** True when the point is inside the baked crop. */
  contains(lon: number, lat: number): boolean;
}

/**
 * Build the projection for a baked terrain. `heights` (metres, row-major, row 0
 * is the north edge) is optional; without it `elevationAt` returns null.
 *
 * Sample (col, row) is the height at the pixel centre, global pixel
 * (originPx.x + col + 0.5, originPx.y + row + 0.5).
 */
export function createTerrainFrame(meta: TerrainMeta, heights?: Float32Array): TerrainFrame {
  const { zoom, width, height } = meta;
  const cx = meta.originPx.x + width / 2;
  const cy = meta.originPx.y + height / 2;
  const centreLat = globalPxToLonLat(cx, cy, zoom).lat;
  const kmPerPx = (EQUATOR_KM * Math.cos((centreLat * Math.PI) / 180)) / (TILE_SIZE * 2 ** zoom);

  const lonLatToWorld = (lon: number, lat: number) => {
    const p = lonLatToGlobalPx(lon, lat, zoom);
    return { x: (p.x - cx) * kmPerPx, z: (p.y - cy) * kmPerPx };
  };
  const worldToLonLat = (x: number, z: number): LonLat => globalPxToLonLat(cx + x / kmPerPx, cy + z / kmPerPx, zoom);
  const sampleToWorld = (col: number, row: number) => ({
    x: (meta.originPx.x + col + 0.5 - cx) * kmPerPx,
    z: (meta.originPx.y + row + 0.5 - cy) * kmPerPx,
  });

  const localPx = (lon: number, lat: number) => {
    const p = lonLatToGlobalPx(lon, lat, zoom);
    return { u: p.x - meta.originPx.x, v: p.y - meta.originPx.y };
  };
  const contains = (lon: number, lat: number) => {
    const { u, v } = localPx(lon, lat);
    return u >= 0 && u <= width && v >= 0 && v <= height;
  };
  const elevationAt = (lon: number, lat: number): number | null => {
    if (!heights || !contains(lon, lat)) return null;
    const { u, v } = localPx(lon, lat);
    const fi = Math.min(Math.max(u - 0.5, 0), width - 1);
    const fj = Math.min(Math.max(v - 0.5, 0), height - 1);
    const i0 = Math.floor(fi);
    const j0 = Math.floor(fj);
    const i1 = Math.min(i0 + 1, width - 1);
    const j1 = Math.min(j0 + 1, height - 1);
    const tx = fi - i0;
    const ty = fj - j0;
    const h = (i: number, j: number) => heights[j * width + i] ?? 0;
    const top = h(i0, j0) * (1 - tx) + h(i1, j0) * tx;
    const bottom = h(i0, j1) * (1 - tx) + h(i1, j1) * tx;
    return top * (1 - ty) + bottom * ty;
  };

  return {
    meta,
    kmPerPx,
    widthKm: width * kmPerPx,
    depthKm: height * kmPerPx,
    lonLatToWorld,
    worldToLonLat,
    sampleToWorld,
    elevationAt,
    contains,
  };
}

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in kilometres. */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial compass bearing from point 1 to point 2, degrees clockwise from north, in [0, 360). */
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return (deg + 360) % 360;
}

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'] as const;

/** 16-point compass name for a bearing in degrees. */
export function compassPoint(deg: number): string {
  const i = Math.round((((deg % 360) + 360) % 360) / 22.5) % 16;
  return POINTS[i] ?? 'N';
}
