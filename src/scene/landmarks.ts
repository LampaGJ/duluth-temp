/**
 * The five landmark bridges, built from boxes along their real centre lines, with the dimensions of the bridge modelling sheet
 * (a research note of 2026-11-28, not kept in this repo: published dimensions from MnDOT's historic bridge pages, the 1973 National
 * Register form for the Aerial Lift Bridge and Wikipedia, plus proportions measured from Wikimedia Commons photos; its section
 * numbers are cited per constant). Pure.
 *
 * Each design works in its own frame, in metres: u along the bridge from the middle of the main span (east-ish positive), v across
 * (left of the heading positive), up above the water level. `placeBeams` bends that frame along the bridge's axis from the line data,
 * so a curved approach follows the real curve. Numbers marked "by eye" were chosen from the sheet's photos where it gives none.
 */

import { beamCorners, srgbHexToLinear, type SolidSink, type Vec3 } from './solidKit';
import { polylineFrom, tangentAt, type Polyline } from './lines';

const FT = 0.3048;

/** A box along a segment, local metres: a and b are [u, v, up]; w across horizontally, h the other way. */
export interface Beam {
  a: Vec3;
  b: Vec3;
  w: number;
  h: number;
  color: string;
  tag: string;
}

export interface DeckSpec {
  kind: 'road' | 'rail';
  /** Half the deck width, metres. */
  halfM: number;
  /** Design height of the deck surface above the water at u, metres. */
  target(u: number): number;
  /** Pull the ends of this deck to the ends of the bridge entry of this kind (the Oliver road deck), instead of the axis ends. */
  pull?: 'road';
}

export interface PartsContext {
  /** The deck surface (deck index into `decks`) at u, metres above the water, after the ends were blended into the ground. */
  deckAt(deck: number, u: number): number;
  /** Ground (or 0 on water) at (u, v), metres above the water. */
  groundAt(u: number, v: number): number;
  /** The axis runs from uStart to uEnd. */
  uStart: number;
  uEnd: number;
}

export type LandmarkKey = 'aerial-lift' | 'blatnik' | 'bong' | 'oliver' | 'grassy-point';

export interface LandmarkDesign {
  key: LandmarkKey;
  /** The middle of the main span: the point the frame's u = 0 is projected from. */
  centre: { lat: number; lon: number };
  decks: DeckSpec[];
  parts(ctx: PartsContext): Beam[];
}

type Add = (a: Vec3, b: Vec3, w: number, h?: number) => void;
const adder =
  (out: Beam[], tag: string, color: string): Add =>
  (a, b, w, h = w) =>
    out.push({ a, b, w, h, color, tag });

/** Both signs of u: the builder draws one side, this draws its mirror too. */
const mirrored =
  (add: Add): Add =>
  (a, b, w, h) => {
    add(a, b, w, h);
    add([-a[0], a[1], a[2]], [-b[0], b[1], b[2]], w, h);
  };

/** u stations from u0 to u1 in n equal panels. */
const stations = (u0: number, u1: number, n: number) => Array.from({ length: n + 1 }, (_, k) => u0 + ((u1 - u0) * k) / n);

/**
 * One truss plane at v: chords along bot(u) and top(u), a post at every node, and diagonals in the pattern ('x' both, 'warren'
 * alternating, 'pratt' leaning toward the middle).
 */
function trussPlane(
  add: Add,
  u0: number,
  u1: number,
  n: number,
  v: number | ((up: number) => number),
  bot: (u: number) => number,
  top: (u: number) => number,
  chord: number,
  web: number,
  pattern: 'x' | 'warren' | 'pratt',
): void {
  const vv = typeof v === 'number' ? () => v : v;
  const p = (u: number, up: number): Vec3 => [u, vv(up), up];
  const us = stations(u0, u1, n);
  for (let k = 0; k < n; k++) {
    const a = us[k] as number;
    const b = us[k + 1] as number;
    add(p(a, bot(a)), p(b, bot(b)), chord);
    add(p(a, top(a)), p(b, top(b)), chord);
    const mid = (u0 + u1) / 2;
    if (pattern === 'x') {
      add(p(a, bot(a)), p(b, top(b)), web);
      add(p(a, top(a)), p(b, bot(b)), web);
    } else if (pattern === 'warren') {
      if (k % 2 === 0) add(p(a, bot(a)), p(b, top(b)), web);
      else add(p(a, top(a)), p(b, bot(b)), web);
    } else if ((a + b) / 2 < mid) add(p(a, top(a)), p(b, bot(b)), web);
    else add(p(a, bot(a)), p(b, top(b)), web);
  }
  for (const u of us) if (top(u) - bot(u) > 0.3) add(p(u, bot(u)), p(u, top(u)), web);
}

/** Deck slab segments (top at the deck surface) from u0 to u1, every `every` metres. */
function slab(add: Add, u0: number, u1: number, every: number, deckAt: (u: number) => number, width: number, depth: number, below = 0): void {
  const n = Math.max(1, Math.ceil(Math.abs(u1 - u0) / every));
  const us = stations(u0, u1, n);
  for (let k = 0; k < n; k++) {
    const a = us[k] as number;
    const b = us[k + 1] as number;
    add([a, 0, deckAt(a) - below - depth / 2], [b, 0, deckAt(b) - below - depth / 2], width, depth);
  }
}

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/**
 * Deck height (metres above the water) at a point `distToEndM` from the nearer end of the deck: the ground plus the lift at the end,
 * blending over `blendM` into the design height, never under the ground plus the lift.
 */
export function landmarkDeckM(targetM: number, groundM: number, liftM: number, distToEndM: number, blendM: number): number {
  const low = groundM + liftM;
  const high = Math.max(targetM, low);
  return low + (high - low) * smooth(distToEndM / blendM);
}

// ---- 1. Aerial Lift Bridge -------------------------------------------------------------------------------

/** Sheet section 1. */
export const AL = {
  /** Lift span 386 ft (secondary, Wikipedia); also the gap between the towers' inner faces (photo estimate). */
  LIFT_SPAN_M: 117.6,
  /** Lowered clearance 18 ft (secondary): the deck sits this high over the water. */
  DECK_M: 18 * FT,
  /** Roadway 24 ft plus a 5 ft sidewalk each side (secondary). */
  DECK_HALF_M: (24 * FT) / 2 + 5 * FT,
  /** Lift truss depth: 14 ft at the ends, 47 ft at midspan (photo estimate, aerial-lift-1.jpg). */
  LIFT_TRUSS_END_M: 14 * FT,
  LIFT_TRUSS_MID_M: 47 * FT,
  /** Tower plan width along the span: 63 ft at the base, 34 ft at the top; inner face vertical (photo estimate). */
  TOWER_BASE_M: 63 * FT,
  TOWER_TOP_M: 34 * FT,
  /** Tower top above the deck where the overhead truss meets it, about 185 ft (photo estimate, 175 to 190). */
  TOWER_ABOVE_DECK_M: 185 * FT,
  /** Spires 20 ft (sheet recipe). */
  SPIRE_M: 20 * FT,
  /** Overhead truss bottom chord 163 ft over the deck; depth 25 ft at the ends, 52 ft at midspan (photo estimate). */
  OVERHEAD_BOTTOM_ABOVE_DECK_M: 163 * FT,
  OVERHEAD_DEPTH_END_M: 25 * FT,
  OVERHEAD_DEPTH_MID_M: 52 * FT,
  /** The two legs of a tower stand this far either side of the road centre. By eye: the sheet's 30 ft is narrower than the road. */
  LEG_V_M: 20 * FT,
  /** Counterweight 20 x 20 x 40 ft (sheet recipe). */
  COUNTERWEIGHT_M: [20 * FT, 20 * FT, 40 * FT] as const,
  /** Control house 14 x 10 x 8 ft on a 10 ft pedestal (sheet recipe). */
  CAB_M: [14 * FT, 10 * FT, 8 * FT] as const,
  CAB_PEDESTAL_M: 10 * FT,
  /** Concrete canal pier top, 8 ft (sheet recipe). */
  PIER_TOP_M: 8 * FT,
  /** The canal pier walls under the towers: by eye from aerial-lift-1.jpg and aerial-lift-3.jpg (the sheet has no pier lengths). */
  PIER_WIDTH_M: 12,
  PIER_LENGTH_M: 300,
} as const;

const STEEL_LIFT = '#c8cdd2';
const RUST_WEIGHT = '#7a4a3a';
const CONCRETE_CANAL = '#b5b0a6';

function aerialLiftParts(ctx: PartsContext): Beam[] {
  const out: Beam[] = [];
  const deck = AL.DECK_M;
  const half = AL.LIFT_SPAN_M / 2;
  const post = 1.2;
  const towerTop = deck + AL.TOWER_ABOVE_DECK_M;
  const foot = AL.PIER_TOP_M;

  // Lift span: two through trusses with a curved top chord, the deck between them, the control house on top.
  const lift = adder(out, 'lift-truss', STEEL_LIFT);
  const liftTop = (u: number) => deck + AL.LIFT_TRUSS_END_M + (AL.LIFT_TRUSS_MID_M - AL.LIFT_TRUSS_END_M) * (1 - (u / half) ** 2);
  const trussV = AL.DECK_HALF_M + 0.3;
  for (const v of [-trussV, trussV]) trussPlane(lift, -half, half, 10, v, () => deck, liftTop, 0.9, 0.45, 'x');
  for (const u of stations(-half, half, 10)) lift([u, -trussV, liftTop(u)], [u, trussV, liftTop(u)], 0.4);
  adder(out, 'lift-deck', '#9a9c9e')([-half, 0, deck - 0.35], [half, 0, deck - 0.35], 2 * AL.DECK_HALF_M, 0.7);
  const cab = adder(out, 'cab', '#eef0ee');
  const capTop = deck + AL.LIFT_TRUSS_MID_M;
  cab([0, 0, capTop + 0.3], [0, 0, capTop + AL.CAB_PEDESTAL_M], 1.2, 1.2);
  cab([-AL.CAB_M[0] / 2, 0, capTop + AL.CAB_PEDESTAL_M + AL.CAB_M[2] / 2], [AL.CAB_M[0] / 2, 0, capTop + AL.CAB_PEDESTAL_M + AL.CAB_M[2] / 2], AL.CAB_M[1], AL.CAB_M[2]);

  // Towers: per leg an inner post (vertical) and an outer post leaning in toward the top, struts and X braces between them.
  const tower = mirrored(adder(out, 'tower', STEEL_LIFT));
  const innerU = half + post / 2;
  const outerU = (up: number) => half + AL.TOWER_BASE_M - post / 2 - ((AL.TOWER_BASE_M - AL.TOWER_TOP_M) * (up - foot)) / (towerTop - foot);
  const levels = stations(foot, towerTop, 6);
  for (const v of [-AL.LEG_V_M, AL.LEG_V_M]) {
    tower([innerU, v, foot], [innerU, v, towerTop], post);
    tower([outerU(foot), v, foot], [outerU(towerTop), v, towerTop], post);
    levels.forEach((up, k) => {
      tower([innerU, v, up], [outerU(up), v, up], 0.7);
      if (k === 0) return;
      const lo = levels[k - 1] as number;
      tower([innerU, v, lo], [outerU(up), v, up], 0.45);
      tower([outerU(lo), v, lo], [innerU, v, up], 0.45);
    });
  }
  for (const up of levels.filter((l) => l > deck + 6)) {
    tower([innerU, -AL.LEG_V_M, up], [innerU, AL.LEG_V_M, up], 0.6);
    tower([outerU(up), -AL.LEG_V_M, up], [outerU(up), AL.LEG_V_M, up], 0.6);
  }
  const spire = mirrored(adder(out, 'spire', STEEL_LIFT));
  for (const v of [-AL.LEG_V_M, AL.LEG_V_M]) for (const u of [innerU, outerU(towerTop)]) spire([u, v, towerTop], [u, v, towerTop + AL.SPIRE_M], 0.35);
  const weight = mirrored(adder(out, 'counterweight', RUST_WEIGHT));
  const [cwU, cwV, cwH] = AL.COUNTERWEIGHT_M;
  const cwTop = towerTop - 3;
  weight([half + post + cwU / 2, 0, cwTop - cwH], [half + post + cwU / 2, 0, cwTop], cwU, cwV);

  // Overhead truss between the tower tops: flat bottom chord, arched top chord, X braced.
  const over = adder(out, 'overhead', STEEL_LIFT);
  const ob = deck + AL.OVERHEAD_BOTTOM_ABOVE_DECK_M;
  const oHalf = half + AL.TOWER_TOP_M;
  const oTop = (u: number) => ob + AL.OVERHEAD_DEPTH_END_M + (AL.OVERHEAD_DEPTH_MID_M - AL.OVERHEAD_DEPTH_END_M) * (1 - (u / oHalf) ** 2);
  for (const v of [-AL.LEG_V_M, AL.LEG_V_M]) trussPlane(over, -oHalf, oHalf, 8, v, () => ob, oTop, 1.0, 0.5, 'x');
  for (const u of stations(-oHalf, oHalf, 8)) {
    over([u, -AL.LEG_V_M, ob], [u, AL.LEG_V_M, ob], 0.5);
    over([u, -AL.LEG_V_M, oTop(u)], [u, AL.LEG_V_M, oTop(u)], 0.5);
  }

  // Approach decks through the tower bases to the abutments, and the concrete canal piers under the towers.
  const approach = adder(out, 'approach', CONCRETE_CANAL);
  const dk = (u: number) => ctx.deckAt(0, u);
  if (ctx.uEnd > half) slab(approach, half, ctx.uEnd, 8, dk, 2 * AL.DECK_HALF_M, 1.0);
  if (ctx.uStart < -half) slab(approach, ctx.uStart, -half, 8, dk, 2 * AL.DECK_HALF_M, 1.0);
  // The canal's concrete pier walls, running along the canal (across the bridge) under each tower: narrow walls, not platforms.
  const pier = mirrored(adder(out, 'pier', CONCRETE_CANAL));
  const pierU = half + AL.TOWER_BASE_M / 2;
  pier([pierU, -AL.PIER_LENGTH_M / 2, (foot - 1) / 2], [pierU, AL.PIER_LENGTH_M / 2, (foot - 1) / 2], AL.PIER_WIDTH_M, foot + 1);
  return out;
}

// ---- 2. Blatnik Bridge -----------------------------------------------------------------------------------

/** Sheet section 2. */
export const BL = {
  /** Main (centre) span 600 ft (secondary). */
  MAIN_SPAN_M: 600 * FT,
  /** The continuous arch unit, 1,140 ft: the main span and a 270 ft side truss each side (secondary, with a conflict). */
  UNIT_M: 1140 * FT,
  /** Deck nearly 120 ft above the water at the arch (secondary). */
  DECK_M: 120 * FT,
  /** Arch crown 130 ft over the deck (sheet: 120 to 150, weak photo estimate; middle chosen) and 170 ft over its feet. */
  CROWN_ABOVE_DECK_M: 130 * FT,
  FEET_BELOW_DECK_M: 40 * FT,
  /** Depth of the arch rib (upper to lower chord): at the crown, and the upper chord's height over the deck at the springing. By eye, blatnik-3.jpg. */
  RIB_DEPTH_CROWN_M: 20 * FT,
  UPPER_AT_SPRING_ABOVE_DECK_M: 46 * FT,
  /** Side truss top chord at the outer end of the unit, over the deck. By eye, blatnik-1.jpg. */
  SIDE_END_ABOVE_DECK_M: 16 * FT,
  /** Rib planes 62 ft apart (sheet recipe), leaning in a few degrees to 54 ft at the crown (by eye, blatnik-3.jpg). */
  RIB_V_M: 31 * FT,
  RIB_TOP_V_M: 27 * FT,
  /** Hangers every 40 ft (sheet recipe). */
  HANGER_SPACING_M: 40 * FT,
  /** Approaches: ramp about 4.5 percent; bents every 170 ft, two 5 ft columns 40 ft apart, a 7 ft cap beam; 6 ft girders (sheet recipe). */
  GRADE: 0.045,
  BENT_SPACING_M: 170 * FT,
  COLUMN_M: 5 * FT,
  COLUMN_V_M: 20 * FT,
  CAP_M: 7 * FT,
  GIRDER_M: 6 * FT,
  /** Deck 62 ft wide (sheet recipe; assumed there). */
  DECK_HALF_M: 31 * FT,
} as const;

const STEEL_BLATNIK = '#a9b0b6';
const GIRDER_BLUE = '#3c6ba8';
const CONCRETE_CREAM = '#cfc4ab';
const DECK_GREY = '#8a8a88';

function blatnikTarget(u: number): number {
  const out = Math.abs(u) - BL.UNIT_M / 2;
  return out <= 0 ? BL.DECK_M : BL.DECK_M - BL.GRADE * out;
}

function blatnikParts(ctx: PartsContext): Beam[] {
  const out: Beam[] = [];
  const deck = BL.DECK_M;
  const half = BL.MAIN_SPAN_M / 2;
  const unitHalf = BL.UNIT_M / 2;
  const crown = deck + BL.CROWN_ABOVE_DECK_M;
  const upperSpring = deck + BL.UPPER_AT_SPRING_ABOVE_DECK_M;
  const feet = deck - BL.FEET_BELOW_DECK_M;
  const lowerCrown = crown - BL.RIB_DEPTH_CROWN_M;
  const upper = (u: number) => crown - (crown - upperSpring) * (u / half) ** 2;
  const lower = (u: number) => lowerCrown - (lowerCrown - feet) * (u / half) ** 2;
  const lean = (up: number) => BL.RIB_V_M - ((BL.RIB_V_M - BL.RIB_TOP_V_M) * (up - feet)) / (crown - feet);

  // The arch: two truss ribs, leaning in a little, braced across near the crown.
  const arch = adder(out, 'arch', STEEL_BLATNIK);
  for (const s of [-1, 1]) trussPlane(arch, -half, half, 16, (up) => s * lean(up), lower, upper, 1.8, 0.8, 'warren');
  for (const u of stations(-half, half, 16)) if (Math.abs(u) < 0.6 * half) arch([u, -lean(upper(u)), upper(u)], [u, lean(upper(u)), upper(u)], 0.8);
  const hanger = adder(out, 'hanger', STEEL_BLATNIK);
  for (let u = -Math.floor(half / BL.HANGER_SPACING_M) * BL.HANGER_SPACING_M; u <= half; u += BL.HANGER_SPACING_M) {
    if (lower(u) - deck < 1.5) continue;
    for (const s of [-1, 1]) hanger([u, s * lean(lower(u)), lower(u)], [u, s * lean(lower(u)), deck], 0.35);
  }

  // Side trusses from the springing to the ends of the arch unit, their top chord falling outward.
  const side = mirrored(adder(out, 'side-truss', STEEL_BLATNIK));
  const sideTop = (u: number) => upperSpring + ((deck + BL.SIDE_END_ABOVE_DECK_M - upperSpring) * (u - half)) / (unitHalf - half);
  for (const v of [-BL.RIB_V_M, BL.RIB_V_M]) trussPlane(side, half, unitHalf, 6, v, () => deck - 0.6, sideTop, 1.4, 0.7, 'warren');

  // Deck and girders all along; the main piers under the arch feet and the bents of the approaches.
  const dk = (u: number) => ctx.deckAt(0, u);
  slab(adder(out, 'deck', DECK_GREY), ctx.uStart, ctx.uEnd, 13, dk, 2 * BL.DECK_HALF_M, 0.9);
  const girder = adder(out, 'girder', GIRDER_BLUE);
  if (ctx.uEnd > unitHalf) slab(girder, unitHalf, ctx.uEnd, 13, dk, 2 * BL.DECK_HALF_M - 2, BL.GIRDER_M, 0.9);
  if (ctx.uStart < -unitHalf) slab(girder, ctx.uStart, -unitHalf, 13, dk, 2 * BL.DECK_HALF_M - 2, BL.GIRDER_M, 0.9);
  const pier = adder(out, 'pier', CONCRETE_CREAM);
  for (const u of [-half, half]) pier([u, 0, ctx.groundAt(u, 0) - 2], [u, 0, feet], 7, 2 * BL.RIB_V_M + 4);
  const col = adder(out, 'bent', CONCRETE_CREAM);
  const cap = adder(out, 'bent-cap', CONCRETE_CREAM);
  for (const s of [-1, 1]) {
    for (let k = 0; ; k++) {
      const u = s * (unitHalf + k * BL.BENT_SPACING_M);
      if (u < ctx.uStart || u > ctx.uEnd) break;
      const capMid = dk(u) - 0.9 - BL.GIRDER_M - BL.CAP_M / 2;
      const g = Math.max(ctx.groundAt(u, -BL.COLUMN_V_M), ctx.groundAt(u, BL.COLUMN_V_M));
      if (capMid - g < 4) continue;
      cap([u, -BL.DECK_HALF_M + 1, capMid], [u, BL.DECK_HALF_M - 1, capMid], BL.CAP_M * 0.6, BL.CAP_M);
      for (const v of [-BL.COLUMN_V_M, BL.COLUMN_V_M]) col([u, v, ctx.groundAt(u, v) - 1], [u, v, capMid], BL.COLUMN_M);
    }
  }
  return out;
}

// ---- 3. Bong Bridge --------------------------------------------------------------------------------------

/** Sheet section 3. */
export const BG = {
  /** Tied arch main span 500 ft (secondary, ASCE). */
  ARCH_SPAN_M: 500 * FT,
  /** Arch rise about 85 ft over the deck (photo estimate, bong-1.jpg). */
  RISE_M: 85 * FT,
  /** Deck 120 ft above the river at the arch (secondary). */
  DECK_M: 120 * FT,
  /** Rib planes 62 ft apart at the deck (sheet recipe), leaning in to 26 ft apart at the crown (by eye, grassy-point-1.jpg). */
  RIB_V_M: 31 * FT,
  RIB_TOP_V_M: 13 * FT,
  HANGER_SPACING_M: 40 * FT,
  /** Approach piers about 180 ft apart (sheet recipe, photo estimate). */
  PIER_SPACING_M: 180 * FT,
  /** Deck falls toward each shore to about 20 ft; 3 percent chosen by eye from bong-1.jpg. */
  SHORE_DECK_M: 20 * FT,
  GRADE: 0.03,
  /** Box girder 7 ft deep, deck 62 ft wide (sheet recipe). */
  GIRDER_M: 7 * FT,
  DECK_HALF_M: 31 * FT,
  /** Single columns 8 ft square (sheet recipe). */
  COLUMN_M: 8 * FT,
} as const;

const ARCH_BLUE = '#8fb4e0';
const CONCRETE_PALE = '#c0bdb6';

function bongTarget(u: number): number {
  const out = Math.abs(u) - BG.ARCH_SPAN_M / 2;
  return out <= 0 ? BG.DECK_M : Math.max(BG.SHORE_DECK_M, BG.DECK_M - BG.GRADE * out);
}

function bongParts(ctx: PartsContext): Beam[] {
  const out: Beam[] = [];
  const deck = BG.DECK_M;
  const half = BG.ARCH_SPAN_M / 2;
  const rib = (u: number) => deck + BG.RISE_M * (1 - (u / half) ** 2);
  const ribV = (u: number) => BG.RIB_V_M - (BG.RIB_V_M - BG.RIB_TOP_V_M) * (1 - (u / half) ** 2);
  const arch = adder(out, 'arch', ARCH_BLUE);
  const us = stations(-half, half, 16);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 16; k++) {
      const a = us[k] as number;
      const b = us[k + 1] as number;
      arch([a, s * ribV(a), rib(a)], [b, s * ribV(b), rib(b)], 1.3, 1.6);
    }
  }
  for (const u of us) if (Math.abs(u) < 0.55 * half) arch([u, -ribV(u), rib(u)], [u, ribV(u), rib(u)], 0.6);
  const hanger = adder(out, 'hanger', ARCH_BLUE);
  for (let u = -Math.floor(half / BG.HANGER_SPACING_M) * BG.HANGER_SPACING_M; u <= half; u += BG.HANGER_SPACING_M) {
    if (rib(u) - deck < 1.5) continue;
    for (const s of [-1, 1]) hanger([u, s * ribV(u), rib(u)], [u, s * BG.RIB_V_M, deck], 0.3);
  }
  const tie = adder(out, 'tie', ARCH_BLUE);
  for (const s of [-1, 1]) tie([-half, s * BG.RIB_V_M, deck - 0.8], [half, s * BG.RIB_V_M, deck - 0.8], 1.4, 2.4);

  const dk = (u: number) => ctx.deckAt(0, u);
  slab(adder(out, 'deck', CONCRETE_PALE), ctx.uStart, ctx.uEnd, 13, dk, 2 * BG.DECK_HALF_M, BG.GIRDER_M);
  const archPier = adder(out, 'arch-pier', CONCRETE_PALE);
  for (const u of [-half, half]) archPier([u, 0, ctx.groundAt(u, 0) - 2], [u, 0, deck - BG.GIRDER_M], 4.5, 9);
  const tulip = adder(out, 'tulip', CONCRETE_PALE);
  const column = adder(out, 'column', CONCRETE_PALE);
  for (const s of [-1, 1]) {
    for (let k = 1; ; k++) {
      const u = s * (half + k * BG.PIER_SPACING_M);
      if (u < ctx.uStart || u > ctx.uEnd) break;
      const top = dk(u) - BG.GIRDER_M;
      const g = ctx.groundAt(u, 0);
      if (top - g < 3) continue;
      if (s < 0) {
        // Minnesota side: a stem that opens into a Y under the deck (by eye, bong-1.jpg and grassy-point-1.jpg).
        const fork = top - Math.min(9, (top - g) * 0.4);
        tulip([u, 0, g - 1], [u, 0, fork], 3.2, 3.2);
        for (const v of [-6, 6]) tulip([u, 0, fork], [u, v, top], 2.2, 2.4);
      } else {
        column([u, 0, g - 1], [u, 0, top], BG.COLUMN_M, BG.COLUMN_M * 0.7);
      }
    }
  }
  return out;
}

// ---- 4. Oliver Bridge ------------------------------------------------------------------------------------

/** Sheet section 4. */
export const OL = {
  /** Truss and swing between the rest piers: 370 ft (photo estimate, oliver-1.jpg; the sheet's range is 310 to 370). */
  TRUSS_M: 370 * FT,
  /** Rail deck about 58 ft and road deck about 25 ft over the water (by eye, oliver-2.jpg; the sheet gives 25 to 35 ft and a 30 to 40 ft double-deck depth). */
  RAIL_DECK_M: 58 * FT,
  ROAD_DECK_M: 25 * FT,
  /** A deck truss under the rail deck, the road deck inside it (sheet "Truss section"; oliver-1..4.jpg). Planes outside the 24 ft road (sheet recipe: road 24 ft). */
  TRUSS_V_M: 15 * FT,
  ROAD_HALF_M: 12 * FT,
  /** Rail deck 16 ft wide on two 6 ft plate girders 10 ft apart (sheet recipe). */
  RAIL_HALF_M: 8 * FT,
  GIRDER_M: 6 * FT,
  GIRDER_V_M: 5 * FT,
  /** Steel bents every 100 ft (photo estimate). */
  BENT_SPACING_M: 100 * FT,
  /** Round pivot pier 20 ft wide (sheet recipe). */
  PIVOT_M: 20 * FT,
  /** Deck slab depths and the truss chord size; the bottom chord runs 3 ft under the road slab (by eye, oliver-2.jpg). */
  RAIL_SLAB_M: 0.5,
  ROAD_SLAB_M: 0.5,
  CHORD_M: 1.0,
  BOTTOM_CHORD_BELOW_ROAD_M: 3 * FT,
} as const;

const RUST_OLIVER = '#8c3f33';
const RUST_DARK = '#5a3a2e';
const CONCRETE_OLIVER = '#b8ae96';
const ROAD_CREAM = '#cfc8a8';

function oliverParts(ctx: PartsContext): Beam[] {
  const out: Beam[] = [];
  const half = OL.TRUSS_M / 2;
  const rail = (u: number) => ctx.deckAt(0, u);
  const road = (u: number) => ctx.deckAt(1, u);
  // A deck truss under the rail deck (oliver-2.jpg): the top chord just under the rails, the bottom chord under the road deck,
  // which runs inside the truss between its two planes. It hangs from the decks as drawn, so it never stands above the rails.
  const top = (u: number) => rail(u) - OL.RAIL_SLAB_M - OL.CHORD_M / 2;
  const bot = (u: number) => road(u) - OL.ROAD_SLAB_M - OL.BOTTOM_CHORD_BELOW_ROAD_M;
  const truss = adder(out, 'truss', RUST_OLIVER);
  for (const v of [-OL.TRUSS_V_M, OL.TRUSS_V_M]) trussPlane(truss, -half, half, 12, v, bot, top, OL.CHORD_M, 0.6, 'warren');
  for (const u of stations(-half, half, 12)) {
    truss([u, -OL.TRUSS_V_M, top(u)], [u, OL.TRUSS_V_M, top(u)], 0.5);
    truss([u, -OL.TRUSS_V_M, bot(u)], [u, OL.TRUSS_V_M, bot(u)], 0.5);
  }
  const b0 = bot(0);
  const pivot = adder(out, 'pivot', CONCRETE_OLIVER);
  pivot([0, 0, ctx.groundAt(0, 0) - 1], [0, 0, b0 - 4], OL.PIVOT_M, OL.PIVOT_M);
  pivot([0, 0, ctx.groundAt(0, 0) - 1], [0, 0, b0 - 4.6], OL.PIVOT_M * 0.72, OL.PIVOT_M * 1.05);
  const legs = adder(out, 'pivot-legs', RUST_OLIVER);
  for (const s of [-1, 1]) for (const v of [-OL.TRUSS_V_M, OL.TRUSS_V_M]) legs([0, v * 0.5, b0 - 4], [s * 7, v, b0], 0.7);
  const pier = adder(out, 'pier', CONCRETE_OLIVER);
  for (const u of [-half, half]) pier([u, 0, ctx.groundAt(u, 0) - 1], [u, 0, bot(u) - 0.6], 4, 2 * OL.TRUSS_V_M + 3);

  slab(adder(out, 'rail-deck', RUST_DARK), ctx.uStart, ctx.uEnd, 10, rail, 2 * OL.RAIL_HALF_M, OL.RAIL_SLAB_M);
  slab(adder(out, 'road-deck', ROAD_CREAM), ctx.uStart, ctx.uEnd, 10, road, 2 * OL.ROAD_HALF_M, OL.ROAD_SLAB_M);
  const girder = adder(out, 'girder', RUST_OLIVER);
  for (const [u0, u1] of [
    [ctx.uStart, -half],
    [half, ctx.uEnd],
  ] as const) {
    if (u1 - u0 < 1) continue;
    for (const v of [-OL.GIRDER_V_M, OL.GIRDER_V_M]) {
      const n = Math.max(1, Math.ceil((u1 - u0) / 10));
      const us = stations(u0, u1, n);
      for (let k = 0; k < n; k++) {
        const a = us[k] as number;
        const b = us[k + 1] as number;
        girder([a, v, rail(a) - 0.5 - OL.GIRDER_M / 2], [b, v, rail(b) - 0.5 - OL.GIRDER_M / 2], 0.6, OL.GIRDER_M);
      }
    }
  }
  // Two-legged X-braced steel bents carrying the rail girders, with a strut under the road deck.
  const bent = adder(out, 'bent', RUST_DARK);
  for (const s of [-1, 1]) {
    for (let k = 1; ; k++) {
      const u = s * (half + k * OL.BENT_SPACING_M);
      if (u < ctx.uStart || u > ctx.uEnd) break;
      const topY = rail(u) - 0.5 - OL.GIRDER_M;
      const g = ctx.groundAt(u, 0);
      if (topY - g < 3) continue;
      for (const v of [-OL.TRUSS_V_M, OL.TRUSS_V_M]) bent([u, v, g - 1], [u, v, topY], 0.8);
      bent([u, -OL.TRUSS_V_M, topY], [u, OL.TRUSS_V_M, topY], 0.7, 0.9);
      const strut = road(u) - 0.8;
      if (strut - g > 1.5) {
        bent([u, -OL.TRUSS_V_M, strut], [u, OL.TRUSS_V_M, strut], 0.6, 0.7);
        bent([u, -OL.TRUSS_V_M, strut], [u, OL.TRUSS_V_M, topY], 0.35);
        bent([u, OL.TRUSS_V_M, strut], [u, -OL.TRUSS_V_M, topY], 0.35);
      }
      const lowBrace = Math.max(g, strut - (strut - g) * 0.9);
      if (strut - lowBrace > 2) {
        bent([u, -OL.TRUSS_V_M, lowBrace], [u, OL.TRUSS_V_M, strut], 0.35);
        bent([u, OL.TRUSS_V_M, lowBrace], [u, -OL.TRUSS_V_M, strut], 0.35);
      }
    }
  }
  return out;
}

// ---- 5. Grassy Point swing bridge ------------------------------------------------------------------------

/** Sheet section 5. */
export const GP = {
  /** Swing span 430 ft (secondary, Marvig). */
  SWING_M: 430 * FT,
  /** About 15 ft over the water (secondary, estimated there). */
  DECK_M: 15 * FT,
  /** Hogged truss: about 35 ft deep at the ends, 70 ft at the pivot (photo estimate, bong-1.jpg). */
  END_DEPTH_M: 35 * FT,
  PIVOT_DEPTH_M: 70 * FT,
  /** One track, deck 16 ft wide (sheet recipe); truss planes just outside it. */
  TRACK_HALF_M: 8 * FT,
  TRUSS_V_M: 10 * FT,
  /** The short plate-girder span each side of the swing, about 105 ft (by eye, bong-1.jpg). */
  GIRDER_SPAN_M: 105 * FT,
  /** Timber pile bents every 15 ft (sheet recipe). */
  BENT_SPACING_M: 15 * FT,
} as const;

const RUST_GRASSY = '#7a3a2b';
const TIMBER = '#3b2a22';
const FENDER = '#a8784a';

function grassyPointParts(ctx: PartsContext): Beam[] {
  const out: Beam[] = [];
  const deck = GP.DECK_M;
  const half = GP.SWING_M / 2;
  const top = (u: number) => deck + GP.END_DEPTH_M + (GP.PIVOT_DEPTH_M - GP.END_DEPTH_M) * (1 - Math.abs(u) / half);
  const truss = adder(out, 'swing-truss', RUST_GRASSY);
  for (const v of [-GP.TRUSS_V_M, GP.TRUSS_V_M]) trussPlane(truss, -half, half, 14, v, () => deck, top, 1.0, 0.55, 'pratt');
  for (const u of stations(-half, half, 14)) truss([u, -GP.TRUSS_V_M, top(u)], [u, GP.TRUSS_V_M, top(u)], 0.45);
  adder(out, 'tower', RUST_GRASSY)([0, 0, top(0)], [0, 0, top(0) + 4], 4, 2 * GP.TRUSS_V_M);
  adder(out, 'swing-deck', RUST_GRASSY)([-half, 0, deck - 0.5], [half, 0, deck - 0.5], 2 * GP.TRUSS_V_M, 1);
  const g0 = ctx.groundAt(0, 0);
  adder(out, 'pivot', CONCRETE_CANAL)([0, 0, g0 - 1], [0, 0, deck - 1], 10, 10);
  adder(out, 'fender', FENDER)([-0.38 * GP.SWING_M, 0, g0 + 0.2], [0.38 * GP.SWING_M, 0, g0 + 0.2], 12, 3.2);
  const rail = (u: number) => ctx.deckAt(0, u);
  const girder = mirrored(adder(out, 'girder', RUST_GRASSY));
  const gEnd = half + GP.GIRDER_SPAN_M;
  for (const v of [-1.6, 1.6]) girder([half, v, rail(half) - 1.4], [gEnd, v, rail(gEnd) - 1.4], 0.6, 2.4);
  const pier = mirrored(adder(out, 'pier', CONCRETE_CANAL));
  for (const u of [half, gEnd]) pier([u, 0, ctx.groundAt(u, 0) - 1], [u, 0, rail(u) - 2.6], 3, 2 * GP.TRUSS_V_M);
  // Low timber trestle on pile bents from the girder spans to the shores.
  const trestle = adder(out, 'trestle', TIMBER);
  for (const s of [-1, 1]) {
    const from = s * gEnd;
    const to = s > 0 ? ctx.uEnd : ctx.uStart;
    if ((to - from) * s <= 0) continue;
    slab(trestle, from, to, 9, rail, 2 * GP.TRACK_HALF_M, 0.9);
    for (let u = from + s * GP.BENT_SPACING_M; (to - u) * s > 0; u += s * GP.BENT_SPACING_M) {
      const capY = rail(u) - 1.2;
      const g = ctx.groundAt(u, 0);
      if (capY - g < 0.8) continue;
      trestle([u, -GP.TRACK_HALF_M, capY], [u, GP.TRACK_HALF_M, capY], 0.4, 0.4);
      for (const v of [-1.3, 1.3]) trestle([u, v, g - 0.5], [u, v, capY], 0.35);
    }
  }
  return out;
}

// ---- 6. Ore docks (West Duluth) ----------------------------------------------------------------------------

/**
 * Sheet section 6: the CN (ex-DM&IR) ore docks 5 and 6 in West Duluth. AUTHORED POSITIONS, all in this one block:
 * - `DOCK6_APPROACH`: MnDOT historic bridge points of Dock 6's approach viaduct (69833, 7632), its west end and its point near I-35.
 * - Dock 6: the sheet says the dock begins beyond the last approach point and runs straight out into the bay, south-east. The baked
 *   CN line that carries on from the approach (TIGER: 46.75603, -92.14070 to 46.75239, -92.13564, bearing 136 degrees, within 2
 *   degrees of the bearing between the two MnDOT points, 134) ends about 230 m past the last MnDOT point, where the height grid turns
 *   to water: the dock starts at that end and carries on along it. Length 2,000 ft: the sheet's weak estimate, inside its 900 to
 *   2,400 ft range.
 * - Dock 5: the sheet builds 5 and 6 as a parallel pair with a berth between. Placed on the baked rail line that runs out over the
 *   water south-west of Dock 6 (TIGER, operator "other": 46.74798, -92.13950 to 46.74451, -92.13452, bearing 135 degrees); its
 *   length is that line's run over the water, 540 m. Inferred, not sourced.
 * - Allouez (Superior): the sheet gives sizes but no position, so it is not drawn.
 */
export const ORE_DOCK = {
  DOCK6_APPROACH: [
    { lat: 46.75753407, lon: -92.14292669 },
    { lat: 46.75370204, lon: -92.13720293 },
  ] as const,
  /** About 60 ft wide and 80 ft high (sheet, generic dock size, Wikipedia). */
  WIDTH_M: 60 * FT,
  HEIGHT_M: 80 * FT,
  /** Chute-lift posts on the ship side, 25 ft over the top deck; drawn every 48 ft (the sheet: every 12 to 24 ft, thinned). */
  POST_ABOVE_M: 25 * FT,
  POST_SPACING_M: 48 * FT,
  /** Control house 25 x 25 x 20 ft on top (sheet recipe). */
  HOUSE_M: [25 * FT, 25 * FT, 20 * FT] as const,
} as const;

export interface OreDockPlace {
  name: string;
  /** The landward end of the dock body. */
  root: { lat: number; lon: number };
  /** Compass bearing of the dock from its root, degrees clockwise from north. */
  bearingDeg: number;
  lengthM: number;
}

export const ORE_DOCKS: readonly OreDockPlace[] = [
  { name: 'Dock 6', root: { lat: 46.75239, lon: -92.13564 }, bearingDeg: 136, lengthM: 2000 * FT },
  { name: 'Dock 5', root: { lat: 46.74798, lon: -92.1395 }, bearingDeg: 135, lengthM: 540 },
];

const DOCK_RUST = '#4a2b25';
const DOCK_TOP = '#5a3a2e';
const DOCK_HOUSE = '#6b4a3a';

/** One dock in its own frame (u along from the root, v across, up above the water): the body, the top deck, the chute posts, the house. */
export function oreDockParts(lengthM: number): Beam[] {
  const out: Beam[] = [];
  const h = ORE_DOCK.HEIGHT_M;
  const w = ORE_DOCK.WIDTH_M;
  // From 2 m under the water (no gap at the waterline) to the top deck: a box h + 2 tall round its centre line.
  adder(out, 'dock-body', DOCK_RUST)([0, 0, (h - 2) / 2], [lengthM, 0, (h - 2) / 2], w, h + 2);
  adder(out, 'dock-top', DOCK_TOP)([0, 0, h - 0.4], [lengthM, 0, h - 0.4], w * 0.7, 0.8);
  const post = adder(out, 'chute-post', DOCK_RUST);
  for (let u = ORE_DOCK.POST_SPACING_M / 2; u < lengthM; u += ORE_DOCK.POST_SPACING_M) post([u, w / 2 - 0.6, h - 1], [u, w / 2 - 0.6, h + ORE_DOCK.POST_ABOVE_M], 0.9);
  const [hl, hw, hh] = ORE_DOCK.HOUSE_M;
  adder(out, 'dock-house', DOCK_HOUSE)([lengthM * 0.12, -w / 4, h + hh / 2], [lengthM * 0.12 + hl, -w / 4, h + hh / 2], hw, hh);
  return out;
}

/**
 * Add the beams of a straight structure to the sink: local [u, v, up] metres to world km, u along the unit world direction (dx, dz)
 * from (x0, z0), v to its left, up from `waterM`. The water level is every vertex's base: the height above it takes the milder
 * structure exaggeration.
 */
export function placeStraight(beams: readonly Beam[], x0: number, z0: number, dx: number, dz: number, waterM: number, sink: SolidSink): void {
  const nx = dz;
  const nz = -dx;
  const base = waterM / 1000;
  for (const b of beams) {
    const local = beamCorners([b.a[0], b.a[2], b.a[1]], [b.b[0], b.b[2], b.b[1]], b.w, b.h);
    const world = local.map(([u, up, v]): Vec3 => [x0 + (dx * u + nx * v) / 1000, (waterM + up) / 1000, z0 + (dz * u + nz * v) / 1000]);
    const len = Math.hypot(b.b[0] - b.a[0], b.b[1] - b.a[1], b.b[2] - b.a[2]);
    sink.hexahedron(world, srgbHexToLinear(b.color), len < 4 * Math.max(b.w, b.h), base);
  }
}

// ---- the five designs ------------------------------------------------------------------------------------

const flat = (m: number) => () => m;

export const DESIGNS: Record<LandmarkKey, LandmarkDesign> = {
  'aerial-lift': {
    key: 'aerial-lift',
    centre: { lat: 46.7789866, lon: -92.09290579 },
    decks: [{ kind: 'road', halfM: AL.DECK_HALF_M, target: flat(AL.DECK_M) }],
    parts: aerialLiftParts,
  },
  blatnik: {
    key: 'blatnik',
    centre: { lat: 46.749133, lon: -92.101286 },
    decks: [{ kind: 'road', halfM: BL.DECK_HALF_M, target: blatnikTarget }],
    parts: blatnikParts,
  },
  bong: {
    key: 'bong',
    centre: { lat: 46.731603, lon: -92.143494 },
    decks: [{ kind: 'road', halfM: BG.DECK_HALF_M, target: bongTarget }],
    parts: bongParts,
  },
  oliver: {
    key: 'oliver',
    centre: { lat: 46.65667942, lon: -92.20167258 },
    decks: [
      { kind: 'rail', halfM: OL.RAIL_HALF_M, target: flat(OL.RAIL_DECK_M) },
      { kind: 'road', halfM: OL.ROAD_HALF_M, target: flat(OL.ROAD_DECK_M), pull: 'road' },
    ],
    parts: oliverParts,
  },
  'grassy-point': {
    key: 'grassy-point',
    centre: { lat: 46.728242, lon: -92.142162 },
    decks: [{ kind: 'rail', halfM: GP.TRACK_HALF_M, target: flat(GP.DECK_M) }],
    parts: grassyPointParts,
  },
};

// ---- chains and axes -------------------------------------------------------------------------------------

type XZ = { x: readonly number[]; z: readonly number[] };

/**
 * A landmark deck with the bridge entries that continue it end to end (an endpoint within `tolKm` of the chain's end), longest first
 * on a tie, each used once. `used` lists the indices of `others` taken; a shared `taken` set keeps two decks from taking the same one.
 */
export function chainBridge(lm: XZ, others: readonly XZ[], tolKm: number, taken: Set<number> = new Set()): { line: { x: number[]; z: number[] }; used: number[] } {
  const x = [...lm.x];
  const z = [...lm.z];
  const used: number[] = [];
  const len = (o: XZ) => {
    let s = 0;
    for (let i = 1; i < o.x.length; i++) s += Math.hypot((o.x[i] as number) - (o.x[i - 1] as number), (o.z[i] as number) - (o.z[i - 1] as number));
    return s;
  };
  for (const atEnd of [true, false]) {
    for (;;) {
      const px = (atEnd ? x[x.length - 1] : x[0]) as number;
      const pz = (atEnd ? z[z.length - 1] : z[0]) as number;
      let best: { i: number; flip: boolean; d: number; l: number } | null = null;
      others.forEach((o, i) => {
        if (taken.has(i) || o.x.length < 2) return;
        const n = o.x.length - 1;
        for (const [k, flipIfEnd] of [
          [0, false],
          [n, true],
        ] as const) {
          const d = Math.hypot((o.x[k] as number) - px, (o.z[k] as number) - pz);
          if (!(d <= tolKm)) continue;
          const l = len(o);
          if (!best || d < best.d - 1e-9 || (Math.abs(d - best.d) <= 1e-9 && l > best.l)) best = { i, flip: atEnd ? flipIfEnd : !flipIfEnd, d, l };
        }
      });
      if (!best) break;
      const b: { i: number; flip: boolean } = best;
      const o = others[b.i] as XZ;
      taken.add(b.i);
      used.push(b.i);
      const ox = b.flip ? [...o.x].reverse() : [...o.x];
      const oz = b.flip ? [...o.z].reverse() : [...o.z];
      if (atEnd) {
        x.push(...ox.slice(1));
        z.push(...oz.slice(1));
      } else {
        x.unshift(...ox.slice(0, -1));
        z.unshift(...oz.slice(0, -1));
      }
    }
  }
  return { line: { x, z }, used };
}

/** Two decks closer than this (km) share one axis midway between them. */
const PAIR_KM = 0.06;

/**
 * The centre line of a landmark: the first chain resampled every `stepKm`, each point moved halfway to the nearest point of the other
 * chain (fading out where the chains part), running west to east.
 */
export function axisFromChains(chains: readonly XZ[], stepKm: number): Polyline {
  const first = chains[0] as XZ;
  const xs: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i + 1 < first.x.length; i++) {
    const x0 = first.x[i] as number;
    const z0 = first.z[i] as number;
    const x1 = first.x[i + 1] as number;
    const z1 = first.z[i + 1] as number;
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / stepKm));
    for (let k = 0; k < n; k++) {
      xs.push(x0 + ((x1 - x0) * k) / n);
      zs.push(z0 + ((z1 - z0) * k) / n);
    }
  }
  xs.push(first.x[first.x.length - 1] as number);
  zs.push(first.z[first.z.length - 1] as number);
  const other = chains[1];
  if (other) {
    for (let i = 0; i < xs.length; i++) {
      const px = xs[i] as number;
      const pz = zs[i] as number;
      let best = Number.POSITIVE_INFINITY;
      let bx = px;
      let bz = pz;
      for (let j = 0; j + 1 < other.x.length; j++) {
        const ax = other.x[j] as number;
        const az = other.z[j] as number;
        const dx = (other.x[j + 1] as number) - ax;
        const dz = (other.z[j + 1] as number) - az;
        const t = Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1e-18)));
        const d = Math.hypot(px - ax - dx * t, pz - az - dz * t);
        if (d < best) {
          best = d;
          bx = ax + dx * t;
          bz = az + dz * t;
        }
      }
      const w = 1 - smooth((best - PAIR_KM * 0.6) / (PAIR_KM * 0.4));
      xs[i] = px + ((bx - px) / 2) * w;
      zs[i] = pz + ((bz - pz) / 2) * w;
    }
  }
  if ((xs[0] as number) > (xs[xs.length - 1] as number)) {
    xs.reverse();
    zs.reverse();
  }
  return polylineFrom(xs, zs);
}

/** Distance (km) along a polyline of the point nearest (x, z). */
export function projectOnto(p: Polyline, x: number, z: number): number {
  let best = Number.POSITIVE_INFINITY;
  let at = 0;
  for (let j = 0; j + 1 < p.x.length; j++) {
    const ax = p.x[j] as number;
    const az = p.z[j] as number;
    const dx = (p.x[j + 1] as number) - ax;
    const dz = (p.z[j + 1] as number) - az;
    const l2 = dx * dx + dz * dz || 1e-18;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2));
    const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (d < best) {
      best = d;
      at = (p.d[j] as number) + t * Math.sqrt(l2);
    }
  }
  return at;
}

/** Position and left normal of the axis at distance s km (straight on beyond the ends). */
export function axisFrame(p: Polyline, s: number): { x: number; z: number; nx: number; nz: number } {
  const n = p.x.length;
  let j = 0;
  let lo = 0;
  let hi = n - 2;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((p.d[mid] as number) <= s) {
      j = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  j = Math.min(Math.max(j, 0), n - 2);
  const d0 = p.d[j] as number;
  const d1 = p.d[j + 1] as number;
  const t = (s - d0) / (d1 - d0 || 1);
  const tc = Math.min(1, Math.max(0, t));
  const ta = tangentAt(p, j);
  const tb = tangentAt(p, j + 1);
  let tx = ta[0] * (1 - tc) + tb[0] * tc;
  let tz = ta[1] * (1 - tc) + tb[1] * tc;
  const l = Math.hypot(tx, tz) || 1;
  tx /= l;
  tz /= l;
  const x = (p.x[j] as number) + ((p.x[j + 1] as number) - (p.x[j] as number)) * t;
  const z = (p.z[j] as number) + ((p.z[j + 1] as number) - (p.z[j] as number)) * t;
  return { x, z, nx: tz, nz: -tx };
}

/**
 * Bend the design's beams along the axis and add them to the sink: local [u, v, up] metres to world km, u = 0 at `centreKm` along
 * the axis, up measured from `waterM`.
 */
export function placeBeams(
  beams: readonly Beam[],
  axis: Polyline,
  centreKm: number,
  waterM: number,
  sink: SolidSink,
  /** The base (metres above the water) under local u for a beam, the part that keeps the full exaggeration; none: each vertex is its own base. */
  baseAt?: (u: number, beam: Beam) => number,
): void {
  const colours = new Map<string, Vec3>();
  for (const b of beams) {
    let rgb = colours.get(b.color);
    if (!rgb) {
      rgb = srgbHexToLinear(b.color);
      colours.set(b.color, rgb);
    }
    // Local corners in a y-up frame: [u, up, v].
    const local = beamCorners([b.a[0], b.a[2], b.a[1]], [b.b[0], b.b[2], b.b[1]], b.w, b.h);
    const world = local.map(([u, up, v]): Vec3 => {
      const f = axisFrame(axis, centreKm + u / 1000);
      return [f.x + (f.nx * v) / 1000, (waterM + up) / 1000, f.z + (f.nz * v) / 1000];
    });
    const len = Math.hypot(b.b[0] - b.a[0], b.b[1] - b.a[1], b.b[2] - b.a[2]);
    const bases = baseAt ? local.map(([u]) => (waterM + baseAt(u, b)) / 1000) : undefined;
    sink.hexahedron(world, rgb, len < 4 * Math.max(b.w, b.h), bases);
  }
}
