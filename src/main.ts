import * as THREE from 'three';
import { BLOCK_SHAPES, createGameCore, DIFFICULTIES, PLACEMENT_GAP, type Difficulty } from './core/game-core';
import { startLoop } from './render/loop';
import { GameScene } from './render/scene';

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const core = await createGameCore();
const view = new GameScene(canvas);
core.startSandbox();

// Left click on the Platform places a cube at the ray hit point, with a small gap above the surface.
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || core.phase() !== 'sandbox') return;
  const rect = canvas.getBoundingClientRect();
  pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, view.camera);
  const hit = raycaster.intersectObject(view.platformMesh)[0];
  if (!hit) return;
  const halfHeight = BLOCK_SHAPES.cube.size.y / 2;
  core.placeBlock('cube', {
    position: { x: hit.point.x, y: hit.point.y + halfHeight + PLACEMENT_GAP, z: hit.point.z },
  });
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
  view.render(quaking ? DIFFICULTIES[quakeDifficulty].amplitude * CAMERA_SHAKE_SCALE : 0);
});
