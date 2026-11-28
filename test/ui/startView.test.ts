import { describe, expect, it } from 'vitest';
import { START_ELEVATION_DEG, START_GROUND_DISTANCE_KM, START_LOOK_BEARING_DEG, START_OVER, startPose } from '../../src/scene/startView';

describe('starting view', () => {
  it('starts over Superior, Wisconsin, looking due north, 20 degrees below the horizon', () => {
    expect(START_OVER.lat).toBeCloseTo(46.7208, 3);
    expect(START_OVER.lon).toBeCloseTo(-92.1041, 3);
    expect(START_LOOK_BEARING_DEG).toBe(0);
    expect(START_ELEVATION_DEG).toBe(20);
  });

  it('puts the looked-at point due north of the camera (north is -z, east is +x)', () => {
    const pose = startPose({ x: 3, z: 5 }, 0, 10, 20);
    expect(pose.target.x).toBeCloseTo(3, 9);
    expect(pose.target.z).toBeCloseTo(-5, 9);
  });

  it('raises the camera so its line of sight drops by the elevation angle', () => {
    const pose = startPose({ x: 0, z: 0 }, 0, START_GROUND_DISTANCE_KM, START_ELEVATION_DEG);
    const angle = (Math.atan2(pose.heightAboveTargetKm, START_GROUND_DISTANCE_KM) * 180) / Math.PI;
    expect(angle).toBeCloseTo(20, 9);
  });

  it('follows any look bearing: east moves the target along +x', () => {
    const pose = startPose({ x: 0, z: 0 }, 90, 4, 45);
    expect(pose.target.x).toBeCloseTo(4, 9);
    expect(pose.target.z).toBeCloseTo(0, 9);
    expect(pose.heightAboveTargetKm).toBeCloseTo(4, 9);
  });
});
