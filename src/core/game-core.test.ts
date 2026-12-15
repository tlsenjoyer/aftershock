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

const STEP = 1 / 60;

function tickSeconds(core: GameCore, seconds: number) {
  for (let t = 0; t < seconds; t += STEP) core.tick(STEP);
}

describe('Ядро игры: Песочница', () => {
  it('куб, поставленный на Платформу, через несколько секунд остаётся на ней', async () => {
    const core = await createGameCore();
    core.startSandbox();

    const id = core.placeBlock('cube', { position: { x: 0.2, y: 0.06, z: -0.1 } });
    tickSeconds(core, 3);

    const block = core.blocks().find((b) => b.id === id)!;
    // Cube edge is 1 m and the Platform top face is y = 0, so a resting cube's centre is at 0.5 m.
    expect(block.position.y).toBeCloseTo(0.05, 2);
    expect(block.position.x).toBeCloseTo(0.2, 2);
    expect(block.position.z).toBeCloseTo(-0.1, 2);
    core.dispose();
  });

  it('один огромный tick (вкладка была неактивна) не роняет куб с Платформы', async () => {
    const core = await createGameCore();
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
    const core = await createGameCore();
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
  // Expected resting heights of the centre, from the spec sizes: cube 1 m, beam 1 m tall, slab 0.4 m,
  // cylinder 1 m tall, prism 1 m tall.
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

  // On its side the Block's x extent becomes vertical: beam 3 m column, slab 2 m on edge, cylinder lying
  // (1 m diameter), prism on its 2 m-long axis.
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
    // The column is 1 m wide and 3 m tall, centred at x = 0.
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
    // Triangle in yz: base y = 0 for |z| <= 5 dm, apex at y = 1 m; in metres the slope top is y = 1 - 2|z|.
    // A cube spanning z 3..13 dm and y 5..15 dm clears the slope (y = 4 dm at z = 3 dm).
    expect(core.canPlaceBlock('cube', { position: { x: 0, y: 0.1, z: 0.08 } })).toBe(true);
    expect(core.canPlaceBlock('cube', { position: { x: 0, y: 0.1, z: 0.04 } })).toBe(false);
    core.dispose();
  });

  it('повёрнутый Блок проверяется с учётом поворота', async () => {
    const core = await sandboxWith('beam', 0);
    // The placed beam spans z ±5 dm. A second beam centred at z = 15 dm clears it when parallel (z 1..2 m),
    // but yawed 90° it runs along z (0..3 m) and hits it.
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
    // Beyond the Platform's edge (half-width 8 m): nothing below it.
    core.placeBlock('cube', { position: { x: 1.2, y: 0.052, z: 0 } });
    tickSeconds(core, 3);

    expect(core.blocks().map((b) => b.id)).toEqual([onPlatform]);
    core.dispose();
  });
});

describe('Ядро игры: Землетрясение в Песочнице', () => {
  it('трясёт Платформу по X и Z 5 секунд, затем возвращает её на место и Песочницу', async () => {
    const core = await createGameCore();
    core.startSandbox();
    const start = core.platform().position;

    core.startEarthquake('medium');
    expect(core.phase()).toBe('earthquake');

    let maxDx = 0;
    let maxDz = 0;
    let maxDy = 0;
    for (let t = 0; t < 4.9; t += STEP) {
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

  it('Сложности заметно различаются: чем сильнее, тем дальше куб скользит по Платформе', async () => {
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
    const weak = await maxSlip('weak');
    const medium = await maxSlip('medium');
    const strong = await maxSlip('strong');
    expect(weak).toBeLessThan(0.005);
    expect(medium).toBeGreaterThan(0.01);
    expect(strong).toBeGreaterThan(medium * 2);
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

    tickSeconds(core, 4.5);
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
  const core = await createGameCore();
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
  const core = await createGameCore();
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
  const core = await createGameCore();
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
  const core = await createGameCore();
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
  const core = await createGameCore();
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

it('куб падает на длину ребра (1 м) примерно за 0,45 с', async () => {
  const core = await createGameCore();
  core.startSandbox();
  core.placeBlock('cube', { position: { x: 0, y: 0.15, z: 0 } });
  core.tick(0.3);
  expect(core.blocks()[0].position.y).toBeCloseTo(0.105, 2);
  core.tick(0.2);
  expect(core.blocks()[0].position.y).toBeCloseTo(0.05, 2);
  core.dispose();
});

it.each([['beam', 'cube'], ['cube', 'beam'], ['slab', 'slab']] as const)('на опоре %s звучит только установленный сверху блок %s', async (base, top) => {
  const core = await createGameCore();
  core.startSandbox();
  core.placeBlock(base, core.placement(base, 0, 0, fromAbove(0, 0))!);
  core.tick(3);
  core.takeImpacts();
  core.placeBlock(top, core.placement(top, 0, 0, fromAbove(0, 0))!);
  core.tick(1);
  expect(core.takeImpacts().map((hit) => hit.shape)).toEqual([top]);
  core.dispose();
});
