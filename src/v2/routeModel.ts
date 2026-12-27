/**
 * From "I want to go there" to what the words say and what the mountain shows. Both come out of one answer, so
 * that a refusal in words can never stand next to a line on the snow. Pure: no clock, no storage, no screen.
 */
import { formatStepSignpost, hereSignpost, junctionSignpost, leaveWarning, originSignpost, RETURN_COPY, returnSignpost, stepClosingLabel } from '@/copy/signpost';
import type { ReturnContext, ReturnCopy } from '@/copy/signpost';
import { candidateLabel, leaveAgainBy, NO_WAY_THERE, NOT_BACK_TODAY, placeCaveat, TOO_LATE_TO_GO, UNVERIFIED_DOWN } from '@/copy/screen';
import { isUnverifiedDownloadRoute } from '@/engine/classify';
import { computeReturnToUCPA, findRoute, HOME_BY, HOME_HUB, startsInVillage } from '@/engine/router';
import type { GpsCandidate, HubPoint, ReturnPlan, RouteOptions, RouteResult, RouteStep, SkiGraph } from '@/engine/types';
import type { SkiProfile } from '@/state/profile';
import { departureFor } from '@/state/stepState';
import type { ScenePlan } from '@/world/types';

/* ------------------------------------------------------------------ */
/* Where from                                                          */
/* ------------------------------------------------------------------ */

/** Only ever set by a person or by an unambiguous fix. There is no default: UCPA is not where people are. */
export interface Origin {
  /** Hub or graph node. */
  id: string;
  /** null = a place without a name of its own. */
  label: string | null;
  /** The run it was read off, if any: some runs must not be named as a place to go back to. */
  edgeId: string | null;
  /** When the phone was there. null = a person said so. */
  gpsAtMs: number | null;
}

export const originOfHub = (hub: HubPoint): Origin => ({ id: hub.id, label: hub.shortName, edgeId: null, gpsAtMs: null });

export const originOfCandidate = (c: GpsCandidate, gpsAtMs: number | null): Origin => ({
  id: c.kind === 'hub' ? c.id : c.nodeId,
  label: c.name === null ? null : c.kind === 'lift' ? candidateLabel(c) : c.name,
  edgeId: c.kind === 'piste' ? c.id : null,
  gpsAtMs,
});

/** From a run the lower end counts, from a lift the top: nobody can turn round in between. */
export function originOfEdge(graph: SkiGraph, edgeId: string): Origin | null {
  const edge = graph.edges.find((e) => e.id === edgeId);
  if (!edge) return null;
  return { id: edge.to, label: edge.name, edgeId: edge.kind === 'piste' ? edge.id : null, gpsAtMs: null };
}

export function originLine(origin: Origin, isHub: boolean, clusters: ReadonlySet<string>): string {
  if (origin.label === null) return '从所选位置出发';
  return isHub ? `从 ${origin.label} 出发` : originSignpost(origin.label, origin.edgeId, clusters);
}

/** Without a way nobody sets off: the line then says where someone is, not where from. */
export const hereLine = (origin: Origin, isHub: boolean, clusters: ReadonlySet<string>): string => hereSignpost(origin.label, isHub, origin.edgeId, clusters);

/** On skis an older fix is another place. */
export const FIX_COUNTS_MS = 5 * 60_000;

/**
 * Whether a start still says where someone is. What a person has said holds; what the phone has said holds for five
 * minutes, or for as long as they follow the way that began there.
 */
export const stillThere = (origin: Pick<Origin, 'gpsAtMs'>, nowMs: number, underWay: boolean): boolean =>
  underWay || origin.gpsAtMs === null || nowMs - origin.gpsAtMs < FIX_COUNTS_MS;

export const countedFrom = (origin: Origin, clusters: ReadonlySet<string>): string =>
  origin.label === null || (origin.edgeId !== null && clusters.has(origin.edgeId)) ? '从所选位置起算' : `从 ${origin.label} 起算`;

/** The same options for the map, the words and the deadline, or they would disagree. */
export const routeOptionsOf = (profile: SkiProfile, closedEdgeIds: readonly string[]): RouteOptions => ({
  maxGrade: profile.maxGrade,
  includeNatur: profile.includeNatur,
  equipment: profile.equipment,
  avoidDragLifts: profile.avoidDragLifts,
  closedEdgeIds,
});

/* ------------------------------------------------------------------ */
/* The answer                                                          */
/* ------------------------------------------------------------------ */

export interface RouteModel {
  kind: 'steps' | 'refused' | 'arrived';
  copy: ReturnCopy;
  /** Empty unless there is a way. */
  steps: readonly RouteStep[];
  scene: ScenePlan;
  /** Changes when the way does, not when only a minute has passed. */
  key: string;
}

export interface RouteQuestion {
  graph: SkiGraph;
  from: string;
  goal: string;
  options: RouteOptions;
  /** When they set off: now, or the frozen hour of someone already on the way. */
  departAt: number;
}

/** Joins between two runs, a few metres long. The map covers them with the round end of a line. */
const JOIN_MAX_M = 25;
const isJoin = (s: RouteStep) => s.kind === 'walk' && s.lengthM < JOIN_MAX_M && s.climbM < 5;
const spoken = (steps: readonly RouteStep[]) => {
  const named = steps.filter((s) => !isJoin(s));
  return named.length > 0 ? named : steps;
};

const line = (text: string): ReturnCopy => ({ lines: [text], showRescue: false, showEmergency: false, offerChange: false });

function wayHome({ graph, from, options, departAt }: RouteQuestion): RouteModel {
  const plan = computeReturnToUCPA(graph, from, options, departAt);
  const context: ReturnContext = { clockMinutes: departAt, maxGrade: options.maxGrade, inVillage: startsInVillage(graph, from, options), graph };
  // `backup` stays here. What it is good for is one sentence, and signpost.ts has already written it.
  const scene: ScenePlan = { kind: 'return', plan: { status: plan.status, primary: plan.primary } };
  const kind = plan.status === 'home' ? 'arrived' : plan.primary?.ok ? 'steps' : 'refused';
  return {
    kind,
    copy: returnSignpost(plan, context),
    steps: kind === 'steps' ? spoken(plan.primary!.steps) : [],
    scene,
    key: `${kind}:${plan.primary?.edgeIds.join() ?? ''}`,
  };
}

const refusedWith = (copy: ReturnCopy, route: RouteResult, unverifiedDownload = false): RouteModel => ({
  kind: 'refused', copy, steps: [], scene: { kind: 'route', route: { ok: false, edgeIds: [] }, unverifiedDownload }, key: `refused:${route.failure?.code ?? ''}${copy.lines.join()}`,
});

/** What to say when there is no way to a place. */
function refusalLine(route: RouteResult, options: RouteOptions): ReturnCopy {
  const late = route.failure?.blocking.some((b) => b.reason === 'closing_time') ?? false;
  return { lines: [late ? TOO_LATE_TO_GO : NO_WAY_THERE(options.maxGrade)], showRescue: false, showEmergency: false, offerChange: !late };
}

const findWay = ({ graph, from, goal, options, departAt }: RouteQuestion) =>
  findRoute(graph, from, goal, { ...options, allowNavetteFallback: true, departAtMinutes: departAt });

/** On skis after dusk: the engine checks the lifts on the way out, not the light. */
const endsInTheDark = (route: RouteResult, departAt: number) =>
  route.steps.some((s) => s.kind === 'piste') && departAt + route.minutesRange[1] > HOME_BY;

function wayThere(q: RouteQuestion): RouteModel {
  const { graph, from, goal, options, departAt } = q;
  const route = findWay(q);
  if (!route.ok) return refusedWith(refusalLine(route, options), route);
  if (route.steps.length === 0) return { kind: 'arrived', copy: line('已在这里。'), steps: [], scene: { kind: 'idle' }, key: 'arrived' };
  if (isUnverifiedDownloadRoute(graph, route, options)) return refusedWith(line(UNVERIFIED_DOWN), route, true);
  const back = computeReturnToUCPA(graph, goal, options, departAt + route.minutesRange[1]);
  if (endsInTheDark(route, departAt)) {
    const dark: ReturnPlan = { ...back, status: 'after_dark', primary: null, backup: null, backupKind: null, latestDepartureMinutes: null };
    const context: ReturnContext = { clockMinutes: departAt, maxGrade: options.maxGrade, inVillage: startsInVillage(graph, from, options), graph };
    return refusedWith(RETURN_COPY.after_dark(dark, context), route);
  }
  const lines = back.latestDepartureMinutes !== null ? [leaveAgainBy(back.latestDepartureMinutes)] : back.primary === null && back.status !== 'home' ? [NOT_BACK_TODAY] : [];
  return {
    kind: 'steps',
    copy: { lines, showRescue: false, showEmergency: false, offerChange: false },
    steps: spoken(route.steps),
    scene: { kind: 'route', route, unverifiedDownload: false },
    key: `steps:${route.edgeIds.join()}`,
  };
}

export const buildRoute = (q: RouteQuestion): RouteModel => (q.goal === HOME_HUB ? wayHome(q) : wayThere(q));

/**
 * After the last safe hour, or beside a refusal, a bright run would be an invitation. The scene then holds no lit
 * piste and no lit lift, whatever else is on the screen.
 */
export const isQuiet = (now: number, model: Pick<RouteModel, 'kind'> | null): boolean => now >= HOME_BY || model?.kind === 'refused';

/* ------------------------------------------------------------------ */
/* One step                                                            */
/* ------------------------------------------------------------------ */

/** The small print beside the header: hours, or how long. */
export function stepMeta(graph: SkiGraph, step: RouteStep): string | null {
  switch (step.kind) {
    case 'lift':
      return stepClosingLabel(graph, step);
    case 'navette':
      return '20–30 分钟一班，以站牌为准';
    case 'walk':
      return `约 ${step.minutes} 分钟`;
    case 'piste':
      return step.flat === 'yes' ? '有平路' : null;
  }
}

export interface StepWords {
  /** This run goes on to where nothing leads back. Never folded away, never behind a tap. */
  leave: string | null;
  /** Forks on the way, in the order they come. The first one shows; the screen says when there are others. */
  forks: string[];
  /** What this step asks for besides its name: where to get off, how far to climb. */
  own: string | null;
  /** The sign to follow after this step. Always beside `leave`: a warning to turn off is worth little without where to. */
  next: string | null;
}

export function stepWords(graph: SkiGraph, steps: readonly RouteStep[], at: number, clusters: ReadonlySet<string>): StepWords {
  const step = steps[at]!;
  const next = steps[at + 1];
  return {
    leave: leaveWarning(step, clusters),
    forks: [...new Set(step.junctions.flatMap((j) => junctionSignpost(j) ?? []))],
    own:
      step.kind === 'navette' && step.toName !== null ? `到 ${step.toName} 下车`
      : step.kind === 'walk' && step.climbM >= 5 ? `上坡 ${Math.round(step.climbM)} m，扛板走`
      : null,
    next: next ? `然后 ${formatStepSignpost(graph, next, steps[at + 2], clusters)}` : null,
  };
}

/* ------------------------------------------------------------------ */
/* A place                                                             */
/* ------------------------------------------------------------------ */

export interface PlaceOffer {
  go: boolean;
  meet: boolean;
  /** Why there is no way, or what to know about the place. */
  notes: string[];
}

/** An action that cannot be kept is left out, not greyed out. The way to UCPA is on the bottom line already. */
export function placeOffer(graph: SkiGraph, hub: HubPoint, from: string | null, options: RouteOptions, now: number): PlaceOffer {
  const caveat = placeCaveat(hub);
  const known = caveat === null ? [] : [caveat];
  if (hub.id === HOME_HUB || hub.id === from) return { go: false, meet: hub.meetup, notes: known };
  // Before anybody has said where they are, only what holds from everywhere is ruled out.
  const route = findRoute(graph, from ?? HOME_HUB, hub.id, {
    ...options, allowNavetteFallback: true, ...(from === null ? {} : { departAtMinutes: departureFor(now).minutes }),
  });
  if (!route.ok) return { go: false, meet: hub.meetup, notes: [...refusalLine(route, options).lines, ...known] };
  if (isUnverifiedDownloadRoute(graph, route, options)) return { go: false, meet: hub.meetup, notes: [UNVERIFIED_DOWN, ...known] };
  return { go: true, meet: hub.meetup, notes: known };
}

/* ------------------------------------------------------------------ */
/* The hour beside 回 UCPA                                             */
/* ------------------------------------------------------------------ */

/** 15:00. Before that, a comfortable margin needs no number on the mountain. */
const SHOW_FROM = 15 * 60;

export function deadlineOf(plan: ReturnPlan, now: number): { minutes: number; urgent: boolean } | null {
  if (plan.latestDepartureMinutes === null || (now < SHOW_FROM && plan.status !== 'tight')) return null;
  return { minutes: plan.latestDepartureMinutes, urgent: plan.status === 'tight' };
}
