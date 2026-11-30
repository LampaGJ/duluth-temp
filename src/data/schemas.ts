// Every foreign response is parsed with one of these schemas before anything else touches it.
//
// This file imports only `zod` and the generated live configuration (which imports nothing), so the build-time
// scripts (`scripts/*.mjs`, run by Node) can import it directly and share one declaration with the browser code.
// The import names its `.ts` extension for that reason: Node does not resolve an extensionless specifier.
//
// Each feed has an ENVELOPE schema (checked strictly: a bad envelope fails the whole
// source) and a RECORD schema (checked one record at a time with `safeParse`, so one bad
// record is counted and skipped instead of sinking the source).
import { z } from 'zod';
import { LIVE_CONFIG } from './liveConfig.generated.ts';

/** A UTC instant like `2026-11-28T15:20:00Z`. */
const utcInstant = z.iso.datetime();
/** An instant with a zone offset like `2026-11-28T09:00:00.000-06:00`. */
const offsetInstant = z.iso.datetime({ offset: true });
/** A decimal number written as text, such as CO-OPS coordinates (`"46.7758"`). */
const numericText = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/)
  .transform(Number);

// ---------------------------------------------------------------------------
// National Weather Service
// ---------------------------------------------------------------------------

/**
 * One station in the NWS station list (GeoJSON feature).
 *
 * @displayName NWS station list entry
 * @strategicPurpose The build-time inventory needs a trustworthy station id, name, position and elevation, and a malformed entry must be loud, not silently dropped.
 * @tacticalObjective Reads `geometry.coordinates` as `[lon, lat]`, `properties.stationIdentifier`, `.name`, `.elevation.value` and `.provider`, and ignores every other field.
 */
export const NwsStationFeatureSchema = z.object({
  geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]) }),
  properties: z.object({
    stationIdentifier: z.string().min(1),
    name: z.string(),
    elevation: z.object({ value: z.number().nullable() }).nullish(),
    provider: z.string().nullish(),
  }),
});

/**
 * One page of the NWS station list.
 *
 * @displayName NWS station list page
 * @strategicPurpose The inventory capture walks every page; a page with no features list must stop the walk, not look like the last page.
 * @tacticalObjective Checks the envelope strictly (a `features` array, an optional `pagination.next` link); the features are checked one by one with NwsStationFeatureSchema.
 */
export const NwsStationsPageSchema = z.object({
  features: z.array(z.unknown()),
  pagination: z.object({ next: z.string().optional() }).nullish(),
});

/**
 * The latest observation of one NWS station.
 *
 * @displayName NWS latest observation
 * @strategicPurpose The live NWS reading must carry a real timestamp and a temperature in Celsius, because a wrong unit would shift every pin by tens of degrees without any error.
 * @tacticalObjective Reads `properties.timestamp` (ISO with offset) and `properties.temperature` (`wmoUnit:degC`, number or null); a null value is allowed and means the station reported no temperature.
 */
export const NwsObservationSchema = z.object({
  properties: z.object({
    timestamp: offsetInstant,
    temperature: z.object({
      unitCode: z.literal('wmoUnit:degC'),
      value: z.number().nullable(),
    }),
  }),
});

/** One NWS measured quantity: a unit code and a value that may be null (not reported). */
const NwsQuantitySchema = z.object({ unitCode: z.string(), value: z.number().nullable() });

/**
 * The wind of one NWS latest observation, parsed on its own so a bad wind can never sink the temperature.
 *
 * @displayName NWS observation wind
 * @strategicPurpose A wind in the wrong unit would draw a wind sock too long or too short without any error, so the unit code travels with each number and the converter reads it.
 * @tacticalObjective Reads `properties.windSpeed`, `windDirection` and `windGust`, each `{ unitCode, value }` (km/h or m/s for speeds, degrees for direction); a missing or null quantity means "not reported".
 */
export const NwsWindSchema = z.object({
  properties: z.object({
    windSpeed: NwsQuantitySchema.nullish(),
    windDirection: NwsQuantitySchema.nullish(),
    windGust: NwsQuantitySchema.nullish(),
  }),
});

/** The unit code NWS gives a wind direction. */
export const NWS_DIRECTION_UNIT = 'wmoUnit:degree_(angle)';

// ---------------------------------------------------------------------------
// Iowa Environmental Mesonet
// ---------------------------------------------------------------------------

/**
 * One station row of the IEM `currents` feed.
 *
 * @displayName IEM current-conditions row
 * @strategicPurpose A row that lost its temperature key must fail loudly instead of looking like a station with no reading, so `tmpf` is required (its value may be null).
 * @tacticalObjective Reads `station`, `name`, `network`, `lat`, `lon`, `utc_valid`, `tmpf` (air, °F) and `tsf0`..`tsf3` (pavement, °F, RWIS only), and ignores the other columns.
 */
export const IemRowSchema = z.object({
  station: z.string().min(1),
  name: z.string(),
  network: z.string().min(1),
  lat: z.number(),
  lon: z.number(),
  utc_valid: utcInstant,
  tmpf: z.number().nullable(),
  tsf0: z.number().nullish(),
  tsf1: z.number().nullish(),
  tsf2: z.number().nullish(),
  tsf3: z.number().nullish(),
});

/**
 * The wind columns of one IEM `currents` row, parsed on their own so a bad wind can never sink the row's temperature.
 *
 * @displayName IEM current-conditions wind
 * @strategicPurpose The wind sock needs a speed, a direction and a gust in known units; IEM sends knots and degrees, and a row that lost them must read as "no wind", not as zero wind.
 * @tacticalObjective Reads `sknt` (speed, knots), `drct` (direction the wind blows from, degrees) and `gust` (gust, knots); each may be null or missing.
 */
export const IemWindSchema = z.object({
  sknt: z.number().nullish(),
  drct: z.number().nullish(),
  gust: z.number().nullish(),
});

/**
 * The IEM `currents` envelope.
 *
 * @displayName IEM current-conditions response
 * @strategicPurpose Fails the whole IEM source when the response is not a `data` list, so a changed API cannot pass as an empty network.
 * @tacticalObjective Checks that `data` is an array; the rows are checked one by one with IemRowSchema.
 */
export const IemCurrentsSchema = z.object({
  data: z.array(z.unknown()),
});

// ---------------------------------------------------------------------------
// Ambient Weather Network
// ---------------------------------------------------------------------------

/**
 * One public Ambient Weather device.
 *
 * @displayName Ambient Weather public device
 * @strategicPurpose The map must show citizen stations by name and place only; the schema reads a short allow-list of fields so the MAC address and the street address never reach the page.
 * @tacticalObjective Reads `_id`, `info.name`, `info.slug`, `info.coords.coords.lat/lon`, `info.coords.elevation`, `lastData.tempf` and `lastData.dateutc`; every other field is stripped by the parse.
 */
export const AmbientDeviceSchema = z.object({
  _id: z.string().min(1),
  info: z.object({
    name: z.string(),
    slug: z.string().optional(),
    coords: z.object({
      coords: z.object({ lat: z.number(), lon: z.number() }),
      // Some devices send an empty string here; it is read as "no elevation", not as a bad device.
      elevation: z.union([z.number(), z.string()]).nullish(),
    }),
  }),
  lastData: z.object({
    tempf: z.number().optional(),
    // Epoch milliseconds, kept to a range a Date can hold (up to the year 2100).
    dateutc: z.number().int().min(0).max(4_102_444_800_000).optional(),
  }),
});

/**
 * The wind fields of one public Ambient Weather device, parsed on their own so a bad wind can never sink the temperature.
 *
 * @displayName Ambient Weather device wind
 * @strategicPurpose Citizen stations report wind in miles per hour; the schema reads only the three wind numbers so nothing else from `lastData` reaches a reading.
 * @tacticalObjective Reads `lastData.windspeedmph` (mph), `lastData.winddir` (degrees the wind blows from) and `lastData.windgustmph` (mph); each may be null or missing.
 */
export const AmbientWindSchema = z.object({
  lastData: z
    .object({
      windspeedmph: z.number().nullish(),
      winddir: z.number().nullish(),
      windgustmph: z.number().nullish(),
    })
    .nullish(),
});

/**
 * The Ambient `devices` envelope.
 *
 * @displayName Ambient Weather devices response
 * @strategicPurpose Fails the whole Ambient source when the response is not a `data` list.
 * @tacticalObjective Checks that `data` is an array; the devices are checked one by one with AmbientDeviceSchema.
 */
export const AmbientResponseSchema = z.object({
  data: z.array(z.unknown()),
});

// ---------------------------------------------------------------------------
// NOAA CO-OPS
// ---------------------------------------------------------------------------

const CoopsSuccessSchema = z.object({
  metadata: z.object({
    id: z.string().min(1),
    name: z.string(),
    lat: numericText,
    lon: numericText,
  }),
  data: z.array(
    z.object({
      t: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/),
      v: z.string(),
    }),
  ),
});

const CoopsErrorSchema = z.object({
  error: z.object({ message: z.string() }),
});

const CoopsWindSuccessSchema = z.object({
  data: z.array(
    z.object({
      t: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/),
      // Speed, direction and gust as text; any may be empty.
      s: z.string().optional(),
      d: z.string().optional(),
      g: z.string().optional(),
    }),
  ),
});

/**
 * A CO-OPS `product=wind` response: either data or an error envelope.
 *
 * @displayName NOAA CO-OPS wind response
 * @strategicPurpose A harbor gauge's wind comes from its own product; a missing or empty product must read as "no wind", never as a calm.
 * @tacticalObjective Accepts `{ data: [{ t, s, d, g }] }` (`t` is GMT `YYYY-MM-DD HH:mm`; `s` speed, `g` gust in the unit the request asked for, metric = m/s; `d` degrees the wind blows from; all text and may be empty) or `{ error: { message } }`.
 */
export const CoopsWindResponseSchema = z.union([CoopsWindSuccessSchema, CoopsErrorSchema]);

/**
 * A CO-OPS data-getter response: either data or an error envelope.
 *
 * @displayName NOAA CO-OPS response
 * @strategicPurpose CO-OPS answers a missing product with an error envelope (HTTP 200 or 400); the schema keeps that case apart from data so it becomes a reported error, not an empty gauge.
 * @tacticalObjective Accepts `{ metadata, data: [{ t, v }] }` (`t` is GMT `YYYY-MM-DD HH:mm`, `v` is text and may be empty) or `{ error: { message } }`; tell them apart with `'error' in result`.
 */
export const CoopsResponseSchema = z.union([CoopsSuccessSchema, CoopsErrorSchema]);

// ---------------------------------------------------------------------------
// USGS Water Services
// ---------------------------------------------------------------------------

/**
 * One USGS time series (one site, one parameter).
 *
 * @displayName USGS time series
 * @strategicPurpose The reading's place, parameter and no-data marker must all be present, because a missing `noDataValue` would let -999999 °C onto the map.
 * @tacticalObjective Reads `sourceInfo.siteName`, `siteCode[0]`, the site latitude and longitude, `variable.variableCode[0]`, `variable.noDataValue` and `values[0].value[]` items `{ value, dateTime }`.
 */
export const UsgsTimeSeriesSchema = z.object({
  sourceInfo: z.object({
    siteName: z.string(),
    siteCode: z.array(z.object({ value: z.string().min(1) })).min(1),
    geoLocation: z.object({
      geogLocation: z.object({ latitude: z.number(), longitude: z.number() }),
    }),
  }),
  variable: z.object({
    variableCode: z.array(z.object({ value: z.string().min(1) })).min(1),
    noDataValue: z.number(),
  }),
  values: z
    .array(
      z.object({
        value: z.array(z.object({ value: z.string(), dateTime: offsetInstant })),
      }),
    )
    .min(1),
});

/**
 * The USGS WaterML-JSON envelope.
 *
 * @displayName USGS instantaneous-values response
 * @strategicPurpose Fails the whole USGS source when the response is not WaterML-JSON, so a changed API cannot pass as "no active water gauges".
 * @tacticalObjective Checks that `value.timeSeries` is an array; each series is checked with UsgsTimeSeriesSchema.
 */
export const UsgsResponseSchema = z.object({
  value: z.object({ timeSeries: z.array(z.unknown()) }),
});

// ---------------------------------------------------------------------------
// Open-Meteo (model estimate)
// ---------------------------------------------------------------------------

/** A model wind number: a number, or null when missing or malformed (so a bad wind cannot reject the temperature). */
const modelWindNumber = z.number().nullish().catch(null);

/**
 * One Open-Meteo point (a grid cell or a clicked point).
 *
 * @displayName Open-Meteo point forecast
 * @strategicPurpose The model layer is an estimate, not a measurement; a point with no temperature must reject the whole field instead of drawing a hole in it.
 * @tacticalObjective Reads `latitude`, `longitude`, `elevation` and `current.{time, temperature_2m, wind_speed_10m, wind_direction_10m, wind_gusts_10m}` (wind in m/s and degrees, optional); `time` is GMT with no zone suffix.
 */
export const OpenMeteoPointSchema = z.object({
  latitude: z.number(),
  longitude: z.number(),
  elevation: z.number().nullish(),
  current: z.object({
    time: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
    temperature_2m: z.number(),
    // Wind (the request sets `wind_speed_unit=ms`): a missing or malformed one reads as "no wind here" and never rejects the temperature.
    wind_speed_10m: modelWindNumber,
    wind_direction_10m: modelWindNumber,
    wind_gusts_10m: modelWindNumber,
  }),
});

/** Number of points in the model grid: 13 columns by 11 rows. */
export const MODEL_GRID_POINTS = LIVE_CONFIG.openMeteo.modelGrid.cols * LIVE_CONFIG.openMeteo.modelGrid.rows;

/**
 * The Open-Meteo multi-point response: an array in request order.
 *
 * @displayName Open-Meteo grid response
 * @strategicPurpose The grid is rebuilt from request order, so a response of the wrong length would shift every cell; it is rejected instead.
 * @tacticalObjective Checks for exactly 143 OpenMeteoPointSchema entries.
 */
export const OpenMeteoGridSchema = z.array(OpenMeteoPointSchema).length(MODEL_GRID_POINTS);

/** Number of points in the outer model grid: 17 columns by 17 rows (about 8.5 km apart each way). */
export const OUTER_GRID_POINTS = LIVE_CONFIG.openMeteo.outerGrid.cols * LIVE_CONFIG.openMeteo.outerGrid.rows;

/**
 * The Open-Meteo multi-point response for the outer grid: an array in request order.
 *
 * @displayName Open-Meteo outer grid response
 * @strategicPurpose The continuous temperature field over the outer disc is built from request order, so a response of the wrong length would shift every cell; it is rejected instead.
 * @tacticalObjective Checks for exactly 289 OpenMeteoPointSchema entries (temperature and model height are read; wind is not asked for).
 */
export const OpenMeteoOuterGridSchema = z.array(OpenMeteoPointSchema).length(OUTER_GRID_POINTS);

// ---------------------------------------------------------------------------
// Station inventory (a committed capture, read as a foreign file)
// ---------------------------------------------------------------------------

/**
 * The committed station inventory capture.
 *
 * @displayName Station inventory capture
 * @strategicPurpose The live NWS and IEM requests are driven by this file; it is an authored capture (dated, never hand edited), and the app must parse it like any other foreign input.
 * @tacticalObjective Checks the capture date, the bounds it was taken for, and each NWS and IEM station's id, name and position.
 */
export const InventorySchema = z.object({
  capturedOn: z.iso.date(),
  bounds: z.object({ west: z.number(), east: z.number(), south: z.number(), north: z.number() }),
  /**
   * The box the IEM list was captured for (OUTER_BOUNDS); the NWS list keeps to `bounds`, because each NWS station costs a
   * request. Absent in a capture made before the outer box existed: its IEM list is inside `bounds`.
   */
  iemBounds: z.object({ west: z.number(), east: z.number(), south: z.number(), north: z.number() }).optional(),
  nws: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      lat: z.number(),
      lon: z.number(),
      elevM: z.number().nullable(),
      provider: z.string(),
    }),
  ),
  iem: z.array(
    z.object({
      id: z.string().min(1),
      network: z.string().min(1),
      name: z.string(),
      lat: z.number(),
      lon: z.number(),
    }),
  ),
});

export type NwsStationFeature = z.infer<typeof NwsStationFeatureSchema>;
export type NwsObservation = z.infer<typeof NwsObservationSchema>;
export type IemRow = z.infer<typeof IemRowSchema>;
export type NwsWind = z.infer<typeof NwsWindSchema>;
export type IemWind = z.infer<typeof IemWindSchema>;
export type AmbientWind = z.infer<typeof AmbientWindSchema>;
export type CoopsWindResponse = z.infer<typeof CoopsWindResponseSchema>;
export type AmbientDevice = z.infer<typeof AmbientDeviceSchema>;
export type CoopsResponse = z.infer<typeof CoopsResponseSchema>;
export type UsgsTimeSeries = z.infer<typeof UsgsTimeSeriesSchema>;
export type OpenMeteoPoint = z.infer<typeof OpenMeteoPointSchema>;
export type Inventory = z.infer<typeof InventorySchema>;
