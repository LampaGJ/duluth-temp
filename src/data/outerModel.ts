// Open-Meteo over the outer box: the forecast model's temperature on a coarse grid, the background of the continuous
// temperature field (src/scene/tempField.ts). One request; a separate, slower timer than the inner model grid.
import { OUTER_BOUNDS, type OuterModelField } from '../contract';
import { describeError, fetchJson } from './http';
import { LIVE_CONFIG } from './liveConfig.generated';
import { OpenMeteoOuterGridSchema, OUTER_GRID_POINTS } from './schemas';
import { cleanElevation, toIsoUtc } from './util';

export { OUTER_GRID_POINTS };
// The grid size and the address limit are read from the generated module compiled from the source registry (scripts/lib/update/registry-live.mjs).
export const OUTER_GRID_COLS = LIVE_CONFIG.openMeteo.outerGrid.cols;
export const OUTER_GRID_ROWS = LIVE_CONFIG.openMeteo.outerGrid.rows;
/**
 * The longest request URL sent. Open-Meteo answered a 7,948-character URL and refused a 9,148-character one with HTTP 414
 * and no cross-origin header, which the page would see as a plain network error; this keeps a wide margin.
 */
export const OUTER_URL_LIMIT = LIVE_CONFIG.openMeteo.outerUrlLimit;

const PROVIDER = 'Open-Meteo';
const HOMEPAGE = 'https://open-meteo.com/';
const ENDPOINT = 'https://api.open-meteo.com/v1/forecast';

/** Two decimals (about 1 km): a shorter URL, and finer than the grid spacing. */
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The outer grid: `lats` south to north and `lons` west to east with the edges on OUTER_BOUNDS, and the request points in
 * row-major order (row 0 south, col 0 west). The box is about 137 km square, so 17 x 17 points sit about 8.5 km apart.
 */
export function outerGrid(): { lats: number[]; lons: number[]; requestLats: number[]; requestLons: number[] } {
  const { west, east, south, north } = OUTER_BOUNDS;
  const lats = Array.from({ length: OUTER_GRID_ROWS }, (_, r) =>
    r === OUTER_GRID_ROWS - 1 ? north : round2(south + (r * (north - south)) / (OUTER_GRID_ROWS - 1)),
  );
  const lons = Array.from({ length: OUTER_GRID_COLS }, (_, c) =>
    c === OUTER_GRID_COLS - 1 ? east : round2(west + (c * (east - west)) / (OUTER_GRID_COLS - 1)),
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

/** The one request: 2 m temperature only. Throws if the URL would pass OUTER_URL_LIMIT. */
export function outerFieldUrl(): string {
  const { requestLats, requestLons } = outerGrid();
  const url = `${ENDPOINT}?latitude=${requestLats.join(',')}&longitude=${requestLons.join(',')}&current=temperature_2m`;
  if (url.length >= OUTER_URL_LIMIT) throw new Error(`The outer model request would be ${url.length} characters long.`);
  return url;
}

/** Turn the response into an OuterModelField. Throws when it is not exactly the outer grid at one time. */
export function parseOuterField(json: unknown, now: Date): OuterModelField {
  const points = OpenMeteoOuterGridSchema.parse(json);
  const time = points[0]!.current.time;
  if (points.some((p) => p.current.time !== time)) throw new Error('The outer model grid points are not all valid for the same time.');
  const { lats, lons } = outerGrid();
  return {
    provider: PROVIDER,
    homepage: HOMEPAGE,
    fetchedAt: now.toISOString(),
    validAt: toIsoUtc(`${time}:00Z`),
    cols: OUTER_GRID_COLS,
    rows: OUTER_GRID_ROWS,
    lats,
    lons,
    tempC: points.map((p) => p.current.temperature_2m),
    elevM: points.map((p) => cleanElevation(p.elevation)),
  };
}

/** Fetch the outer model grid. Rejects with an Error on any failure. */
export async function loadOuterField(): Promise<OuterModelField> {
  const now = new Date();
  try {
    return parseOuterField(await fetchJson(outerFieldUrl()), now);
  } catch (e) {
    throw new Error(describeError(e));
  }
}
