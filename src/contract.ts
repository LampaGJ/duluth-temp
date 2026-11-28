/**
 * The one shared contract between the data layer (`src/data/`) and the map
 * (`src/scene/`, `src/ui/`). The data layer produces these shapes; the map only
 * consumes them. Neither side reaches into the other's files.
 *
 * Temperatures are always degrees Celsius here. Times are always ISO-8601 UTC
 * strings. Coordinates are WGS84 decimal degrees. Unit conversion and local
 * time formatting happen at display time only.
 */

/** The map area: greater Duluth, MN and Superior, WI. WGS84 degrees. */
export const MAP_BOUNDS = {
  west: -92.45,
  east: -91.85,
  south: 46.6,
  north: 46.95,
} as const;

export type Bounds = { west: number; east: number; south: number; north: number };

/** A live feed this site reads. */
export type SourceId = 'nws' | 'iem' | 'ambient' | 'coops' | 'usgs';

/** What the thermometer measures. */
export type ReadingKind = 'air' | 'water' | 'pavement';

/**
 * Who runs the sensor. `government` is an agency network (airport ASOS, MnDOT
 * road sensors, NOAA gauges, USGS). `citizen` is a privately owned station
 * (CWOP/APRS, Ambient Weather Network). `research` is a university or reserve.
 */
export type Operator = 'government' | 'citizen' | 'research';

/** One temperature measurement from one sensor at one time, as one source reports it. */
export interface Reading {
  /** `${source}:${stationId}:${kind}` — unique within a snapshot. */
  id: string;
  source: SourceId;
  /** The network inside the source, e.g. `ASOS`, `MN_RWIS`, `APRSWXNET`, `Ambient Weather Network`. */
  network: string;
  /** The station id exactly as the source spells it. */
  stationId: string;
  /** Cross-source key: two readings with the same key come from the same physical station. */
  stationKey: string;
  name: string;
  lat: number;
  lon: number;
  /** Elevation the source reports for the station, metres above sea level; null when absent or nonsense. */
  stationElevM: number | null;
  kind: ReadingKind;
  operator: Operator;
  tempC: number;
  /** When the sensor took the reading. ISO-8601 UTC. */
  observedAt: string;
  /** A page a person can open to check this reading at its source. */
  sourceUrl: string;
}

/** Why a station's reading was left out or marked. Counts are per source, so a zero is always explained. */
export interface SourceCounts {
  /** Stations this source lists inside MAP_BOUNDS. */
  stationsInArea: number;
  /** Stations that answered but carried no temperature value. */
  withoutTemperature: number;
  /** Stations whose request failed or returned no observation at all. */
  unreachable: number;
  /** Readings older than EXPIRED_AFTER_MIN; left out of `readings`. */
  expired: number;
}

/** The outcome of reading one source once. A failed source is reported, never silently empty. */
export interface SourceReport {
  source: SourceId;
  /** Human name, e.g. `National Weather Service`. */
  label: string;
  /** The source's own public page. */
  homepage: string;
  status: 'ok' | 'error';
  /** The failure in one sentence when status is `error`, else null. */
  error: string | null;
  fetchedAt: string;
  counts: SourceCounts;
  readings: Reading[];
}

/** One physical station on the map, with every reading any source holds for it. */
export interface Station {
  /** Same value as `Reading.stationKey`. */
  key: string;
  name: string;
  lat: number;
  lon: number;
  stationElevM: number | null;
  operator: Operator;
  /** Every reading for this station, freshest first. Never deduplicated away. */
  readings: Reading[];
  /** The reading the pin shows: the freshest air reading, else the freshest water reading. */
  headline: Reading;
  /** Headline is older than STALE_AFTER_MIN. */
  stale: boolean;
  /**
   * Headline air temperature differs from the median of its nearest fresh
   * neighbours by more than SUSPECT_DELTA_C. The station still shows; it is
   * marked and left out of the colour scale and the low/high summary.
   */
  suspect: boolean;
}

export interface SnapshotSummary {
  /** Stations with a fresh, non-suspect air headline. */
  freshAirStations: number;
  /** Lowest and highest fresh, non-suspect air temperature; null when there is none. */
  minAirC: number | null;
  maxAirC: number | null;
  minAirStationKey: string | null;
  maxAirStationKey: string | null;
}

/** Everything the map needs for one refresh. */
export interface Snapshot {
  generatedAt: string;
  sources: SourceReport[];
  stations: Station[];
  summary: SnapshotSummary;
}

/**
 * A gridded model estimate of air temperature over the map area. This is a
 * weather model's output, not a measurement, and the UI must say so.
 * `tempC[row * cols + col]`; row 0 is the southern edge, col 0 the western edge.
 */
export interface ModelField {
  provider: string;
  homepage: string;
  fetchedAt: string;
  /** The model time the values are valid for. ISO-8601 UTC. */
  validAt: string;
  cols: number;
  rows: number;
  /** Latitude of each row, south to north. Length `rows`. */
  lats: number[];
  /** Longitude of each column, west to east. Length `cols`. */
  lons: number[];
  tempC: number[];
}

/** A model estimate for one clicked point. Not a measurement. */
export interface PointEstimate {
  provider: string;
  homepage: string;
  /** The point that was asked for. */
  lat: number;
  lon: number;
  tempC: number;
  validAt: string;
  /** The elevation the model used for this point, metres. */
  modelElevM: number | null;
}

/** A headline older than this is drawn dimmed and labelled stale. */
export const STALE_AFTER_MIN = 90;
/** A reading older than this is left out and counted as expired. */
export const EXPIRED_AFTER_MIN = 24 * 60;
/** Neighbour check: how far a reading may sit from its neighbours' median. */
export const SUSPECT_DELTA_C = 10;
/** Neighbour check: how many nearest fresh stations form the comparison group. */
export const SUSPECT_NEIGHBOURS = 5;
/** Neighbour check: neighbours farther than this are ignored. */
export const SUSPECT_RADIUS_KM = 10;

/**
 * The data layer's public surface (`src/data/index.ts` exports exactly these).
 * `loadSnapshot` never rejects: a failed source becomes a SourceReport with
 * status `error`. The other two reject with an Error on failure.
 */
export interface DataApi {
  loadSnapshot(now?: Date): Promise<Snapshot>;
  loadModelField(): Promise<ModelField>;
  loadPointEstimate(lat: number, lon: number): Promise<PointEstimate>;
}
