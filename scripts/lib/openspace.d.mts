/** Types for scripts/lib/openspace.mjs, so the unit tests and the typed callers can import it. */

export type Point = [number, number];
export type RowClass = 'street' | 'alley' | 'pedestrian' | 'easement' | 'other' | 'unspecified';
export type LaneClass = 'street' | 'alley' | 'pedestrian';
export type Verdict = 'paper' | 'built' | 'partly-built' | 'strip' | 'vacated' | 'sliver' | 'excluded';

export interface PaperLaneOptions {
  tolM: number;
  minAreaM2: number;
  minWidthM: number;
  vacatedShare: number;
  builtShare: number;
  stepM: number;
  cellM: number;
  edgeReachM: number;
  edgeReachStreetM: number;
  edgeShare: number;
  includeUnspecified: boolean;
}
export const PAPER_LANE_DEFAULTS: Readonly<PaperLaneOptions>;

export function classifyRowType(text: string | null | undefined): RowClass;

export interface PolygonMetrics {
  areaM2: number;
  perimeterM: number;
  lengthM: number;
  widthM: number;
  sliverWidthM: number;
  axis: [Point, Point];
}
export function polygonMetrics(rings: Point[][]): PolygonMetrics;

export interface SegmentIndex {
  count: number;
  seg(id: number): [number, number, number, number];
  near(x0: number, y0: number, x1: number, y1: number): number[];
}
export function makeSegmentIndex(lines: Point[][], cellM: number): SegmentIndex;
export function builtLengthWithin(rings: Point[][], index: SegmentIndex, tolM: number, stepM: number): number;
export function roadAlongShare(axis: [Point, Point], index: SegmentIndex, reachM: number, stepM: number): number;

export interface RowPart {
  id: number;
  class: RowClass;
  fileNum: string | null;
  /** The county's ROAD_JURIS: "City", "County", "Township", "State", "Federal", "Private"; absent or null when it records none. */
  juris?: string | null;
  rings: Point[][];
}

export interface PaperLane {
  id: number;
  class: LaneClass;
  fileNum: string | null;
  rings: Point[][];
  lengthM: number;
  widthM: number;
  areaM2: number;
  axis: [Point, Point];
  builtM: number;
}

export interface PaperLaneCounts {
  rows: number;
  excluded: number;
  excludedByClass: Record<string, number>;
  sliver: number;
  vacated: number;
  built: number;
  partlyBuilt: number;
  strip: number;
  touching: number;
  paper: number;
  paperByClass: Record<string, number>;
}

export function findPaperLanes(
  rows: readonly RowPart[],
  centrelines: readonly Point[][],
  vacated: readonly Point[][][],
  options?: Partial<PaperLaneOptions>,
): { lanes: PaperLane[]; verdicts: Map<number, Verdict>; counts: PaperLaneCounts };
