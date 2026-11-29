/**
 * How tall man-made structures are drawn. The terrain's vertical exaggeration stretches hills so they read from a distance;
 * stretched by the same factor, a 75 m tower at 5x would be a 375 m needle 38 m wide. Structures take a milder share of it:
 * the base stands on the fully exaggerated ground, and only the height above the base is scaled by `structureExaggeration`.
 */

/** Share of the terrain's exaggeration (above 1) that a structure's height takes. 0 draws true height, 1 stretches like the hills. */
export const STRUCTURE_EXAGGERATION_SHARE = 0.5;

/** The factor for a structure's height above its base: 1 when the terrain is not exaggerated, 3 at the default 5x, 5.5 at 10x. */
export function structureExaggeration(exag: number): number {
  if (!Number.isFinite(exag) || exag <= 1) return 1;
  return 1 + (exag - 1) * STRUCTURE_EXAGGERATION_SHARE;
}

/** Drawn height (km) of a structure point: its base (ground or water under it) at the full exaggeration, its height above it at the milder one. */
export function structureY(baseKm: number, aboveKm: number, exag: number): number {
  return baseKm * exag + aboveKm * structureExaggeration(exag);
}

/**
 * The factor for the height above the base inside a group already scaled by `exag` in y (the terrain group): local
 * `y = base + above x aboveBaseScale(exag)` is drawn at `structureY(base, above, exag)`.
 */
export function aboveBaseScale(exag: number): number {
  return Number.isFinite(exag) && exag > 0 ? structureExaggeration(exag) / exag : 1;
}
