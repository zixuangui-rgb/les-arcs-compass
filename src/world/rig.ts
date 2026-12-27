/**
 * The four locked viewpoints, the moves between them, and the camera arithmetic.
 * No `three` in here: names on the still-image fallback are projected with the same functions.
 *
 * There is no code path that turns or rolls the camera. A View has no heading field.
 */
import { FWD, HEADING_DEG, RIGHT, type TerrainMeta } from './frame';
import { VIEWPOINTS, type Vec3, type ViewpointId } from './types';

export const NEAR = 80;
export const FAR = 75_000;
export const V_FOV_DEG = 32;
export const WIDE_ASPECT = 2.15;
export const MAX_H_FOV_DEG = 68;
export const MAX_ZOOM = 2.4;
export const TILT_MIN = -2.0;
export const TILT_MAX = 1.5;
const TAU_MS = 160;
export const GLIDE_MS = 1200;
/** The picture makes room for words as fast as the mist rises behind them. */
export const LIFT_MS = 240;
export const SNAP_AT = 0.35;
export const SNAP_LEAD_S = 0.18;
/** Touches that start this close to the screen edge belong to the system back gesture. */
const SYSTEM_EDGE_PX = 24;
const TAP_PX = 12;

const RAD = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const smooth = (t: number) => t * t * (3 - 2 * t);

/** Every graph edge has been checked for ground clearance (>= 1,390 m); nothing else is flown. */
export const RIG_EDGES: readonly (readonly [ViewpointId, ViewpointId])[] = [
  ['front-core', 'back-bowl'],
  ['front-core', 'front-1800'],
  ['back-bowl', 'front-1800'],
  ['front-1800', 'front-peisey']
];

type Swipe = 'left' | 'right' | 'up' | 'down';

/** The finger drags the mountain: pulling it left slides the camera right, pulling it down moves in. */
const SWIPES: Record<ViewpointId, Partial<Record<Swipe, ViewpointId>>> = {
  'front-core': { left: 'front-1800', down: 'back-bowl' },
  'back-bowl': { left: 'front-1800', up: 'front-core' },
  'front-1800': { left: 'front-peisey', right: 'front-core', down: 'back-bowl' },
  'front-peisey': { right: 'front-1800' }
};

/** 32 degrees everywhere, narrowed only for very wide windows so that unbaked ground never shows. */
export function effectiveVFovDeg(aspect: number): number {
  if (aspect <= WIDE_ASPECT) return V_FOV_DEG;
  return Math.min(V_FOV_DEG, (2 * Math.atan(Math.tan((MAX_H_FOV_DEG / 2) * RAD) / aspect)) / RAD);
}

export function hFovDeg(aspect: number): number {
  return (2 * Math.atan(Math.tan((effectiveVFovDeg(aspect) / 2) * RAD) * aspect)) / RAD;
}

export interface View {
  x: number;
  y: number;
  z: number;
  pitchDeg: number;
  veilY: number;
  vFovDeg: number;
  /** CSS px. */
  width: number;
  height: number;
  /** Zoom is a crop of the composed frame; the camera itself never moves. */
  zoom: number;
  /** Top left of the crop, 0..1 of the composed frame. */
  cropX: number;
  cropY: number;
  /** The whole picture stands this many CSS px higher on the screen, zoomed or not. A shift, never a tilt. */
  liftPx: number;
}

/** Columns right, up, forward. Right depends on the locked heading only. */
export function viewBasis(pitchDeg: number): { right: Vec3; up: Vec3; forward: Vec3 } {
  const s = Math.sin(pitchDeg * RAD);
  const c = Math.cos(pitchDeg * RAD);
  return {
    right: { x: RIGHT.x, y: 0, z: RIGHT.z },
    up: { x: FWD.x * s, y: c, z: FWD.z * s },
    forward: { x: FWD.x * c, y: -s, z: FWD.z * c }
  };
}

/** World -> CSS px. `depth` is measured along the view axis; below NEAR the point is not on screen. */
export function projectPoint(v: View, x: number, y: number, z: number): { x: number; y: number; depth: number } {
  const dx = x - v.x, dy = y - v.y, dz = z - v.z;
  const s = Math.sin(v.pitchDeg * RAD);
  const c = Math.cos(v.pitchDeg * RAD);
  const ahead = dx * FWD.x + dz * FWD.z;
  const depth = ahead * c - dy * s;
  const k = v.height / 2 / Math.tan((v.vFovDeg / 2) * RAD) / Math.max(depth, 1e-3);
  const px = v.width / 2 + (dx * RIGHT.x + dz * RIGHT.z) * k;
  const py = v.height / 2 - (dy * c + ahead * s) * k;
  return { x: (px - v.cropX * v.width) * v.zoom, y: (py - v.cropY * v.height) * v.zoom - v.liftPx, depth };
}

/** Top left and size of the picture on screen, 0..1 of the composed frame. The sky and the mist of the shader read the same. */
export const cropOf = (v: View): [number, number, number, number] => [v.cropX, v.cropY + v.liftPx / v.zoom / v.height, 1 / v.zoom, 1 / v.zoom];

/** What applyView needs from a THREE.PerspectiveCamera. */
export interface CameraLike {
  fov: number;
  aspect: number;
  near: number;
  far: number;
  position: { set(x: number, y: number, z: number): unknown };
  up: { set(x: number, y: number, z: number): unknown };
  lookAt(x: number, y: number, z: number): void;
  setViewOffset(fw: number, fh: number, x: number, y: number, w: number, h: number): void;
  updateMatrixWorld(force?: boolean): void;
  matrixWorld: { elements: ArrayLike<number> };
}

export function assertLocked(camera: Pick<CameraLike, 'matrixWorld'>): void {
  const e = camera.matrixWorld.elements;
  const err = Math.max(Math.abs(e[0]! - RIGHT.x), Math.abs(e[1]!), Math.abs(e[2]! - RIGHT.z));
  if (!(err <= 1e-4)) throw new Error(`camera left the ${HEADING_DEG} degree lock by ${err}`);
}

export function applyView(camera: CameraLike, v: View): void {
  const f = viewBasis(v.pitchDeg).forward;
  camera.fov = v.vFovDeg;
  camera.aspect = v.width / v.height;
  camera.near = NEAR;
  camera.far = FAR;
  camera.up.set(0, 1, 0);
  camera.position.set(v.x, v.y, v.z);
  camera.lookAt(v.x + f.x * 10_000, v.y + f.y * 10_000, v.z + f.z * 10_000);
  // Also updates the projection matrix.
  const [x, y, w, h] = cropOf(v);
  camera.setViewOffset(v.width, v.height, x * v.width, y * v.height, w * v.width, h * v.height);
  camera.updateMatrixWorld(true);
  assertLocked(camera);
}

interface Stop {
  id: ViewpointId | null;
  /** For a point in mid-move (id null): the two viewpoints it lies between. */
  between?: ViewpointId[];
  x: number;
  y: number;
  z: number;
  pitchDeg: number;
  veilY: number;
}

interface Glide {
  /** Set by the first step, so time spent before the first frame is not skipped. */
  t0: number | null;
  from: Knobs;
  to: Knobs;
}

/** Everything that can move. `s` runs along `path`: 0 = first stop, 1 = second, ... */
interface Knobs {
  s: number;
  zoom: number;
  cropX: number;
  cropY: number;
  tilt: number;
}

interface Finger {
  id: number;
  x0: number;
  y0: number;
  x: number;
  y: number;
  t: number;
  /** Recent samples, for the release velocity. */
  trail: { x: number; y: number; t: number }[];
}

type Gesture =
  | { kind: 'none' }
  | { kind: 'press'; ignore: boolean; caught: boolean }
  | { kind: 'slide'; swipe: Swipe; s0: number }
  | { kind: 'frame'; cropX: number; cropY: number }
  | { kind: 'dead' }
  | { kind: 'pair'; mode: 'open' | 'pinch' | 'tilt'; gap: number; y: number; zoom: number; tilt: number; ax: number; ay: number };

export interface RigOptions {
  reducedMotion?: boolean;
  /** A picture that was taken at 32 degrees stays at 32 degrees, however wide the window is. */
  fixedFov?: boolean;
  initial?: ViewpointId;
}

export class Rig {
  reducedMotion: boolean;
  private readonly fixedFov: boolean;
  private readonly stops: Record<ViewpointId, Stop>;
  private path: Stop[];
  private readonly knobs: Knobs = { s: 0, zoom: 1, cropX: 0, cropY: 0, tilt: 0 };
  private glide: Glide | null = null;
  private liftPx = 0;
  private lifting: { t0: number | null; from: number; to: number } | null = null;
  private width = 390;
  private height = 844;
  private fingers: Finger[] = [];
  private gesture: Gesture = { kind: 'none' };

  constructor(meta: TerrainMeta, options: RigOptions = {}) {
    const stops = {} as Record<ViewpointId, Stop>;
    for (const id of VIEWPOINTS) {
      const p = meta.rig[id];
      if (p.headingDeg !== HEADING_DEG || p.vFovDeg !== V_FOV_DEG) throw new Error(`rig ${id}: heading and field of view are locked`);
      stops[id] = { id, x: p.position[0], y: p.position[1], z: p.position[2], pitchDeg: p.pitchDeg, veilY: p.veilY };
    }
    this.stops = stops;
    this.reducedMotion = options.reducedMotion ?? false;
    this.fixedFov = options.fixedFov ?? false;
    this.path = [stops[options.initial ?? 'front-core']];
  }

  resize(width: number, height: number): void {
    this.width = Math.max(width, 1);
    this.height = Math.max(height, 1);
  }

  /** Room for words at the bottom: the picture moves up, the camera and its heading stay. 0 = the accepted picture. Returns whether anything changes. */
  setLiftPx(px: number): boolean {
    const to = clamp(Math.round(px), 0, Math.floor(this.height / 2));
    if ((this.lifting?.to ?? this.liftPx) === to) return false;
    this.lifting = { t0: null, from: this.liftPx, to };
    if (this.reducedMotion) this.endLift();
    return true;
  }

  private endLift(): void {
    if (this.lifting) this.liftPx = this.lifting.to;
    this.lifting = null;
  }

  get moving(): boolean {
    return this.glide !== null || this.lifting !== null;
  }

  /** True while a finger holds the picture somewhere between two viewpoints. */
  get settled(): boolean {
    return this.glide === null && Number.isInteger(this.knobs.s) && this.fingers.length === 0;
  }

  get zoom(): number {
    return this.knobs.zoom;
  }

  /** The viewpoint the camera is at, or closest to on its way. */
  get nearest(): ViewpointId {
    const at = Math.round(clamp(this.knobs.s, 0, this.path.length - 1));
    return (this.path[at]!.id ?? this.path[at + 1]?.id ?? this.path[this.path.length - 1]!.id)!;
  }

  /** Where the current move ends. */
  get destination(): ViewpointId {
    if (!this.glide) return this.nearest;
    return this.path[Math.round(this.glide.to.s)]!.id ?? this.nearest;
  }

  private pose(): Stop {
    const s = clamp(this.knobs.s, 0, this.path.length - 1);
    const i = Math.min(Math.floor(s), Math.max(this.path.length - 2, 0));
    const p = this.path[i]!;
    const q = this.path[i + 1];
    const k = s - i;
    if (!q || k === 0) return p;
    return {
      id: k === 1 ? q.id : null,
      x: lerp(p.x, q.x, k),
      y: lerp(p.y, q.y, k),
      z: lerp(p.z, q.z, k),
      pitchDeg: lerp(p.pitchDeg, q.pitchDeg, k),
      veilY: lerp(p.veilY, q.veilY, k)
    };
  }

  private vFovDeg(): number {
    return this.fixedFov ? V_FOV_DEG : effectiveVFovDeg(this.width / this.height);
  }

  view(): View {
    const p = this.pose();
    const { zoom, cropX, cropY, tilt } = this.knobs;
    return {
      x: p.x, y: p.y, z: p.z, veilY: p.veilY,
      pitchDeg: p.pitchDeg + tilt,
      vFovDeg: this.vFovDeg(),
      width: this.width, height: this.height,
      zoom, cropX, cropY, liftPx: this.liftPx
    };
  }

  /** The accepted picture of a viewpoint, without zoom, tilt or lift. */
  viewAt(id: ViewpointId): View {
    const { x, y, z, pitchDeg, veilY } = this.stops[id];
    return {
      x, y, z, pitchDeg, veilY,
      vFovDeg: this.vFovDeg(),
      width: this.width, height: this.height, zoom: 1, cropX: 0, cropY: 0, liftPx: 0
    };
  }

  // --- moves ---
  goTo(id: ViewpointId, instant = false): void {
    this.gesture = this.fingers.length ? { kind: 'dead' } : { kind: 'none' };
    const here = this.pose();
    const k = this.knobs;
    const i = clamp(Math.floor(k.s), 0, Math.max(this.path.length - 2, 0));
    const ends = here.id ? [here.id] : [...new Set([this.path[i]!, this.path[i + 1]!].flatMap((p) => (p.id ? [p.id] : (p.between ?? []))))];
    const routes = ends.map((e) => hops(e, id)).sort((a, b) => a.length - b.length);
    const stops = (routes[0] ?? [id]).map((v) => this.stops[v]);
    this.path = here.id ? stops : [{ ...here, id: null, between: ends }, ...stops];
    k.s = 0;
    this.run({ s: this.path.length - 1, zoom: 1, cropX: 0, cropY: 0, tilt: 0 }, instant);
  }

  /** Back to the uncropped picture of the current viewpoint. */
  resetZoom(): void {
    this.run({ ...this.knobs, s: this.glide?.to.s ?? this.knobs.s, zoom: 1, cropX: 0, cropY: 0 });
  }

  private run(to: Knobs, instant = false): void {
    this.glide = { t0: null, from: { ...this.knobs }, to };
    if (instant || this.reducedMotion) this.finish();
  }

  private finish(): void {
    if (!this.glide) return;
    Object.assign(this.knobs, this.glide.to);
    this.glide = null;
    if (Number.isInteger(this.knobs.s)) {
      this.path = [this.path[this.knobs.s]!];
      this.knobs.s = 0;
    }
  }

  /** Advance to `now` (ms). Returns false once nothing moves any more. */
  step(now: number): boolean {
    const lifting = this.stepLift(now);
    return this.stepGlide(now) || lifting;
  }

  private stepLift(now: number): boolean {
    const l = this.lifting;
    if (!l) return false;
    l.t0 ??= now;
    const t = (now - l.t0) / LIFT_MS;
    if (t >= 1) {
      this.endLift();
      return false;
    }
    this.liftPx = lerp(l.from, l.to, smooth(Math.max(t, 0)));
    return true;
  }

  private stepGlide(now: number): boolean {
    const g = this.glide;
    if (!g) return false;
    g.t0 ??= now;
    const t = now - g.t0;
    if (t >= GLIDE_MS) {
      this.finish();
      return false;
    }
    // Critically damped approach, x += (to - x)(1 - exp(-dt / 0.16 s)), in closed form so that it does
    // not depend on the frame rate, and shifted to arrive exactly at 1.2 s instead of being cut off.
    const end = Math.exp(-GLIDE_MS / TAU_MS);
    const left = (Math.exp(-t / TAU_MS) - end) / (1 - end);
    for (const key of ['s', 'zoom', 'cropX', 'cropY', 'tilt'] as const) this.knobs[key] = lerp(g.to[key], g.from[key], left);
    return true;
  }

  // --- gestures; times in ms, positions in CSS px relative to the canvas ---
  pointerDown(id: number, x: number, y: number, t: number): void {
    if (this.fingers.length >= 2) return;
    const caught = this.glide !== null;
    if (caught && this.glide) {
      // Touch stops the camera where it is.
      this.held = this.path[Math.round(this.glide.to.s)]!.id;
      this.glide = null;
    }
    this.fingers.push({ id, x0: x, y0: y, x, y, t, trail: [{ x, y, t }] });
    if (this.fingers.length === 1) {
      this.gesture = { kind: 'press', ignore: x < SYSTEM_EDGE_PX || x > this.width - SYSTEM_EDGE_PX, caught };
      return;
    }
    const [p, q] = this.fingers as [Finger, Finger];
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
    const k = this.knobs;
    this.gesture = {
      kind: 'pair', mode: 'open', gap: Math.max(Math.hypot(p.x - q.x, p.y - q.y), 1), y: my, zoom: k.zoom, tilt: k.tilt,
      ax: k.cropX + mx / this.width / k.zoom, ay: k.cropY + (my + this.liftPx) / this.height / k.zoom
    };
  }

  /** The viewpoint a caught glide was heading for. */
  private held: ViewpointId | null = null;

  pointerMove(id: number, x: number, y: number, t: number): boolean {
    const f = this.fingers.find((v) => v.id === id);
    if (!f) return false;
    f.x = x;
    f.y = y;
    f.t = t;
    f.trail.push({ x, y, t });
    while (f.trail.length > 2 && t - f.trail[0]!.t > 80) f.trail.shift();
    const g = this.gesture;
    if (g.kind === 'pair') return this.movePair(g);
    const dx = x - f.x0, dy = y - f.y0;
    if (g.kind === 'press') {
      if (Math.max(Math.abs(dx), Math.abs(dy)) <= TAP_PX) return false;
      if (this.knobs.zoom > 1) this.gesture = { kind: 'frame', cropX: this.knobs.cropX, cropY: this.knobs.cropY };
      else this.gesture = this.startSlide(dx, dy, g.ignore);
    }
    const now = this.gesture;
    if (now.kind === 'frame') {
      this.setCrop(now.cropX - dx / this.width / this.knobs.zoom, now.cropY - dy / this.height / this.knobs.zoom);
      return true;
    }
    if (now.kind === 'slide') {
      this.knobs.s = clamp(now.s0 + this.along(now.swipe, dx, dy), 0, 1);
      return true;
    }
    return false;
  }

  private startSlide(dx: number, dy: number, ignore: boolean): Gesture {
    const across = Math.abs(dx) > Math.abs(dy);
    if (across && ignore) return { kind: 'dead' };
    const here = this.pose();
    if (here.id) {
      const swipe: Swipe = across ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down';
      const to = SWIPES[here.id][swipe];
      if (!to) return { kind: 'dead' };
      this.path = [this.stops[here.id], this.stops[to]];
      this.knobs.s = 0;
      return { kind: 'slide', swipe, s0: 0 };
    }
    // Caught between two stops: keep to the same line, whichever way the finger goes.
    const i = Math.floor(this.knobs.s);
    const p = this.path[i]!, q = this.path[i + 1]!;
    this.path = [p, q];
    this.knobs.s -= i;
    const named = p.id && (Object.keys(SWIPES[p.id]) as Swipe[]).find((k) => SWIPES[p.id!][k] === q.id);
    const dr = (q.x - p.x) * RIGHT.x + (q.z - p.z) * RIGHT.z;
    const da = (q.x - p.x) * FWD.x + (q.z - p.z) * FWD.z;
    return { kind: 'slide', swipe: named || (Math.abs(dr) > 1000 ? (dr > 0 ? 'left' : 'right') : da > 0 ? 'down' : 'up'), s0: this.knobs.s };
  }

  /** Finger travel as a share of the way to the next viewpoint. */
  private along(swipe: Swipe, dx: number, dy: number): number {
    const across = Math.min(this.width * 0.9, 480);
    const down = Math.min(this.height * 0.5, 420);
    return swipe === 'left' ? -dx / across : swipe === 'right' ? dx / across : swipe === 'up' ? -dy / down : dy / down;
  }

  private movePair(g: Extract<Gesture, { kind: 'pair' }>): boolean {
    const [p, q] = this.fingers as [Finger, Finger];
    const ratio = Math.max(Math.hypot(p.x - q.x, p.y - q.y), 1) / g.gap;
    const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
    if (g.mode === 'open') {
      if (Math.abs(ratio - 1) > 0.08) g.mode = 'pinch';
      else if (Math.abs(my - g.y) > TAP_PX) g.mode = 'tilt';
      else return false;
    }
    if (g.mode === 'pinch') this.setZoom(g.zoom * ratio, g.ax, g.ay, mx, my);
    // Fingers move the mountain: pulling it down looks further up.
    else this.knobs.tilt = clamp(g.tilt - ((my - g.y) / this.height) * V_FOV_DEG, TILT_MIN, TILT_MAX);
    return true;
  }

  /** Keep the composed point (ax, ay) under the CSS point (mx, my). */
  private setZoom(zoom: number, ax: number, ay: number, mx: number, my: number): void {
    this.knobs.zoom = clamp(zoom, 1, MAX_ZOOM);
    this.setCrop(ax - mx / this.width / this.knobs.zoom, ay - (my + this.liftPx) / this.height / this.knobs.zoom);
  }

  /** The crop never leaves the accepted picture, so zooming cannot reveal a new edge. */
  private setCrop(x: number, y: number): void {
    const room = 1 - 1 / this.knobs.zoom;
    this.knobs.cropX = clamp(x, 0, room);
    this.knobs.cropY = clamp(y, 0, room);
  }

  zoomBy(factor: number, x: number, y: number): void {
    const k = this.knobs;
    if (this.glide) this.finish();
    this.setZoom(k.zoom * factor, k.cropX + x / this.width / k.zoom, k.cropY + (y + this.liftPx) / this.height / k.zoom, x, y);
    if (k.zoom < 1.001) this.setZoom(1, 0, 0, 0, 0);
  }

  /** Returns 'tap' when the finger neither moved nor stopped a running glide. */
  pointerUp(id: number, x: number, y: number, t: number, cancelled = false): 'tap' | null {
    const at = this.fingers.findIndex((v) => v.id === id);
    if (at < 0) return null;
    if (!cancelled) this.pointerMove(id, x, y, t);
    const [f] = this.fingers.splice(at, 1) as [Finger];
    const g = this.gesture;
    // A finger left over from a pair has to lift before it counts again.
    this.gesture = this.fingers.length ? { kind: 'dead' } : { kind: 'none' };
    if (g.kind === 'pair') {
      const k = this.knobs;
      const whole = k.zoom < 1.05;
      if (k.tilt !== 0 || (whole && k.zoom !== 1) || !this.pose().id) {
        this.run({ s: this.snapTo(0), zoom: whole ? 1 : k.zoom, cropX: whole ? 0 : k.cropX, cropY: whole ? 0 : k.cropY, tilt: 0 });
      }
      return null;
    }
    if (g.kind === 'slide') {
      const old = f.trail[0]!;
      const dt = Math.max((t - old.t) / 1000, 1e-3);
      const speed = f.trail.length > 1 && !cancelled ? this.along(g.swipe, (x - old.x) / dt, (y - old.y) / dt) : 0;
      this.run({ ...this.knobs, s: this.snapTo(speed) });
      return null;
    }
    if (this.fingers.length === 0 && !this.pose().id) {
      this.run({ ...this.knobs, s: this.snapTo(0) });
      return null;
    }
    return g.kind === 'press' && !g.caught && !cancelled ? 'tap' : null;
  }

  /** Index on `path` to settle at: predicted landing point past 35 % goes on, otherwise back. */
  private snapTo(speed: number): number {
    const s = this.knobs.s;
    const aim = this.held ? this.path.findIndex((p) => p.id === this.held) : -1;
    this.held = null;
    if (speed === 0 && (Number.isInteger(s) || aim >= 0)) return aim >= 0 ? aim : s;
    const i = Math.min(Math.floor(s), this.path.length - 2);
    if (i < 0) return 0;
    if (!this.path[i]!.id) return i + 1;
    return s - i + speed * SNAP_LEAD_S > SNAP_AT ? i + 1 : i;
  }
}

/** Shortest way over the rig graph, both ends included. */
export function hops(from: ViewpointId, to: ViewpointId): ViewpointId[] {
  const queue: ViewpointId[][] = [[from]];
  const seen = new Set([from]);
  for (let path = queue.shift(); path; path = queue.shift()) {
    const last = path[path.length - 1]!;
    if (last === to) return path;
    for (const [a, b] of RIG_EDGES) {
      const next = a === last ? b : b === last ? a : null;
      if (next && !seen.has(next)) {
        seen.add(next);
        queue.push([...path, next]);
      }
    }
  }
  throw new Error(`no way from ${from} to ${to}`);
}
