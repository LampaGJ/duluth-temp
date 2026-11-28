// Every foreign response is parsed with one of these schemas before anything else touches it.
//
// This file imports only `zod`, so the build-time scripts (`scripts/*.mjs`, run by Node)
// can import it directly and share one declaration with the browser code.
//
// Each feed has an ENVELOPE schema (checked strictly: a bad envelope fails the whole
// source) and a RECORD schema (checked one record at a time with `safeParse`, so one bad
// record is counted and skipped instead of sinking the source).
import { z } from 'zod';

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

/**
 * One Open-Meteo point (a grid cell or a clicked point).
 *
 * @displayName Open-Meteo point forecast
 * @strategicPurpose The model layer is an estimate, not a measurement; a point with no temperature must reject the whole field instead of drawing a hole in it.
 * @tacticalObjective Reads `latitude`, `longitude`, `elevation` and `current.{time, temperature_2m}`; `time` is GMT with no zone suffix.
 */
export const OpenMeteoPointSchema = z.object({
  latitude: z.number(),
  longitude: z.number(),
  elevation: z.number().nullish(),
  current: z.object({
    time: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
    temperature_2m: z.number(),
  }),
});

/** Number of points in the model grid: 13 columns by 11 rows. */
export const MODEL_GRID_POINTS = 13 * 11;

/**
 * The Open-Meteo multi-point response: an array in request order.
 *
 * @displayName Open-Meteo grid response
 * @strategicPurpose The grid is rebuilt from request order, so a response of the wrong length would shift every cell; it is rejected instead.
 * @tacticalObjective Checks for exactly 143 OpenMeteoPointSchema entries.
 */
export const OpenMeteoGridSchema = z.array(OpenMeteoPointSchema).length(MODEL_GRID_POINTS);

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
export type AmbientDevice = z.infer<typeof AmbientDeviceSchema>;
export type CoopsResponse = z.infer<typeof CoopsResponseSchema>;
export type UsgsTimeSeries = z.infer<typeof UsgsTimeSeriesSchema>;
export type OpenMeteoPoint = z.infer<typeof OpenMeteoPointSchema>;
export type Inventory = z.infer<typeof InventorySchema>;
