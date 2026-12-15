import * as THREE from 'three';
import { BLOCK_SHAPES, createGameCore, PLACEMENT_GAP } from './core/game-core';
import { startLoop } from './render/loop';
import { GameScene } from './render/scene';

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const core = await createGameCore();
const view = new GameScene(canvas);
core.startSandbox();

// Left click on the Platform places a cube at the ray hit point, with a small gap above the surface.
// Shift + left click removes the Block under the cursor instead; while Shift is held that Block is tinted red.
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let pointerInside = false;
let shiftHeld = false;

function aimAt(event: PointerEvent) {
  const rect = canvas.getBoundingClientRect();
  pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, view.camera);
}

canvas.addEventListener('pointermove', (event) => {
  pointerInside = true;
  shiftHeld = event.shiftKey;
  aimAt(event);
});
canvas.addEventListener('pointerleave', () => {
  pointerInside = false;
});

canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  aimAt(event);
  if (event.shiftKey) {
    const id = view.blockAt(raycaster);
    if (id !== undefined) core.removeBlock(id);
    return;
  }
  const hit = raycaster.intersectObject(view.platformMesh)[0];
  if (!hit) return;
  const halfHeight = BLOCK_SHAPES.cube.size.y / 2;
  core.placeBlock('cube', {
    position: { x: hit.point.x, y: hit.point.y + halfHeight + PLACEMENT_GAP, z: hit.point.z },
  });
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Shift') shiftHeld = true;
  // event.code, so Ctrl+Z also works on a Russian keyboard layout.
  if ((event.ctrlKey || event.metaKey) && event.code === 'KeyZ' && !event.shiftKey) {
    event.preventDefault();
    core.undoLastBlock();
  }
});
window.addEventListener('keyup', (event) => {
  if (event.key === 'Shift') shiftHeld = false;
});
window.addEventListener('blur', () => {
  shiftHeld = false;
});

startLoop((dt) => {
  core.tick(dt);
  view.sync(core);
  // Re-picked every frame, so the highlight follows Blocks that move under a still cursor.
  view.setRemoveHighlight(shiftHeld && pointerInside ? view.blockAt(raycaster) : undefined);
  view.render();
});
