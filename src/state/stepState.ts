/**
 * Who starts where, when, and what a sign covers. Shared by the route, the meetup and the way home. No UI.
 */
import { closureIdsForEdge } from '@/engine/closures';
import { toClock } from '@/engine/router';
import type { Equipment, ReturnPlan, RouteStep, SkiGraph } from '@/engine/types';
import type { SkiProfile, SkillCeiling } from '@/state/profile';

/* ------------------------------------------------------------------ */
/* Closures                                                            */
/* ------------------------------------------------------------------ */

/**
 * Everything the sign at this step covers: the whole lift, or the whole run with that name. A step can also
 * hold short connecting pieces of other runs, which that sign does not close.
 */
export function closureIdsFor(graph: SkiGraph, step: RouteStep): string[] {
  if (step.kind !== 'lift' && step.kind !== 'piste') return [];
  const onStep = new Set(step.edgeIds);
  const pieces = graph.edges.filter((e) => e.kind === step.kind && onStep.has(e.id));
  const signed = pieces.filter((e) => step.name !== null && e.name === step.name && (step.kind === 'lift' || e.grade === step.grade));
  return [...new Set((signed.length > 0 ? signed : pieces).flatMap((e) => closureIdsForEdge(graph, e.id)))];
}

/* ------------------------------------------------------------------ */
/* Who holds the phone                                                 */
/* ------------------------------------------------------------------ */

export type SquadId = 'A' | 'B';

export interface Squad {
  maxGrade: SkillCeiling;
  equipment: Equipment;
  avoidDragLifts: boolean;
}

/** A is the squad that skis everything. */
export const ownSquad = (profile: SkiProfile): SquadId => (profile.maxGrade === 'black' ? 'A' : 'B');

/** One squad is the person with the phone, exactly as in their profile. The other is a guess to correct. */
export function squadsFor(profile: SkiProfile): { squadA: Squad; squadB: Squad } {
  const { maxGrade, equipment, avoidDragLifts } = profile;
  const own: Squad = { maxGrade, equipment, avoidDragLifts };
  return ownSquad(profile) === 'A'
    ? { squadA: own, squadB: { maxGrade: 'blue', equipment: 'snowboard', avoidDragLifts: true } }
    : { squadA: { maxGrade: 'black', equipment: 'ski', avoidDragLifts: false }, squadB: own };
}

export interface Starts {
  startAId: string;
  startBId: string;
  apart: boolean;
}

/** The phone has moved. Its own squad moves with it; a squad set down somewhere else stays there. */
export function followPhone(prev: Starts, here: string, own: SquadId): Starts {
  if (!prev.apart) return { startAId: here, startBId: here, apart: false };
  return own === 'A' ? { ...prev, startAId: here } : { ...prev, startBId: here };
}

/* ------------------------------------------------------------------ */
/* Time                                                                */
/* ------------------------------------------------------------------ */

export type RouteMode = 'plan' | 'return';

const MORNING = 9 * 60 + 30;
export const EVENING_FROM = 18 * 60;
const MORNING_UNTIL = 8 * 60 + 30;
/** A frozen departure older than this was forgotten, not ridden. */
const HOLD_MAX_MIN = 180;

/** At dinner people plan tomorrow. Between dusk and dinner they may still be out, so no guessing then. */
export function departureFor(now: number): { minutes: number; note: string | null } {
  if (now >= EVENING_FROM) return { minutes: MORNING, note: `今天的缆车已经停了，按明早 ${toClock(MORNING)} 出发算。` };
  if (now < MORNING_UNTIL) return { minutes: MORNING, note: `缆车还没开，按上午 ${toClock(MORNING)} 出发算。` };
  return { minutes: now, note: null };
}

/** On the way home it is always now. A plan waits for the lifts to run. */
export const departureAt = (mode: RouteMode, now: number): number => (mode === 'return' ? now : departureFor(now).minutes);

/** The frozen departure, or null when nobody is stepping through a route or it is too old to be true. */
export function heldDeparture(stepping: boolean, startedAt: number | null, now: number): number | null {
  return stepping && startedAt !== null && now >= startedAt && now - startedAt <= HOLD_MAX_MIN ? startedAt : null;
}

/* ------------------------------------------------------------------ */
/* Dock line                                                           */
/* ------------------------------------------------------------------ */

/** One line of a 320px phone. The time must survive, so the name gives way. */
const clip = (label: string, max: number) => (label.length > max ? `${label.slice(0, max - 1).trimEnd()}…` : label);

/** `plan` starts at the destination, at the slow arrival time. null = nothing useful to say. */
export function hintForDestination(plan: ReturnPlan, label: string): string | null {
  const name = clip(label, 12);
  if (plan.latestDepartureMinutes !== null) return `到 ${name} 后，最晚 ${toClock(plan.latestDepartureMinutes)} 往回走`;
  return plan.primary === null && plan.status !== 'home' ? `现在去 ${name}，来不及回来` : null;
}

/** Says from where. A time without a place is worthless once people have moved on. null = keep the general line. */
export function hintForPlace(plan: ReturnPlan, label: string): string | null {
  if (plan.latestDepartureMinutes === null) return null;
  const latest = toClock(plan.latestDepartureMinutes);
  const name = clip(label, 16);
  if (plan.status === 'tight') return `现在就走，${latest} 前 · 从 ${name}`;
  return plan.status === 'navette' ? `从 ${name} · ${latest} 前去坐班车` : `从 ${name} · ${latest} 前走`;
}
