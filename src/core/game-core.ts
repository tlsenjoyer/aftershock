/**
 * Ядро игры: the game rules and physics, with no rendering and no DOM.
 * Time only moves when the caller invokes `tick(dt)`. Inside the Core, physics runs in fixed 1/60 s steps.
 * Units are metres. The Platform's top face is at y = 0.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { BLOCK_SHAPES, PLATFORM_SIZE, type BlockShape } from './shapes';

export type { BlockShape } from './shapes';
export { BLOCK_SHAPES, PLATFORM_SIZE } from './shapes';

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

/** `idle`: before any mode has started. Round phases come in later tickets. */
export type Phase = 'idle' | 'sandbox';

export interface GameCore {
  /** Advances game time by `dt` seconds. Physics runs as many fixed steps as that time allows. */
  tick(dt: number): void;
  startSandbox(): void;
  /**
   * Places a Block as a dynamic body. `position` is the Block's centre and `rotation` defaults to identity.
   * The caller must leave a small gap above the surface (see `PLACEMENT_GAP`).
   */
  placeBlock(shape: BlockShape, pose: { position: Vec3; rotation?: Quat }): BlockId;
  /** Whether a Block of `shape` at `pose` would fit without overlapping any Block already in the world. */
  canPlaceBlock(shape: BlockShape, pose: { position: Vec3; rotation?: Quat }): boolean;
  /** Removes the most recently placed Block that is still in the world. Returns its id, or `undefined` if there are none. */
  undoLastBlock(): BlockId | undefined;
  /** Removes a Block by id. Blocks it was holding up fall. Returns `false` if there is no such Block. */
  removeBlock(id: BlockId): boolean;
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

export async function createGameCore(): Promise<GameCore> {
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

  const poseOf = (body: RAPIER.RigidBody): Pose => {
    const t = body.translation();
    const r = body.rotation();
    return { position: { x: t.x, y: t.y, z: t.z }, rotation: { x: r.x, y: r.y, z: r.z, w: r.w } };
  };

  const IDENTITY: Quat = { x: 0, y: 0, z: 0, w: 1 };

  const blockShapeOf = (shape: BlockShape) => {
    const { x, y, z } = BLOCK_SHAPES[shape].size;
    return new RAPIER.Cuboid(x / 2, y / 2, z / 2);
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

  const removeBlock = (id: BlockId): boolean => {
    const block = blocks.get(id);
    if (!block) return false;
    world.removeRigidBody(block.body);
    blocks.delete(id);
    return true;
  };

  return {
    tick(dt) {
      if (!(dt > 0)) return;
      accumulator += dt;
      while (accumulator >= FIXED_STEP) {
        world.step();
        accumulator -= FIXED_STEP;
      }
      for (const [id, { body }] of blocks) {
        if (body.translation().y < FALL_LIMIT_Y) removeBlock(id);
      }
    },

    startSandbox() {
      phase = 'sandbox';
    },

    canPlaceBlock,

    placeBlock(shape, { position, rotation = IDENTITY }) {
      if (phase !== 'sandbox') throw new Error(`Cannot place a Block in phase "${phase}"`);
      if (!canPlaceBlock(shape, { position, rotation })) throw new Error('Cannot place a Block overlapping another Block');
      const size = BLOCK_SHAPES[shape].size;
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(position.x, position.y, position.z)
          .setRotation(rotation)
          .setCcdEnabled(true),
      );
      const collider = world.createCollider(
        RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2)
          .setDensity(WOOD_DENSITY)
          .setFriction(WOOD_FRICTION),
        body,
      );
      const id = nextId++;
      blocks.set(id, { shape, body, collider });
      return id;
    },

    undoLastBlock() {
      // Map iteration follows insertion order, so the last key is the most recently placed Block.
      const last = [...blocks.keys()].at(-1);
      if (last !== undefined) removeBlock(last);
      return last;
    },

    removeBlock,

    phase: () => phase,

    blocks: () => [...blocks].map(([id, { shape, body }]) => ({ id, shape, ...poseOf(body) })),

    platform: () => poseOf(platformBody),

    dispose() {
      world.free();
      blocks.clear();
    },
  };
}
