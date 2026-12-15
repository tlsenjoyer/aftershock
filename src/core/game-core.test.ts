import { describe, expect, it } from 'vitest';
import { createGameCore, PLACEMENT_GAP, PLATFORM_SIZE, type Difficulty, type GameCore } from './game-core';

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
    // Cube edge is 10 cm and the Platform top face is y = 0, so a resting cube's centre is at 5 cm.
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
    const onTop = { position: { x: 0.01, y: top + 0.05 + PLACEMENT_GAP, z: 0 } };
    expect(core.canPlaceBlock('cube', onTop)).toBe(true);
    core.placeBlock('cube', onTop);
    expect(core.blocks()).toHaveLength(2);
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
    // Beyond the Platform's edge (half-width 0.8 m): nothing below it.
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
