/** Quiet place-name labels on the terrain. Never clickable; dropped first by the declutter pass. */

import { Group, Vector3 } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { TerrainFrame } from '../geo';
import { RANK_PLACE, type LabelCandidate } from './declutter';
import type { Projector } from './pins';
import { structureY } from './structures';

export const PLACES = [
  { name: 'Duluth', lat: 46.7867, lon: -92.1005 },
  { name: 'Superior', lat: 46.7208, lon: -92.1041 },
  { name: 'Hermantown', lat: 46.8069, lon: -92.2382 },
  { name: 'Proctor', lat: 46.7472, lon: -92.2255 },
  { name: 'Esko', lat: 46.7058, lon: -92.3632 },
  { name: 'Park Point', lat: 46.74, lon: -92.06 },
  { name: 'Lake Superior', lat: 46.8, lon: -91.95 },
] as const;

/**
 * The names in `PLACES` that a town area carries as its own label ("Hermantown", "Proctor", "Superior", "Esko"). While the
 * Neighborhoods layer is on, that area has its flag with the same name, so the plain place label is left out; with the layer off it returns.
 */
export function placesCoveredByAreas(areas: readonly { kind?: string; label: string }[]): Set<string> {
  const towns = new Set(areas.filter((a) => a.kind === 'town').map((a) => a.label));
  return new Set(PLACES.filter((p) => towns.has(p.name)).map((p) => p.name));
}

/**
 * The landmark bridges' names, shown with the roads and rail layer. Kept apart from `PLACES`, which also names where a reading is
 * ("near Hermantown"). Each label stands this high over the water: the top of the bridge (sheet: Aerial Lift towers about 185 ft over
 * an 18 ft deck; Blatnik arch crown about 250 ft; Bong arch about 205 ft), so it sits on the structure, not in the water under it.
 * The height over the water takes the milder structure exaggeration (`structureY`), as the bridge models do.
 */
export const BRIDGE_PLACES = [
  { name: 'Aerial Lift Bridge', lat: 46.77899, lon: -92.09291, aboveWaterM: 62 },
  { name: 'Blatnik Bridge', lat: 46.7497, lon: -92.1012, aboveWaterM: 76 },
  { name: 'Bong Bridge', lat: 46.731603, lon: -92.143494, aboveWaterM: 62 },
] as const;

/** Rough label box: 8 px per letter (uppercase with letter-spacing) plus padding. */
const boxWidth = (name: string) => name.length * 8 + 8;

interface PlaceEntry {
  name: string;
  /** A bridge name: shown only with the roads and rail layer. */
  bridge: boolean;
  groundKm: number;
  /** Height above `groundKm` (a bridge top), km: it takes the milder structure exaggeration, like the bridge models. */
  aboveKm: number;
  x: number;
  z: number;
  anchor: Vector3;
  label: CSS2DObject;
}

export class PlaceLayer {
  readonly group = new Group();
  private entries: PlaceEntry[] = [];
  private bridgesVisible = true;
  /** Place names that a flag already carries, and whether the flags are showing: while both hold, the plain label stays out. */
  private covered: ReadonlySet<string> = new Set();
  private hoodsOn = false;

  constructor(
    frame: TerrainFrame,
    private exaggeration: number,
  ) {
    for (const p of PLACES) {
      const elev = frame.elevationAt(p.lon, p.lat);
      if (elev === null) continue;
      const w = frame.lonLatToWorld(p.lon, p.lat);
      const el = document.createElement('div');
      el.className = 'place';
      el.textContent = p.name;
      const label = new CSS2DObject(el);
      this.group.add(label);
      this.entries.push({ name: p.name, bridge: false, groundKm: elev / 1000, aboveKm: 0, x: w.x, z: w.z, anchor: new Vector3(), label });
    }
    const water = frame.meta.waterLevelM ?? 0;
    for (const p of BRIDGE_PLACES) {
      const elev = frame.elevationAt(p.lon, p.lat);
      if (elev === null) continue;
      const w = frame.lonLatToWorld(p.lon, p.lat);
      const el = document.createElement('div');
      el.className = 'place place-bridge';
      el.textContent = p.name;
      const label = new CSS2DObject(el);
      this.group.add(label);
      const base = Math.max(elev, water);
      this.entries.push({ name: p.name, bridge: true, groundKm: base / 1000, aboveKm: Math.max(0, water + p.aboveWaterM - base) / 1000, x: w.x, z: w.z, anchor: new Vector3(), label });
    }
    this.layout();
  }

  private layout(): void {
    for (const e of this.entries) {
      e.anchor.set(e.x, structureY(e.groundKm, e.aboveKm, this.exaggeration), e.z);
      e.label.position.copy(e.anchor);
    }
  }

  setExaggeration(f: number): void {
    this.exaggeration = f;
    this.layout();
  }

  /** Show the bridge names (with the roads and rail layer) or leave them out of the declutter pass. */
  setBridgesVisible(on: boolean): void {
    this.bridgesVisible = on;
  }

  /** The names that town flags carry (`placesCoveredByAreas`); the plain labels of those names hide while the flags show. */
  setCoveredNames(names: ReadonlySet<string>): void {
    this.covered = names;
  }

  /** Whether the Neighborhoods layer is showing its flags. */
  setHoodsOn(on: boolean): void {
    this.hoodsOn = on;
  }

  candidates(project: Projector): LabelCandidate[] {
    return this.entries
      .filter((e) => (this.bridgesVisible || !e.bridge) && !(this.hoodsOn && !e.bridge && this.covered.has(e.name)))
      .map((e) => {
        const p = project(e.anchor);
        return { id: `place:${e.name}`, x: p.x, y: p.y, rank: RANK_PLACE, tieBreak: 0, w: boxWidth(e.name), h: 14, onScreen: p.onScreen };
      });
  }

  applyKept(kept: ReadonlySet<string>): void {
    for (const e of this.entries) e.label.visible = kept.has(`place:${e.name}`);
  }

  dispose(): void {
    for (const e of this.entries) this.group.remove(e.label);
    this.entries = [];
  }
}
