/**
 * The mountain: owns the canvas, the scene and the frame loop. Import it lazily, it pulls in `three`.
 *
 * Every frame has a cause: a gesture, a resize, a new answer from the engine, or data that arrived.
 */
import * as THREE from 'three';
import type { SkiDisplay, SkiGraph } from '../engine/types';
import { createFrame, type Frame, type TerrainMeta } from './frame';
import { pointsOf, VEIL_RAMP, type Subject } from './framing';
import { Heightfield } from './heightfield';
import { onScreen, placesOf, projectLandmarks, projectPlace, type Place } from './landmarks';
import { buildLineSet, type LineSet } from './lineGeometry';
import { LineLayer } from './lines';
import { RenderLoop } from './loop';
import { decodeHeightPng } from './png16';
import { applyView, cropOf, projectPoint, Rig, smooth, type View } from './rig';
import { SceneAdapter } from './sceneAdapter';
import { buildTerrain, loadTerrainTextures, sharedUniforms, type Terrain, type TerrainTextures } from './terrain';
import { PisteVisualState as S, type GpsProjection, type LandmarkProjection, type PickHit, type SceneInput, type Vec3, type ViewpointId } from './types';
import { bestViewpoint, type Sample } from './viewpoint';

const VEIL_MS = 240;
const REVEAL_MS = 900;
/** 04 section 3.2: the route text needs mist from higher up. */
export const ROUTE_VEIL_FULL = 0.725;
export const MAX_DRAW_CALLS = 9;
const HUB_PICK_PX = 28;
/** Zoomed in, places stand further apart and look larger; the finger may miss by more, up to here. */
const HUB_PICK_MAX_ZOOM = 1.6;
const LINE_PICK_PX = 16;
/** Two different names closer than this under the finger: ask, do not guess. */
const PICK_TIE_PX = 6;
const SLOW_FRAME_MS = 25;
/** Points looked at when a viewpoint is chosen for a step. */
const MAX_SAMPLES = 64;

export interface AlpineWorldOptions {
  container: HTMLElement;
  graph: Pick<SkiGraph, 'nodes' | 'edges'>;
  display: SkiDisplay;
  /** Vite's BASE_URL, with the trailing slash. */
  baseUrl: string;
  initial?: ViewpointId;
  reducedMotion?: boolean;
  /** Fixed device pixels per CSS px, for captures. Default: the screen's, at most 2. */
  pixelRatio?: number;
  /** After every drawn frame, with the names of the current viewpoint in CSS px. */
  onFrame?: (landmarks: LandmarkProjection[], view: View) => void;
  onViewpoint?: (id: ViewpointId) => void;
  /** Candidates under a tap, nearest first; empty = blank snow or sky. */
  onTap?: (hits: PickHit[]) => void;
  /** The picture has stopped: show the still image. Also called when a frame goes over MAX_DRAW_CALLS. */
  onContextLost?: (count: number) => void;
  onContextRestored?: () => void;
}

interface Tween {
  t0: number | null;
  from: number;
  to: number;
}

async function get(url: string, signal: AbortSignal): Promise<Response> {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r;
}

export class AlpineWorld {
  readonly canvas: HTMLCanvasElement;
  readonly rig: Rig;
  readonly field: Heightfield;
  readonly frame: Frame;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera();
  private readonly loop: RenderLoop;
  private readonly adapter: SceneAdapter;
  private readonly set: LineSet;
  private readonly terrain: Terrain;
  private readonly lines: LineLayer;
  private readonly uniforms: ReturnType<typeof sharedUniforms>;
  private readonly places: Map<string, Place>;
  private readonly cleanup: (() => void)[] = [];
  private veil: Tween | null = null;
  private reveal: Tween | null = null;
  private bare = false;
  private losses = 0;
  private lastRoute = '';
  private lastFrameAt: number | null = null;
  private slowFrames = 0;
  private coarse = false;
  private shownAt: ViewpointId;
  private disposed = false;

  /** Downloads and builds everything. Rejects when WebGL 2 or an asset is missing: show the still image then. */
  static async create(options: AlpineWorldOptions, signal: AbortSignal = new AbortController().signal): Promise<AlpineWorld> {
    const root = `${options.baseUrl}terrain-v2/`;
    const meta = (await (await get(`${root}terrain-meta.json`, signal)).json()) as TerrainMeta;
    const file = (name: string) => get(root + name, signal);
    const [coreH, outerH, normal, maps, shade] = await Promise.all([
      file(meta.core.files.height).then((r) => r.arrayBuffer()),
      file(meta.outer.files.height).then((r) => r.arrayBuffer()),
      file(meta.core.files.normal).then((r) => r.blob()),
      file(meta.core.files.maps).then((r) => r.blob()),
      file(meta.outer.files.shade).then((r) => r.blob())
    ]);
    const [core, outer, textures] = await Promise.all([
      decodeHeightPng(coreH, meta.core.encodeMin, meta.core.encodeMax),
      decodeHeightPng(outerH, meta.outer.encodeMin, meta.outer.encodeMax),
      loadTerrainTextures({ normal, maps, outerShade: shade })
    ]);
    signal.throwIfAborted();
    return new AlpineWorld(options, meta, new Heightfield(meta, core, outer), textures);
  }

  private constructor(private readonly options: AlpineWorldOptions, meta: TerrainMeta, field: Heightfield, private readonly textures: TerrainTextures) {
    this.frame = createFrame(meta);
    this.field = field;
    this.places = placesOf(meta);
    this.rig = new Rig(meta, { initial: options.initial, reducedMotion: options.reducedMotion });
    this.shownAt = this.rig.nearest;
    const width = Math.max(options.container.clientWidth, 1);
    const height = Math.max(options.container.clientHeight, 1);
    this.rig.resize(width, height);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, stencil: false, powerPreference: 'default' });
    this.renderer.toneMapping = THREE.NoToneMapping;
    // The shaders encode sRGB themselves.
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.canvas = this.renderer.domElement;
    Object.assign(this.canvas.style, { display: 'block', width: '100%', height: '100%', touchAction: 'none' });
    this.canvas.setAttribute('aria-hidden', 'true');

    this.uniforms = sharedUniforms(this.frame, textures);
    this.adapter = new SceneAdapter(options.graph, options.display);
    this.set = buildLineSet(this.frame, field, options.display, this.adapter.edges);
    this.terrain = buildTerrain(this.frame, field, this.uniforms);
    this.lines = new LineLayer(this.frame, field, this.set, this.uniforms, this.rig.viewAt('front-core'), this.adapter.edges);
    this.scene.add(this.terrain.group, this.lines.group);
    this.scene.matrixWorldAutoUpdate = false;

    this.loop = new RenderLoop({ step: (now) => this.step(now), render: (now, moving) => this.render(now, moving) });
    options.container.append(this.canvas);
    this.listen(options.container);
    this.resize();
  }

  // --- what the interface may do ---
  /** Paint a new answer of the engine. The old one is gone before the new one is read. */
  setScene(input: SceneInput): void {
    const state = this.adapter.apply(input);
    this.lines.setState(state);
    const { plan } = input;
    const route = plan.kind === 'return' ? plan.plan.primary?.edgeIds : plan.kind === 'route' ? plan.route.edgeIds
      : plan.kind === 'meetup' ? [...plan.a.edgeIds, '|', ...plan.b.edgeIds] : undefined;
    const key = state.activeCount || state.walks.length ? (route ?? []).join() : '';
    // Drawn once when the route is new; stepping through it or repainting does not repeat the show.
    if (key && key !== this.lastRoute && !this.rig.reducedMotion) {
      this.reveal = { t0: null, from: 0, to: 1 };
      this.lines.uniforms.uReveal.value = 0;
    } else if (key !== this.lastRoute) {
      this.reveal = null;
      this.lines.uniforms.uReveal.value = 1;
    }
    this.lastRoute = key;
    this.loop.invalidate();
  }

  /** Remove every line now, before the engine starts thinking. */
  clearScene(): void {
    this.lines.setState(this.adapter.clear());
    this.lastRoute = '';
    this.reveal = null;
    this.loop.invalidate();
  }

  goTo(id: ViewpointId, instant = false): void {
    this.rig.goTo(id, instant);
    this.loop.invalidate();
  }

  get viewpoint(): ViewpointId {
    return this.rig.nearest;
  }

  /** Where to look for a step or a route: `goTo(bestViewpointForEdges(step.edgeIds))`. Unknown edges = stay here. */
  bestViewpointForEdges(edgeIds: readonly string[]): ViewpointId {
    return this.lookFor(this.samplesOf(edgeIds));
  }

  /** Where to look for a place that was tapped, a meeting point, or where someone stands. An unknown one = stay here. */
  bestViewpointForHub(hubId: string): ViewpointId {
    return this.lookFor(this.samplesOfPlace(hubId));
  }

  /** The picture stands this much higher while words cover its lower part. Damped like the mist; 0 = the accepted picture. */
  setLiftPx(px: number): void {
    if (this.rig.setLiftPx(px)) this.loop.invalidate();
  }

  /** Where the subject of the words will stand once the camera has arrived, before any lift. */
  framing(subject: Subject): { x: number; y: number }[] {
    return pointsOf('place' in subject ? this.samplesOfPlace(subject.place) : this.samplesOf(subject.edges), this.rig.viewAt(this.rig.destination), this.field);
  }

  /** A hub, or any station or junction of the graph. */
  private samplesOfPlace(id: string): Sample[] {
    const place = this.places.get(id);
    if (place) return [{ x: place.x, y: place.y, z: place.z, weight: 1 }];
    const node = this.options.graph.nodes.find((n) => n.id === id);
    if (!node) return [];
    const { x, z } = this.frame.toWorld(node.lat, node.lon);
    return [{ x, y: this.field.sampleMeshHeight(x, z), z, weight: 1 }];
  }

  private lookFor(samples: readonly Sample[]): ViewpointId {
    return bestViewpoint(samples, this.frame, this.field, (id) => this.rig.viewAt(id)) ?? this.viewpoint;
  }

  private samplesOf(edgeIds: readonly string[]): Sample[] {
    const { start, p0, p1 } = this.set;
    const pieces: number[] = [];
    const out: Sample[] = [];
    for (const id of edgeIds) {
      const i = this.adapter.indexOf(id);
      if (i !== undefined && start[i + 1]! > start[i]!) {
        for (let k = start[i]!; k < start[i + 1]!; k++) pieces.push(k * 3);
        continue;
      }
      // A walk has only its two ends. Of a bus ride only the stop matters: that is where one has to go.
      const e = this.options.graph.edges.find((g) => g.id === id);
      for (const end of e ? (e.kind === 'navette' ? [e.from] : [e.from, e.to]) : []) {
        const node = this.options.graph.nodes.find((n) => n.id === end);
        if (!node) continue;
        const { x, z } = this.frame.toWorld(node.lat, node.lon);
        out.push({ x, y: this.field.sampleMeshHeight(x, z), z, weight: 1 });
      }
    }
    const stride = Math.ceil(pieces.length / MAX_SAMPLES);
    for (let n = 0; n < pieces.length; n += stride) {
      const k = pieces[n]!;
      out.push({ x: p0[k]!, y: p0[k + 1]!, z: p0[k + 2]!, weight: Math.hypot(p1[k]! - p0[k]!, p1[k + 2]! - p0[k + 2]!) });
    }
    return out;
  }

  /** Screen height at which the bottom mist is full: ROUTE_VEIL_FULL behind route text, null at rest. */
  setVeil(full: number | null): void {
    const to = full ?? this.frame.meta.look.veil.full;
    if ((this.veil?.to ?? this.uniforms.uVeilFull.value) === to) return;
    this.veil = { t0: null, from: this.uniforms.uVeilFull.value, to };
    if (this.rig.reducedMotion) {
      this.writeVeil(to);
      this.veil = null;
    }
    this.loop.invalidate();
  }

  setReducedMotion(on: boolean): void {
    this.rig.reducedMotion = on;
  }

  /** Terrain, air and houses only: the still images must not contain lines the engine cannot take back. */
  setBareMode(on: boolean): void {
    this.bare = on;
    this.loop.invalidate();
  }

  getFrameCount(): number {
    return this.loop.getFrameCount();
  }

  getStats(): { drawCalls: number; triangles: number; segments: number; frames: number; running: boolean; liftPx: number; veilTopPx: number } {
    const { calls, triangles } = this.renderer.info.render;
    const view = this.rig.view();
    return { drawCalls: calls, triangles, segments: this.lines.segmentCount, frames: this.loop.getFrameCount(), running: this.loop.running, liftPx: view.liftPx, veilTopPx: this.uniforms.uVeilTop.value * view.height };
  }

  landmarks(): LandmarkProjection[] {
    return projectLandmarks(this.rig.view(), this.field, this.places, this.rig.nearest);
  }

  project(id: string): LandmarkProjection | null {
    const place = this.places.get(id);
    return place ? projectPlace(this.rig.view(), this.field, place) : null;
  }

  /** A fix from the phone. The dot sits on the rendered ground, whatever altitude the phone claims. */
  projectGps(lat: number, lon: number, accuracyM: number): GpsProjection {
    const view = this.rig.view();
    const { x, z } = this.frame.toWorld(lat, lon);
    const at: Vec3 = { x, y: this.field.sampleMeshHeight(x, z), z };
    const p = projectPoint(view, at.x, at.y, at.z);
    const inFrame = onScreen(view, p);
    const pxPerM = ((view.height / 2 / Math.tan((view.vFovDeg * Math.PI) / 360)) * view.zoom) / Math.max(p.depth, 1);
    const out: GpsProjection = {
      x: p.x, y: p.y, radiusPx: accuracyM * pxPerM, inFrame, occluded: inFrame && !this.field.checkSightline(view, at)
    };
    if (!inFrame) {
      const r = this.frame.axisCoords(x, z).r - this.frame.axisCoords(view.x, view.z).r;
      out.edgeDir = r < 0 ? 'left' : 'right';
    }
    return out;
  }

  /** What a tap at (x, y) CSS px means. More than one entry = too close to call. */
  pickAll(x: number, y: number): PickHit[] {
    const view = this.rig.view();
    const reach = HUB_PICK_PX * Math.min(view.zoom, HUB_PICK_MAX_ZOOM);
    let best: { d: number; hit: PickHit } | null = null;
    for (const [id, place] of this.places) {
      const p = projectPoint(view, place.x, place.y, place.z);
      if (!onScreen(view, p)) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d > reach || (best && d >= best.d)) continue;
      if (!this.field.checkSightline(view, place)) continue;
      best = { d, hit: { kind: 'hub', id: id === 'aiguille-rouge' ? 'aiguille-rouge-summit' : id, name: place.name } };
    }
    if (best) return [best.hit];
    if (this.bare) return [];

    const { edges, states } = this.adapter.current;
    const { start, p0, p1 } = this.set;
    const near: { d: number; i: number }[] = [];
    edges.forEach((_, i) => {
      if (states[i] === S.HIDDEN) return;
      const close: { d: number; at: Vec3 }[] = [];
      for (let k = start[i]! * 3; k < start[i + 1]! * 3; k += 3) {
        const a = projectPoint(view, p0[k]!, p0[k + 1]!, p0[k + 2]!);
        const b = projectPoint(view, p1[k]!, p1[k + 1]!, p1[k + 2]!);
        if (Math.min(a.depth, b.depth) < 80) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const t = Math.min(Math.max(((x - a.x) * dx + (y - a.y) * dy) / Math.max(dx * dx + dy * dy, 1e-9), 0), 1);
        const d = Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
        if (d <= LINE_PICK_PX) {
          close.push({ d, at: { x: p0[k]! + (p1[k]! - p0[k]!) * t, y: p0[k + 1]! + (p1[k + 1]! - p0[k + 1]!) * t, z: p0[k + 2]! + (p1[k + 2]! - p0[k + 2]!) * t } });
        }
      }
      // Only what can be seen can be touched.
      close.sort((a, b) => a.d - b.d);
      const seen = close.find((c) => this.field.checkSightline(view, { ...c.at, y: c.at.y + 3 }));
      if (seen) near.push({ d: seen.d, i });
    });
    near.sort((a, b) => a.d - b.d);
    const out: PickHit[] = [];
    for (const { d, i } of near) {
      if (d - near[0]!.d >= PICK_TIE_PX || out.length === 3) break;
      const e = edges[i]!;
      if (out.some((h) => h.kind === e.kind && h.name === e.name && h.grade === (e.grade ?? undefined))) continue;
      const hit: PickHit = { kind: e.kind, id: e.id, name: e.name, state: states[i] as S };
      if (e.grade) hit.grade = e.grade;
      out.push(hit);
    }
    return out;
  }

  pick(x: number, y: number): PickHit | null {
    return this.pickAll(x, y)[0] ?? null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loop.pause();
    for (const f of this.cleanup) f();
    this.terrain.dispose();
    this.lines.dispose();
    for (const t of Object.values(this.textures) as THREE.Texture[]) {
      (t.image as ImageBitmap).close();
      t.dispose();
    }
    this.renderer.dispose();
    // A phone allows only a few live contexts; do not wait for the garbage collector.
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }

  // --- frame ---
  private step(now: number): boolean {
    let moving = this.rig.step(now);
    if (this.veil) {
      const v = this.veil;
      v.t0 ??= now;
      const t = Math.min((now - v.t0) / VEIL_MS, 1);
      this.writeVeil(v.from + (v.to - v.from) * smooth(t));
      if (t < 1) moving = true;
      else this.veil = null;
    }
    if (this.reveal) {
      const r = this.reveal;
      r.t0 ??= now;
      const t = Math.min((now - r.t0) / REVEAL_MS, 1);
      this.lines.uniforms.uReveal.value = smooth(t);
      if (t < 1) moving = true;
      else this.reveal = null;
    }
    this.watchPace(now, moving);
    return moving;
  }

  private writeVeil(full: number): void {
    this.uniforms.uVeilFull.value = full;
    this.uniforms.uVeilTop.value = full - VEIL_RAMP;
  }

  /** Three slow frames in a row while moving: draw at 1.5x until the picture is still again. */
  private watchPace(now: number, moving: boolean): void {
    const dt = this.lastFrameAt === null ? 0 : now - this.lastFrameAt;
    this.lastFrameAt = moving ? now : null;
    this.slowFrames = dt > SLOW_FRAME_MS ? this.slowFrames + 1 : 0;
    const coarse = moving && (this.coarse || this.slowFrames >= 3);
    if (coarse !== this.coarse) {
      this.coarse = coarse;
      this.applySize();
    }
  }

  private pixelRatio(): number {
    const full = this.options.pixelRatio ?? Math.min(window.devicePixelRatio || 1, 2);
    return this.coarse ? Math.min(full, 1.5) : full;
  }

  private applySize(): void {
    const { width, height } = this.rig.view();
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.setSize(width, height, false);
    this.renderer.getDrawingBufferSize(this.uniforms.uRes.value);
    this.uniforms.uCss.value.set(width, height);
    this.uniforms.uDpr.value = this.uniforms.uRes.value.y / height;
  }

  private render(_now: number, moving: boolean): void {
    const view = this.rig.view();
    // Not while a finger holds the picture between two viewpoints: dashes must not jump under it.
    if (!moving && this.rig.settled) this.lines.settle(this.rig.viewAt(this.rig.nearest));
    applyView(this.camera, view);
    const u = this.uniforms;
    u.uCrop.value.set(...cropOf(view));
    u.uVeilY.value = view.veilY;
    u.uLift.value = view.liftPx / view.height;
    u.uVP.value.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const p = this.camera.projectionMatrix.elements;
    u.uDepth.value.set(-p[10]!, p[14]!);
    this.lines.group.visible = !this.bare;
    this.renderer.render(this.scene, this.camera);
    const { calls } = this.renderer.info.render;
    if (calls > MAX_DRAW_CALLS) {
      // Thrown from a frame, nobody would catch it and the last picture would stay up as if it were current.
      console.error(`AlpineWorld: ${calls} draw calls, at most ${MAX_DRAW_CALLS} allowed. Showing the still image.`);
      this.loop.pause();
      this.options.onContextLost?.(++this.losses);
      return;
    }

    const at = this.rig.nearest;
    this.options.onFrame?.(projectLandmarks(view, this.field, this.places, at), view);
    if (at !== this.shownAt) {
      this.shownAt = at;
      this.options.onViewpoint?.(at);
    }
  }

  private resize(): void {
    const { clientWidth, clientHeight } = this.options.container;
    if (clientWidth === 0 || clientHeight === 0) return;
    this.rig.resize(clientWidth, clientHeight);
    this.applySize();
    this.loop.invalidate();
  }

  private listen(container: HTMLElement): void {
    const on = <E extends Event>(target: EventTarget, type: string, run: (e: E) => void, options?: AddEventListenerOptions) => {
      target.addEventListener(type, run as EventListener, options);
      this.cleanup.push(() => target.removeEventListener(type, run as EventListener, options));
    };
    const observer = new ResizeObserver(() => this.resize());
    observer.observe(container);
    this.cleanup.push(() => observer.disconnect());
    on(document, 'visibilitychange', () => this.loop.visibilityChanged());

    const c = this.canvas;
    const at = (e: MouseEvent) => {
      const r = c.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top] as const;
    };
    on<PointerEvent>(c, 'pointerdown', (e) => {
      if (e.button !== 0) return;
      c.setPointerCapture(e.pointerId);
      this.rig.pointerDown(e.pointerId, ...at(e), e.timeStamp);
    });
    on<PointerEvent>(c, 'pointermove', (e) => {
      if (this.rig.pointerMove(e.pointerId, ...at(e), e.timeStamp)) this.loop.invalidate();
    });
    const up = (cancelled: boolean) => (e: PointerEvent) => {
      const [x, y] = at(e);
      const what = this.rig.pointerUp(e.pointerId, x, y, e.timeStamp, cancelled);
      if (what === 'tap') this.options.onTap?.(this.pickAll(x, y));
      else this.loop.invalidate();
    };
    on(c, 'pointerup', up(false));
    on(c, 'pointercancel', up(true));
    // A trackpad pinch arrives as ctrl + wheel; without this the whole page would zoom.
    on<WheelEvent>(c, 'wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      this.rig.zoomBy(Math.exp(-e.deltaY * 0.01), ...at(e));
      this.loop.invalidate();
    }, { passive: false });

    on(c, 'webglcontextlost', (e) => {
      // Without this the browser never offers the context back.
      e.preventDefault();
      if (this.disposed) return;
      this.loop.pause();
      this.rig.goTo(this.rig.nearest, true);
      this.options.onContextLost?.(++this.losses);
    });
    on(c, 'webglcontextrestored', () => {
      if (this.disposed) return;
      this.applySize();
      this.loop.resume();
      this.options.onContextRestored?.();
    });
  }
}
