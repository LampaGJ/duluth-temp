/** Types for scripts/lib/terrain-tiles.mjs: the tile maths and the pinned tile store of the terrain bake. */
export const TILE_SIZE: number;
export const TILE_SOURCE_KEY: string;
export const TILE_STORE_DIR: string;
export const TILE_MANIFEST_PATH: string;
export const FETCH_COMMAND: string;

export interface Tile {
  z: number;
  x: number;
  y: number;
}
export interface PixelBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function lonLatToGlobalPx(lon: number, lat: number, z: number): { x: number; y: number };
export function globalPxToLonLat(x: number, y: number, z: number): { lon: number; lat: number };
export function cropBox(bounds: { west: number; east: number; south: number; north: number }, zoom: number): PixelBox;
export function outerCropBox(inner: { x0: number; y0: number; width: number; height: number }, zoom: number, outerZoom: number, radiusWidths: number): PixelBox;
export function tilesFor(crop: { zoom: number; originPx: { x: number; y: number }; width: number; height: number }, tileSize?: number): Tile[];
export function tileLabel(tile: Tile): string;
export function tilePath(tile: Tile, store?: string): string;
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null;
export function storeListing(tiles: readonly (Tile & { bytes: number; sha256: string })[]): string;
export function storeSha256(tiles: readonly (Tile & { bytes: number; sha256: string })[]): string;
export function storeProblem(detail: string): string;
export function readPinnedTiles(wanted: readonly Tile[], io: { readText: (path: string) => string | null; readBytes: (path: string) => Uint8Array | null }): Map<string, Uint8Array>;
