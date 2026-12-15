/**
 * Призрак: a translucent preview of the Block under the cursor. A pure render layer: whether the Block fits is
 * decided by the Core (`canPlaceBlock`), and the Ghost only shows that answer by turning red.
 */
import * as THREE from 'three';
import { BLOCK_SHAPES, type BlockShape, type Pose } from '../core/game-core';

const GHOST_COLOR = 0xffffff;
const GHOST_BLOCKED_COLOR = 0xe05a5a;
const GHOST_OPACITY = 0.45;

export class Ghost {
  private readonly mesh: THREE.Mesh;
  private readonly material = new THREE.MeshStandardMaterial({
    color: GHOST_COLOR,
    transparent: true,
    opacity: GHOST_OPACITY,
    depthWrite: false,
    roughness: 0.8,
  });

  constructor(scene: THREE.Scene, shape: BlockShape) {
    this.mesh = new THREE.Mesh(geometryFor(shape), this.material);
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Shows the Ghost at `pose`, red when the Core says the Block cannot be placed there. */
  show(pose: Pose, placeable: boolean) {
    this.mesh.position.set(pose.position.x, pose.position.y, pose.position.z);
    this.mesh.quaternion.set(pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w);
    this.material.color.setHex(placeable ? GHOST_COLOR : GHOST_BLOCKED_COLOR);
    this.mesh.visible = true;
  }

  hide() {
    this.mesh.visible = false;
  }
}

function geometryFor(shape: BlockShape): THREE.BufferGeometry {
  const { x, y, z } = BLOCK_SHAPES[shape].size;
  return new THREE.BoxGeometry(x, y, z);
}
