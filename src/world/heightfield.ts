/**
 * CPU side of the terrain. The core mesh is built here once and shared: terrain.ts uploads these
 * vertices and diagonals, lines.ts drapes pistes on them, and sight lines are tested against them.
 * So "hidden" in the labels always means hidden in the picture.
 */
import type { TerrainMeta } from './frame';
import type { DecodedHeights } from './png16';
import type { Vec3 } from './types';

export const MESH_N = 256;
const CELLS = MESH_N - 1;
/** A landmark sits on the ground: the last metres before it never count as an obstacle. */
export const SIGHT_STOP_M = 90;

interface Grid {
  n: number;
  h: Float32Array;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/** Texel centres are registered at (i + 0.5) / N. */
function bilinear(g: Grid, x: number, z: number): number {
  const top = g.n - 1;
  const u = Math.min(Math.max(((x - g.minX) / (g.maxX - g.minX)) * g.n - 0.5, 0), top);
  const v = Math.min(Math.max(((z - g.minZ) / (g.maxZ - g.minZ)) * g.n - 0.5, 0), top);
  const c = Math.min(Math.floor(u), top - 1);
  const r = Math.min(Math.floor(v), top - 1);
  const f = u - c;
  const i = r * g.n + c;
  const a = g.h[i]! + (g.h[i + 1]! - g.h[i]!) * f;
  const b = g.h[i + g.n]! + (g.h[i + g.n + 1]! - g.h[i + g.n]!) * f;
  return a + (b - a) * (v - r);
}

export type Point2 = readonly [x: number, z: number];

export class Heightfield {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  /** 256 x 256 vertices, x y z, row 0 = north. Peaks are moved onto their nearest vertex. */
  readonly positions = new Float32Array(MESH_N * MESH_N * 3);
  /** (x - minX) / (maxX - minX), following the moved vertices. */
  readonly uvs = new Float32Array(MESH_N * MESH_N * 2);
  /** Per quad: 1 = split along p00-p11, 0 = along p10-p01. Always the shorter one in plan. */
  readonly diagonals = new Uint8Array(CELLS * CELLS);
  /** Vertex index of every entry of meta.peaks. */
  readonly peakVertices: number[] = [];

  private readonly core: Grid;
  private readonly outer: Grid;
  private readonly dx: number;
  private readonly dz: number;
  private readonly tri = new Int32Array(6);
  private readonly hit = { ia: 0, ib: 0, ic: 0, u: 0, v: 0, w: 0 };
  private readonly cuts: number[] = [];

  constructor(meta: TerrainMeta, core: DecodedHeights, outer: DecodedHeights) {
    const c = meta.core;
    const o = meta.outer;
    if (core.width !== c.size || core.height !== c.size) throw new Error(`core height map is ${core.width} x ${core.height}, expected ${c.size}`);
    if (outer.width !== o.size || outer.height !== o.size) throw new Error(`outer height map is ${outer.width} x ${outer.height}, expected ${o.size}`);
    this.core = { n: c.size, h: core.heights, minX: c.coreMinX, maxX: c.coreMaxX, minZ: c.coreMinZ, maxZ: c.coreMaxZ };
    this.outer = { n: o.size, h: outer.heights, minX: o.outerMinX, maxX: o.outerMaxX, minZ: o.outerMinZ, maxZ: o.outerMaxZ };
    this.minX = c.coreMinX;
    this.maxX = c.coreMaxX;
    this.minZ = c.coreMinZ;
    this.maxZ = c.coreMaxZ;
    this.dx = (this.maxX - this.minX) / CELLS;
    this.dz = (this.maxZ - this.minZ) / CELLS;

    for (let j = 0; j < MESH_N; j++) {
      for (let i = 0; i < MESH_N; i++) {
        const x = this.minX + i * this.dx;
        const z = this.minZ + j * this.dz;
        this.setVertex(j * MESH_N + i, x, this.sampleCore(x, z), z);
      }
    }
    for (const p of meta.peaks) {
      const i = Math.round((p.x - this.minX) / this.dx);
      const j = Math.round((p.z - this.minZ) / this.dz);
      if (i < 1 || j < 1 || i > CELLS - 1 || j > CELLS - 1) throw new Error(`peak ${p.name} lies on the rim of the core`);
      const k = j * MESH_N + i;
      if (this.peakVertices.includes(k)) throw new Error(`peak ${p.name} shares a mesh vertex with another peak`);
      this.setVertex(k, p.x, p.y, p.z);
      this.peakVertices.push(k);
    }
    for (let j = 0; j < CELLS; j++) {
      for (let i = 0; i < CELLS; i++) {
        const k = j * MESH_N + i;
        this.diagonals[j * CELLS + i] = this.dist2(k, k + MESH_N + 1) <= this.dist2(k + 1, k + MESH_N) ? 1 : 0;
      }
    }
  }

  private setVertex(k: number, x: number, y: number, z: number) {
    this.positions[k * 3] = x;
    this.positions[k * 3 + 1] = y;
    this.positions[k * 3 + 2] = z;
    this.uvs[k * 2] = (x - this.minX) / (this.maxX - this.minX);
    this.uvs[k * 2 + 1] = (z - this.minZ) / (this.maxZ - this.minZ);
  }

  private dist2(a: number, b: number): number {
    const x = this.positions[a * 3]! - this.positions[b * 3]!;
    const z = this.positions[a * 3 + 2]! - this.positions[b * 3 + 2]!;
    return x * x + z * z;
  }

  /** Two triangles of quad (i, j), wound to face up. The only place that knows about diagonals. */
  quadTriangles(i: number, j: number, out: Int32Array | Uint32Array | number[], at = 0): void {
    const p00 = j * MESH_N + i;
    const p10 = p00 + 1;
    const p01 = p00 + MESH_N;
    const p11 = p01 + 1;
    const main = this.diagonals[j * CELLS + i] === 1;
    out[at] = p00;
    out[at + 1] = p01;
    out[at + 2] = main ? p11 : p10;
    out[at + 3] = main ? p00 : p10;
    out[at + 4] = main ? p11 : p01;
    out[at + 5] = main ? p10 : p11;
  }

  buildIndex(): Uint32Array<ArrayBuffer> {
    const index = new Uint32Array(CELLS * CELLS * 6);
    for (let j = 0, at = 0; j < CELLS; j++) for (let i = 0; i < CELLS; i++, at += 6) this.quadTriangles(i, j, index, at);
    return index;
  }

  inCore(x: number, z: number): boolean {
    return x >= this.minX && x <= this.maxX && z >= this.minZ && z <= this.maxZ;
  }

  sampleCore(x: number, z: number): number {
    return bilinear(this.core, x, z);
  }

  sampleOuter(x: number, z: number): number {
    return bilinear(this.outer, x, z);
  }

  /** Finds the rendered triangle under (x, z). Vertices move at most half a cell, so 3 x 3 quads suffice. */
  private locate(x: number, z: number) {
    const p = this.positions;
    const ci = Math.min(Math.max(Math.floor((x - this.minX) / this.dx), 0), CELLS - 1);
    const cj = Math.min(Math.max(Math.floor((z - this.minZ) / this.dz), 0), CELLS - 1);
    let best = -Infinity;
    for (let k = 0; k < 9 && best < 0; k++) {
      // The quad itself (number 4 of the 3 x 3 block) first, then its neighbours.
      const m = k === 0 ? 4 : k <= 4 ? k - 1 : k;
      const i = ci + (m % 3) - 1;
      const j = cj + Math.floor(m / 3) - 1;
      if (i < 0 || j < 0 || i >= CELLS || j >= CELLS) continue;
      this.quadTriangles(i, j, this.tri);
      for (let t = 0; t < 6; t += 3) {
        const a = this.tri[t]!;
        const b = this.tri[t + 1]!;
        const c = this.tri[t + 2]!;
        const ax = p[a * 3]!, az = p[a * 3 + 2]!;
        const bx = p[b * 3]! - ax, bz = p[b * 3 + 2]! - az;
        const cx = p[c * 3]! - ax, cz = p[c * 3 + 2]! - az;
        const det = bx * cz - bz * cx;
        const v = ((x - ax) * cz - (z - az) * cx) / det;
        const w = (bx * (z - az) - bz * (x - ax)) / det;
        const u = 1 - v - w;
        const inside = Math.min(u, v, w);
        if (inside > best) {
          best = inside;
          this.hit.ia = a;
          this.hit.ib = b;
          this.hit.ic = c;
          this.hit.u = u;
          this.hit.v = v;
          this.hit.w = w;
          if (inside >= 0) return this.hit;
        }
      }
    }
    return this.hit;
  }

  /** Elevation of the rendered mesh, on the same triangles as the GPU. Outside the core: the outer map. */
  sampleMeshHeight(x: number, z: number): number {
    if (!this.inCore(x, z)) return this.sampleOuter(x, z);
    const h = this.locate(x, z);
    const p = this.positions;
    return p[h.ia * 3 + 1]! * h.u + p[h.ib * 3 + 1]! * h.v + p[h.ic * 3 + 1]! * h.w;
  }

  /** Unit normal of the rendered triangle under (x, z). */
  meshNormal(x: number, z: number): [number, number, number] {
    if (!this.inCore(x, z)) return [0, 1, 0];
    const { ia, ib, ic } = this.locate(x, z);
    const p = this.positions;
    const ux = p[ib * 3]! - p[ia * 3]!, uy = p[ib * 3 + 1]! - p[ia * 3 + 1]!, uz = p[ib * 3 + 2]! - p[ia * 3 + 2]!;
    const vx = p[ic * 3]! - p[ia * 3]!, vy = p[ic * 3 + 1]! - p[ia * 3 + 1]!, vz = p[ic * 3 + 2]! - p[ia * 3 + 2]!;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const n = Math.hypot(nx, ny, nz);
    return [nx / n, ny / n, nz / n];
  }

  /** Sorted parameters in (0, 1) at which the plan segment crosses mesh edges. Keep segments short (< 1 cell). */
  private crossings(ax: number, az: number, bx: number, bz: number): number[] {
    const cuts = this.cuts;
    cuts.length = 0;
    const p = this.positions;
    const ex = bx - ax, ez = bz - az;
    const i0 = Math.max(Math.floor((Math.min(ax, bx) - this.minX) / this.dx) - 1, 0);
    const i1 = Math.min(Math.floor((Math.max(ax, bx) - this.minX) / this.dx) + 1, CELLS - 1);
    const j0 = Math.max(Math.floor((Math.min(az, bz) - this.minZ) / this.dz) - 1, 0);
    const j1 = Math.min(Math.floor((Math.max(az, bz) - this.minZ) / this.dz) + 1, CELLS - 1);
    const test = (u: number, v: number) => {
      const ux = p[u * 3]!, uz = p[u * 3 + 2]!;
      const fx = p[v * 3]! - ux, fz = p[v * 3 + 2]! - uz;
      const det = ex * fz - ez * fx;
      if (det === 0) return;
      const t = ((ux - ax) * fz - (uz - az) * fx) / det;
      if (t <= 0 || t >= 1) return;
      const s = ((ux - ax) * ez - (uz - az) * ex) / det;
      if (s >= -1e-9 && s <= 1 + 1e-9) cuts.push(t);
    };
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * MESH_N + i;
        test(k, k + 1);
        test(k, k + MESH_N);
        if (this.diagonals[j * CELLS + i] === 1) test(k, k + MESH_N + 1);
        else test(k + 1, k + MESH_N);
      }
    }
    return cuts.sort((a, b) => a - b);
  }

  /**
   * Resample to at most `step` metres and add a vertex wherever the line crosses a mesh edge.
   * Each resulting piece lies in one triangle's plane, so it can neither sink nor float.
   */
  splitPolylineOnMeshGrid(pts: readonly Point2[], step = 10): Vec3[] {
    const out: Vec3[] = [];
    const push = (x: number, z: number) => {
      const last = out[out.length - 1];
      if (last && Math.hypot(last.x - x, last.z - z) < 0.01) return;
      out.push({ x, y: this.sampleMeshHeight(x, z), z });
    };
    for (let s = 0; s + 1 < pts.length; s++) {
      const [ax, az] = pts[s]!;
      const [bx, bz] = pts[s + 1]!;
      const n = Math.max(Math.ceil(Math.hypot(bx - ax, bz - az) / step), 1);
      for (let k = 0; k < n; k++) {
        const x0 = ax + ((bx - ax) * k) / n, z0 = az + ((bz - az) * k) / n;
        const x1 = ax + ((bx - ax) * (k + 1)) / n, z1 = az + ((bz - az) * (k + 1)) / n;
        push(x0, z0);
        for (const t of this.crossings(x0, z0, x1, z1)) push(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t);
      }
    }
    const end = pts[pts.length - 1];
    if (end) push(end[0], end[1]);
    return out;
  }

  /**
   * Lowest elevation at the target that the eye can see over everything before it.
   * The mesh is straight between its edges, so testing the edge crossings is exact, not sampled.
   */
  private clearance(eye: Vec3, x: number, z: number, stopM: number): number {
    const dx = x - eye.x, dz = z - eye.z;
    const d = Math.hypot(dx, dz);
    const end = d - stopM;
    if (end <= 0) return -Infinity;
    const chunk = 40;
    let slope = -Infinity;
    const probe = (px: number, pz: number, t: number) => {
      if (t > 1) slope = Math.max(slope, (this.sampleMeshHeight(px, pz) - eye.y) / t);
    };
    for (let t0 = 0; t0 < end; t0 += chunk) {
      const t1 = Math.min(t0 + chunk, end);
      const ax = eye.x + (dx * t0) / d, az = eye.z + (dz * t0) / d;
      const bx = eye.x + (dx * t1) / d, bz = eye.z + (dz * t1) / d;
      if (this.inCore(ax, az) && this.inCore(bx, bz)) {
        for (const k of this.crossings(ax, az, bx, bz)) probe(ax + (bx - ax) * k, az + (bz - az) * k, t0 + (t1 - t0) * k);
      }
      probe(bx, bz, t1);
    }
    return eye.y + slope * d;
  }

  /** True when nothing on the rendered terrain stands between the eye and the target. */
  checkSightline(eye: Vec3, target: Vec3, stopM = SIGHT_STOP_M): boolean {
    return target.y >= this.clearance(eye, target.x, target.z, stopM);
  }

  /** Elevation straight above the target where it just clears the ridge. The target's own when visible. */
  findRidgeClearY(eye: Vec3, target: Vec3, stopM = SIGHT_STOP_M): number {
    return Math.max(target.y, this.clearance(eye, target.x, target.z, stopM));
  }
}
