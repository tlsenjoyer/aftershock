/**
 * The 3D scene: the Platform and Blocks as meshes, synced from the Core every frame.
 * It is a read-only view of the Core and owns no game state.
 */
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import {
  prismVertices,
  BLOCK_SHAPES,
  PLATFORM_SIZE,
  type BlockId,
  type BlockShape,
  type GameCore,
  type Pose,
} from '../core/game-core';

/** Pastel palette. */
export const PALETTE = {
  background: 0xf6efe6,
  platform: 0xc9b8a6,
  blocks: [0xf4a6a6, 0xa6d8f4, 0xb8e6b0, 0xf9dc9a, 0xcdb6f0],
  /** Emissive tint on the Block under the cursor while Shift is held (about to be removed). */
  removeHighlight: 0xe02020,
} as const;

export class GameScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly scene = new THREE.Scene();
  readonly platformMesh: THREE.Mesh;
  private readonly blockMeshes = new Map<BlockId, THREE.Mesh>();
  private readonly geometries = new Map<BlockShape, THREE.BufferGeometry>();
  private highlighted: BlockId | undefined;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    this.scene.background = new THREE.Color(PALETTE.background);

    // Pose is owned by CameraController.
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 50);

    // Warm, soft light: a sky/ground hemisphere fill plus a warm key light with soft shadows.
    this.scene.add(new THREE.HemisphereLight(0xfff4e0, 0xd8c8b8, 1.2));
    const sun = new THREE.DirectionalLight(0xffe2bf, 2.2);
    sun.position.set(1.5, 3, 1);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 6;
    sun.shadow.bias = -0.0005;
    const s = sun.shadow.camera;
    s.left = s.bottom = -1.5;
    s.right = s.top = 1.5;
    s.near = 0.5;
    s.far = 8;
    this.scene.add(sun);

    this.platformMesh = new THREE.Mesh(
      new THREE.BoxGeometry(PLATFORM_SIZE.x, PLATFORM_SIZE.y, PLATFORM_SIZE.z),
      new THREE.MeshStandardMaterial({ color: PALETTE.platform, roughness: 0.9, flatShading: true }),
    );
    this.platformMesh.receiveShadow = true;
    this.platformMesh.castShadow = true;
    this.scene.add(this.platformMesh);

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  /** Copies the Platform and Block poses from the Core onto the meshes. */
  sync(core: GameCore) {
    applyPose(this.platformMesh, core.platform());

    const seen = new Set<BlockId>();
    for (const block of core.blocks()) {
      seen.add(block.id);
      let mesh = this.blockMeshes.get(block.id);
      if (!mesh) {
        mesh = this.createBlockMesh(block.shape, block.id);
        this.blockMeshes.set(block.id, mesh);
        this.scene.add(mesh);
      }
      applyPose(mesh, block);
    }
    for (const [id, mesh] of this.blockMeshes) {
      if (!seen.has(id)) {
        this.scene.remove(mesh);
        (mesh.material as THREE.Material).dispose();
        this.blockMeshes.delete(id);
      }
    }
  }

  /** The id of the nearest Block hit by the ray, if any. */
  blockAt(raycaster: THREE.Raycaster): BlockId | undefined {
    const hit = raycaster.intersectObjects([...this.blockMeshes.values()], false)[0];
    if (!hit) return undefined;
    for (const [id, mesh] of this.blockMeshes) if (mesh === hit.object) return id;
    return undefined;
  }

  /** Tints one Block red (the one about to be removed), or clears the tint with `undefined`. */
  setRemoveHighlight(id: BlockId | undefined) {
    if (id === this.highlighted) return;
    this.tint(this.highlighted, 0x000000);
    this.highlighted = id;
    this.tint(id, PALETTE.removeHighlight);
  }

  private tint(id: BlockId | undefined, emissive: number) {
    const mesh = id === undefined ? undefined : this.blockMeshes.get(id);
    if (mesh) (mesh.material as THREE.MeshStandardMaterial).emissive.setHex(emissive);
  }

  /**
   * Draws a frame. `shake` is a camera jitter amplitude in metres (0 for none). The jitter is applied
   * only for this frame and then undone, so it never fights whatever else moves the camera.
   */
  render(shake = 0) {
    if (shake > 0) {
      const offset = new THREE.Vector3(
        (Math.random() * 2 - 1) * shake,
        (Math.random() * 2 - 1) * shake * 0.5,
        (Math.random() * 2 - 1) * shake,
      );
      this.camera.position.add(offset);
      this.renderer.render(this.scene, this.camera);
      this.camera.position.sub(offset);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  /** Meshes a new Block can stand on: the Platform and every Block. */
  placementSurfaces(): THREE.Object3D[] {
    return [this.platformMesh, ...this.blockMeshes.values()];
  }

  geometryFor(shape: BlockShape) {
    const cached = this.geometries.get(shape);
    if (cached) return cached;
    const { size, kind } = BLOCK_SHAPES[shape];
    const vertices = kind === 'prism' ? prismVertices(size) : [];
    const geometry =
      kind === 'cylinder'
        ? new THREE.CylinderGeometry(size.x / 2, size.x / 2, size.y, 24)
        : kind === 'prism'
          ? new ConvexGeometry(Array.from({ length: 6 }, (_, i) => new THREE.Vector3().fromArray(vertices, i * 3)))
          : new THREE.BoxGeometry(size.x, size.y, size.z);
    this.geometries.set(shape, geometry);
    return geometry;
  }

  private createBlockMesh(shape: BlockShape, id: BlockId): THREE.Mesh {
    const geometry = this.geometryFor(shape);
    const color = PALETTE.blocks[(id - 1) % PALETTE.blocks.length];
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ color, roughness: 0.75, flatShading: true }),
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

function applyPose(object: THREE.Object3D, { position, rotation }: Pose) {
  object.position.set(position.x, position.y, position.z);
  object.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
}
