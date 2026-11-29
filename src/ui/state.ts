import type { ModelField, Snapshot, Station } from '../contract';
import { createColorScale, type ColorScale } from '../scene/colorScale';
import type { Selection } from '../scene/mapScene';
import type { Unit } from './format';
import { loadExaggeration } from './exaggeration';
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
  selection: Selection;
  view: ViewStatus;
  viewError: string | null;
  /** Stations that pass the filters but fall outside the baked terrain. */
  unplaced: Station[];
  /** Updated every 30 s so ages ("9 min ago") stay current. */
  now: Date;
  trees: TreeState;
  forest: ForestState;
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
    layers: { agency: true, citizen: true, water: true, model: false, photo: true, trees: true },
    exaggeration: loadExaggeration(),
    snapshot: null,
    loading: true,
    refreshError: null,
    field: null,
    fieldStatus: 'idle',
    fieldError: null,
    selection: null,
    view: 'starting',
    viewError: null,
    unplaced: [],
    now: new Date(),
    trees: { status: 'loading' },
    forest: { status: 'loading' },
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
