import * as THREE from 'three';
import {
  BLOCK_SHAPES,
  createGameCore,
  DIFFICULTIES,
  PLACEMENT_GAP,
  type BlockShape,
  type Difficulty,
  type Pose,
} from './core/game-core';
import { Ghost } from './render/ghost';
import { startLoop } from './render/loop';
import { GameScene } from './render/scene';

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const core = await createGameCore();
const view = new GameScene(canvas);
core.startSandbox();

const shape: BlockShape = 'cube';
const ghost = new Ghost(view.scene, shape);

/** A hit face counts as a surface to stand on only if it faces up; side faces of Blocks are not. */
const MIN_UP_NORMAL_Y = 0.7;

const raycaster = new THREE.Raycaster();
const normal = new THREE.Vector3();
let pointer: THREE.Vector2 | null = null;

canvas.addEventListener('pointermove', (event) => {
  const rect = canvas.getBoundingClientRect();
  pointer = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1,
  );
});
canvas.addEventListener('pointerleave', () => {
  pointer = null;
});

/**
 * Where a Block would go under the cursor: on the Platform or on top of a Block, with a small gap above the surface.
 * Returns null when the cursor is not over an upward-facing surface.
 */
function placementUnderCursor(): Pose | null {
  if (!pointer) return null;
  raycaster.setFromCamera(pointer, view.camera);
  const hit = raycaster.intersectObjects(view.placementSurfaces(), false)[0];
  if (!hit?.face) return null;
  normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
  if (normal.y < MIN_UP_NORMAL_Y) return null;
  const halfHeight = BLOCK_SHAPES[shape].size.y / 2;
  return {
    position: { x: hit.point.x, y: hit.point.y + halfHeight + PLACEMENT_GAP, z: hit.point.z },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  };
}

// Left click places a Block where the Ghost is, unless the Core says it would overlap another Block.
canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || core.phase() !== 'sandbox') return;
  const pose = placementUnderCursor();
  if (pose && core.canPlaceBlock(shape, pose)) core.placeBlock(shape, pose);
});

// Sandbox panel: pick a Difficulty, start an Earthquake, clear the Platform.
const difficultySelect = document.querySelector<HTMLSelectElement>('#difficulty')!;
const startButton = document.querySelector<HTMLButtonElement>('#start-earthquake')!;
const clearButton = document.querySelector<HTMLButtonElement>('#clear-platform')!;
let quakeDifficulty: Difficulty = 'medium';
startButton.addEventListener('click', () => {
  quakeDifficulty = difficultySelect.value as Difficulty;
  core.startEarthquake(quakeDifficulty);
});
clearButton.addEventListener('click', () => core.clearPlatform());

/** Camera jitter as a fraction of the Difficulty's Platform amplitude: noticeable but slight. */
const CAMERA_SHAKE_SCALE = 0.25;

startLoop((dt) => {
  core.tick(dt);
  const quaking = core.phase() === 'earthquake';
  startButton.disabled = clearButton.disabled = difficultySelect.disabled = quaking;
  view.sync(core);
  // No Ghost while quaking: Blocks can't be placed then.
  const pose = quaking ? null : placementUnderCursor();
  if (pose) ghost.show(pose, core.canPlaceBlock(shape, pose));
  else ghost.hide();
  view.render(quaking ? DIFFICULTIES[quakeDifficulty].amplitude * CAMERA_SHAKE_SCALE : 0);
});
