/**
 * The one way in to a route. Search, quick chips, a tap on the map and the button in a popup all call
 * `gateDestination`; nothing else may call `findRoute` for a skier. The router only answers "can you get there".
 * This also answers "may you be sent there, and do you get home again", and says no whenever one of them is open.
 *
 * Pure functions: no UI, no map, no storage. The clock is passed in; only `parisNowMinutes` reads one.
 */
import { classifyLifts, classifyPistes, isUnverifiedDownloadRoute, trapClusterEdgeIds } from '../engine/classify.ts';
import type { PisteClass } from '../engine/classify.ts';
import { computeReturnToUCPA, EARLIEST_SUNSET, findRoute, HOME_BY, HOME_HUB } from '../engine/router.ts';
import type { PisteGrade, ReturnPlan, RouteFailure, RouteOptions, RouteResult, SkiGraph } from '../engine/types.ts';

/** One entry of src/data/les-arcs-destinations.json, written by scripts/build-map-v3.py. */
export interface DestinationItem {
  id: string;
  kind: 'home' | 'hub' | 'village' | 'lift' | 'piste';
  name: string;
  /** For the eye: tells two runs of one name apart. Heights are rounded and villages have none; show this, not `eleM`. */
  subtitle: string;
  grade: PisteGrade | null;
  /** The OSM kind of lift, as in lifts.geojson. */
  aerialway: string | null;
  /** Where the route ends: the door, the bottom of a lift, the top of a run. */
  nodeId: string;
  /** The other end: the top of a lift, the bottom of a run. */
  endNodeId: string | null;
  hubId: string | null;
  edgeIds: readonly string[];
  lon: number;
  lat: number;
  eleM: number;
  eleStart: number | null;
  eleEnd: number | null;
  lengthM: number | null;
  dropM: number | null;
  /** Folded name, kind and heights. Leaves out the side of the mountain: "1600" would match half the list. */
  search: string;
}

export type GateRefusalReason =
  | 'after_dark'
  | 'closed'
  | 'over_limit'
  | 'trap'
  | 'unreachable'
  | 'unverified_download'
  | 'too_late'
  /** The router's own reasons. Its sentences are not passed on: see `failureMessage`. */
  | RouteFailure['code'];

export type GateResult =
  /** Home has its own planner. Its plan can still say "no": see `ReturnPlan.status`. */
  | {
      kind: 'return';
      plan: ReturnPlan;
      /** Set when this way home cannot stay off a run that leads nowhere. Must be shown. */
      trapWarning?: string;
    }
  | {
      kind: 'route';
      /** Ends at `dest.nodeId`. No steps when you already stand there. */
      route: RouteResult;
      /** The way home from the far end of the visit: the bottom of a run, otherwise the destination itself. */
      returnPlan: ReturnPlan;
      /** Down the run that was asked for, from its top to its bottom, for the warnings on it. null for other places. */
      descent: RouteResult | null;
      /** Set when the lift may be reached but not ridden up. Must be shown. */
      liftTopWarning: string | null;
      /** Runs whose names must not be given as a direction, for `signpost.ts`. */
      trapClusterIds: ReadonlySet<string>;
    }
  /** No route and no hint of one: the router's suggestions carry routes that never came through here. */
  | { kind: 'refused'; reason: GateRefusalReason; message: string };

const HOME_NODE = 'hub-ucpa-1600';
/** For the question "is there a way home at all", asked at an hour when everything still runs. */
const MIDDAY = 10 * 60;

const GRADE_LABEL: Record<PisteGrade, string> = {
  green: '绿道', blue: '蓝道', red: '红道', black: '黑道', natur: "未压雪的 Natur' 道", unknown: '难度未知的雪道',
};
const RETURN_TRAP_WARNING = '途中经过回不来的雪道，看清牌子，按指示转出。';
const LIFT_TOP_WARNING = '仅导航至下站：到顶后按当前水平没有核实过的回程。';

/** Read off the structured fields. Never what a harder level would open. */
function failureMessage(failure: RouteFailure | null, options: RouteOptions): string {
  if (failure?.code === 'unknown_place') return '不认识这个地点，请重新选一个。';
  const first = failure?.blocking[0];
  switch (first?.reason) {
    case 'closing_time':
      return `${first.name ?? '途中的缆车'} 那时已经停了，现在出发到不了。`;
    case 'closed':
      return `你标记了 ${first.name ?? '途中一段'} 关闭，没有别的路线到这里。`;
    case 'drag_lift':
      return '避开拖牵时没有路线到这里。';
    case undefined:
      return '当前设置下没有连到这里的路线。';
    default:
      return `没有${options.maxGrade === 'green' ? '全程绿道' : `${GRADE_LABEL[options.maxGrade]}以内`}的路线到这里。`;
  }
}

const refuse = (reason: GateRefusalReason, message: string): GateResult => ({ kind: 'refused', reason, message });

const trapsOf = (pistes: ReadonlyMap<string, PisteClass>): string[] => [...pistes].filter(([, c]) => c === 'trap').map(([id]) => id);
/** The same options with every trap shut as well. What fails under these must not be blamed on a closure: nobody marked one. */
const withoutTraps = (options: RouteOptions, traps: readonly string[]): RouteOptions => ({
  ...options,
  closedEdgeIds: [...new Set([...(options.closedEdgeIds ?? []), ...traps])],
});

/**
 * The planner for the way home knows where there is a way back. The map promises more: a line on it never follows a run
 * whose card says that it leads nowhere. So the way around is taken where it gets home in the same manner. Whoever already
 * stands in there still gets a way out, with a warning.
 */
function returnHome(graph: SkiGraph, from: string, options: RouteOptions, nowMinutes: number): GateResult {
  const plan = computeReturnToUCPA(graph, from, options, nowMinutes);
  if (plan.primary === null) return { kind: 'return', plan };
  const traps = trapsOf(classifyPistes(graph, from, options));
  const onTrap = new Set(traps);
  if (!plan.primary.edgeIds.some((id) => onTrap.has(id))) return { kind: 'return', plan };
  const around = computeReturnToUCPA(graph, from, withoutTraps(options, traps), nowMinutes);
  if (around.primary !== null && around.status === plan.status) return { kind: 'return', plan: around };
  return { kind: 'return', plan, trapWarning: RETURN_TRAP_WARNING };
}

export function gateDestination(
  graph: SkiGraph,
  fromNodeId: string,
  dest: DestinationItem,
  options: RouteOptions,
  nowMinutes: number,
): GateResult {
  // 1. Home. Asked at any hour, also in the dark.
  if (dest.hubId === HOME_HUB || dest.nodeId === HOME_NODE) {
    return returnHome(graph, fromNodeId, options, nowMinutes);
  }

  // 2. Too late in the day. Written so that a broken clock counts as late.
  if (!(nowMinutes < HOME_BY)) {
    // Before sunset it is still light. Saying otherwise would cost all trust.
    return refuse('after_dark', `${nowMinutes >= EARLIEST_SUNSET ? '天黑了' : '太晚了'}，不再给上山和滑行的路线。回 UCPA 点「回 UCPA 1600」。`);
  }

  // 3. What this skier may ski today.
  const pistes = classifyPistes(graph, fromNodeId, options);
  let liftTopWarning: string | null = null;

  // 4. A run: every piece of it, worst reason first.
  if (dest.kind === 'piste') {
    const found = new Set(dest.edgeIds.map((id) => pistes.get(id)));
    if (found.has('closed')) return refuse('closed', '你标记了这条雪道关闭。');
    if (found.has('over_limit')) return refuse('over_limit', `这条是${GRADE_LABEL[dest.grade ?? 'unknown']}，超出当前选择的水平。`);
    if (found.has('trap')) return refuse('trap', '按当前选择的水平，滑下去回不来。');
    // A side branch that nothing leads to does not close a run of six kilometres. Its top and its bottom are still
    // checked below. A piece the graph does not know is something else: nobody can vouch for it.
    if (found.has(undefined) || !found.has('safe')) return refuse('unreachable', '当前设置下没有连到这里的路线。');
  }

  // 5. A lift. The ride down has no class of its own.
  if (dest.kind === 'lift') {
    const lifts = classifyLifts(graph, fromNodeId, options);
    const found = new Set(dest.edgeIds.map((id) => lifts.get(id)).filter((c) => c !== undefined));
    if (found.has('closed')) return refuse('closed', '你标记了这部缆车关闭。');
    if (found.has('over_limit')) return refuse('over_limit', '这是拖牵，已开启避开拖牵。');
    if (found.size === 0) return refuse('unreachable', '当前设置下没有连到这里的路线。');
    if (found.has('unreachable')) liftTopWarning = LIFT_TOP_WARNING;
  }

  // 6. The way there. The shortest one may cut across a trap; then the shortest one that does not.
  const onTrap = (r: RouteResult) => r.edgeIds.some((id) => pistes.get(id) === 'trap');
  const offTraps = (from: string, to: string, departAtMinutes: number): { route: RouteResult; detoured: boolean } => {
    const route = findRoute(graph, from, to, { ...options, departAtMinutes });
    if (!route.ok || !onTrap(route)) return { route, detoured: false };
    return { route: findRoute(graph, from, to, { ...withoutTraps(options, trapsOf(pistes)), departAtMinutes }), detoured: true };
  };
  const { route, detoured } = offTraps(fromNodeId, dest.nodeId, nowMinutes);
  if (detoured && (!route.ok || onTrap(route))) return refuse('trap', '去这里要经过回不来的雪道。');
  if (!route.ok) {
    return refuse(route.failure?.code ?? 'disconnected', failureMessage(route.failure, options));
  }

  // 7. And home again, from where the visit ends. For a run that is its bottom, not the top the route leads to.
  const leaveFrom = (dest.kind === 'piste' && dest.endNodeId) || dest.nodeId;
  if (computeReturnToUCPA(graph, leaveFrom, options, MIDDAY).primary === null && leaveFrom !== HOME_NODE) {
    return refuse('trap', '到了以后，按当前选择的水平没有回 UCPA 1600 的路。');
  }
  const onlyByGuess = '从这里回来只能坐缆车下行，下行时刻未核实。';
  if (isUnverifiedDownloadRoute(graph, route, options) || isUnverifiedDownloadRoute(graph, { ...route, to: leaveFrom }, options)) {
    return refuse('unverified_download', onlyByGuess);
  }
  // At the slow end, and for a run with the time to ski it. The run itself has to work as well: one of its pieces may
  // hang on a connector that is closed today or that drops into a trap.
  const tooLate = '现在出发，到达后将赶不上回 UCPA 1600 的末班缆车或班车。';
  const topMinutes = nowMinutes + route.minutesRange[1];
  if (topMinutes >= HOME_BY) return refuse('too_late', tooLate);
  const down = leaveFrom === dest.nodeId ? null : offTraps(dest.nodeId, leaveFrom, topMinutes).route;
  if (down !== null && (!down.ok || onTrap(down))) return refuse('unreachable', '当前设置下没有连到这里的路线。');
  const arrivalMinutes = topMinutes + (down?.minutesRange[1] ?? 0);
  const returnPlan = computeReturnToUCPA(graph, leaveFrom, options, arrivalMinutes);
  if (arrivalMinutes >= HOME_BY || returnPlan.primary === null) {
    return refuse('too_late', tooLate);
  }
  // There was a better way at midday; at that hour only the ride down is left.
  if (returnPlan.primary.usesDownload) return refuse('unverified_download', onlyByGuess);

  return { kind: 'route', route, returnPlan, descent: down, liftTopWarning, trapClusterIds: trapClusterEdgeIds(graph, options) };
}

/**
 * Where someone standing on a piste starts from: its downhill end. Never the top of the run, which would send them
 * back up a slope they are already on.
 */
export function originNodeForPisteEdge(graph: SkiGraph, edgeId: string): string | null {
  return graph.edges.find((e) => e.id === edgeId && e.kind === 'piste')?.to ?? null;
}

/** The same folding as `fold` in scripts/build-map-v3.py: no accents, no case, no punctuation. */
function fold(text: string): string {
  const plain = text.replace(/œ/gi, 'oe').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  return (plain.match(/[a-z0-9\u4e00-\u9fff]+/g) ?? []).join(' ');
}

/** Names that start with the query, then names that contain it, then everything else about the place. */
export function searchDestinations(list: readonly DestinationItem[], query: string): DestinationItem[] {
  const wanted = fold(query);
  if (wanted === '') return [];
  const tiers: [DestinationItem[], DestinationItem[], DestinationItem[]] = [[], [], []];
  for (const item of list) {
    const name = fold(item.name);
    if (name.startsWith(wanted)) tiers[0].push(item);
    else if (name.includes(wanted)) tiers[1].push(item);
    else if (item.search.includes(wanted)) tiers[2].push(item);
  }
  return tiers.flat();
}

const PARIS_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Minutes since midnight on the mountain, whatever the time zone of the phone. */
export function parisNowMinutes(nowMs: number = Date.now()): number {
  const parts = PARIS_TIME.formatToParts(nowMs);
  const read = (type: 'hour' | 'minute') => Number(parts.find((p) => p.type === type)?.value);
  return read('hour') * 60 + read('minute');
}
