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
import { CameraController } from './render/camera';
import { Ghost } from './render/ghost';
import { startLoop } from './render/loop';
import { GameScene } from './render/scene';

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const core = await createGameCore();
const view = new GameScene(canvas);
core.startSandbox();
const cameraControls = new CameraController(view.camera, canvas);

const shape: BlockShape = 'cube';
const ghost = new Ghost(view.scene, shape);

/** A hit face counts as a surface to stand on only if it faces up; side faces of Blocks are not. */
const MIN_UP_NORMAL_Y = 0.7;

const raycaster = new THREE.Raycaster();
const normal = new THREE.Vector3();
let pointer: THREE.Vector2 | null = null;
/** While Shift is held, the cursor picks a Block to remove (tinted red) instead of placing one. */
let shiftHeld = false;

function setPointer(event: PointerEvent) {
  const rect = canvas.getBoundingClientRect();
  pointer = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1,
  );
}

canvas.addEventListener('pointermove', (event) => {
  shiftHeld = event.shiftKey;
  setPointer(event);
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

/** The Block under the cursor, if any. */
function blockUnderCursor() {
  if (!pointer) return undefined;
  raycaster.setFromCamera(pointer, view.camera);
  return view.blockAt(raycaster);
}

// Left click places a Block where the Ghost is (the right button belongs to the camera), unless the Core says it would overlap another Block.
// Shift + left click removes the Block under the cursor instead.
canvas.addEventListener('pointerdown', (event) => {
  // Nothing is placed or removed while the Earthquake runs.
  if (event.button !== 0 || core.phase() !== 'sandbox') return;
  setPointer(event);
  if (event.shiftKey) {
    const id = blockUnderCursor();
    if (id !== undefined) core.removeBlock(id);
    return;
  }
  const pose = placementUnderCursor();
  if (pose && core.canPlaceBlock(shape, pose)) core.placeBlock(shape, pose);
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Shift') shiftHeld = true;
  // event.code, so Ctrl+Z also works on a Russian keyboard layout.
  if ((event.ctrlKey || event.metaKey) && event.code === 'KeyZ' && !event.shiftKey) {
    event.preventDefault();
    if (core.phase() === 'sandbox') core.undoLastBlock();
  }
});
window.addEventListener('keyup', (event) => {
  if (event.key === 'Shift') shiftHeld = false;
});
window.addEventListener('blur', () => {
  shiftHeld = false;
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
  cameraControls.update(dt, core);
  // Picking below raycasts from this frame's camera pose, which three.js would otherwise only apply at render.
  view.camera.updateMatrixWorld();
  // Re-picked every frame, so the Ghost and the highlight follow the camera and Blocks that move under a still cursor.
  // No Ghost or remove highlight while quaking: Blocks can't be placed or removed then.
  const pose = quaking || shiftHeld ? null : placementUnderCursor();
  if (pose) ghost.show(pose, core.canPlaceBlock(shape, pose));
  else ghost.hide();
  view.setRemoveHighlight(!quaking && shiftHeld ? blockUnderCursor() : undefined);
  // The shake is applied inside render() and undone right after, on top of the orbit controller's pose.
  view.render(quaking ? DIFFICULTIES[quakeDifficulty].amplitude * CAMERA_SHAKE_SCALE : 0);
});
