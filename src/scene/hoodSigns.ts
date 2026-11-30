/**
 * Neighborhood signs: one flag on a pole per neighborhood, standing on the ground at its anchor, after the venue flags of the
 * maintainer's `homegrown` map (`../homegrown/index.html`, `makeFabricMesh` at :1624, the pole assembly at :1731-1825, the
 * wind and cloth animation at :3383-3525). It replaced the flat ground labels, keeping their surface (`group`, `setAverages`,
 * `setVisible`, `atlas`, `triangles`, `dispose`), plus `setWind`, `setObstacles`, `setExaggeration` and `update`, and it is an `AnimatedLayer` for the ticker in animation.ts.
 *
 * Unlike the reference, which turns every flag to face the camera, each flag here is a wind indicator (the maintainer's
 * instruction on issue #32): it streams downwind of its pole on the neighborhood's measured wind, with the reference's yaw
 * flutter as a wobble around that heading, droops toward the pole as the wind falls, and its text reads from both sides.
 *
 * The cloth carries the area's name only (issue #37). The average stands above the pole top as a camera-facing DOM label
 * (`hoodTemps.ts`), placed each frame by `poleTop`, which repeats the vertex shader's pose so it follows the pole exactly.
 *
 * Two draw calls for every sign: all cloths in one mesh sharing one atlas canvas, all poles, ball caps, rings and ropes in a
 * second. All motion is in the vertex shaders, from per-flag attributes (anchor, pole clearance, phase, cloth width, wind) and
 * uniforms (time, exaggeration, pixel size), so nothing runs per frame on the CPU but setting the time. A new heading blends
 * in over `HEAD_BLEND_S` in the shader (an attribute pair and a start time), and the size follows the distance to the camera
 * so the cloth holds a steady height on screen between two world-size clamps.
 *
 * A flag shows only when its area is large enough on screen to carry it (issue #43, `flagLod.ts`): a per-flag extent attribute
 * and the shared `flagFade` give each vertex program one factor that grows the whole flag, pole height and size alike, out of its
 * base, and collapses a hidden flag off screen. `poleTop` and the temperature labels repeat it. The pole tiers do not change with it.
 *
 * A pole also rises over the relief around its anchor as drawn (issue #46, `poleRelief.ts`): each area carries the highest terrain
 * above its anchor ground at eight radii (two vec4 attributes, computed once at load), the cloth's reach at its drawn scale picks
 * the value, and the clearance is the larger of the existing clearance and that relief times the terrain exaggeration plus a margin.
 * The exaggeration is a uniform, so the slider moves the poles with no work on the CPU per frame.
 *
 * Positions are world km computed in the shader; the parent group's transform is NOT applied (the terrain group's vertical
 * exaggeration would stretch the signs), so the group may sit in the terrain group or the scene. Not pickable.
 */

import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  FrontSide,
  Group,
  Mesh,
  PerspectiveCamera,
  ShaderMaterial,
  SRGBColorSpace,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  type Camera,
  type WebGLRenderer,
} from 'three';
import type { LabelCandidate } from './declutter';
import { HoodTempLabels } from './hoodTemps';
import type { TerrainFrame } from '../geo';
import { windToVector } from '../data/wind';
import { structureExaggeration } from './structures';
import { formatEstimate, formatTemp, type Unit } from '../ui/format';
import type { AnimatedLayer } from './animation';
import { FLAG_LOD_GLSL, NO_EXTENT_KM, areaScreenPx, flagExtentKm, flagFade, polygonsAreaKm2 } from './flagLod';
import { atlasUv, meshHeightM, packAtlas, type AtlasRect } from './hoods';
import { NEIGHBORHOOD_QUANTUM, type Neighborhood, type NeighborhoodMean } from './neighborhoodData';
import { MAX_POLE_TIERS, poleTiers } from './poleLayout';
import { RELIEF_GLSL, poleClearanceOver, reliefAtReach, reliefProfileM } from './poleRelief';
import { START_ELEVATION_DEG, START_LOOK_BEARING_DEG } from './startView';

// ---- reference constants (homegrown index.html; reference units: the cloth is FABRIC_H tall) ----------------------------

/** Cloth height, reference units (index.html:1774). */
export const FABRIC_H = 1.4;
/** Cloth segments along its length (index.html:1622). */
export const FABRIC_SEGS = 20;
/** Pole radius, 4 sides (index.html:1734). */
export const POLE_R = 0.07;
/** Ball cap radius (index.html:1780). */
export const CAP_R = 0.22;
/** Ring torus major and tube radius (index.html:1790). */
const RING_MAJOR = 0.12;
const RING_TUBE = 0.025;
/** Ring rest heights, +- this share of the cloth height (index.html:1796, :1803). */
const RING_BASE = 0.32;
/** Pole above the cloth centre: half the cloth plus 0.2 (index.html:1775). */
export const CAP_ABOVE = FABRIC_H * 0.5 + 0.2;
/** Eyelet inset from the hoist edge, for the rings (index.html:1462). */
const EYELET_X = 0.12;
/** Wave amplitude, speed and frequency (index.html:3383-3385). */
export const WAVE_AMP = 0.35;
export const WAVE_SPEED = 3.8;
export const WAVE_FREQ = 5.5;
/** Rope, a 4-sided tube; the reference's 2 px `Line2` (index.html:1809) at the target size. */
const ROPE_R = 0.03;

// ---- this map's own constants ----------------------------------------------------------------------------------------

/** Target on-screen height of the whole cloth canvas, CSS px. */
export const SIGN_TARGET_PX = 60;
/**
 * World-size clamps of the cloth height, km: from afar not a billboard hiding the city, and close up it holds its target size
 * on screen until the camera is within about half a km (a larger minimum made a flag span the whole phone screen when zoomed
 * in on one neighborhood).
 */
export const CLOTH_MIN_KM = 0.03;
export const CLOTH_MAX_KM = 0.62;
/** The pole is at least this many CSS px wide on screen, however small the sign. */
export const POLE_MIN_PX = 2;
/**
 * Pole clearance under the cloth's lowest point (its bottom edge or calm belly), km: clears the trees. The same for every area
 * (issue #41): the heights now come from the tier layout, one cloth height apart at any zoom, and a clearance that varied by id
 * in km would move one pole against its neighbour's by more than a close-up tier step, so the flags could cut again. It is the
 * minimum: a pole in a valley rises over the relief around it as drawn (issue #46, `poleClearanceOver` in poleRelief.ts).
 */
export const POLE_CLEARANCE_KM = 0.12;
/**
 * The slack belly of a calm cloth: its lower fly corner sags this much, reference units (a tenth of the cloth height), fading
 * to none at full strength and to none along the top edge, which stays level (issue #33: no slant, level text).
 */
export const BELLY = 0.1 * FABRIC_H;
/** Cloth centre above the clearance point, reference units: half the cloth plus the belly, so nothing hangs below it. */
export const CENTER_ABOVE = FABRIC_H * 0.5 + BELLY;
/** The reference phases its flags by position along the wind (index.html:3419) in its own units; km scaled to match. */
const PHASE_PER_KM = 1.0;
/** Wind strength for a sign without a wind measurement: a light breeze. */
export const DEFAULT_WIND_STRENGTH = 0.35;
/** Speed at and above which the flag is at full strength, m/s; below `CALM_MS` it is calm (0); light air floors at 0.12. */
export const FULL_WIND_MS = 12;
const CALM_MS = 0.3;
const LIGHT_AIR_FLOOR = 0.12;
/** Atlas pixels per cloth CSS pixel, largest atlas side, and padding around each cloth (mipmap bleed). */
export const ATLAS_K = 1.5;
export const ATLAS_MAX = 2048;
const ATLAS_PAD = 4;
/** The page's UI font stack (src/style.css `--font`) at weight 700; the reference's Space Grotesk is not loaded here. */
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
/** The name's font size on the cloth, canvas px: the cloth carries the name alone since issue #37, so it is larger than the 26 px that shared the cloth with the average. */
export const NAME_FONT_PX = 32;
/** Reference cloth colours (index.html:1642-1697). */
const CLOTH = '#c4b8a4';
const BORDER = '#f0ece4';
const STITCH = '#8a7e6e';
const BRASS = '#c4a44a';
const INK = '#2a2420';

// ---- pure pieces ----------------------------------------------------------------------------------------------------

/** Wind speed to the reference's `windStrength` 0..1: calm 0, light air at least 0.12, full at `FULL_WIND_MS`; null: a light default. */
export function windStrength(speedMs: number | null): number {
  if (speedMs === null) return DEFAULT_WIND_STRENGTH;
  if (speedMs < CALM_MS) return 0;
  return Math.min(1, Math.max(LIGHT_AIR_FLOOR, speedMs / FULL_WIND_MS));
}

/** Scale of the reference's gust term (index.html:3512): 1 at a typical gust ratio of 1.5 or with no gust, 0 to 2. */
export function gustScale(speedMs: number, gustMs: number | null): number {
  if (gustMs === null || speedMs <= 0) return 1;
  return Math.min(2, Math.max(0, (gustMs / speedMs - 1) / 0.5));
}

export interface SignText {
  name: string;
  /** The average in the unit, e.g. `41°`, or `~41°` for an estimate; null without one. */
  avg: string | null;
  /** The scale colour (0..255) of the chip before the average; null without one. */
  chip: readonly [number, number, number] | null;
  /** True when `avg` is an estimate from nearby stations; absent otherwise. */
  estimate?: true;
}

/** `estimate`: the value is made from nearby stations, so it reads `~41°` (a mark that needs no colour) and keeps the scale colour. */
export function signText(label: string, meanC: number | null, unit: Unit, rgbAtC?: (c: number) => readonly [number, number, number], estimate = false): SignText {
  if (meanC === null) return { name: label, avg: null, chip: null };
  const rgb = rgbAtC ? rgbAtC(meanC) : ([150, 150, 150] as const);
  const chip = [rgb[0], rgb[1], rgb[2]] as const;
  return estimate ? { name: label, avg: formatEstimate(meanC, unit), chip, estimate: true } : { name: label, avg: formatTemp(meanC, unit), chip };
}

/** A rough text width for a bold sans at `fontPx`, for tests and as a fallback; the class measures the real text. */
export function estimateTextPx(text: string, fontPx: number): number {
  return Math.ceil(text.length * fontPx * 0.62);
}

export interface ClothLayout {
  padL: number;
  padR: number;
  tail: number;
  /** The cloth (fabric) size, CSS px. */
  fw: number;
  fh: number;
  /** Its canvas with the margin the reference keeps (fw + 12, fh + 8). */
  cw: number;
  ch: number;
  fx: number;
  fy: number;
  stripW: number;
}

/**
 * The reference's cloth layout (index.html:1628-1640) for a name line `nameW` px wide and the average block (chip, gap, text)
 * `avgW` px wide; always tall enough for both lines, so a new average never resizes the cloth.
 */
export function clothLayout(nameW: number, avgW: number): ClothLayout {
  const padL = 28;
  const padR = 18;
  const tail = 14;
  const fh = 64;
  const fw = Math.max(nameW, avgW) + padL + padR + tail;
  return { padL, padR, tail, fw, fh, cw: fw + 12, ch: fh + 8, fx: 2, fy: 4, stripW: 12 };
}

/** A neighborhood id: a number, or a string for areas whose ids are names or codes. */
export type SignId = number | string;

/** The number a sign id stands for in the scatter below: a number as itself, a string as its FNV-1a hash folded to 0..99999 (deterministic). */
export function idSeed(id: SignId): number {
  if (typeof id === 'number') return id;
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 100000;
}

/** Atlas pixels per cloth CSS pixel to try, largest first: the preferred `ATLAS_K`, then smaller, so a long list of long names packs sharper or softer rather than not at all. */
export const ATLAS_K_STEPS: readonly number[] = [ATLAS_K, 1.25, 1, 0.8];

/** Pack every cloth into one atlas at the largest scale of `ATLAS_K_STEPS` that fits `ATLAS_MAX`; null if even the smallest does not. */
export function fitSignAtlas(layouts: readonly ClothLayout[]): { packed: NonNullable<ReturnType<typeof packAtlas>>; k: number } | null {
  for (const k of ATLAS_K_STEPS) {
    const packed = packAtlas(
      layouts.map((l) => ({ w: Math.ceil(l.cw * k), h: Math.ceil(l.ch * k) })),
      ATLAS_MAX,
      ATLAS_PAD,
    );
    if (packed) return { packed, k };
  }
  return null;
}

/** Pole clearance above the tallest nearby building's drawn top, km. */
export const OBSTACLE_MARGIN_KM = 0.04;
/** Buildings within this distance of an anchor raise its pole, km. */
export const OBSTACLE_RADIUS_KM = 0.15;

/**
 * The pole's clearance under the cloth, km: the common clearance in the open, or the drawn top of the tallest building near the
 * anchor (`obstacleM` true metres, times the structure exaggeration) plus a margin, whichever is higher. The shader does the same.
 */
export function poleClearanceFor(baseKm: number, obstacleM: number, structExag: number): number {
  return obstacleM > 0 ? Math.max(baseKm, (obstacleM / 1000) * structExag + OBSTACLE_MARGIN_KM) : baseKm;
}

/** The tallest building (true metres) within `radiusKm` of each anchor, by id; 0 when none. Anchors and buildings in grid pixels. */
export function tallestBuildingNear(
  anchors: readonly { id: SignId; x: number; y: number }[],
  records: { count: number; x: ArrayLike<number>; y: ArrayLike<number>; heightM: ArrayLike<number> },
  radiusKm: number,
  kmPerPx: number,
): Map<SignId, number> {
  const r2 = (radiusKm / kmPerPx) ** 2;
  const out = new Map<SignId, number>();
  for (const a of anchors) {
    let top = 0;
    for (let i = 0; i < records.count; i++) {
      const dx = (records.x[i] as number) - a.x;
      const dy = (records.y[i] as number) - a.y;
      if (dx * dx + dy * dy <= r2) top = Math.max(top, records.heightM[i] as number);
    }
    out.set(a.id, top);
  }
  return out;
}

/** A per-id phase offset, radians, so neighbours do not wave in step. */
export function phaseOffset(id: SignId): number {
  const x = Math.sin(idSeed(id) * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * Math.PI * 2;
}

/** Heading (yaw, radians; 0 flies east, pi/2 north) of a flag before any wind arrives: east, downwind of the prevailing westerly. */
export const DEFAULT_HEADING = 0;
/** Seconds a flag takes to swing to a new heading. */
export const HEAD_BLEND_S = 1.5;
/** Share of the full ripple amplitude a calm cloth keeps, and of the full ripple speed: a slow, small ripple. */
export const CALM_RIPPLE = 0.12;
export const CALM_SPEED = 0.35;

/**
 * The yaw that streams a flag downwind: toward `fromDeg + 180`. three's yaw turns local +x to (cos h, 0, -sin h), and world
 * -z is north, so h = atan2(north, east) of the wind vector. With no direction, the last heading stays.
 */
export function headingFor(fromDeg: number | null, last: number): number {
  if (fromDeg === null) return last;
  const v = windToVector(1, fromDeg);
  return Math.atan2(v.north, v.east);
}

/** The heading at `now` of a turn from `from` to `to` started at `start`, the short way round; the shader does the same. */
export function blendHeading(from: number, to: number, start: number, now: number): number {
  const k = Math.min(1, Math.max(0, (now - start) / HEAD_BLEND_S));
  return from + shortTurn(from, to) * k;
}

/** The signed turn from `from` to `to`, within -pi..pi. */
function shortTurn(from: number, to: number): number {
  const d = (to - from) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
}

/** Back faces: u mirrored inside the text box [t0, t1] (cloth fractions) only, so the text reads and the pennant keeps its shape. */
export function mirrorTextU(u: number, t0: number, t1: number): number {
  return u >= t0 && u <= t1 ? t0 + t1 - u : u;
}

/**
 * Km per reference unit at a distance `distKm` from the camera: the cloth is `SIGN_TARGET_PX` tall on screen, clamped to
 * `CLOTH_MIN_KM`..`CLOTH_MAX_KM`. `pxK` is the world size of one CSS pixel at unit distance, `2 tan(fov / 2) / heightPx`.
 * The shader's `sS` does the same.
 */
export function signScale(distKm: number, pxK: number): number {
  return Math.min(CLOTH_MAX_KM, Math.max(CLOTH_MIN_KM, SIGN_TARGET_PX * distKm * pxK)) / FABRIC_H;
}

/** Name capital height on screen, CSS px, for a cloth canvas `clothPx` tall (a bold sans cap is about 0.72 of its size). */
export function nameCapPx(clothPx: number): number {
  const l = clothLayout(0, 0);
  return (clothPx * NAME_FONT_PX * 0.72) / l.ch;
}

/** Pole radius, km: the reference's at the sign scale, but never under half of `POLE_MIN_PX` on screen. Mirrored by the shader. */
export function poleRadiusKm(sS: number, distKm: number, pxK: number): number {
  return Math.max(POLE_R * sS, 0.5 * POLE_MIN_PX * distKm * pxK);
}

/**
 * The cloth centre's height above its pole base, km: the clearance (over trees and nearby buildings) plus half the cloth and
 * the belly, so the cloth's lowest point (its bottom edge, or the belly's fly corner) is never below the clearance and so
 * never below the base. Before issue #33 a drooping cloth reached below its base and the water plane hid that part. The
 * shader does the same, with the tier rise on top.
 */
export function signCenterAboveKm(clearKm: number, sS: number): number {
  return clearKm + CENTER_ABOVE * sS;
}

/** What `poleTop` needs of one sign: its anchor (world km), ground height (km before the exaggeration), clearance, tallest nearby building (true metres) and tier rise (reference units). */
export interface PoleTopInput {
  x: number;
  z: number;
  groundKm: number;
  clearKm: number;
  obstacleM: number;
  rise: number;
  /** The area's extent for the flag fade, km (`flagExtentKm`, read by `flagFade`); absent: the flag is always whole. */
  extentKm?: number;
  /** The cloth width, reference units, and the relief around the anchor at each `RELIEF_RADII_KM` (true metres, `reliefProfileM`); both present: the pole rises over the relief. */
  fabricW?: number;
  reliefM?: ArrayLike<number>;
}

/**
 * The pole clearance at the start view's cloth scale, km, for the tier layout: the cloth at its world-size cap reaches
 * `fabricW * CLOTH_MAX_KM / FABRIC_H` from its pole, which is the reach `poleRises` plans for.
 */
export function startClearanceKm(p: PoleTopInput, exag: number, structExag: number): number {
  const clear0 = poleClearanceFor(p.clearKm, p.obstacleM, structExag);
  if (!p.reliefM || p.fabricW === undefined) return clear0;
  return poleClearanceOver(clear0, reliefAtReach(p.reliefM, (p.fabricW * CLOTH_MAX_KM) / FABRIC_H), exag);
}

/**
 * The top of a pole's ball cap, world km, for a camera at `cam`: where the area's temperature stands. It repeats the vertex
 * shader's pose (`signPose`): the pole base at ground x exaggeration, the clearance (over trees and nearby buildings), the
 * sign scale from the distance to the hoist point, the cloth and cap room and the tier rise at that scale, then the cap's
 * own radius, which the shader holds to the pole's pixel floor at a distance. The clearance includes the relief around the anchor
 * when the area carries it (`reliefM`, `fabricW`; `poleRelief.ts`), and is returned as `clearKm`. `pxK` is the world size of one CSS px at unit distance.
 * A flag still fading in (`flagFade`, issue #43) grows from the pole base: the shader multiplies every height above the base and
 * the cap's radius by the fade, and so does this, so the temperature stands on the cap at every fade; at fade 0 the flag is hidden.
 */
export function poleTop(
  p: PoleTopInput,
  exag: number,
  structExag: number,
  cam: { x: number; y: number; z: number },
  pxK: number,
): { x: number; y: number; z: number; distKm: number; sS: number; fade: number; clearKm: number } {
  const clear0 = poleClearanceFor(p.clearKm, p.obstacleM, structExag);
  const baseY = p.groundKm * exag;
  // Over the relief (issue #46): the cloth's reach comes from the scale at the distance to the hoist at the existing clearance, so
  // no value depends on itself; the shader's `signPose` does the same.
  let clear = clear0;
  if (p.reliefM && p.fabricW !== undefined) {
    const reachDist = Math.hypot(cam.x - p.x, cam.y - (baseY + clear0), cam.z - p.z);
    clear = poleClearanceOver(clear0, reliefAtReach(p.reliefM, p.fabricW * signScale(reachDist, pxK)), exag);
  }
  const distKm = Math.hypot(cam.x - p.x, cam.y - (baseY + clear), cam.z - p.z);
  const sS = signScale(distKm, pxK);
  const fade = p.extentKm === undefined ? 1 : flagFade(p.extentKm, distKm, pxK);
  const capY = baseY + (clear + (CENTER_ABOVE + CAP_ABOVE + p.rise) * sS) * fade;
  const capRadius = CAP_R * Math.max(sS, (0.5 * POLE_MIN_PX * distKm * pxK) / POLE_R) * fade;
  return { x: p.x, y: capY + capRadius, z: p.z, distKm, sS, fade, clearKm: clear };
}

/**
 * A cloth vertex in the flag's own frame before the yaw, reference units: x along the cloth from the hoist (`x` of `fabricW`),
 * y up, z out of the cloth's plane. x and the top edge never move; the bottom edge's fly corner bellies down in calm air;
 * the ripple moves only z. The shader does the same.
 */
export function clothLocal(x: number, y: number, fabricW: number, t: number, phase: number, strength: number, gs: number): [number, number, number] {
  const u = x / fabricW;
  const belly = u * u * BELLY * Math.max(0, 1 - strength) * (0.5 - y / FABRIC_H);
  return [x, y - belly, rippleZ(u, t, phase, strength, gs)];
}

/**
 * A pole vertex, world km: the template (x, z within the unit radius `POLE_R`, y 0..1) on the vertical through the base,
 * `radiusKm` thick, from the base up to the cap height `topY`. Nothing of the wind or the time enters, so the pole is
 * exactly vertical. The shader does the same.
 */
export function poleVertex(base: readonly [number, number, number], tx: number, ty: number, tz: number, radiusKm: number, topY: number): [number, number, number] {
  const k = radiusKm / POLE_R;
  return [base[0] + tx * k, base[1] + ty * (topY - base[1]), base[2] + tz * k];
}

/** Air between one tier's lowest cloth point (its calm belly) and the next tier's top edge, reference units. */
export const TIER_GAP = 0.1 * FABRIC_H;
/**
 * One tier step, reference units: the cloth height, the belly the calm cloth sags by, and a small gap, so the cloth of a tier
 * clears the cloth one tier below even in calm air. It is multiplied by the sign scale like every other height of the flag
 * (`aRise * sS` in the shader), so the separation holds at every zoom.
 */
export const TIER_STEP = FABRIC_H + BELLY + TIER_GAP;

/** The extra pole height of a tier, reference units; tier 0 stands at the clearance. */
export function tierRise(tier: number): number {
  return tier * TIER_STEP;
}

/**
 * The size of the start view on a phone (390 x 844), for the layout's screen cost: the cloth stands at its world-size cap there,
 * measured 24 CSS px tall, so one CSS px is `CLOTH_MAX_KM / 24` km; a temperature takes 40 x 26 CSS px (`tempBox`, hoodTemps.ts). A
 * desktop start view is closer, so its cloths and temperatures are smaller in km and the layout over-spaces them a little.
 */
const START_KM_PER_PX = CLOTH_MAX_KM / 24;
const START_TEMP_BOX_PX = { w: 40, h: 26 };

/** What the tier layout needs of one area: its anchor (world km), cloth width (reference units) and its pole base height (km as drawn, ground times the exaggeration; default 0). */
export interface PoleLayoutArea {
  id: SignId;
  x: number;
  z: number;
  fabricW: number;
  baseKm?: number;
}

/**
 * The extra pole height of every area, reference units, by id, from the computed tier layout (`poleTiers`). Two areas conflict
 * when their flags can meet: the cloth length at the largest scale the sign reaches (`CLOTH_MAX_KM`, which the start view
 * reaches) times two, and the wind may turn a flag any way. Among conflicting areas the one nearer to the start camera gets the
 * lower tier, and the choice of tiers is also costed by the cloths overlapping on screen in the start view (`START_*` in
 * startView.ts), the view that matters most. Deterministic and independent of the order of `areas`.
 */
export function poleRises(areas: readonly PoleLayoutArea[]): Map<SignId, number> {
  const kmPerUnit = CLOTH_MAX_KM / FABRIC_H;
  const bearing = (START_LOOK_BEARING_DEG * Math.PI) / 180;
  const view = {
    bearingDeg: START_LOOK_BEARING_DEG,
    elevationDeg: START_ELEVATION_DEG,
    clothHeightKm: CLOTH_MAX_KM,
    tierStepKm: TIER_STEP * kmPerUnit,
    labelKm: { w: START_TEMP_BOX_PX.w * START_KM_PER_PX, h: START_TEMP_BOX_PX.h * START_KM_PER_PX },
  };
  const tiers = poleTiers(
    areas.map((a) => ({
      id: a.id,
      x: a.x,
      z: a.z,
      lengthKm: a.fabricW * kmPerUnit,
      rank: a.x * Math.sin(bearing) - a.z * Math.cos(bearing), // along the start view: nearer the camera, lower
      baseKm: a.baseKm ?? 0,
    })),
    MAX_POLE_TIERS,
    view,
  );
  return new Map([...tiers].map(([id, t]) => [id, tierRise(t)]));
}

const gustAt = (t: number, phase: number, gs: number): number => 1 + 0.9 * gs * Math.max(0, Math.sin(t * 0.4 + phase * 0.3)) ** 4;

/**
 * The cloth's ripple out of its plane at u (0 hoist, 1 fly), after index.html:3505-3516: growing as u*u, so the hoist is still.
 * Strength shows in the motion, not an angle: a calm cloth keeps `CALM_RIPPLE` of the amplitude at `CALM_SPEED` of the speed,
 * a strong one the reference's full ripple with the gust pulse. Mirrored by the shader.
 */
export function rippleZ(u: number, t: number, phase: number, strength: number, gs: number): number {
  const dynAmp = WAVE_AMP * (0.6 + 0.5 * Math.sin(t * 0.23 + 1.1)) * (CALM_RIPPLE + (1 - CALM_RIPPLE) * strength);
  const dynSpeed = WAVE_SPEED * (0.7 + 0.4 * Math.sin(t * 0.17 + 2.3)) * (CALM_SPEED + (1 - CALM_SPEED) * strength);
  const dynFreq = WAVE_FREQ * (0.8 + 0.3 * Math.sin(t * 0.13 + 3.7));
  return Math.sin(u * dynFreq - t * dynSpeed + phase) * u * u * dynAmp * gustAt(t, phase, gs);
}

// ---- geometry -------------------------------------------------------------------------------------------------------

export interface SignSpec {
  id: SignId;
  /** Anchor, world km. */
  x: number;
  z: number;
  /** Ground height, km before the exaggeration. */
  groundKm: number;
  /** Cloth width, reference units. */
  fabricW: number;
  /** The cloth's atlas box: u0 left, u1 right, v0 bottom, v1 top. */
  uv: { u0: number; v0: number; u1: number; v1: number };
  /** The text box across the cloth, fractions 0..1 from the hoist; mirrored on the back. Default none. */
  textU?: readonly [number, number];
  /** Extra pole height, reference units (`tierRise` of the area's tier in `poleRises`). Default 0. */
  rise?: number;
  /** The area's extent for the flag fade, km (`flagExtentKm`): the flag fades with the area's size on screen (`flagFade`). Default: always whole. */
  extentKm?: number;
  /** The relief around the anchor at each of `RELIEF_RADII_KM`, true metres (`reliefProfileM`). Default none (zeros). */
  reliefM?: readonly number[];
}

const PART_POLE = 0;
const PART_CAP = 1;
const PART_RING_TOP = 2;
const PART_RING_BOT = 3;
const PART_ROPE = 4;

/** Rope: 3 segments (cap, top ring, bottom ring, pole base), each a 4-sided tube of 8 vertices and 8 triangles. */
export const ROPE_VERTS = 3 * 8;
export const ROPE_INDICES = 3 * 4 * 6;

interface Template {
  position: ArrayLike<number>;
  normal: ArrayLike<number>;
  index: ArrayLike<number>;
  part: number;
  /** Per vertex: rope segment and end, else 0. */
  seg?: ArrayLike<number>;
  end?: ArrayLike<number>;
}

function fromThree(g: BufferGeometry, part: number): Template {
  const idx = g.getIndex();
  if (!idx) throw new Error('expected an indexed template');
  return { position: g.getAttribute('position').array, normal: g.getAttribute('normal').array, index: idx.array, part };
}

function ropeTemplate(): Template {
  const position: number[] = [];
  const normal: number[] = [];
  const seg: number[] = [];
  const end: number[] = [];
  const index: number[] = [];
  const corners = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ] as const;
  for (let s = 0; s < 3; s++) {
    const base = position.length / 3;
    for (let e = 0; e < 2; e++) {
      for (const [cx, cy] of corners) {
        position.push(cx * ROPE_R, cy * ROPE_R, 0);
        normal.push(cx, cy, 0);
        seg.push(s);
        end.push(e);
      }
    }
    for (let k = 0; k < 4; k++) {
      const a = base + k;
      const b = base + ((k + 1) % 4);
      index.push(a, a + 4, b, b, a + 4, b + 4);
    }
  }
  return { position, normal, index, part: PART_ROPE, seg, end };
}

let templates: Template[] | null = null;
function partTemplates(): Template[] {
  if (templates) return templates;
  const pole = new CylinderGeometry(POLE_R, POLE_R, 1, 4, 1, true);
  pole.translate(0, 0.5, 0); // y 0..1: the shader stretches it from the ground to the cap
  const cap = new SphereGeometry(CAP_R, 12, 8);
  const ring = new TorusGeometry(RING_MAJOR, RING_TUBE, 10, 18);
  templates = [fromThree(pole, PART_POLE), fromThree(cap, PART_CAP), fromThree(ring, PART_RING_TOP), fromThree(ring, PART_RING_BOT), ropeTemplate()];
  return templates;
}

/** Vertex and index counts of one sign's pole parts. */
export function partTemplateCounts(): { pole: { verts: number; indices: number }; totalVerts: number; totalIndices: number } {
  const t = partTemplates();
  const p = t[0] as Template;
  let totalVerts = 0;
  let totalIndices = 0;
  for (const x of t) {
    totalVerts += x.position.length / 3;
    totalIndices += x.index.length;
  }
  return { pole: { verts: p.position.length / 3, indices: p.index.length }, totalVerts, totalIndices };
}

/** Per-flag attribute values: anchor (x, ground km, z), flag (clearance km, phase offset, cloth width, 0) and the relief profile in two vec4. */
function flagAttrs(s: SignSpec): {
  anchor: [number, number, number];
  flag: [number, number, number, number];
  reliefA: [number, number, number, number];
  reliefB: [number, number, number, number];
} {
  const r = (k: number): number => s.reliefM?.[k] ?? 0;
  return {
    anchor: [s.x, s.groundKm, s.z],
    flag: [POLE_CLEARANCE_KM, phaseOffset(s.id), s.fabricW, 0],
    reliefA: [r(0), r(1), r(2), r(3)],
    reliefB: [r(4), r(5), r(6), r(7)],
  };
}

/** The two geometries for all signs: cloths, and poles with caps, rings and ropes. Wind starts at the light default. */
export function buildSignGeometry(specs: readonly SignSpec[]): { cloth: BufferGeometry; parts: BufferGeometry; meshes: 2 } {
  // Cloth: a (FABRIC_SEGS + 1) x 2 grid per flag, x 0..fabricW from the hoist, y centred.
  const nx = FABRIC_SEGS + 1;
  const cv = specs.length * nx * 2;
  const cPos = new Float32Array(cv * 3);
  const cUv = new Float32Array(cv * 2);
  const cAnchor = new Float32Array(cv * 3);
  const cFlag = new Float32Array(cv * 4);
  const cWind = new Float32Array(cv * 2);
  const cHead = new Float32Array(cv * 3);
  const cText = new Float32Array(cv * 4);
  const cRise = new Float32Array(cv);
  const cExtent = new Float32Array(cv);
  const cReliefA = new Float32Array(cv * 4);
  const cReliefB = new Float32Array(cv * 4);
  const cIdx = new Uint32Array(specs.length * FABRIC_SEGS * 6);
  let v = 0;
  let ii = 0;
  for (const s of specs) {
    const a = flagAttrs(s);
    const base = v;
    for (let j = 0; j < 2; j++) {
      for (let i = 0; i < nx; i++) {
        const u = i / FABRIC_SEGS;
        cPos.set([u * s.fabricW, (j === 0 ? 0.5 : -0.5) * FABRIC_H, 0], v * 3);
        cUv.set([s.uv.u0 + u * (s.uv.u1 - s.uv.u0), j === 0 ? s.uv.v1 : s.uv.v0], v * 2);
        cAnchor.set(a.anchor, v * 3);
        cFlag.set(a.flag, v * 4);
        cWind.set([DEFAULT_WIND_STRENGTH, 1], v * 2);
        cHead.set([DEFAULT_HEADING, DEFAULT_HEADING, -1e6], v * 3);
        cText.set([s.textU?.[0] ?? 0, s.textU?.[1] ?? 0, s.uv.u0, s.uv.u1], v * 4);
        cRise[v] = s.rise ?? 0;
        cExtent[v] = s.extentKm ?? NO_EXTENT_KM;
        cReliefA.set(a.reliefA, v * 4);
        cReliefB.set(a.reliefB, v * 4);
        v++;
      }
    }
    for (let i = 0; i < FABRIC_SEGS; i++) {
      const p = base + i;
      const q = p + nx;
      cIdx.set([p, q, p + 1, p + 1, q, q + 1], ii);
      ii += 6;
    }
  }
  const cloth = new BufferGeometry();
  cloth.setAttribute('position', new BufferAttribute(cPos, 3));
  cloth.setAttribute('uv', new BufferAttribute(cUv, 2));
  cloth.setAttribute('aAnchor', new BufferAttribute(cAnchor, 3));
  cloth.setAttribute('aFlag', new BufferAttribute(cFlag, 4));
  cloth.setAttribute('aWind', new BufferAttribute(cWind, 2));
  cloth.setAttribute('aHead', new BufferAttribute(cHead, 3));
  cloth.setAttribute('aText', new BufferAttribute(cText, 4));
  cloth.setAttribute('aRise', new BufferAttribute(cRise, 1));
  cloth.setAttribute('aExtent', new BufferAttribute(cExtent, 1));
  cloth.setAttribute('aReliefA', new BufferAttribute(cReliefA, 4));
  cloth.setAttribute('aReliefB', new BufferAttribute(cReliefB, 4));
  cloth.setIndex(new BufferAttribute(cIdx, 1));

  const t = partTemplates();
  const counts = partTemplateCounts();
  const pv = specs.length * counts.totalVerts;
  const pPos = new Float32Array(pv * 3);
  const pNor = new Float32Array(pv * 3);
  const pAnchor = new Float32Array(pv * 3);
  const pFlag = new Float32Array(pv * 4);
  const pWind = new Float32Array(pv * 2);
  const pPart = new Float32Array(pv * 3);
  const pHead = new Float32Array(pv * 3);
  const pRise = new Float32Array(pv);
  const pExtent = new Float32Array(pv);
  const pReliefA = new Float32Array(pv * 4);
  const pReliefB = new Float32Array(pv * 4);
  const pIdx = new Uint32Array(specs.length * counts.totalIndices);
  v = 0;
  ii = 0;
  for (const s of specs) {
    const a = flagAttrs(s);
    for (const tp of t) {
      const base = v;
      const n = tp.position.length / 3;
      for (let k = 0; k < n; k++) {
        pPos.set([tp.position[k * 3] as number, tp.position[k * 3 + 1] as number, tp.position[k * 3 + 2] as number], v * 3);
        pNor.set([tp.normal[k * 3] as number, tp.normal[k * 3 + 1] as number, tp.normal[k * 3 + 2] as number], v * 3);
        pAnchor.set(a.anchor, v * 3);
        pFlag.set(a.flag, v * 4);
        pWind.set([DEFAULT_WIND_STRENGTH, 1], v * 2);
        pHead.set([DEFAULT_HEADING, DEFAULT_HEADING, -1e6], v * 3);
        pRise[v] = s.rise ?? 0;
        pExtent[v] = s.extentKm ?? NO_EXTENT_KM;
        pReliefA.set(a.reliefA, v * 4);
        pReliefB.set(a.reliefB, v * 4);
        pPart.set([tp.part, tp.seg ? (tp.seg[k] as number) : 0, tp.end ? (tp.end[k] as number) : 0], v * 3);
        v++;
      }
      for (let k = 0; k < tp.index.length; k++) pIdx[ii++] = (tp.index[k] as number) + base;
    }
  }
  const parts = new BufferGeometry();
  parts.setAttribute('position', new BufferAttribute(pPos, 3));
  parts.setAttribute('normal', new BufferAttribute(pNor, 3));
  parts.setAttribute('aAnchor', new BufferAttribute(pAnchor, 3));
  parts.setAttribute('aFlag', new BufferAttribute(pFlag, 4));
  parts.setAttribute('aWind', new BufferAttribute(pWind, 2));
  parts.setAttribute('aPart', new BufferAttribute(pPart, 3));
  parts.setAttribute('aHead', new BufferAttribute(pHead, 3));
  parts.setAttribute('aRise', new BufferAttribute(pRise, 1));
  parts.setAttribute('aExtent', new BufferAttribute(pExtent, 1));
  parts.setAttribute('aReliefA', new BufferAttribute(pReliefA, 4));
  parts.setAttribute('aReliefB', new BufferAttribute(pReliefB, 4));
  parts.setIndex(new BufferAttribute(pIdx, 1));
  return { cloth, parts, meshes: 2 };
}

/** The marker `MapScene` looks for in a failed program's source, to hide only the flags. */
export const HOOD_SIGN_SHADER_MARKER = 'DULUTH_HOOD_SIGNS';

// ---- shaders --------------------------------------------------------------------------------------------------------

const f = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/** The flag's pose, shared by both meshes. Every constant is the reference's; see the TS constants above for the lines. */
export const POSE_GLSL = /* glsl */ `
#define ${HOOD_SIGN_SHADER_MARKER} 1
uniform float uTime;
uniform float uExag;
uniform float uPxK;
uniform float uStructExag;
attribute vec3 aAnchor;
attribute vec4 aFlag;
attribute vec2 aWind;
attribute vec3 aHead;
attribute float aRise;
attribute float aExtent;
attribute vec4 aReliefA;
attribute vec4 aReliefB;
${FLAG_LOD_GLSL}
${RELIEF_GLSL}
const float FABRIC_H = ${f(FABRIC_H)};
const float CENTER_ABOVE = ${f(CENTER_ABOVE)};
const float CAP_ABOVE = ${f(CAP_ABOVE)};
const float TARGET_PX = ${f(SIGN_TARGET_PX)};
const float CLOTH_MIN_KM = ${f(CLOTH_MIN_KM)};
const float CLOTH_MAX_KM = ${f(CLOTH_MAX_KM)};
const float PHASE_PER_KM = ${f(PHASE_PER_KM)};
const float OBSTACLE_MARGIN_KM = ${f(OBSTACLE_MARGIN_KM)};
const float HEAD_BLEND_S = ${f(HEAD_BLEND_S)};
float sS;
float sF;
float sDist;
vec3 sPole;
float sCenterY;
float sCapY;
float sHead;
float sRotY;
vec2 sRight;
vec2 sFly;
vec3 sFlagPos;
float sStrength;
float sFlutter;
float sPhase;
float sGust;
void signPose() {
  float t = uTime;
  sPole = vec3(aAnchor.x, aAnchor.y * uExag, aAnchor.z);
  // poleClearanceFor: the common clearance, or over the tallest nearby building (aFlag.w, true metres).
  float clear0 = aFlag.w > 0.0 ? max(aFlag.x, aFlag.w * 0.001 * uStructExag + OBSTACLE_MARGIN_KM) : aFlag.x;
  // poleClearanceOver (poleRelief.ts, issue #46): over the relief around the anchor, times the terrain exaggeration. The relief is
  // read at the cloth's reach, whose scale comes from the distance to the hoist at the existing clearance, so no value depends on itself.
  float reachDist = distance(cameraPosition, sPole + vec3(0.0, clear0, 0.0));
  float reach = aFlag.z * clamp(TARGET_PX * reachDist * uPxK, CLOTH_MIN_KM, CLOTH_MAX_KM) / FABRIC_H;
  float clear = reliefClearance(clear0, reliefAt(reach, aReliefA, aReliefB), uExag);
  vec3 hoist = sPole + vec3(0.0, clear, 0.0);
  sDist = distance(cameraPosition, hoist);
  sS = clamp(TARGET_PX * sDist * uPxK, CLOTH_MIN_KM, CLOTH_MAX_KM) / FABRIC_H;
  // flagFade (flagLod.ts, issue #43): how much of the flag shows, from the area's size on screen. Every height above the pole
  // base and every size of the flag takes this one factor, so the whole flag grows out of its base; at 0 the program collapses it.
  sF = flagFade(aExtent, sDist, uPxK);
  // The downwind heading, swinging the short way from the previous one over HEAD_BLEND_S (headingFor, blendHeading).
  float turn = mod(aHead.y - aHead.x + PI, 2.0 * PI) - PI;
  sHead = aHead.x + turn * clamp((t - aHead.z) / HEAD_BLEND_S, 0.0, 1.0);
  sRight = vec2(cos(sHead), -sin(sHead));
  // index.html:3419: flags downwind of others get the wave slightly later (here along the real wind) plus a per-flag offset.
  sPhase = dot(aAnchor.xz, sRight) * PHASE_PER_KM + aFlag.y;
  // index.html:3427-3431: local turbulence and the hoist flutter, here a small yaw wobble about the pole's vertical axis.
  sStrength = clamp(aWind.x + sin(t * 2.5 + sPhase * 4.0) * 0.08, 0.0, 1.0);
  sFlutter = sin(t * 1.3 + sPhase * 2.1) * 0.35 * sStrength;
  sRotY = sHead + sFlutter;
  sFly = vec2(cos(sRotY), -sin(sRotY));
  // signCenterAboveKm: the cloth's lowest point (bottom edge, calm belly) stays at the clearance above the pole base, so
  // the water plane never hides it (issue #33); then the tier rise (aRise, tierRise). No bob, no sway, no droop: the hoist edge runs
  // straight down the pole axis and the cloth lies in a vertical plane through it.
  sCenterY = sPole.y + (clear + CENTER_ABOVE * sS + aRise * sS) * sF;
  sCapY = sCenterY + CAP_ABOVE * sS * sF;
  sFlagPos = vec3(sPole.x, sCenterY, sPole.z);
  // index.html:3512: the gust pulse, scaled by the measured gust ratio.
  sGust = 1.0 + 0.9 * aWind.y * pow(max(0.0, sin(t * 0.4 + sPhase * 0.3)), 4.0);
}
`;

export const CLOTH_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${POSE_GLSL}
const float WAVE_AMP = ${f(WAVE_AMP)};
const float WAVE_SPEED = ${f(WAVE_SPEED)};
const float WAVE_FREQ = ${f(WAVE_FREQ)};
const float BELLY = ${f(BELLY)};
const float CALM_RIPPLE = ${f(CALM_RIPPLE)};
const float CALM_SPEED = ${f(CALM_SPEED)};
attribute vec4 aText;
varying vec2 vUv;
varying float vLocalU;
varying vec4 vText;
void main() {
  signPose();
  // A hidden flag (sF 0) goes off screen: every vertex at one point outside the clip volume, so it makes no fragment.
  if (sF <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vUv = uv;
    vLocalU = 0.0;
    vText = aText;
    return;
  }
  float t = uTime;
  float u = position.x / aFlag.z;
  // rippleZ (index.html:3505-3516): the ripple out of the plane only, growing as u*u; calm keeps a slow, small one.
  float dynAmp = WAVE_AMP * (0.6 + 0.5 * sin(t * 0.23 + 1.1)) * (CALM_RIPPLE + (1.0 - CALM_RIPPLE) * sStrength);
  float dynSpeed = WAVE_SPEED * (0.7 + 0.4 * sin(t * 0.17 + 2.3)) * (CALM_SPEED + (1.0 - CALM_SPEED) * sStrength);
  float dynFreq = WAVE_FREQ * (0.8 + 0.3 * sin(t * 0.13 + 3.7));
  float z = sin(u * dynFreq - t * dynSpeed + sPhase) * u * u * dynAmp * sGust;
  // clothLocal: x and the top edge never move; the calm belly sags the bottom fly corner by at most BELLY.
  float x = position.x;
  float y = position.y - u * u * BELLY * max(0.0, 1.0 - sStrength) * (0.5 - position.y / FABRIC_H);
  float c = cos(sRotY);
  float s = sin(sRotY);
  vec3 local = vec3(x * c + z * s, y, -x * s + z * c);
  vUv = uv;
  vLocalU = u;
  vText = aText;
  gl_Position = projectionMatrix * viewMatrix * vec4(sFlagPos + local * sS * sF, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const CLOTH_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D uMap;
varying vec2 vUv;
varying float vLocalU;
varying vec4 vText;
void main() {
  #include <logdepthbuf_fragment>
  // Back faces read too: u mirrored inside the text box only (mirrorTextU), so the pennant keeps its shape.
  vec2 st = vUv;
  if (!gl_FrontFacing && vLocalU >= vText.x && vLocalU <= vText.y) {
    st.x = mix(vText.z, vText.w, vText.x + vText.y - vLocalU);
  }
  vec4 c = texture2D(uMap, st);
  // The back is a little darker, so the cloth has two sides.
  c.rgb *= gl_FrontFacing ? 1.0 : 0.82;
#ifdef SIGN_HARD_EDGE
  if (c.a < 0.5) discard;
  gl_FragColor = vec4(c.rgb / max(c.a, 1e-4), 1.0);
#else
  if (c.a < 0.02) discard;
  gl_FragColor = vec4(c.rgb / max(c.a, 1e-4), c.a);
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const PARTS_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${POSE_GLSL}
const float RING_BASE = ${f(RING_BASE)};
const float RING_MAJOR = ${f(RING_MAJOR)};
const float EYELET_X = ${f(EYELET_X)};
const float EYE_TOP = ${f(RING_BASE * FABRIC_H)};
const float POLE_R = ${f(POLE_R)};
const float POLE_MIN_PX = ${f(POLE_MIN_PX)};
attribute vec3 aPart;
varying vec3 vNormalW;
varying float vRope;
mat3 rotX(float a) { float c = cos(a); float s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 rotZ(float a) { float c = cos(a); float s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
void main() {
  signPose();
  float t = uTime;
  float part = aPart.x;
  vec3 p;
  vec3 n = normal;
  vRope = 0.0;
  // A hidden flag (sF 0) goes off screen, pole, cap, rings and rope alike: no pole is left standing without its cloth.
  if (sF <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vNormalW = n;
    return;
  }
  // poleRadiusKm: never thinner than POLE_MIN_PX on screen; the cap and rings grow with it so they still wrap the pole. The fade
  // scales it too, so the cap and the pole narrow to nothing with the flag.
  float rad = max(POLE_R * sS, 0.5 * POLE_MIN_PX * sDist * uPxK) / POLE_R * sF;
  if (part < 0.5) {
    // poleVertex: on the vertical through the base, nothing of the wind or the time; exactly vertical.
    p = sPole + vec3(position.x * rad, position.y * (sCapY - sPole.y), position.z * rad);
  } else if (part < 1.5) {
    p = vec3(sPole.x, sCapY, sPole.z) + position * rad;
  } else if (part < 3.5) {
    // Rings round the pole at the eyelet heights, lying flat, with a little jangle in the wind (index.html:3456-3481).
    float top = step(part, 2.5);
    vec3 c = vec3(sPole.x, sCenterY + mix(-EYE_TOP, EYE_TOP, top) * sS * sF, sPole.z);
    float jangle = mix(sin(t * 7.5 + sPhase * 3.1 + 1.7) * 0.05, sin(t * 9.0 + sPhase * 2.3) * 0.06, top) * sStrength;
    mat3 r = rotX(PI * 0.5 + jangle) * rotZ(jangle);
    p = c + r * position * rad;
    n = r * normal;
  } else {
    // The halyard: straight down the pole's lee side, from the cap to the base, parallel to the pole.
    vRope = 1.0;
    vec3 side = -vec3(sFly.x, 0.0, sFly.y) * (POLE_R + 0.03) * rad;
    vec3 p0 = vec3(sPole.x, sCapY, sPole.z) + side;
    vec3 p3 = sPole + side;
    vec3 p1 = mix(p3, p0, 0.66);
    vec3 p2 = mix(p3, p0, 0.33);
    vec3 a = aPart.y < 0.5 ? p0 : (aPart.y < 1.5 ? p1 : p2);
    vec3 b = aPart.y < 0.5 ? p1 : (aPart.y < 1.5 ? p2 : p3);
    vec3 dir = normalize(b - a + vec3(0.0, 1e-6, 0.0));
    vec3 side1 = normalize(cross(dir, abs(dir.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
    vec3 side2 = cross(dir, side1);
    vec3 off = side1 * position.x + side2 * position.y;
    p = mix(a, b, aPart.z) + off * sS * sF;
    n = normalize(off + vec3(0.0, 1e-6, 0.0));
  }
  vNormalW = n;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const PARTS_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vNormalW;
varying float vRope;
void main() {
  #include <logdepthbuf_fragment>
  // Polished light metal (index.html:1731, 0xe0e0e0) with a fixed key light and a highlight; the rope is 0x111111 (:1809).
  vec3 n = normalize(vNormalW);
  vec3 l = normalize(vec3(-0.4, 0.8, 0.45));
  float diff = max(dot(n, l), 0.0);
  float spec = pow(max(dot(reflect(-l, n), vec3(0.0, 1.0, 0.0)), 0.0), 12.0);
  vec3 metal = vec3(0.745) * (0.38 + 0.55 * diff) + vec3(0.5) * spec;
  vec3 rope = vec3(0.0056);
  gl_FragColor = vec4(mix(metal, rope, vRope), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ---- the layer ----------------------------------------------------------------------------------------------------------

interface SignEntry {
  id: SignId;
  label: string;
  rect: AtlasRect;
  layout: ClothLayout;
  /** The pole's pose inputs for the temperature above it (`poleTop`); `obstacleM` follows `setObstacles`. */
  top: PoleTopInput;
  /** True once the cloth with its name is drawn; the name never changes, so it is drawn once. */
  drawn: boolean;
  /** The heading turn in progress: from, to (radians), start (shader time, s). */
  head: [number, number, number];
  /** Vertex ranges (start, count) of this sign in the cloth and parts geometries. */
  cloth: [number, number];
  parts: [number, number];
}

export interface HoodSignOptions {
  /** Whether the drawing buffer is multisampled (alpha to coverage); see `trees.ts`. */
  multisampled?: boolean;
  exaggeration?: number;
}

export class HoodSignLayer implements AnimatedLayer {
  readonly group = new Group();
  readonly cloth: Mesh<BufferGeometry, ShaderMaterial>;
  readonly parts: Mesh<BufferGeometry, ShaderMaterial>;
  /** Triangles of all signs, for the report. */
  readonly triangles: number;
  onActiveChange?: () => void;
  private readonly entries: SignEntry[] = [];
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  private readonly uniforms: { uTime: { value: number }; uExag: { value: number }; uPxK: { value: number }; uStructExag: { value: number } };
  private rgbAtC: ((c: number) => readonly [number, number, number]) | undefined;
  /** The area temperatures above the pole tops (DOM labels, no draw call), and the camera position they were last placed for. */
  private readonly temps: HoodTempLabels;
  private readonly camPos = new Vector3();
  private lastMeans: readonly NeighborhoodMean[] = [];
  private lastUnit: Unit = 'F';
  /** Wall clock (ms) of the last `update`; a heading change while the clock stands (reduced motion, hidden) is instant. */
  private lastUpdateWall = -Infinity;

  constructor(frame: TerrainFrame, heights: Float32Array, meshStep: number, neighborhoods: readonly Neighborhood[], anisotropy: number, options: HoodSignOptions = {}) {
    const { width, height } = frame.meta;
    const probe = document.createElement('canvas').getContext('2d');
    if (!probe) throw new Error('2D canvas is not available to draw the neighborhood signs');
    const measure = (text: string, px: number): number => {
      probe.font = `700 ${px}px ${FONT}`;
      return Math.ceil(probe.measureText(text).width);
    };
    // The cloth carries the name only; the average stands above the pole (`HoodTempLabels`).
    const layouts = neighborhoods.map((n) => clothLayout(measure(n.label, NAME_FONT_PX), 0));
    const fit = fitSignAtlas(layouts);
    if (!fit) throw new Error('the neighborhood signs do not fit one texture');
    const packed = fit.packed;
    this.canvas = document.createElement('canvas');
    this.canvas.width = packed.width;
    this.canvas.height = packed.height;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available to draw the neighborhood signs');
    this.ctx = ctx;
    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = anisotropy;
    this.texture.premultiplyAlpha = true;

    // Where each pole stands, then how tall it is: the tier layout needs every anchor and cloth width before any height is known.
    const places = neighborhoods.map((n, i) => {
      const l = layouts[i] as ClothLayout;
      const x = (n.anchor.x / NEIGHBORHOOD_QUANTUM - width / 2) * frame.kmPerPx;
      const z = (n.anchor.y / NEIGHBORHOOD_QUANTUM - height / 2) * frame.kmPerPx;
      const au = n.anchor.x / NEIGHBORHOOD_QUANTUM;
      const av = n.anchor.y / NEIGHBORHOOD_QUANTUM;
      const groundKm = meshHeightM(heights, width, height, meshStep, au, av) / 1000;
      // The relief around the anchor in the drawn mesh at each radius, true metres, worked out once here (issue #46).
      const reliefM = reliefProfileM(heights, width, height, meshStep, au, av, frame.kmPerPx);
      return { id: n.id, x, z, groundKm, fabricW: (l.cw / l.ch) * FABRIC_H, reliefM };
    });
    const exaggeration = options.exaggeration ?? 5;
    const rises = poleRises(
      places.map((p) => ({
        ...p,
        baseKm:
          p.groundKm * exaggeration +
          startClearanceKm(
            { x: p.x, z: p.z, groundKm: p.groundKm, clearKm: POLE_CLEARANCE_KM, obstacleM: 0, rise: 0, fabricW: p.fabricW, reliefM: p.reliefM },
            exaggeration,
            structureExaggeration(exaggeration),
          ),
      })),
    );
    const tops: PoleTopInput[] = [];
    const specs: SignSpec[] = places.map((p, i) => {
      const rect = packed.rects[i] as AtlasRect;
      const l = layouts[i] as ClothLayout;
      const [u0, v0] = atlasUv(rect, packed.width, packed.height, 0, 0);
      const [u1, v1] = atlasUv(rect, packed.width, packed.height, 1, 1);
      const textU: [number, number] = [(l.fx + l.padL - 2) / l.cw, (l.fx + l.fw - l.tail - l.padR + 2) / l.cw];
      const rise = rises.get(p.id) ?? 0;
      // The ground extent for the flag fade, worked out once here from the polygons (quanta of 1/8 grid px).
      const hood = neighborhoods[i] as Neighborhood;
      const extentKm = flagExtentKm(polygonsAreaKm2(hood.polygons, frame.kmPerPx / NEIGHBORHOOD_QUANTUM), hood.kind);
      tops.push({ x: p.x, z: p.z, groundKm: p.groundKm, clearKm: POLE_CLEARANCE_KM, obstacleM: 0, rise, extentKm, fabricW: p.fabricW, reliefM: p.reliefM });
      return { id: p.id, x: p.x, z: p.z, groundKm: p.groundKm, fabricW: p.fabricW, uv: { u0, v0, u1, v1 }, textU, rise, extentKm, reliefM: p.reliefM };
    });
    const geo = buildSignGeometry(specs);
    const counts = partTemplateCounts();
    const clothPer = (FABRIC_SEGS + 1) * 2;
    neighborhoods.forEach((n, i) => {
      this.entries.push({
        id: n.id,
        label: n.label,
        rect: packed.rects[i] as AtlasRect,
        layout: layouts[i] as ClothLayout,
        top: tops[i] as PoleTopInput,
        drawn: false,
        head: [DEFAULT_HEADING, DEFAULT_HEADING, -1e6],
        cloth: [i * clothPer, clothPer],
        parts: [i * counts.totalVerts, counts.totalVerts],
      });
    });
    this.triangles = ((geo.cloth.getIndex()?.count ?? 0) + (geo.parts.getIndex()?.count ?? 0)) / 3;

    const exag = options.exaggeration ?? 5;
    this.uniforms = { uTime: { value: 0 }, uExag: { value: exag }, uPxK: { value: 0.0015 }, uStructExag: { value: structureExaggeration(exag) } };
    const multisampled = options.multisampled === true;
    // The uniform objects are shared, so one write moves both meshes.
    const clothMat = new ShaderMaterial({
      uniforms: { ...this.uniforms, uMap: { value: this.texture } },
      vertexShader: CLOTH_VERT,
      fragmentShader: CLOTH_FRAG,
      defines: multisampled ? {} : { SIGN_HARD_EDGE: 1 },
      side: DoubleSide,
      depthTest: true,
      depthWrite: true,
    });
    clothMat.alphaToCoverage = multisampled;
    const partsMat = new ShaderMaterial({ uniforms: this.uniforms, vertexShader: PARTS_VERT, fragmentShader: PARTS_FRAG, side: FrontSide });
    this.cloth = new Mesh(geo.cloth, clothMat);
    this.parts = new Mesh(geo.parts, partsMat);
    for (const m of [this.cloth, this.parts]) {
      m.frustumCulled = false; // positions are made in the shader
      m.raycast = () => {}; // never picked
    }
    // The pixel size follows the camera's field of view and the canvas height: one uniform write per frame, no per-sign work.
    const size = new Vector2();
    const writePx = (renderer: WebGLRenderer, camera: Camera): number => {
      renderer.getSize(size);
      this.uniforms.uPxK.value = pxPerUnit(camera, size.y);
      return size.y;
    };
    this.cloth.onBeforeRender = (renderer: WebGLRenderer, _scene, camera: Camera) => {
      writePx(renderer, camera);
    };
    // The temperatures follow the pole tops every frame (the pole's height changes with the camera distance), once per frame.
    this.parts.onBeforeRender = (renderer: WebGLRenderer, _scene, camera: Camera) => {
      this.placeTemps(camera, writePx(renderer, camera));
    };
    this.temps = new HoodTempLabels(neighborhoods.map((n) => n.id));
    this.group.add(this.parts, this.cloth, this.temps.group);
  }

  /** Move every temperature to its pole top for this camera and canvas height (CSS px). */
  private placeTemps(camera: Camera, heightPx: number): void {
    camera.getWorldPosition(this.camPos);
    const pxK = pxPerUnit(camera, heightPx);
    const exag = this.uniforms.uExag.value;
    const structExag = this.uniforms.uStructExag.value;
    for (let i = 0; i < this.entries.length; i++) {
      const t = poleTop((this.entries[i] as SignEntry).top, exag, structExag, this.camPos, pxK);
      this.temps.place(i, t.x, t.y, t.z, t.distKm, t.fade);
    }
  }

  /**
   * For checks: each flag's size on screen (px), fade (0 hidden, 1 whole; `flagFade`, the same function the shaders repeat) and
   * name, for this camera and canvas height. Allocates; the page never calls it.
   */
  fadeReport(camera: Camera, heightPx: number): { id: SignId; label: string; px: number; fade: number }[] {
    camera.updateMatrixWorld();
    camera.getWorldPosition(this.camPos);
    const pxK = pxPerUnit(camera, heightPx);
    const exag = this.uniforms.uExag.value;
    const structExag = this.uniforms.uStructExag.value;
    return this.entries.map((e) => {
      const t = poleTop(e.top, exag, structExag, this.camPos, pxK);
      return { id: e.id, label: e.label, px: areaScreenPx(e.top.extentKm ?? NO_EXTENT_KM, t.distKm, pxK), fade: t.fade };
    });
  }

  /**
   * Declutter candidates for the area temperatures, placed for this camera: none while the layer is hidden. Nearer poles win a
   * collision (`hoodTempCandidates`); the scene feeds the result to the one declutter pass and hands the kept set to `applyTempsKept`.
   */
  tempCandidates(camera: Camera, heightPx: number, project: (world: Vector3) => { x: number; y: number; onScreen: boolean }): LabelCandidate[] {
    if (!this.group.visible) return [];
    this.placeTemps(camera, heightPx);
    return this.temps.candidates(project);
  }

  applyTempsKept(kept: ReadonlySet<string>): void {
    this.temps.applyKept(kept);
  }

  /** The area temperatures on screen now (after declutter), for checks. */
  get tempsShown(): { id: SignId; text: string }[] {
    return this.group.visible ? this.temps.shown : [];
  }

  get active(): boolean {
    return this.group.visible;
  }

  /**
   * Write each area's average above its pole, in the unit and the scale colour; an area with no reading shows none. The cloth
   * carries the name only, so it is drawn once (the first call) and a new average never redraws the atlas. `rgbAtC` is the colour scale.
   */
  setAverages(means: readonly NeighborhoodMean[], unit: Unit, rgbAtC?: (c: number) => readonly [number, number, number]): void {
    if (rgbAtC) this.rgbAtC = rgbAtC;
    this.lastMeans = means;
    this.lastUnit = unit;
    const byId = new Map<SignId, number | null>(means.map((m) => [m.id, m.meanC]));
    const estimated = new Set<SignId>(means.filter((m) => m.source === 'estimate').map((m) => m.id));
    let changed = false;
    this.entries.forEach((e, i) => {
      if (!e.drawn) {
        e.drawn = true;
        drawCloth(this.ctx, e.rect, e.layout, e.label);
        changed = true;
      }
      const text = signText(e.label, byId.get(e.id) ?? byId.get(String(e.id)) ?? null, unit, this.rgbAtC, estimated.has(e.id) || estimated.has(String(e.id)));
      this.temps.setTemp(i, text.avg, text.chip, text.estimate === true);
    });
    if (changed) this.texture.needsUpdate = true;
  }

  /** Set the chip colour scale and redraw with the last averages. */
  setColorScale(rgbAtC: (c: number) => readonly [number, number, number]): void {
    this.setAverages(this.lastMeans, this.lastUnit, rgbAtC);
  }

  /**
   * The measured wind per neighborhood id: speed drives the strength, gust the gust term, `fromDeg` (where the wind blows FROM)
   * the heading, which swings over `HEAD_BLEND_S` while animating. A sign without an entry, or without a direction, keeps its
   * heading; without an entry it flies at `DEFAULT_WIND_STRENGTH`.
   */
  setWind(byNeighborhoodId: ReadonlyMap<number | string, { speedMs: number; fromDeg: number | null; gustMs: number | null }>): void {
    const geos = [this.cloth.geometry, this.parts.geometry];
    const winds = geos.map((g) => g.getAttribute('aWind') as BufferAttribute);
    const heads = geos.map((g) => g.getAttribute('aHead') as BufferAttribute);
    const now = this.uniforms.uTime.value;
    const animating = performance.now() - this.lastUpdateWall < 1000;
    for (const e of this.entries) {
      const w = byNeighborhoodId.get(e.id) ?? byNeighborhoodId.get(String(e.id)) ?? null;
      const s = w ? windStrength(w.speedMs) : DEFAULT_WIND_STRENGTH;
      const g = w ? gustScale(w.speedMs, w.gustMs) : 1;
      const current = blendHeading(e.head[0], e.head[1], e.head[2], now);
      const target = headingFor(w?.fromDeg ?? null, e.head[1]);
      e.head = animating ? [current, target, now] : [target, target, -1e6];
      for (let m = 0; m < 2; m++) {
        const range = m === 0 ? e.cloth : e.parts;
        const wa = winds[m] as BufferAttribute;
        const ha = heads[m] as BufferAttribute;
        for (let k = range[0]; k < range[0] + range[1]; k++) {
          wa.setXY(k, s, g);
          ha.setXYZ(k, e.head[0], e.head[1], e.head[2]);
        }
      }
    }
    for (const a of [...winds, ...heads]) a.needsUpdate = true;
  }

  /**
   * The tallest building near each sign (true metres, by id; `tallestBuildingNear`): its pole rises over it. The lift differs
   * from one area to the next, so the tier layout is made again with the poles' real bases: a lift must not bring one flag to the
   * height of its neighbour's (it runs once the buildings are known, and the heights are the same on every load).
   */
  setObstacles(byId: ReadonlyMap<SignId, number>): void {
    const geos = [this.cloth.geometry, this.parts.geometry];
    const flags = geos.map((g) => g.getAttribute('aFlag') as BufferAttribute);
    for (const e of this.entries) {
      const m = byId.get(e.id) ?? 0;
      e.top.obstacleM = m;
      for (let k = e.cloth[0]; k < e.cloth[0] + e.cloth[1]; k++) (flags[0] as BufferAttribute).setW(k, m);
      for (let k = e.parts[0]; k < e.parts[0] + e.parts[1]; k++) (flags[1] as BufferAttribute).setW(k, m);
    }
    for (const a of flags) a.needsUpdate = true;
    this.layOutTiers();
  }

  /** Make the tier layout again from the poles' bases as they stand (ground, vertical exaggeration, lift over buildings) and write each rise. */
  private layOutTiers(): void {
    const exag = this.uniforms.uExag.value;
    const structExag = this.uniforms.uStructExag.value;
    const rises = poleRises(
      this.entries.map((e) => ({
        id: e.id,
        x: e.top.x,
        z: e.top.z,
        fabricW: (e.layout.cw / e.layout.ch) * FABRIC_H,
        baseKm: e.top.groundKm * exag + startClearanceKm(e.top, exag, structExag),
      })),
    );
    const geos = [this.cloth.geometry, this.parts.geometry];
    const attrs = geos.map((g) => g.getAttribute('aRise') as BufferAttribute);
    for (const e of this.entries) {
      const r = rises.get(e.id) ?? 0;
      e.top.rise = r;
      for (let k = e.cloth[0]; k < e.cloth[0] + e.cloth[1]; k++) (attrs[0] as BufferAttribute).setX(k, r);
      for (let k = e.parts[0]; k < e.parts[0] + e.parts[1]; k++) (attrs[1] as BufferAttribute).setX(k, r);
    }
    for (const a of attrs) a.needsUpdate = true;
  }

  /** The terrain's vertical exaggeration: each pole's base sits at ground x f; the sign itself does not stretch. */
  setExaggeration(f: number): void {
    this.uniforms.uExag.value = f;
    this.uniforms.uStructExag.value = structureExaggeration(f);
  }

  /** The animation time, seconds. */
  update(timeSeconds: number): void {
    this.uniforms.uTime.value = timeSeconds;
    this.lastUpdateWall = performance.now();
  }

  setVisible(on: boolean): void {
    if (this.group.visible === on) return;
    this.group.visible = on;
    this.onActiveChange?.();
  }

  /** Atlas size and bytes, for the report. */
  get atlas(): { width: number; height: number; bytes: number } {
    return { width: this.canvas.width, height: this.canvas.height, bytes: this.canvas.width * this.canvas.height * 4 };
  }

  dispose(): void {
    this.cloth.geometry.dispose();
    this.cloth.material.dispose();
    this.parts.geometry.dispose();
    this.parts.material.dispose();
    this.texture.dispose();
    this.temps.dispose();
  }
}

/** World km of one CSS pixel at unit distance for a camera and a canvas `heightPx` tall: `2 tan(fov / 2) / heightPx`. */
function pxPerUnit(camera: Camera, heightPx: number): number {
  const fov = camera instanceof PerspectiveCamera ? camera.fov : 45;
  return (2 * Math.tan((fov * Math.PI) / 360)) / Math.max(1, heightPx);
}

/** The reference's cloth (index.html:1639-1698) in the sign's atlas rectangle, with the name alone, centred on the cloth's height. */
function drawCloth(ctx: CanvasRenderingContext2D, rect: AtlasRect, l: ClothLayout, name: string): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
  ctx.setTransform(rect.w / l.cw, 0, 0, rect.h / l.ch, rect.x, rect.y);
  const { fx, fy, fw, fh, tail, stripW } = l;
  const outline = (): void => {
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx + fw - tail, fy);
    ctx.lineTo(fx + fw, fy + fh / 2);
    ctx.lineTo(fx + fw - tail, fy + fh);
    ctx.lineTo(fx, fy + fh);
  };
  ctx.fillStyle = CLOTH;
  outline();
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 8;
  ctx.lineJoin = 'round';
  outline();
  ctx.stroke();
  ctx.fillStyle = BORDER;
  ctx.fillRect(fx, fy, stripW, fh);
  ctx.strokeStyle = STITCH;
  ctx.lineWidth = 0.8;
  ctx.setLineDash([2.5, 2.5]);
  ctx.beginPath();
  ctx.moveTo(fx + 1.5, fy);
  ctx.lineTo(fx + 1.5, fy + fh);
  ctx.moveTo(fx + stripW - 1.5, fy);
  ctx.lineTo(fx + stripW - 1.5, fy + fh);
  ctx.moveTo(fx, fy + 0.3);
  ctx.lineTo(fx + stripW, fy + 0.3);
  ctx.moveTo(fx, fy + fh - 0.3);
  ctx.lineTo(fx + stripW, fy + fh - 0.3);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const line = (s: string, px: number, cy: number, x: number): void => {
    ctx.font = `700 ${px}px ${FONT}`;
    const m = ctx.measureText(s);
    const gh = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    ctx.fillText(s, x, cy + m.actualBoundingBoxAscent - gh / 2);
  };
  line(name, NAME_FONT_PX, fy + fh / 2, fx + l.padL);

  // Brass eyelets punched through the cloth.
  const eyX = fx + stripW / 2;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  for (const eyY of [fy + fh * 0.2, fy + fh * 0.8]) {
    ctx.beginPath();
    ctx.arc(eyX, eyY, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = BRASS;
  ctx.lineWidth = 1.5;
  for (const eyY of [fy + fh * 0.2, fy + fh * 0.8]) {
    ctx.beginPath();
    ctx.arc(eyX, eyY, 2.5, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}
