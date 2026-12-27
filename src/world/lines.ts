/** Pistes, cables, stations and the walk home: three draw calls, four while squad B has a band. */
import * as THREE from 'three';
import type { Frame } from './frame';
import type { Heightfield } from './heightfield';
import { screenArc, type LineSet } from './lineGeometry';
import { projectPoint, type View } from './rig';
import { isActive, type SceneState } from './sceneAdapter';
import { GRADE_CODE, lineShader, pointShader } from './shaders';
import type { UniformBag } from './terrain';
import { PisteVisualState as S, type Vec3 } from './types';

const WALK_DOT_PX = 8;

const attribute = (geometry: THREE.InstancedBufferGeometry, name: string, array: Float32Array | Uint8Array, size: number) => {
  const a = new THREE.InstancedBufferAttribute(array, size);
  a.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute(name, a);
  return a;
};

function quad(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.instanceCount = 0;
  return g;
}

/** Later paints over earlier: traces, reachable pistes, their lifts, the route. */
function layer(state: number, lift: boolean): number {
  if (isActive(state)) return lift ? 4 : 3;
  if (state === S.SAFE_REACHABLE) return lift ? 2 : 1;
  return 0;
}

interface Dot {
  at: Vec3;
  kind: 0 | 1;
  order: number;
  pale: number;
}

export class LineLayer {
  readonly group = new THREE.Group();
  readonly uniforms = { uMeetup: { value: 0 }, uReveal: { value: 1 } };
  private readonly geometry = quad();
  /** Squad B alone. Sent through the full buffer, its few hundred pieces would cost 64,500 triangles. */
  private hollow = quad();
  private readonly points = quad();
  private readonly materials: THREE.ShaderMaterial[];
  private readonly attrs: Record<'p0' | 'p1' | 'normal' | 'arc' | 'order' | 'meta', THREE.InstancedBufferAttribute>;
  private readonly pointAt: THREE.InstancedBufferAttribute;
  private readonly pointNormal: THREE.InstancedBufferAttribute;
  private readonly pointKind: THREE.InstancedBufferAttribute;
  private readonly meshes: { borders: THREE.Mesh; cores: THREE.Mesh; hollows: THREE.Mesh; points: THREE.Mesh };
  private arc: Float32Array;
  private arcView: View;
  private state: SceneState | null = null;
  /** Edges in the instance buffer, in paint order. */
  private drawn: number[] = [];

  constructor(
    private readonly frame: Frame,
    private readonly field: Heightfield,
    private readonly set: LineSet,
    shared: UniformBag,
    /** The accepted front-core picture: dashes are measured in it until the camera settles elsewhere. */
    canonical: View,
    edges: SceneState['edges']
  ) {
    this.arcView = canonical;
    this.arc = screenArc(set, edges, canonical);
    const n = Math.max(set.count, 1);
    const g = this.geometry;
    this.attrs = {
      p0: attribute(g, 'iP0', new Float32Array(n * 3), 3),
      p1: attribute(g, 'iP1', new Float32Array(n * 3), 3),
      normal: attribute(g, 'iNormal', new Float32Array(n * 3), 3),
      arc: attribute(g, 'iArc', new Float32Array(n * 2), 2),
      order: attribute(g, 'iOrder', new Float32Array(n * 2), 2),
      meta: attribute(g, 'iMeta', new Uint8Array(n * 4), 4)
    };
    const room = 1024;
    this.pointAt = attribute(this.points, 'iAt', new Float32Array(room * 3), 3);
    this.pointNormal = attribute(this.points, 'iNormal', new Float32Array(room * 3), 3);
    this.pointKind = attribute(this.points, 'iKind', new Float32Array(room * 3), 3);

    const look = frame.meta.look;
    const make = (shader: ReturnType<typeof lineShader>, extra: UniformBag) =>
      new THREE.ShaderMaterial({
        ...shader, glslVersion: THREE.GLSL3, uniforms: { ...shared, ...this.uniforms, ...extra },
        transparent: true, depthTest: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide
      });
    const line = lineShader(look);
    this.materials = [make(line, { uPass: { value: 0 } }), make(line, { uPass: { value: 1 } }), make(line, { uPass: { value: 2 } }), make(pointShader(look), {})];
    const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, order: number, name: string) => {
      const m = new THREE.Mesh(geometry, material);
      m.name = name;
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.renderOrder = order;
      m.visible = false;
      this.group.add(m);
      return m;
    };
    this.meshes = {
      borders: mesh(g, this.materials[0]!, 10, 'line borders'),
      cores: mesh(g, this.materials[1]!, 11, 'line cores'),
      hollows: mesh(this.hollow, this.materials[2]!, 12, 'squad B hollow'),
      points: mesh(this.points, this.materials[3]!, 13, 'stations and walk')
    };
  }

  get segmentCount(): number {
    return this.geometry.instanceCount;
  }

  /** Rebuild the instance buffer from nothing. Hidden edges are not in it at all. */
  setState(state: SceneState): void {
    this.state = state;
    this.uniforms.uMeetup.value = state.style === 'meetup' ? 1 : 0;
    const { edges, states } = state;
    this.drawn = [];
    for (let i = 0; i < edges.length; i++) if (states[i] !== S.HIDDEN) this.drawn.push(i);
    this.drawn.sort((a, b) => layer(states[a]!, edges[a]!.kind === 'lift') - layer(states[b]!, edges[b]!.kind === 'lift') || a - b);

    const { start } = this.set;
    const { p0, p1, normal, order, meta } = this.attrs;
    let at = 0;
    for (const i of this.drawn) {
      const from = start[i]!;
      const n = start[i + 1]! - from;
      p0.array.set(this.set.p0.subarray(from * 3, (from + n) * 3), at * 3);
      p1.array.set(this.set.p1.subarray(from * 3, (from + n) * 3), at * 3);
      normal.array.set(this.set.normal.subarray(from * 3, (from + n) * 3), at * 3);
      const e = edges[i]!;
      const code = e.kind === 'lift' ? GRADE_CODE.lift : e.grade === 'natur' || e.grade === 'unknown' || !e.grade ? GRADE_CODE.black : GRADE_CODE[e.grade];
      const o0 = state.order[i * 2]!;
      const o1 = state.order[i * 2 + 1]!;
      for (let k = 0; k < n; k++) {
        meta.array.set([states[i]!, code, state.pale[i]!, 0], (at + k) * 4);
        order.array.set([o0 + ((o1 - o0) * k) / n, o0 + ((o1 - o0) * (k + 1)) / n], (at + k) * 2);
      }
      at += n;
    }
    for (const a of [p0, p1, normal, order, meta]) a.needsUpdate = true;
    this.geometry.instanceCount = at;
    this.meshes.borders.visible = at > 0;
    this.meshes.cores.visible = this.drawn.some((i) => states[i]! <= S.SAFE_REACHABLE);
    this.writeArc();
    this.writeHollow();
    this.writePoints();
  }

  /** Measure dashes again in the settled picture. Never called while the camera moves, so they do not crawl. */
  settle(view: View): void {
    const v = this.arcView;
    if (v.x === view.x && v.y === view.y && v.z === view.z && v.width === view.width && v.height === view.height) return;
    this.arcView = view;
    if (!this.state) return;
    this.arc = screenArc(this.set, this.state.edges, view);
    this.writeArc();
    this.writeHollow();
    this.writePoints();
  }

  private writeArc(): void {
    let at = 0;
    for (const i of this.drawn) {
      const part = this.arc.subarray(this.set.start[i]! * 2, this.set.start[i + 1]! * 2);
      this.attrs.arc.array.set(part, at);
      at += part.length;
    }
    this.attrs.arc.needsUpdate = true;
  }

  /** Copies squad B's own pieces out of the full buffer. A new geometry each time: GL buffers cannot grow. */
  private writeHollow(): void {
    const s = this.state;
    const parts: { from: number; n: number }[] = [];
    let at = 0;
    let count = 0;
    for (const i of this.drawn) {
      const n = this.set.start[i + 1]! - this.set.start[i]!;
      if (s?.style === 'meetup' && s.states[i] === S.ACTIVE_B) {
        parts.push({ from: at, n });
        count += n;
      }
      at += n;
    }
    this.meshes.hollows.visible = count > 0;
    if (count === 0 && this.hollow.instanceCount === 0) return;
    this.hollow.dispose();
    this.hollow = quad();
    for (const [name, a] of Object.entries(this.geometry.attributes)) {
      if (!(a instanceof THREE.InstancedBufferAttribute)) continue;
      const all = a.array as Float32Array | Uint8Array;
      const own = all.slice(0, count * a.itemSize);
      let to = 0;
      for (const { from, n } of parts) {
        own.set(all.subarray(from * a.itemSize, (from + n) * a.itemSize), to);
        to += n * a.itemSize;
      }
      attribute(this.hollow, name, own, a.itemSize);
    }
    this.hollow.instanceCount = count;
    this.meshes.hollows.geometry = this.hollow;
  }

  private writePoints(): void {
    const s = this.state;
    if (!s) return;
    const dots: Dot[] = [];
    for (const i of this.drawn) {
      const ends = this.set.stations[i];
      // Only a lift that leads home gets its squares; a quiet line has no door to offer.
      if (!ends || s.states[i]! > S.SAFE_REACHABLE) continue;
      for (const at of ends) dots.push({ at, kind: 0, order: 0, pale: s.pale[i]! });
    }
    for (const w of s.walks) dots.push(...this.walkDots(w));
    const n = Math.min(dots.length, this.pointAt.count);
    for (let i = 0; i < n; i++) {
      const d = dots[i]!;
      this.pointAt.setXYZ(i, d.at.x, d.at.y, d.at.z);
      // A station hangs in the air like its cable; a footstep lies on the ground.
      this.pointNormal.set(d.kind === 1 ? this.field.meshNormal(d.at.x, d.at.z) : [0, 0, 0], i * 3);
      this.pointKind.setXYZ(i, d.kind, d.order, d.pale);
    }
    this.pointAt.needsUpdate = true;
    this.pointNormal.needsUpdate = true;
    this.pointKind.needsUpdate = true;
    this.points.instanceCount = n;
    this.meshes.points.visible = n > 0;
  }

  /** Evenly spaced on screen in the settled view. */
  private walkDots(w: SceneState['walks'][number]): Dot[] {
    const flat = w.points.map((p) => this.frame.toWorld(p.lat, p.lon));
    const path = this.field.splitPolylineOnMeshGrid(flat.map((p) => [p.x, p.z] as const), 10);
    const px = path.map((p) => projectPoint(this.arcView, p.x, p.y, p.z));
    const steps = path.map((p, i) => {
      if (i === 0) return 0;
      const a = px[i - 1]!;
      const b = px[i]!;
      // Behind the camera there is no screen length; 4 m per px stands in.
      return Math.min(a.depth, b.depth) > 80 ? Math.hypot(b.x - a.x, b.y - a.y) : Math.hypot(p.x - path[i - 1]!.x, p.z - path[i - 1]!.z) / 4;
    });
    const total = Math.max(steps.reduce((x, y) => x + y, 0), 1e-6);
    const count = Math.min(Math.max(Math.round(total / WALK_DOT_PX), 2), 200);
    const out: Dot[] = [];
    let i = 1;
    let done = 0;
    for (let k = 0; k <= count; k++) {
      const want = (total * k) / count;
      while (i < path.length - 1 && done + steps[i]! < want) done += steps[i++]!;
      const t = steps[i]! > 0 ? Math.min((want - done) / steps[i]!, 1) : 0;
      const a = path[i - 1]!;
      const b = path[i]!;
      out.push({
        at: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t + 0.35, z: a.z + (b.z - a.z) * t },
        kind: 1, order: w.order[0] + ((w.order[1] - w.order[0]) * k) / count, pale: 0
      });
    }
    return out;
  }

  dispose(): void {
    this.geometry.dispose();
    this.hollow.dispose();
    this.points.dispose();
    for (const m of this.materials) m.dispose();
  }
}
