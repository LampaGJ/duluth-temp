/**
 * The three.js map: renderer, camera, controls, terrain, pins, labels, picking.
 * Renders on demand: a frame is drawn only when the camera, data or labels change.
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
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import type { ModelField, Station } from '../contract';
import { createTerrainFrame, globalPxToLonLat, type TerrainFrame } from '../geo';
import type { Unit } from '../ui/format';
import type { ColorScale } from './colorScale';
import { declutter } from './declutter';
import { buildOuterGeometry, pixelSizeKm, rimAlpha, type OuterTerrainData } from './outer';
import { PinLayer, type Projector } from './pins';
import { PlaceLayer } from './places';
import { hillshade, paintTerrain, sampleField } from './shade';
import { buildTerrainGeometries, type TerrainData } from './terrain';

export const CITY_HALL = { lat: 46.7867, lon: -92.1005 };
export const DEFAULT_EXAGGERATION = 2.5;

const BACKGROUND = '#0b1014';
const SKIRT_COLOR = '#151c22';
const START_DISTANCE_KM = 40;
const START_BEARING_DEG = 125;
const START_ELEVATION_DEG = 32;
const HOVER_RADIUS_PX = 14;
const CLICK_SLOP_PX = 5;
const LABEL_PASS_MS = 150;
/** Far enough to see the whole disc (diameter about 140 km) from the farthest zoom-out. */
const MAX_DISTANCE_KM = 260;
const CAMERA_FAR_KM = 700;
/** The transparent outer mesh draws before every other transparent object (pins, markers), so they composite over it. */
const OUTER_RENDER_ORDER = -10;

export type Selection = { kind: 'station'; key: string } | { kind: 'point'; lat: number; lon: number } | null;

export interface SceneHandlers {
  onSelectStation(key: string): void;
  onSelectPoint(lat: number, lon: number): void;
  onHover(key: string | null): void;
  /** Compass bearing the camera looks toward, degrees. Called when it changes. */
  onViewBearing(deg: number): void;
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
  private outer: { mesh: Mesh; data: OuterTerrainData; frame: TerrainFrame } | null = null;
  private readonly pins: PinLayer;
  private readonly places: PlaceLayer;
  private readonly marker = new Group();
  private readonly texture: CanvasTexture;
  private readonly textureCtx: CanvasRenderingContext2D;
  private readonly shade: Float32Array;
  private readonly colLon: Float64Array;
  private readonly rowLat: Float64Array;
  private readonly resizeObserver: ResizeObserver;
  private readonly raycaster = new Raycaster();
  private readonly tmp = new Vector3();

  private exaggeration = DEFAULT_EXAGGERATION;
  private field: ModelField | null = null;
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
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer = new WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(dpr);
    this.renderer.domElement.className = 'gl';
    container.appendChild(this.renderer.domElement);

    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.domElement.className = 'labels';
    this.labelRenderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(this.labelRenderer.domElement);

    this.scene.background = new Color(BACKGROUND);

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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

    const canvas = document.createElement('canvas');
    canvas.width = meta.width;
    canvas.height = meta.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available to paint the terrain');
    this.textureCtx = ctx;
    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();

    this.shade = hillshade(terrain.heights, meta.width, meta.height, frame.kmPerPx * 1000);
    this.colLon = new Float64Array(meta.width);
    this.rowLat = new Float64Array(meta.height);
    for (let i = 0; i < meta.width; i++) this.colLon[i] = globalPxToLonLat(meta.originPx.x + i + 0.5, meta.originPx.y, meta.zoom).lon;
    for (let j = 0; j < meta.height; j++) this.rowLat[j] = globalPxToLonLat(meta.originPx.x, meta.originPx.y + j + 0.5, meta.zoom).lat;
    this.paint();

    // DoubleSide: cheap insurance against a winding mistake hiding the whole map.
    this.terrainMesh = new Mesh(geos.top, new MeshBasicMaterial({ map: this.texture, side: DoubleSide }));
    this.skirtMesh = new Mesh(geos.skirt, new MeshBasicMaterial({ color: SKIRT_COLOR, side: DoubleSide }));
    this.terrainGroup.add(this.terrainMesh, this.skirtMesh);
    this.terrainGroup.scale.y = this.exaggeration;
    this.scene.add(this.terrainGroup);

    this.pins = new PinLayer(frame, dpr);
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

    // Camera: out over the lake, looking back at the hillside.
    const hall = frame.lonLatToWorld(CITY_HALL.lon, CITY_HALL.lat);
    const hallKm = (frame.elevationAt(CITY_HALL.lon, CITY_HALL.lat) ?? meta.waterLevelM ?? 200) / 1000;
    this.controls.target.set(hall.x, hallKm * this.exaggeration, hall.z);
    const bearing = (START_BEARING_DEG * Math.PI) / 180;
    const elev = (START_ELEVATION_DEG * Math.PI) / 180;
    this.camera.position.set(
      hall.x + Math.sin(bearing) * Math.cos(elev) * START_DISTANCE_KM,
      this.controls.target.y + Math.sin(elev) * START_DISTANCE_KM,
      hall.z - Math.cos(bearing) * Math.cos(elev) * START_DISTANCE_KM,
    );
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
    this.paint();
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
    const rgba = paintTerrain({ width, height, heights: data.heights, hillshade: shade, waterLevelM: data.meta.waterLevelM });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available to paint the outer terrain');
    const image = ctx.createImageData(width, height);
    image.data.set(rgba);
    ctx.putImageData(image, 0, 0);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();

    // Per-vertex alpha (the colour attribute's 4th component) carries the soft rim. Blended, but it still
    // writes depth: the surface hides its own far side, and a transparent mesh with depthWrite off would
    // paint ridges in index order. The polygon offset makes the inner mesh win any depth tie in the overlap.
    const material = new MeshBasicMaterial({
      map: texture,
      vertexColors: true,
      transparent: true,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const mesh = new Mesh(built.geometry, material);
    mesh.renderOrder = OUTER_RENDER_ORDER;
    this.terrainGroup.add(mesh);
    // Where the outer surface lies a little below the inner edge, the skirt wall shows. Give it the colour of
    // the terrain at the edge (land or water) instead of the dark block colour, so it reads as ground, not an outline.
    const darkSkirt = this.skirtMesh.material;
    this.skirtMesh.material = new MeshBasicMaterial({ map: this.texture, side: DoubleSide });
    if (!Array.isArray(darkSkirt)) darkSkirt.dispose();
    this.outer = { mesh, data, frame: createTerrainFrame(data.meta, data.heights) };
    this.outerStats = { step: built.step, vertexCount: built.vertexCount, triangleCount: built.triangleCount };
    this.requestRender();
  }

  /** Terrain height in metres at a point: the inner grid, else the outer grid, else null. */
  elevationAt(lon: number, lat: number): number | null {
    return this.terrain.frame.elevationAt(lon, lat) ?? this.outer?.frame.elevationAt(lon, lat) ?? null;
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
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelRenderer.domElement.remove();
  }

  // ---- painting ------------------------------------------------------------

  private paint(): void {
    const { width, height } = this.terrain.meta;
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
    });
    const image = this.textureCtx.createImageData(width, height);
    image.data.set(rgba);
    this.textureCtx.putImageData(image, 0, 0);
    this.texture.needsUpdate = true;
  }

  // ---- render loop (on demand) -------------------------------------------------

  private tick = (): void => {
    this.frameQueued = false;
    if (this.disposed) return;
    const moved = this.controls.update();
    this.render();
    if (moved) this.requestRender(); // damping keeps going until it settles
  };

  private render(): void {
    const dist = this.camera.position.distanceTo(this.controls.target);
    this.marker.children.forEach((c) => c.scale.setScalar(Math.min(2, Math.max(0.12, dist / 30))));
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
    const kept = declutter([...this.pins.candidates(this.project), ...this.places.candidates(this.project)]);
    this.pins.applyKept(kept);
    this.places.applyKept(kept);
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
    this.setHovered(this.pins.nearestHead(this.project, p.x, p.y, HOVER_RADIUS_PX));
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
    const key = this.pins.nearestHead(this.project, p.x, p.y, HOVER_RADIUS_PX);
    if (key) {
      this.handlers.onSelectStation(key);
      return;
    }
    const hit = this.pickTerrain(p.x, p.y);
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
