/** Ground, far ranges, sky and houses: four draw calls, all with baked light. */
import * as THREE from 'three';
import { FWD, RIGHT, type Frame, type Look, type TerrainMeta } from './frame';
import { MESH_N, type Heightfield } from './heightfield';
import { chaletShader, coreShader, hexLinear, outerShader, skyShader, type Shader } from './shaders';

export type UniformBag = Record<string, THREE.IUniform>;

const OUTER_N = 128;
const OVERLAP_M = 700;
const SINK_M = 60;
const SKIRT_M = 40;

export interface TerrainTextures {
  normal: THREE.Texture;
  maps: THREE.Texture;
  outerShade: THREE.Texture;
}

/**
 * The browser must hand over the bytes as they are: no premultiplied alpha, no colour management.
 * The bitmaps are kept, because a restored WebGL context uploads them again.
 */
async function loadTexture(blob: Blob, colorSpace: THREE.ColorSpace): Promise<THREE.Texture> {
  const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new THREE.Texture(bitmap);
  t.flipY = false;
  t.premultiplyAlpha = false;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.colorSpace = colorSpace;
  t.needsUpdate = true;
  return t;
}

export async function loadTerrainTextures(blobs: { normal: Blob; maps: Blob; outerShade: Blob }): Promise<TerrainTextures> {
  const [normal, maps, outerShade] = await Promise.all([
    loadTexture(blobs.normal, THREE.NoColorSpace),
    loadTexture(blobs.maps, THREE.NoColorSpace),
    loadTexture(blobs.outerShade, THREE.SRGBColorSpace)
  ]);
  return { normal, maps, outerShade };
}

/** Uniforms every material shares by reference: one write per frame reaches all of them. */
export function sharedUniforms(frame: Frame, textures: TerrainTextures) {
  const { core, outer, look } = frame.meta;
  return {
    uRes: { value: new THREE.Vector2(1, 1) },
    uCss: { value: new THREE.Vector2(1, 1) },
    uDpr: { value: 1 },
    uCrop: { value: new THREE.Vector4(0, 0, 1, 1) },
    uHome: { value: new THREE.Vector2(frame.home.x, frame.home.z) },
    uVeilTop: { value: look.veil.top },
    uVeilFull: { value: look.veil.full },
    uVeilY: { value: 0 },
    uLift: { value: 0 },
    uVP: { value: new THREE.Matrix4() },
    uDepth: { value: new THREE.Vector2() },
    uNormal: { value: textures.normal },
    uMaps: { value: textures.maps },
    uOuterShade: { value: textures.outerShade },
    uCoreRect: { value: new THREE.Vector4(core.coreMinX, core.coreMinZ, core.coreMaxX, core.coreMaxZ) },
    uOuterRect: { value: new THREE.Vector4(outer.outerMinX, outer.outerMinZ, outer.outerMaxX - outer.outerMinX, outer.outerMaxZ - outer.outerMinZ) }
  } satisfies UniformBag;
}

function material(shader: Shader, uniforms: UniformBag, extra: THREE.ShaderMaterialParameters = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ ...shader, glslVersion: THREE.GLSL3, uniforms, toneMapped: false, ...extra });
}

function still(mesh: THREE.Mesh, name: string, order: number): THREE.Mesh {
  mesh.name = name;
  mesh.renderOrder = order;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** 256 x 256 vertices from the heightfield, plus a skirt that hangs 40 m from the rim. */
export function coreGeometry(field: Heightfield): THREE.BufferGeometry {
  const n = MESH_N;
  const rim: number[] = [];
  for (let i = 0; i < n - 1; i++) rim.push(i);
  for (let j = 0; j < n - 1; j++) rim.push(j * n + n - 1);
  for (let i = n - 1; i > 0; i--) rim.push((n - 1) * n + i);
  for (let j = n - 1; j > 0; j--) rim.push(j * n);

  const inner = n * n;
  const position = new Float32Array((inner + rim.length) * 3);
  const uv = new Float32Array((inner + rim.length) * 2);
  position.set(field.positions);
  uv.set(field.uvs);
  const top = field.buildIndex();
  // Vertex 65,535 is WebGL2's primitive restart value in 16 bits, hence 32.
  const index = new Uint32Array(top.length + rim.length * 6);
  index.set(top);
  rim.forEach((v, k) => {
    const low = inner + k;
    position.set([field.positions[v * 3]!, field.positions[v * 3 + 1]! - SKIRT_M, field.positions[v * 3 + 2]!], low * 3);
    uv.set([field.uvs[v * 2]!, field.uvs[v * 2 + 1]!], low * 2);
    const w = rim[(k + 1) % rim.length]!;
    const lowNext = inner + ((k + 1) % rim.length);
    index.set([v, w, low, w, lowNext, low], top.length + k * 6);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

/** The ranges around, with a hole for the core. The overlap is pushed under the core so the two never flicker. */
export function outerGeometry(meta: TerrainMeta, field: Heightfield): THREE.BufferGeometry {
  const { outerMinX: x0, outerMaxX: x1, outerMinZ: z0, outerMaxZ: z1 } = meta.outer;
  const n = OUTER_N;
  const position = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const depth = new Float32Array(n * n);
  for (let j = 0, k = 0; j < n; j++) {
    for (let i = 0; i < n; i++, k++) {
      const u = i / (n - 1);
      const v = j / (n - 1);
      const x = x0 + u * (x1 - x0);
      const z = z0 + v * (z1 - z0);
      const d = Math.min(x - field.minX, field.maxX - x, z - field.minZ, field.maxZ - z);
      depth[k] = d;
      const t = Math.min(Math.max(d / OVERLAP_M, 0), 1);
      let y = field.sampleOuter(x, z);
      if (d > 0) {
        // 640 m triangles cut across valleys: 60 m alone would let a ridge poke through the core.
        y = Math.min(y, lowestAround(field, x, z, (x1 - x0) / (n - 1))) - SINK_M * t * t * (3 - 2 * t);
      }
      position.set([x, y, z], k * 3);
      uv.set([u, v], k * 2);
    }
  }
  const index: number[] = [];
  const add = (a: number, b: number, c: number) => {
    if (Math.min(depth[a]!, depth[b]!, depth[c]!) <= OVERLAP_M) index.push(a, b, c);
  };
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const k = j * n + i;
      add(k, k + n, k + 1);
      add(k + 1, k + n, k + n + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));
  return g;
}

function lowestAround(field: Heightfield, x: number, z: number, reach: number): number {
  let low = Infinity;
  for (let j = -4; j <= 4; j++) {
    for (let i = -4; i <= 4; i++) {
      const px = x + (i / 4) * reach;
      const pz = z + (j / 4) * reach;
      if (field.inCore(px, pz)) low = Math.min(low, field.sampleCore(px, pz));
    }
  }
  return low;
}

function skyGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  return g;
}

// --- houses (03 section 1.6). Illustrative blocks, not surveyed buildings. ---
/** Offset (into the picture, right), width, depth, wall height, roof height in metres, yaw in degrees. */
type Block = readonly [a: number, r: number, wide: number, deep: number, wall: number, roof: number, yaw: number];
const UCPA_BLOCKS: readonly Block[] = [
  [36, -38, 26, 30, 11, 8, -8], [40, 34, 26, 30, 11, 8, -14], [0, -4, 36, 44, 14, 11, -10], [-32, 44, 26, 28, 10, 8, -6]
];
const VILLAGE_BLOCKS: readonly Block[] = [
  [46, -42, 20, 26, 9, 6, -8], [52, 10, 21, 26, 10, 6, -13], [6, 48, 19, 24, 8, 6, -6], [0, -12, 24, 30, 11, 7, -10], [-36, 20, 19, 24, 8, 6, -12]
];
export const VILLAGES = ['arc-1800-mille8', 'arc-1950', 'arc-2000-bowl', 'plan-peisey'] as const;

/** One vertex of the unit house: x and z in half sizes, overhangs, (base, wall, roof, eave) heights, snow. */
type Corner = readonly [x: number, z: number, lipX: number, lipZ: number, rise: readonly [number, number, number, number], snow: number];
const BASE = [1, 0, 0, 0] as const;
const WALL = [0, 1, 0, 0] as const;
const RIDGE = [0, 1, 1, 0] as const;
const EAVE = [0, 1, 0, 1] as const;

function houseGeometry(): THREE.InstancedBufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const lip: number[] = [];
  const rise: number[] = [];
  const snow: number[] = [];
  const face = (part: number, side: number, corners: readonly Corner[]) => {
    for (let k = 1; k + 1 < corners.length; k++) {
      for (const c of [corners[0]!, corners[k]!, corners[k + 1]!]) {
        position.push(c[0], part, c[1]);
        normal.push(side, 1, 0);
        lip.push(c[2], c[3]);
        rise.push(...c[4]);
        snow.push(c[5]);
      }
    }
  };
  const gable = (z: number): Corner[] => [[-1, z, 0, 0, BASE, 0], [1, z, 0, 0, BASE, 0], [1, z, 0, 0, WALL, 0], [0, z, 0, 0, RIDGE, 0], [-1, z, 0, 0, WALL, 0]];
  const wall = (s: number): Corner[] => [[s, -1, 0, 0, BASE, 0], [s, 1, 0, 0, BASE, 0], [s, 1, 0, 0, WALL, 0], [s, -1, 0, 0, WALL, 0]];
  const roof = (s: number): Corner[] => [[0, -1, 0, -1, RIDGE, 1], [0, 1, 0, 0, RIDGE, 1], [s, 1, s, 0, EAVE, 1], [s, -1, s, -1, EAVE, 1]];
  // The thickness of the snow at the gable: what makes a roof read at ten pixels.
  const edge = (s: number): Corner[] => [[0, -1, 0, -1, RIDGE, 1], [s, -1, s, -1, EAVE, 1], [s, -1, s, -1, EAVE, 0], [0, -1, 0, -1, RIDGE, 0]];
  face(0, 0, gable(-1));
  for (const s of [-1, 1]) {
    face(1, s, wall(s));
    face(2, s, roof(s));
    face(3, s, edge(s));
  }
  for (const s of [-1, 1]) {
    face(4, 0, gable(s));
    face(4, s, wall(s));
    face(4, s, roof(s));
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('aLip', new THREE.Float32BufferAttribute(lip, 2));
  g.setAttribute('aRise', new THREE.Float32BufferAttribute(rise, 4));
  g.setAttribute('aSnow', new THREE.Float32BufferAttribute(snow, 1));
  return g;
}

function chalets(frame: Frame, field: Heightfield, look: Look, uniforms: UniformBag): THREE.InstancedMesh {
  const { hubs, ucpaDoor } = frame.meta;
  const plan: { x: number; z: number; block: Block; wall: string }[] = [];
  const settle = (x: number, z: number, blocks: readonly Block[], wall: string) => {
    for (const block of blocks) {
      plan.push({ x: x + block[0] * FWD.x + block[1] * RIGHT.x, z: z + block[0] * FWD.z + block[1] * RIGHT.z, block, wall });
    }
  };
  // Ochre appears once in the whole picture: home.
  settle(ucpaDoor.x, ucpaDoor.z, UCPA_BLOCKS, look.palette.ochre);
  for (const id of VILLAGES) {
    const hub = hubs.find((h) => h.id === id);
    if (!hub) throw new Error(`terrain-meta.json: hub ${id} is missing`);
    settle(hub.x, hub.z, VILLAGE_BLOCKS, look.palette.rockSun);
  }

  const shape = new Float32Array(plan.length * 4);
  const ground = new Float32Array(plan.length * 4);
  const geometry = houseGeometry();
  const mesh = new THREE.InstancedMesh(geometry, material(chaletShader(look), uniforms, { side: THREE.DoubleSide }), plan.length);
  const matrix = new THREE.Matrix4();
  plan.forEach(({ x, z, block, wall }, i) => {
    const [, , wide, deep, high, roof, yaw] = block;
    const c = Math.cos((yaw * Math.PI) / 180);
    const s = Math.sin((yaw * Math.PI) / 180);
    const across = { x: RIGHT.x * c + FWD.x * s, z: RIGHT.z * c + FWD.z * s };
    const along = { x: FWD.x * c - RIGHT.x * s, z: FWD.z * c - RIGHT.z * s };
    const y = field.sampleMeshHeight(x, z);
    let foot = y;
    for (const u of [-1, 1]) for (const v of [-1, 1]) {
      foot = Math.min(foot, field.sampleMeshHeight(x + (across.x * u * wide + along.x * v * deep) / 2, z + (across.z * u * wide + along.z * v * deep) / 2));
    }
    matrix.set(across.x, 0, along.x, x, 0, 1, 0, y, across.z, 0, along.z, z, 0, 0, 0, 1);
    mesh.setMatrixAt(i, matrix);
    const [r, g, b] = hexLinear(wall);
    mesh.setColorAt(i, new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace));
    shape.set([wide, deep, high, roof], i * 4);
    ground.set([...field.meshNormal(x, z), y - foot + 0.5], i * 4);
  });
  geometry.setAttribute('iShape', new THREE.InstancedBufferAttribute(shape, 4));
  geometry.setAttribute('iGround', new THREE.InstancedBufferAttribute(ground, 4));
  return mesh;
}

export interface Terrain {
  group: THREE.Group;
  dispose(): void;
}

export function buildTerrain(frame: Frame, field: Heightfield, uniforms: UniformBag): Terrain {
  const look = frame.meta.look;
  const meshes = [
    still(new THREE.Mesh(coreGeometry(field), material(coreShader(look), uniforms, { side: THREE.DoubleSide })), 'core massif', 0),
    still(chalets(frame, field, look, uniforms), 'houses', 1),
    still(new THREE.Mesh(outerGeometry(frame.meta, field), material(outerShader(look), uniforms, { side: THREE.DoubleSide })), 'outer ranges', 2),
    // Drawn last among the opaque, on the far plane: only uncovered pixels are shaded.
    still(new THREE.Mesh(skyGeometry(), material(skyShader(look), uniforms, { depthWrite: false, depthTest: true })), 'sky', 3)
  ];
  const group = new THREE.Group();
  group.add(...meshes);
  return {
    group,
    dispose() {
      for (const m of meshes) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
        if (m instanceof THREE.InstancedMesh) m.dispose();
      }
    }
  };
}
