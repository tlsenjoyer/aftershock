/**
 * Ядро игры: the game rules and physics, with no rendering and no DOM.
 * Time only moves when the caller invokes `tick(dt)`. Inside the Core, physics runs in fixed 1/60 s steps.
 * Units are metres. The Platform's top face is at y = 0.
 */
import type { Tower } from './tower';
import RAPIER from '@dimforge/rapier3d-compat';
import { BLOCK_SHAPES, PLATFORM_SIZE, prismVertices, type BlockShape } from './shapes';
import { EARTHQUAKE_DURATION, earthquakeOffset, type Difficulty } from './earthquake';

export type { BlockShape } from './shapes';
export {
  BLOCK_SHAPE_NAMES,
  BLOCK_SHAPES,
  PLATFORM_SIZE,
  blockHalfHeight,
  blockRotation,
  prismVertices,
} from './shapes';
export type { Difficulty } from './earthquake';
export { DIFFICULTIES, EARTHQUAKE_DURATION } from './earthquake';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Pose {
  position: Vec3;
  rotation: Quat;
}

export type BlockId = number;

export interface BlockState extends Pose {
  id: BlockId;
  shape: BlockShape;
}

export type Phase = 'idle' | 'sandbox' | 'building' | 'earthquake' | 'measuring' | 'result' | 'view';
const durations = { building: 30, earthquake: EARTHQUAKE_DURATION, measuring: 2 };

interface Storage {
  get(key: string): string | null | undefined;
  set(key: string, value: string): void;
}

export interface GameCore {
  startRound(level: Difficulty): void;
  loadTower(tower: Tower): void;
  startChallenge(tower: Tower): void;
  shake(): void;
  tower(): Tower;
  opponent(): number | undefined;
  record(level: Difficulty): number;
  newRecord(): boolean;
  result(): number;
  difficulty(): Difficulty;
  phaseRemaining(): number;
  roundRemaining(): number;
  editable(): boolean;
  height(): number;
  muted(): boolean;
  setMuted(value: boolean): void;
  takeImpacts(): number[];
  /** Advances game time by `dt` seconds. Physics runs as many fixed steps as that time allows. */
  tick(dt: number): void;
  startSandbox(): void;
  /** Starts a 5 s Earthquake from the Sandbox. When it ends, the phase returns to `sandbox`. */
  startEarthquake(difficulty: Difficulty): void;
  /**
   * Places a Block as a dynamic body. `position` is the Block's centre and `rotation` defaults to identity.
   * The caller must leave a small gap above the surface (see `PLACEMENT_GAP`).
   */
  placeBlock(shape: BlockShape, pose: { position: Vec3; rotation?: Quat }): BlockId;
  /** Whether a Block of `shape` at `pose` would fit without overlapping any Block already in the world. */
  canPlaceBlock(shape: BlockShape, pose: { position: Vec3; rotation?: Quat }): boolean;
  /**
   * Removes the most recently placed Block that is still in the world. Returns its id, or `undefined` if there are none.
   * Throws during an Earthquake.
   */
  undoLastBlock(): BlockId | undefined;
  /** Removes a Block by id. Blocks it was holding up fall. Returns `false` if there is no such Block. Throws during an Earthquake. */
  removeBlock(id: BlockId): boolean;
  /** Removes every Block. Only available in the Sandbox outside an Earthquake. */
  clearPlatform(): void;
  phase(): Phase;
  blocks(): BlockState[];
  platform(): Pose;
  /** Frees the WASM physics world. */
  dispose(): void;
}

export const FIXED_STEP = 1 / 60;
/** The minimum gap left between a newly placed Block and the surface beneath it, so colliders never start overlapping. */
export const PLACEMENT_GAP = 0.002;

/** Wood: shared by every Block. */
const WOOD_DENSITY = 600; // kg/m^3
const WOOD_FRICTION = 0.6;
const GRAVITY = { x: 0, y: -9.81, z: 0 };
/** A Block whose centre drops below this height has fallen off the Platform and is removed from the world. */
export const FALL_LIMIT_Y = -1;

let rapierReady: Promise<void> | undefined;

/** Rapier compat embeds its WASM, so init only has to happen once per page or process. */
function initRapier(): Promise<void> {
  rapierReady ??= RAPIER.init();
  return rapierReady;
}

export async function createGameCore(storage: Storage = new Map<string, string>()): Promise<GameCore> {
  await initRapier();

  const world = new RAPIER.World(GRAVITY);
  world.timestep = FIXED_STEP;

  const platformBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -PLATFORM_SIZE.y / 2, 0),
  );
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(PLATFORM_SIZE.x / 2, PLATFORM_SIZE.y / 2, PLATFORM_SIZE.z / 2).setFriction(
      WOOD_FRICTION,
    ),
    platformBody,
  );

  const blocks = new Map<BlockId, { shape: BlockShape; body: RAPIER.RigidBody; collider: RAPIER.Collider }>();
  let nextId: BlockId = 1;
  let phase: Phase = 'idle';
  let accumulator = 0;

  const events = new RAPIER.EventQueue(true);
  let impacts: number[] = [];
  let level: Difficulty = 'medium';
  let steps = 0;
  let mode: 'idle' | 'sandbox' | 'round' | 'view' = 'idle';
  let score = 0;
  let best = false;
  let opponent: number | undefined;
  let snapshot: Tower['blocks'] = [];
  const platformRest = platformBody.translation();
  const key = 'aftershock:v1:';
  const record = (difficulty: Difficulty) => {
    const value = Number(storage.get(key + difficulty));
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  };
  let muted = storage.get(key + 'muted') === 'true';
  const editable = () => phase === 'building' || phase === 'sandbox';
  const remaining = () =>
    phase === 'building' || phase === 'earthquake' || phase === 'measuring' ? durations[phase] - steps * FIXED_STEP : 0;

  function reset(next: typeof mode) {
    for (const id of blocks.keys()) deleteBlock(id);
    platformBody.setTranslation(platformRest, true);
    platformBody.setNextKinematicTranslation(platformRest);
    platformBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    mode = next;
    phase = next === 'round' ? 'building' : next;
    steps = accumulator = score = 0;
    snapshot = [];
    impacts = [];
    best = false;
    opponent = undefined;
  }

  function shake() {
    if (phase === 'building') snapshot = states();
    else if (phase !== 'sandbox' && phase !== 'view') throw new Error('Cannot start earthquake');
    phase = 'earthquake';
    steps = 0;
  }

  function height() {
    let top = 0;
    for (const { body, shape } of blocks.values()) {
      const { x, y, z, w } = body.rotation();
      // World Y components of the three local axes.
      const a = 2 * (x * y + w * z),
        b = 1 - 2 * (x * x + z * z),
        c = 2 * (y * z - w * x);
      const { kind, size } = BLOCK_SHAPES[shape];
      const dx = Math.abs(a) * size.x,
        dy = b * size.y,
        dz = Math.abs(c) * size.z;
      const extent =
        kind === 'cylinder'
          ? Math.abs(dy) + size.x * Math.hypot(a, c)
          : kind === 'prism'
            ? dx + Math.max(dy, dz - dy)
            : dx + Math.abs(dy) + dz;
      top = Math.max(top, body.translation().y + extent / 2);
    }
    return top;
  }

  function stepPhysics() {
    if (phase === 'idle' || phase === 'result' || phase === 'view') return;
    steps++;
    if (phase === 'earthquake') {
      const offset = earthquakeOffset(level, steps * FIXED_STEP);
      platformBody.setNextKinematicTranslation({ ...offset, y: platformRest.y });
    }
    world.step(events);
    // Count only new contacts so a resting tower stays silent.
    events.drainCollisionEvents((a, b, started) => {
      if (!started) return;
      let impulse = 0;
      world.contactPair(world.getCollider(a), world.getCollider(b), (manifold) => {
        for (let i = 0; i < manifold.numContacts(); i++) impulse += manifold.contactImpulse(i);
      });
      if (impulse > 0) impacts.push(impulse / FIXED_STEP);
    });
    for (const [id, { body }] of blocks) if (body.translation().y < FALL_LIMIT_Y) deleteBlock(id);
    if (phase === 'sandbox' || remaining() > 0) return;
    steps = 0;
    if (phase === 'building') shake();
    else if (phase === 'earthquake') phase = mode === 'round' ? 'measuring' : mode === 'view' ? 'view' : 'sandbox';
    else {
      phase = 'result';
      score = Math.round(height() * 100);
      best = score > record(level);
      if (best) storage.set(key + level, String(score));
    }
  }

  const poseOf = (body: RAPIER.RigidBody): Pose => {
    const t = body.translation();
    const r = body.rotation();
    return { position: { x: t.x, y: t.y, z: t.z }, rotation: { x: r.x, y: r.y, z: r.z, w: r.w } };
  };

  const IDENTITY: Quat = { x: 0, y: 0, z: 0, w: 1 };

  const blockShapeOf = (shape: BlockShape): RAPIER.Shape => {
    const { kind, size } = BLOCK_SHAPES[shape];
    switch (kind) {
      case 'box':
        return new RAPIER.Cuboid(size.x / 2, size.y / 2, size.z / 2);
      case 'cylinder':
        return new RAPIER.Cylinder(size.y / 2, size.x / 2);
      case 'prism':
        return new RAPIER.ConvexPolyhedron(new Float32Array(prismVertices(size)), null);
    }
  };

  // A direct narrow-phase check against every Block: the broad phase only learns about new colliders on the next
  // step, so `world.intersectionWithShape` would miss a Block placed in the same frame. Towers are small, so O(n) is fine.
  const canPlaceBlock: GameCore['canPlaceBlock'] = (shape, { position, rotation = IDENTITY }) => {
    const candidate = blockShapeOf(shape);
    for (const { collider } of blocks.values()) {
      if (collider.intersectsShape(candidate, position, rotation)) return false;
    }
    return true;
  };

  // Internal: also used for fallen-Block cleanup, which must keep working during an Earthquake.
  const deleteBlock = (id: BlockId): boolean => {
    const block = blocks.get(id);
    if (!block) return false;
    world.removeRigidBody(block.body);
    blocks.delete(id);
    return true;
  };

  function addBlock(shape: BlockShape, { position, rotation }: Pose) {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(position.x, position.y, position.z)
        .setRotation(rotation)
        .setCcdEnabled(true),
    );
    const collider = world.createCollider(
      new RAPIER.ColliderDesc(blockShapeOf(shape))
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
        .setDensity(WOOD_DENSITY)
        .setFriction(WOOD_FRICTION),
      body,
    );
    const id = nextId++;
    blocks.set(id, { shape, body, collider });
    return id;
  }
  const states = () => [...blocks].map(([id, { shape, body }]) => ({ id, shape, ...poseOf(body) }));

  return {
    tick(dt) {
      if (!Number.isFinite(dt) || dt <= 0) return;
      accumulator += dt / FIXED_STEP;
      while (accumulator >= 1 - 1e-9) {
        stepPhysics();
        accumulator--;
      }
    },

    startSandbox() {
      reset('sandbox');
    },
    startRound(difficulty) {
      reset('round');
      level = difficulty;
    },
    startChallenge(tower) {
      reset('round');
      level = tower.difficulty;
      opponent = tower.score;
    },
    loadTower(tower) {
      reset('view');
      level = tower.difficulty;
      for (const block of tower.blocks) addBlock(block.shape, block);
    },
    shake,
    startEarthquake(difficulty) {
      if (phase !== 'sandbox') throw new Error('Expected sandbox');
      level = difficulty;
      shake();
    },
    editable,
    height,
    record,
    phaseRemaining: remaining,
    roundRemaining: () =>
      mode !== 'round'
        ? 0
        : remaining() +
          (phase === 'building' ? durations.earthquake : 0) +
          (phase === 'building' || phase === 'earthquake' ? durations.measuring : 0),
    difficulty: () => level,
    opponent: () => opponent,
    result: () => score,
    newRecord: () => best,
    tower: () => ({ blocks: snapshot, difficulty: level, score }),
    muted: () => muted,
    setMuted(value) {
      muted = value;
      storage.set(key + 'muted', String(value));
    },
    takeImpacts() {
      const batch = impacts;
      impacts = [];
      return batch;
    },
    canPlaceBlock,
    placeBlock(shape, { position, rotation = IDENTITY }) {
      if (!editable() || !canPlaceBlock(shape, { position, rotation })) throw new Error('Cannot place Block');
      return addBlock(shape, { position, rotation });
    },
    undoLastBlock() {
      if (!editable()) throw new Error('Cannot undo');
      // Map iteration follows insertion order, so the last key is the most recently placed Block.
      const last = [...blocks.keys()].at(-1);
      if (last !== undefined) deleteBlock(last);
      return last;
    },

    removeBlock(id) {
      if (!editable()) throw new Error('Cannot remove');
      return deleteBlock(id);
    },

    clearPlatform() {
      if (phase !== 'sandbox') throw new Error(`Cannot clear the Platform in phase "${phase}"`);
      for (const { body } of blocks.values()) world.removeRigidBody(body);
      blocks.clear();
    },

    phase: () => phase,

    blocks: states,

    platform: () => poseOf(platformBody),

    dispose() {
      events.free();
      world.free();
      blocks.clear();
    },
  };
}
