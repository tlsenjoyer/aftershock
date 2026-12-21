/**
 * Ядро игры: the game rules and physics, with no rendering and no DOM.
 * Time only moves when the caller invokes `tick(dt)`. Inside the Core, physics runs in fixed 1/60 s steps.
 * World units are metres: a cube's edge is 10 cm. The Platform's top face is at y = 0.
 */
import type { Tower } from './tower';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  BEVEL_SCALE,
  blockHalfHeight,
  blockRotation,
  blockVertices,
  BLOCK_SHAPES,
  PLATFORM_SIZE,
  type Bevel,
  type BlockShape,
} from './shapes';
import { EARTHQUAKE_DURATION, earthquakeOffset, type Difficulty } from './earthquake';

export type { Bevel, BlockShape } from './shapes';
export {
  BLOCK_SHAPE_NAMES,
  BLOCK_SHAPES,
  PLATFORM_SIZE,
  ZERO_BEVEL,
  blockHalfHeight,
  blockRotation,
  blockVertices,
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
  colorIndex: number;
  shape: BlockShape;
  bevel: Bevel;
}

export type Phase = 'idle' | 'sandbox' | 'building' | 'earthquake' | 'measuring' | 'result' | 'view';
const durations = { building: 30, earthquake: EARTHQUAKE_DURATION, measuring: 2 };

interface Storage {
  get(key: string): string | null | undefined;
  set(key: string, value: string): void;
}

export interface Impact {
  shape: BlockShape;
  strength: number;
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
  /** Final height in centimetres. */
  result(): number;
  difficulty(): Difficulty;
  phaseRemaining(): number;
  backgroundRemaining(): number;
  editable(): boolean;
  /** Current height in world units. */
  height(): number;
  takeImpacts(): Impact[];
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
  placement(shape: BlockShape, yaw: number, turns: number, ray: { origin: Vec3; direction: Vec3 }): Pose | null;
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
/** Physics steps per FIXED_STEP, so that stiff contacts stay stable. */
const SUBSTEPS = 4;
/** Contact stiffness in Hz: keeps tall stacks rigid without noticeable sag. */
const CONTACT_FREQUENCY = 300;
const SOLVER_ITERATIONS = 16;
const INTERNAL_PGS_ITERATIONS = 4;
/** The minimum gap left between a newly placed Block and the surface beneath it, so colliders never start overlapping. */
export const PLACEMENT_GAP = 0.002;
/** Distance (m) below which two surfaces count as touching, so bevelled Blocks still dock flush. */
const CONTACT_EPSILON = 1e-5;
/** Step (m) and count of the lifts (up to 2 cm in all) that free a pose caught inside a rim. */
const RIM_LIFT_STEP = 0.001;
const RIM_LIFT_STEPS = 20;

/** Wood: shared by every Block. */
const WOOD_DENSITY = 600; // kg/m³
const WOOD_FRICTION = 0.6;
const MIN_UP_NORMAL_Y = 0.3; // Includes prism slopes.
const SUPPORT_TOLERANCE = 0.01;
// Cover a cube up to its diagonal at 45° yaw, including contact and slight-tilt tolerance.
const MAX_DOCK_DEPTH = BLOCK_SHAPES.cube.size.x * Math.SQRT1_2 + 2 * PLACEMENT_GAP;
const DOCK_PASSES = 4;
const STILL = { x: 0, y: 0, z: 0 };
const DOWN = { x: 0, y: -1, z: 0 };
export const CENTIMETRES_PER_METRE = 100;
const GRAVITY = { x: 0, y: -9.81, z: 0 };
/** A Block whose centre drops below this height has fallen off the Platform and is removed from the world. */
export const FALL_LIMIT_Y = -1;

let rapierReady: Promise<void> | undefined;

/** Rapier compat embeds its WASM, so init only has to happen once per page or process. */
function initRapier(): Promise<void> {
  rapierReady ??= RAPIER.init();
  return rapierReady;
}

export async function createGameCore(
  storage: Storage = new Map<string, string>(),
  random: () => number = Math.random,
): Promise<GameCore> {
  await initRapier();

  const world = new RAPIER.World(GRAVITY);
  world.timestep = FIXED_STEP / SUBSTEPS;
  // Blocks are 10 cm across, and Rapier scales its contact tolerances and sleep threshold by `lengthUnit`. At the
  // default (1) they were ten times too coarse: stacks stayed glued with their centre of mass past the base edge, bent
  // like a snake during an Earthquake and froze bent when they fell asleep.
  world.lengthUnit = BLOCK_SHAPES.cube.size.y;
  // Keep the absolute prediction distance at 2 cm so a Block falling across PLACEMENT_GAP gets a predictive
  // contact and lands with one impact instead of sinking in and bouncing.
  world.integrationParameters.normalizedPredictionDistance = 0.2;
  // Wood is practically rigid, but Rapier's contacts are springs (30 Hz by default) that sink under the weight above them:
  // a tall stack sagged, and its pre-compressed joints held a bend with the upper half's centre of mass past the edge,
  // so tall stacks rode out Earthquakes that topple a solid column. Stiffer contacts need the smaller substep.
  world.integrationParameters.contact_natural_frequency = CONTACT_FREQUENCY;
  world.integrationParameters.numSolverIterations = SOLVER_ITERATIONS;
  world.integrationParameters.numInternalPgsIterations = INTERNAL_PGS_ITERATIONS;

  const platformBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -PLATFORM_SIZE.y / 2, 0),
  );
  const platformCollider = world.createCollider(
    RAPIER.ColliderDesc.cuboid(PLATFORM_SIZE.x / 2, PLATFORM_SIZE.y / 2, PLATFORM_SIZE.z / 2).setFriction(
      WOOD_FRICTION,
    ),
    platformBody,
  );

  const blocks = new Map<BlockId, {
    shape: BlockShape;
    colorIndex: number;
    bevel: Bevel;
    body: RAPIER.RigidBody;
    collider: RAPIER.Collider;
    velocityY: number;
  }>();
  let nextColor = 0;
  let nextId: BlockId = 1;
  let phase: Phase = 'idle';
  let accumulator = 0;

  let impacts: Impact[] = [];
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
  const editable = () => phase === 'building' || phase === 'sandbox';
  const remaining = () =>
    phase === 'building' || phase === 'earthquake' || phase === 'measuring' ? durations[phase] - steps * FIXED_STEP : 0;

  function backgroundRemaining() {
    if (phase === 'earthquake') return remaining() + (mode === 'round' ? durations.measuring : 0);
    return phase === 'measuring' ? remaining() : 0;
  }

  function reset(next: typeof mode) {
    for (const id of blocks.keys()) deleteBlock(id);
    platformBody.setTranslation(platformRest, true);
    platformBody.setNextKinematicTranslation(platformRest);
    platformBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    nextColor = 0;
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

  function blockTop(body: RAPIER.RigidBody, shape: BlockShape) {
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
    return body.translation().y + extent / 2;
  }

  function height() {
    let top = 0;
    for (const { body, shape } of blocks.values()) top = Math.max(top, blockTop(body, shape));
    return top;
  }

  function stepPhysics() {
    if (phase === 'idle' || phase === 'result' || phase === 'view') return;
    steps++;
    const from = platformBody.translation();
    const to = phase === 'earthquake' ? earthquakeOffset(level, steps * FIXED_STEP) : undefined;
    for (let i = 1; i <= SUBSTEPS; i++) {
      if (to) {
        const u = i / SUBSTEPS;
        platformBody.setNextKinematicTranslation({
          x: from.x + (to.x - from.x) * u,
          y: platformRest.y,
          z: from.z + (to.z - from.z) * u,
        });
      }
      world.step();
    }
    for (const [id, block] of blocks) {
      // Measure the falling block's loss of speed, not the load transmitted to its supports.
      const velocityY = block.body.linvel().y;
      const braking = velocityY - block.velocityY;
      // Ignore micro-shifts, slight rocking (under 0.14 m/s), and gentle deceleration (under 0.12 m/s).
      if (block.velocityY < -0.14 && braking > 0.12) {
        impacts.push({ shape: block.shape, strength: (block.body.mass() * braking) / FIXED_STEP });
      }
      block.velocityY = velocityY;
      if (block.body.translation().y < FALL_LIMIT_Y) deleteBlock(id);
    }
    if (phase === 'sandbox' || remaining() > 0) return;
    steps = 0;
    if (phase === 'building') shake();
    else if (phase === 'earthquake') phase = mode === 'round' ? 'measuring' : mode === 'view' ? 'view' : 'sandbox';
    else {
      phase = 'result';
      score = Math.round(height() * CENTIMETRES_PER_METRE);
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

  const nominalShapeOf = (shape: BlockShape): RAPIER.Shape => {
    const { kind, size } = BLOCK_SHAPES[shape];
    switch (kind) {
      case 'box':
        return new RAPIER.Cuboid(size.x / 2, size.y / 2, size.z / 2);
      case 'cylinder':
        return new RAPIER.Cylinder(size.y / 2, size.x / 2);
      case 'prism':
        return new RAPIER.ConvexPolyhedron(blockVertices(shape), null);
    }
  };

  // A direct narrow-phase check against every Block: the broad phase only learns about new colliders on the next
  // step, so `world.intersectionWithShape` would miss a Block placed in the same frame. Towers are small, so O(n) is fine.
  const canPlaceBlock: GameCore['canPlaceBlock'] = (shape, { position, rotation = IDENTITY }) => {
    const candidate = nominalShapeOf(shape);
    for (const { collider } of blocks.values()) {
      if (collider.intersectsShape(candidate, position, rotation)) return false;
    }
    return true;
  };

  function firstHit(ray: RAPIER.Ray) {
    let target = platformCollider;
    let hit = platformCollider.castRayAndGetNormal(ray, Infinity, true);
    for (const { collider } of blocks.values()) {
      const nearer = collider.castRayAndGetNormal(ray, hit?.timeOfImpact ?? Infinity, true);
      if (nearer) {
        target = collider;
        hit = nearer;
      }
    }
    return { hit, target };
  }

  /** Highest upward-facing surface (Platform or Block) directly below `(x, y, z)`, ignoring side-face grazes. */
  function supportBelow(x: number, y: number, z: number) {
    const down = new RAPIER.Ray({ x, y, z }, DOWN);
    let target = platformCollider;
    let hit = platformCollider.castRayAndGetNormal(down, Infinity, true);
    if (hit && hit.normal.y <= MIN_UP_NORMAL_Y) hit = null;
    for (const { collider } of blocks.values()) {
      const nearer = collider.castRayAndGetNormal(down, hit?.timeOfImpact ?? Infinity, true);
      if (nearer && nearer.normal.y > MIN_UP_NORMAL_Y) {
        target = collider;
        hit = nearer;
      }
    }
    return { hit, target, down };
  }

  const placement: GameCore['placement'] = (shape, yaw, turns, { origin, direction }) => {
    turns = ((turns % 4) + 4) % 4;
    const ray = new RAPIER.Ray(origin, direction);
    let { hit, target } = firstHit(ray);
    const maxT = hit?.timeOfImpact ?? Infinity;
    const candidate = nominalShapeOf(shape);
    const rotation = blockRotation(yaw, turns);
    const half = blockHalfHeight(shape, turns);
    let surface = hit && hit.normal.y > MIN_UP_NORMAL_Y ? ray.pointAt(hit.timeOfImpact) : null;

    // Project the cursor onto the tops of opposing supports, even when the ray goes through the gap.
    // Only consider planes reached before the ray hits a solid surface, and only if the bridge pose is unobstructed.
    const supports: { dx: number; dz: number; top: number; bottom: number }[] = [];
    let supportHeight = surface?.y ?? 0;
    for (const { collider, body, shape: supportShape } of blocks.values()) {
      const top = blockTop(body, supportShape);
      if (direction.y >= 0 || top >= origin.y || top <= supportHeight + PLACEMENT_GAP) continue;
      const t = (top - origin.y) / direction.y;
      if (t > maxT) continue;
      const point = ray.pointAt(t);
      // An inverted prism can descend between the ridges all the way to their base.
      const trough = shape === 'prism' && turns === 2 && supportShape === 'prism';
      const depth = SUPPORT_TOLERANCE + (trough ? 2 * half : 0);
      const start = { ...point, y: top + half + PLACEMENT_GAP };
      const cast = collider.castShape(STILL, candidate, start, rotation, DOWN, 0, depth + PLACEMENT_GAP, true);
      if (!cast) continue;
      const bottom = top + PLACEMENT_GAP - cast.time_of_impact;
      const nearest = collider.projectPoint(point, true);
      if (!nearest) continue;
      const dx = nearest.point.x - point.x;
      const dz = nearest.point.z - point.z;
      const opposite = supports.find((s) => Math.abs(top - s.top) < SUPPORT_TOLERANCE && dx * s.dx + dz * s.dz < 0);
      if (opposite) {
        const bridgeY = Math.max(0, bottom, opposite.bottom);
        const bridgePos = { x: point.x, y: bridgeY + half + PLACEMENT_GAP, z: point.z };
        if (canPlaceBlock(shape, { position: bridgePos, rotation })) {
          supportHeight = top;
          surface = { ...point, y: bridgeY };
        }
      }
      supports.push({ dx, dz, top, bottom });
    }
    // On a side face, keep the cursor height unless the support below forces the Block higher.
    if (!surface && hit && target !== platformCollider && Math.abs(hit.normal.y) <= MIN_UP_NORMAL_Y) {
      const face = target;
      const { normal } = hit;
      const horiz = Math.hypot(normal.x, normal.z);
      const outX = normal.x / horiz;
      const outZ = normal.z / horiz;
      const edge = ray.pointAt(hit.timeOfImpact);
      edge.x += outX * PLACEMENT_GAP;
      edge.z += outZ * PLACEMENT_GAP;
      const below = supportBelow(edge.x, edge.y, edge.z);
      hit = below.hit;
      target = below.target;
      const { down } = below;
      if (hit && hit.normal.y > MIN_UP_NORMAL_Y) {
        surface = down.pointAt(hit.timeOfImpact);
        surface.y = Math.max(surface.y, edge.y - half - PLACEMENT_GAP);
        // Approach from outside so the block below cannot push the ghost up at a seam.
        const { x, y, z } = BLOCK_SHAPES[shape].size;
        const reach = Math.hypot(x, y, z);
        const inward = { x: -outX, y: 0, z: -outZ };
        const approachAt = (centerY: number) => {
          const start = { x: edge.x + outX * reach, y: centerY, z: edge.z + outZ * reach };
          const cast = face.castShape(STILL, candidate, start, rotation, inward, PLACEMENT_GAP, reach, true);
          if (!cast) return false;
          surface!.x = start.x + inward.x * cast.time_of_impact;
          surface!.z = start.z + inward.z * cast.time_of_impact;
          return true;
        };
        if (!approachAt(surface.y + half + PLACEMENT_GAP)) approachAt(edge.y);

        // Check for higher supports under the candidate's full footprint so narrow cracks between columns do not drop it.
        const floorStartY = edge.y + SUPPORT_TOLERANCE + half + PLACEMENT_GAP;
        const floorTravel = Math.max(0, floorStartY - (surface.y + half));
        let raised = false;
        for (const { collider, body, shape: other } of blocks.values()) {
          if (collider === face) continue;
          const top = blockTop(body, other);
          if (top <= surface.y + CONTACT_EPSILON || top > edge.y + SUPPORT_TOLERANCE) continue;
          const cast = collider.castShape(
            STILL,
            candidate,
            { x: surface.x, y: floorStartY, z: surface.z },
            rotation,
            DOWN,
            0,
            floorTravel,
            true,
          );
          if (cast && cast.normal1.y > MIN_UP_NORMAL_Y) {
            const supportTop = floorStartY - half - cast.time_of_impact;
            if (supportTop > surface.y) {
              surface.y = supportTop;
              target = collider;
              raised = true;
            }
          }
        }
        if (raised && !approachAt(surface.y + half + PLACEMENT_GAP)) approachAt(edge.y);
      }
    }
    if (!surface) return null;
    const position = { ...surface, y: surface.y + half + PLACEMENT_GAP };
    const initialX = position.x;
    const initialZ = position.z;
    const maxTotalShift = MAX_DOCK_DEPTH * Math.SQRT2 + PLACEMENT_GAP;
    for (let pass = 0; pass < DOCK_PASSES; pass++) {
      let moved = false;
      for (const { collider, body, shape: other } of blocks.values()) {
        let contact = collider.contactShape(candidate, position, rotation, PLACEMENT_GAP);
        if (!contact) continue;
        if (contact.normal1.y > MIN_UP_NORMAL_Y) {
          if (collider === target || blockTop(body, other) <= surface.y + SUPPORT_TOLERANCE) {
            const lift = (PLACEMENT_GAP - contact.distance) / contact.normal1.y;
            if (lift > CONTACT_EPSILON) {
              position.y += lift;
              moved = true;
            }
            continue;
          }
          // A taller neighbour may be easier to clear vertically. Measure its side at mid-height instead.
          if (contact.distance > CONTACT_EPSILON) continue;
          contact = collider.contactShape(candidate, { ...position, y: body.translation().y }, rotation, 0);
          if (!contact) continue;
        } else if (contact.normal1.y < -MIN_UP_NORMAL_Y) {
          // Beneath a slight overhang or next to a taller wall, measure the neighbour's side at its mid-height instead.
          if (contact.distance > CONTACT_EPSILON) continue;
          contact = collider.contactShape(candidate, { ...position, y: body.translation().y }, rotation, 0);
          if (!contact) continue;
        }
        const { normal1: n, distance } = contact;
        // Project sloping contacts onto the horizontal plane so adjacent prisms stay on the same level.
        const horizontal = Math.hypot(n.x, n.z);
        if (horizontal > 0.8 && distance <= CONTACT_EPSILON && -distance <= MAX_DOCK_DEPTH * horizontal) {
          const shift = (PLACEMENT_GAP - distance) / (horizontal * horizontal);
          const nextX = position.x + n.x * shift;
          const nextZ = position.z + n.z * shift;
          if (Math.hypot(nextX - initialX, nextZ - initialZ) <= maxTotalShift) {
            position.x = nextX;
            position.z = nextZ;
            moved = true;
          }
        }
      }
      if (!moved) break;
    }
    // A steep or bevelled rim can leave the pose inside the Block below. Rest it on that Block with the smallest lift that clears it.
    if (!canPlaceBlock(shape, { position, rotation })) {
      for (let step = 1; step <= RIM_LIFT_STEPS; step++) {
        const lifted = { ...position, y: position.y + step * RIM_LIFT_STEP };
        if (canPlaceBlock(shape, { position: lifted, rotation })) return { position: lifted, rotation };
      }
    }
    return { position, rotation };
  };

  // Internal: also used for fallen-Block cleanup, which must keep working during an Earthquake.
  const deleteBlock = (id: BlockId): boolean => {
    const block = blocks.get(id);
    if (!block) return false;
    world.removeRigidBody(block.body);
    blocks.delete(id);
    return true;
  };

  const sampleBevelAxis = () => Math.max(-1, Math.min(1, Math.round((random() * 2 - 1) * BEVEL_SCALE) / BEVEL_SCALE));
  const randomBevel = (): Bevel => [sampleBevelAxis(), sampleBevelAxis()];

  function addBlock(shape: BlockShape, { position, rotation }: Pose, colorIndex: number, bevel: Bevel) {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(position.x, position.y, position.z)
        .setRotation(rotation)
        .setCanSleep(false)
        .setCcdEnabled(true),
    );
    const collider = world.createCollider(
      new RAPIER.ColliderDesc(new RAPIER.ConvexPolyhedron(blockVertices(shape, bevel), null))
        .setDensity(WOOD_DENSITY)
        .setFriction(WOOD_FRICTION),
      body,
    );
    const id = nextId++;
    blocks.set(id, { shape, colorIndex, bevel, body, collider, velocityY: 0 });
    return id;
  }
  const states = () =>
    [...blocks].map(([id, { shape, colorIndex, bevel, body }]) => ({ id, shape, colorIndex, bevel, ...poseOf(body) }));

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
      for (const block of tower.blocks) addBlock(block.shape, block, block.colorIndex, block.bevel);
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
    backgroundRemaining,
    difficulty: () => level,
    opponent: () => opponent,
    result: () => score,
    newRecord: () => best,
    tower: () => ({ blocks: snapshot, difficulty: level, score }),
    takeImpacts() {
      const batch = impacts;
      impacts = [];
      return batch;
    },
    placement,
    canPlaceBlock,
    placeBlock(shape, { position, rotation = IDENTITY }) {
      if (!editable() || !canPlaceBlock(shape, { position, rotation })) throw new Error('Cannot place Block');
      return addBlock(shape, { position, rotation }, nextColor++, randomBevel());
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
      world.free();
      blocks.clear();
    },
  };
}
