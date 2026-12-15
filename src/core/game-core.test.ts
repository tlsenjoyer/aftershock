import { describe, expect, it } from 'vitest';
import { createGameCore, PLATFORM_SIZE, type GameCore } from './game-core';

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
