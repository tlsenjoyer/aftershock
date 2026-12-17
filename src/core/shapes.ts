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

/**
 * Two normalized bevel parameters in [-1, 1] tilting support faces inward within a constant linear tolerance.
 */
export type Bevel = readonly [number, number];

export const ZERO_BEVEL: Bevel = [0, 0];
/** Integer quantization scale for Bevel parameters (shared by generation and tower-link encoding). */
export const BEVEL_SCALE = 1000;
const CYLINDER_SEGMENTS = 24;

/** Total wedge thickness drop across a support face in world units (3.2 mm => up to 1.6 mm per face). */
const BEVEL_TOLERANCE = 0.0032;
/**
 * Micro-recess (0.5 mm) on all but every fourth cylinder rim vertex (20 of 24) so both end caps are exact 4-corner quads:
 * avoids Rapier/Parry's n-gon manifold reduction instability while preserving the 24-gon side for smooth rolling.
 */
const CYLINDER_CAP_RECESS = 0.0005;

/**
 * Builds convex-hull vertices `[x, y, z, ...]` for a Block of `shape` with face micro-bevel `bevel`.
 * Every vertex stays strictly inside the nominal bounding shape.
 */
export function blockVertices(shape: BlockShape, bevel: Bevel = ZERO_BEVEL): Float32Array {
  const { kind, size } = BLOCK_SHAPES[shape];
  const [u, v] = bevel;
  const { x: sx, y: sy, z: sz } = size;
  const ax = (u * BEVEL_TOLERANCE) / (2 * sx);
  const az = (v * BEVEL_TOLERANCE) / (2 * sz);
  const out: number[] = [];

  if (kind === 'cylinder') {
    const r = sx / 2;
    const cy = r * Math.hypot(ax, az);
    for (const ny of [-1, 1]) {
      for (let i = 0; i < CYLINDER_SEGMENTS; i++) {
        const theta = ((i + 0.5) * 2 * Math.PI) / CYLINDER_SEGMENTS;
        const px = r * Math.cos(theta);
        const pz = r * Math.sin(theta);
        const recess = i % (CYLINDER_SEGMENTS / 4) === 2 ? 0 : CYLINDER_CAP_RECESS;
        const py = ny * (sy / 2 - cy - recess - ax * px - az * pz);
        out.push(px, py, pz);
      }
    }
    return new Float32Array(out);
  }

  // Each support face tilts by a slope (`ax`/`az` on the horizontal faces, `by`/`bz` on the x-facing ones). A corner
  // is pulled inwards by the margin that keeps the tilted faces inside the nominal envelope, which makes its
  // x and y depend on each other; `corner` solves that 2x2 system for a corner at depth `pz` along z.
  const marginY = (Math.abs(ax) * sx + Math.abs(az) * sz) / 2;
  const by = (u * BEVEL_TOLERANCE) / (2 * sy);
  const bz = (v * BEVEL_TOLERANCE) / (2 * sz);
  const marginX = (Math.abs(by) * sy + Math.abs(bz) * sz) / 2;
  const corner = (sideX: number, sideY: number, pz: number) => {
    const ry = sy / 2 - marginY - az * pz;
    const rx = sx / 2 - marginX - bz * pz;
    const det = 1 - sideX * sideY * ax * by;
    out.push(
      (sideX * rx - sideX * sideY * by * ry) / det,
      (sideY * ry - sideX * sideY * ax * rx) / det,
      pz,
    );
  };

  if (kind === 'box') {
    for (const sideX of [-1, 1]) {
      for (const sideY of [-1, 1]) {
        for (const sideZ of [-1, 1]) corner(sideX, sideY, (sideZ * sz) / 2);
      }
    }
    return new Float32Array(out);
  }

  for (const sideX of [-1, 1]) {
    corner(sideX, -1, -sz / 2);
    corner(sideX, -1, sz / 2);
    corner(sideX, 1, 0);
  }
  return new Float32Array(out);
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
