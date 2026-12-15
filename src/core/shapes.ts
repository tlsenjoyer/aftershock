/**
 * Block shapes and their fixed sizes in world units. `size` is always the bounding box of the standing Block, centred on
 * the Block's origin, so `size.y / 2` is the half height of a standing Block.
 * - `box`: a cuboid filling `size`.
 * - `cylinder`: its axis is vertical (y); the diameter is `size.x` (= `size.z`).
 * - `prism`: a triangular prism lying along x; the triangle (base `size.z`, height `size.y`) is in the yz plane,
 *   flat side down, apex up.
 */
export const BLOCK_SHAPES = {
  cube: { kind: 'box', size: { x: 0.1, y: 0.1, z: 0.1 } },
  beam: { kind: 'box', size: { x: 0.3, y: 0.1, z: 0.1 } },
  slab: { kind: 'box', size: { x: 0.2, y: 0.04, z: 0.2 } },
  cylinder: { kind: 'cylinder', size: { x: 0.1, y: 0.1, z: 0.1 } },
  prism: { kind: 'prism', size: { x: 0.2, y: 0.1, z: 0.1 } },
} as const;

export type BlockShape = keyof typeof BLOCK_SHAPES;

/** All shapes in panel order. */
export const BLOCK_SHAPE_NAMES = Object.keys(BLOCK_SHAPES) as BlockShape[];

/** Platform dimensions in world units. Its top face is at y = 0. */
export const PLATFORM_SIZE = { x: 1.6, y: 0.12, z: 1.6 } as const;

type Size = { readonly x: number; readonly y: number; readonly z: number };

/** The six corners of a prism of `size`: two triangles at x = ±size.x/2, flattened as [x, y, z, x, y, z, ...]. */
export function prismVertices({ x, y, z }: Size): number[] {
  const out: number[] = [];
  for (const px of [-x / 2, x / 2]) out.push(px, -y / 2, -z / 2, px, -y / 2, z / 2, px, y / 2, 0);
  return out;
}

/** Tip around z in quarter turns, then yaw around the vertical in radians. */
export function blockRotation(yaw: number, turns: number) {
  const sy = Math.sin(yaw / 2);
  const cy = Math.cos(yaw / 2);
  const st = Math.sin(turns * Math.PI / 4);
  const ct = Math.cos(turns * Math.PI / 4);
  return { x: sy * st, y: sy * ct, z: cy * st, w: cy * ct };
}

export function blockHalfHeight(shape: BlockShape, turns: number): number {
  const { size } = BLOCK_SHAPES[shape];
  return (turns % 2 ? size.x : size.y) / 2;
}
