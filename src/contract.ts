/**
 * The one shared contract between the data layer (`src/data/`) and the map
 * (`src/scene/`, `src/ui/`). The data layer produces these shapes; the map only
 * consumes them. Neither side reaches into the other's files.
 *
 * Temperatures are always degrees Celsius here. Wind speeds are always metres per
 * second and wind directions are always degrees (see `Wind`). Times are always
 * ISO-8601 UTC strings. Coordinates are WGS84 decimal degrees. Unit conversion and local
 * time formatting happen at display time only.
 */

/** The map area: greater Duluth, MN and Superior, WI. WGS84 degrees. */
export const MAP_BOUNDS = {
  west: -92.45,
  east: -91.85,
  south: 46.6,
  north: 46.95,
} as const;

/**
 * The outer box: the square around the outer disc (about 69 km radius, `public/terrain/duluth-outer.json`). Readings and the
 * outer model grid come from here; the inner MAP_BOUNDS keep every meaning they had (LOW and HIGH, NWS, USGS, CO-OPS).
 */
export const OUTER_BOUNDS = {
  west: -93.05,
  east: -91.25,
  south: 46.15,
  north: 47.39,
} as const;

/**
 * Outside the inner map a station is kept only within this ground distance of the map centre: the outer disc is 68.7 km in
 * radius and fully opaque to 0.9 of it (61.8 km), so a station farther out (a corner of OUTER_BOUNDS) would stand on fading
 * or missing ground.
 */
export const OUTER_DISC = { lat: 46.775, lon: -92.15, radiusKm: 60 } as const;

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

/**
 * One wind observation, already checked (see `checkWind` in `src/data/wind.ts`).
 * Speeds are metres per second. `fromDeg` is the meteorological direction the wind
 * blows FROM, in degrees clockwise from north (0 = from the north, 90 = from the
 * east, 180 = from the south, 270 = from the west), 0 to just under 360. It is null
 * when the wind is calm (speed under 0.3 m/s), or the source gave no usable direction.
 */
export interface Wind {
  /** Sustained speed, m/s, 0 to 75. */
  speedMs: number;
  /** Direction the wind blows FROM, degrees; null when calm, variable or not reported. */
  fromDeg: number | null;
  /** Gust speed, m/s, never below `speedMs`; null when not reported or not believable. */
  gustMs: number | null;
  /** When the sensor took the wind observation. ISO-8601 UTC. */
  observedAt: string;
}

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
  /**
   * The wind the same sensor reported with this reading, when it reported a valid one.
   * Absent or null both mean "no wind": a bad wind never removes the temperature it came with.
   * Only air readings carry wind.
   */
  wind?: Wind | null;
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
  /**
   * Raw records the feed sent that failed their schema and were left out (the answer had a shape this page does not read).
   * Absent when none were refused, so a healthy feed carries nothing. A record that stands for a station is also in `unreachable`.
   * When every record that arrived was refused the report is an error instead (`gateRefusals` in src/data/sources/common.ts).
   */
  refused?: number;
}

/**
 * Why a wind was left out, per source, so a zero is always explained. Every station a source
 * answered for lands in exactly one of `reporting`, `unattached`, `absent`, `badSpeed` or
 * `expired`; `badDirection` and `droppedGust` count repairs inside a wind that was kept.
 */
export interface WindCounts {
  /** Winds kept: valid and carried by an air reading in `readings`. */
  reporting: number;
  /** Stations that answered but gave no wind speed (including a failed wind request). */
  absent: number;
  /** Winds dropped: speed below 0, above 75 m/s, not a number, in an unknown unit or of the wrong shape. */
  badSpeed: number;
  /** Winds dropped: older than EXPIRED_AFTER_MIN, or stamped more than 10 minutes ahead. */
  expired: number;
  /** Valid winds with no air reading to ride on (no temperature, or the temperature expired). Not shown. */
  unattached: number;
  /** Winds kept whose direction was out of range or unreadable; their `fromDeg` is null. */
  badDirection: number;
  /** Winds kept whose gust was below the speed or not believable; their `gustMs` is null. */
  droppedGust: number;
}

/** How many of a source's stations stand at a position that is probably a default (see `Station.positionNotSet`). */
export interface PositionCounts {
  /** Stations this source places at a default or shared position; they are left out of neighborhood averages. */
  notSet: number;
}

/** The outcome of reading one source once. A failed source is reported, never silently empty. */
export interface SourceReport {
  source: SourceId;
  /** Human name, e.g. `National Weather Service`. */
  label: string;
  /** The source's own public page. */
  homepage: string;
  /**
   * `ok`: the feed answered. `error`: it failed. `pending`: it has not answered yet; only a partial snapshot (see
   * `SnapshotProgress`) carries one, with no readings and zero counts, so "not answered yet" is never read as "answered with
   * nothing". A final snapshot has no `pending` report.
   */
  status: 'ok' | 'error' | 'pending';
  /** The failure in one sentence when status is `error`, else null. */
  error: string | null;
  fetchedAt: string;
  counts: SourceCounts;
  /** Wind counts. Absent for a source that carries no wind (USGS) and for a source that failed. */
  windCounts?: WindCounts;
  /**
   * Stations of this source whose position is not set. Added after merging (`withPositionCounts` in
   * src/data/position.ts); absent when no station of this source is affected, so a source with none carries nothing.
   */
  positionCounts?: PositionCounts;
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
   * Headline air temperature differs from the median of its nearest fresh neighbours by more than
   * SUSPECT_DELTA_C, or by more than SUSPECT_SOFT_DELTA_C while fewer than SUSPECT_SUPPORT of those
   * neighbours read within SUSPECT_AGREE_C of it. The station still shows; it is marked and left out of
   * the colour scale and the low/high summary.
   */
  suspect: boolean;
  /**
   * The freshest valid wind among this station's air readings (ties go to the source that names the
   * station), or null. Absent and null both mean "no wind".
   */
  wind?: Wind | null;
  /**
   * True when the position is probably a default and not where the station stands: its coordinates equal a known
   * default point (such as the centre of Duluth), or other stations with different names report exactly the same
   * coordinates (`classifyPositions` in src/data/position.ts). The station still shows and its temperature still
   * counts for the colour scale and the low and high figures, but it is left out of neighborhood averages and
   * neighborhood wind, and no place is named for it. Absent means the position is believed; only ever set to true.
   */
  positionNotSet?: boolean;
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
 * Called by `loadSnapshot` each time a feed answers before the last one has: a normal Snapshot built from the reports so far
 * by the same merge rules, with a `pending` report for every feed still being waited for. The final snapshot is the promise's
 * value, not a call of this function.
 */
export type SnapshotProgress = (partial: Snapshot) => void;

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
  /** The model's 10 m wind on the same grid and in the same order as `tempC`; null when the response held no usable wind. */
  wind?: WindGrid | null;
}

/**
 * A weather model's 10 m wind on the model grid, one entry per grid point in the same order as
 * `ModelField.tempC`. Speeds are m/s; `fromDeg` is the direction the wind blows FROM (see `Wind`),
 * null where calm; `gustMs` is null where the model gave none or one below the speed.
 */
export interface WindGrid {
  speedMs: number[];
  fromDeg: (number | null)[];
  gustMs: (number | null)[];
}

/**
 * The forecast model's air temperature on a coarse grid over OUTER_BOUNDS, with the height the model used at each point:
 * the background of the continuous temperature field. Not a measurement. Same order as `ModelField.tempC`.
 */
export interface OuterModelField {
  provider: string;
  homepage: string;
  fetchedAt: string;
  validAt: string;
  cols: number;
  rows: number;
  lats: number[];
  lons: number[];
  tempC: number[];
  /** The model's height for each point, metres; null where the response gave none. */
  elevM: (number | null)[];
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
/** Neighbour check: a reading farther than this from its neighbours' median is suspect whatever its neighbours read. */
export const SUSPECT_DELTA_C = 10;
/** Neighbour check: a reading farther than this from the median is suspect when too few neighbours support it. */
export const SUSPECT_SOFT_DELTA_C = 5;
/** Neighbour check: a neighbour within this many degrees of the reading (inclusive) supports it. */
export const SUSPECT_AGREE_C = 3;
/** Neighbour check: how many supporting neighbours a reading beyond the soft difference needs to stay unmarked. */
export const SUSPECT_SUPPORT = 2;
/** Neighbour check: how many nearest fresh stations form the comparison group. */
export const SUSPECT_NEIGHBOURS = 8;
/** Neighbour check: neighbours farther than this are ignored. */
export const SUSPECT_RADIUS_KM = 10;

/**
 * The data layer's public surface (`src/data/index.ts` exports exactly these).
 * `loadSnapshot` never rejects: a failed source becomes a SourceReport with
 * status `error`. The other two reject with an Error on failure.
 */
export interface DataApi {
  loadSnapshot(now?: Date, outerAmbient?: Promise<SourceReport | null> | SourceReport | null, onProgress?: SnapshotProgress): Promise<Snapshot>;
  loadModelField(): Promise<ModelField>;
  loadPointEstimate(lat: number, lon: number): Promise<PointEstimate>;
}
