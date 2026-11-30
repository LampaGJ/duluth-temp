/**
 * Station values: for every station that passes the layer filters, its temperature as bold text coloured by
 * the scale, centred on the station's ground point. There is no dot, stem or box. The values are CSS2D
 * elements, so they stay crisp; the declutter pass decides which are shown, and the same pass's boxes
 * answer hover and click.
 */

import { EXAGGERATION_DEFAULT } from '../ui/exaggeration';
import { Group, Vector3 } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Station } from '../contract';
import type { TerrainFrame } from '../geo';
import { formatTemp, type Unit } from '../ui/format';
import { hexToRgb, legibleTextColor, rgbToHex, type ColorScale } from './colorScale';
import { labelRank, type LabelCandidate } from './declutter';
import { ACTIVE_FONT_PX, labelBoxSize, pickLabel, valueLabelText, VALUE_FONT_PX, type PickBox, type ValueSpec } from './labelBox';
import { drawnKeys } from './pinVisibility';
import { WATER_RGB } from './shade';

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
  /** The station's ground point in world space; the value is centred on it. */
  anchor: Vector3;
  label: CSS2DObject;
  value: HTMLElement;
  /** The text on screen, kept for sizing the label box. */
  text: string;
  /** True while the declutter pass keeps this value on screen; only a shown value can be hit. */
  shown: boolean;
  /** False while the value is left out because the area averages show instead (see `drawsValue`): it takes no part in declutter or picking. */
  drawn: boolean;
  ageMin: number;
}

export interface ValueLabelSpec extends ValueSpec {
  /** The scale colour for this temperature. */
  scaleHex: string;
  stale?: boolean;
  /** The station's position is a default, not where it stands: drawn with a dashed frame (`.is-unplaced`). */
  positionNotSet?: boolean;
}

/** The scale colour made legible over the dark water colour (see {@link legibleTextColor}). */
export function legibleHex(scaleHex: string): string {
  return rgbToHex(legibleTextColor(hexToRgb(scaleHex), WATER_RGB));
}

/**
 * One value label. Styling lives in style.css (`.value`); the legend key uses this too, so the key cannot
 * drift from the map. A suspect reading is left out of the scale, so it keeps the plain text colour.
 */
export function makeValueLabel(spec: ValueLabelSpec): HTMLElement {
  const value = document.createElement('div');
  value.className = `value value--${spec.variant}`;
  value.textContent = valueLabelText(spec);
  if (spec.suspect && spec.variant !== 'water') value.classList.add('is-suspect');
  else value.style.color = legibleHex(spec.scaleHex);
  if (spec.stale) value.classList.add('is-stale');
  if (spec.positionNotSet) value.classList.add('is-unplaced');
  return value;
}

function buildValue(station: Station, scale: ColorScale, unit: Unit): { wrapper: HTMLElement; value: HTMLElement; text: string } {
  const h = station.headline;
  const spec: ValueLabelSpec = {
    variant: h.kind === 'water' ? 'water' : station.operator === 'citizen' ? 'citizen' : 'agency',
    text: formatTemp(h.tempC, unit, 0),
    scaleHex: scale.hexAtC(h.tempC),
    stale: station.stale,
    suspect: station.suspect,
    positionNotSet: station.positionNotSet === true,
  };
  const value = makeValueLabel(spec);
  const wrapper = document.createElement('div');
  wrapper.className = 'pin-label';
  wrapper.appendChild(value);
  return { wrapper, value, text: valueLabelText(spec) };
}

export class PinLayer {
  readonly group = new Group();
  private entries: Entry[] = [];
  private byKey = new Map<string, Entry>();
  private readonly ring: CSS2DObject;
  private exaggeration = EXAGGERATION_DEFAULT;
  private selectedKey: string | null = null;
  private hoveredKey: string | null = null;
  /** Mirrors the Neighborhoods layer switch. */
  private hoodsVisible = true;
  /** The area averages are really drawing (file loaded, flag shader works); false until then, so every value draws. */
  private averagesDrawing = false;

  constructor(private readonly frame: TerrainFrame) {
    const ringEl = document.createElement('div');
    ringEl.className = 'pin-ring';
    this.ring = new CSS2DObject(ringEl);
    this.ring.visible = false;
    this.group.add(this.ring);
  }

  /**
   * The outer disc's ground height (metres) at a point, or null where the disc does not show it. A station outside the inner
   * terrain stands on it; without it (no outer disc yet) such a station is unplaced. Takes effect at the next `setData`.
   */
  private outerGround: ((lon: number, lat: number) => number | null) | null = null;

  setOuterGround(fn: ((lon: number, lat: number) => number | null) | null): void {
    this.outerGround = fn;
  }

  /** Rebuild the values for these stations. Returns the stations that fall outside the baked terrain and the outer disc. */
  setData(stations: readonly Station[], scale: ColorScale, unit: Unit, now: Date): Station[] {
    for (const e of this.entries) this.group.remove(e.label);
    this.entries = [];
    this.byKey.clear();
    const unplaced: Station[] = [];
    for (const station of stations) {
      const elev = this.frame.elevationAt(station.lon, station.lat) ?? this.outerGround?.(station.lon, station.lat) ?? null;
      if (elev === null) {
        unplaced.push(station);
        continue;
      }
      const w = this.frame.lonLatToWorld(station.lon, station.lat);
      const { wrapper, value, text } = buildValue(station, scale, unit);
      const label = new CSS2DObject(wrapper);
      label.center.set(0.5, 0.5);
      this.group.add(label);
      const observed = Date.parse(station.headline.observedAt);
      const entry: Entry = {
        station,
        groundKm: elev / 1000,
        x: w.x,
        z: w.z,
        anchor: new Vector3(),
        label,
        value,
        text,
        shown: true,
        drawn: true,
        ageMin: Number.isNaN(observed) ? Infinity : (now.getTime() - observed) / 60_000,
      };
      this.entries.push(entry);
      this.byKey.set(station.key, entry);
    }
    this.layout();
    this.applyDrawn();
    this.applyFlags();
    return unplaced;
  }

  /** The Neighborhoods layer switch changed. */
  setHoodsVisible(on: boolean): void {
    this.hoodsVisible = on;
    this.applyDrawn();
  }

  /** The area averages started or stopped drawing (`averagesAreDrawing`): while they draw, no value but the selected one does. */
  setAveragesDrawing(on: boolean): void {
    this.averagesDrawing = on;
    this.applyDrawn();
  }

  /** Apply the `drawsValue` rule (through `drawnKeys`) to every entry. A value that does not draw is hidden now and stays out of declutter and picking. */
  private applyDrawn(): void {
    const drawn = new Set(
      drawnKeys(
        this.entries.map((e) => e.station.key),
        this.hoodsVisible,
        this.averagesDrawing,
        this.selectedKey,
      ),
    );
    for (const e of this.entries) {
      e.drawn = drawn.has(e.station.key);
      if (!e.drawn) {
        e.shown = false;
        e.label.visible = false;
      }
    }
  }

  /** Recompute every anchor for the current exaggeration. */
  private layout(): void {
    for (const e of this.entries) {
      // A hair above the surface so the ground point does not z-fight with the terrain.
      e.anchor.set(e.x, e.groundKm * this.exaggeration + 0.004, e.z);
      e.label.position.copy(e.anchor);
    }
    this.updateRing();
  }

  setExaggeration(f: number): void {
    this.exaggeration = f;
    this.layout();
  }

  setSelected(key: string | null): void {
    this.selectedKey = key;
    this.applyDrawn();
    this.applyFlags();
    this.updateRing();
  }

  setHovered(key: string | null): void {
    this.hoveredKey = key;
    this.applyFlags();
  }

  private applyFlags(): void {
    for (const e of this.entries) {
      e.value.classList.toggle('is-selected', e.station.key === this.selectedKey);
      e.value.classList.toggle('is-hover', e.station.key === this.hoveredKey);
    }
  }

  private updateRing(): void {
    const e = this.selectedKey ? this.byKey.get(this.selectedKey) : undefined;
    this.ring.visible = !!e;
    if (e) this.ring.position.copy(e.anchor);
  }

  has(key: string): boolean {
    return this.byKey.has(key);
  }

  /** The text box a value takes on screen: larger while selected or hovered. */
  private boxOf(e: Entry): { w: number; h: number } {
    const active = e.station.key === this.selectedKey || e.station.key === this.hoveredKey;
    return labelBoxSize(e.text, active ? ACTIVE_FONT_PX : VALUE_FONT_PX);
  }

  /** Label candidates for the declutter pass, centred on each station's ground point. */
  candidates(project: Projector): LabelCandidate[] {
    return this.entries
      .filter((e) => e.drawn)
      .map((e) => {
        const p = project(e.anchor);
        const key = e.station.key;
        const { w, h } = this.boxOf(e);
        return {
          id: key,
          x: p.x,
          y: p.y,
          w,
          h,
          rank: labelRank(e.station, key === this.selectedKey, key === this.hoveredKey),
          tieBreak: e.ageMin,
          onScreen: p.onScreen,
        };
      });
  }

  applyKept(kept: ReadonlySet<string>): void {
    for (const e of this.entries) {
      e.shown = e.drawn && kept.has(e.station.key);
      e.label.visible = e.shown;
    }
  }

  /** The shown value under a screen point, if any. A value the declutter pass hid cannot be hit. */
  pick(project: Projector, sx: number, sy: number): string | null {
    const boxes: PickBox[] = [];
    for (const e of this.entries) {
      if (!e.drawn || !e.shown) continue;
      const p = project(e.anchor);
      if (!p.onScreen) continue;
      const { w, h } = this.boxOf(e);
      boxes.push({ id: e.station.key, x: p.x, y: p.y, w, h });
    }
    return pickLabel(boxes, sx, sy);
  }

  get count(): number {
    return this.entries.length;
  }

  /** How many values the rule lets draw (before declutter). */
  get drawnCount(): number {
    return this.entries.filter((e) => e.drawn).length;
  }

  /** How many values are on screen now (after the rule and declutter): the DOM-visible count, for checks. */
  get shownCount(): number {
    return this.entries.filter((e) => e.shown && e.label.visible).length;
  }

  dispose(): void {
    for (const e of this.entries) this.group.remove(e.label);
    this.group.remove(this.ring);
    this.entries = [];
    this.byKey.clear();
  }
}
