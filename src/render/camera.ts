/**
 * Camera controls: right-drag orbits around the Tower, the wheel zooms, and the look point follows the Tower's top.
 * The maths lives in `orbit.ts`. This file only maps DOM events onto it and the result onto a three.js camera.
 */
import type * as THREE from 'three';
import { BLOCK_SHAPES, type GameCore } from '../core/game-core';
import { createOrbit, follow, rotate, zoom, type Orbit } from './orbit';

const RIGHT_BUTTON = 2;

export class CameraController {
  private orbit: Orbit = createOrbit();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    canvas: HTMLCanvasElement,
  ) {
    // The right button orbits, so the browser's context menu must not open over the canvas.
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());

    canvas.addEventListener('pointerdown', (event) => {
      if (event.button === RIGHT_BUTTON) canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
      // `buttons` is a bitmask: bit 2 (value 2) is the right button.
      if (event.buttons & 2) this.orbit = rotate(this.orbit, event.movementX, event.movementY);
    });
    canvas.addEventListener('pointerup', (event) => {
      if (event.button === RIGHT_BUTTON && canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
    });
    canvas.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        this.orbit = zoom(this.orbit, wheelPixels(event));
      },
      { passive: false },
    );

    this.apply();
  }

  /** Eases the look point toward the Tower's top and moves the camera. Call once per frame. */
  update(dt: number, core: GameCore) {
    this.orbit = follow(this.orbit, towerTopY(core), dt);
    this.apply();
  }

  private apply() {
    const { yaw, pitch, distance, targetY } = this.orbit;
    const horizontal = distance * Math.cos(pitch);
    this.camera.position.set(horizontal * Math.sin(yaw), targetY + distance * Math.sin(pitch), horizontal * Math.cos(yaw));
    this.camera.lookAt(0, targetY, 0);
  }
}

/** Highest Block top above the Platform. It ignores Block rotation, which is close enough for framing. */
function towerTopY(core: GameCore): number {
  let top = 0;
  for (const block of core.blocks()) top = Math.max(top, block.position.y + BLOCK_SHAPES[block.shape].size.y / 2);
  return top;
}

/** Normalizes a wheel delta to pixels: some browsers and devices report lines or pages. */
function wheelPixels(event: WheelEvent): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * 16;
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * 400;
  return event.deltaY;
}
