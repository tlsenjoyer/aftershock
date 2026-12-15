import { BLOCK_SHAPE_NAMES, type BlockShape } from './shapes';
import { DIFFICULTIES, type Difficulty } from './earthquake';
import type { Pose } from './game-core';

export interface Tower {
  difficulty: Difficulty;
  score: number;
  blocks: (Pose & { shape: BlockShape; colorIndex: number })[];
}

const levels = Object.keys(DIFFICULTIES) as Difficulty[];
const scale = 10000;

export function encodeTower(tower: Tower) {
  const rows = tower.blocks.map(({ shape, colorIndex, position: p, rotation: q }) => [
    BLOCK_SHAPE_NAMES.indexOf(shape),
    ...[p.x, p.y, p.z, q.x, q.y, q.z, q.w].map((v) => Math.round(v * scale)),
    colorIndex,
  ]);
  return btoa(JSON.stringify([2, levels.indexOf(tower.difficulty), tower.score, rows]))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

export function decodeTower(hash: string): Tower {
  const invalid = new Error('Ссылка на башню повреждена или устарела.');
  if (hash.length > 64000 || !/^[\w-]+$/.test(hash)) throw invalid;
  let data;
  try {
    data = JSON.parse(atob(hash.replaceAll('-', '+').replaceAll('_', '/')));
  } catch {
    throw invalid;
  }
  if (!Array.isArray(data) || data.length !== 4) throw invalid;
  const [version, level, score, rows] = data;
  if (
    (version !== 1 && version !== 2) ||
    !Number.isInteger(level) ||
    !levels[level] ||
    !Number.isSafeInteger(score) ||
    score < 0 ||
    !Array.isArray(rows) ||
    rows.length > 512
  )
    throw invalid;
  const blocks = rows.map((row, index) => {
    if (!Array.isArray(row) || row.length !== (version === 1 ? 8 : 9) || !row.every(Number.isSafeInteger)) throw invalid;
    const colorIndex = version === 1 ? index : row[8];
    if (colorIndex < 0) throw invalid;
    const shape = BLOCK_SHAPE_NAMES[row[0]];
    const [x, y, z, a, b, c, d] = row.slice(1, 8).map((v) => v / scale);
    const length = Math.hypot(a, b, c, d);
    if (!shape || Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > 100 || Math.abs(length - 1) > 0.001) throw invalid;
    return { shape, colorIndex, position: { x, y, z }, rotation: { x: a / length, y: b / length, z: c / length, w: d / length } };
  });
  return { difficulty: levels[level], score, blocks };
}
