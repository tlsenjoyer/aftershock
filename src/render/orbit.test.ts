import { describe, expect, it } from 'vitest';
import { MAX_DISTANCE, MAX_PITCH, MIN_DISTANCE, MIN_PITCH, createOrbit, follow, rotate, zoom, type Orbit } from './orbit';

describe('orbit camera', () => {
  it('zoom cannot bring the camera closer than the minimum or farther than the maximum', () => {
    const orbit = createOrbit();
    expect(zoom(orbit, -1e6).distance).toBe(MIN_DISTANCE);
    expect(zoom(orbit, 1e6).distance).toBe(MAX_DISTANCE);
  });

  it('horizontal drag turns the camera around the Tower', () => {
    const orbit = createOrbit();
    expect(rotate(orbit, 100, 0).yaw).not.toBe(orbit.yaw);
    expect(rotate(orbit, 100, 0).pitch).toBe(orbit.pitch);
  });

  it('vertical drag never takes the camera below the Platform or over the top', () => {
    const orbit = createOrbit();
    expect(rotate(orbit, 0, 1e6).pitch).toBe(MAX_PITCH);
    expect(rotate(orbit, 0, -1e6).pitch).toBe(MIN_PITCH);
    expect(MIN_PITCH).toBeGreaterThan(0);
    expect(MAX_PITCH).toBeLessThan(Math.PI / 2);
  });

  it('look point rises to just below the top of a growing Tower', () => {
    const towerTop = 1.2;
    const settled = followFor(createOrbit(), towerTop, 3);
    expect(settled.targetY).toBeLessThanOrEqual(towerTop);
    expect(settled.targetY).toBeGreaterThan(towerTop - 0.2);
  });

  it('look point eases up over several frames instead of jumping, at any frame rate', () => {
    const start = createOrbit();
    const oneFrame = follow(start, 1.2, 1 / 60);
    expect(oneFrame.targetY).toBeGreaterThan(start.targetY);
    expect(oneFrame.targetY - start.targetY).toBeLessThan(0.1);

    const at30fps = follow(start, 1.2, 1 / 30);
    const at60fps = follow(follow(start, 1.2, 1 / 60), 1.2, 1 / 60);
    expect(at30fps.targetY).toBeCloseTo(at60fps.targetY, 6);
  });

  it('look point stays put above an empty Platform', () => {
    const start = createOrbit();
    expect(followFor(start, 0, 3).targetY).toBeCloseTo(start.targetY, 6);
  });
});

function followFor(orbit: Orbit, towerTop: number, seconds: number): Orbit {
  for (let t = 0; t < seconds; t += 1 / 60) orbit = follow(orbit, towerTop, 1 / 60);
  return orbit;
}
