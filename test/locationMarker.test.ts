import { describe, expect, it } from 'vitest';
import {
  FOCUS_MAX_KM,
  FOCUS_MIN_KM,
  RING_LIFT_KM,
  RING_MAX_KM,
  RING_MIN_KM,
  RING_SEGMENTS,
  drapedRing,
  focusPose,
  ringRadiusKm,
} from '../src/scene/locationMarker';

describe('ringRadiusKm', () => {
  it('is the accuracy in kilometres when that is a sensible size', () => {
    expect(ringRadiusKm(200)).toBeCloseTo(0.2, 9);
  });

  it('never falls below a visible minimum, whatever the accuracy', () => {
    expect(ringRadiusKm(3)).toBe(RING_MIN_KM);
    expect(ringRadiusKm(0)).toBe(RING_MIN_KM);
    expect(RING_MIN_KM).toBeGreaterThan(0.01);
  });

  it('never grows past a maximum, so a coarse fix does not paint the whole map', () => {
    expect(ringRadiusKm(250_000)).toBe(RING_MAX_KM);
  });

  it('treats a number that is not finite as the minimum', () => {
    expect(ringRadiusKm(Number.NaN)).toBe(RING_MIN_KM);
  });
});

describe('drapedRing', () => {
  const slope = (x: number) => 0.2 + 0.1 * x; // km of height, rising to the east

  it('has 48 segments, one vertex per step, each on the circle and lifted over the ground', () => {
    expect(RING_SEGMENTS).toBe(48);
    const ring = drapedRing({ x: 3, z: -2 }, 0.5, RING_SEGMENTS, (x) => slope(x));
    expect(ring.length).toBe(RING_SEGMENTS);
    const offCircle = ring.filter((v) => Math.abs(Math.hypot(v.x - 3, v.z + 2) - 0.5) > 1e-9);
    const sunk = ring.filter((v) => Math.abs(v.y - (slope(v.x) + RING_LIFT_KM)) > 1e-9);
    expect([offCircle.length, sunk.length]).toEqual([0, 0]);
  });

  it('follows the slope: the east side is higher than the west', () => {
    const ring = drapedRing({ x: 0, z: 0 }, 1, 48, (x) => slope(x));
    const east = ring.reduce((a, b) => (b.x > a.x ? b : a));
    const west = ring.reduce((a, b) => (b.x < a.x ? b : a));
    expect(east.y).toBeGreaterThan(west.y);
  });

  it('starts at the east and runs once around without repeating the first vertex', () => {
    const ring = drapedRing({ x: 0, z: 0 }, 1, 4, () => 0);
    expect(ring.map((v) => [Math.round(v.x) + 0, Math.round(v.z) + 0])).toEqual([
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ]);
  });
});

describe('focusPose', () => {
  const camera = { x: 0, y: 5, z: 8 };
  const target = { x: 0, y: 0, z: 0 };

  it('moves the target and the camera together, keeping the view direction and the distance', () => {
    const next = { x: 5, y: 1, z: -3 };
    const pose = focusPose(camera, target, next);
    const before = Math.hypot(camera.x - target.x, camera.y - target.y, camera.z - target.z);
    const after = Math.hypot(pose.camera.x - next.x, pose.camera.y - next.y, pose.camera.z - next.z);
    expect(pose.target).toEqual(next);
    expect(after).toBeCloseTo(before, 9);
    expect(pose.camera.x - next.x).toBeCloseTo(camera.x - target.x, 9);
    expect(pose.camera.y - next.y).toBeCloseTo(camera.y - target.y, 9);
    expect(pose.camera.z - next.z).toBeCloseTo(camera.z - target.z, 9);
  });

  it('pulls a far camera in to the maximum distance, in the same direction', () => {
    const far = { x: 0, y: 100, z: 100 };
    const pose = focusPose(far, target, target);
    expect(Math.hypot(pose.camera.x, pose.camera.y, pose.camera.z)).toBeCloseTo(FOCUS_MAX_KM, 9);
    expect(pose.camera.y / pose.camera.z).toBeCloseTo(1, 9);
  });

  it('pushes a close camera out to the minimum distance', () => {
    const near = { x: 0, y: 0.1, z: 0.1 };
    const pose = focusPose(near, target, target);
    expect(Math.hypot(pose.camera.x, pose.camera.y, pose.camera.z)).toBeCloseTo(FOCUS_MIN_KM, 9);
  });

  it('survives a camera exactly on its target by looking from the south, above', () => {
    const pose = focusPose(target, target, { x: 1, y: 0, z: 1 });
    expect(Number.isFinite(pose.camera.x + pose.camera.y + pose.camera.z)).toBe(true);
    expect(pose.camera.y).toBeGreaterThan(0);
    expect(pose.camera.z).toBeGreaterThan(1);
  });
});
