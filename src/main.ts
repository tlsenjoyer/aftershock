import * as THREE from 'three';
import {
  blockRotation,
  blockHalfHeight,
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

import { gameAudio } from './audio';
import { decodeTower, encodeTower, type Tower } from './core/tower';

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const session = new Map<string, string>();
const core = await createGameCore({
  get(key) {
    if (session.has(key)) return session.get(key);
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    session.set(key,value);
    try {
      localStorage.setItem(key, value);
    } catch {
      console.warn('Хранилище недоступно');
    }
  },
});
const audio = gameAudio(core);
const view = new GameScene(canvas);

const cameraControls = new CameraController(view.camera, canvas);

const keys = new Set<string>();
let yaw = 0,
  side = false;
let shape: BlockShape = 'cube';
const ghost = new Ghost(view.scene, view.geometryFor(shape));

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
  const halfHeight = blockHalfHeight(shape, side);
  return {
    position: { x: hit.point.x, y: hit.point.y + halfHeight + PLACEMENT_GAP, z: hit.point.z },
    rotation: blockRotation(yaw, side),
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
  if (event.button !== 0 || !core.editable()) return;
  setPointer(event);
  if (event.shiftKey && !keys.has('KeyQ') && !keys.has('KeyE')) {
    const id = blockUnderCursor();
    if (id !== undefined) core.removeBlock(id);
    return;
  }
  const pose = placementUnderCursor();
  if (pose && core.canPlaceBlock(shape, pose)) core.placeBlock(shape, pose);
});

window.addEventListener('keydown', (event) => {
  if (!core.editable()) return;
  keys.add(event.code);
  if (event.code === 'KeyR' && !event.repeat) side = !side;
  if (event.key === 'Shift') shiftHeld = true;
  // event.code, so Ctrl+Z also works on a Russian keyboard layout.
  if ((event.ctrlKey || event.metaKey) && event.code === 'KeyZ' && !event.shiftKey) {
    event.preventDefault();
    core.undoLastBlock();
  }
});
window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
  if (event.key === 'Shift') shiftHeld = false;
});
window.addEventListener('blur', () => {
  keys.clear();
  shiftHeld = false;
});

const el = (id: string) => document.getElementById(id)!;
const select = document.querySelector<HTMLSelectElement>('#difficulty')!;
const names = { weak: 'Слабое', medium: 'Среднее', strong: 'Сильное' };
const url = document.querySelector<HTMLInputElement>('#url')!;
function screen(id: string) {
  document.querySelectorAll('section').forEach((section) => (section.hidden = section.id !== id));
  document.body.classList.toggle('cover', id !== 'hud');
  el('home').hidden = id === 'menu';
  el('hud').hidden = id !== 'hud';
  keys.clear();
  shiftHeld = false;
  yaw = 0;
  side = false;
}
function menu() {
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  el('error').textContent = '';
  screen('menu');
  // A static example built from the same shapes as a player's tower.
  const blocks: Tower['blocks'] = [];
  function add(shape: BlockShape, x: number, y: number, side = false) {
    blocks.push({ shape, position: { x, y, z: 0 }, rotation: blockRotation(0, side) });
  }
  for (const x of [-0.1, 0.1]) add('beam', x, 0.15, true);
  add('beam', 0, 0.35);
  for (const x of [-0.085, 0.085]) add('cylinder', x, 0.45);
  add('slab', 0, 0.52);
  add('cube', 0, 0.59);
  add('prism', 0, 0.69);
  core.loadTower({ score: 74, difficulty: 'weak', blocks });
}
el('home').onclick = menu;
el('play').onclick = () => screen('levels');
el('scores').onclick = () => {
  screen('records');
  el('list').replaceChildren(
    ...(Object.keys(names) as Difficulty[]).map((level) => {
      const line = document.createElement('div');
      line.textContent = names[level] + ' · ' + core.record(level) + ' см';
      return line;
    }),
  );
};
function soundLabel() {
  el('sound').textContent = core.muted() ? 'Звук выкл.' : 'Звук вкл.';
  el('sound').setAttribute('aria-pressed', String(!core.muted()));
}
soundLabel();
el('sound').onclick = () => {
  core.setMuted(!core.muted());
  soundLabel();
};
function play(level?: Difficulty, friend?: Tower) {
  screen('hud');
  el('round').hidden = !level;
  el('sandbox').hidden = !!level;
  if (friend) core.startChallenge(friend);
  else if (level) core.startRound(level);
  else core.startSandbox();
}
el('practice').onclick = () => play();
document
  .querySelectorAll<HTMLButtonElement>('[data-level]')
  .forEach((button) => (button.onclick = () => play(button.dataset.level as Difficulty)));
const shapes = document.querySelectorAll<HTMLButtonElement>('[data-shape]');
shapes.forEach(
  (button) =>
    (button.onclick = () => {
      shape = button.dataset.shape as BlockShape;
      ghost.setGeometry(view.geometryFor(shape));
      shapes.forEach((item) => item.setAttribute('aria-pressed', String(button === item)));
    }),
);
el('quake').onclick = () => core.startEarthquake(select.value as Difficulty);
el('clear').onclick = () => core.clearPlatform();
el('early').onclick = () => core.shake();

function result() {
  screen('result');
  const score = core.result(),
    opponent = core.opponent();
  el('height').textContent = score + ' см';
  el('best').textContent = core.newRecord() ? 'Новый рекорд!' : '';
  el('comparison').textContent =
    opponent === undefined
      ? ''
      : `Вы · ${score} см　Друг · ${opponent} см. ${score === opponent ? 'Ничья' : score > opponent ? 'Вы победили!' : 'Друг победил'}`;
  el('share').textContent = 'Поделиться';
  url.hidden = true;
}
el('share').onclick = async () => {
  const hash = encodeTower(core.tower());
  const link = location.href.split('#')[0] + '#' + hash;
  try {
    await navigator.clipboard.writeText(link);
    el('share').textContent = 'Ссылка скопирована';
  } catch {
    url.hidden = false;
    url.value = link;
    url.select();
  }
};
function openLink() {
  if (!location.hash) return menu();
  let tower: Tower;
  try {
    tower = decodeTower(location.hash.slice(1));
  } catch {
    menu();
    el('error').textContent = 'Ссылка на башню повреждена или устарела.';
    return;
  }
  screen('friend');
  core.loadTower(tower);
  el('author').textContent = names[tower.difficulty] + ' землетрясение · ' + tower.score + ' см';
  el('replay').onclick = () => {
    core.loadTower(tower);
    core.shake();
  };
  el('challenge').onclick = () => play(tower.difficulty, tower);
}
el('again').onclick = () => play(core.difficulty());
window.addEventListener('hashchange', openLink);
openLink();

startLoop((dt) => {
  core.tick(dt);
  audio();
  const phase = core.phase(),
    quaking = phase === 'earthquake';
  if (phase === 'result' && el('result').hidden) result();
  if (!el('hud').hidden) {
    el('tools').hidden = !core.editable();
    el('early').hidden = phase !== 'building';
    if (!el('round').hidden) {
      const label = phase === 'building' ? 'Стройка' : quaking ? 'Землетрясение' : 'Замер';
      const time = `${label} · ${Math.ceil(core.phaseRemaining())} с　До конца раунда · ${Math.ceil(core.roundRemaining())} с`;
      if (el('time').textContent !== time) el('time').textContent = time;
    }
  }
  for (const id of ['quake', 'clear', 'difficulty', 'replay']) el(id).toggleAttribute('disabled', quaking);
  view.sync(core);
  cameraControls.update(dt, core);
  view.camera.updateMatrixWorld();
  const turn = Number(keys.has('KeyQ')) - Number(keys.has('KeyE'));
  yaw += ((turn * dt * Math.PI) / 2) * (shiftHeld ? 0.25 : 1);
  const removing = core.editable() && shiftHeld && !keys.has('KeyQ') && !keys.has('KeyE');
  const pose = core.editable() && !removing ? placementUnderCursor() : null;
  if (pose) ghost.show(pose, core.canPlaceBlock(shape, pose));
  else ghost.hide();
  view.setRemoveHighlight(removing ? blockUnderCursor() : undefined);
  view.render(quaking ? DIFFICULTIES[core.difficulty()].amplitude * 0.25 : 0);
});
