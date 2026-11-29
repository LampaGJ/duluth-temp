/**
 * Which flags are drawn (issue #43): an area's flag shows only when the area is large enough on screen to carry it. The map holds
 * 84 areas and every flag is about 60 CSS px tall whatever its area, so around downtown the small districts (0.15 to 0.4 km2)
 * piled their flags on one another. The rule is the area's size on screen, its ground extent over the world size of a CSS pixel at
 * the flag's distance: at or below `FLAG_HIDE_PX` the flag is hidden, at or above `FLAG_SHOW_PX` it is whole, and a smooth step
 * between grows it up out of its pole base. The pole-height tiers (`poleRises`) are static and do not change with it.
 *
 * One rule, three places: the TS function below, and the GLSL `FLAG_LOD_GLSL`, which `hoodSigns.ts` puts into the pose both of its
 * vertex programs share. The constants are written into the GLSL from the same numbers, and `test/flagLod.test.ts` asserts the
 * source, so the CPU (the temperature labels, `poleTop`) and the shaders cannot drift apart. Everything here is pure.
 */

/** Size on screen, CSS px, at and below which an area's flag is hidden. */
export const FLAG_HIDE_PX = 36;
/** Size on screen, CSS px, at and above which an area's flag is whole. */
export const FLAG_SHOW_PX = 50;

/**
 * The one place the rule looks at the kind of an area. A size on screen cannot tell a small official neighborhood (Rice Lake
 * Annex, 28 px at the phone start view) from a small unofficial district (Observation Hill, also 28 px), and the City's
 * neighborhoods must keep their flags there while the unofficial districts crowding downtown must not. An area that is not an
 * `unofficial` district therefore counts for `NAMED_AREA_BOOST` times its extent.
 */
export const NAMED_AREA_BOOST = 1.8;

/** The ground extent of an area, km: the square root of its area. */
export function areaExtentKm(areaKm2: number): number {
  return Math.sqrt(areaKm2);
}

/** The extent the fade rule sees: `areaExtentKm`, times `NAMED_AREA_BOOST` for any kind but `unofficial` (an absent kind counts as official). */
export function flagExtentKm(areaKm2: number, kind: string | undefined): number {
  return areaExtentKm(areaKm2) * (kind === 'unofficial' ? 1 : NAMED_AREA_BOOST);
}

/** A ring's area in squared units of its flat `[x0, y0, x1, y1, ...]` coordinates, by the shoelace formula; the sign of the winding is dropped. */
export function ringAreaUnits(ring: ArrayLike<number>): number {
  const n = ring.length / 2;
  let twice = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    twice += (ring[2 * i] as number) * (ring[2 * j + 1] as number) - (ring[2 * j] as number) * (ring[2 * i + 1] as number);
  }
  return Math.abs(twice) / 2;
}

/**
 * The area of an area's polygons, km2, from rings in units of `kmPerUnit` km: each polygon's outer ring (first) less its holes
 * (the rings after it), summed. Run once at load, never per frame.
 */
export function polygonsAreaKm2(polygons: readonly (readonly ArrayLike<number>[])[], kmPerUnit: number): number {
  let units = 0;
  for (const polygon of polygons) {
    for (let r = 0; r < polygon.length; r++) {
      const a = ringAreaUnits(polygon[r] as ArrayLike<number>);
      units += r === 0 ? a : -a;
    }
  }
  return Math.max(0, units) * kmPerUnit * kmPerUnit;
}

/** The size of an area on screen, CSS px: its extent over the world size of one CSS px at `distKm`. `pxK` is that size at unit distance. */
export function areaScreenPx(extentKm: number, distKm: number, pxK: number): number {
  return extentKm / Math.max(distKm * pxK, 1e-9);
}

/** How much of the flag shows, 0 (hidden) to 1 (whole): a smooth step of the area's size on screen between `FLAG_HIDE_PX` and `FLAG_SHOW_PX`. */
export function flagFade(extentKm: number, distKm: number, pxK: number): number {
  const k = Math.min(1, Math.max(0, (areaScreenPx(extentKm, distKm, pxK) - FLAG_HIDE_PX) / (FLAG_SHOW_PX - FLAG_HIDE_PX)));
  return k * k * (3 - 2 * k);
}

/** The extent of an area that has none given: so large that its flag is always whole. */
export const NO_EXTENT_KM = 1e4;

const g = (x: number): string => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/** `flagFade` in GLSL, for the vertex programs; keep it line for line with the TS above. */
export const FLAG_LOD_GLSL = /* glsl */ `
const float FLAG_HIDE_PX = ${g(FLAG_HIDE_PX)};
const float FLAG_SHOW_PX = ${g(FLAG_SHOW_PX)};
float flagFade(float extentKm, float distKm, float pxK) {
  float px = extentKm / max(distKm * pxK, 1e-9);
  float k = clamp((px - FLAG_HIDE_PX) / (FLAG_SHOW_PX - FLAG_HIDE_PX), 0.0, 1.0);
  return k * k * (3.0 - 2.0 * k);
}
`;
