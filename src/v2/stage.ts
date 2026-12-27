/**
 * What the interface knows about the picture. Two things answer to it: AlpineWorld, and StillWorld when there is
 * no 3D. No `three` in here.
 */
import type { HubPoint } from '@/engine/types';
import type { Frame } from '@/world/frame';
import type { Subject } from '@/world/framing';
import { hops } from '@/world/rig';
import type { View } from '@/world/rig';
import type { GpsProjection, LandmarkProjection, SceneInput, ViewpointId } from '@/world/types';
import { zoneOf } from '@/world/viewpoint';

export interface StageHandle {
  readonly frame: Frame;
  readonly viewpoint: ViewpointId;
  goTo(id: ViewpointId, instant?: boolean): void;
  setScene(input: SceneInput): void;
  setVeil(full: number | null): void;
  /** Moves the whole picture up, away from the words. 0 = the accepted picture. */
  setLiftPx(px: number): void;
  /** Where a subject stands in CSS px once the camera has arrived, before any lift. */
  framing(subject: Subject): { x: number; y: number }[];
  bestViewpointForEdges(edgeIds: readonly string[]): ViewpointId;
  bestViewpointForHub(hubId: string): ViewpointId;
  project(id: string): LandmarkProjection | null;
  projectGps(lat: number, lon: number, accuracyM: number): GpsProjection;
}

export const VIEWPOINT_NAME: Record<ViewpointId, string> = {
  'front-core': '前山',
  'back-bowl': '后山',
  'front-1800': '1800',
  'front-peisey': 'Peisey',
};

export type Direction = 'left' | 'right' | 'up' | 'down';

/** Left and right never swap sides, and up is always further up the mountain. */
export const NEIGHBOURS: Record<ViewpointId, Partial<Record<Direction, ViewpointId>>> = {
  'front-core': { right: 'front-1800', up: 'back-bowl' },
  'back-bowl': { right: 'front-1800', down: 'front-core' },
  'front-1800': { left: 'front-core', right: 'front-peisey', up: 'back-bowl' },
  'front-peisey': { left: 'front-1800' },
};

/** The label on the summit stands at the surveyed peak; the place one can go to is the lift station below it. */
export const hubIdOf = (landmarkId: string): string => (landmarkId === 'aiguille-rouge' ? 'aiguille-rouge-summit' : landmarkId);

/** The places somebody may be standing at: first those in the picture, then those one move away. The destination is no answer. */
export function hubsNear(hubs: readonly HubPoint[], frame: Frame | null, viewpoint: ViewpointId, goal: string | null): HubPoint[] {
  const rest = hubs.filter((h) => h.id !== goal);
  if (!frame) return rest;
  const moves = (h: HubPoint) => {
    const { x, z } = frame.toWorld(h.lat, h.lon);
    return hops(viewpoint, zoneOf(frame, x, z)).length;
  };
  return rest.map((h) => [moves(h), h] as const).sort(([a], [b]) => a - b).map(([, h]) => h);
}

export interface FrameSnapshot {
  landmarks: LandmarkProjection[];
  view: View;
  viewpoint: ViewpointId;
}

/** The names move with every frame of a glide. Only the layer that draws them listens. */
export class FrameStore {
  private snapshot: FrameSnapshot | null = null;
  private readonly listeners = new Set<() => void>();

  readonly get = (): FrameSnapshot | null => this.snapshot;
  readonly set = (next: FrameSnapshot): void => {
    this.snapshot = next;
    for (const run of this.listeners) run();
  };
  readonly subscribe = (run: () => void): (() => void) => {
    this.listeners.add(run);
    return () => this.listeners.delete(run);
  };
}

/** Asked before the 3D code is downloaded at all. */
export function hasWebgl2(): boolean {
  try {
    const context = document.createElement('canvas').getContext('webgl2');
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    return context !== null;
  } catch {
    return false;
  }
}
