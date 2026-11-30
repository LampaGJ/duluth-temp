/** Types for scripts/lib/inputs-manifest.mjs, so the unit tests and the typed callers can import it. */
import type { z } from 'zod';

export interface Box {
  west: number;
  east: number;
  south: number;
  north: number;
}

export interface FileEntry {
  file: string;
  description: string;
  url?: string;
  server?: string;
  query?: string;
  box?: Box;
  databaseSnapshot?: string;
  capturedOn?: string;
  bytes: number;
  sha256: string;
  features: number;
  credit: string;
  licence: string;
}

export interface FilesManifest {
  format: 'duluth-lines-inputs' | 'duluth-areas-inputs';
  version: 1;
  capturedOn: string;
  box: Box;
  userAgent: string;
  files: FileEntry[];
}

export interface NeighborhoodsManifest {
  format: 'duluth-neighborhoods-inputs';
  version: 1;
  url: string;
  capturedOn: string;
  file: string;
  bytes: number;
  sha256: string;
  features: number;
  credit: string;
  licence: string;
  userAgent: string;
}

export interface BuildingsManifest {
  format: 'duluth-buildings-inputs';
  version: 1;
  source: string;
  release: string;
  box: Box;
  sql: string;
  duckdbVersion: string;
  capturedOn: string;
  file: string;
  committed: boolean;
  rows: number;
  bytes: number;
  sha256: string;
  credit: string;
  licence: string;
}

export interface AirportsManifest {
  format: 'duluth-airports-inputs';
  version: 1;
  capturedOn: string;
  box: Box;
  buildingsBox: Box;
  userAgent: string;
  server: string;
  query: string;
  keptTags: string[];
  answer: { bytes: number; sha256: string; committed: boolean };
  file: string;
  bytes: number;
  sha256: string;
  ways: number;
  counts: Record<string, number>;
  credit: string;
  licence: string;
}

export type InputsManifest = FilesManifest | NeighborhoodsManifest | BuildingsManifest | AirportsManifest;

export interface CanopyGridEntry {
  name: 'canopy-inner' | 'canopy-outer';
  file: 'canopy-inner.png' | 'canopy-outer.png';
  elevationGrid: { zoom: number; originPx: { x: number; y: number }; width: number; height: number };
  elevationSha256: string;
  bboxSR: 3857;
  bbox: { xmin: number; ymin: number; xmax: number; ymax: number };
  cellMercatorM: number;
  eptResolutionM: number;
  chunkCells: number;
  chunks: { planned: number; read: number; withLidar: number };
  scope: string;
  landCells: number;
  answeredLandCells: number;
  lidarAnswerShareOfLand: number;
  meanLandCover: number;
  meanCanopyHeightM: number;
  bytes: number;
  sha256: string;
}

/** Only the parts the bakes read are spelled out; the schema in the .mjs checks every field. */
export interface CanopyInputs {
  capturedOn: string;
  grids: CanopyGridEntry[];
  [key: string]: unknown;
}

export const InputsManifestSchema: z.ZodType<InputsManifest>;
export const CanopyInputsSchema: z.ZodType<CanopyInputs>;

export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-lines-inputs' | 'duluth-areas-inputs'): FilesManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-neighborhoods-inputs'): NeighborhoodsManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-buildings-inputs'): BuildingsManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-airports-inputs'): AirportsManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: string): InputsManifest;
export function serialiseInputsManifest(value: unknown, what: string): string;
export function parseCanopyInputs(text: string, what: string): CanopyInputs;
export function serialiseCanopyInputs(value: unknown, what: string): string;
