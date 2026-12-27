/** Two squads, one place, one time. Pure, so that the ticket, the strip and the picture say the same. */
import { dayLabel, moverLine, signName, squadNames } from '@/copy/screen';
import { isUnverifiedDownloadRoute } from '@/engine/classify';
import { computeMeetupPlans, toClock } from '@/engine/router';
import type { MaxGrade, MeetupPlan, RouteOptions, SkiGraph } from '@/engine/types';
import { buildMeetupCard, shareMessage } from '@/state/meetupCard';
import type { Squad } from '@/state/stepState';
import type { ReceivedMeetup } from './uiState';

export interface MeetupSetup {
  squadA: Squad;
  squadB: Squad;
  startA: string;
  startB: string;
}

const optionsOf = ({ maxGrade, equipment, avoidDragLifts }: Squad, closedEdgeIds: readonly string[]): RouteOptions => ({ maxGrade, equipment, avoidDragLifts, closedEdgeIds });

/** Best first. A place that one squad could leave only by a ride nobody has verified is not a plan. */
export function meetupPlans(graph: SkiGraph, { squadA, squadB, startA, startB }: MeetupSetup, closedEdgeIds: readonly string[], departAt: number): MeetupPlan[] {
  const [a, b] = [optionsOf(squadA, closedEdgeIds), optionsOf(squadB, closedEdgeIds)];
  return computeMeetupPlans(graph, startA, a, b, departAt, startB).filter(
    (p) => !isUnverifiedDownloadRoute(graph, p.routeA, a) && !isUnverifiedDownloadRoute(graph, p.routeB, b),
  );
}

/** Who waits, or who is there already. */
export function arrivalLine(plan: MeetupPlan, names: { a: string; b: string }): string {
  const [hereA, hereB] = [plan.routeA.edgeIds.length === 0, plan.routeB.edgeIds.length === 0];
  if (hereA !== hereB) return hereA ? `${names.a}已在这里，${names.b}过来` : `${names.b}已在这里，${names.a}过来`;
  if (plan.firstSquad === 'same') return '两组同时到';
  return `${plan.firstSquad === 'A' ? names.a : names.b}早到 ${plan.waitMinutes} 分钟`;
}

/** Frozen the moment it is issued, the demo mark included. The clock goes on; a ticket that was sent must not. */
export interface TicketView {
  place: string;
  meetSpot: string;
  meetAt: string;
  waitUntil: string;
  fallback: string;
  mover: string;
  day: string;
  code: string;
  simulated: boolean;
  /** Text and link for the chat. null on demo time: a link cannot say that it is one. */
  message: string | null;
}

export function issueTicket(graph: SkiGraph, plan: MeetupPlan, grades: { gradeA: MaxGrade; gradeB: MaxGrade }, simulated: boolean, page: string): TicketView {
  const card = buildMeetupCard(graph, plan, { ...grades, simulated });
  const mover = plan.routeA.totalMinutes === 0 ? 'B' : plan.routeB.totalMinutes === 0 ? 'A' : 'both';
  return {
    place: signName(plan.hub.shortName),
    meetSpot: card.meetSpot,
    meetAt: card.meetAt,
    waitUntil: `等到 ${toClock(plan.meetAtMinutes + plan.dwellMinutes)}`,
    fallback: `没等到，去 ${card.fallbackSpot}`,
    mover: moverLine(mover, squadNames(grades.gradeA, grades.gradeB)),
    day: dayLabel(card.date),
    code: card.code,
    simulated,
    message: shareMessage(card, page),
  };
}

/** What a friend's link says today. */
export interface ArrivalView {
  meetAt: string;
  place: string;
  /** Shown bold and before the hour whenever the day is not today: yesterday's 12:15 looks like today's. */
  otherDay: string | null;
  lines: string[];
  code: string;
  /** Where to go now, or null when there is nowhere to be. */
  goTo: { hubId: string; label: string } | null;
}

export function arrivalOf(graph: SkiGraph, { plan, code, stale }: ReceivedMeetup, today: string, now: number): ArrivalView {
  const hubOf = (id: string) => graph.hubs.find((h) => h.id === id)!;
  const [hub, fallback] = [hubOf(plan.hubId), hubOf(plan.fallbackHubId)];
  const until = plan.meetAtMinutes + plan.waitMinutes;
  const base = { meetAt: toClock(plan.meetAtMinutes), place: `${signName(hub.shortName)} · ${hub.meetSpot}`, code };
  if (stale) return { ...base, otherDay: `${dayLabel(plan.date)}的约定，已过期。`, lines: [], goTo: null };
  const mover = moverLine(plan.mover, squadNames(plan.gradeA, plan.gradeB));
  const lines = [`等到 ${toClock(until)}`, `没等到，去 ${fallback.meetSpot}`, mover];
  if (plan.date > today) return { ...base, otherDay: dayLabel(plan.date), lines, goTo: null };
  if (now > until) return { ...base, otherDay: null, lines: [`已过 ${toClock(until)}。去 ${fallback.meetSpot}。`], goTo: { hubId: fallback.id, label: `去 ${signName(fallback.shortName)}` } };
  return { ...base, otherDay: null, lines, goTo: { hubId: hub.id, label: '导航去汇合点' } };
}
