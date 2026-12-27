/** The meetup ticket: worked out once, then frozen, `simulated` mark included. No UI. */
import { encodeMeetupPlan, HOME_BY, HOME_HUB, toClock } from '@/engine/router';
import type { MaxGrade, MeetupPlan, ReturnPlan, SkiGraph } from '@/engine/types';

/** A frozen agreement. The clock keeps moving; a card that was shared must not. */
export interface MeetupCard {
  hubName: string;
  meetSpot: string;
  ele: number;
  /** HH:mm */
  meetAt: string;
  zone: 'CET' | 'CEST';
  dwellMinutes: number;
  /** HH:mm, or null when the meeting point is UCPA itself. */
  latestLeave: string | null;
  leaveNote: string;
  fallbackHub: string;
  fallbackSpot: string;
  /** YYYY-MM-DD */
  date: string;
  code: string;
  hash: string;
  /** Worked out for a demo time, so it must never pass for a real plan. */
  simulated: boolean;
}

const PARIS_DAY = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
});

export function parisToday(): { date: string; zone: 'CET' | 'CEST' } {
  const now = new Date();
  const parts = PARIS_DAY.formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  const ahead = (Number(read('hour')) - now.getUTCHours() + 24) % 24;
  return {
    date: `${read('year')}-${read('month')}-${read('day')}`,
    zone: ahead === 2 ? 'CEST' : 'CET',
  };
}

/** 1731 -> 1 731 m, with a space that never breaks. */
export const formatEle = (ele: number) =>
  `${String(Math.round(ele)).replace(/\B(?=(\d{3})+$)/g, '\u00a0')}\u00a0m`;

export interface LeaveInfo {
  /** Minutes since midnight. Already includes the router's own safety margins. */
  latest: number;
  /** Whose way home sets the time for everyone. */
  squad: 'A' | 'B' | 'both';
  /**
   * home: the meeting point is UCPA.
   * daylight: no lift or run on the way back, only dusk ends the day.
   * deadline: at least one squad has a last safe departure.
   */
  kind: 'home' | 'daylight' | 'deadline';
}

export function describeLeave(plan: MeetupPlan): LeaveInfo {
  const { returnA, returnB } = plan;
  // Same rule as returnMarginMinutes in computeMeetupPlans.
  const limit = (back: ReturnPlan) => back.latestDepartureMinutes ?? HOME_BY;
  const [a, b] = [limit(returnA), limit(returnB)];
  const open = returnA.latestDepartureMinutes === null && returnB.latestDepartureMinutes === null;
  return {
    latest: Math.min(a, b),
    squad: a === b ? 'both' : a < b ? 'A' : 'B',
    kind:
      returnA.status === 'home' && returnB.status === 'home'
        ? 'home'
        : open
          ? 'daylight'
          : 'deadline',
  };
}

function leaveNoteOf({ kind, squad }: LeaveInfo): string {
  if (kind === 'home') return '碰头的地方就是 UCPA，到了不用再赶路。';
  if (kind === 'daylight') return '回程不赶缆车，按天黑前收板算。两组一起走。';
  const who = squad === 'both' ? '两组同一时限' : `以 ${squad} 组的回程为准`;
  return `${who}。按慢速算，已留排队、末班和天黑的余量。`;
}

export function buildMeetupCard(
  graph: SkiGraph,
  plan: MeetupPlan,
  squads: { gradeA: MaxGrade; gradeB: MaxGrade; simulated: boolean },
): MeetupCard {
  const { date, zone } = parisToday();
  // UCPA is the one place this plan has already checked for both squads: their way home.
  const fallbackId = plan.hub.id === HOME_HUB ? 'arc-1600-front' : HOME_HUB;
  const fallback = graph.hubs.find((hub) => hub.id === fallbackId) ?? plan.hub;
  const leave = describeLeave(plan);
  const { hash, code } = encodeMeetupPlan({
    date,
    hubId: plan.hub.id,
    meetAtMinutes: plan.meetAtMinutes,
    waitMinutes: plan.dwellMinutes,
    fallbackHubId: fallback.id,
    mover: plan.routeA.totalMinutes === 0 ? 'B' : plan.routeB.totalMinutes === 0 ? 'A' : 'both',
    gradeA: squads.gradeA,
    gradeB: squads.gradeB,
  });
  return {
    hubName: plan.hub.name,
    meetSpot: plan.hub.meetSpot,
    ele: plan.hub.ele,
    meetAt: toClock(plan.meetAtMinutes),
    zone,
    dwellMinutes: plan.dwellMinutes,
    latestLeave: leave.kind === 'home' ? null : toClock(leave.latest),
    leaveNote: leaveNoteOf(leave),
    fallbackHub: fallback.shortName,
    fallbackSpot: fallback.meetSpot,
    date,
    code,
    hash,
    simulated: squads.simulated,
  };
}

/**
 * What goes into the group chat. null for a card made on demo time: the link cannot say so, and whoever
 * opens it would see a real appointment. `page` comes without a query, because a sender's `?now=` must not
 * put the whole group on demo time either.
 */
export function shareMessage(card: MeetupCard, page: string): string | null {
  if (card.simulated) return null;
  const leave = card.latestLeave ? `最晚 ${card.latestLeave} 一起回 UCPA` : '碰头的地方就是 UCPA';
  return `汇合：${card.meetAt} ${card.hubName}（${card.meetSpot}），${leave}。核对短码 ${card.code}\n${page}${card.hash}`;
}
