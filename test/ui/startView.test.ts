import { describe, expect, it } from 'vitest';
import {
  fitGroundDistance,
  START_EAST,
  START_ELEVATION_DEG,
  START_FIT_MARGIN,
  START_LOOK_BEARING_DEG,
  START_WEST,
  startPose,
} from '../../src/scene/startView';

const V_FOV = 40;

/** Camera-space position of a ground point, for a camera made by `startPose` looking at `target`. */
function inView(point: { x: number; z: number }, target: { x: number; z: number }, d: number, aspect: number): { h: number; v: number } {
  const pitch = (START_ELEVATION_DEG * Math.PI) / 180;
  const pose = startPose(target, START_LOOK_BEARING_DEG, d, START_ELEVATION_DEG);
  const dx = point.x - pose.camera.x;
  const north = pose.camera.z - point.z;
  const depth = north * Math.cos(pitch) + pose.heightAboveTargetKm * Math.sin(pitch);
  const up = north * Math.sin(pitch) - pose.heightAboveTargetKm * Math.cos(pitch);
  const tanV = Math.tan((V_FOV * Math.PI) / 360);
  return { h: Math.abs(dx) / (depth * tanV * aspect), v: Math.abs(up) / (depth * tanV) };
}

describe('starting view', () => {
  it('looks due north, 20 degrees below the horizon, and frames West Duluth to Endion', () => {
    expect(START_LOOK_BEARING_DEG).toBe(0);
    expect(START_ELEVATION_DEG).toBe(20);
    expect(START_WEST.lon).toBeLessThan(START_EAST.lon);
    expect(START_WEST.lat).toBeLessThan(START_EAST.lat);
  });

  it('puts the camera due south of the looked-at point when looking north (north is -z)', () => {
    const pose = startPose({ x: 3, z: -5 }, 0, 10, 20);
    expect(pose.camera.x).toBeCloseTo(3, 9);
    expect(pose.camera.z).toBeCloseTo(5, 9);
  });

  it('raises the camera so its line of sight drops by the elevation angle', () => {
    const pose = startPose({ x: 0, z: 0 }, 0, 12, START_ELEVATION_DEG);
    expect((Math.atan2(pose.heightAboveTargetKm, 12) * 180) / Math.PI).toBeCloseTo(20, 9);
  });

  it('follows any look bearing: looking east puts the camera to the west', () => {
    const pose = startPose({ x: 0, z: 0 }, 90, 4, 45);
    expect(pose.camera.x).toBeCloseTo(-4, 9);
    expect(pose.camera.z).toBeCloseTo(0, 9);
    expect(pose.heightAboveTargetKm).toBeCloseTo(4, 9);
  });

  // West Duluth and Endion in world km around their midpoint: about 7 km apart east-west and north-south.
  const west = { x: -3.5, z: 3.55 };
  const east = { x: 3.5, z: -3.55 };
  const target = { x: 0, z: 0 };

  it.each([
    ['a wide desktop window', 1.6],
    ['a portrait phone', 390 / 844],
    ['a square window', 1],
  ])('backs off far enough that both ends fit inside the margin on %s', (_name, aspect) => {
    const d = fitGroundDistance([west, east], target, START_LOOK_BEARING_DEG, START_ELEVATION_DEG, V_FOV, aspect, START_FIT_MARGIN, 1, 120);
    for (const p of [west, east]) {
      const at = inView(p, target, d, aspect);
      expect(at.h).toBeLessThanOrEqual(START_FIT_MARGIN + 1e-9);
      expect(at.v).toBeLessThanOrEqual(START_FIT_MARGIN + 1e-9);
    }
  });

  it('does not back off more than it needs to', () => {
    const aspect = 1.6;
    const d = fitGroundDistance([west, east], target, 0, START_ELEVATION_DEG, V_FOV, aspect, START_FIT_MARGIN, 1, 120);
    const closer = d - 0.5;
    const worst = Math.max(...[west, east].flatMap((p) => Object.values(inView(p, target, closer, aspect))));
    expect(worst).toBeGreaterThan(START_FIT_MARGIN);
  });

  it('needs more distance on a narrow screen than on a wide one', () => {
    const wide = fitGroundDistance([west, east], target, 0, 20, V_FOV, 1.6, START_FIT_MARGIN, 1, 120);
    const narrow = fitGroundDistance([west, east], target, 0, 20, V_FOV, 390 / 844, START_FIT_MARGIN, 1, 120);
    expect(narrow).toBeGreaterThan(wide);
  });

  it('stays inside its limits', () => {
    expect(fitGroundDistance([west, east], target, 0, 20, V_FOV, 1.6, START_FIT_MARGIN, 30, 120)).toBe(30);
    expect(fitGroundDistance([west, east], target, 0, 20, V_FOV, 0.01, START_FIT_MARGIN, 1, 50)).toBe(50);
  });
});
