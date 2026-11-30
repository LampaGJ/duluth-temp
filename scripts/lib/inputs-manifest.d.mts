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
  format: 'duluth-lines-inputs' | 'duluth-areas-inputs' | 'duluth-ways-inputs';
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

export interface ParcelsManifest {
  format: 'duluth-parcels-inputs';
  version: 1;
  source: string;
  url: string;
  box: Box;
  query: string[];
  outFields: string[];
  pageSize: number;
  userAgent: string;
  capturedOn: string;
  file: string;
  committed: boolean;
  rows: number;
  bytes: number;
  sha256: string;
  credit: string;
  licence: string;
}

export interface RentalLicencesManifest {
  format: 'duluth-rental-licences-inputs';
  version: 1;
  source: string;
  baseUrl: string;
  provenance: 'capture' | 'pinned-existing';
  request: string;
  userAgent: string;
  capturedOn: string;
  file: string;
  committed: boolean;
  totalFound?: number;
  rows: number;
  uniqueCaseIds: number;
  bytes: number;
  sha256: string;
  credit: string;
  licence: string;
}

export interface CityRecordsManifest {
  format: 'duluth-inspections-inputs' | 'duluth-demolition-permits-inputs';
  version: 1;
  source: string;
  baseUrl: string;
  provenance: 'capture' | 'pinned-existing';
  request: string;
  keywords: string[];
  userAgent: string;
  capturedOn: string;
  file: string;
  committed: boolean;
  rows: number;
  uniqueCaseIds: number;
  types: Record<string, number>;
  bytes: number;
  sha256: string;
  credit: string;
  licence: string;
}

export interface TaxForfeitManifest {
  format: 'duluth-tax-forfeit-inputs';
  version: 1;
  source: string;
  url: string;
  queries: string[];
  outFields: string[];
  pageSize: number;
  userAgent: string;
  capturedOn: string;
  file: string;
  committed: boolean;
  forfeited: number;
  taxMarked: number;
  bytes: number;
  sha256: string;
  credit: string;
  licence: string;
}

export interface LiquorLicencesManifest {
  format: 'duluth-liquor-licences-inputs';
  version: 1;
  source: string;
  baseUrl: string;
  userAgent: string;
  capturedOn: string;
  file: string;
  committed: boolean;
  matter: { id: number; file: string; date: string };
  workbook: { url: string; bytes: number; sha256: string };
  licences: number;
  matters: number;
  mattersSince: string;
  bytes: number;
  sha256: string;
  credit: string;
  licence: string;
}

export interface PlacesManifest {
  format: 'duluth-places-inputs';
  version: 1;
  source: string;
  server: string;
  query: string;
  box: Box;
  databaseSnapshot?: string;
  userAgent: string;
  capturedOn: string;
  file: string;
  committed: boolean;
  places: number;
  ways: number;
  bytes: number;
  sha256: string;
  credit: string;
  licence: string;
}

export type InputsManifest =
  | FilesManifest
  | NeighborhoodsManifest
  | BuildingsManifest
  | AirportsManifest
  | ParcelsManifest
  | RentalLicencesManifest
  | CityRecordsManifest
  | TaxForfeitManifest
  | LiquorLicencesManifest
  | PlacesManifest
  | UpdaterManifest
  | TileStoreManifest;

/** The pin of a source that is a store of many files, the terrain tiles (scripts/lib/terrain-tiles.mjs). */
export interface TileStoreManifest {
  format: 'duluth-tile-store-inputs';
  version: 1;
  source: string;
  planSha256: string;
  requestsSha256: string;
  capturedOn: string;
  store: string;
  urlTemplate: string;
  tileSize: number;
  tiles: { z: number; x: number; y: number; bytes: number; sha256: string }[];
  bytes: number;
  sha256: string;
  code: { planner: string; schema: string | null; assembler: string };
  credit: string;
}

/** The pin of a source the data updater's fetch engine fetched (scripts/lib/update/assemble.mjs). */
export interface UpdaterManifest {
  format: 'duluth-updater-inputs';
  version: 1;
  source: string;
  planSha256: string;
  requestsSha256: string;
  capturedOn: string;
  file: string;
  batches: number;
  records: number;
  bytes: number;
  sha256: string;
  code: { planner: string; schema: string | null; assembler: string };
  credit: string;
}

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

export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-lines-inputs' | 'duluth-areas-inputs' | 'duluth-ways-inputs'): FilesManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-neighborhoods-inputs'): NeighborhoodsManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-buildings-inputs'): BuildingsManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-airports-inputs'): AirportsManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-parcels-inputs'): ParcelsManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-rental-licences-inputs'): RentalLicencesManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-inspections-inputs' | 'duluth-demolition-permits-inputs'): CityRecordsManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-tax-forfeit-inputs'): TaxForfeitManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-liquor-licences-inputs'): LiquorLicencesManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-places-inputs'): PlacesManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-updater-inputs'): UpdaterManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: 'duluth-tile-store-inputs'): TileStoreManifest;
export function parseInputsManifest(text: string, what: string, expectedFormat: string): InputsManifest;
export function serialiseInputsManifest(value: unknown, what: string): string;
export function parseCanopyInputs(text: string, what: string): CanopyInputs;
export function serialiseCanopyInputs(value: unknown, what: string): string;
