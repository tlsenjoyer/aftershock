/** Block shapes and their fixed sizes in metres. Later tickets add the other four shapes from the spec here. */
export const BLOCK_SHAPES = {
  cube: { size: { x: 0.1, y: 0.1, z: 0.1 } },
} as const;

export type BlockShape = keyof typeof BLOCK_SHAPES;

/** Platform dimensions in metres. Its top face is at y = 0. */
export const PLATFORM_SIZE = { x: 1.6, y: 0.12, z: 1.6 } as const;
