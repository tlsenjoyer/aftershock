import { expect, it } from 'vitest';
import { createGameCore, blockRotation } from './game-core';
import { encodeTower, decodeTower } from './tower';

const position = { x: 0, y: 0.052, z: 0 };

it('locks editing at 30 seconds and scores after six seconds plus two', async () => {
  const game = await createGameCore();
  game.startRound('weak');
  expect(game.roundRemaining()).toBe(38);
  game.placeBlock('cube', { position });
  game.undoLastBlock();
  game.removeBlock(game.placeBlock('cube', { position }));
  expect(game.blocks()).toHaveLength(0);
  const id = game.placeBlock('cube', { position });
  game.tick(30);
  expect(game.phase()).toBe('earthquake');
  expect(game.phaseRemaining()).toBe(6);
  expect(() => game.undoLastBlock()).toThrow();
  game.tick(6);
  expect(game.phase()).toBe('measuring');
  expect(() => game.removeBlock(id)).toThrow();
  game.tick(2);
  expect(game.phase()).toBe('result');
  expect(game.result()).toBe(10);
  expect(() => game.placeBlock('cube', { position })).toThrow();
  game.dispose();
});

it('shares the pre-quake tower and compares a challenge on the same difficulty', async () => {
  const game = await createGameCore();
  game.startRound('weak');
  game.removeBlock(game.placeBlock('cube', { position }));
  game.placeBlock('beam', { position: { ...position, y: 0.152 }, rotation: blockRotation(0, 1) });
  game.tick(1);
  game.shake();
  expect(game.roundRemaining()).toBe(8);
  game.tick(8);
  const tower = decodeTower(encodeTower(game.tower()));
  expect(tower.score).toBe(30);
  expect(tower.blocks[0].position.y).toBeCloseTo(0.15);
  game.loadTower(tower);
  expect(game.blocks()[0]).toMatchObject({ shape: 'beam', colorIndex: 1 });
  expect(game.blocks()[0].rotation.z).toBeCloseTo(Math.SQRT1_2);
  game.shake();
  game.tick(6);
  expect(game.phase()).toBe('view');
  game.startRound('strong');
  game.startChallenge(tower);
  expect(game.difficulty()).toBe('weak');
  game.placeBlock('cube', { position: { ...position, x: 2 } });
  game.shake();
  game.tick(8);
  expect(game.result()).toBe(0);
  expect(game.opponent()).toBe(30);
  game.dispose();
});

it('persists only improvements per difficulty', async () => {
  const storage = new Map<string, string>();
  const game = await createGameCore(storage);
  for (const difficulty of ['weak', 'weak', 'medium'] as const) {
    game.startRound(difficulty);
    if (difficulty === 'weak' && !game.record('weak')) game.placeBlock('cube', { position });
    game.tick(38);
    expect(game.newRecord()).toBe(difficulty === 'weak' && game.result() === 10);
  }
  game.dispose();
  const next = await createGameCore(storage);
  expect(next.record('weak')).toBe(10);
  expect(next.record('medium')).toBe(0);
  next.dispose();
});

it('rejects broken, unsupported and malformed links', () => {
  expect(() => decodeTower('!')).toThrow(/Ссылка/);
  const valid = encodeTower({ difficulty: 'weak', score: 10, blocks: [] });
  expect(decodeTower(valid).score).toBe(10);
  for (const data of ['[3,0,10,[]]', '[2,0,10,[[0,0,0,0,0,0,0,10000,-1]]]', '[1,0,10,[[0]]]', '[1,0,10,[[0,0,0,0,0,0,0,0]]]']) {
    expect(() => decodeTower(btoa(data).replace(/=+$/, ''))).toThrow(/Ссылка/);
  }
});

it('reports stronger impacts from a greater height', async () => {
  const game = await createGameCore();
  function drop(y: number) {
    game.startSandbox();
    game.placeBlock('cube', { position: { ...position, y } });
    game.tick(2);
    return Math.max(0, ...game.takeImpacts().map((hit) => hit.strength));
  }
  const low = drop(0.1);
  expect(low).toBeGreaterThan(0);
  expect(drop(1)).toBeGreaterThan(low);
  game.tick(1);
  expect(game.takeImpacts()).toEqual([]);
  game.dispose();
});

it('keeps the original block order as colors when replaying a v1 tower link', async () => {
  const link = btoa('[1,0,20,[[0,0,500,0,0,0,0,10000],[0,0,1500,0,0,0,0,10000]]]').replace(/=+$/, '');
  const game = await createGameCore();
  const tower = decodeTower(link);
  for (let replay = 0; replay < 2; replay++) {
    game.loadTower(tower);
    game.shake();
    expect(game.blocks().map((block) => block.colorIndex)).toEqual([0, 1]);
    game.tick(10);
  }
  game.dispose();
});

it('reports one wooden impact with the shape even for a gentle placement', async () => {
  const game = await createGameCore();
  game.startSandbox();
  game.placeBlock('beam', { position });
  game.tick(1);
  const hits = game.takeImpacts();
  expect(hits).toHaveLength(1);
  expect(hits[0].shape).toBe('beam');
  expect(hits[0].strength).toBeGreaterThan(0);
  game.dispose();
});

it('reports the landing of a toppling beam even while its end touches the platform', async () => {
  const game = await createGameCore();
  game.startRound('strong');
  game.placeBlock('beam', { position: { ...position, y: 0.152 }, rotation: blockRotation(0, 1) });
  game.tick(2.5);
  game.takeImpacts();
  game.shake();
  game.tick(8);
  expect(game.result()).toBe(10);
  expect(game.takeImpacts().some((hit) => hit.shape === 'beam' && hit.strength > 10)).toBe(true);
  game.dispose();
});

it('does not turn a sleeping tower’s weight into a hit when the platform wakes it', async () => {
  const game = await createGameCore();
  game.startRound('weak');
  for (let i = 0; i < 8; i++) game.placeBlock('cube', { position: { ...position, y: 0.052 + i * 0.103 } });
  game.tick(10);
  game.takeImpacts();
  game.shake();
  game.tick(1 / 60);
  expect(game.takeImpacts()).toEqual([]);
  game.dispose();
});

it('does not emit phantom impacts when a slightly tilted cube rocks flat on the platform', async () => {
  const game = await createGameCore();
  game.startSandbox();
  const angle = (3 * Math.PI) / 180;
  game.placeBlock('cube', {
    position: { ...position, y: 0.053 },
    rotation: { x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) },
  });
  game.tick(1);
  expect(game.takeImpacts()).toEqual([]);
  game.dispose();
});

it('limits background time to the quake and any remaining measurement', async () => {
  const game = await createGameCore();
  game.startRound('weak');
  expect(game.backgroundRemaining()).toBe(0);
  game.shake();
  expect(game.backgroundRemaining()).toBe(8);
  game.tick(7);
  expect(game.backgroundRemaining()).toBe(1);
  game.tick(1);
  expect(game.backgroundRemaining()).toBe(0);
  game.startSandbox();
  game.startEarthquake('strong');
  expect(game.backgroundRemaining()).toBe(6);
  game.tick(6);
  expect(game.backgroundRemaining()).toBe(0);
  game.dispose();
});
