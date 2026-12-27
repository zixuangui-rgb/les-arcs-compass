/**
 * Shared contract of the 3D world. No `three` in here: the still-image fallback imports it too.
 */
import type { PisteGrade, ReturnPlan, RouteResult } from '../engine/types';

export type ViewpointId = 'front-core' | 'back-bowl' | 'front-1800' | 'front-peisey';
export const VIEWPOINTS: readonly ViewpointId[] = ['front-core', 'back-bowl', 'front-1800', 'front-peisey'];

export type PisteClass = 'safe' | 'trap' | 'closed' | 'over_limit' | 'unreachable';
export type LiftClass = 'safe' | 'closed' | 'over_limit' | 'unreachable';

export const PisteVisualState = {
  /** Buffer default. Anything the engine has not vouched for stays here. */
  HIDDEN: 0,
  ACTIVE_A: 1,
  ACTIVE_B: 2,
  ACTIVE_AB: 3,
  SAFE_REACHABLE: 4,
  TRAP_OR_CLOSED: 5,
  OVER_LIMIT_TRACE: 6
} as const;
export type PisteVisualState = (typeof PisteVisualState)[keyof typeof PisteVisualState];

/** All the scene may know about the way home. `backup` is not in the type, so it cannot be drawn. */
export type SceneReturn = Pick<ReturnPlan, 'status' | 'primary'>;
export type SceneRoute = Pick<RouteResult, 'ok' | 'edgeIds'>;

export type ScenePlan =
  | { kind: 'idle' }
  | { kind: 'return'; plan: SceneReturn }
  | { kind: 'route'; route: SceneRoute }
  | { kind: 'meetup'; a: SceneRoute; b: SceneRoute };

export interface SceneInput {
  /** Per edge id. An id that is missing here stays HIDDEN. */
  pistes: ReadonlyMap<string, PisteClass>;
  lifts: ReadonlyMap<string, LiftClass>;
  plan: ScenePlan;
  /** Edges of the step on screen: full colour, the rest of the route is paler. Empty = all full. */
  activeStepEdgeIds?: readonly string[];
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface LandmarkProjection {
  id: string;
  name: string;
  eleM?: number;
  /** CSS px of the real place, even when a ridge hides it. */
  x: number;
  y: number;
  /** Where the leader stops: the place itself (solid dot) or the ridge in front of it (hollow circle). */
  stemEndX: number;
  stemEndY: number;
  occluded: boolean;
  inFrame: boolean;
  /** A name at the edge of the frame that leads to another viewpoint. `y` is then the top of the text. */
  isEdgeHint?: boolean;
  edgeDir?: 'left' | 'right';
}

export interface PickHit {
  kind: 'hub' | 'piste' | 'lift';
  id: string;
  name: string | null;
  grade?: PisteGrade;
  state?: PisteVisualState;
}

export interface GpsProjection {
  x: number;
  y: number;
  /** Radius of the true accuracy circle, CSS px. */
  radiusPx: number;
  inFrame: boolean;
  occluded: boolean;
  /** Set when the position is off screen. */
  edgeDir?: 'left' | 'right';
}
