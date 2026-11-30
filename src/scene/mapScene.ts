/**
 * The three.js map: renderer, camera, controls, terrain, pins, labels, neighborhood flags, picking.
 * Renders on demand: a frame is drawn only when the camera, data or labels change, or while the flags are shown and animate.
 */

import {
  CanvasTexture,
  CircleGeometry,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Raycaster,
  RingGeometry,
  Scene,
  SRGBColorSpace,
  type Object3D,
  type ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import type { ModelField, OuterModelField, Station } from '../contract';
import { createTerrainFrame, globalPxToLonLat, type TerrainFrame } from '../geo';
import { fieldTexels } from './outerField';
import { setFieldTexture } from './fieldTexture';
import type { Unit } from '../ui/format';
import type { ColorScale } from './colorScale';
import { declutter } from './declutter';
import { averagesAreDrawing, hoodFailureNote } from './pinVisibility';
import { buildOuterGeometry, pixelSizeKm, RIM_START_FRACTION, rimAlpha, type OuterTerrainData } from './outer';
import { EXAGGERATION_DEFAULT } from '../ui/exaggeration';
import { PinLayer, type Projector } from './pins';
import { PlaceLayer, placesCoveredByAreas } from './places';
import { LocationMarker, focusPose, type UserLocation } from './locationMarker';
import {
  fitGroundDistance,
  START_EAST,
  START_ELEVATION_DEG,
  START_FIT_MARGIN,
  START_LOOK_BEARING_DEG,
  START_MAX_GROUND_DISTANCE_KM,
  START_MIN_GROUND_DISTANCE_KM,
  START_WEST,
  startPose,
} from './startView';
import { fitsTextureLimit } from './photo';
import { hillshade, paintTerrain, sampleField, type PhotoPixels } from './shade';
import { buildTerrainGeometries, type TerrainData } from './terrain';
import { TREE_SHADER_MARKER, TreeLayer, lightDirection, readCanopyPixels, treeAffine } from './trees';
import { FOREST_SHADER_MARKER, canopyGridMismatch, type CanopyMap, type ForestSwitches, type ForestUniforms } from './forest';
import { applyGroundStages } from './groundStages';
import { HOOD_SHADER_MARKER, hoodBlockHasError, makeHoodUniforms, makeOverlayTarget, paintOverlay, type HoodUniforms, type OverlayTarget } from './hoodOverlay';
import { HOOD_SIGN_SHADER_MARKER, HoodSignLayer, OBSTACLE_RADIUS_KM, tallestBuildingNear } from './hoodSigns';
import { createTicker } from './animation';
import type { HoodWind } from './hoods';
import { overlayStyles } from './hoods';
import { NEIGHBORHOOD_QUANTUM, type Neighborhood, type NeighborhoodMean } from './neighborhoodData';
import { LINE_SHADER_MARKER, LineLayer, type LineLayerStats } from './lineLayer';
import { OPEN_SPACE_RIBBON_MARKER, PaperLanesLayer, ParksLayer, type OpenSpaceLayerStats } from './openSpace';
import type { PaperLanesJson, ParksJson } from './openSpaceData';
import { OPEN_SPACE_SHADER_MARKER, makeOpenSpaceUniforms, openSpaceBlockHasError, paintParks, parkLakeY, type OpenSpaceUniforms } from './openSpaceOverlay';
import type { LinesJson } from './lineData';
import { EXTRA_LINE_SHADER_MARKER, ExtraLineLayer, type ExtraLineStats } from './extraLineLayer';
import type { ExtraLayerKey, ExtraLinesJson } from './extraLineData';
import type { BuildingData } from './buildingData';
import { BUILDING_SHADER_MARKER, BuildingLayer } from './buildings';
import { AIRPORT_SHADER_MARKER, AirportLayer, type AirportLayerStats } from './airport';
import type { AirportsJson } from './airportData';
import { windToVector } from '../data/wind';
import { WEATHER_OFF, parseHex, particlesAllowed, skyColour, toHex, toLevel, weatherOn, weatherParams, type Weather } from './weather';
import { WX_GROUND_MARKER, addWeatherFog, applyWeatherFog, makeWeatherUniforms, type WeatherUniforms } from './weatherGlsl';
import { WX_PARTICLE_MARKER, WeatherParticles } from './weatherParticles';

export const DEFAULT_EXAGGERATION = EXAGGERATION_DEFAULT;

/** Fallback for the scene background; the page's `--sky` custom property is the source of truth. */
const BACKGROUND = '#87ceeb';
const SKIRT_COLOR = '#151c22';
const CLICK_SLOP_PX = 5;
const LABEL_PASS_MS = 150;
/** Far enough to see the whole disc (diameter about 140 km) from the farthest zoom-out. */
const MAX_DISTANCE_KM = 260;
const CAMERA_FAR_KM = 700;
/** The transparent outer mesh draws before every other transparent object (pins, markers), so they composite over it. */
const OUTER_RENDER_ORDER = -10;
/** Lake Superior's level, metres, when the terrain does not carry one. */
const LAKE_LEVEL_M = 183;
/** The drift until `setWeatherWind` gives the real mean wind: a light westerly. */
const DEFAULT_WEATHER_WIND = { speedMs: 3, fromDeg: 270 } as const;

/** A canvas the terrain is painted into, and the texture that shows it. */
interface PaintTarget {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: CanvasTexture;
}

export type Selection = { kind: 'station'; key: string } | { kind: 'point'; lat: number; lon: number } | null;

export interface SceneHandlers {
  onSelectStation(key: string): void;
  onSelectPoint(lat: number, lon: number): void;
  onHover(key: string | null): void;
  /** Compass bearing the camera looks toward, degrees. Called when it changes. */
  onViewBearing(deg: number): void;
  /** How many trees are drawn: called when the tree layer starts and when the outer trees join. */
  onTreesShown?(shown: number): void;
  /** The tree shader failed to compile or link on this device; `reason` is the first line of the driver's log. */
  onTreeShaderError?(reason: string): void;
  /** The ground's forest stage failed to compile or link; the map went back to the plain ground and full-size sprites. */
  onForestShaderError?(reason: string): void;
  /** The road and rail shader failed to compile or link; the layer is hidden. `reason` is the first line of the driver's log. */
  onLinesShaderError?(reason: string): void;
  /** The shader of the extra line layers (alleys and paths, trails, streams) failed to compile or link; they are hidden. */
  onExtraLinesShaderError?(reason: string): void;
  /**
   * The parks' ground tint (`what` 'fill') or the park and paper-lane ribbons (`what` 'ribbons') failed to compile or link. A failed fill drops only the
   * tint (the outlines stay); failed ribbons hide both layers. `reason` is the first line of the driver's log.
   */
  onOpenSpaceShaderError?(what: 'fill' | 'ribbons', reason: string): void;
  /** The building shader failed to compile or link; the layer is hidden. `reason` is the first line of the driver's log. */
  onBuildingsShaderError?(reason: string): void;
  /** The airport shader (ground or models) failed to compile or link; the airports are hidden. `reason` is the first line of the log. */
  onAirportShaderError?(reason: string): void;
  /**
   * The neighborhood colours (the ground stage) or the flags failed to compile; the map keeps drawing. `note` is the plain-words
   * line for the Neighborhoods layer (`hoodFailureNote`, covering both stages as they stand now), `reason` the first line of the log.
   */
  onHoodShaderError?(note: string, reason: string): void;
}

export class MapScene {
  private readonly renderer: WebGLRenderer;
  private readonly labelRenderer: CSS2DRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(40, 1, 0.05, CAMERA_FAR_KM);
  private readonly controls: OrbitControls;
  private readonly terrainGroup = new Group();
  private readonly terrainMesh: Mesh;
  private readonly skirtMesh: Mesh;
  /** The skirt's textured material once the outer disc exists; it takes the inner ground's stages so a sliver of wall matches the ground beside it. */
  private skirtGround: MeshBasicMaterial | null = null;
  private outer: {
    mesh: Mesh;
    data: OuterTerrainData;
    frame: TerrainFrame;
    material: MeshBasicMaterial;
    shade: Float32Array;
    plain: PaintTarget;
    photo: { pixels: PhotoPixels; target: PaintTarget } | null;
  } | null = null;
  private readonly pins: PinLayer;
  private readonly places: PlaceLayer;
  private readonly marker = new Group();
  /** The inner terrain's plain (no photo) texture; always exists. */
  private readonly plain: PaintTarget;
  /** The inner photo and the texture it is painted into, once loaded and accepted. */
  private innerPhoto: { pixels: PhotoPixels; target: PaintTarget } | null = null;
  private readonly terrainMaterial: MeshBasicMaterial;
  /** Materials that show the inner terrain's texture (the top surface, and the skirt once the outer disc is added). */
  private readonly innerTextured: MeshBasicMaterial[] = [];
  private photoVisible = true;
  /** The simulated tree cover; not part of the y-scaled terrain group (that would stretch the trees). Not pickable. */
  private trees: TreeLayer | null = null;
  private treesVisible = true;
  /** Switches shared by every forest material (one object each, so one assignment reaches them all). */
  private readonly forestSwitches: ForestSwitches;
  /** The canopy maps, once accepted; `outer` waits here until the outer disc exists. Null: no forest stage (the fallback). */
  private forest: { inner: CanopyMap; innerUniforms: ForestUniforms; outer: CanopyMap | null; outerApplied: boolean } | null = null;
  /** The neighborhood overlay's uniforms, shared by the inner ground and the tree sprites. */
  private readonly hoodUniforms: HoodUniforms = makeHoodUniforms();
  /** The neighborhoods, their overlay canvas and their flags, once loaded. */
  private hoods: { list: readonly Neighborhood[]; overlay: OverlayTarget; labels: HoodSignLayer; painted: string } | null = null;
  /** The building records, kept so the flags' poles can rise over the tallest building near each anchor. */
  private buildingRecords: BuildingData['records'] | null = null;
  /** False once the flag shaders failed to compile: the flags stay hidden, the fills stay. */
  private signsOk = true;
  /** Animates the flags only while they are shown and the page is visible; the map otherwise renders on demand. */
  private readonly ticker = createTicker({ requestRender: () => this.requestRender() });
  /** False once the overlay stage failed to compile: the ground goes on without it. */
  private hoodStageOk = true;
  private hoodsVisible = true;
  /** Highways, railroads and bridges, once loaded; in the terrain group, so they follow the exaggeration. */
  private lines: LineLayer | null = null;
  private linesVisible = true;
  /** False once the ribbon shader failed: the layer stays hidden. */
  private linesOk = true;
  /** The extra line layers (alleys and paths, trails, streams), each once loaded and each off until its switch is turned on; in the terrain group. */
  private readonly extraLines = new Map<ExtraLayerKey, ExtraLineLayer>();
  private readonly extraLinesVisible: Record<ExtraLayerKey, boolean> = { streets: false, ways: false, trails: false, streams: false };
  /** False once the extra lines' shader failed: they stay hidden. */
  private extraLinesOk = true;
  /** The parks (outlines, and the ground tint through the `space` stage) and the paper lanes, once loaded; both off until their switch is turned on. */
  private parks: { layer: ParksLayer; overlay: OverlayTarget } | null = null;
  private paperLanes: PaperLanesLayer | null = null;
  private parksVisible = false;
  private paperLanesVisible = false;
  private readonly spaceUniforms: OpenSpaceUniforms = makeOpenSpaceUniforms();
  /** False once the park tint stage failed to compile: the ground goes on without it. */
  private spaceStageOk = true;
  /** False once the park and lane ribbon shader failed: both layers stay hidden. */
  private openSpaceRibbonsOk = true;
  /** The buildings, once loaded; not in the terrain group (the shader applies the exaggeration, so heights are not stretched like hills). */
  private buildings: BuildingLayer | null = null;
  private buildingsVisible = true;
  /** False once the building shader failed: the layer stays hidden. */
  private buildingsOk = true;
  /** The airports, once loaded: the ground goes with the roads switch, the models with the buildings switch. In the terrain group. */
  private airport: AirportLayer | null = null;
  /** The airport file, kept so the trees keep out of its buildings and pavement. */
  private airportData: AirportsJson | null = null;
  /** False once an airport shader failed: the airports stay hidden. */
  private airportOk = true;
  /** The weather: one uniforms object shared by every material, the state set by hand, the drift and the falling particles. */
  private readonly wx: WeatherUniforms = makeWeatherUniforms();
  private weather: Weather = { ...WEATHER_OFF };
  private weatherWind: { speedMs: number; fromDeg: number } = { ...DEFAULT_WEATHER_WIND };
  private readonly particles: WeatherParticles;
  /** False once the ground's weather stage failed to compile: the ground goes on without snow and wet (fog stays on the rest). */
  private wxGroundOk = true;
  private readonly reduceMotion: boolean;
  /** The page's own sky colour and theme colour, restored when the weather is off. */
  private readonly skyBase: string;
  private readonly themeBase: string | null;
  private pxPerRad = 1000;
  private readonly shade: Float32Array;
  private readonly colLon: Float64Array;
  private readonly rowLat: Float64Array;
  private readonly resizeObserver: ResizeObserver;
  private readonly raycaster = new Raycaster();
  private readonly tmp = new Vector3();

  private exaggeration = DEFAULT_EXAGGERATION;
  private field: ModelField | null = null;
  /** The continuous temperature field's last inputs (kept so it is built when the outer disc arrives) and its station count. */
  private outerFieldInput: { model: OuterModelField; stations: readonly Station[]; scale: ColorScale } | null = null;
  private outerFieldStations: number | null = null;
  private fieldTemps: Float32Array | null = null;
  private fieldTempsFor: ModelField | null = null;
  private scale: ColorScale | null = null;
  private selection: Selection = null;
  private hoveredKey: string | null = null;

  private width = 1;
  private height = 1;
  private frameQueued = false;
  private passTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPass = 0;
  private lastBearing = Number.NaN;
  private downAt: { x: number; y: number } | null = null;
  private disposed = false;

  readonly step: number;
  readonly vertexCount: number;
  /** Set once the outer disc is added. */
  outerStats: { step: number; vertexCount: number; triangleCount: number } | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly terrain: TerrainData,
    private readonly handlers: SceneHandlers,
  ) {
    const sun = lightDirection();
    this.forestSwitches = {
      uForestOn: { value: 1 },
      uRecolour: { value: 1 },
      uExag: { value: DEFAULT_EXAGGERATION },
      uSun: { value: new Vector3(sun[0], sun[1], sun[2]) },
    };
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer = new WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(dpr);
    this.renderer.debug.onShaderError = this.onShaderError;
    this.renderer.domElement.className = 'gl';
    container.appendChild(this.renderer.domElement);

    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.domElement.className = 'labels';
    this.labelRenderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(this.labelRenderer.domElement);

    // The same sky blue as the page behind the browser's bars, so the map's faded rim blends into it.
    const sky = getComputedStyle(document.documentElement).getPropertyValue('--sky').trim();
    this.skyBase = parseHex(sky) ? sky : BACKGROUND;
    this.themeBase = document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null;
    this.scene.background = new Color(sky || BACKGROUND);

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reduceMotion = reduceMotion;
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !reduceMotion;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = 1.45;
    this.controls.minDistance = 1.5;
    this.controls.maxDistance = MAX_DISTANCE_KM;
    this.controls.zoomSpeed = 0.8;

    // Terrain: geometry, texture, material.
    const { frame, meta } = terrain;
    const geos = buildTerrainGeometries(terrain);
    this.step = geos.step;
    this.vertexCount = geos.vertexCount;

    this.plain = this.makeTarget(meta.width, meta.height, 'terrain');

    this.shade = hillshade(terrain.heights, meta.width, meta.height, frame.kmPerPx * 1000);
    this.colLon = new Float64Array(meta.width);
    this.rowLat = new Float64Array(meta.height);
    for (let i = 0; i < meta.width; i++) this.colLon[i] = globalPxToLonLat(meta.originPx.x + i + 0.5, meta.originPx.y, meta.zoom).lon;
    for (let j = 0; j < meta.height; j++) this.rowLat[j] = globalPxToLonLat(meta.originPx.x, meta.originPx.y + j + 0.5, meta.zoom).lat;
    this.paint();

    // DoubleSide: cheap insurance against a winding mistake hiding the whole map.
    this.terrainMaterial = new MeshBasicMaterial({ map: this.plain.texture, side: DoubleSide });
    this.innerTextured.push(this.terrainMaterial);
    this.terrainMesh = new Mesh(geos.top, this.terrainMaterial);
    this.skirtMesh = new Mesh(geos.skirt, new MeshBasicMaterial({ color: SKIRT_COLOR, side: DoubleSide }));
    this.terrainGroup.add(this.terrainMesh, this.skirtMesh);
    this.terrainGroup.scale.y = this.exaggeration;
    this.scene.add(this.terrainGroup);
    // The weather from the start (off: no visible change): the ground's stage, the skirt's fog, the falling particles.
    this.setWeatherExaggeration(this.exaggeration);
    this.applyInnerStages();
    applyWeatherFog(this.skirtMesh.material as MeshBasicMaterial, this.wx, 'skirt');
    this.particles = new WeatherParticles(this.wx);
    this.particles.setWind(windToVector(this.weatherWind.speedMs, this.weatherWind.fromDeg));
    this.scene.add(this.particles.group);
    this.ticker.add(this.particles);

    this.pins = new PinLayer(frame);
    this.places = new PlaceLayer(frame, this.exaggeration);
    this.scene.add(this.pins.group, this.places.group);

    // Selected-point marker: a flat ring and a dot lying on the ground.
    const markerMat = new MeshBasicMaterial({ color: '#5cc8ff', side: DoubleSide, transparent: true, depthTest: false });
    const ringMesh = new Mesh(new RingGeometry(0.32, 0.44, 48), markerMat);
    const dotMesh = new Mesh(new CircleGeometry(0.1, 24), markerMat);
    ringMesh.rotation.x = -Math.PI / 2;
    dotMesh.rotation.x = -Math.PI / 2;
    this.marker.add(ringMesh, dotMesh);
    this.marker.renderOrder = 20;
    ringMesh.renderOrder = 20;
    dotMesh.renderOrder = 20;
    this.marker.visible = false;
    this.scene.add(this.marker);

    // Camera: looking due north at Duluth's hillside, backed off until West Duluth to Endion fits this screen.
    const west = frame.lonLatToWorld(START_WEST.lon, START_WEST.lat);
    const east = frame.lonLatToWorld(START_EAST.lon, START_EAST.lat);
    const lookAt = { x: (west.x + east.x) / 2, z: (west.z + east.z) / 2 };
    const aspect = container.clientWidth > 0 && container.clientHeight > 0 ? container.clientWidth / container.clientHeight : 1.6;
    const groundDistance = fitGroundDistance(
      [west, east],
      lookAt,
      START_LOOK_BEARING_DEG,
      START_ELEVATION_DEG,
      this.camera.fov,
      aspect,
      START_FIT_MARGIN,
      START_MIN_GROUND_DISTANCE_KM,
      START_MAX_GROUND_DISTANCE_KM,
    );
    const pose = startPose(lookAt, START_LOOK_BEARING_DEG, groundDistance, START_ELEVATION_DEG);
    const looked = frame.worldToLonLat(lookAt.x, lookAt.z);
    const lookedKm = (frame.elevationAt(looked.lon, looked.lat) ?? meta.waterLevelM ?? 200) / 1000;
    this.controls.target.set(lookAt.x, lookedKm * this.exaggeration, lookAt.z);
    this.camera.position.set(pose.camera.x, this.controls.target.y + pose.heightAboveTargetKm, pose.camera.z);
    this.controls.update();

    this.controls.addEventListener('change', this.onControlsChange);
    this.controls.addEventListener('end', () => this.requestRender());
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerleave', this.onPointerLeave);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  // ---- public API --------------------------------------------------------

  /** Show these stations. Returns those that cannot be placed on the baked terrain. */
  setStations(stations: readonly Station[], scale: ColorScale, unit: Unit, now: Date): Station[] {
    this.scale = scale;
    const unplaced = this.pins.setData(stations, scale, unit, now);
    this.pins.setSelected(this.selection?.kind === 'station' ? this.selection.key : null);
    if (this.hoveredKey && !this.pins.has(this.hoveredKey)) this.setHovered(null);
    this.labelPass();
    this.requestRender();
    return unplaced;
  }

  setExaggeration(f: number): void {
    const prev = this.exaggeration;
    this.exaggeration = f;
    this.terrainGroup.scale.y = f;
    this.pins.setExaggeration(f);
    this.places.setExaggeration(f);
    this.trees?.setExaggeration(f);
    this.buildings?.setExaggeration(f);
    this.lines?.setExaggeration(f);
    this.airport?.setExaggeration(f);
    this.hoods?.labels.setExaggeration(f);
    this.forestSwitches.uExag.value = f;
    this.setWeatherExaggeration(f);
    // Keep the ground under the camera target where it was on screen.
    const dy = this.controls.target.y * (f / prev) - this.controls.target.y;
    this.controls.target.y += dy;
    this.camera.position.y += dy;
    this.placeMarker();
    this.markLabelsDirty();
    this.requestRender();
  }

  setSelection(sel: Selection): void {
    this.selection = sel;
    this.pins.setSelected(sel?.kind === 'station' ? sel.key : null);
    this.placeMarker();
    this.labelPass();
    this.requestRender();
  }

  /** The model layer: pass a field to colour the ground by it, or null for the plain map. */
  setModel(field: ModelField | null, scale: ColorScale): void {
    this.field = field;
    this.scale = scale;
    // The temperature colours must stay readable: keep the crown shading, drop the forest palette.
    this.forestSwitches.uRecolour.value = field ? 0 : 1;
    // Sprites would fight the temperature colours: they hide while the model layer is on (the ground keeps its crown relief).
    this.trees?.setVisible(this.treesVisible && !field);
    this.paint();
    this.requestRender();
  }

  /**
   * The continuous temperature field under the area fills (tempField.ts): the outer model grid corrected toward these stations,
   * coloured by `scale`, on the inner ground and the outer disc. Null takes it off (the ground looks as it did without it). Built
   * now when the outer disc exists, else when it arrives. Returns how many stations corrected the field, or null when none shows.
   */
  setOuterField(model: OuterModelField | null, stations: readonly Station[], scale: ColorScale): number | null {
    this.outerFieldInput = model ? { model, stations, scale } : null;
    this.buildOuterField();
    return this.outerFieldStations;
  }

  private buildOuterField(): void {
    const input = this.outerFieldInput;
    const o = this.outer;
    if (!input || !o) {
      setFieldTexture(this.hoodUniforms, null, 0);
      this.outerFieldStations = null;
      this.requestRender();
      return;
    }
    const texels = fieldTexels({
      model: input.model,
      stations: input.stations,
      radiusKm: o.data.radiusKm,
      worldToLonLat: (x, z) => this.terrain.frame.worldToLonLat(x, z),
      groundM: (lon, lat) => this.elevationAt(lon, lat),
      colour: (c) => input.scale.rgbAtC(c),
    });
    setFieldTexture(this.hoodUniforms, texels, o.data.radiusKm);
    this.outerFieldStations = texels.stationCount;
    this.requestRender();
  }

  /**
   * Add the wider, coarser disc around the map. Called once, after the inner terrain is on screen.
   * The mesh joins the terrain group, so it shares the vertical exaggeration.
   */
  setOuterTerrain(data: OuterTerrainData): void {
    if (this.disposed || this.outer) return;
    const { width, height } = data.meta;
    const built = buildOuterGeometry(this.terrain.frame, data);

    // Same hillshade and colour functions as the inner terrain; the cell size is the outer grid's own,
    // so the relief reads the same. The model layer covers the inner map only.
    const shade = hillshade(data.heights, width, height, pixelSizeKm(this.terrain.frame, data.meta.zoom) * 1000);
    const plain = this.makeTarget(width, height, 'outer terrain');
    this.fillTarget(plain, paintTerrain({ width, height, heights: data.heights, hillshade: shade, waterLevelM: data.meta.waterLevelM }), width, height);

    // Per-vertex alpha (the colour attribute's 4th component) carries the soft rim. Blended, but it still
    // writes depth: the surface hides its own far side, and a transparent mesh with depthWrite off would
    // paint ridges in index order. The polygon offset makes the inner mesh win any depth tie in the overlap.
    const material = new MeshBasicMaterial({
      map: plain.texture,
      vertexColors: true,
      transparent: true,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    applyGroundStages(material, { forest: null, hood: null, weather: this.wxGroundStage() }, 'outer');
    const mesh = new Mesh(built.geometry, material);
    mesh.renderOrder = OUTER_RENDER_ORDER;
    this.terrainGroup.add(mesh);
    // Where the outer surface lies a little below the inner edge, the skirt wall shows. Give it the colour of
    // the terrain at the edge (land or water) instead of the dark block colour, so it reads as ground, not an outline.
    const darkSkirt = this.skirtMesh.material;
    const skirtMaterial = new MeshBasicMaterial({ map: this.activeTarget().texture, side: DoubleSide });
    this.skirtGround = skirtMaterial; // its weather, forest and neighborhood stages come with the inner ground's (`applyInnerStages`)
    this.skirtMesh.material = skirtMaterial;
    this.innerTextured.push(skirtMaterial);
    if (!Array.isArray(darkSkirt)) darkSkirt.dispose();
    this.outer = { mesh, data, frame: createTerrainFrame(data.meta, data.heights), material, shade, plain, photo: null };
    this.outerStats = { step: built.step, vertexCount: built.vertexCount, triangleCount: built.triangleCount };
    this.attachOuterTrees();
    this.attachOuterForest();
    this.applyAllGroundStages(); // the outer disc takes the neighborhood stage too (the field and its water test)
    // A station beyond the inner terrain stands on the outer disc, inside the part of it that shows (the rim fades out at R).
    const discR = data.radiusKm * RIM_START_FRACTION;
    this.pins.setOuterGround((lon, lat) => {
      const w = this.terrain.frame.lonLatToWorld(lon, lat);
      return Math.hypot(w.x, w.z) <= discR ? (this.outer?.frame.elevationAt(lon, lat) ?? null) : null;
    });
    this.buildOuterField();
    this.requestRender();
  }

  /**
   * Start the simulated tree cover from the canopy maps (trees.ts generates the sprites; no tree file is loaded). Called from
   * `setForest`. The inner trees show at once; the outer ones join when the outer terrain is there. A failure is one warning.
   */
  private startTrees(inner: CanopyMap, outer: CanopyMap | null): void {
    if (this.disposed || this.trees) return;
    const gl = this.renderer.getContext();
    // Alpha to coverage smooths the sprite edges only on a multisampled drawing buffer; otherwise the shader cuts them hard.
    const multisampled = gl.getContextAttributes()?.antialias === true && (gl.getParameter(gl.SAMPLES) as number) > 0;
    try {
      const grid = {
        meta: this.terrain.meta,
        heights: this.terrain.heights,
        shade: this.shade,
        rgba: readCanopyPixels(inner.texture),
        coverLevels: inner.header.encoding.coverLevels,
        heightStepM: inner.header.encoding.heightStepM,
      };
      const layer = new TreeLayer(this.terrain.frame, grid, this.exaggeration, multisampled, this.forestSwitches.uRecolour, this.hoodUniforms, (n) => this.handlers.onTreesShown?.(n));
      addWeatherFog(layer.material, this.wx, 'vWxTreeWorld');
      layer.setVisible(this.treesVisible && !this.field);
      layer.setPixelsPerRadian(this.pxPerRad);
      layer.setFade(this.forest !== null);
      this.scene.add(layer.group);
      this.trees = layer;
      this.treeOuterCanopy = outer;
      this.treeFootprints();
      this.attachOuterTrees();
    } catch (err) {
      console.warn(`The tree sprites could not be made (${err instanceof Error ? err.message : String(err)}); the ground still draws the forest.`);
    }
    this.requestRender();
  }

  /** The outer canopy map the trees wait for until the outer disc exists. */
  private treeOuterCanopy: CanopyMap | null = null;

  /** Keep the trees out of the buildings and the airport buildings and pavement, once those are loaded. */
  private treeFootprints(): void {
    if (!this.trees) return;
    const a = this.airportData;
    this.trees.setFootprints({
      ...(this.buildingRecords ? { buildings: this.buildingRecords } : {}),
      ...(a
        ? {
            airports: {
              quantum: a.quantum,
              rings: [...a.aprons.map((p) => p.ring), ...a.models.map((m) => m.ring)],
              lines: [...a.runways.map((r) => ({ points: r.points, widthM: r.widthM })), ...a.taxiways.map((t) => ({ points: t.points, widthM: t.widthM }))],
            },
          }
        : {}),
    });
    this.requestRender();
  }

  /** Show the trees (true) or hide them (false). They stay in memory, so turning them back on needs no download. */
  setTreesVisible(on: boolean): void {
    this.treesVisible = on;
    this.trees?.setVisible(on && !this.field);
    this.forestSwitches.uForestOn.value = on ? 1 : 0;
    this.requestRender();
  }

  /**
   * Draw forest in the ground from the canopy maps: the inner map on the inner terrain, the outer map (null when there is no outer
   * disc) on the outer disc, now or when it is added. Small tree sprites then shrink away. Called once. Returns null when it is used,
   * or a plain reason (the map stays as it was: no forest stage, every sprite at full size).
   */
  setForest(inner: CanopyMap, outer: CanopyMap | null): string | null {
    if (this.disposed) return 'the 3D map is gone';
    if (this.forest) return null;
    if (this.outer && !outer) return 'the outer canopy map is missing';
    const why = canopyMismatchWith(inner, this.terrain.meta) ?? (outer && this.outer ? canopyMismatchWith(outer, this.outer.data.meta) : null);
    if (why) return why;
    this.forest = { inner, innerUniforms: this.forestUniforms(inner), outer, outerApplied: false };
    this.applyInnerStages();
    this.attachOuterForest();
    this.trees?.setFade(true);
    this.startTrees(inner, outer);
    this.requestRender();
    return null;
  }

  /** The uniforms of one forest material: its own canopy map and placement, the shared switches. */
  private forestUniforms(map: CanopyMap): ForestUniforms {
    const a = treeAffine(this.terrain.frame, map.header.grid);
    return {
      uCanopy: { value: map.texture },
      uCanopyOrigin: { value: new Vector2(a.origin[0], a.origin[1]) },
      uCanopySpan: { value: new Vector2(a.span[0], a.span[1]) },
      uHeightScale: { value: 255 * map.header.encoding.heightStepM },
      ...this.forestSwitches,
    };
  }

  /** Give the outer disc its forest stage once both it and the outer canopy map exist. */
  private attachOuterForest(): void {
    const f = this.forest;
    if (!f || !f.outer || f.outerApplied || !this.outer) return;
    const why = canopyMismatchWith(f.outer, this.outer.data.meta);
    if (why) {
      this.disableForest(why);
      this.handlers.onForestShaderError?.(why);
      return;
    }
    applyGroundStages(this.outer.material, { forest: this.forestUniforms(f.outer), hood: this.hoodGroundStage(), weather: this.wxGroundStage() }, 'outer');
    f.outerApplied = true;
  }

  /** Back to the plain ground and full-size sprites. */
  private disableForest(reason: string): void {
    if (!this.forest) return;
    console.warn(`The forest texture was turned off (${reason}).`);
    this.forest = null;
    this.applyInnerStages();
    if (this.outer) applyGroundStages(this.outer.material, { forest: null, hood: this.hoodGroundStage(), weather: this.wxGroundStage() }, 'outer');
    this.trees?.setFade(false);
    this.requestRender();
  }

  /** The inner ground's stages: the forest when it is on, then the neighborhood overlay when it is loaded and compiles. */
  private applyInnerStages(): void {
    const stages = {
      forest: this.forest?.innerUniforms ?? null,
      hood: this.hoods && this.hoodStageOk ? this.hoodUniforms : null,
      weather: this.wxGroundStage(),
      space: this.parks && this.spaceStageOk ? this.spaceUniforms : null,
    };
    applyGroundStages(this.terrainMaterial, stages, 'inner');
    // The skirt wall shows as a thin sliver where the outer surface dips below the inner edge: with the same stages as the ground it
    // reads as ground (without them it was a pale line along the seam).
    if (this.skirtGround) applyGroundStages(this.skirtGround, stages, 'skirt');
  }

  /** The ground's weather stage uniforms, or null once that stage failed to compile. */
  private wxGroundStage(): WeatherUniforms | null {
    return this.wxGroundOk ? this.wx : null;
  }

  /** The neighborhood stage for any ground (inner or outer), or null before the areas load or once that stage failed. */
  private hoodGroundStage(): HoodUniforms | null {
    return this.hoods && this.hoodStageOk ? this.hoodUniforms : null;
  }

  /** Re-apply every ground material's stages (after the weather stage was dropped). */
  private applyAllGroundStages(): void {
    this.applyInnerStages();
    const o = this.outer;
    if (!o) return;
    const f = this.forest;
    const forest = f && f.outer && f.outerApplied ? this.forestUniforms(f.outer) : null;
    applyGroundStages(o.material, { forest, hood: this.hoodGroundStage(), weather: this.wxGroundStage() }, 'outer');
  }

  /**
   * Add the neighborhoods: the overlay canvas the inner ground composites, and a flag on a pole for each. Called once. The fills
   * and the averages on the flags come with `setHoodAverages`, the wind with `setHoodWind`. Returns the texture bytes allocated, for the record.
   */
  setNeighborhoods(list: readonly Neighborhood[]): { overlay: [number, number]; labelAtlas: { width: number; height: number; bytes: number }; labelTriangles: number } | null {
    if (this.disposed || this.hoods) return null;
    const caps = this.renderer.capabilities;
    const overlay = makeOverlayTarget(this.terrain.meta.width, this.terrain.meta.height, caps.maxTextureSize, caps.getMaxAnisotropy());
    const gl = this.renderer.getContext();
    const multisampled = gl.getContextAttributes()?.antialias === true && (gl.getParameter(gl.SAMPLES) as number) > 0;
    const labels = new HoodSignLayer(this.terrain.frame, this.terrain.heights, this.step, list, caps.getMaxAnisotropy(), { multisampled, exaggeration: this.exaggeration });
    labels.setVisible(this.hoodsVisible && this.signsOk);
    // The flags make their own world positions (the terrain group's vertical scale would stretch them), so they join the scene.
    this.scene.add(labels.group);
    addWeatherFog(labels.cloth.material, this.wx);
    addWeatherFog(labels.parts.material, this.wx);
    this.ticker.add(labels);
    this.hoods = { list, overlay, labels, painted: '' };
    this.places.setCoveredNames(placesCoveredByAreas(list)); // a town with its own flag loses its plain name label while the flags show
    this.places.setHoodsOn(this.hoodsVisible && this.signsOk);
    this.syncAveragesDrawing(); // the averages now draw above the poles, so the station values leave the map
    this.raiseFlagsOverBuildings();
    const a = treeAffine(this.terrain.frame, this.terrain.meta);
    this.hoodUniforms.uHoodMap.value = overlay.texture;
    this.hoodUniforms.uHoodOrigin.value.set(a.origin[0], a.origin[1]);
    this.hoodUniforms.uHoodSpan.value.set(a.span[0], a.span[1]);
    this.hoodUniforms.uHoodOn.value = this.hoodsVisible ? 1 : 0;
    this.applyAllGroundStages(); // the outer disc takes the stage too, for the continuous field
    this.requestRender();
    return { overlay: [overlay.canvas.width, overlay.canvas.height], labelAtlas: labels.atlas, labelTriangles: labels.triangles };
  }

  /** Colour each neighborhood by its average and write the averages on the labels. Repaints only when something changed. */
  setHoodAverages(means: readonly NeighborhoodMean[], scale: ColorScale, unit: Unit): void {
    const h = this.hoods;
    if (!h) return;
    const styles = overlayStyles(h.list, means, (c) => scale.rgbAtC(c));
    const sig = JSON.stringify(styles);
    if (sig !== h.painted) {
      paintOverlay(h.overlay, h.list, styles);
      h.painted = sig;
    }
    h.labels.setAverages(means, unit, (c) => scale.rgbAtC(c));
    this.labelPass(); // a new reading or unit changes which temperatures exist and how wide they are
    this.requestRender();
  }

  /** Show the neighborhood fills and names (true) or hide both (false). */
  setHoodsVisible(on: boolean): void {
    this.hoodsVisible = on;
    this.hoodUniforms.uHoodOn.value = on && this.hoods ? 1 : 0;
    this.hoods?.labels.setVisible(on && this.signsOk);
    this.places.setHoodsOn(on && this.hoods !== null && this.signsOk);
    this.pins.setHoodsVisible(on); // while the averages show, no value but the selected one does
    this.labelPass();
    this.requestRender();
  }

  /** The wind at each neighborhood (`windByNeighborhood`): the flags stream downwind with its strength. */
  setHoodWind(wind: ReadonlyMap<number, HoodWind>): void {
    this.hoods?.labels.setWind(wind);
    this.requestRender();
  }

  /**
   * Add the highways, railroads and bridges. Called once. Returns the layer's counts for the record, or null when the scene is gone or
   * already has them.
   */
  setLines(data: LinesJson): LineLayerStats | null {
    if (this.disposed || this.lines) return null;
    const layer = new LineLayer(this.terrain.frame, this.terrain.heights, this.step, data, lightDirection());
    addWeatherFog(layer.materials.ribbons, this.wx);
    layer.materials.solids.forEach((m, i) => applyWeatherFog(m, this.wx, `solids-${i}`));
    layer.setViewHeight(this.height);
    layer.setExaggeration(this.exaggeration);
    layer.setVisible(this.linesVisible && this.linesOk);
    this.terrainGroup.add(layer.group);
    this.lines = layer;
    this.requestRender();
    return layer.stats;
  }

  /** Show the roads, railroads and bridges (true) or hide them (false), with the bridge names. */
  setLinesVisible(on: boolean): void {
    this.linesVisible = on;
    this.lines?.setVisible(on && this.linesOk);
    this.airport?.setGroundVisible(on && this.airportOk);
    this.places.setBridgesVisible(on);
    this.labelPass();
    this.requestRender();
  }

  /**
   * Add one of the extra line layers (alleys and paths, trails, streams). Called once a layer, the first time its switch is turned on. Returns the
   * layer's counts, or null when the scene is gone or already has that layer.
   */
  setExtraLines(key: ExtraLayerKey, data: ExtraLinesJson): ExtraLineStats | null {
    if (this.disposed || this.extraLines.has(key)) return null;
    const layer = new ExtraLineLayer(key, this.terrain.frame, this.terrain.heights, this.step, data);
    addWeatherFog(layer.material, this.wx);
    layer.setViewHeight(this.height);
    layer.setVisible(this.extraLinesVisible[key] && this.extraLinesOk);
    this.terrainGroup.add(layer.group);
    this.extraLines.set(key, layer);
    this.requestRender();
    return layer.stats;
  }

  /** Show or hide one extra line layer. */
  setExtraLinesVisible(key: ExtraLayerKey, on: boolean): void {
    this.extraLinesVisible[key] = on;
    this.extraLines.get(key)?.setVisible(on && this.extraLinesOk);
    this.requestRender();
  }

  /**
   * Add the City's parks: the outlines (ribbons in the terrain group) and the ground tint (a canvas the inner ground's `space` stage reads). Called
   * once, the first time the Parks switch is turned on. Returns the layer's counts, or null when the scene is gone or already has them.
   */
  setParks(data: ParksJson): OpenSpaceLayerStats | null {
    if (this.disposed || this.parks) return null;
    const caps = this.renderer.capabilities;
    const layer = new ParksLayer(this.terrain.frame, this.terrain.heights, this.step, data);
    this.prepareOpenSpace(layer.materials);
    layer.setViewHeight(this.height);
    layer.setVisible(this.parksVisible && this.openSpaceRibbonsOk);
    this.terrainGroup.add(layer.group);
    const overlay = makeOverlayTarget(this.terrain.meta.width, this.terrain.meta.height, caps.maxTextureSize, caps.getMaxAnisotropy());
    paintParks(overlay, data);
    const k = this.terrain.frame.kmPerPx;
    const { width, height } = this.terrain.meta;
    this.spaceUniforms.uSpaceMap.value = overlay.texture;
    this.spaceUniforms.uSpaceOrigin.value.set((-width / 2) * k, (-height / 2) * k);
    this.spaceUniforms.uSpaceSpan.value.set(width * k, height * k);
    this.spaceUniforms.uSpaceOn.value = this.parksVisible ? 1 : 0;
    this.setWeatherExaggeration(this.exaggeration);
    this.parks = { layer, overlay };
    this.applyInnerStages();
    this.requestRender();
    return layer.stats;
  }

  /** Add the paper lanes (ribbons in the terrain group). Called once, the first time the Paper lanes switch is turned on. */
  setPaperLanes(data: PaperLanesJson): OpenSpaceLayerStats | null {
    if (this.disposed || this.paperLanes) return null;
    const layer = new PaperLanesLayer(this.terrain.frame, this.terrain.heights, this.step, data);
    this.prepareOpenSpace(layer.materials);
    layer.setViewHeight(this.height);
    layer.setVisible(this.paperLanesVisible && this.openSpaceRibbonsOk);
    this.terrainGroup.add(layer.group);
    this.paperLanes = layer;
    this.requestRender();
    return layer.stats;
  }

  /** The weather's fog on the park and lane ribbons, like the roads'. */
  private prepareOpenSpace(materials: readonly ShaderMaterial[]): void {
    for (const m of materials) addWeatherFog(m, this.wx);
  }

  /** Show the park outlines and tint (true) or hide them (false). */
  setParksVisible(on: boolean): void {
    this.parksVisible = on;
    this.parks?.layer.setVisible(on && this.openSpaceRibbonsOk);
    this.spaceUniforms.uSpaceOn.value = on && this.parks ? 1 : 0;
    this.requestRender();
  }

  /** Show the paper lanes (true) or hide them (false). */
  setPaperLanesVisible(on: boolean): void {
    this.paperLanesVisible = on;
    this.paperLanes?.setVisible(on && this.openSpaceRibbonsOk);
    this.requestRender();
  }

  /**
   * Add the airports: runways, taxiways and aprons (shown with the roads) and the modelled Duluth International buildings (shown with
   * the buildings). Called once. Returns the layer's counts, or null when the scene is gone or already has them.
   */
  setAirports(data: AirportsJson): AirportLayerStats | null {
    if (this.disposed || this.airport) return null;
    const layer = new AirportLayer(this.terrain.frame, this.terrain.heights, this.step, data, lightDirection());
    addWeatherFog(layer.materials.ground, this.wx);
    if (layer.materials.models) applyWeatherFog(layer.materials.models, this.wx, 'airport-models');
    layer.setViewHeight(this.height);
    layer.setExaggeration(this.exaggeration);
    layer.setGroundVisible(this.linesVisible && this.airportOk);
    layer.setModelsVisible(this.buildingsVisible && this.airportOk);
    this.terrainGroup.add(layer.ground, layer.models);
    this.airport = layer;
    this.airportData = data;
    this.treeFootprints();
    this.requestRender();
    return layer.stats;
  }

  /**
   * Add the buildings. Called once. Returns the layer's counts for the record, or null when the scene is gone or already has them.
   * They draw as one box each in one draw call, a prefix of the file chosen from the camera's pose on every frame.
   */
  setBuildings(data: BuildingData): { total: number; bytesPerBuilding: number } | null {
    if (this.disposed || this.buildings) return null;
    const layer = new BuildingLayer(
      this.terrain.frame,
      this.terrain.heights,
      this.step,
      data.records,
      data.header.prefix.map((p) => p.count),
      this.exaggeration,
      this.hoodUniforms,
    );
    addWeatherFog(layer.material, this.wx);
    layer.setPixelsPerRadian(this.pxPerRad);
    layer.setGround(this.activeTarget().texture);
    layer.setVisible(this.buildingsVisible && this.buildingsOk);
    this.scene.add(layer.group);
    this.buildings = layer;
    this.buildingRecords = data.records;
    this.raiseFlagsOverBuildings();
    this.treeFootprints();
    this.requestRender();
    return { total: data.records.count, bytesPerBuilding: layer.stats.bytesPerBuilding };
  }

  /** Each flag's pole clears the tallest building near its anchor, once both the flags and the buildings are loaded. */
  private raiseFlagsOverBuildings(): void {
    if (!this.hoods || !this.buildingRecords) return;
    const anchors = this.hoods.list.map((n) => ({ id: n.id, x: n.anchor.x / NEIGHBORHOOD_QUANTUM, y: n.anchor.y / NEIGHBORHOOD_QUANTUM }));
    this.hoods.labels.setObstacles(tallestBuildingNear(anchors, this.buildingRecords, OBSTACLE_RADIUS_KM, this.terrain.frame.kmPerPx));
  }

  /** Show the buildings (true) or hide them (false). They stay in memory, so turning them back on needs no download. */
  setBuildingsVisible(on: boolean): void {
    this.buildingsVisible = on;
    this.buildings?.setVisible(on && this.buildingsOk);
    this.airport?.setModelsVisible(on && this.airportOk);
    this.requestRender();
  }

  // ---- property layer hooks (issue #55; src/property/ uses these) ----

  /**
   * Called on a click that hit no station pin, with the ground point in inner-grid pixels (x east, y south from the north-west
   * corner). Returns true when it took the click (a building was picked); otherwise the click selects the point as before.
   */
  propertyClick: ((gridX: number, gridY: number, ray: { x0: number; y0: number; y0Km: number; dx: number; dy: number; dyKm: number; tGround: number }) => boolean) | null = null;

  /** The building layer and its records, once loaded. */
  get propertyBuildings(): { layer: BuildingLayer; records: BuildingData['records'] } | null {
    return this.buildings && this.buildingRecords ? { layer: this.buildings, records: this.buildingRecords } : null;
  }

  /** The terrain frame, the inner grid's size and the current exaggeration, for drawing on the ground. */
  get propertyFrame(): { frame: TerrainData['frame']; grid: TerrainData['meta']; width: number; height: number; exaggeration: number } {
    return { frame: this.terrain.frame, grid: this.terrain.meta, width: this.terrain.meta.width, height: this.terrain.meta.height, exaggeration: this.exaggeration };
  }

  /** The ground fill switches saved while the property layer owns the picture; null while it does not. */
  private propertyFocusSaved: { hoodOn: number; fieldOn: number } | null = null;

  /**
   * While the property layer is on it owns the picture: the flags, the map labels (station values, area temperatures, place names),
   * the pins, the area fill and the continuous field on the ground, and the tree sprites are hidden (the ground's forest stays).
   * Scene-level only: the stored layer switches are not touched, and `false` restores each part as those switches say.
   */
  setPropertyFocus(on: boolean): void {
    if (this.disposed || on === (this.propertyFocusSaved !== null)) return;
    if (on) {
      this.propertyFocusSaved = { hoodOn: this.hoodUniforms.uHoodOn.value, fieldOn: this.hoodUniforms.uFieldOn.value };
      this.hoodUniforms.uHoodOn.value = 0;
      this.hoodUniforms.uFieldOn.value = 0;
      this.hoods?.labels.setVisible(false);
      this.trees?.setVisible(false);
      this.pins.group.visible = false;
      this.labelRenderer.domElement.style.display = 'none';
    } else {
      const saved = this.propertyFocusSaved;
      this.propertyFocusSaved = null;
      if (saved) this.hoodUniforms.uFieldOn.value = saved.fieldOn;
      this.pins.group.visible = true;
      this.labelRenderer.domElement.style.display = '';
      this.setHoodsVisible(this.hoodsVisible);
      this.setTreesVisible(this.treesVisible);
    }
    this.requestRender();
  }

  /** Add or remove an object drawn in world space (the property lot markers). */
  propertyOverlay(obj: Object3D, on: boolean): void {
    if (on) this.scene.add(obj);
    else this.scene.remove(obj);
    this.requestRender();
  }

  /**
   * Frame a box of inner-grid pixels: the target to its centre, the distance to fit it, the view direction kept. `bottomInsetPx` (default none) is the height of a
   * card covering the bottom of the screen: the box is moved up into the free part (the phone's lot card).
   */
  frameGridBox(minX: number, minY: number, maxX: number, maxY: number, leftInsetPx = 0, bottomInsetPx = 0): void {
    if (this.disposed) return;
    // A panel covering the left `leftInsetPx`: fit the box to the free part and centre it there.
    const free = Math.min(1, Math.max(0.3, (this.width - leftInsetPx) / Math.max(1, this.width)));
    const k = this.terrain.frame.kmPerPx;
    const w = this.terrain.meta.width;
    const h = this.terrain.meta.height;
    const cx = ((minX + maxX) / 2 - w / 2) * k;
    const cz = ((minY + maxY) / 2 - h / 2) * k;
    const span = Math.max((maxX - minX) * k, (maxY - minY) * k, 0.25);
    const ll = this.terrain.frame.worldToLonLat(cx, cz);
    const ground = ((this.terrain.frame.elevationAt(ll.lon, ll.lat) ?? this.terrain.meta.waterLevelM ?? 200) / 1000) * this.exaggeration;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const tanHalf = Math.tan((this.camera.fov * Math.PI) / 360);
    const fitW = (span * 1.3) / (2 * tanHalf * this.camera.aspect * free);
    const dist = Math.min(40, Math.max((span * 1.3) / (2 * tanHalf), fitW) + 0.3);
    // Shift the target left by half the panel's width (in world km at that distance), so the box sits in the free part.
    const right = new Vector3().crossVectors(this.camera.up, dir).normalize();
    const shift = ((leftInsetPx / 2) * (2 * dist * tanHalf)) / Math.max(1, this.height);
    let tx = cx - right.x * shift;
    let tz = cz - right.z * shift;
    if (bottomInsetPx > 0) {
      // A card over the bottom: aim a little nearer the camera than the box, so the box appears above the screen's centre, in the free part. The ground shift
      // for a screen shift is divided by the sine of the view's elevation (a ground step shows foreshortened), floored so a low view does not fly off.
      const toward = new Vector3(dir.x, 0, dir.z);
      if (toward.lengthSq() > 1e-6) {
        toward.normalize();
        const lift = ((bottomInsetPx / 2) * (2 * dist * tanHalf)) / Math.max(1, this.height) / Math.max(0.35, Math.abs(dir.y));
        tx += toward.x * lift;
        tz += toward.z * lift;
      }
    }
    this.controls.target.set(tx, ground, tz);
    this.camera.position.set(tx + dir.x * dist, ground + dir.y * dist, tz + dir.z * dist);
    this.controls.update();
    this.requestRender();
  }

  /**
   * Drape the inner aerial photo on the land. Called once, after the inner terrain is on screen. The
   * photo is skipped (with one warning) if it is larger than the GPU's largest texture. Returns whether it is used.
   */
  setPhoto(pixels: PhotoPixels): boolean {
    if (this.disposed || this.innerPhoto) return false;
    const target = this.photoTarget(pixels, 'terrain');
    if (!target) return false;
    this.innerPhoto = { pixels, target };
    this.paint();
    this.requestRender();
    return true;
  }

  /** The outer disc's photo. Needs the outer terrain; same size guard as `setPhoto`. Returns whether it is used. */
  setOuterPhoto(pixels: PhotoPixels): boolean {
    const outer = this.outer;
    if (this.disposed || !outer || outer.photo) return false;
    const target = this.photoTarget(pixels, 'outer terrain');
    if (!target) return false;
    outer.photo = { pixels, target };
    this.paintOuter();
    this.requestRender();
    return true;
  }

  /** Show the photo (true) or the plain colours (false). The photo stays in memory, so turning it back on needs no download. */
  setPhotoVisible(on: boolean): void {
    if (this.photoVisible === on) return;
    this.photoVisible = on;
    this.paint();
    this.paintOuter();
    this.requestRender();
  }

  /** Terrain height in metres at a point: the inner grid, else the outer grid, else null. */
  elevationAt(lon: number, lat: number): number | null {
    return this.terrain.frame.elevationAt(lon, lat) ?? this.outer?.frame.elevationAt(lon, lat) ?? null;
  }

  /** The device's position (see locationMarker.ts); created on the first fix. It sits in the terrain group, so it follows the exaggeration. */
  private userMarker: LocationMarker | null = null;

  /** Shows the ring and dot at the device's position, or hides them with null. Never picked, never stored. */
  setUserLocation(loc: UserLocation | null): void {
    if (this.disposed) return;
    if (loc) (this.userMarker ??= new LocationMarker(this.terrain.frame, this.terrainGroup)).set(loc);
    else this.userMarker?.set(null);
    this.requestRender();
  }

  /** Moves the orbit target to a position, keeping the view direction and (within limits) the distance. */
  focusOn(lon: number, lat: number): void {
    const ground = this.terrain.frame.elevationAt(lon, lat);
    if (this.disposed || ground === null) return;
    const w = this.terrain.frame.lonLatToWorld(lon, lat);
    const pose = focusPose(this.camera.position, this.controls.target, { x: w.x, y: (ground / 1000) * this.exaggeration, z: w.z });
    this.controls.target.set(pose.target.x, pose.target.y, pose.target.z);
    this.camera.position.set(pose.camera.x, pose.camera.y, pose.camera.z);
    this.controls.update();
    this.requestRender();
  }

  /** Turns the view to face north, keeping the target, the distance and the tilt: about 300 ms, or at once under reduced motion. */
  resetNorth(): void {
    if (this.disposed) return;
    const t = this.controls.target;
    const off = this.camera.position.clone().sub(t);
    const flat = Math.hypot(off.x, off.z);
    if (flat < 1e-9) return;
    // Facing north puts the camera due south of its target (+z); turn the shorter way round.
    const from = Math.atan2(off.x, off.z);
    const turn = Math.atan2(Math.sin(-from), Math.cos(-from));
    const place = (a: number) => {
      this.camera.position.set(t.x + flat * Math.sin(a), t.y + off.y, t.z + flat * Math.cos(a));
      this.controls.update();
      this.requestRender();
    };
    if (this.reduceMotion || Math.abs(turn) < 1e-4) return place(0);
    const start = performance.now();
    const step = (now: number) => {
      if (this.disposed) return;
      const k = Math.min(1, (now - start) / 300);
      place(from + turn * (1 - (1 - k) * (1 - k)));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /**
   * The simulated weather, set by hand (not live conditions): snow, rain and fog, each 0 off, 1 min, 2 med, 3 max, combinable.
   * Levels outside 0..3 are rounded and clamped. All off brings back the page exactly as it was, and the map renders on demand again.
   */
  setWeather(w: Weather): void {
    if (this.disposed) return;
    const next: Weather = { snow: toLevel(w.snow), rain: toLevel(w.rain), fog: toLevel(w.fog) };
    this.weather = next;
    const p = weatherParams(next);
    const on = weatherOn(next);
    const u = this.wx;
    u.uWxOn.value = on ? 1 : 0;
    u.uWxFogDensity.value = p.fogDensity;
    u.uWxFogFalloff.value = p.fogFalloffKm * this.exaggeration;
    u.uWxHaze.value = p.haze;
    u.uWxOvercast.value = p.overcast;
    u.uWxSnow.value = p.snowCover;
    u.uWxTreeSnow.value = p.treeSnow;
    u.uWxRoofSnow.value = p.roofSnow;
    u.uWxRoadSnow.value = p.roadSnow;
    u.uWxWet.value = p.wetness;
    this.applySky(next);
    this.particles.setParams(p, particlesAllowed(next, this.reduceMotion));
    this.requestRender();
  }

  /** The weather set by hand (a copy). */
  getWeather(): Weather {
    return { ...this.weather };
  }

  /** The wind the falling snow and rain drift with: speed m/s and the compass direction it blows FROM, degrees. */
  setWeatherWind(wind: { speedMs: number; fromDeg: number }): void {
    const speedMs = Number.isFinite(wind.speedMs) ? Math.max(0, wind.speedMs) : 0;
    const fromDeg = Number.isFinite(wind.fromDeg) ? wind.fromDeg : DEFAULT_WEATHER_WIND.fromDeg;
    this.weatherWind = { speedMs, fromDeg };
    this.particles.setWind(windToVector(speedMs, fromDeg));
    this.requestRender();
  }

  /** The falling particles drawn now (0 when off or under reduced motion), for the record. */
  get weatherParticleCounts(): { snow: number; rain: number } {
    return this.particles.counts;
  }

  /** Sky, fog colour, the page's `--sky` and the theme colour follow the weather; all off restores the page's own values. */
  private applySky(w: Weather): void {
    const base = parseHex(this.skyBase) ?? [0.53, 0.81, 0.92];
    const c = skyColour(base, w);
    this.wx.uWxFogColor.value.set(c[0], c[1], c[2]);
    const root = document.documentElement.style;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!weatherOn(w)) {
      this.scene.background = new Color(this.skyBase);
      root.removeProperty('--sky');
      if (meta && this.themeBase !== null) meta.setAttribute('content', this.themeBase);
      return;
    }
    const hex = toHex(c);
    this.scene.background = new Color(hex);
    root.setProperty('--sky', hex);
    meta?.setAttribute('content', hex);
  }

  /** The weather numbers that follow the exaggeration: the lake level's world height and the fog's height scale. */
  private setWeatherExaggeration(f: number): void {
    const lakeM = this.terrain.meta.waterLevelM ?? LAKE_LEVEL_M;
    this.wx.uWxExag.value = f;
    this.wx.uWxLakeY.value = (lakeM / 1000) * f;
    this.hoodUniforms.uHoodExag.value = f;
    this.hoodUniforms.uHoodLakeY.value = (lakeM / 1000) * f;
    this.spaceUniforms.uSpaceLakeY.value = parkLakeY(lakeM, f);
    this.wx.uWxFogFalloff.value = weatherParams(this.weather).fogFalloffKm * f;
  }

  requestRender(): void {
    if (this.frameQueued || this.disposed) return;
    this.frameQueued = true;
    requestAnimationFrame(this.tick);
  }

  dispose(): void {
    this.disposed = true;
    if (this.passTimer !== null) clearTimeout(this.passTimer);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.pins.dispose();
    this.places.dispose();
    this.userMarker?.dispose();
    this.trees?.dispose();
    this.particles.dispose();
    this.ticker.dispose();
    this.hoods?.labels.dispose();
    this.hoods?.overlay.texture.dispose();
    this.lines?.dispose();
    for (const layer of this.extraLines.values()) layer.dispose();
    this.parks?.layer.dispose();
    this.parks?.overlay.texture.dispose();
    this.paperLanes?.dispose();
    this.airport?.dispose();
    this.buildings?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelRenderer.domElement.remove();
  }

  /** Hand the outer grid and its canopy map to the trees, once all three exist. A canopy map cut for another grid is one warning. */
  private attachOuterTrees(): void {
    const o = this.outer;
    const map = this.treeOuterCanopy;
    if (!this.trees || !o || !map) return;
    this.treeOuterCanopy = null;
    const why = canopyMismatchWith(map, o.data.meta);
    if (why) {
      console.warn(`The outer tree cover was left out (${why}).`);
      return;
    }
    try {
      const grid = {
        meta: o.data.meta,
        heights: o.data.heights,
        shade: o.shade,
        rgba: readCanopyPixels(map.texture),
        coverLevels: map.header.encoding.coverLevels,
        heightStepM: map.header.encoding.heightStepM,
      };
      this.trees.setOuter(grid, o.data.radiusKm * RIM_START_FRACTION);
    } catch (err) {
      console.warn(`The outer tree cover was left out (${err instanceof Error ? err.message : String(err)}).`);
    }
    this.requestRender();
  }

  /**
   * three's shader failure hook (`renderer.debug.onShaderError(gl, program, vertexShader, fragmentShader)`, three 0.187
   * `WebGLProgram.js`). Setting it replaces three's own report, so every failure is logged here; a failure of the tree
   * program (its vertex source carries `TREE_SHADER_MARKER`) is also handed to `onTreeShaderError`.
   */
  private onShaderError = (gl: WebGLRenderingContext, program: WebGLProgram, vs: WebGLShader, fs: WebGLShader): void => {
    const vsLog = gl.getShaderInfoLog(vs)?.trim() ?? '';
    const fsLog = gl.getShaderInfoLog(fs)?.trim() ?? '';
    const linkLog = gl.getProgramInfoLog(program)?.trim() ?? '';
    console.error(`WebGL shader error.\nvertex: ${vsLog}\nfragment: ${fsLog}\nprogram: ${linkLog}`);
    const first =
      [vsLog, fsLog, linkLog]
        .join('\n')
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.length > 0) ?? 'no log';
    const source = gl.getShaderSource(vs) ?? '';
    const log = `${vsLog}\n${fsLog}\n${linkLog}`;
    // A ground program holds several stages and its log rarely names one: the failing line says whether it is inside the
    // neighborhood stage's block (true), in another part (false), or unknown (null, a link error).
    const hoodAtFault = hoodBlockHasError(gl.getShaderSource(fs) ?? '', fsLog) ?? hoodBlockHasError(source, vsLog);
    if (source.includes(WX_PARTICLE_MARKER)) {
      // Not a blank map: no falling snow or rain; cover, wet ground, fog and sky stay.
      console.warn(`The falling snow and rain were turned off (their shader did not compile on this device: ${first}).`);
      this.particles.disable();
      this.requestRender();
      return;
    }
    // The parks' ground tint goes first when the failing line lies inside its own block (it never goes on a guess).
    const spaceAtFault = openSpaceBlockHasError(gl.getShaderSource(fs) ?? '', fsLog) ?? openSpaceBlockHasError(source, vsLog);
    if (source.includes(OPEN_SPACE_SHADER_MARKER) && this.spaceStageOk && spaceAtFault === true) {
      console.warn(`The park tint was turned off (the ground shader did not compile on this device: ${first}).`);
      this.spaceStageOk = false;
      this.applyInnerStages();
      this.handlers.onOpenSpaceShaderError?.('fill', first);
      this.requestRender();
      return;
    }
    // The weather's ground stage goes first when the log names it, or when it is the only ground stage in the program.
    if (source.includes(WX_GROUND_MARKER) && this.wxGroundOk && hoodAtFault !== true && (/wx/i.test(log) || (!source.includes(FOREST_SHADER_MARKER) && !source.includes(HOOD_SHADER_MARKER)))) {
      console.warn(`The snow cover, wet ground and ground fog were turned off (the ground shader did not compile on this device: ${first}).`);
      this.wxGroundOk = false;
      this.applyAllGroundStages();
      this.requestRender();
      return;
    }
    if (source.includes(AIRPORT_SHADER_MARKER)) {
      // Not a blank map: hide the runways and the airport models, and say why.
      console.warn(`The airports were turned off (their shader did not compile on this device: ${first}).`);
      this.airportOk = false;
      this.airport?.setGroundVisible(false);
      this.airport?.setModelsVisible(false);
      this.handlers.onAirportShaderError?.(first);
      this.requestRender();
      return;
    }
    if (source.includes(EXTRA_LINE_SHADER_MARKER)) {
      // Not a blank map: hide the alleys and paths, the trails and the streams, and say why.
      console.warn(`The alleys, paths, trails and streams were turned off (their shader did not compile on this device: ${first}).`);
      this.extraLinesOk = false;
      for (const layer of this.extraLines.values()) layer.setVisible(false);
      this.handlers.onExtraLinesShaderError?.(first);
      this.requestRender();
      return;
    }
    if (source.includes(LINE_SHADER_MARKER)) {
      // Not a blank map: hide the roads and rail and say why.
      console.warn(`The roads and railroads were turned off (their shader did not compile on this device: ${first}).`);
      this.linesOk = false;
      this.lines?.setVisible(false);
      this.handlers.onLinesShaderError?.(first);
      this.requestRender();
      return;
    }
    if (source.includes(OPEN_SPACE_RIBBON_MARKER)) {
      // Not a blank map: hide the park outlines and the paper lanes and say why.
      console.warn(`The parks and paper lanes were turned off (their shader did not compile on this device: ${first}).`);
      this.openSpaceRibbonsOk = false;
      this.parks?.layer.setVisible(false);
      this.paperLanes?.setVisible(false);
      this.handlers.onOpenSpaceShaderError?.('ribbons', first);
      this.requestRender();
      return;
    }
    if (source.includes(HOOD_SIGN_SHADER_MARKER)) {
      // Not a blank map: hide the flags, keep the fills, and say why.
      console.warn(`The neighborhood flags were turned off (their shader did not compile on this device: ${first}).`);
      this.signsOk = false;
      this.hoods?.labels.setVisible(false);
      this.places.setHoodsOn(false); // no flag carries a town name now, so the plain label returns
      this.syncAveragesDrawing(); // the averages are gone, so the station values come back
      this.handlers.onHoodShaderError?.(hoodFailureNote({ fills: this.hoodStageOk, flags: false }) ?? '', first);
      this.requestRender();
      return;
    }
    if (source.includes(BUILDING_SHADER_MARKER)) {
      // Not a blank map: hide the buildings and say why.
      console.warn(`The buildings were turned off (their shader did not compile on this device: ${first}).`);
      this.buildingsOk = false;
      this.buildings?.setVisible(false);
      this.handlers.onBuildingsShaderError?.(first);
      this.requestRender();
      return;
    }
    // The overlay stage goes first when the log names it, or when it is the only ground stage in the program.
    // The failing line decides first (inside its block: this stage; elsewhere: not this one); with no line, the old evidence.
    const hoodNamed = hoodAtFault ?? (/hood/i.test(log) || !source.includes(FOREST_SHADER_MARKER));
    if (source.includes(HOOD_SHADER_MARKER) && this.hoodStageOk && hoodNamed) {
      console.warn(`The neighborhood shading was turned off (the ground shader did not compile on this device: ${first}).`);
      this.hoodStageOk = false;
      this.applyAllGroundStages(); // the inner ground and the outer disc both drop it (and with it the field)
      this.handlers.onHoodShaderError?.(hoodFailureNote({ fills: false, flags: this.signsOk }) ?? '', first);
      this.requestRender();
      return;
    }
    if (source.includes(FOREST_SHADER_MARKER)) {
      // Not a black map: drop the stage (the next frame compiles the plain material) and say why.
      this.disableForest(`the ground shader did not compile on this device (${first})`);
      this.handlers.onForestShaderError?.(`the ground shader did not compile on this device (${first})`);
      return;
    }
    if (!source.includes(TREE_SHADER_MARKER)) return;
    this.handlers.onTreeShaderError?.(first);
  };

  // ---- painting ------------------------------------------------------------

  /** A canvas and texture of this size. Texture settings match for every terrain texture: sRGB, mipmaps, full anisotropy. */
  private makeTarget(width: number, height: number, what: string): PaintTarget {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(`2D canvas is not available to paint the ${what}`);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    return { canvas, ctx, texture };
  }

  /** A paint target for a photo, or null (with one warning) if the GPU cannot hold a texture that large. */
  private photoTarget(pixels: PhotoPixels, what: string): PaintTarget | null {
    const limit = this.renderer.capabilities.maxTextureSize;
    if (!fitsTextureLimit(pixels.width, pixels.height, limit)) {
      console.warn(`The ${what} photo (${pixels.width}x${pixels.height}) is larger than this GPU's largest texture (${limit}); showing plain colours.`);
      return null;
    }
    return this.makeTarget(pixels.width, pixels.height, `${what} photo`);
  }

  private fillTarget(target: PaintTarget, rgba: Uint8ClampedArray, width: number, height: number): void {
    const image = target.ctx.createImageData(width, height);
    image.data.set(rgba);
    target.ctx.putImageData(image, 0, 0);
    target.texture.needsUpdate = true;
  }

  /** The inner texture on show: the photo's when there is one and it is switched on, else the plain one. */
  private activeTarget(): PaintTarget {
    return this.photoVisible && this.innerPhoto ? this.innerPhoto.target : this.plain;
  }

  /** Repaint the outer disc's texture (plain, or with its photo) and point its material at it. */
  private paintOuter(): void {
    const outer = this.outer;
    if (!outer) return;
    const { width, height } = outer.data.meta;
    const usePhoto = this.photoVisible && outer.photo !== null;
    const photo = usePhoto && outer.photo ? outer.photo : null;
    const target = photo ? photo.target : outer.plain;
    const rgba = paintTerrain({
      width,
      height,
      heights: outer.data.heights,
      hillshade: outer.shade,
      waterLevelM: outer.data.meta.waterLevelM,
      photo: photo?.pixels,
    });
    this.fillTarget(target, rgba, photo ? photo.pixels.width : width, photo ? photo.pixels.height : height);
    outer.material.map = target.texture;
  }

  private paint(): void {
    const { width, height } = this.terrain.meta;
    const photo = this.photoVisible ? this.innerPhoto : null;
    const target = photo ? photo.target : this.plain;
    let model: { tempC: Float32Array; rgbAtC: (c: number) => readonly [number, number, number] } | undefined;
    const scale = this.scale;
    if (this.field && scale) {
      if (this.fieldTempsFor !== this.field || !this.fieldTemps) {
        this.fieldTemps = sampleField(this.field, this.colLon, this.rowLat);
        this.fieldTempsFor = this.field;
      }
      model = { tempC: this.fieldTemps, rgbAtC: (c) => scale.rgbAtC(c) };
    }
    const rgba = paintTerrain({
      width,
      height,
      heights: this.terrain.heights,
      hillshade: this.shade,
      waterLevelM: this.terrain.meta.waterLevelM,
      model,
      photo: photo?.pixels,
    });
    this.fillTarget(target, rgba, photo ? photo.pixels.width : width, photo ? photo.pixels.height : height);
    for (const m of this.innerTextured) m.map = target.texture;
    this.buildings?.setGround(target.texture);
  }

  // ---- render loop (on demand) -------------------------------------------------

  private tick = (): void => {
    this.frameQueued = false;
    if (this.disposed) return;
    const moved = this.controls.update();
    this.render();
    if (moved) this.requestRender(); // damping keeps going until it settles
  };

  /**
   * Development measurement only (the page never calls it): the renderer's counters for one frame, and the mean time of `n`
   * forced renders each followed by `gl.finish()`. A desktop GPU's time says nothing about a phone.
   */
  measureRender(n: number): { triangles: number; calls: number; meanMs: number } {
    const gl = this.renderer.getContext();
    this.renderer.render(this.scene, this.camera);
    gl.finish();
    const { triangles, calls } = this.renderer.info.render;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      this.renderer.render(this.scene, this.camera);
      gl.finish();
    }
    return { triangles, calls, meanMs: (performance.now() - t0) / Math.max(1, n) };
  }

  private render(): void {
    const dist = this.camera.position.distanceTo(this.controls.target);
    this.marker.children.forEach((c) => c.scale.setScalar(Math.min(2, Math.max(0.12, dist / 30))));
    // Only as many buildings as the view can show: the prefix follows the camera's distance, its tilt and its field of view.
    // The weather: the world position from the window position (fog on every layer), and the particle cube around the camera.
    this.camera.updateMatrixWorld();
    this.wx.uWxInvViewProj.value.multiplyMatrices(this.camera.matrixWorld, this.camera.projectionMatrixInverse);
    const gl = this.renderer.getContext();
    this.wx.uWxViewport.value.set(gl.drawingBufferWidth, gl.drawingBufferHeight);
    this.particles.setView(this.camera, dist, gl.drawingBufferWidth, gl.drawingBufferHeight);
    if (this.buildings) {
      const lift = this.camera.position.y - this.controls.target.y;
      this.buildings.setView(dist, Math.asin(Math.min(1, Math.max(-1, lift / Math.max(dist, 1e-6)))), this.camera.fov);
    }
    // The trees follow the view a few tiles per frame; while tiles are left to build, one more frame is asked for (no loop of its own).
    if (this.trees?.update(this.camera, this.controls.target.y)) this.requestRender();
    this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);
    this.reportBearing();
  }

  private onControlsChange = (): void => {
    // Keep the pan target over the map.
    const t = this.controls.target;
    const hx = this.terrain.frame.widthKm / 2;
    const hz = this.terrain.frame.depthKm / 2;
    const cx = Math.min(hx, Math.max(-hx, t.x));
    const cz = Math.min(hz, Math.max(-hz, t.z));
    if (cx !== t.x || cz !== t.z) {
      this.camera.position.x += cx - t.x;
      this.camera.position.z += cz - t.z;
      t.x = cx;
      t.z = cz;
    }
    this.markLabelsDirty();
    this.requestRender();
  };

  private reportBearing(): void {
    // The camera sits at compass bearing atan2(east, north) from its target; it looks the opposite way.
    const off = this.tmp.copy(this.camera.position).sub(this.controls.target);
    const camBearing = (Math.atan2(off.x, -off.z) * 180) / Math.PI;
    const view = (((camBearing + 180) % 360) + 360) % 360;
    if (Math.abs(view - this.lastBearing) > 0.1 || Number.isNaN(this.lastBearing)) {
      this.lastBearing = view;
      this.handlers.onViewBearing(view);
    }
  }

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h);
    this.labelRenderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.pxPerRad = h / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.trees?.setPixelsPerRadian(this.pxPerRad);
    this.lines?.setViewHeight(h);
    for (const layer of this.extraLines.values()) layer.setViewHeight(h);
    this.parks?.layer.setViewHeight(h);
    this.paperLanes?.setViewHeight(h);
    this.airport?.setViewHeight(h);
    this.buildings?.setPixelsPerRadian(this.pxPerRad);
    this.labelPass();
    this.requestRender();
  }

  // ---- labels ------------------------------------------------------------

  private project: Projector = (world) => {
    const p = this.tmp.copy(world).project(this.camera);
    const x = (p.x * 0.5 + 0.5) * this.width;
    const y = (-p.y * 0.5 + 0.5) * this.height;
    const onScreen = p.z > -1 && p.z < 1 && x > -40 && x < this.width + 40 && y > -40 && y < this.height + 40;
    return { x, y, onScreen };
  };

  /** Run the declutter pass at most every 150 ms; always one trailing pass after movement stops. */
  private markLabelsDirty(): void {
    if (this.passTimer !== null) return;
    const wait = Math.max(0, LABEL_PASS_MS - (performance.now() - this.lastPass));
    this.passTimer = setTimeout(() => {
      this.passTimer = null;
      this.labelPass();
      this.requestRender();
    }, wait);
  }

  private labelPass(): void {
    this.lastPass = performance.now();
    this.camera.updateMatrixWorld();
    const temps = this.hoods?.labels.tempCandidates(this.camera, this.height, this.project) ?? [];
    const kept = declutter([...this.pins.candidates(this.project), ...this.places.candidates(this.project), ...temps]);
    this.pins.applyKept(kept);
    this.places.applyKept(kept);
    this.hoods?.labels.applyTempsKept(kept);
  }

  /** The area averages draw only when the neighborhood file loaded and the flag shader works (`averagesAreDrawing`); the station values follow. */
  private syncAveragesDrawing(): void {
    this.pins.setAveragesDrawing(averagesAreDrawing({ hoodsLoaded: this.hoods !== null, signsOk: this.signsOk }));
    this.labelPass();
  }

  private setHovered(key: string | null): void {
    if (key === this.hoveredKey) return;
    this.hoveredKey = key;
    this.pins.setHovered(key);
    this.renderer.domElement.style.cursor = key ? 'pointer' : '';
    this.handlers.onHover(key);
    this.labelPass();
    this.requestRender();
  }

  // ---- pointer ---------------------------------------------------------------

  private localPoint(ev: PointerEvent): { x: number; y: number } {
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  private onPointerMove = (ev: PointerEvent): void => {
    if (ev.buttons !== 0) return; // dragging the camera
    const p = this.localPoint(ev);
    this.camera.updateMatrixWorld();
    this.setHovered(this.pins.pick(this.project, p.x, p.y));
  };

  private onPointerLeave = (): void => {
    this.setHovered(null);
  };

  private onPointerDown = (ev: PointerEvent): void => {
    this.downAt = ev.button === 0 ? this.localPoint(ev) : null;
  };

  private onPointerUp = (ev: PointerEvent): void => {
    const down = this.downAt;
    this.downAt = null;
    if (!down || ev.button !== 0) return;
    const p = this.localPoint(ev);
    if (Math.hypot(p.x - down.x, p.y - down.y) >= CLICK_SLOP_PX) return;
    this.camera.updateMatrixWorld();
    const key = this.pins.pick(this.project, p.x, p.y);
    if (key) {
      this.handlers.onSelectStation(key);
      return;
    }
    const hit = this.pickTerrain(p.x, p.y);
    if (hit && this.propertyClick) {
      const w = this.terrain.frame.lonLatToWorld(hit.lon, hit.lat);
      const k = this.terrain.frame.kmPerPx;
      // The ray in grid units (pickTerrain left the raycaster set), so the property layer can test building boxes along it.
      const { origin: o, direction: d } = this.raycaster.ray;
      const W = this.terrain.meta.width / 2;
      const H = this.terrain.meta.height / 2;
      const flat = Math.hypot(d.x, d.z);
      const ray = { x0: o.x / k + W, y0: o.z / k + H, y0Km: o.y, dx: d.x / k, dy: d.z / k, dyKm: d.y, tGround: flat > 1e-9 ? Math.hypot(w.x - o.x, w.z - o.z) / flat : 0 };
      if (this.propertyClick(w.x / k + W, w.z / k + H, ray)) return;
    }
    if (hit) this.handlers.onSelectPoint(hit.lat, hit.lon);
  };

  private pickTerrain(sx: number, sy: number): { lat: number; lon: number } | null {
    const ndc = new Vector2((sx / this.width) * 2 - 1, -(sy / this.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    this.terrainGroup.updateMatrixWorld(true);
    const targets = this.outer ? [this.terrainMesh, this.outer.mesh] : [this.terrainMesh];
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (!hit) return null;
    const ll = this.terrain.frame.worldToLonLat(hit.point.x, hit.point.z);
    if (hit.object === this.terrainMesh) {
      if (!this.terrain.frame.contains(ll.lon, ll.lat)) return null;
    } else if (!this.outer || rimAlpha(Math.hypot(hit.point.x, hit.point.z), this.outer.data.radiusKm) <= 0) {
      return null;
    }
    return { lat: ll.lat, lon: ll.lon };
  }

  private placeMarker(): void {
    const sel = this.selection;
    if (!sel || sel.kind !== 'point') {
      this.marker.visible = false;
      return;
    }
    const frame = this.terrain.frame;
    const w = frame.lonLatToWorld(sel.lon, sel.lat);
    const elev = this.elevationAt(sel.lon, sel.lat) ?? this.terrain.meta.waterLevelM ?? 0;
    this.marker.position.set(w.x, (elev / 1000) * this.exaggeration + 0.03, w.z);
    this.marker.visible = true;
  }
}

/** Null when a canopy map was cut for this grid, else the reason. */
function canopyMismatchWith(map: CanopyMap, grid: { zoom: number; originPx: { x: number; y: number }; width: number; height: number }): string | null {
  return canopyGridMismatch(map.header.grid, grid);
}
