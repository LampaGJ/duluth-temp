/**
 * The maintainer's nearness rule, in one place: "nearest temperature with elevation mattering 2x vs horizontal distance".
 * The "my location" card (`src/ui/locate.ts`) and the estimate for an area with no station (`src/scene/hoodEstimate.ts`)
 * both rank stations by this cost, so the two can never drift apart. Pure.
 */

/** The maintainer's "elevation mattering 2x": a metre of height difference counts twice a metre along the ground. */
export const ELEVATION_WEIGHT = 2;

/**
 * One metre of climb counted as ten metres along the ground: roughly the grade of Duluth's hillside. Without a scale
 * like this, metres of height would be negligible against kilometres of distance. With the weight above, 100 m of
 * height counts like 2 km of distance (`ELEVATION_WEIGHT * GRADE * 100` = 2,000 m).
 */
export const GRADE = 10;

/**
 * The cost of reaching a station from a point: `sqrt(dH^2 + (ELEVATION_WEIGHT * GRADE * dZ)^2)`, in metres of
 * ground. `dH` is the horizontal distance and `dZ` the height difference, both in metres. Only `|dZ|` matters.
 */
export function locateCost(horizontalM: number, elevDiffM: number): number {
  return Math.hypot(horizontalM, ELEVATION_WEIGHT * GRADE * elevDiffM);
}
