/**
 * The device's position on the map: a ring on the ground that is as wide as the position's accuracy, and a blue dot
 * that always reads (a CSS2D element, like the temperature values). Neither is pickable and neither blocks picking:
 * the ring's raycast is switched off, and the map's click handler only tests the terrain and the pins.
 *
 * The marker lives in the terrain group (the caller passes it), whose y scale is the vertical exaggeration, so heights
 * here are plain kilometres of ground and the marker follows the exaggeration with no further code.
 */
import { BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, type Object3D } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { TerrainFrame } from '../geo';

export interface UserLocation {
  lon: number;
  lat: number;
  accuracyM: number;
}

/** The ring's smallest radius, km: a very good fix still draws a ring that can be seen from the starting view. */
export const RING_MIN_KM = 0.06;
/** The ring's largest radius, km: a coarse fix does not paint the whole map. */
export const RING_MAX_KM = 5;
/** Vertices around the ring. */
export const RING_SEGMENTS = 48;
/** How far above the ground each ring vertex sits, km, so it does not sink into a slope. */
export const RING_LIFT_KM = 0.004;

/** The ring's radius in kilometres for an accuracy in metres, between `RING_MIN_KM` and `RING_MAX_KM`. */
export function ringRadiusKm(accuracyM: number): number {
  if (!Number.isFinite(accuracyM)) return RING_MIN_KM;
  return Math.min(RING_MAX_KM, Math.max(RING_MIN_KM, accuracyM / 1000));
}

export interface RingVertex {
  x: number;
  y: number;
  z: number;
}

/**
 * `segments` vertices around a circle of `radiusKm` at `centre` (world km), starting at the east and turning once,
 * each at the ground height `heightKmAt(x, z)` plus `RING_LIFT_KM`.
 */
export function drapedRing(
  centre: { x: number; z: number },
  radiusKm: number,
  segments: number,
  heightKmAt: (x: number, z: number) => number,
): RingVertex[] {
  const out: RingVertex[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x = centre.x + Math.cos(a) * radiusKm;
    const z = centre.z + Math.sin(a) * radiusKm;
    out.push({ x, y: heightKmAt(x, z) + RING_LIFT_KM, z });
  }
  return out;
}

/** The view is kept at least this far from the target after a focus, km. */
export const FOCUS_MIN_KM = 3;
/** The view is kept at most this far from the target after a focus, km. */
export const FOCUS_MAX_KM = 12;

type Vec = { x: number; y: number; z: number };

/**
 * Where the orbit target and the camera go to put `next` in the middle of the view: the camera keeps its direction from
 * the target and its distance, pulled into `FOCUS_MIN_KM`..`FOCUS_MAX_KM`. A camera exactly on its target looks from
 * the south, above. Pure.
 */
export function focusPose(camera: Vec, target: Vec, next: Vec): { target: Vec; camera: Vec } {
  let ox = camera.x - target.x;
  let oy = camera.y - target.y;
  let oz = camera.z - target.z;
  let len = Math.hypot(ox, oy, oz);
  if (len < 1e-9) {
    ox = 0;
    oy = 0.6;
    oz = 0.8;
    len = 1;
  }
  const wanted = Math.min(FOCUS_MAX_KM, Math.max(FOCUS_MIN_KM, len));
  const k = wanted / len;
  return { target: { ...next }, camera: { x: next.x + ox * k, y: next.y + oy * k, z: next.z + oz * k } };
}

const BLUE = '#2a7bf6';

export class LocationMarker {
  private readonly group = new Group();
  private readonly ring: Mesh;
  private readonly fill: Mesh;
  private readonly dot: CSS2DObject;
  private readonly materials: MeshBasicMaterial[];

  constructor(
    private readonly frame: TerrainFrame,
    private readonly parent: Object3D,
  ) {
    const ringMat = new MeshBasicMaterial({ color: BLUE, side: DoubleSide, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false });
    const fillMat = new MeshBasicMaterial({ color: BLUE, side: DoubleSide, transparent: true, opacity: 0.16, depthTest: false, depthWrite: false });
    this.materials = [ringMat, fillMat];
    this.ring = new Mesh(new BufferGeometry(), ringMat);
    this.fill = new Mesh(new BufferGeometry(), fillMat);
    for (const mesh of [this.fill, this.ring]) {
      mesh.raycast = () => {}; // never a pick target
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
    this.fill.renderOrder = 21;
    this.ring.renderOrder = 22;
    const element = document.createElement('div');
    element.className = 'me-dot';
    element.appendChild(document.createElement('span')).className = 'me-dot-pulse';
    element.appendChild(document.createElement('span')).className = 'me-dot-core';
    this.dot = new CSS2DObject(element);
    this.dot.center.set(0.5, 0.5);
    this.group.add(this.dot);
    this.group.visible = false;
    parent.add(this.group);
  }

  /** Shows the marker at a position, or hides it when null or outside the map's terrain. */
  set(loc: UserLocation | null): void {
    const ground = loc ? this.frame.elevationAt(loc.lon, loc.lat) : null;
    if (!loc || ground === null) {
      this.group.visible = false;
      return;
    }
    const centre = this.frame.lonLatToWorld(loc.lon, loc.lat);
    const heightKmAt = (x: number, z: number): number => {
      const ll = this.frame.worldToLonLat(x, z);
      return (this.frame.elevationAt(ll.lon, ll.lat) ?? ground) / 1000;
    };
    const radius = ringRadiusKm(loc.accuracyM);
    const outer = drapedRing(centre, radius, RING_SEGMENTS, heightKmAt);
    const width = Math.min(0.03, Math.max(0.006, radius * 0.1));
    const inner = drapedRing(centre, radius - width, RING_SEGMENTS, heightKmAt);
    const n = RING_SEGMENTS;

    // The ring: a band between the inner and outer circles, two triangles per segment.
    const band: number[] = [];
    for (const v of outer) band.push(v.x, v.y, v.z);
    for (const v of inner) band.push(v.x, v.y, v.z);
    const bandIndex: number[] = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      bandIndex.push(i, n + i, j, j, n + i, n + j);
    }
    this.replace(this.ring, band, bandIndex);

    // The fill: a fan from the centre to the outer circle.
    const fan: number[] = [centre.x, ground / 1000 + RING_LIFT_KM, centre.z];
    for (const v of outer) fan.push(v.x, v.y, v.z);
    const fanIndex: number[] = [];
    for (let i = 0; i < n; i++) fanIndex.push(0, 1 + i, 1 + ((i + 1) % n));
    this.replace(this.fill, fan, fanIndex);

    this.dot.position.set(centre.x, ground / 1000 + RING_LIFT_KM, centre.z);
    this.group.visible = true;
  }

  private replace(mesh: Mesh, positions: number[], index: number[]): void {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setIndex(index);
    mesh.geometry.dispose();
    mesh.geometry = geometry;
  }

  dispose(): void {
    this.parent.remove(this.group);
    this.ring.geometry.dispose();
    this.fill.geometry.dispose();
    for (const m of this.materials) m.dispose();
    this.dot.element.remove();
  }
}
