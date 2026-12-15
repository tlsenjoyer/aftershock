import { describe, expect, it } from 'vitest';
import { createGameCore, PLACEMENT_GAP, PLATFORM_SIZE, type GameCore } from './game-core';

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
