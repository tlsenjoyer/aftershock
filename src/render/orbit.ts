/**
 * Orbit camera state as plain numbers: no three.js, no DOM, so it can be tested in Node.
 * The camera circles a target point on the Tower's axis (x = z = 0) at `distance`, `yaw` around the vertical axis
 * and `pitch` above the horizon.
 */
export const MIN_DISTANCE = 0.6;
export const MAX_DISTANCE = 5;

/** Pitch limits in radians: slightly above the horizon up to just short of straight down. */
export const MIN_PITCH = 0.05;
export const MAX_PITCH = 1.45;

/** Radians per pixel of drag. */
const ROTATE_SPEED = 0.006;

/** Wheel sensitivity: each wheel delta unit scales the distance by exp(ZOOM_SPEED). */
const ZOOM_SPEED = 0.001;

/** Look-point height for an empty or low Tower. */
const BASE_TARGET_Y = 0.15;
/** How far below the Tower's top the camera looks. */
const TOP_MARGIN = 0.1;
/** Follow speed, 1/s: the look point covers about 1 - e^-3 = 95% of the gap in one second. */
const FOLLOW_RATE = 3;

export interface Orbit {
  yaw: number;
  pitch: number;
  distance: number;
  /** Height of the point the camera looks at. */
  targetY: number;
}

export function createOrbit(): Orbit {
  return { yaw: 0.66, pitch: 0.43, distance: 2.85, targetY: BASE_TARGET_Y };
}

/** Wheel zoom: a positive `deltaY` (scrolling down) moves the camera away. */
export function zoom(orbit: Orbit, deltaY: number): Orbit {
  return { ...orbit, distance: clamp(orbit.distance * Math.exp(deltaY * ZOOM_SPEED), MIN_DISTANCE, MAX_DISTANCE) };
}

/** Drag rotation: `dx`/`dy` are pointer movement in pixels. Dragging down raises the camera, like grabbing the scene. */
export function rotate(orbit: Orbit, dx: number, dy: number): Orbit {
  return {
    ...orbit,
    yaw: orbit.yaw - dx * ROTATE_SPEED,
    pitch: clamp(orbit.pitch + dy * ROTATE_SPEED, MIN_PITCH, MAX_PITCH),
  };
}

/**
 * Eases the look point toward just below the Tower's top (`towerTopY`, world units above the Platform), never lower than
 * the starting height, so the top stays in frame as the Tower grows. Frame-rate independent.
 */
export function follow(orbit: Orbit, towerTopY: number, dt: number): Orbit {
  const goal = Math.max(BASE_TARGET_Y, towerTopY - TOP_MARGIN);
  const k = 1 - Math.exp(-FOLLOW_RATE * dt);
  return { ...orbit, targetY: orbit.targetY + (goal - orbit.targetY) * k };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
