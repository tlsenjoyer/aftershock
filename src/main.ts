import * as THREE from 'three';
import {
  blockRotation,
  createGameCore,
  DIFFICULTIES,
  CENTIMETRES_PER_METRE,
  ZERO_BEVEL,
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
  turns = 0;
let shape: BlockShape = 'cube';
const ghost = new Ghost(view.scene, view.geometryFor(shape));

const raycaster = new THREE.Raycaster();
let pointer: THREE.Vector2 | null = null;
/** While Ctrl is held, the cursor picks a Block to remove (tinted red) instead of placing one. */
let ctrlHeld = false;

function setPointer(event: PointerEvent) {
  const rect = canvas.getBoundingClientRect();
  pointer = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1,
  );
}

canvas.addEventListener('pointermove', (event) => {
  ctrlHeld = event.ctrlKey;
  setPointer(event);
});
canvas.addEventListener('pointerleave', () => {
  pointer = null;
});

function placementUnderCursor(): Pose | null {
  if (!pointer) return null;
  raycaster.setFromCamera(pointer, view.camera);
  return core.placement(shape, yaw, turns, raycaster.ray);
}

/** The Block under the cursor, if any. */
function blockUnderCursor() {
  if (!pointer) return undefined;
  raycaster.setFromCamera(pointer, view.camera);
  return view.blockAt(raycaster);
}

// Left click places a Block where the Ghost is (the right button belongs to the camera), unless the Core says it would overlap another Block.
// Ctrl + left click removes the Block under the cursor instead.
canvas.addEventListener('pointerdown', (event) => {
  // Nothing is placed or removed while the Earthquake runs.
  if (event.button !== 0 || !core.editable()) return;
  setPointer(event);
  if (event.ctrlKey) {
    const id = blockUnderCursor();
    if (id !== undefined && core.removeBlock(id)) audio.remove();
    return;
  }
  const pose = placementUnderCursor();
  if (pose && core.canPlaceBlock(shape, pose)) core.placeBlock(shape, pose);
});

window.addEventListener('keydown', (event) => {
  if (!core.editable()) return;
  if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.code.startsWith('Digit')) {
    shapes[Number(event.code.slice(5)) - 1]?.click();
  }
  keys.add(event.code);
  if (event.code === 'KeyR' && !event.repeat) turns = (turns + 1) % (shape === 'prism' ? 4 : 2);
  ctrlHeld = event.ctrlKey;
  // event.code, so Ctrl+Z also works on a Russian keyboard layout.
  if ((event.ctrlKey || event.metaKey) && event.code === 'KeyZ' && !event.shiftKey) {
    event.preventDefault();
    if (core.undoLastBlock() !== undefined) audio.undo();
  }
});
window.addEventListener('keyup', (event) => {
  keys.delete(event.code);
  ctrlHeld = event.ctrlKey;
});
function resetKeys() {
  keys.clear();
  ctrlHeld = false;
}
window.addEventListener('blur', resetKeys);

const el = (id: string) => document.getElementById(id)!;
const select = document.querySelector<HTMLSelectElement>('#difficulty')!;
const metres = (centimetres: number) =>
  (centimetres / CENTIMETRES_PER_METRE).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' м';
const names = { weak: 'Слабое', medium: 'Среднее', strong: 'Сильное' };
const url = document.querySelector<HTMLInputElement>('#url')!;
function screen(id: string) {
  document.querySelectorAll('section').forEach((section) => (section.hidden = section.id !== id));
  document.body.classList.toggle('cover', id !== 'hud');
  el('home').hidden = id === 'menu';
  el('hud').hidden = id !== 'hud';
  resetKeys();
  yaw = 0;
  turns = 0;
}
function menu() {
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  el('error').textContent = '';
  screen('menu');
  // A static example built from the same shapes as a player's tower.
  const blocks: Tower['blocks'] = [];
  function add(shape: BlockShape, x: number, y: number, turns = 0) {
    blocks.push({ shape, colorIndex: blocks.length, bevel: ZERO_BEVEL, position: { x, y, z: 0 }, rotation: blockRotation(0, turns) });
  }
  for (const x of [-0.1, 0.1]) add('beam', x, 0.15, 1);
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
      line.textContent = names[level] + ' · ' + metres(core.record(level));
      return line;
    }),
  );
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
shapes.forEach((button, index) => {
  const key = document.createElement('kbd');
  key.textContent = String(index + 1);
  button.prepend(key);
  button.setAttribute('aria-keyshortcuts', key.textContent);
  button.onclick = () => {
    const next = button.dataset.shape as BlockShape;
    if (next !== shape) audio.select(next);
    shape = next;
    ghost.setGeometry(view.geometryFor(shape));
    shapes.forEach((item) => item.setAttribute('aria-pressed', String(button === item)));
  };
});
el('quake').onclick = () => core.startEarthquake(select.value as Difficulty);
el('clear').onclick = () => core.clearPlatform();
el('early').onclick = () => core.shake();

function result() {
  screen('result');
  const score = core.result(),
    opponent = core.opponent();
  el('height').textContent = metres(score);
  el('best').textContent = core.newRecord() ? 'Новый рекорд!' : '';
  el('comparison').textContent =
    opponent === undefined
      ? ''
      : `Вы · ${metres(score)}　Друг · ${metres(opponent)}. ${score === opponent ? 'Ничья' : score > opponent ? 'Вы победили!' : 'Друг победил'}`;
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
  el('author').textContent = names[tower.difficulty] + ' землетрясение · ' + metres(tower.score);
  el('replay').onclick = () => {
    core.loadTower(tower);
    core.shake();
  };
  el('challenge').onclick = () => play(tower.difficulty, tower);
}
el('again').onclick = () => play(core.difficulty());
window.addEventListener('hashchange', openLink);
openLink();

function advance(dt: number) {
  core.tick(dt);
  audio.update();
}

startLoop((dt) => {
  advance(dt);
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
  yaw += ((turn * dt * Math.PI) / 2) * (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 0.25 : 1);
  const removing = core.editable() && ctrlHeld;
  const pose = core.editable() && !removing ? placementUnderCursor() : null;
  if (pose) ghost.show(pose, core.canPlaceBlock(shape, pose));
  else ghost.hide();
  view.setRemoveHighlight(removing ? blockUnderCursor() : undefined);
  view.render(quaking ? DIFFICULTIES[core.difficulty()].cameraShake : 0);
}, (dt) => {
  const remaining = core.backgroundRemaining();
  if (remaining > 0) advance(Math.min(dt, remaining));
  return core.backgroundRemaining() > 0;
});
