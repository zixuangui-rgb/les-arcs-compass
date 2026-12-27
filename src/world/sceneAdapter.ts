/**
 * The only door from the routing engine to the picture. What it does not emit is not drawn.
 *
 * - `ReturnPlan.backup` is not in SceneReturn, so it cannot reach this file.
 * - A bus ride has no geometry: only ids of display pistes and lifts can become lines.
 * - A way to a place is drawn whole or not at all, and only over lifts the engine calls safe.
 * - Every update starts from HIDDEN and only then applies the new answer.
 */
import type { DisplayLift, DisplayPiste, PisteGrade, ReturnPlan, SkiEdge, SkiGraph } from '../engine/types';
import { PisteVisualState as S, type LiftClass, type PisteClass, type SceneInput, type SceneReturn, type SceneRoute } from './types';

export const WALK_MAX_M = 500;
/** Snapping walks of a few metres between two pistes are covered by the round ends of the lines. */
const WALK_MIN_M = 25;

const DRAWABLE: ReadonlySet<ReturnPlan['status']> = new Set(['on_time', 'tight', 'walk_home', 'navette']);
/** No way home is offered: the whole piste map goes quiet, or it would contradict the words. */
const REFUSED: ReadonlySet<ReturnPlan['status']> = new Set(['after_dark', 'too_late', 'no_route']);

const PISTE_STATE: Record<PisteClass, S> = {
  safe: S.SAFE_REACHABLE,
  trap: S.TRAP_OR_CLOSED,
  closed: S.TRAP_OR_CLOSED,
  over_limit: S.OVER_LIMIT_TRACE,
  unreachable: S.OVER_LIMIT_TRACE
};
const LIFT_STATE: Record<LiftClass, S> = {
  safe: S.SAFE_REACHABLE,
  closed: S.TRAP_OR_CLOSED,
  over_limit: S.OVER_LIMIT_TRACE,
  unreachable: S.OVER_LIMIT_TRACE
};

export interface DrawableEdge {
  id: string;
  kind: 'piste' | 'lift';
  name: string | null;
  /** null on lifts. */
  grade: PisteGrade | null;
  /** A big cable car that is on the map for orientation only and never part of a route. */
  landmark: boolean;
}

export interface WalkLeg {
  points: { lat: number; lon: number }[];
  lengthM: number;
  order: [number, number];
}

export interface SceneState {
  /** 'grade': active pistes keep their own colour. 'meetup': solid pine band against hollow terracotta. */
  style: 'grade' | 'meetup';
  edges: readonly DrawableEdge[];
  /** Per entry of `edges`. */
  states: Uint8Array;
  /** 1 = part of the route, but not of the step on screen. */
  pale: Uint8Array;
  /** Share of the route covered at the start and end of each active edge, for the one-shot reveal. */
  order: Float32Array;
  walks: WalkLeg[];
  activeCount: number;
}

type Display = { pistes: readonly DisplayPiste[]; lifts: readonly DisplayLift[] };

const baseId = (id: string) => id.split('~')[0]!;
export const isActive = (s: number) => s === S.ACTIVE_A || s === S.ACTIVE_B || s === S.ACTIVE_AB;

export class SceneAdapter {
  readonly edges: readonly DrawableEdge[];
  private readonly index = new Map<string, number>();
  private readonly graphEdges: ReadonlyMap<string, SkiEdge>;
  private readonly nodes: ReadonlyMap<string, { lat: number; lon: number }>;
  private readonly state: SceneState;

  constructor(graph: Pick<SkiGraph, 'nodes' | 'edges'>, display: Display) {
    const edges: DrawableEdge[] = [
      ...display.pistes.map((p) => ({ id: p.id, kind: 'piste' as const, name: p.name, grade: p.grade, landmark: false })),
      ...display.lifts.map((l) => ({ id: l.id, kind: 'lift' as const, name: l.name, grade: null, landmark: !l.routable && l.liftType === 'cable_car' }))
    ];
    edges.forEach((e, i) => this.index.set(e.id, i));
    this.edges = edges;
    this.graphEdges = new Map(graph.edges.map((e) => [e.id, e]));
    this.nodes = new Map(graph.nodes.map((n) => [n.id, n]));
    this.state = {
      style: 'grade', edges, states: new Uint8Array(edges.length), pale: new Uint8Array(edges.length),
      order: new Float32Array(edges.length * 2), walks: [], activeCount: 0
    };
  }

  get current(): SceneState {
    return this.state;
  }

  stateOf(id: string): S {
    const i = this.index.get(id);
    return i === undefined ? S.HIDDEN : (this.state.states[i] as S);
  }

  /** Position in `edges` of the line that shows this edge of the graph; a ride down shares the line of its lift. */
  indexOf(id: string): number | undefined {
    return this.index.get(this.graphEdges.get(id)?.isDownload ? baseId(id) : id);
  }

  /** Everything off, at once. Call it before asking the engine for a new answer. */
  clear(): SceneState {
    const s = this.state;
    s.style = 'grade';
    s.states.fill(S.HIDDEN);
    s.pale.fill(0);
    s.order.fill(0);
    s.walks = [];
    s.activeCount = 0;
    return s;
  }

  apply(input: SceneInput): SceneState {
    this.clear();
    try {
      this.paint(input);
    } catch (e) {
      // Half an answer is worse than none.
      this.clear();
      throw e;
    }
    return this.state;
  }

  private paint({ pistes, lifts, plan, muted, activeStepEdgeIds }: SceneInput): void {
    const s = this.state;
    this.edges.forEach((e, i) => {
      if (e.landmark) s.states[i] = S.OVER_LIMIT_TRACE;
      else if (e.kind === 'piste') s.states[i] = PISTE_STATE[pistes.get(e.id)!] ?? S.HIDDEN;
      else s.states[i] = LIFT_STATE[lifts.get(e.id)!] ?? S.HIDDEN;
    });
    // Whatever the plan: a refused route must not leave bright lines behind either.
    if (muted) this.quieten();
    if (plan.kind === 'idle') return;

    const shut = (id: string) => (pistes.get(id) ?? pistes.get(baseId(id)) ?? lifts.get(baseId(id))) === 'closed';
    const current = activeStepEdgeIds?.length ? new Set(activeStepEdgeIds.map(baseId)) : null;

    if (plan.kind === 'return') {
      if (REFUSED.has(plan.plan.status)) this.quieten();
      const ids = this.returnEdges(plan.plan);
      if (ids.length === 0 || ids.some(shut)) return;
      this.quieten();
      this.trace(ids, S.ACTIVE_A, current);
      return;
    }
    if (plan.kind === 'route') {
      const ids = this.goalEdges(plan.route);
      // Going up, the summit lift itself gives the trap away: the engine does not call it safe.
      const doubtful = (id: string) => this.graphEdges.get(id)?.kind === 'lift' && lifts.get(baseId(id)) !== 'safe';
      if (plan.unverifiedDownload || ids.length === 0 || ids.some(shut) || ids.some(doubtful)) return;
      this.quieten();
      this.trace(ids, S.ACTIVE_A, current);
      return;
    }
    // One squad that cannot be shown a way means no bands at all. An empty route is fine: already there.
    if (!plan.a.ok || !plan.b.ok) return;
    const a = this.goalEdges(plan.a);
    const b = this.goalEdges(plan.b);
    if ((a.length === 0 && plan.a.edgeIds.length > 0) || (b.length === 0 && plan.b.edgeIds.length > 0)) return;
    if (a.some(shut) || b.some(shut)) return;
    this.quieten();
    s.style = 'meetup';
    this.trace(a, S.ACTIVE_A, current);
    this.trace(b, S.ACTIVE_B, current);
  }

  private returnEdges(plan: SceneReturn): readonly string[] {
    return DRAWABLE.has(plan.status) && plan.primary?.ok ? plan.primary.edgeIds : [];
  }

  /** A way to a place that relies on a ride down nobody has verified is not drawn, not even in part. */
  private goalEdges(route: SceneRoute): readonly string[] {
    if (!route.ok) return [];
    return route.edgeIds.some((id) => this.unverifiedRideDown(id)) ? [] : route.edgeIds;
  }

  private unverifiedRideDown(id: string): boolean {
    const e = this.graphEdges.get(id);
    return !!e && e.isDownload && !e.closesAtVerified;
  }

  /** Beside a route, every other piste is a snow trace and every other lift a pale line. */
  private quieten(): void {
    const { states } = this.state;
    for (let i = 0; i < states.length; i++) if (states[i] === S.SAFE_REACHABLE) states[i] = S.OVER_LIMIT_TRACE;
  }

  private trace(ids: readonly string[], mark: S, current: ReadonlySet<string> | null): void {
    const s = this.state;
    const length = (id: string) => {
      const e = this.graphEdges.get(id);
      return e && e.kind !== 'navette' ? e.lengthM : 0;
    };
    const total = Math.max(ids.reduce((n, id) => n + length(id), 0), 1);
    let at = 0;
    let walk: { ids: string[]; from: number } | null = null;
    const endWalk = () => {
      if (walk) this.addWalk(walk.ids, walk.from / total, at / total);
      walk = null;
    };
    for (const id of ids) {
      const e = this.graphEdges.get(id);
      const start = at;
      at += length(id);
      if (e?.kind === 'walk') {
        walk ??= { ids: [], from: start };
        walk.ids.push(id);
        continue;
      }
      endWalk();
      // Navette edges, and anything else without display geometry, end here.
      const i = this.indexOf(id);
      if (!e || i === undefined || e.kind === 'navette' || this.unverifiedRideDown(id)) continue;
      const old = s.states[i]!;
      if (isActive(old)) {
        if (old !== mark) s.states[i] = S.ACTIVE_AB;
        continue;
      }
      s.states[i] = mark;
      s.activeCount++;
      s.pale[i] = current && !current.has(baseId(id)) ? 1 : 0;
      // Lift geometry runs uphill; a verified ride down is revealed from the top.
      s.order[i * 2] = (e.isDownload ? at : start) / total;
      s.order[i * 2 + 1] = (e.isDownload ? start : at) / total;
    }
    endWalk();
  }

  /** The graph knows only the two ends of a walk, so it is dotted, and words alone beyond 500 m. */
  private addWalk(ids: readonly string[], from: number, to: number): void {
    const edges = ids.map((id) => this.graphEdges.get(id)!);
    const lengthM = edges.reduce((n, e) => n + e.lengthM, 0);
    if (lengthM > WALK_MAX_M || lengthM < WALK_MIN_M) return;
    const points = [edges[0]!.from, ...edges.map((e) => e.to)].map((n) => this.nodes.get(n));
    if (points.some((p) => !p)) return;
    this.state.walks.push({ points: points as WalkLeg['points'], lengthM, order: [from, to] });
  }
}
