// Open-Meteo: a weather MODEL's estimate of air temperature, not a measurement.
// One request fills the grid; a second kind of request answers a clicked point.
import { MAP_BOUNDS, type ModelField, type PointEstimate, type WindGrid } from '../contract';
import { describeError, fetchJson } from './http';
import { LIVE_CONFIG } from './liveConfig.generated';
import { MODEL_GRID_POINTS, OpenMeteoGridSchema, OpenMeteoPointSchema, type OpenMeteoPoint } from './schemas';
import { cleanElevation, toIsoUtc } from './util';
import { cleanWindValues } from './wind';

// The grid size is read from the generated module compiled from the source registry (scripts/lib/update/registry-live.mjs).
export const GRID_COLS = LIVE_CONFIG.openMeteo.modelGrid.cols;
export const GRID_ROWS = LIVE_CONFIG.openMeteo.modelGrid.rows;

const PROVIDER = 'Open-Meteo';
const HOMEPAGE = 'https://open-meteo.com/';
const ENDPOINT = 'https://api.open-meteo.com/v1/forecast';

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

/**
 * The model grid: `lats` (south to north) and `lons` (west to east) with the edges on MAP_BOUNDS,
 * and the 143 request points in row-major order (row 0 is the southern row, col 0 the western column).
 */
export function modelGrid(): { lats: number[]; lons: number[]; requestLats: number[]; requestLons: number[] } {
  const { west, east, south, north } = MAP_BOUNDS;
  const lats = Array.from({ length: GRID_ROWS }, (_, r) =>
    r === GRID_ROWS - 1 ? north : round4(south + (r * (north - south)) / (GRID_ROWS - 1)),
  );
  const lons = Array.from({ length: GRID_COLS }, (_, c) =>
    c === GRID_COLS - 1 ? east : round4(west + (c * (east - west)) / (GRID_COLS - 1)),
  );
  const requestLats: number[] = [];
  const requestLons: number[] = [];
  for (const lat of lats) {
    for (const lon of lons) {
      requestLats.push(lat);
      requestLons.push(lon);
    }
  }
  return { lats, lons, requestLats, requestLons };
}

/**
 * The one request that fills the grid: 2 m temperature and 10 m wind. The wind speed unit is set explicitly
 * (`ms`, metres per second); the service's default is km/h.
 */
export function modelFieldUrl(): string {
  const { requestLats, requestLons } = modelGrid();
  return (
    `${ENDPOINT}?latitude=${requestLats.join(',')}&longitude=${requestLons.join(',')}` +
    '&current=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=ms'
  );
}

/** The request for one clicked point. */
export function pointEstimateUrl(lat: number, lon: number): string {
  return `${ENDPOINT}?latitude=${round4(lat)}&longitude=${round4(lon)}&current=temperature_2m`;
}

/** Open-Meteo times are GMT with no zone suffix, e.g. `2026-11-28T16:15`. */
const modelTimeToIso = (t: string) => toIsoUtc(`${t}:00Z`);

/**
 * The wind grid of the points, in request order, or null when any point has no usable wind (no speed, or a speed
 * outside 0 to 75 m/s). The cell rules are the station rules (see `cleanWindValues`): a calm cell has no
 * direction, 360 is 0, and a gust below the speed is null. One bad cell makes the whole grid null, because a
 * wind field with holes would draw wind socks that disagree with their neighbours for no visible reason.
 */
function windGrid(points: readonly OpenMeteoPoint[]): WindGrid | null {
  const speedMs: number[] = [];
  const fromDeg: (number | null)[] = [];
  const gustMs: (number | null)[] = [];
  for (const p of points) {
    const cell = cleanWindValues(p.current.wind_speed_10m, p.current.wind_direction_10m, p.current.wind_gusts_10m);
    if (cell === null) return null;
    speedMs.push(cell.speedMs);
    fromDeg.push(cell.fromDeg);
    gustMs.push(cell.gustMs);
  }
  return { speedMs, fromDeg, gustMs };
}

/** Turn the 143-point response into a ModelField. Throws when the response is not exactly that. */
export function parseModelField(json: unknown, now: Date): ModelField {
  const points = OpenMeteoGridSchema.parse(json);
  if (points.length !== MODEL_GRID_POINTS) throw new Error('The model grid has the wrong number of points.');
  const time = points[0]!.current.time;
  if (points.some((p) => p.current.time !== time)) {
    throw new Error('The model grid points are not all valid for the same time.');
  }
  const { lats, lons } = modelGrid();
  return {
    provider: PROVIDER,
    homepage: HOMEPAGE,
    fetchedAt: now.toISOString(),
    validAt: modelTimeToIso(time),
    cols: GRID_COLS,
    rows: GRID_ROWS,
    lats,
    lons,
    tempC: points.map((p) => p.current.temperature_2m),
    wind: windGrid(points),
  };
}

/** Turn a single-point response into a PointEstimate for the point that was asked for. */
export function parsePointEstimate(json: unknown, lat: number, lon: number): PointEstimate {
  const p = OpenMeteoPointSchema.parse(json);
  return {
    provider: PROVIDER,
    homepage: HOMEPAGE,
    lat,
    lon,
    tempC: p.current.temperature_2m,
    validAt: modelTimeToIso(p.current.time),
    modelElevM: cleanElevation(p.elevation),
  };
}

/** Fetch the model grid. Rejects with an Error on any failure. */
export async function loadModelField(): Promise<ModelField> {
  const now = new Date();
  try {
    return parseModelField(await fetchJson(modelFieldUrl()), now);
  } catch (e) {
    throw new Error(describeError(e));
  }
}

/** Fetch the model estimate for one point. Rejects with an Error on any failure. */
export async function loadPointEstimate(lat: number, lon: number): Promise<PointEstimate> {
  try {
    return parsePointEstimate(await fetchJson(pointEstimateUrl(lat, lon)), lat, lon);
  } catch (e) {
    throw new Error(describeError(e));
  }
}
