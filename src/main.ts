import * as THREE from 'three';
import { BLOCK_SHAPES, createGameCore, PLACEMENT_GAP } from './core/game-core';
import { CameraController } from './render/camera';
import { startLoop } from './render/loop';
import { GameScene } from './render/scene';

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const core = await createGameCore();
const view = new GameScene(canvas);
core.startSandbox();
const cameraControls = new CameraController(view.camera, canvas);

// Left click on the Platform places a cube at the ray hit point, with a small gap above the surface.
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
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

startLoop((dt) => {
  core.tick(dt);
  view.sync(core);
  cameraControls.update(dt, core);
  view.render();
});
