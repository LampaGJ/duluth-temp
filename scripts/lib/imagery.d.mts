/** Types for scripts/lib/imagery.mjs: the request addresses of the NAIP imagery bake. */
export const NAIP_SERVICE: string;
export const INNER_SCALE: number;
export const OUTER_PHOTO_PX: number;
export const DEFAULT_QUALITY: number;

export interface Mercator3857Box {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
}
export interface ElevationGrid {
  zoom: number;
  originPx: { x: number; y: number };
  width: number;
  height: number;
}
export interface ImageryRequest {
  name: 'duluth-photo' | 'duluth-outer-photo';
  width: number;
  height: number;
  bbox: Mercator3857Box;
  url: string;
}

export function cropBbox(meta: ElevationGrid): Mercator3857Box;
export function requestUrl(bbox: Mercator3857Box, width: number, height: number, quality: number): string;
export function imageryRequests(grids: { inner: ElevationGrid; outer: ElevationGrid }, quality?: number): ImageryRequest[];
