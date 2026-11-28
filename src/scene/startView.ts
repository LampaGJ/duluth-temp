/**
 * Where the view starts: hovering over the city of Superior, Wisconsin, looking due north across
 * the harbour at Duluth's hillside, with the line of sight 20 degrees below the horizon.
 */

/** The ground point the camera starts above: Superior, Wisconsin. */
export const START_OVER = { lat: 46.7208, lon: -92.1041 };
/** Compass bearing the camera looks toward, degrees. 0 is north. */
export const START_LOOK_BEARING_DEG = 0;
/** How far the line of sight drops below the horizon, degrees. */
export const START_ELEVATION_DEG = 20;
/** Ground distance from the camera's ground point to the point it looks at, km (Superior to downtown Duluth). */
export const START_GROUND_DISTANCE_KM = 7.3;

export interface StartPose {
  /** The looked-at ground point, world km (x east, z south). */
  target: { x: number; z: number };
  /** Camera height above the looked-at point, km. */
  heightAboveTargetKm: number;
}

/** Pure: the looked-at point and the camera height for a camera above `over` (world km). */
export function startPose(
  over: { x: number; z: number },
  lookBearingDeg: number,
  groundDistanceKm: number,
  elevationDeg: number,
): StartPose {
  const bearing = (lookBearingDeg * Math.PI) / 180;
  const elevation = (elevationDeg * Math.PI) / 180;
  return {
    target: { x: over.x + Math.sin(bearing) * groundDistanceKm, z: over.z - Math.cos(bearing) * groundDistanceKm },
    heightAboveTargetKm: Math.tan(elevation) * groundDistanceKm,
  };
}
