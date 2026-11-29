/**
 * The average temperature of each neighborhood, printed above the top of its flagpole. A DOM label like a station value
 * (`.value` in style.css, same type family and weight, same scale colour made legible over water), set larger, and not a quad in
 * the sign layer's own draw calls, because a label is always upright and facing the camera (a quad needs a billboard pose and an
 * atlas cell per area, and its digits blur under mipmaps), costs no draw call, and goes through the same declutter pass as the
 * station values and the place names. The pole-top position comes from `poleTop` in hoodSigns.ts, which repeats the vertex shader.
 */

import { Group, Vector3 } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { legibleTextColor, rgbToHex, type RGB } from './colorScale';
import type { LabelCandidate } from './declutter';
import { labelBoxSize } from './labelBox';
import { WATER_RGB } from './shade';

/** Font size of an area's temperature, CSS px. Keep in step with `.value.hood-temp` in style.css. Larger than a selected station value (18). */
export const TEMP_FONT_PX = 20;
/** Air between the ball cap's top and the digits, CSS px. Keep in step with `.hood-temp-label` in style.css. */
export const TEMP_GAP_PX = 1;
/** Declutter rank: after the selected and hovered station values, before every other station and place name. */
export const RANK_HOOD_TEMP = 1.5;
/** An estimated temperature ranks just after a measured one, so a reading is never hidden to make room for an estimate. */
export const RANK_HOOD_TEMP_ESTIMATE = 1.6;

/** The declutter id of an area's temperature; it cannot clash with a station key or a place. */
export function hoodTempKey(id: number | string): string {
  return `hood-temp:${id}`;
}

/** The box a temperature takes on screen: its text plus the gap under it, resting on the pole top. */
export function tempBox(text: string): { w: number; h: number } {
  const b = labelBoxSize(text, TEMP_FONT_PX);
  return { w: b.w, h: b.h + TEMP_GAP_PX };
}

export interface HoodTempItem<W = { x: number; y: number; z: number }> {
  id: number | string;
  /** The average in the unit, e.g. `41°`; null for an area with no reading, which has no label. */
  text: string | null;
  /** The pole top, world km. */
  world: W;
  /** Distance from the camera to the pole, km: the nearer one wins a collision. */
  distKm: number;
  /** How much of the flag shows, 0 to 1 (`flagFade`, issue #43); a hidden flag (0) has no label. Absent: whole. */
  fade?: number;
  /** True for an estimate from nearby stations (its text starts with "~"); it yields to a measured value in a collision. */
  estimate?: boolean;
}

/** Declutter candidates for the areas that have a reading and a flag showing: the box stands above the projected pole top. */
export function hoodTempCandidates<W>(items: readonly HoodTempItem<W>[], project: (world: W) => { x: number; y: number; onScreen: boolean }): LabelCandidate[] {
  const out: LabelCandidate[] = [];
  for (const it of items) {
    if (it.text === null || (it.fade ?? 1) <= 0) continue;
    const p = project(it.world);
    const { w, h } = tempBox(it.text);
    out.push({ id: hoodTempKey(it.id), x: p.x, y: p.y - h / 2, w, h, rank: it.estimate ? RANK_HOOD_TEMP_ESTIMATE : RANK_HOOD_TEMP, tieBreak: it.distKm, onScreen: p.onScreen });
  }
  return out;
}

interface Slot {
  id: number | string;
  label: CSS2DObject;
  value: HTMLElement;
  text: string | null;
  estimate: boolean;
  world: Vector3;
  distKm: number;
  /** The flag's fade, 0 to 1, and the opacity written to the label last (in steps of `OPACITY_STEPS`). */
  fade: number;
  opacity: number;
  wrapper: HTMLElement;
}

/** The label's opacity follows the flag's fade in this many steps, so a style write happens only when a step changes. */
const OPACITY_STEPS = 20;

/** One DOM label per area, children of `group` (hidden with the sign layer). */
export class HoodTempLabels {
  readonly group = new Group();
  private readonly slots: Slot[];

  constructor(ids: readonly (number | string)[]) {
    this.slots = ids.map((id) => {
      const value = document.createElement('div');
      value.className = 'value hood-temp';
      const wrapper = document.createElement('div');
      wrapper.className = 'pin-label hood-temp-label';
      wrapper.appendChild(value);
      const label = new CSS2DObject(wrapper);
      label.center.set(0.5, 1); // its bottom edge, gap included, rests on the pole top
      label.visible = false;
      this.group.add(label);
      return { id, label, value, text: null, estimate: false, world: new Vector3(), distKm: 0, fade: 1, opacity: 1, wrapper };
    });
  }

  get count(): number {
    return this.slots.length;
  }

  /**
   * The text and colour of area `i`; null text removes the label (no reading). `rgb` is the scale colour, 0..255. An `estimate`
   * (its text starts with "~") is set a little lighter in weight (`.is-estimate`); the colour stays the scale's.
   */
  setTemp(i: number, text: string | null, rgb: RGB | null, estimate = false): void {
    const s = this.slots[i];
    if (!s) return;
    s.text = text;
    s.value.textContent = text ?? '';
    s.estimate = estimate && text !== null;
    s.value.classList.toggle('is-estimate', s.estimate);
    if (text !== null && rgb) s.value.style.color = rgbToHex(legibleTextColor(rgb, WATER_RGB));
    if (text === null) s.label.visible = false;
  }

  /**
   * Move area `i`'s label to its pole top, world km, with the flag's fade (`flagFade`, 0 to 1): the label fades in with its flag,
   * and a hidden flag (0) hides it at once. It comes back at the next declutter pass, which skips hidden flags.
   */
  place(i: number, x: number, y: number, z: number, distKm: number, fade = 1): void {
    const s = this.slots[i];
    if (!s) return;
    s.world.set(x, y, z);
    s.label.position.copy(s.world);
    s.distKm = distKm;
    s.fade = fade;
    if (fade <= 0) s.label.visible = false;
    const step = Math.round(fade * OPACITY_STEPS) / OPACITY_STEPS;
    if (step !== s.opacity) {
      s.opacity = step;
      s.wrapper.style.opacity = step >= 1 ? '' : String(step);
    }
  }

  candidates(project: (world: Vector3) => { x: number; y: number; onScreen: boolean }): LabelCandidate[] {
    return hoodTempCandidates(this.slots, project);
  }

  /** Show the labels the declutter pass kept. */
  applyKept(kept: ReadonlySet<string>): void {
    for (const s of this.slots) s.label.visible = s.text !== null && s.fade > 0 && kept.has(hoodTempKey(s.id));
  }

  /** The labels on screen now, for checks: text and DOM element. */
  get shown(): { id: number | string; text: string }[] {
    return this.slots.filter((s) => s.label.visible && s.text !== null).map((s) => ({ id: s.id, text: s.text as string }));
  }

  dispose(): void {
    for (const s of this.slots) this.group.remove(s.label);
    this.slots.length = 0;
  }
}
