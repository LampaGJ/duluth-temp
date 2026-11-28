/**
 * Where the view starts: looking due north across the harbour at Duluth's hillside, with the line
 * of sight 20 degrees below the horizon, from far enough back that the shore from West Duluth to
 * Endion fits on the screen. On a wide screen that puts the camera above Superior, Wisconsin; a
 * narrow phone screen sees a narrower slice, so the camera has to start further south and higher.
 */

/** West end of the stretch that must be in view: West Duluth (Grand Avenue and Central Avenue area). */
export const START_WEST = { lat: 46.737, lon: -92.168 };
/** East end of the stretch that must be in view: Endion (around 18th Avenue East). */
export const START_EAST = { lat: 46.801, lon: -92.076 };
/** Compass bearing the camera looks toward, degrees. 0 is north. */
export const START_LOOK_BEARING_DEG = 0;
/** How far the line of sight drops below the horizon, degrees. */
export const START_ELEVATION_DEG = 20;
/** Both ends must sit within this share of the half-screen, so they are not at the very edge. */
export const START_FIT_MARGIN = 0.8;
/** Limits on the ground distance from the camera to the point it looks at, km. */
export const START_MIN_GROUND_DISTANCE_KM = 7.3;
export const START_MAX_GROUND_DISTANCE_KM = 60;

interface GroundPoint {
  x: number;
  z: number;
}

export interface StartPose {
  /** The camera's ground point, world km (x east, z south). */
  camera: GroundPoint;
  /** Camera height above the looked-at point, km. */
  heightAboveTargetKm: number;
}

/** Pure: where a camera stands to look at `target` along `lookBearingDeg` from `groundDistanceKm` away. */
export function startPose(target: GroundPoint, lookBearingDeg: number, groundDistanceKm: number, elevationDeg: number): StartPose {
  const bearing = (lookBearingDeg * Math.PI) / 180;
  const elevation = (elevationDeg * Math.PI) / 180;
  return {
    camera: { x: target.x - Math.sin(bearing) * groundDistanceKm, z: target.z + Math.cos(bearing) * groundDistanceKm },
    heightAboveTargetKm: Math.tan(elevation) * groundDistanceKm,
  };
}

/**
 * Pure: the smallest ground distance (to 0.25 km) from which every point in `points` falls inside
 * `margin` of the half-screen, both across and up-down, for a camera looking at `target`.
 * `vFovDeg` is the vertical field of view and `aspect` is width over height.
 */
export function fitGroundDistance(
  points: readonly GroundPoint[],
  target: GroundPoint,
  lookBearingDeg: number,
  elevationDeg: number,
  vFovDeg: number,
  aspect: number,
  margin: number,
  minKm: number,
  maxKm: number,
): number {
  const bearing = (lookBearingDeg * Math.PI) / 180;
  const pitch = (elevationDeg * Math.PI) / 180;
  const tanV = Math.tan((vFovDeg * Math.PI) / 360);
  const fits = (d: number): boolean => {
    const height = Math.tan(pitch) * d;
    for (const p of points) {
      const dx = p.x - target.x;
      const dz = p.z - target.z;
      const along = dx * Math.sin(bearing) - dz * Math.cos(bearing) + d; // ground distance ahead of the camera
      const across = dx * Math.cos(bearing) + dz * Math.sin(bearing);
      const depth = along * Math.cos(pitch) + height * Math.sin(pitch);
      const up = along * Math.sin(pitch) - height * Math.cos(pitch);
      if (depth <= 0) return false;
      if (Math.abs(across) > depth * tanV * aspect * margin) return false;
      if (Math.abs(up) > depth * tanV * margin) return false;
    }
    return true;
  };
  for (let d = minKm; d < maxKm; d += 0.25) if (fits(d)) return d;
  return maxKm;
}
