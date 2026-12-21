import { describe, expect, it } from 'vitest';
import {
  blockHalfHeight,
  blockRotation,
  createGameCore,
  PLACEMENT_GAP,
  PLATFORM_SIZE,
  type Difficulty,
  type GameCore,
} from './game-core';
import { decodeTower } from './tower';

const STEP = 1 / 60;
const NO_BEVEL_RANDOM = () => 0.5;

function makeRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function tickSeconds(core: GameCore, seconds: number) {
  for (let t = 0; t < seconds; t += STEP) core.tick(STEP);
}

/** A one-block-wide column, placed block by block the way a player stacks it, then left to settle. */
function buildColumn(core: GameCore, shape: 'cube' | 'cylinder', count: number) {
  for (let i = 0; i < count; i++) {
    core.placeBlock(shape, { position: { x: 0, y: 0.05 + PLACEMENT_GAP + i * (0.1 + PLACEMENT_GAP), z: 0 } });
    for (let frame = 0; frame < 6; frame++) core.tick(STEP);
  }
  tickSeconds(core, 3);
}

/** A 30 x 30 cm tower of beams, three per layer, each layer turned a quarter from the one below. */
function buildBeamTower(core: GameCore, layers: number) {
  for (let i = 0; i < layers; i++) {
    const gap = 0.004;
    const y = 0.05 + gap + i * (0.1 + gap);
    for (const offset of [-0.104, 0, 0.104]) {
      const position = i % 2 ? { x: offset, y, z: 0 } : { x: 0, y, z: offset };
      core.placeBlock('beam', { position, rotation: blockRotation(i % 2 ? Math.PI / 2 : 0, 0) });
      for (let frame = 0; frame < 4; frame++) core.tick(STEP);
    }
  }
  tickSeconds(core, 3);
}

describe('Ядро игры: Песочница', () => {
  it('куб, поставленный на Платформу, через несколько секунд остаётся на ней', async () => {
    const core = await createGameCore();
    core.startSandbox();

    const id = core.placeBlock('cube', { position: { x: 0.2, y: 0.06, z: -0.1 } });
    tickSeconds(core, 3);

    const block = core.blocks().find((b) => b.id === id)!;
    // Cube edge is 10 cm and the Platform top face is y = 0, so a resting cube's centre is at 5 cm.
    expect(block.position.y).toBeCloseTo(0.05, 2);
    expect(block.position.x).toBeCloseTo(0.2, 2);
    expect(block.position.z).toBeCloseTo(-0.1, 2);
    core.dispose();
  });

  it('один огромный tick (вкладка была неактивна) не роняет куб с Платформы', async () => {
    const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
    core.startSandbox();

    const id = core.placeBlock('cube', { position: { x: 0, y: 0.3, z: 0 } });
    core.tick(0.05);
    core.tick(12);

    const block = core.blocks().find((b) => b.id === id)!;
    expect(block.position.y).toBeCloseTo(0.05, 2);
    expect(Math.hypot(block.position.x, block.position.z)).toBeLessThan(0.01);
    core.dispose();
  });

  it('Платформа читается снаружи: верхняя грань на y = 0', async () => {
    const core = await createGameCore();
    const { position } = core.platform();
    expect(position.y + PLATFORM_SIZE.y / 2).toBeCloseTo(0, 6);
    core.dispose();
  });
});

describe('Ядро игры: запрет пересечений', () => {
  it('Блок, пересекающийся с уже стоящим, поставить нельзя', async () => {
    const core = await createGameCore();
    core.startSandbox();
    core.placeBlock('cube', { position: { x: 0, y: 0.052, z: 0 } });

    // Shifted by half an edge: the two cubes would overlap.
    const overlapping = { position: { x: 0.05, y: 0.052, z: 0 } };
    expect(core.canPlaceBlock('cube', overlapping)).toBe(false);
    expect(() => core.placeBlock('cube', overlapping)).toThrow();
    expect(core.blocks()).toHaveLength(1);
    core.dispose();
  });

  it('на верх осевшего Блока поставить можно, если оставлен зазор', async () => {
    const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
    core.startSandbox();
    const lower = core.placeBlock('cube', { position: { x: 0, y: 0.052, z: 0 } });
    tickSeconds(core, 2);

    // The ray hits the top face of the lower cube; the new cube's centre is half an edge + gap above it.
    const top = core.blocks().find((b) => b.id === lower)!.position.y + 0.05;
    const down = { x: 0, y: -1, z: 0 };
    const onTop = core.placement('cube', 0, 0, { origin: { x: 0.01, y: 1, z: 0 }, direction: down })!;
    expect(onTop.position.y).toBeCloseTo(top + 0.05 + PLACEMENT_GAP, 4);
    expect(core.canPlaceBlock('cube', onTop)).toBe(true);
    core.placeBlock('cube', onTop);
    expect(core.blocks()).toHaveLength(2);

    // The same clearance applies across a gap, even near the ends of two long supports.
    core.clearPlatform();
    for (const x of [-0.062, 0.062]) {
      core.placeBlock('beam', { position: { x, y: 0.052, z: 0 }, rotation: blockRotation(Math.PI / 2, 0) });
    }
    const across = core.placement('beam', 0, 0, { origin: { x: 0.005, y: 1, z: 0.08 }, direction: down })!;
    expect(across.position.x).toBeCloseTo(0.005, 5);
    expect(across.position.y).toBeCloseTo(0.154, 4);
    expect(core.canPlaceBlock('beam', across)).toBe(true);
    core.dispose();
  });
});

describe('Ядро игры: пять форм Блоков', () => {
  // Expected resting heights of the centre, from the spec sizes: cube 10 cm, beam 10 cm tall, slab 4 cm,
  // cylinder 10 cm tall, prism 10 cm tall.
  const standing = [
    ['cube', 0.05],
    ['beam', 0.05],
    ['slab', 0.02],
    ['cylinder', 0.05],
    ['prism', 0.05],
  ] as const;

  it.each(standing)('%s, поставленный стоя на Платформу, устаивает', async (shape, restY) => {
    const core = await createGameCore();
    core.startSandbox();

    const id = core.placeBlock(shape, { position: { x: 0.1, y: restY + PLACEMENT_GAP, z: -0.2 } });
    tickSeconds(core, 3);

    const block = core.blocks().find((b) => b.id === id)!;
    expect(block.shape).toBe(shape);
    expect(block.position.y).toBeCloseTo(restY, 2);
    expect(block.position.x).toBeCloseTo(0.1, 2);
    expect(block.position.z).toBeCloseTo(-0.2, 2);
    // Still upright: the rotation stays close to identity.
    expect(Math.abs(block.rotation.w)).toBeGreaterThan(0.999);
    core.dispose();
  });

  // On its side the Block's x extent becomes vertical: beam 30 cm column, slab 20 cm on edge, cylinder lying
  // (10 cm diameter), prism on its 20 cm-long axis.
  const onSide = [
    ['cube', 0.05],
    ['beam', 0.15],
    ['slab', 0.1],
    ['cylinder', 0.05],
    ['prism', 0.1],
  ] as const;

  it.each(onSide)('%s, положенный на бок и повёрнутый, устаивает', async (shape, restY) => {
    const core = await createGameCore();
    core.startSandbox();
    expect(blockHalfHeight(shape, 1)).toBeCloseTo(restY, 6);

    const rotation = blockRotation(0.6, 1);
    const id = core.placeBlock(shape, { position: { x: -0.2, y: restY + PLACEMENT_GAP, z: 0.1 }, rotation });
    tickSeconds(core, 3);

    const block = core.blocks().find((b) => b.id === id)!;
    expect(block.position.y).toBeCloseTo(restY, 2);
    expect(block.position.x).toBeCloseTo(-0.2, 2);
    expect(block.position.z).toBeCloseTo(0.1, 2);
    const r = block.rotation;
    const dot = r.x * rotation.x + r.y * rotation.y + r.z * rotation.z + r.w * rotation.w;
    expect(Math.abs(dot)).toBeGreaterThan(0.999);
    core.dispose();
  });

  it('стоя поворот вокруг вертикали не меняет высоту центра', () => {
    expect(blockHalfHeight('beam', 0)).toBeCloseTo(0.05, 6);
    // 90° yaw standing: identity tilt, quarter-turn about y.
    const q = blockRotation(Math.PI / 2, 0);
    expect(q.x).toBeCloseTo(0, 6);
    expect(q.z).toBeCloseTo(0, 6);
    expect(q.y).toBeCloseTo(Math.SQRT1_2, 6);
    expect(q.w).toBeCloseTo(Math.SQRT1_2, 6);
  });
});

describe('Ядро игры: запрет пересечений для всех форм и поворотов', () => {
  async function sandboxWith(shape: Parameters<GameCore['placeBlock']>[0], turns: number) {
    const core = await createGameCore();
    core.startSandbox();
    core.placeBlock(shape, { position: { x: 0, y: blockHalfHeight(shape, turns), z: 0 }, rotation: blockRotation(0, turns) });
    return core;
  }

  it('брус «столбиком» занимает высоту, а не длину', async () => {
    const core = await sandboxWith('beam', 1);
    // The column is 10 cm wide and 30 cm tall, centred at x = 0.
    expect(core.canPlaceBlock('cube', { position: { x: 0.12, y: 0.05, z: 0 } })).toBe(true);
    expect(core.canPlaceBlock('cube', { position: { x: 0, y: 0.25, z: 0.08 } })).toBe(false);
    core.dispose();
  });

  it('цилиндр круглый: куб у угла его габарита не пересекается', async () => {
    const core = await sandboxWith('cylinder', 0);
    // Radius 5 dm. A cube at (0.09, 0.09) has its nearest corner at (0.04, 0.04), 5.7 dm from the axis.
    expect(core.canPlaceBlock('cube', { position: { x: 0.09, y: 0.05, z: 0.09 } })).toBe(true);
    // At (0.075, 0.075) the nearest corner is 3.5 dm from the axis.
    expect(core.canPlaceBlock('cube', { position: { x: 0.075, y: 0.05, z: 0.075 } })).toBe(false);
    core.dispose();
  });

  it('призма треугольная: над её скатом есть место', async () => {
    const core = await sandboxWith('prism', 0);
    // Triangle in yz: base y = 0 for |z| <= 5 cm, apex at y = 10 cm; the slope top is y = 0.1 - 2|z|.
    // A cube spanning z 3..13 dm and y 5..15 dm clears the slope (y = 4 dm at z = 3 dm).
    expect(core.canPlaceBlock('cube', { position: { x: 0, y: 0.1, z: 0.08 } })).toBe(true);
    expect(core.canPlaceBlock('cube', { position: { x: 0, y: 0.1, z: 0.04 } })).toBe(false);
    core.dispose();
  });

  it('повёрнутый Блок проверяется с учётом поворота', async () => {
    const core = await sandboxWith('beam', 0);
    // The placed beam spans z ±5 cm. A second beam centred at z = 15 cm clears it when parallel (z 10..20 cm),
    // but yawed 90° it runs along z (0..30 cm) and hits it.
    const position = { x: 0, y: 0.05, z: 0.15 };
    expect(core.canPlaceBlock('beam', { position })).toBe(true);
    expect(core.canPlaceBlock('beam', { position, rotation: blockRotation(Math.PI / 2, 0) })).toBe(false);

    core.dispose();
  });
});

describe('Ядро игры: отмена, удаление, упавшие Блоки', () => {
  it('отмена убирает именно последний поставленный Блок, повторная — предыдущий', async () => {
    const core = await createGameCore();
    core.startSandbox();
    const first = core.placeBlock('cube', { position: { x: -0.3, y: 0.052, z: 0 } });
    const second = core.placeBlock('cube', { position: { x: 0, y: 0.052, z: 0 } });
    const third = core.placeBlock('cube', { position: { x: 0.3, y: 0.052, z: 0 } });

    expect(core.undoLastBlock()).toBe(third);
    expect(core.blocks().map((b) => b.id)).toEqual([first, second]);
    expect(core.undoLastBlock()).toBe(second);
    expect(core.blocks().map((b) => b.id)).toEqual([first]);
    core.dispose();
  });

  it('удаление нижнего Блока роняет верхние', async () => {
    const core = await createGameCore();
    core.startSandbox();
    const bottom = core.placeBlock('cube', { position: { x: 0, y: 0.052, z: 0 } });
    tickSeconds(core, 1);
    const top = core.placeBlock('cube', { position: { x: 0, y: 0.152, z: 0 } });
    // Long enough for the tower to come to rest and for Rapier to put both bodies to sleep.
    tickSeconds(core, 5);
    expect(core.blocks().find((b) => b.id === top)!.position.y).toBeCloseTo(0.15, 2);

    expect(core.removeBlock(bottom)).toBe(true);
    tickSeconds(core, 2);

    expect(core.blocks().map((b) => b.id)).toEqual([top]);
    expect(core.blocks()[0].position.y).toBeCloseTo(0.05, 2);
    core.dispose();
  });

  it('Блок, упавший с Платформы, исчезает из Ядра', async () => {
    const core = await createGameCore();
    core.startSandbox();
    const onPlatform = core.placeBlock('cube', { position: { x: 0, y: 0.052, z: 0 } });
    // Beyond the Platform's edge (half-width 80 cm): nothing below it.
    core.placeBlock('cube', { position: { x: 1.2, y: 0.052, z: 0 } });
    tickSeconds(core, 3);

    expect(core.blocks().map((b) => b.id)).toEqual([onPlatform]);
    core.dispose();
  });
});

describe('Ядро игры: Землетрясение в Песочнице', () => {
  it('трясёт Платформу по X и Z 6 секунд, затем возвращает её на место и Песочницу', async () => {
    const core = await createGameCore();
    core.startSandbox();
    const start = core.platform().position;

    core.startEarthquake('medium');
    expect(core.phase()).toBe('earthquake');

    let maxDx = 0;
    let maxDz = 0;
    let maxDy = 0;
    for (let t = 0; t < 5.9; t += STEP) {
      core.tick(STEP);
      const p = core.platform().position;
      maxDx = Math.max(maxDx, Math.abs(p.x - start.x));
      maxDz = Math.max(maxDz, Math.abs(p.z - start.z));
      maxDy = Math.max(maxDy, Math.abs(p.y - start.y));
    }
    expect(maxDx).toBeGreaterThan(0.005);
    expect(maxDz).toBeGreaterThan(0.005);
    expect(maxDy).toBe(0);
    expect(core.phase()).toBe('earthquake');

    tickSeconds(core, 0.2);
    expect(core.phase()).toBe('sandbox');
    const end = core.platform().position;
    expect(end.x).toBeCloseTo(start.x, 6);
    expect(end.z).toBeCloseTo(start.z, 6);
    core.dispose();
  });

  it('одиночный куб переживает слабое Землетрясение и остаётся на Платформе', async () => {
    const core = await createGameCore();
    core.startSandbox();
    const id = core.placeBlock('cube', { position: { x: 0.1, y: 0.052, z: 0.1 } });
    tickSeconds(core, 1);

    core.startEarthquake('weak');
    tickSeconds(core, 6);

    const block = core.blocks().find((b) => b.id === id)!;
    expect(block.position.y).toBeCloseTo(0.05, 2);
    expect(Math.abs(block.position.x)).toBeLessThan(PLATFORM_SIZE.x / 2);
    expect(Math.abs(block.position.z)).toBeLessThan(PLATFORM_SIZE.z / 2);
    // Upright: the rotation stays close to identity.
    expect(Math.abs(block.rotation.w)).toBeGreaterThan(0.99);
    core.dispose();
  });

  it('стопка из 80 кубов не проседает под собственным весом', async () => {
    const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
    core.startSandbox();
    buildColumn(core, 'cube', 80);
    // 8 m of cubes: soft contacts sank the stack by 11 cm and let its joints bend without toppling.
    expect(core.height()).toBeGreaterThan(0.995 * 80 * 0.1);
    core.dispose();
  });

  it.each(['weak', 'medium', 'strong'] as const)('на Сложности %s высокие столбы падают', async (difficulty) => {
    for (const [shape, count] of [['cube', 12], ['cube', 20], ['cylinder', 40]] as const) {
      const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
      core.startSandbox();
      buildColumn(core, shape, count);
      expect(core.height()).toBeGreaterThan(0.99 * count * 0.1);
      core.startEarthquake(difficulty);
      tickSeconds(core, 8);
      expect(core.height()).toBeLessThan(0.5 * count * 0.1);
      core.dispose();
    }
  });

  it.each([
    [0.03, true],
    [0.09, false],
  ])('наклонная стопка из 40 кубов с центром масс в %f м от оси основания стоит: %s', async (overhang, stands) => {
    const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
    core.startSandbox();
    const count = 40;
    // Shift every cube by the same step so the whole stack's centre of mass sits `overhang` metres from the base axis.
    // The base half-width is 5 cm, so past it the stack must topple.
    const step = (2 * overhang) / (count - 1);
    for (let i = 0; i < count; i++) {
      core.placeBlock('cube', { position: { x: i * step, y: 0.05 + PLACEMENT_GAP + i * (0.1 + PLACEMENT_GAP), z: 0 } });
      core.tick(2 * STEP);
    }
    tickSeconds(core, 10);
    expect(core.height() > 0.9 * count * 0.1).toBe(stands);
    core.dispose();
  });

  it('наклонённая высокая Башня из 40 вертикальных брусов не засыпает в воздухе и падает', async () => {
    const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
    core.startSandbox();
    const count = 40;
    const overhang = 0.09;
    const step = (2 * overhang) / (count - 1);
    const rotation = blockRotation(0, 1);
    for (let i = 0; i < count; i++) {
      core.placeBlock('beam', {
        position: { x: i * step, y: 0.15 + PLACEMENT_GAP + i * (0.3 + PLACEMENT_GAP), z: 0 },
        rotation,
      });
      core.tick(2 * STEP);
    }
    tickSeconds(core, 10);
    expect(core.height()).toBeLessThan(0.5 * count * 0.3);
    core.dispose();
  });

  it('Сложности заметно различаются: чем сильнее, тем ниже башня, которая устоит', { timeout: 15000 }, async () => {
    async function survives(difficulty: Difficulty, build: (core: GameCore) => void) {
      const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
      core.startSandbox();
      build(core);
      const standing = core.height();
      core.startEarthquake(difficulty);
      tickSeconds(core, 8);
      const height = core.height();
      core.dispose();
      return height > 0.9 * standing;
    }
    const column = (core: GameCore) => buildColumn(core, 'cube', 3);
    const tower = (core: GameCore) => buildBeamTower(core, 15);
    expect([await survives('weak', column), await survives('medium', column), await survives('strong', column)]).toEqual([
      true,
      true,
      false,
    ]);
    expect([await survives('weak', tower), await survives('medium', tower)]).toEqual([true, false]);
  });

  it('куб скользит по Платформе только на сильном Землетрясении', async () => {
    async function maxSlip(difficulty: Difficulty) {
      const core = await createGameCore();
      core.startSandbox();
      const id = core.placeBlock('cube', { position: { x: 0, y: 0.052, z: 0 } });
      tickSeconds(core, 1);
      core.startEarthquake(difficulty);
      let slip = 0;
      while (core.phase() === 'earthquake') {
        core.tick(STEP);
        const cube = core.blocks().find((b) => b.id === id)!.position;
        const platform = core.platform().position;
        slip = Math.max(slip, Math.hypot(cube.x - platform.x, cube.z - platform.z));
      }
      core.dispose();
      return slip;
    }
    expect(await maxSlip('weak')).toBeLessThan(0.005);
    expect(await maxSlip('medium')).toBeLessThan(0.005);
    expect(await maxSlip('strong')).toBeGreaterThan(0.01);
  });

  it('«Очистить Платформу» убирает все Блоки', async () => {
    const core = await createGameCore();
    core.startSandbox();
    core.placeBlock('cube', { position: { x: 0, y: 0.052, z: 0 } });
    core.placeBlock('cube', { position: { x: 0.3, y: 0.052, z: 0 } });
    tickSeconds(core, 0.5);

    core.clearPlatform();

    expect(core.blocks()).toEqual([]);
    tickSeconds(core, 0.5);
    core.placeBlock('cube', { position: { x: 0, y: 0.052, z: 0 } });
    expect(core.blocks()).toHaveLength(1);
    core.dispose();
  });

  it('во время Землетрясения нельзя поставить, отменить или удалить Блок, очистить Платформу или начать второе Землетрясение', async () => {
    const core = await createGameCore();
    core.startSandbox();
    core.placeBlock('cube', { position: { x: 0, y: 0.052, z: 0 } });
    core.startEarthquake('weak');
    tickSeconds(core, 1);

    expect(() => core.placeBlock('cube', { position: { x: 0.3, y: 0.052, z: 0 } })).toThrow();
    expect(() => core.clearPlatform()).toThrow();
    expect(() => core.startEarthquake('strong')).toThrow();
    expect(() => core.undoLastBlock()).toThrow();
    expect(() => core.removeBlock(core.blocks()[0].id)).toThrow();
    expect(core.blocks()).toHaveLength(1);
    expect(core.phase()).toBe('earthquake');

    tickSeconds(core, 5.5);
    expect(core.phase()).toBe('sandbox');
    core.placeBlock('cube', { position: { x: 0.3, y: 0.052, z: 0 } });
    expect(core.blocks()).toHaveLength(2);
    core.dispose();
  });

  it('Блок, упавший с Платформы во время Землетрясения, всё равно исчезает из Ядра', async () => {
    const core = await createGameCore();
    core.startSandbox();
    const onPlatform = core.placeBlock('cube', { position: { x: 0, y: 0.052, z: 0 } });
    // Beyond the Platform's edge: it falls while the quake is running.
    core.placeBlock('cube', { position: { x: 1.2, y: 0.052, z: 0 } });
    core.startEarthquake('weak');
    tickSeconds(core, 3);

    expect(core.phase()).toBe('earthquake');
    expect(core.blocks().map((b) => b.id)).toEqual([onPlatform]);
    core.dispose();
  });
});

function fromAbove(x: number, z: number) {
  return { origin: { x, y: 1, z }, direction: { x: 0, y: -1, z: 0 } };
}

it('шестая плита встаёт на наклонённую стопку без пересечения краёв', async () => {
  const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
  core.startSandbox();
  for (const [x, z] of [
    [0.0221, -0.02274], [0.01832, 0.01973], [0.02408, -0.01687],
    [-0.02723, -0.00311], [-0.02287, 0.00308], [-0.0018, 0.00427],
  ]) {
    const pose = core.placement('slab', 0, 0, fromAbove(x, z))!;
    core.placeBlock('slab', pose);
    core.tick(20 * STEP);
  }
  expect(core.blocks()).toHaveLength(6);
  expect(core.height()).toBeGreaterThan(0.22);
  expect(core.height()).toBeLessThan(0.26);
  core.dispose();
});

it('перевёрнутая призма входит между двумя скатами и образует плоский верх', async () => {
  const core = await createGameCore();
  core.startSandbox();
  for (const z of [-0.051, 0.051]) core.placeBlock('prism', { position: { x: 0, y: 0.052, z } });
  const pose = core.placement('prism', 0, 2, fromAbove(0, 0))!;
  expect(pose.position.y).toBeCloseTo(0.052, 2);
  core.placeBlock('prism', pose);
  const above = core.placement('cube', 0, 0, fromAbove(0, 0))!;
  expect(above.position.y).toBeCloseTo(0.154, 2);
  expect(core.canPlaceBlock('cube', above)).toBe(true);
  core.dispose();
});

it.each([-1, 1])('стыковка брусьев со стороны %i сохраняет смещение вдоль грани', async (side) => {
  const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
  core.startSandbox();
  core.placeBlock('beam', { position: { x: 0, y: 0.052, z: 0 } });
  const pose = core.placement('beam', 0, 0, fromAbove(side * 0.26, 0.01))!;
  expect(pose.position.x).toBeCloseTo(side * 0.302, 4);
  expect(pose.position.z).toBeCloseTo(0.01, 4);
  expect(core.canPlaceBlock('beam', pose)).toBe(true);
  const deepOverlapPose = core.placement('beam', 0, 0, fromAbove(side * 0.2, 0.01))!;
  expect(core.canPlaceBlock('beam', deepOverlapPose)).toBe(false);
  core.dispose();
});

it('стыковка на двух плитах не переносит куб на более высокого соседа', async () => {
  const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
  core.startSandbox();
  core.placeBlock('cube', { position: { x: 0, y: 0.05, z: 0 } });
  for (const y of [0.02, 0.062]) core.placeBlock('slab', { position: { x: 0.152, y, z: 0 } });
  const pose = core.placement('cube', 0, 0, fromAbove(0.08, 0))!;
  expect(pose.position.x).toBeCloseTo(0.102, 4);
  expect(pose.position.y).toBeCloseTo(0.134, 4);
  expect(core.canPlaceBlock('cube', pose)).toBe(true);
  core.dispose();
});

it.each([0, Math.PI / 4])('при движении к грани куба Призрак не краснеет (поворот %f)', async (yaw) => {
  const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
  core.startSandbox();
  core.placeBlock('cube', { position: { x: 0, y: 0.052, z: 0 } });
  for (let cm = 125; cm > 50; cm--) {
    const pose = core.placement('cube', yaw, 0, fromAbove(0, cm / 1000))!;
    expect(core.canPlaceBlock('cube', pose), `z = ${cm} см`).toBe(true);
    expect(pose.position.y).toBeCloseTo(0.052, 4);
  }
  core.dispose();
});

it.each([0, 1])('цилиндр стыкуется с боковой гранью бруса (поворот %i)', async (turns) => {
  const core = await createGameCore();
  core.startSandbox();
  core.placeBlock('beam', { position: { x: 0, y: 0.052, z: 0 } });
  // The ray hits the vertical face at (0.03, 0.05, 0.05).
  const pose = core.placement('cylinder', 0, turns, {
    origin: { x: 0.03, y: 0.8, z: 0.65 },
    direction: { x: 0, y: -1, z: -0.8 },
  });
  expect(pose).not.toBeNull();
  expect(pose!.position.x).toBeCloseTo(0.03, 3);
  expect(pose!.position.y).toBeCloseTo(0.052, 3);
  expect(pose!.position.z).toBeCloseTo(0.102, 3);
  core.placeBlock('cylinder', pose!);
  core.dispose();
});

it('на боковой грани верхнего куба центр Призрака следует за курсором по высоте', async () => {
  const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
  core.startSandbox();
  for (const y of [0.052, 0.156]) core.placeBlock('cube', { position: { x: 0, y, z: 0 } });
  for (const y of [0.15, 0.12, 0.19]) {
    const pose = core.placement('cube', 0, 0, {
      origin: { x: 0.3, y: y + 0.25, z: 0.55 },
      direction: { x: -0.6, y: -0.5, z: -1 },
    })!;
    expect(pose.position.y).toBeCloseTo(y, 4);
    expect(pose.position.z).toBeCloseTo(0.102, 4);
    expect(core.canPlaceBlock('cube', pose)).toBe(true);
  }
  core.dispose();
});

it('на боковой грани слегка наклонённого куба Призрак не пропадает', async () => {
  const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
  core.startSandbox();
  const angle = (3 * Math.PI) / 180;
  // Leaning back around X so the +z face tilts slightly upward (normal.y > 0).
  const rotation = { x: -Math.sin(angle / 2), y: 0, z: 0, w: Math.cos(angle / 2) };
  core.placeBlock('cube', { position: { x: 0, y: 0.06, z: 0 }, rotation });
  const pose = core.placement('cube', 0, 0, {
    origin: { x: 0, y: 0.08, z: 0.5 },
    direction: { x: 0, y: 0, z: -1 },
  });
  expect(pose).not.toBeNull();
  expect(core.canPlaceBlock('cube', pose!)).toBe(true);
  core.placeBlock('cube', pose!);
  expect(core.blocks()).toHaveLength(2);
  core.dispose();
});

it('в стопке из 8 кубов с микроскосом все боковые грани 3-го куба дают место под Призрак', async () => {
  const core = await createGameCore(undefined, makeRandom(3));
  core.startSandbox();
  const ids: number[] = [];
  for (let i = 0; i < 8; i++) {
    ids.push(
      core.placeBlock('cube', {
        position: { x: 0, y: 0.05 + PLACEMENT_GAP + i * (0.1 + PLACEMENT_GAP), z: 0 },
      }),
    );
    for (let frame = 0; frame < 6; frame++) core.tick(STEP);
  }
  core.placeBlock('cube', { position: { x: 0, y: 0.05 + PLACEMENT_GAP, z: 0.25 } });
  tickSeconds(core, 2);

  const block3 = core.blocks().find((b) => b.id === ids[2])!;
  const faces = [
    { name: '+z', offset: { x: 0, y: 0, z: 0.05 }, yaw: 0 },
    { name: '-z', offset: { x: 0, y: 0, z: -0.05 }, yaw: Math.PI },
    { name: '+x', offset: { x: 0.05, y: 0, z: 0 }, yaw: Math.PI / 2 },
    { name: '-x', offset: { x: -0.05, y: 0, z: 0 }, yaw: -Math.PI / 2 },
  ] as const;
  for (const face of faces) {
    const aim = {
      x: block3.position.x + face.offset.x,
      y: block3.position.y + face.offset.y,
      z: block3.position.z + face.offset.z,
    };
    const pitch = 0.6;
    const distance = 2.0;
    const horizontal = distance * Math.cos(pitch);
    const origin = {
      x: horizontal * Math.sin(face.yaw),
      y: 0.7 + distance * Math.sin(pitch),
      z: horizontal * Math.cos(face.yaw),
    };
    const dx = aim.x - origin.x;
    const dy = aim.y - origin.y;
    const dz = aim.z - origin.z;
    const len = Math.hypot(dx, dy, dz);
    const pose = core.placement('cube', 0, 0, {
      origin,
      direction: { x: dx / len, y: dy / len, z: dz / len },
    });
    expect(pose, `face ${face.name}`).not.toBeNull();
    expect(core.canPlaceBlock('cube', pose!), `face ${face.name}`).toBe(true);
  }
  core.dispose();
});

it('на внешней боковой грани куба, свисающего за край Платформы, Призрака нет', async () => {
  const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
  core.startSandbox();
  core.placeBlock('cube', { position: { x: PLATFORM_SIZE.x / 2, y: 0.052, z: 0 } });
  const pose = core.placement('cube', 0, 0, {
    origin: { x: PLATFORM_SIZE.x / 2 + 0.5, y: 0.06, z: 0 },
    direction: { x: -1, y: 0, z: 0 },
  });
  expect(pose).toBeNull();
  core.dispose();
});

const USER_THREE_COLUMN_TOWER_HASH =
  'WzMsMSwxMCxbWzAsMjI5LDQ4NCw3OTcsLTc4LDAsLTc4LDk5OTksMCw5ODksLTk1OV0sWzAsMjI0LDE0NTksODQ1LC04NCwtMSwtMTE1LDk5OTksMSwtNTA1LDkyNV0sWzAsMjA2LDI0NDIsOTAyLDUsMCwtNDAsMTAwMDAsMiwtNDIwLDIyMF0sWzAsMTkxLDM0MjgsOTQ0LC0yNSwwLDIyLDEwMDAwLDMsLTM1MSwtNTYzXSxbMCwxODQsNDQxNyw5NjksLTcxLDAsMTAsMTAwMDAsNCw1MTEsMjhdLFswLDE4OCw1NDAwLDk4OCwtMTksLTEsLTEwMiw5OTk5LDUsODk0LDY2MF0sWzAsMTg5LDYzODYsMTAwNCwyMSwxLC0xNzEsOTk5OSw2LC0yMCwtMTE5XSxbMCwxODIsNzM3NywxMDEwLC01NSwyLC0xNTEsOTk5OSw3LC0yMjYsLTgxMl0sWzAsMTcwLDgzNjEsMTAxMiwtMTYzLDIsLTg4LDk5OTgsOCwtNTUwLC00OTddLFswLDE2Nyw5MzQ1LDEwMTIsLTEzOSwxLC0zMCw5OTk5LDksLTE3OSw4MjJdLFswLDE2NiwxMDMyNiwxMDE0LDEsMCwtNDEsMTAwMDAsMTAsMzI0LDk1MV0sWzAsMTY1LDExMzA5LDEwMTIsMTksMCwtNTAsMTAwMDAsMTEsLTIxMSwtNzEyXSxbMCwxNjIsMTIyOTgsMTAwMywtMjksMSwtMTEsMTAwMDAsMTIsLTI3NSwxMjhdLFswLDE2MywxMzI4OCw5ODcsLTQ2LC0xLC0zMCwxMDAwMCwxMyw1MTgsLTM0MV0sWzAsMTcwLDE0MjY4LDk4MywtMSwtMiwtMTIzLDk5OTksMTQsNjM3LDkwNl0sWzAsMjQyLDQ5MCwxOTA1LC0zMSwyLC02MiwxMDAwMCwxNSw3NzksLTQzNF0sWzAsMjA5LDE0NzgsMTkxMSwtNzEsMSwtMTM3LDk5OTksMTYsMTUyLC0xNjBdLFswLDI0MiwyNDY4LDE5NTIsLTUzLC0xLC05OCw5OTk5LDE3LC02MzksMzExXSxbMCwxODcsMzQ0NiwyMDIyLDUyLC00LDIwLDEwMDAwLDE4LC04NDUsOTI3XSxbMCwxOTQsNDQyNCwxOTk5LDEwNCwwLDM1LDk5OTksMTksNjQ4LC0zMzJdLFswLDIxMSw1NDA1LDIwNTUsMTI1LDEsLTc4LDk5OTksMjAsNzU2LDU1NF0sWzAsMjMxLDYzODIsMjA2MiwxMjQsLTQsLTcxLDk5OTksMjEsLTg1MCwtNjE2XSxbMCwyMjMsNzM2MCwyMDc3LDIsLTEsMTksMTAwMDAsMjIsLTI2OSwtOTQyXSxbMCwxOTgsODM0NCwyMDczLC05NywtMSw3MCw5OTk5LDIzLC0zNzcsLTMyM10sWzAsMTk1LDkzMjcsMjA3MSwtMTk5LC0xLDEzNSw5OTk3LDI0LC00NDEsLTk4MV0sWzAsMTg2LDEwMzA4LDIwNzEsLTI0OCwzLDIzMyw5OTk0LDI1LC03OTMsMzQ4XSxbMCwyMDYsMTEyOTIsMjA0OSwtMjQ1LC00LDIzNSw5OTk0LDI2LDc3NiwtMzM4XSxbMCwyMTksMTIyODIsMjAyOCwtMjQwLC0xLDE3Miw5OTk2LDI3LDIsMzg5XSxbMCwxOTksMTMyNzMsMjAxMywtMTc0LDAsMTQ4LDk5OTcsMjgsMjkxLDQzNV0sWzAsMjI4LDE0MjU4LDIwMDEsLTE4MywxLDE3OSw5OTk3LDI5LC02NzksLTU1Ml0sWzAsMjU4LDQ4NiwyOTI0LC03NSwwLDYzLDEwMDAwLDMwLC03ODYsLTkzM10sWzAsMjM5LDE0NzAsMjk2NCwtMTMyLC0xLDEwMiw5OTk5LDMxLDMwMSwyMTFdLFswLDE5NiwyNDU4LDMwMzUsLTQ0LDAsODksMTAwMDAsMzIsLTE0Miw4OTZdXV0';

function rayFrom(origin: { x: number; y: number; z: number }, aim: { x: number; y: number; z: number }) {
  const dx = aim.x - origin.x;
  const dy = aim.y - origin.y;
  const dz = aim.z - origin.z;
  const len = Math.hypot(dx, dy, dz);
  return { origin, direction: { x: dx / len, y: dy / len, z: dz / len } };
}

it('крутой луч на боковую грань фиолетового куба в Башне из трёх столбов не проваливает Призрак внутрь', async () => {
  const core = await createGameCore();
  core.loadTower(decodeTower(USER_THREE_COLUMN_TOWER_HASH));
  const purple = core.blocks()[19];
  const aim = { x: purple.position.x, y: purple.position.y, z: purple.position.z + 0.05 };
  for (const origin of [
    { x: 0.02, y: 1.8, z: 1.5 },
    { x: 0.2, y: 2.0, z: 1.2 },
    { x: -0.2, y: 2.0, z: 1.2 },
  ]) {
    const pose = core.placement('cube', 0, 0, rayFrom(origin, aim));
    expect(pose, `origin ${JSON.stringify(origin)}`).not.toBeNull();
    expect(core.canPlaceBlock('cube', pose!), `origin ${JSON.stringify(origin)}`).toBe(true);
    expect(pose!.position.z, `origin ${JSON.stringify(origin)}`).toBeGreaterThan(0.29);
  }

  // Также куб под слегка нависающим #32 на передней грани #31.
  const b31 = core.blocks()[31];
  const underOverhang = core.placement(
    'cube',
    0,
    0,
    rayFrom(
      { x: b31.position.x, y: b31.position.y + 0.3, z: b31.position.z + 1.5 },
      { x: b31.position.x, y: b31.position.y, z: b31.position.z + 0.05 },
    ),
  );
  expect(underOverhang).not.toBeNull();
  expect(core.canPlaceBlock('cube', underOverhang!)).toBe(true);
  core.dispose();
});

it('крутой луч на нижнюю боковую грань двух соседних столбов не перехватывает занятую опору', async () => {
  const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
  core.startSandbox();
  for (const z of [0, 0.102]) {
    for (let i = 0; i < 3; i++) {
      core.placeBlock('cube', { position: { x: 0, y: 0.052 + i * 0.102, z } });
    }
  }
  const pitch = 1.2;
  const dist = 1.8;
  const origin = { x: dist * Math.cos(pitch), y: 0.052 + dist * Math.sin(pitch), z: 0 };
  const aim = { x: 0.05, y: 0.052, z: 0 };
  for (const shape of ['slab', 'beam'] as const) {
    const pose = core.placement(shape, Math.PI / 4, 0, rayFrom(origin, aim));
    expect(pose, shape).not.toBeNull();
    expect(core.canPlaceBlock(shape, pose!), shape).toBe(true);
    expect(pose!.position.x, shape).toBeGreaterThan(0.1);
  }
  core.dispose();
});

it('на боковой грани над нижним столбом с зазором 4 мм Призрак встаёт на нижний столб', async () => {
  const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
  core.startSandbox();
  for (let i = 0; i < 5; i++) {
    core.placeBlock('cube', { position: { x: 0, y: 0.05 + i * 0.1 + (i + 1) * 0.001, z: 0 } });
  }
  for (let i = 0; i < 2; i++) {
    core.placeBlock('cube', { position: { x: 0, y: 0.05 + i * 0.1 + (i + 1) * 0.001, z: 0.104 } });
  }
  for (const aimY of [0.21, 0.22, 0.23]) {
    const pose = core.placement(
      'cube',
      0,
      0,
      rayFrom({ x: 0, y: aimY + 0.05, z: 1.0 }, { x: 0, y: aimY, z: 0.05 }),
    );
    expect(pose, `aimY=${aimY}`).not.toBeNull();
    expect(core.canPlaceBlock('cube', pose!), `aimY=${aimY}`).toBe(true);
    expect(pose!.position.y, `aimY=${aimY}`).toBeGreaterThan(0.25);
  }
  core.dispose();
});

it('Стыковка корректно отталкивает Блок при контакте снизу с нависающим краем и стеной', async () => {
  // Нависающий верхний куб (+1,5 см по Z) и длинный брус, направленный вдоль Z.
  const overhangCore = await createGameCore(undefined, NO_BEVEL_RANDOM);
  overhangCore.startSandbox();
  overhangCore.placeBlock('cube', { position: { x: 0, y: 0.052, z: 0 } });
  overhangCore.placeBlock('cube', { position: { x: 0, y: 0.154, z: 0.015 } });
  const beamPose = overhangCore.placement(
    'beam',
    Math.PI / 2,
    0,
    rayFrom({ x: 0, y: 0.1, z: 0.8 }, { x: 0, y: 0.06, z: 0.05 }),
  );
  expect(beamPose).not.toBeNull();
  expect(overhangCore.canPlaceBlock('beam', beamPose!)).toBe(true);
  overhangCore.dispose();

  // Тонкая плита на нижнем кубе вплотную к более высокой стене.
  const wallCore = await createGameCore(undefined, NO_BEVEL_RANDOM);
  wallCore.startSandbox();
  for (const y of [0.052, 0.154, 0.256]) wallCore.placeBlock('cube', { position: { x: 0, y, z: 0 } });
  wallCore.placeBlock('cube', { position: { x: 0, y: 0.052, z: 0.102 } });
  for (const z of [0.08, 0.102]) {
    const slabPose = wallCore.placement(
      'slab',
      0,
      0,
      rayFrom({ x: 0, y: 0.9, z: 0.7 }, { x: 0, y: 0.102, z }),
    );
    expect(slabPose, `z=${z}`).not.toBeNull();
    expect(wallCore.canPlaceBlock('slab', slabPose!), `z=${z}`).toBe(true);
  }
  wallCore.dispose();
});

it('куб падает на длину ребра (10 см) примерно за 0,14 с', async () => {
  const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
  core.startSandbox();
  core.placeBlock('cube', { position: { x: 0, y: 0.15, z: 0 } });
  core.tick(0.1);
  expect(core.blocks()[0].position.y).toBeCloseTo(0.101, 2);
  core.tick(0.1);
  expect(core.blocks()[0].position.y).toBeCloseTo(0.05, 2);
  core.dispose();
});

it.each([['beam', 'cube'], ['cube', 'beam'], ['slab', 'slab']] as const)('на опоре %s звучит только установленный сверху блок %s', async (base, top) => {
  const core = await createGameCore(undefined, NO_BEVEL_RANDOM);
  core.startSandbox();
  core.placeBlock(base, core.placement(base, 0, 0, fromAbove(0, 0))!);
  core.tick(3);
  core.takeImpacts();
  core.placeBlock(top, core.placement(top, 0, 0, fromAbove(0, 0))!);
  core.tick(1);
  expect(core.takeImpacts().map((hit) => hit.shape)).toEqual([top]);
  core.dispose();
});

describe('Ядро игры: микроскос Блоков', () => {
  async function collapseHeight(shape: 'cube' | 'beam' | 'cylinder', turns: number, seed: number, maxBlocks: number) {
    const core = await createGameCore(undefined, makeRandom(seed));
    core.startSandbox();
    const blockHeight = 2 * blockHalfHeight(shape, turns);
    let collapsedAt: number | undefined;
    for (let i = 0; i < maxBlocks; i++) {
      const top = core.blocks().reduce<{ position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number; w: number } } | undefined>(
        (best, b) => (!best || b.position.y > best.position.y ? b : best),
        undefined,
      );
      let targetX = 0;
      let targetZ = 0;
      if (top) {
        const q = top.rotation;
        const local = turns % 2 ? { x: blockHeight / 2, y: 0, z: 0 } : { x: 0, y: blockHeight / 2, z: 0 };
        const ix = q.w * local.x + q.y * local.z - q.z * local.y;
        const iy = q.w * local.y + q.z * local.x - q.x * local.z;
        const iz = q.w * local.z + q.x * local.y - q.y * local.x;
        const iw = -q.x * local.x - q.y * local.y - q.z * local.z;
        targetX = top.position.x + ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y;
        targetZ = top.position.z + iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x;
      }
      const pose = core.placement(shape, 0, turns, {
        origin: { x: targetX, y: (i + 1) * blockHeight + 1, z: targetZ },
        direction: { x: 0, y: -1, z: 0 },
      });
      if (!pose || !core.canPlaceBlock(shape, pose)) {
        collapsedAt = i;
        break;
      }
      core.placeBlock(shape, pose);
      tickSeconds(core, 0.75);
      if (core.height() < 0.85 * (i + 1) * blockHeight) {
        collapsedAt = i + 1;
        break;
      }
    }
    core.dispose();
    return collapsedAt;
  }

  it('одиночный столб из вертикальных брусов со случайным микроскосом падает примерно на 10–15 брусах', async () => {
    const heights: number[] = [];
    for (const seed of [179, 316, 453, 864, 1001]) {
      const count = await collapseHeight('beam', 1, seed, 25);
      expect(count).toBeDefined();
      expect(count!).toBeLessThan(25);
      heights.push(count!);
    }
    const average = heights.reduce((a, b) => a + b, 0) / heights.length;
    expect(average).toBeGreaterThanOrEqual(10);
    expect(average).toBeLessThanOrEqual(15);
  });

  it('одиночные столбы из кубов и цилиндров со случайным микроскосом также падают сами', async () => {
    for (const shape of ['cube', 'cylinder'] as const) {
      const count = await collapseHeight(shape, 0, 453, 45);
      expect(count).toBeDefined();
      expect(count!).toBeLessThan(45);
    }
  });

  it('широкая перевязанная Башня из брусов стоит со случайным микроскосом и не даёт фантомных ударов', async () => {
    const core = await createGameCore(undefined, makeRandom(101));
    core.startSandbox();
    buildBeamTower(core, 12);
    expect(core.height()).toBeGreaterThan(0.95 * 1.2);
    core.takeImpacts();
    tickSeconds(core, 3);
    expect(core.takeImpacts()).toEqual([]);
    core.dispose();
  });

  it('все пять форм с максимальным микроскосом устойчивы по отдельности, а Стыковка не даёт ложных отказов', async () => {
    const core = await createGameCore(undefined, () => 1);
    core.startSandbox();
    for (const [index, shape] of (['cube', 'beam', 'slab', 'cylinder', 'prism'] as const).entries()) {
      for (const turns of [0, 1]) {
        core.clearPlatform();
        const half = blockHalfHeight(shape, turns);
        const rotation = blockRotation(turns ? 0.6 : 0, turns);
        const id = core.placeBlock(shape, { position: { x: 0, y: half + PLACEMENT_GAP, z: 0 }, rotation });
        tickSeconds(core, 2);
        const block = core.blocks().find((b) => b.id === id)!;
        expect(block.bevel).toEqual([1, 1]);
        expect(block.position.y).toBeCloseTo(half, 2);
        expect(Math.hypot(block.position.x, block.position.z)).toBeLessThan(0.01);
        const r = block.rotation;
        const dot = r.x * rotation.x + r.y * rotation.y + r.z * rotation.z + r.w * rotation.w;
        expect(Math.abs(dot)).toBeGreaterThan(0.999);
      }
      // Side docking and top stacking on a beveled block never falsely fail canPlaceBlock.
      core.clearPlatform();
      const base = core.placement(shape, 0, 0, fromAbove(0, 0))!;
      core.placeBlock(shape, base);
      tickSeconds(core, 0.5);
      const onTop = core.placement(shape, 0, 0, fromAbove(0, 0))!;
      expect(core.canPlaceBlock(shape, onTop), `top of ${shape} #${index}`).toBe(true);
      const beside = core.placement('cube', 0, 0, fromAbove(0.14, 0))!;
      expect(core.canPlaceBlock('cube', beside), `beside ${shape}`).toBe(true);
    }
    core.dispose();
  });

  it('три Сложности сохраняют различие при случайном микроскосе', { timeout: 15000 }, async () => {
    async function survives(difficulty: Difficulty, build: (core: GameCore) => void) {
      const core = await createGameCore(undefined, makeRandom(202));
      core.startSandbox();
      build(core);
      const standing = core.height();
      core.startEarthquake(difficulty);
      tickSeconds(core, 8);
      const height = core.height();
      core.dispose();
      return height > 0.9 * standing;
    }
    const column = (core: GameCore) => buildColumn(core, 'cube', 3);
    const tower = (core: GameCore) => buildBeamTower(core, 15);
    expect([await survives('weak', column), await survives('medium', column), await survives('strong', column)]).toEqual([
      true,
      true,
      false,
    ]);
    expect([await survives('weak', tower), await survives('medium', tower)]).toEqual([true, false]);
  });
});

describe('Призрак над скошенным Блоком', () => {
  it('не краснеет над краем цилиндра на боку при любом микроскосе', async () => {
    const refused: string[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const core = await createGameCore(undefined, makeRandom(seed));
      core.startSandbox();
      const base = core.placement('cylinder', 0, 1, fromAbove(0, 0))!;
      core.placeBlock('cylinder', base);
      core.tick(20 * STEP);
      for (const shape of ['cube', 'beam'] as const) {
        for (let z = -0.07; z <= 0.07; z += 0.0005) {
          const pose = core.placement(shape, 0, 0, fromAbove(0.01, z));
          if (pose && !core.canPlaceBlock(shape, pose)) refused.push(`${seed}:${shape}:${z.toFixed(4)}`);
        }
      }
      core.dispose();
    }
    expect(refused).toEqual([]);
  });
});
