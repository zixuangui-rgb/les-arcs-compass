/**
 * Every sentence the screen shows about a route. Nouns, numbers, verbs: words people can hold against the
 * sign in front of them (docs/v2/03, section 5). The engine's own sentences, `headline` above all, never reach
 * the screen; this file reads structured fields only. No run or lift is named here: names come from the graph.
 */
import { EARLIEST_SUNSET, HOME_BY, toClock } from '@/engine/router';
import type { JunctionAlert, LiftType, MaxGrade, PisteGrade, ReturnPlan, RouteStep, SkiEdge, SkiGraph } from '@/engine/types';

const SIGN: Partial<Record<PisteGrade, string>> = { green: '绿牌', blue: '蓝牌', red: '红牌', black: '黑牌' };
const RUN: Record<PisteGrade, string> = {
  green: '绿道', blue: '蓝道', red: '红道', black: '黑道', natur: '未压雪道', unknown: '等级未核实的雪道',
};
const LIFT: Record<LiftType, string> = {
  gondola: '厢式缆车', cable_car: '大缆车', chair_lift: '吊椅', mixed_lift: '混合缆车', funicular: '缆索铁路',
  drag_lift: '拖牵', magic_carpet: '魔毯', unknown: '缆车',
};

/* ------------------------------------------------------------------ */
/* One step                                                            */
/* ------------------------------------------------------------------ */

/** A connector shorter than this, on a run that is mostly trap, is named after where it leads. */
const BORROWED_MAX_M = 120;

const touches = (step: RouteStep, ids: ReadonlySet<string>) => step.edgeIds.some((id) => ids.has(id));

/** A few metres borrowed from a run that ends somewhere with no way back. Its sign must not become a direction. */
export const isBorrowedStep = (step: RouteStep, trapClusterIds: ReadonlySet<string>): boolean =>
  step.kind === 'piste' && step.lengthM < BORROWED_MAX_M && touches(step, trapClusterIds);

/**
 * A longer piece keeps its name, because that is the sign on site, but the sign goes on to where nothing leads
 * back. Whoever shows the name has to show this next to it. null = nothing to warn about.
 */
export const leaveWarning = (step: RouteStep, trapClusterIds: ReadonlySet<string>): string | null =>
  step.kind === 'piste' && step.lengthM >= BORROWED_MAX_M && touches(step, trapClusterIds) ? '后段回不来，按指示转出' : null;

/** Where a borrowed connector leads, in words that exist on site. null = nothing there has a usable name. */
function destinationOf(graph: SkiGraph, next: RouteStep | null | undefined, trapClusterIds: ReadonlySet<string>): string | null {
  if (!next?.name) return null;
  switch (next.kind) {
    case 'lift': {
      const ride = graph.edges.find((e) => e.kind === 'lift' && next.edgeIds.includes(e.id));
      return `${next.name} ${ride && ride.dropM > 0 ? '上站' : '下站'}`;
    }
    case 'navette':
      return next.fromName === null ? 'Navette 车站' : `${next.fromName} 班车站`;
    case 'piste':
      // A run has a sign but no station. And one trap name must not replace another.
      return touches(next, trapClusterIds) ? null : next.name;
    case 'walk':
      return null;
  }
}

/** The large name of a step. Screen, `aria-label` and ticket all have to ask here. */
export function sanitizeStepDisplayName(
  graph: SkiGraph,
  step: RouteStep,
  nextStep: RouteStep | null | undefined,
  trapClusterIds: ReadonlySet<string>,
): string {
  if (isBorrowedStep(step, trapClusterIds)) return destinationOf(graph, nextStep, trapClusterIds) ?? '雪滩衔接段';
  if (step.kind === 'navette') return step.fromName ?? 'Navette';
  if (step.kind === 'walk') return step.toName ?? '步行换道';
  return step.name ?? (step.kind === 'lift' ? '无名缆车' : `无名${RUN[step.grade ?? 'unknown']}`);
}

/** What to do, without the name: the sign is only mentioned where there is one to follow. */
function actionOf(step: RouteStep, trapClusterIds: ReadonlySet<string>): string {
  switch (step.kind) {
    case 'piste': {
      if (step.grade === 'natur') return RUN.natur;
      const sign = step.grade === null || step.name === null ? undefined : SIGN[step.grade];
      return sign === undefined || isBorrowedStep(step, trapClusterIds) ? `滑 ${Math.round(step.lengthM)} m` : `跟${sign}`;
    }
    case 'lift':
      return `坐${LIFT[step.liftType ?? 'unknown']}${step.isDownload ? '下行' : ''}`;
    case 'navette':
      return '坐 Navette';
    case 'walk':
      return '步行';
  }
}

/** The small line above the large name: `1 / 4 · 坐吊椅`. `index` counts from 0, as in `steps`. */
export const formatStepHeader = (index: number, total: number, step: RouteStep, trapClusterIds: ReadonlySet<string>): string =>
  `${index + 1} / ${total} · ${actionOf(step, trapClusterIds)}`;

/** The step as one instruction, also used after `然后`. */
export function formatStepSignpost(
  graph: SkiGraph,
  step: RouteStep,
  nextStep: RouteStep | null | undefined,
  trapClusterIds: ReadonlySet<string>,
): string {
  if (isBorrowedStep(step, trapClusterIds)) {
    const destination = destinationOf(graph, nextStep, trapClusterIds);
    return destination === null ? '沿雪滩衔接段前行' : `滑向 ${destination}`;
  }
  const name = sanitizeStepDisplayName(graph, step, nextStep, trapClusterIds);
  switch (step.kind) {
    case 'piste': {
      const sign = step.grade === null ? undefined : SIGN[step.grade];
      if (step.name === null) return `沿${name}前行`;
      const warning = leaveWarning(step, trapClusterIds);
      const line = step.grade === 'natur' ? `沿 ${name} 前行，不压雪` : sign === undefined ? `沿 ${name} 前行` : `跟${sign} ${name}`;
      return warning === null ? line : `${line}，${warning}`;
    }
    case 'lift':
      return step.isDownload ? `坐 ${name} 缆车下行` : `坐${LIFT[step.liftType ?? 'unknown']} ${name}`;
    case 'navette':
      return step.toName === null ? '坐 Navette' : `坐 Navette，到 ${step.toName} 下车`;
    case 'walk': {
      const climb = step.climbM >= 5 ? `，上坡 ${Math.round(step.climbM)} m` : '';
      return `${step.toName === null ? '步行换道' : `步行到 ${step.toName}`}${climb}`;
    }
  }
}

/** Where a route starts, unless the place is a run nobody should be sent back to by name. */
export const originSignpost = (label: string, edgeId: string | null, trapClusterIds: ReadonlySet<string>): string =>
  edgeId !== null && trapClusterIds.has(edgeId) ? '从所选位置出发' : `从 ${label} 附近出发`;

/** The same place while no way is offered: nobody sets off from it. */
export const hereSignpost = (label: string | null, isHub: boolean, edgeId: string | null, trapClusterIds: ReadonlySet<string>): string =>
  label === null || (edgeId !== null && trapClusterIds.has(edgeId)) ? '你在所选位置' : isHub ? `你在 ${label}` : `你在 ${label} 附近`;

/** What stands in front of the name and behind it. Forks that share both share a line. null = the fork needs no words. */
function forkWords({ name, grade, reason }: JunctionAlert): readonly [before: string, after: string] | null {
  if (reason === 'harder') return null;
  const after = reason === 'no_return' ? '，回不来。' : '。';
  if (name === null) return [`勿入无名${RUN[grade]}`, after];
  return [reason === 'no_return' ? '勿入 ' : `勿入${RUN[grade]} `, after];
}

/**
 * The one place where a trap may be named: the warning not to go there. In the order in which the forks come; neighbours of
 * one kind are read out together, as `勿入红道 A、B。`.
 */
export function forkSignposts(alerts: readonly JunctionAlert[]): string[] {
  const groups: { before: string; after: string; names: string[] }[] = [];
  for (const alert of alerts) {
    const words = forkWords(alert);
    if (words === null) continue;
    const [before, after] = words;
    const last = groups.at(-1);
    const group = last?.before === before && last.after === after ? last : { before, after, names: [] };
    if (group !== last) groups.push(group);
    if (alert.name !== null && !group.names.includes(alert.name)) group.names.push(alert.name);
  }
  return [...new Set(groups.map((g) => `${g.before}${g.names.join('、')}${g.after}`))];
}

/* ------------------------------------------------------------------ */
/* Closing times                                                       */
/* ------------------------------------------------------------------ */

/** The hour the engine assumes for an unverified lift is a planning value and is never printed. null = not a lift. */
export function closingLabel(edge: Pick<SkiEdge, 'kind' | 'isDownload' | 'closesAt' | 'closesAtVerified'>): string | null {
  if (edge.kind !== 'lift') return null;
  const known = edge.closesAtVerified && edge.closesAt !== null;
  if (edge.isDownload) return known ? `下行末班 ${edge.closesAt}（常规时刻）` : '下行时刻未核实';
  return known ? `末班 ${edge.closesAt}（常规时刻）` : '末班未核实';
}

export function stepClosingLabel(graph: SkiGraph, step: RouteStep): string | null {
  const ride = graph.edges.find((e) => e.kind === 'lift' && step.edgeIds.includes(e.id));
  return step.kind === 'lift' && ride ? closingLabel(ride) : null;
}

/* ------------------------------------------------------------------ */
/* The way home, eight states                                          */
/* ------------------------------------------------------------------ */

export interface ReturnContext {
  /** Minutes since midnight, Europe/Paris. */
  clockMinutes: number;
  maxGrade: MaxGrade;
  /** `startsInVillage()`: a warm place and a taxi, whatever the hour. */
  inVillage: boolean;
  /** For notes about the bus stop. */
  graph: SkiGraph;
}

export interface ReturnCopy {
  /** In reading order, the first one bold. */
  lines: string[];
  /** Show the rescue number right here, as a link. The number itself comes from `display.info`. */
  showRescue: boolean;
  /** And the European number beside it: the piste patrol goes home when the pistes close, the emergency centre does not. */
  showEmergency: boolean;
  /** Offer `改`. Only where another setting could really help: no setting brings the hour back. */
  offerChange: boolean;
}

type ReturnStatus = ReturnPlan['status'];

const say = (lines: string[]): ReturnCopy => ({ lines, showRescue: false, showEmergency: false, offerChange: false });
const refuse = (lines: string[], more: Partial<ReturnCopy> = {}): ReturnCopy => ({ lines, showRescue: true, showEmergency: false, offerChange: false, ...more });
const before = (plan: ReturnPlan): string[] =>
  plan.latestDepartureMinutes === null ? [] : [`${toClock(plan.latestDepartureMinutes)} 前动身。`];

export const RETURN_COPY: Record<ReturnStatus, (plan: ReturnPlan, context: ReturnContext) => ReturnCopy> = {
  home: () => say(['到 UCPA 了。']),

  on_time: (plan) => say(plan.latestDepartureMinutes === null ? ['可滑回 UCPA。'] : before(plan)),

  tight: (plan) =>
    say([plan.latestDepartureMinutes === null ? '现在动身。' : `现在动身。${toClock(plan.latestDepartureMinutes)} 是最晚。`]),

  walk_home: (plan) => {
    const climb = Math.round((plan.primary?.steps ?? []).reduce((sum, s) => sum + s.climbM, 0));
    const walk = plan.primary === null ? '走回去。' : `走回去，约 ${plan.primary.totalMinutes} 分钟。`;
    return say(climb >= 5 ? [walk, `上坡 ${climb} m。`] : [walk]);
  },

  navette: (plan, { graph }) => {
    const steps = plan.primary?.steps ?? [];
    const at = steps.findIndex((s) => s.kind === 'navette');
    const stop = steps[at]?.fromName ?? null;
    // Someone who has to catch a lift first must read that first.
    const ride = steps.slice(0, Math.max(0, at)).find((s) => s.kind === 'lift');
    const lift = ride ? `${ride.name ?? '缆车'}${ride.isDownload ? ' 下行' : ''}` : null;
    const place = stop ?? '班车站';
    const lines = [lift === null ? `去 ${place}，坐 Navette。` : `先坐 ${lift}，再到 ${place} 坐 Navette。`].concat(before(plan));
    const hub = graph.hubs.find((h) => h.shortName === stop);
    return say(/班车站[^。]*没有核实/.test(hub?.note ?? '') ? lines.concat('站点位置未核实，先问人。') : lines);
  },

  after_dark: (_plan, { clockMinutes }) => {
    if (clockMinutes >= EARLIEST_SUNSET) return refuse(['天黑了，不再给滑行路线。', '留在有人处，打雪道救援。'], { showEmergency: true });
    // Between the engine's limit and sunset it is still light. Saying otherwise would cost all trust.
    return refuse([clockMinutes >= HOME_BY ? '太晚了，不再给滑行路线。' : '天黑前滑不到了，不给滑行路线。', '找缆车工作人员。'], { showEmergency: true });
  },

  too_late: (plan, { inVillage }) => {
    const lines = inVillage ? ['缆车和班车都赶不上了。', '留在室内，叫出租车。'] : ['滑回去来不及了。', '找缆车工作人员。'];
    const late = plan.backupKind === 'ski_late' ? plan.backup?.steps.find((s) => s.kind === 'lift') : undefined;
    return refuse(late?.name ? lines.concat(`去 ${late.name} 站问还开不开。`) : lines, { showEmergency: !inVillage });
  },

  no_route: (_plan, { maxGrade }) => refuse([`没有${RUN[maxGrade]}以内的路回 UCPA。`, '找缆车工作人员。'], { offerChange: true }),
};

/** What to say about a way home. Never says where the person is: only call it once the start is confirmed. */
export function returnSignpost(plan: ReturnPlan, context: ReturnContext): ReturnCopy {
  const copy = RETURN_COPY[plan.status](plan, context);
  return plan.noFreeNavette ? { ...copy, lines: copy.lines.concat('这里没有到 1600 的免费班车。') } : copy;
}

/** The same sentences as one short line above a step: `现在动身，15:19 最晚`. */
export const briefly = (lines: readonly string[]): string =>
  lines.join('').replace(/。$/, '').replaceAll('。', '，').replace(/(\d) 是最晚/, '$1 最晚');
