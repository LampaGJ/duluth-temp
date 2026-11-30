import type { ModelField, OuterModelField, Snapshot, Station } from '../contract';
import { hoodAverages, windByNeighborhood, type HoodLookup, type HoodWind } from '../scene/hoods';
import type { NeighborhoodMean } from '../scene/neighborhoodData';
import { createColorScale, type ColorScale } from '../scene/colorScale';
import type { Selection } from '../scene/mapScene';
import { WEATHER_OFF, type Weather } from '../scene/weather';
import type { Unit } from './format';
import { loadExaggeration } from './exaggeration';
import type { LocationState } from './locate';
import { createStore, type Store } from './store';
import { airHeadlinesC } from './summary';

export interface Layers {
  agency: boolean;
  citizen: boolean;
  water: boolean;
  model: boolean;
  /** Drape the aerial photo on the land (on by default). */
  photo: boolean;
  /** Show the simulated tree cover (on by default). */
  trees: boolean;
  /** Shade neighborhoods by their average and write their names on the ground (on by default). */
  hoods: boolean;
  /** Draw the highways, railroads and bridges (on by default). */
  lines: boolean;
  /** Draw the buildings, as boxes (on by default). */
  buildings: boolean;
  /** Outline the City's parks and tint them green (off by default; loaded the first time it is turned on). */
  parks: boolean;
  /** Draw the paper lanes: public right-of-way with no built road found in it (off by default; loaded the first time it is turned on). */
  paperLanes: boolean;
  /** Draw the alleys, service roads, footpaths, tracks, steps and cycleways (off by default; loaded the first time it is turned on). */
  ways: boolean;
  /** Draw the City's official trails, coloured by main use (off by default; loaded the first time it is turned on). */
  trails: boolean;
  /** Draw the streams: the City's inside the city, OpenStreetMap's outside it (off by default; loaded the first time it is turned on). */
  streams: boolean;
  /** Draw every ordinary street (off by default; loaded the first time it is turned on). */
  streets: boolean;
}

/** One of the extra line layers: not asked for yet, loading, drawn, or failed (the file or the shader). */
export type ExtraLineStatus = 'idle' | 'loading' | 'ready' | 'failed';

/** What a lazily loaded layer is doing: not asked for yet, loading, drawn, or failed. */
export type LazyLayerStatus = 'idle' | 'loading' | 'ready' | 'failed';

/** The parks and the paper lanes (issue #55): the state of each load, the plain-words notes of what failed, and the lane layer's own limits text. */
export interface OpenSpaceState {
  parks: LazyLayerStatus;
  paperLanes: LazyLayerStatus;
  /** One plain sentence for each part that failed (see src/ui/mapNotes.ts); empty while all of them work. */
  notes: readonly string[];
  /** What the paper lanes are and are not, from the baked file's header; null until the file is read. */
  laneNote: string | null;
  /** How many lanes the file holds (the legend says it); null until the file is read. */
  laneCount: number | null;
}

export type FieldStatus = 'idle' | 'loading' | 'ready' | 'error';
/** What the 3D view is doing: not started, running, or why it is not available. */
export type ViewStatus = 'starting' | 'ready' | 'no-webgl' | 'failed';

/** What happened to the tree cover: still loading, drawn (with the count), or why it is missing. */
export type TreeState = { status: 'loading' } | { status: 'ready'; shown: number } | { status: 'failed'; reason: string };

/** What happened to the forest texture (the canopy maps the ground shader draws forest from): loading, on, or why it is not. */
export type ForestState = { status: 'loading' } | { status: 'ready' } | { status: 'failed'; reason: string };

export interface AppState {
  unit: Unit;
  layers: Layers;
  exaggeration: number;
  snapshot: Snapshot | null;
  loading: boolean;
  /** A visible notice when the last refresh failed; the previous snapshot stays on screen. */
  refreshError: string | null;
  field: ModelField | null;
  fieldStatus: FieldStatus;
  fieldError: string | null;
  /** The outer model grid behind the continuous temperature field (fetched about every 90 minutes while the Areas layer is on). */
  outerField: OuterModelField | null;
  outerFieldStatus: FieldStatus;
  outerFieldError: string | null;
  /** How many stations corrected the field as drawn; null while no field shows. */
  outerFieldStations: number | null;
  selection: Selection;
  view: ViewStatus;
  viewError: string | null;
  /** Stations that pass the filters but fall outside the baked terrain. */
  unplaced: Station[];
  /** Updated every 30 s so ages ("9 min ago") stay current. */
  now: Date;
  trees: TreeState;
  forest: ForestState;
  /** The neighborhood outlines and the grid they are in; null while loading or after a failure (`hoodsStatus` says which). */
  hoodsData: HoodLookup;
  hoodsStatus: 'loading' | 'ready' | 'failed';
  /** Plain words when a neighborhood shader (the fills or the flags) did not compile on this device; null while both work. */
  hoodsNote: string | null;
  /** The highways, railroads and bridges: loading, drawn, or failed (the file or their shader). */
  linesStatus: 'loading' | 'ready' | 'failed';
  /** The buildings: loading, drawn, or failed (the file or their shader). */
  buildingsStatus: 'loading' | 'ready' | 'failed';
  /** The airports (runways with the roads, modelled buildings with the buildings): loading, drawn, or failed (the file or their shader). */
  airportStatus: 'loading' | 'ready' | 'failed';
  /** Plain words (see src/ui/mapNotes.ts) when the airports could not be drawn; null otherwise. */
  airportNote: string | null;
  /** The alleys and paths, the trails and the streams (each loads the first time its switch is turned on). */
  extraLines: Record<'streets' | 'ways' | 'trails' | 'streams', ExtraLineStatus>;
  /** Plain words (see src/ui/mapNotes.ts) for each extra line layer that could not be drawn; absent while it works. */
  extraLineNotes: Partial<Record<'streets' | 'ways' | 'trails' | 'streams', string>>;
  /** The parks and the paper lanes: each loads the first time its switch is turned on. */
  openSpace: OpenSpaceState;
  /** Plain words when the land outside the inner map could not be drawn; null while it loads or draws. */
  outerTerrainNote: string | null;
  /** Plain words when the last request for the outer Ambient box failed or its answer had the wrong shape; null while it works. */
  outerAmbientNote: string | null;
  /** "My location": what the device's position is doing. In memory only; never stored or sent. */
  location: LocationState;
  /** The simulated weather set by hand in the sheet (snow, rain, fog, each 0..3). All off at start; not remembered. */
  weather: Weather;
}

export type AppStore = Store<AppState>;

const UNIT_KEY = 'duluth-temp:unit';

export function loadUnit(): Unit {
  try {
    return localStorage.getItem(UNIT_KEY) === 'C' ? 'C' : 'F';
  } catch {
    return 'F';
  }
}

export function saveUnit(unit: Unit): void {
  try {
    localStorage.setItem(UNIT_KEY, unit);
  } catch {
    /* private mode: the choice just is not remembered */
  }
}

export function createAppStore(): AppStore {
  return createStore<AppState>({
    unit: loadUnit(),
    layers: {
      agency: true,
      citizen: true,
      water: true,
      model: false,
      photo: true,
      trees: true,
      hoods: true,
      lines: true,
      buildings: true,
      parks: false,
      paperLanes: false,
      ways: false,
      trails: false,
      streams: false,
      streets: false,
    },
    exaggeration: loadExaggeration(),
    snapshot: null,
    loading: true,
    refreshError: null,
    field: null,
    fieldStatus: 'idle',
    fieldError: null,
    outerField: null,
    outerFieldStatus: 'idle',
    outerFieldError: null,
    outerFieldStations: null,
    selection: null,
    view: 'starting',
    viewError: null,
    unplaced: [],
    now: new Date(),
    trees: { status: 'loading' },
    forest: { status: 'loading' },
    hoodsData: null,
    hoodsStatus: 'loading',
    hoodsNote: null,
    linesStatus: 'loading',
    buildingsStatus: 'loading',
    airportStatus: 'loading',
    airportNote: null,
    extraLines: { streets: 'idle', ways: 'idle', trails: 'idle', streams: 'idle' },
    extraLineNotes: {},
    openSpace: { parks: 'idle', paperLanes: 'idle', notes: [], laneNote: null, laneCount: null },
    outerTerrainNote: null,
    outerAmbientNote: null,
    location: { status: 'idle' },
    weather: { ...WEATHER_OFF },
  });
}

let lastScale: { snapshot: Snapshot | null; unit: Unit; scale: ColorScale } | null = null;

/** The colour scale for the current snapshot and unit (cached until either changes). */
export function scaleFor(state: Pick<AppState, 'snapshot' | 'unit'>): ColorScale {
  if (lastScale && lastScale.snapshot === state.snapshot && lastScale.unit === state.unit) return lastScale.scale;
  const scale = createColorScale(airHeadlinesC(state.snapshot?.stations ?? []), state.unit);
  lastScale = { snapshot: state.snapshot, unit: state.unit, scale };
  return scale;
}

let lastHoods: { snapshot: Snapshot | null; data: HoodLookup; means: NeighborhoodMean[] } | null = null;

let lastWind: { snapshot: Snapshot | null; data: HoodLookup; field: ModelField | null; wind: Map<number, HoodWind> } | null = null;

/**
 * The wind at each neighborhood for the flags (`windByNeighborhood`): the stations, then the model wind grid when the model
 * field is loaded (it is fetched only while the model layer is on; no extra request is made for the flags). Cached until the
 * snapshot, the outlines or the field change, so the caller can compare identities. Empty without outlines.
 */
export function hoodWindFor(state: Pick<AppState, 'snapshot' | 'hoodsData' | 'field'>): Map<number, HoodWind> {
  if (lastWind && lastWind.snapshot === state.snapshot && lastWind.data === state.hoodsData && lastWind.field === state.field) return lastWind.wind;
  const d = state.hoodsData;
  const wind = d ? windByNeighborhood(d.neighborhoods, state.snapshot?.stations ?? [], d.grid, state.field) : new Map<number, HoodWind>();
  lastWind = { snapshot: state.snapshot, data: d, field: state.field, wind };
  return wind;
}

/**
 * Each neighborhood's average of the colour scale's readings, and an estimate from the nearest stations for an area with none
 * inside (`source` 'estimate'; needs `hoodsData.elevationAt`). Cached until the snapshot or the outlines change; [] without outlines.
 */
export function hoodAveragesFor(state: Pick<AppState, 'snapshot' | 'hoodsData'>): NeighborhoodMean[] {
  if (lastHoods && lastHoods.snapshot === state.snapshot && lastHoods.data === state.hoodsData) return lastHoods.means;
  const d = state.hoodsData;
  const means = d ? hoodAverages(d.neighborhoods, state.snapshot?.stations ?? [], d.grid, d.elevationAt) : [];
  lastHoods = { snapshot: state.snapshot, data: d, means };
  return means;
}
