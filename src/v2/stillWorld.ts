/**
 * The mountain as arithmetic, for the still image: the same names, sight lines and viewpoints as in 3D, from the
 * same code, without `three`. It draws nothing. A still image cannot take a line back, so it never shows one.
 */
import type { SkiDisplay, SkiGraph } from '@/engine/types';
import { createFrame, type Frame, type TerrainMeta } from '@/world/frame';
import { pointsOf, type Subject } from '@/world/framing';
import { Heightfield } from '@/world/heightfield';
import { onScreen, placesOf, projectLandmarks, projectPlace, type Place } from '@/world/landmarks';
import { decodeHeightPng } from '@/world/png16';
import { projectPoint, Rig } from '@/world/rig';
import type { GpsProjection, LandmarkProjection, PickHit, ViewpointId } from '@/world/types';
import { bestViewpoint, type Sample } from '@/world/viewpoint';
import { hubIdOf, type FrameSnapshot, type StageHandle } from './stage';

const PICK_PX = 28;
const MAX_SAMPLES = 64;

export class StillWorld implements StageHandle {
  readonly frame: Frame;
  private readonly rig: Rig;
  private readonly places: Map<string, Place>;
  private resort: { graph: SkiGraph; display: SkiDisplay } | null = null;
  /** Someone has to change the picture: the image itself is drawn elsewhere. */
  onViewpoint: (id: ViewpointId) => void = () => {};
  onLift: (px: number) => void = () => {};

  static async load(baseUrl: string, initial: ViewpointId, signal: AbortSignal): Promise<StillWorld> {
    const get = async (name: string) => {
      const answer = await fetch(`${baseUrl}terrain-v2/${name}`, { signal });
      if (!answer.ok) throw new Error(`${name}: HTTP ${answer.status}`);
      return answer;
    };
    const meta = (await (await get('terrain-meta.json')).json()) as TerrainMeta;
    const [core, outer] = await Promise.all(
      [meta.core, meta.outer].map(async (m) => decodeHeightPng(await (await get(m.files.height)).arrayBuffer(), m.encodeMin, m.encodeMax)),
    );
    signal.throwIfAborted();
    return new StillWorld(meta, new Heightfield(meta, core!, outer!), initial);
  }

  constructor(meta: TerrainMeta, private readonly field: Heightfield, initial: ViewpointId) {
    this.frame = createFrame(meta);
    this.places = placesOf(meta);
    // The images were taken at 32 degrees and always fill the height. Names must follow them, not the 3D camera.
    this.rig = new Rig(meta, { initial, reducedMotion: true, fixedFov: true });
  }

  attach(resort: { graph: SkiGraph; display: SkiDisplay }): void {
    this.resort = resort;
  }

  resize(width: number, height: number): void {
    this.rig.resize(width, height);
  }

  get viewpoint(): ViewpointId {
    return this.rig.nearest;
  }

  goTo(id: ViewpointId): void {
    if (id === this.viewpoint) return;
    this.rig.goTo(id, true);
    this.onViewpoint(id);
  }

  setScene(): void {}
  setVeil(): void {}

  setLiftPx(px: number): void {
    if (this.rig.setLiftPx(px)) this.onLift(this.rig.view().liftPx);
  }

  framing(subject: Subject): { x: number; y: number }[] {
    const samples = 'place' in subject ? this.samplesOfPlace(subject.place) : subject.edges.flatMap((id) => this.samplesOf(id));
    return pointsOf(samples, this.rig.viewAt(this.viewpoint), this.field);
  }

  snapshot(): FrameSnapshot {
    const view = this.rig.view();
    return { view, viewpoint: this.viewpoint, landmarks: projectLandmarks(view, this.field, this.places, this.viewpoint) };
  }

  project(id: string): LandmarkProjection | null {
    const place = this.places.get(id);
    return place ? projectPlace(this.rig.view(), this.field, place) : null;
  }

  projectGps(lat: number, lon: number, accuracyM: number): GpsProjection {
    const view = this.rig.view();
    const { x, z } = this.frame.toWorld(lat, lon);
    const at = { x, y: this.field.sampleMeshHeight(x, z), z };
    const p = projectPoint(view, at.x, at.y, at.z);
    const inFrame = onScreen(view, p);
    const pxPerM = view.height / 2 / Math.tan((view.vFovDeg * Math.PI) / 360) / Math.max(p.depth, 1);
    const out: GpsProjection = { x: p.x, y: p.y, radiusPx: accuracyM * pxPerM, inFrame, occluded: inFrame && !this.field.checkSightline(view, at) };
    if (!inFrame) out.edgeDir = this.frame.axisCoords(x, z).r < this.frame.axisCoords(view.x, view.z).r ? 'left' : 'right';
    return out;
  }

  /** Only places. A place behind a ridge can be reached through its name. */
  pickAll(x: number, y: number): PickHit[] {
    const view = this.rig.view();
    let best: { d: number; hit: PickHit } | null = null;
    for (const [id, place] of this.places) {
      const p = projectPoint(view, place.x, place.y, place.z);
      const d = Math.hypot(p.x - x, p.y - y);
      if (!onScreen(view, p) || d > PICK_PX || (best && d >= best.d) || !this.field.checkSightline(view, place)) continue;
      best = { d, hit: { kind: 'hub', id: hubIdOf(id), name: place.name } };
    }
    return best ? [best.hit] : [];
  }

  bestViewpointForHub(hubId: string): ViewpointId {
    return this.lookFor(this.samplesOfPlace(hubId));
  }

  /** A hub, or any station or junction of the graph. */
  private samplesOfPlace(id: string): Sample[] {
    const p = this.places.get(id);
    if (p) return [{ x: p.x, y: p.y, z: p.z, weight: 1 }];
    const node = this.resort?.graph.nodes.find((n) => n.id === id);
    if (!node) return [];
    const { x, z } = this.frame.toWorld(node.lat, node.lon);
    return [{ x, y: this.field.sampleMeshHeight(x, z), z, weight: 1 }];
  }

  bestViewpointForEdges(edgeIds: readonly string[]): ViewpointId {
    return this.lookFor(edgeIds.flatMap((id) => this.samplesOf(id)));
  }

  private lookFor(samples: readonly Sample[]): ViewpointId {
    return bestViewpoint(samples, this.frame, this.field, (id) => this.rig.viewAt(id)) ?? this.viewpoint;
  }

  private samplesOf(edgeId: string): Sample[] {
    if (!this.resort) return [];
    const { graph, display } = this.resort;
    const edge = graph.edges.find((e) => e.id === edgeId);
    const drawnAs = edge?.isDownload ? edgeId.split('~')[0] : edgeId;
    const line = display.pistes.find((p) => p.id === drawnAs) ?? display.lifts.find((l) => l.id === drawnAs);
    const at = ({ x, z }: { x: number; z: number }, weight: number): Sample => ({ x, y: this.field.sampleMeshHeight(x, z), z, weight });
    if (line) {
      const n = line.pts.length / 2;
      const stride = Math.max(1, Math.ceil(n / MAX_SAMPLES));
      const out: Sample[] = [];
      for (let i = 0; i < n; i += stride) out.push(at(this.frame.displayPxToWorld(display, line.pts[i * 2]!, line.pts[i * 2 + 1]!), stride / n));
      return out;
    }
    // Of a bus ride only the stop matters: that is where one has to go.
    const ends = edge ? (edge.kind === 'navette' ? [edge.from] : [edge.from, edge.to]) : [];
    return ends.flatMap((id) => graph.nodes.filter((n) => n.id === id).map((n) => at(this.frame.toWorld(n.lat, n.lon), 0.5)));
  }
}
