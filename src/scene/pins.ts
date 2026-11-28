/**
 * Station pins: a stem, a round head and a label chip for every station that
 * passes the layer filters. Stems and heads are one draw call each; labels are
 * CSS2D elements so they stay crisp and selectable by the declutter pass.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Points,
  ShaderMaterial,
  Vector3,
} from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Station } from '../contract';
import type { TerrainFrame } from '../geo';
import { formatTemp, type Unit } from '../ui/format';
import { hexToRgb, textColorFor, type ColorScale } from './colorScale';
import { labelRank, type LabelCandidate } from './declutter';

/** Height of every stem above its ground point, km. Not exaggerated. */
export const STEM_KM = 0.35;
/** Head dot diameter, CSS px. */
export const HEAD_PX = 9;
/** Screen px from a head's centre up to the middle of its label box. */
export const LABEL_LIFT_PX = 20;
const WATER_CHIP_BG = '#0e3a55';
const WATER_CHIP_FG = '#d8f1ff';

export interface ScreenPoint {
  x: number;
  y: number;
  onScreen: boolean;
}
export type Projector = (world: Vector3) => ScreenPoint;

interface Entry {
  station: Station;
  /** Ground height in km, before exaggeration. */
  groundKm: number;
  x: number;
  z: number;
  head: Vector3;
  label: CSS2DObject;
  chip: HTMLElement;
  ageMin: number;
}

const HEAD_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute float aKind;
  uniform float uSize;
  varying vec3 vColor;
  varying float vKind;
  void main() {
    vColor = aColor;
    vKind = aKind;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uSize;
  }
`;

// Colours are written to the attribute as plain sRGB 0..1 and output untouched.
const HEAD_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vKind;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    vec3 fill = vColor;
    float edge;
    if (vKind > 0.5) {
      float d = abs(p.x) + abs(p.y);
      if (d > 1.0) discard;
      fill = vec3(0.3608, 0.7843, 1.0);
      edge = smoothstep(0.66, 0.78, d);
    } else {
      float d = length(p);
      if (d > 1.0) discard;
      edge = smoothstep(0.68, 0.8, d);
    }
    gl_FragColor = vec4(mix(fill, vec3(1.0), edge), 1.0);
  }
`;

export interface ChipSpec {
  variant: 'agency' | 'citizen' | 'water';
  /** The temperature text, e.g. `38\u00b0`. The chip adds the `\u2248` prefix or `?` suffix itself. */
  text: string;
  /** The scale colour for this temperature. */
  scaleHex: string;
  stale?: boolean;
  suspect?: boolean;
}

/** One label chip. Styling lives in style.css (`.chip`); also used by the legend key. */
export function makeChip(spec: ChipSpec): HTMLElement {
  const chip = document.createElement('div');
  chip.className = `chip chip--${spec.variant}`;
  if (spec.variant === 'water') {
    chip.textContent = `\u2248 ${spec.text}`;
    chip.style.setProperty('--chip-bg', WATER_CHIP_BG);
    chip.style.setProperty('--chip-fg', WATER_CHIP_FG);
  } else if (spec.suspect) {
    chip.textContent = `${spec.text}?`;
    chip.classList.add('is-suspect');
    chip.style.setProperty('--chip-bg', 'transparent');
    chip.style.setProperty('--chip-fg', '#e6edf2');
    chip.style.setProperty('--chip-edge', spec.scaleHex);
  } else {
    chip.textContent = spec.text;
    chip.style.setProperty('--chip-bg', spec.scaleHex);
    chip.style.setProperty('--chip-fg', textColorFor(spec.scaleHex));
  }
  if (spec.stale) chip.classList.add('is-stale');
  return chip;
}

function buildChip(station: Station, scale: ColorScale, unit: Unit): { wrapper: HTMLElement; chip: HTMLElement } {
  const h = station.headline;
  const chip = makeChip({
    variant: h.kind === 'water' ? 'water' : station.operator === 'citizen' ? 'citizen' : 'agency',
    text: formatTemp(h.tempC, unit, 0),
    scaleHex: scale.hexAtC(h.tempC),
    stale: station.stale,
    suspect: station.suspect,
  });
  const wrapper = document.createElement('div');
  wrapper.className = 'pin-label';
  wrapper.appendChild(chip);
  return { wrapper, chip };
}

export class PinLayer {
  readonly group = new Group();
  private entries: Entry[] = [];
  private byKey = new Map<string, Entry>();
  private stems: LineSegments | null = null;
  private heads: Points | null = null;
  private readonly stemMaterial = new LineBasicMaterial({ color: '#cfd8de', transparent: true, opacity: 0.6 });
  private readonly headMaterial: ShaderMaterial;
  private readonly ring: CSS2DObject;
  private exaggeration = 2.5;
  private selectedKey: string | null = null;
  private hoveredKey: string | null = null;

  constructor(
    private readonly frame: TerrainFrame,
    pixelRatio: number,
  ) {
    this.headMaterial = new ShaderMaterial({
      uniforms: { uSize: { value: HEAD_PX * pixelRatio } },
      vertexShader: HEAD_VERT,
      fragmentShader: HEAD_FRAG,
      transparent: true,
      depthWrite: false,
    });
    const ringEl = document.createElement('div');
    ringEl.className = 'pin-ring';
    this.ring = new CSS2DObject(ringEl);
    this.ring.visible = false;
    this.group.add(this.ring);
  }

  setPixelRatio(pixelRatio: number): void {
    (this.headMaterial.uniforms.uSize as { value: number }).value = HEAD_PX * pixelRatio;
  }

  /** Rebuild the pins for these stations. Returns the stations that fall outside the baked terrain. */
  setData(stations: readonly Station[], scale: ColorScale, unit: Unit, now: Date): Station[] {
    for (const e of this.entries) this.group.remove(e.label);
    this.entries = [];
    this.byKey.clear();
    const unplaced: Station[] = [];
    for (const station of stations) {
      const elev = this.frame.elevationAt(station.lon, station.lat);
      if (elev === null) {
        unplaced.push(station);
        continue;
      }
      const w = this.frame.lonLatToWorld(station.lon, station.lat);
      const { wrapper, chip } = buildChip(station, scale, unit);
      const label = new CSS2DObject(wrapper);
      label.center.set(0.5, 1);
      this.group.add(label);
      const observed = Date.parse(station.headline.observedAt);
      const entry: Entry = {
        station,
        groundKm: elev / 1000,
        x: w.x,
        z: w.z,
        head: new Vector3(),
        label,
        chip,
        ageMin: Number.isNaN(observed) ? Infinity : (now.getTime() - observed) / 60_000,
      };
      this.entries.push(entry);
      this.byKey.set(station.key, entry);
    }
    this.rebuildGeometry(scale);
    this.applyFlags();
    return unplaced;
  }

  private rebuildGeometry(scale: ColorScale): void {
    if (this.stems) {
      this.group.remove(this.stems);
      this.stems.geometry.dispose();
    }
    if (this.heads) {
      this.group.remove(this.heads);
      this.heads.geometry.dispose();
    }
    const n = this.entries.length;
    const stemPos = new Float32Array(n * 6);
    const headPos = new Float32Array(n * 3);
    const headColor = new Float32Array(n * 3);
    const headKind = new Float32Array(n);
    this.entries.forEach((e, i) => {
      const [r, g, b] = hexToRgb(scale.hexAtC(e.station.headline.tempC));
      headColor[i * 3] = r / 255;
      headColor[i * 3 + 1] = g / 255;
      headColor[i * 3 + 2] = b / 255;
      headKind[i] = e.station.headline.kind === 'water' ? 1 : 0;
    });
    const stemGeo = new BufferGeometry();
    stemGeo.setAttribute('position', new BufferAttribute(stemPos, 3));
    const headGeo = new BufferGeometry();
    headGeo.setAttribute('position', new BufferAttribute(headPos, 3));
    headGeo.setAttribute('aColor', new BufferAttribute(headColor, 3));
    headGeo.setAttribute('aKind', new BufferAttribute(headKind, 1));
    this.stems = new LineSegments(stemGeo, this.stemMaterial);
    this.heads = new Points(headGeo, this.headMaterial);
    // Positions change with the exaggeration slider; skip bounding-sphere upkeep for ~125 items.
    this.stems.frustumCulled = false;
    this.heads.frustumCulled = false;
    this.heads.renderOrder = 2;
    this.group.add(this.stems, this.heads);
    this.layout();
  }

  /** Recompute every pin position for the current exaggeration. */
  private layout(): void {
    if (!this.stems || !this.heads) return;
    const stemPos = (this.stems.geometry.getAttribute('position') as BufferAttribute).array as Float32Array;
    const headPos = (this.heads.geometry.getAttribute('position') as BufferAttribute).array as Float32Array;
    this.entries.forEach((e, i) => {
      // A hair above the surface so the stem does not z-fight with the terrain.
      const groundY = e.groundKm * this.exaggeration + 0.004;
      const headY = groundY + STEM_KM;
      stemPos.set([e.x, groundY, e.z, e.x, headY, e.z], i * 6);
      headPos.set([e.x, headY, e.z], i * 3);
      e.head.set(e.x, headY, e.z);
      e.label.position.copy(e.head);
    });
    (this.stems.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (this.heads.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    this.updateRing();
  }

  setExaggeration(f: number): void {
    this.exaggeration = f;
    this.layout();
  }

  setSelected(key: string | null): void {
    this.selectedKey = key;
    this.applyFlags();
    this.updateRing();
  }

  setHovered(key: string | null): void {
    this.hoveredKey = key;
    this.applyFlags();
  }

  private applyFlags(): void {
    for (const e of this.entries) {
      e.chip.classList.toggle('is-selected', e.station.key === this.selectedKey);
      e.chip.classList.toggle('is-hover', e.station.key === this.hoveredKey);
    }
  }

  private updateRing(): void {
    const e = this.selectedKey ? this.byKey.get(this.selectedKey) : undefined;
    this.ring.visible = !!e;
    if (e) this.ring.position.copy(e.head);
  }

  has(key: string): boolean {
    return this.byKey.has(key);
  }

  /** Label candidates for the declutter pass, anchored above each head. */
  candidates(project: Projector): LabelCandidate[] {
    return this.entries.map((e) => {
      const p = project(e.head);
      const key = e.station.key;
      return {
        id: key,
        x: p.x,
        y: p.y - LABEL_LIFT_PX,
        rank: labelRank(e.station, key === this.selectedKey, key === this.hoveredKey),
        tieBreak: e.ageMin,
        onScreen: p.onScreen,
      };
    });
  }

  applyKept(kept: ReadonlySet<string>): void {
    for (const e of this.entries) e.label.visible = kept.has(e.station.key);
  }

  /** The head nearest to a screen point, if one lies within `maxPx`. */
  nearestHead(project: Projector, sx: number, sy: number, maxPx: number): string | null {
    let best: string | null = null;
    let bestD = maxPx;
    for (const e of this.entries) {
      const p = project(e.head);
      if (!p.onScreen) continue;
      const d = Math.hypot(p.x - sx, p.y - sy);
      if (d <= bestD) {
        bestD = d;
        best = e.station.key;
      }
    }
    return best;
  }

  get count(): number {
    return this.entries.length;
  }

  dispose(): void {
    for (const e of this.entries) this.group.remove(e.label);
    this.group.remove(this.ring);
    this.stems?.geometry.dispose();
    this.heads?.geometry.dispose();
    this.stemMaterial.dispose();
    this.headMaterial.dispose();
    this.entries = [];
    this.byKey.clear();
  }
}
