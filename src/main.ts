import './style.css';
import { loadModelField, loadPointEstimate, loadSnapshot } from './data';
import { MapScene } from './scene/mapScene';
import { loadOuterTerrain } from './scene/outer';
import { loadPhoto } from './scene/photo';
import { loadCanopyMap } from './scene/forest';
import { loadTerrain, type TerrainData } from './scene/terrain';
import { bindControls } from './ui/controls';
import { bindDetail } from './ui/detail';
import { bindDrawer } from './ui/drawer';
import { byId } from './ui/dom';
import { hydrateIcons } from './ui/icons';
import { bindLegend } from './ui/legend';
import { bindLocateUi } from './ui/locateUi';
import { bindProperty } from './property/propertyUi';
import { bindOpenSpace, openSpaceShaderFailed } from './ui/openSpaceUi';
import { bindExtraLines, type ExtraLinesBinding } from './ui/extraLines';
import { airportNote, outerAmbientNote, outerTerrainNote } from './ui/mapNotes';
import { createLocator, type GeoApi } from './ui/locate';
import { BUDGET_PAUSED_NOTE, createPointBudget, isDue, MODEL_EVERY_MS, OUTER_FIELD_EVERY_MS, OUTER_FIELD_RETRY_MS, showPartialSnapshot, SNAPSHOT_EVERY_MS } from './ui/refresh';
import { loadOuterField, OUTER_GRID_POINTS } from './data/outerModel';
import { MODEL_GRID_POINTS } from './data/schemas';
import { fetchAmbientOuter } from './data/sources/ambient';
import { AMBIENT_OUTER_EVERY_MS } from './data/snapshot';
import { bindSources } from './ui/sources';
import { bindTreeStatus } from './ui/treeStatus';
import { createAppStore, hoodAveragesFor, hoodWindFor, scaleFor, type AppState } from './ui/state';
import { filterStations } from './ui/summary';
import { bindTable } from './ui/table';
import { bindHoodsTable } from './ui/hoodsTable';
import { loadNeighborhoods } from './scene/neighborhoodData';
import { loadLines } from './scene/lineData';
import { loadBuildings } from './scene/buildingData';
import { loadAirports } from './scene/airportData';
import { bindTitle } from './ui/title';
import { bindVeil } from './ui/veil';
import { meanWeatherWind } from './ui/chrome';
import type { SourceReport, Station } from './contract';

const TICK_MS = 30_000;

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Every request this page makes starts after the `load` event has finished. On iOS 27 Safari the
 * address bar's loading bar never reached the end while requests begun before `load` were in
 * flight, although the page itself loaded fully. Starting them afterwards lets the bar finish:
 * bisected and then confirmed on the reporting phone (issue #6). It does not reproduce on
 * iOS 26.5 Simulator Safari or desktop Safari 27, so keep this order unless it is re-tested there.
 */

/** Resolves one task after the `load` event has finished. */
const afterLoad = (): Promise<void> =>
  new Promise((resolve) => {
    const later = () => setTimeout(resolve, 0);
    if (document.readyState === 'complete') later();
    else window.addEventListener('load', later, { once: true });
  });

function webglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  await afterLoad();
  const store = createAppStore();
  const veil = bindVeil();
  let scene: MapScene | null = null;
  let lastSnapshotAttempt: number | null = null;
  let lastFieldAttempt: number | null = null;
  let snapshotInFlight = false;
  let fieldInFlight = false;
  let outerAmbient: SourceReport | null = null;
  let lastOuterAmbientAttempt: number | null = null;
  let lastOuterFieldAttempt: number | null = null;
  let outerFieldInFlight = false;
  /** Model points asked for in the last 24 hours, in memory only (see `createPointBudget`). */
  const pointBudget = createPointBudget();

  // ---- data refresh ---------------------------------------------------------

  async function refreshSnapshot(): Promise<void> {
    if (snapshotInFlight) return;
    snapshotInFlight = true;
    lastSnapshotAttempt = Date.now();
    store.set({ loading: true });
    try {
      // The outer Ambient box (about 1 MB) rides along every AMBIENT_OUTER_EVERY_MS; in between, the last good report is reused.
      let outer: Promise<SourceReport | null> | SourceReport | null = outerAmbient;
      if (isDue(Date.now(), lastOuterAmbientAttempt, AMBIENT_OUTER_EVERY_MS, false)) {
        lastOuterAmbientAttempt = Date.now();
        outer = fetchAmbientOuter(new Date()).then((r) => {
          if (r.status === 'ok') outerAmbient = r;
          // A failed outer request (or an answer of a shape this page does not read) keeps the last good outer report and is
          // told in the Sources list; the inner map never depends on it.
          store.set({ outerAmbientNote: r.status === 'error' && r.error ? outerAmbientNote(r.error) : null });
          return outerAmbient;
        });
      }
      const snapshot = await loadSnapshot(undefined, outer, (partial) => {
        // First load: show each feed as it answers. A later refresh keeps the full picture on screen until the new one is
        // complete, so stations do not vanish and come back every five minutes.
        if (!showPartialSnapshot(store.get().snapshot)) return;
        store.set({ snapshot: partial, now: new Date() });
        if (partial.stations.length > 0) veil.settle('snapshot');
      });
      store.set({ snapshot, loading: false, refreshError: null, now: new Date() });
    } catch (err) {
      // loadSnapshot should not reject, but if it does the old snapshot stays on screen.
      const had = store.get().snapshot;
      store.set({
        loading: false,
        refreshError: `The update failed (${errorText(err)}). ${had ? 'Showing the previous readings.' : 'No readings are available yet.'}`,
      });
    } finally {
      snapshotInFlight = false;
      veil.settle('snapshot');
    }
  }

  async function refreshField(): Promise<void> {
    if (fieldInFlight) return;
    // Over the daily allowance: skip this request. An older field stays on screen with its own time, as after a failed one.
    if (!pointBudget.request(Date.now(), MODEL_GRID_POINTS, 'model')) {
      if (!store.get().field) store.set({ fieldStatus: 'error', fieldError: BUDGET_PAUSED_NOTE });
      return;
    }
    fieldInFlight = true;
    lastFieldAttempt = Date.now();
    if (!store.get().field) store.set({ fieldStatus: 'loading', fieldError: null });
    try {
      const field = await loadModelField();
      store.set({ field, fieldStatus: 'ready', fieldError: null });
    } catch (err) {
      // Keep an older field on screen if there is one; otherwise report the failure.
      if (!store.get().field) store.set({ fieldStatus: 'error', fieldError: errorText(err) });
    } finally {
      fieldInFlight = false;
    }
  }

  /** The outer model grid behind the continuous field: every OUTER_FIELD_EVERY_MS while the Areas layer is on. A failure keeps an older grid. */
  async function refreshOuterField(): Promise<void> {
    if (outerFieldInFlight) return;
    // The outer grid goes before the Model layer's refresh; it is turned down only at the priority cap. It asks again after the retry delay.
    if (!pointBudget.request(Date.now(), OUTER_GRID_POINTS, 'priority')) {
      if (!store.get().outerField) store.set({ outerFieldStatus: 'error', outerFieldError: BUDGET_PAUSED_NOTE });
      lastOuterFieldAttempt = Date.now() - OUTER_FIELD_EVERY_MS + OUTER_FIELD_RETRY_MS;
      return;
    }
    outerFieldInFlight = true;
    lastOuterFieldAttempt = Date.now();
    if (!store.get().outerField) store.set({ outerFieldStatus: 'loading', outerFieldError: null });
    try {
      const outerField = await loadOuterField();
      store.set({ outerField, outerFieldStatus: 'ready', outerFieldError: null });
    } catch (err) {
      if (!store.get().outerField) store.set({ outerFieldStatus: 'error', outerFieldError: errorText(err) });
      // Try again after OUTER_FIELD_RETRY_MS instead of a full interval.
      lastOuterFieldAttempt = Date.now() - OUTER_FIELD_EVERY_MS + OUTER_FIELD_RETRY_MS;
    } finally {
      outerFieldInFlight = false;
    }
  }

  function tick(): void {
    const s = store.get();
    store.set({ now: new Date() });
    const now = Date.now();
    if (isDue(now, lastSnapshotAttempt, SNAPSHOT_EVERY_MS, document.hidden)) void refreshSnapshot();
    if (s.layers.model && isDue(now, lastFieldAttempt, MODEL_EVERY_MS, document.hidden)) void refreshField();
    if (s.layers.hoods && isDue(now, lastOuterFieldAttempt, OUTER_FIELD_EVERY_MS, document.hidden)) void refreshOuterField();
  }

  // ---- panels that do not need the terrain --------------------------------------

  hydrateIcons(document);
  const drawer = bindDrawer(store);
  /** Pressing LOW or HIGH selects that station (its detail opens) and moves the view to it when it has a real position. */
  const pickStation = (st: Station) => {
    store.set({ selection: { kind: 'station', key: st.key } });
    if (!st.positionNotSet) scene?.focusOn(st.lon, st.lat);
  };
  bindTitle(store, pickStation);
  const controls = bindControls(store);
  bindLegend(store);
  bindTable(store, (key) => store.set({ selection: { kind: 'station', key } }));
  bindHoodsTable(store);
  void refreshSnapshot();
  if (store.get().layers.hoods) void refreshOuterField();

  // ---- terrain -----------------------------------------------------------------

  let terrain: TerrainData | null = null;
  let terrainError: string | null = null;
  try {
    terrain = await loadTerrain();
  } catch (err) {
    terrainError = errorText(err);
  }

  bindSources(store, terrain?.meta.attribution ?? null);
  bindTreeStatus(store);
  // Terrain elevation for the detail panel: the inner grid first, then the outer disc once it is loaded.
  const detailFrame = terrain ? { ...terrain.frame, elevationAt: (lon: number, lat: number) => (scene ? scene.elevationAt(lon, lat) : terrain.frame.elevationAt(lon, lat)) } : null;
  bindDetail({
    store,
    frame: detailFrame,
    // A clicked point counts one point and goes before the Model layer's refresh.
    loadPointEstimate: (lat, lon) => (pointBudget.request(Date.now(), 1, 'priority') ? loadPointEstimate(lat, lon) : Promise.reject(new Error(BUDGET_PAUSED_NOTE))),
    selectStation: (key) => store.set({ selection: { kind: 'station', key } }),
    clearSelection: () => store.set({ selection: null }),
  });

  // ---- 3D view ------------------------------------------------------------------

  const message = byId('stage-message');
  const needle = byId('compass-needle');
  byId('compass').addEventListener('click', () => scene?.resetNorth());
  /** The roads and rail could not be drawn: the switch is turned off with a plain reason, the legend line goes. */
  const linesFailed = (reason: string) => {
    store.set({ linesStatus: 'failed' });
    controls.failLayer('lines', reason);
  };
  /** The alleys and paths, the trails and the streams (bound once the scene exists): their shader is shared, so one failure turns all three off. */
  let extraLines: ExtraLinesBinding | null = null;
  /** The buildings could not be drawn: the switch is turned off with a plain reason. */
  const buildingsFailed = (reason: string) => {
    store.set({ buildingsStatus: 'failed' });
    controls.failLayer('buildings', reason);
  };
  const showFallback = (text: string, view: AppState['view']) => {
    message.textContent = text;
    message.hidden = false;
    drawer.show('table');
    store.set({ view, viewError: text });
    veil.lift(); // nothing to hide: the message and the table must show
  };

  if (!terrain) {
    showFallback(`The terrain map could not be loaded (${terrainError}). The readings are in the table in the settings.`, 'failed');
  } else if (!webglAvailable()) {
    showFallback('Your browser could not start WebGL, so the 3D map is unavailable. The readings are in the table in the settings.', 'no-webgl');
  } else {
    try {
      scene = new MapScene(byId('stage'), terrain, {
        onSelectStation: (key) => store.set({ selection: { kind: 'station', key } }),
        onSelectPoint: (lat, lon) => store.set({ selection: { kind: 'point', lat, lon } }),
        onHover: () => {},
        onViewBearing: (deg) => {
          needle.style.transform = `rotate(${(-deg).toFixed(1)}deg)`;
        },
        // A shader failure is final: a later count must not hide it.
        onTreesShown: (shown) => {
          if (store.get().trees.status !== 'failed') store.set({ trees: { status: 'ready', shown } });
        },
        onTreeShaderError: (reason) => store.set({ trees: { status: 'failed', reason: `the tree shader did not compile on this device (${reason})` } }),
        onForestShaderError: (reason) => store.set({ forest: { status: 'failed', reason } }),
        onLinesShaderError: (reason) => linesFailed(`their shader did not compile on this device: ${reason}`),
        onOpenSpaceShaderError: (what, reason) => openSpaceShaderFailed(store, controls, what, reason),
        onBuildingsShaderError: (reason) => buildingsFailed(`their shader did not compile on this device: ${reason}`),
        onExtraLinesShaderError: (reason) => extraLines?.failAll(reason),
        // The roads and buildings switches stay as they are: only the airports are missing (the scene has warned once).
        onAirportShaderError: () => store.set({ airportStatus: 'failed', airportNote: airportNote('their shader did not compile on this device') }),
        // The Neighborhoods switch stays as it is (part of the layer may still draw): the legend says what is missing.
        onHoodShaderError: (note) => store.set({ hoodsNote: note }),
      });
      store.set({ view: 'ready' });
      // A handle for measuring and checking the scene from the browser console during development; absent from the build.
      if (import.meta.env.DEV) (window as unknown as { __duluth?: unknown }).__duluth = { scene, store };
    } catch (err) {
      scene = null;
      showFallback(`The 3D map could not start (${errorText(err)}). The readings are in the table in the settings.`, 'failed');
    }
  }

  // ---- keep the scene in step with the state ------------------------------------

  const syncPins = (s: AppState) => {
    if (!scene) return;
    const stations = filterStations(s.snapshot?.stations ?? [], s.layers);
    const unplaced = scene.setStations(stations, scaleFor(s), s.unit, s.now);
    const prev = store.get().unplaced;
    if (unplaced.length !== prev.length || unplaced.some((u, i) => u.key !== prev[i]?.key)) store.set({ unplaced });
  };
  const syncHoods = (s: AppState) => {
    scene?.setHoodAverages(hoodAveragesFor(s), scaleFor(s), s.unit);
  };
  // The flags' wind: the station winds, and the model wind grid when the model field happens to be loaded.
  let syncedWind: Map<number, unknown> | null = null;
  const syncWind = (s: AppState) => {
    const wind = hoodWindFor(s);
    if (wind === syncedWind) return;
    syncedWind = wind;
    scene?.setHoodWind(wind);
  };
  const syncModel = (s: AppState) => {
    scene?.setModel(s.layers.model && s.field ? s.field : null, scaleFor(s));
  };
  /** The continuous field under the area fills: the outer grid corrected toward every station (also those on the outer disc). */
  const syncOuterField = (s: AppState) => {
    if (!scene) return;
    const count = scene.setOuterField(s.layers.hoods ? s.outerField : null, s.snapshot?.stations ?? [], scaleFor(s));
    if (count !== store.get().outerFieldStations) store.set({ outerFieldStations: count });
  };

  /** The falling snow and rain drift with the mean station wind; without any station wind the scene keeps its default. */
  const syncWeatherWind = (s: AppState) => {
    const wind = meanWeatherWind(s.snapshot?.stations ?? []);
    if (wind) scene?.setWeatherWind(wind);
  };

  // The property layer (issue #55): its own switch, panel and card; nothing loads until the switch is turned on.
  // The parks and the paper lanes (issue #55): two switches, off at start; each file is read the first time its switch is turned on.
  if (scene && terrain) bindOpenSpace({ store, scene, grid: terrain.meta, controls });
  // The alleys and paths, the trails and the streams: three switches, each loading its file the first time it is turned on.
  if (scene && terrain) extraLines = bindExtraLines({ store, scene, terrainMeta: terrain.meta });
  if (scene)
    bindProperty({
      store,
      scene,
      closeSheetIfNarrow: () => {
        if (window.matchMedia('(max-width: 719px)').matches) drawer.close();
      },
    });

  if (scene) {
    scene.setExaggeration(store.get().exaggeration);
    scene.setWeather(store.get().weather);
    syncWeatherWind(store.get());
    syncPins(store.get());
    syncModel(store.get());
    scene.setPhotoVisible(store.get().layers.photo);
    scene.setTreesVisible(store.get().layers.trees);
    scene.setHoodsVisible(store.get().layers.hoods);
    scene.setLinesVisible(store.get().layers.lines);
    scene.setBuildingsVisible(store.get().layers.buildings);
    store.subscribe((n, p) => {
      if (!scene) return;
      const filtersChanged = n.layers.agency !== p.layers.agency || n.layers.citizen !== p.layers.citizen || n.layers.water !== p.layers.water;
      if (n.snapshot !== p.snapshot || n.unit !== p.unit || filtersChanged) syncPins(n);
      if (n.exaggeration !== p.exaggeration) scene.setExaggeration(n.exaggeration);
      if (n.layers.photo !== p.layers.photo) scene.setPhotoVisible(n.layers.photo);
      if (n.layers.trees !== p.layers.trees) scene.setTreesVisible(n.layers.trees);
      if (n.layers.hoods !== p.layers.hoods) scene.setHoodsVisible(n.layers.hoods);
      if (n.layers.lines !== p.layers.lines) scene.setLinesVisible(n.layers.lines);
      if (n.layers.buildings !== p.layers.buildings) scene.setBuildingsVisible(n.layers.buildings);
      if (n.snapshot !== p.snapshot || n.unit !== p.unit || n.hoodsData !== p.hoodsData) syncHoods(n);
      if (n.snapshot !== p.snapshot || n.hoodsData !== p.hoodsData || n.field !== p.field) syncWind(n);
      if (n.selection !== p.selection) scene.setSelection(n.selection);
      if (n.weather !== p.weather) scene.setWeather(n.weather);
      if (n.snapshot !== p.snapshot) syncWeatherWind(n);
      const modelInputs = n.layers.model !== p.layers.model || n.field !== p.field || n.snapshot !== p.snapshot || n.unit !== p.unit;
      if (modelInputs && (n.layers.model || p.layers.model)) syncModel(n);
      const outerInputs = n.layers.hoods !== p.layers.hoods || n.outerField !== p.outerField || n.snapshot !== p.snapshot || n.unit !== p.unit;
      if (outerInputs && (n.layers.hoods || p.layers.hoods)) syncOuterField(n);
      if (n.layers.hoods && !p.layers.hoods && isDue(Date.now(), lastOuterFieldAttempt, OUTER_FIELD_EVERY_MS, document.hidden)) void refreshOuterField();
    });
  }

  // The outer disc loads after the inner map is on screen. If it fails, the map stays as it is: one warning, no banner.
  if (scene && terrain) {
    const t = terrain;
    // The aerial photo of the inner map. A failure is one warning: the map keeps its plain colours. The veil
    // waits for it (or its failure) so the texture does not pop in after the veil lifts.
    loadPhoto('duluth-photo', t.meta)
      .then((photo) => scene?.setPhoto(photo.pixels))
      .catch((err: unknown) => console.warn(`The aerial photo could not be added (${errorText(err)}); showing the map in plain colours.`))
      .finally(() => veil.settle('photo'));
    // The outer disc's elevation grid; the outer disc, its photo and the outer canopy map all wait for it.
    const outerTerrain = loadOuterTerrain(t.frame);
    // The forest texture: the canopy maps the ground shader draws forest from, and the scene generates the tree sprites from (no
    // tree file). Both must load (the outer one only when there is an outer disc); on any failure the map stays without forest
    // and trees, and the status lines say why.
    const innerCanopy = loadCanopyMap('duluth-canopy', t.meta);
    const outerCanopy = outerTerrain.then((outer) => loadCanopyMap('duluth-outer-canopy', outer.meta));
    const forestLoaded = Promise.allSettled([innerCanopy, outerTerrain, outerCanopy])
      .then(([inner, outerGrid, outer]) => {
        if (inner.status === 'rejected') throw inner.reason;
        let outerMap = null;
        if (outerGrid.status === 'fulfilled') {
          if (outer.status === 'rejected') throw outer.reason;
          outerMap = outer.value;
        }
        const why = scene ? scene.setForest(inner.value, outerMap) : 'the 3D map was not there to draw it';
        if (why) throw new Error(why);
        if (store.get().forest.status === 'loading') store.set({ forest: { status: 'ready' } });
      })
      .catch((err: unknown) => {
        console.warn(`The forest texture could not be added (${errorText(err)}); showing the map without forest and tree sprites.`);
        store.set({ forest: { status: 'failed', reason: errorText(err) } });
        if (store.get().trees.status === 'loading') store.set({ trees: { status: 'failed', reason: `the canopy map is missing (${errorText(err)})` } });
      });
    // The veil waits for the canopy maps (or their failure), so the forest does not pop in after it lifts.
    void forestLoaded.then(() => veil.settle('trees'));
    // The outer disc, then its photo. The outer photo does not hold the veil.
    void (async () => {
      try {
        const outer = await outerTerrain;
        scene?.setOuterTerrain(outer);
        syncPins(store.get()); // stations beyond the inner map now have ground to stand on
        syncOuterField(store.get());
        veil.settle('outer');
        try {
          const photo = await loadPhoto('duluth-outer-photo', outer.meta);
          scene?.setOuterPhoto(photo.pixels);
        } catch (err) {
          console.warn(`The outer aerial photo could not be added (${errorText(err)}); showing the outer terrain in plain colours.`);
        }
      } catch (err) {
        console.warn(`The outer terrain could not be added (${errorText(err)}); showing the map without it.`);
        store.set({ outerTerrainNote: outerTerrainNote(errorText(err)) });
        veil.settle('outer');
      }
    })();
    // The map is drawn and holds whatever readings have arrived so far.
    veil.settle('map');
  }

  if (terrain) {
    // The neighborhoods: fills in the ground and a flag on a pole for each. A failure is one warning; the switch says so.
    const hoodFrame = terrain.frame;
    loadNeighborhoods(terrain.meta)
      .then((file) => {
        const made = scene?.setNeighborhoods(file.neighborhoods);
        // eslint-disable-next-line no-console -- dev-only layer report, behind import.meta.env.DEV
        if (import.meta.env.DEV && made) console.info('neighborhoods', made);
        // The terrain's own heights (inner grid, then the outer disc once loaded) rank the stations for an area with none inside.
        const frame = hoodFrame;
        const elevationAt = (lon: number, lat: number) => (scene ? scene.elevationAt(lon, lat) : frame.elevationAt(lon, lat));
        store.set({ hoodsData: { neighborhoods: file.neighborhoods, grid: file.grid, elevationAt }, hoodsStatus: 'ready' });
      })
      .catch((err: unknown) => {
        console.warn(`The neighborhoods could not be added (${errorText(err)}); showing the map without them.`);
        store.set({ hoodsStatus: 'failed' });
        controls.failLayer('hoods', errorText(err));
      });
    // The highways, railroads and bridges. A failure is one warning; the switch says so.
    loadLines(terrain.meta)
      .then((file) => {
        if (!scene) throw new Error('the 3D map is not there to draw them');
        const made = scene.setLines(file);
        // eslint-disable-next-line no-console -- dev-only layer report, behind import.meta.env.DEV
        if (import.meta.env.DEV && made) console.info('lines', made);
        if (store.get().linesStatus === 'loading') store.set({ linesStatus: 'ready' });
      })
      .catch((err: unknown) => {
        console.warn(`The roads and railroads could not be added (${errorText(err)}); showing the map without them.`);
        linesFailed(errorText(err));
      });
    // The buildings, after the terrain like the roads. A failure is one warning; the switch says so.
    loadBuildings(terrain.meta)
      .then((file) => {
        if (!scene) throw new Error('the 3D map is not there to draw them');
        const made = scene.setBuildings(file);
        // eslint-disable-next-line no-console -- dev-only layer report, behind import.meta.env.DEV
        if (import.meta.env.DEV && made) console.info('buildings', made);
        if (store.get().buildingsStatus === 'loading') store.set({ buildingsStatus: 'ready' });
      })
      .catch((err: unknown) => {
        console.warn(`The buildings could not be added (${errorText(err)}); showing the map without them.`);
        buildingsFailed(errorText(err));
      });
    // The airports: runways with the roads, the modelled buildings with the buildings. A failure is one warning; the rest of the map
    // and both switches go on without them.
    loadAirports(terrain.meta)
      .then((file) => {
        if (!scene) throw new Error('the 3D map is not there to draw them');
        const made = scene.setAirports(file);
        // eslint-disable-next-line no-console -- dev-only layer report, behind import.meta.env.DEV
        if (import.meta.env.DEV && made) console.info('airports', made);
        if (store.get().airportStatus === 'loading') store.set({ airportStatus: 'ready' });
      })
      .catch((err: unknown) => {
        console.warn(`The airports could not be added (${errorText(err)}); showing the map without them.`);
        store.set({ airportStatus: 'failed', airportNote: airportNote(errorText(err)) });
      });
  } else {
    store.set({ hoodsStatus: 'failed', linesStatus: 'failed', buildingsStatus: 'failed', airportStatus: 'failed' });
  }

  // The model layer is fetched the first time it is switched on.
  store.subscribe((n, p) => {
    if (n.layers.model && !p.layers.model && (!n.field || isDue(Date.now(), lastFieldAttempt, MODEL_EVERY_MS, document.hidden))) {
      void refreshField();
    }
  });

  // ---- my location ---------------------------------------------------------------
  // The device's position lives in memory only: it goes into the store and the scene, never into a URL, a request,
  // storage or the console.

  const locateButton = byId<HTMLButtonElement>('locate-toggle');
  if (!terrain || !scene) {
    // Without the 3D map there is no ground to stand on and no marker to draw.
    locateButton.hidden = true;
  } else {
    const frame = terrain.frame;
    const locator = createLocator({
      api: (typeof navigator !== 'undefined' ? (navigator.geolocation as GeoApi | undefined) : undefined) ?? null,
      contains: (lon, lat) => frame.contains(lon, lat),
      now: () => Date.now(),
      ...(typeof navigator !== 'undefined' && navigator.permissions ? { permissions: navigator.permissions } : {}),
      onChange: (location) => store.set({ location }),
    });
    bindLocateUi({
      store,
      locator,
      elevationAt: (lon, lat) => (scene ? scene.elevationAt(lon, lat) : frame.elevationAt(lon, lat)),
      selectStation: (key) => store.set({ selection: { kind: 'station', key } }),
      environment: { userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints },
    });
    const narrowScreen = window.matchMedia('(max-width: 719px)');
    let focused = false; // the view moves to the person once per run, on the first fix inside the map
    store.subscribe((n, p) => {
      if (n.location === p.location) return;
      const loc = n.location;
      if (loc.status === 'tracking') {
        scene?.setUserLocation({ lon: loc.lon, lat: loc.lat, accuracyM: loc.accuracyM });
        if (!focused) {
          focused = true;
          scene?.focusOn(loc.lon, loc.lat);
        }
      } else {
        scene?.setUserLocation(null);
        if (loc.status === 'idle' || loc.status === 'denied' || loc.status === 'unavailable') focused = false;
      }
      // On a phone the open menu would cover the card, so starting closes it (as selecting a station does).
      if (loc.status === 'asking' && narrowScreen.matches && drawer.isOpen()) drawer.close();
    });
    document.addEventListener('visibilitychange', () => locator.setHidden(document.hidden));
  }

  // ---- keyboard, timers, visibility ---------------------------------------------

  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    // The open sheet steps back or closes first; only then does Escape clear the selection (and close the detail).
    if (drawer.closeFromEscape()) return;
    if (store.get().selection) store.set({ selection: null });
  });
  setInterval(tick, TICK_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) tick();
  });
}

void main();
