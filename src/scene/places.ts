/** Quiet place-name labels on the terrain. Never clickable; dropped first by the declutter pass. */

import { Group, Vector3 } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { TerrainFrame } from '../geo';
import { RANK_PLACE, type LabelCandidate } from './declutter';
import type { Projector } from './pins';

export const PLACES = [
  { name: 'Duluth', lat: 46.7867, lon: -92.1005 },
  { name: 'Superior', lat: 46.7208, lon: -92.1041 },
  { name: 'Hermantown', lat: 46.8069, lon: -92.2382 },
  { name: 'Proctor', lat: 46.7472, lon: -92.2255 },
  { name: 'Esko', lat: 46.7058, lon: -92.3632 },
  { name: 'Park Point', lat: 46.74, lon: -92.06 },
  { name: 'Lake Superior', lat: 46.8, lon: -91.95 },
] as const;

/** Rough label box: 8 px per letter (uppercase with letter-spacing) plus padding. */
const boxWidth = (name: string) => name.length * 8 + 8;

interface PlaceEntry {
  name: string;
  groundKm: number;
  x: number;
  z: number;
  anchor: Vector3;
  label: CSS2DObject;
}

export class PlaceLayer {
  readonly group = new Group();
  private entries: PlaceEntry[] = [];

  constructor(frame: TerrainFrame, private exaggeration: number) {
    for (const p of PLACES) {
      const elev = frame.elevationAt(p.lon, p.lat);
      if (elev === null) continue;
      const w = frame.lonLatToWorld(p.lon, p.lat);
      const el = document.createElement('div');
      el.className = 'place';
      el.textContent = p.name;
      const label = new CSS2DObject(el);
      this.group.add(label);
      this.entries.push({ name: p.name, groundKm: elev / 1000, x: w.x, z: w.z, anchor: new Vector3(), label });
    }
    this.layout();
  }

  private layout(): void {
    for (const e of this.entries) {
      e.anchor.set(e.x, e.groundKm * this.exaggeration, e.z);
      e.label.position.copy(e.anchor);
    }
  }

  setExaggeration(f: number): void {
    this.exaggeration = f;
    this.layout();
  }

  candidates(project: Projector): LabelCandidate[] {
    return this.entries.map((e) => {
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
