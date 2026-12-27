/**
 * Offline route engine. Pure functions over the static graph: no clock, no network, no storage.
 *
 * Fail-closed rules live in exactly one place, `refusal()`. Everything else builds on it.
 */
import type {
  AltitudePoint,
  BlockingItem,
  DecodeResult,
  FlatFlag,
  GpsCandidate,
  GpsMatchResult,
  HubPoint,
  JunctionAlert,
  MaxGrade,
  MeetupPlan,
  PisteGrade,
  ReturnPlan,
  RouteFailure,
  RouteOptions,
  RouteResult,
  RouteStep,
  RouteSuggestion,
  SharedMeetup,
  SkiDisplay,
  SkiEdge,
  SkiGraph,
  SkiNode,
} from './types.ts';

/* ---------------------------- tunables ---------------------------------- */

export const HOME_HUB = 'ucpa-1600';
/** Lifts without a verified closing time are planned as if they closed at 16:00 or earlier. */
export const UNVERIFIED_CLOSE = 16 * 60;
export const BUFFER_FROM = 15 * 60;
export const CONSERVATIVE_FROM = 15 * 60 + 45;
/** Earliest sunset of the season, computed for 45.57 N on 21 December. */
export const EARLIEST_SUNSET = 16 * 60 + 50;
/** Be off the snow by here (Gate 1: 30 minutes before sunset). */
export const HOME_BY = EARLIEST_SUNSET - 30;
const SAFETY_BUFFER = 20;
const QUEUE_MIN = 4;
const BUS_WAIT_MIN = 15;
/** Slow-end factor for the honest range and for every deadline. */
const SLOW = 1.4;
const QUICK = 0.85;
const NAVETTE_LAST = 21 * 60 + 30;
/** Less slack than this before the latest departure is `tight`. */
const TIGHT_MIN = 10;
/** Minutes of extra cost per metre climbed on foot: ski boots, board on the shoulder. */
const CLIMB_COST = 1.6;
/** 420 m and about 105 m up from the bus terminus to UCPA. The way home from a bus, not part of a ski day. */
const BOOT_HIKE = 'walk-ucpa-1600-arc-1600-front';
const HIKE_COST = 10;
const BUS_TERMINUS = 'arc-1600-front';
/** Dead ends that lose less height than this are stubs in the map data; you can walk back up. */
const NO_RETURN_LOSS_M = 25;
/** Where a run ends, a no-return run starting this close below is one careless slide away. */
const OVERSHOOT_M = 150;
/** A walk that climbs this much is always its own instruction. */
const CLIMB_STEP_M = 6;

const RANK: Record<PisteGrade, number> = { green: 0, blue: 1, red: 2, black: 3, natur: 4, unknown: Infinity };
const CAP: Record<MaxGrade, number> = { green: 0, blue: 1, red: 2, black: 3 };
/** Average m/min including short stops, by the skier's ceiling. Estimates, not measurements. */
const PACE: Record<MaxGrade, number> = { green: 100, blue: 160, red: 240, black: 300 };

const GRADE_ZH: Record<PisteGrade, string> = {
  green: '绿道', blue: '蓝道', red: '红道', black: '黑道', natur: '未压雪的 Natur’ 道', unknown: '等级不明的雪道',
};
const LIFT_ZH: Record<NonNullable<SkiEdge['liftType']>, string> = {
  gondola: '厢式缆车', cable_car: '大型缆车', chair_lift: '吊椅', mixed_lift: '混合缆车', funicular: '缆索铁路',
  drag_lift: '拖牵', magic_carpet: '魔毯', unknown: '类型不明的缆车',
};

/* ------------------------------ index ------------------------------------ */

interface NoReturn {
  /** See computeNoReturnEdgeIds. */
  ids: Set<string>;
  /** The edges of `ids` that leave a place you can still get home from, and lose real height. */
  forks: Set<string>;
}
interface Index {
  graph: SkiGraph;
  nodes: Map<string, SkiNode>;
  hubs: Map<string, HubPoint>;
  hubByNode: Map<string, HubPoint>;
  edges: Map<string, SkiEdge>;
  out: Map<string, SkiEdge[]>;
  inc: Map<string, SkiEdge[]>;
  /** By rule set. */
  noReturn: Map<string, NoReturn>;
}
const cache = new WeakMap<SkiGraph, Index>();

function indexOf(graph: SkiGraph): Index {
  const hit = cache.get(graph);
  if (hit) return hit;
  // The pack stores each long sentence once; from here on every edge carries the real text.
  const text = (dict: Record<string, string> | undefined, key: string | null) => (key === null ? null : (dict?.[key] ?? key));
  const edges = graph.edges.map((e) => ({
    ...e,
    hazardNote: text(graph.meta.hazardNotes, e.hazardNote),
    closesAtSource: text(graph.meta.closesAtSources, e.closesAtSource),
  }));
  const ix: Index = {
    graph,
    nodes: new Map(graph.nodes.map((n) => [n.id, n])),
    hubs: new Map(graph.hubs.map((h) => [h.id, h])),
    hubByNode: new Map(graph.hubs.map((h) => [h.nodeId, h])),
    edges: new Map(edges.map((e) => [e.id, e])),
    out: new Map(),
    inc: new Map(),
    noReturn: new Map(),
  };
  for (const e of edges) {
    ix.out.set(e.from, [...(ix.out.get(e.from) ?? []), e]);
    ix.inc.set(e.to, [...(ix.inc.get(e.to) ?? []), e]);
  }
  cache.set(graph, ix);
  return ix;
}

function resolve(ix: Index, place: string): string | null {
  const hub = ix.hubs.get(place);
  if (hub) return hub.nodeId;
  return ix.nodes.has(place) ? place : null;
}
const placeName = (ix: Index, id: string): string | null =>
  ix.hubs.get(id)?.shortName ?? ix.hubByNode.get(id)?.shortName ?? ix.nodes.get(id)?.name ?? null;

/** Both directions of one physical facility share the part before `~`. */
const facility = (edgeId: string) => edgeId.split('~')[0]!;

/* --------------------------- the only gate -------------------------------- */

type Refusal = BlockingItem['reason'] | 'mode' | 'data';

interface Rules {
  cap: number;
  avoidDrag: boolean;
  natur: boolean;
  closed: Set<string>;
  download: boolean;
  navette: boolean;
  noPistes: boolean;
}

function rulesOf(o: RouteOptions, navette: boolean): Rules {
  return {
    cap: CAP[o.maxGrade] ?? CAP.green, // garbage in = easiest ceiling
    avoidDrag: o.avoidDragLifts !== false,
    natur: o.includeNatur === true && o.maxGrade === 'black',
    closed: new Set((o.closedEdgeIds ?? []).map(facility)),
    download: o.allowPedestrianDownload === true,
    navette,
    noPistes: o.transportOnly === true,
  };
}

/** null = allowed. */
function refusal(e: SkiEdge, r: Rules): Refusal | null {
  if (r.closed.has(facility(e.id))) return 'closed';
  switch (e.kind) {
    case 'walk':
      // A "walk" that slides downhill onto a run is as hard as that run. On foot only, it is just a walk.
      return e.grade !== null && !r.noPistes && RANK[e.grade] > r.cap ? 'grade' : null;
    case 'navette':
      return r.navette ? null : 'mode';
    case 'lift':
      if (e.direction !== 'verified' || e.liftType === null || e.liftType === 'unknown') return 'data';
      if (e.liftType === 'magic_carpet') return 'mode';
      if (e.liftType === 'drag_lift' && r.avoidDrag) return 'drag_lift';
      if (e.isDownload) return r.download && e.pedestrianDown === 'yes' ? null : 'mode';
      return null;
    case 'piste': {
      if (r.noPistes) return 'mode';
      if (e.direction !== 'verified' || e.grade === null || e.grade === 'unknown') return 'data';
      if (e.grade === 'natur') return r.natur ? null : 'natur';
      if (RANK[e.grade] > r.cap) return 'grade';
      // Gate 1, A5: ungroomed runs never enter a green or blue route, whatever their colour.
      if ((e.groomed === 'no' || e.mogul) && r.cap < CAP.red) return 'grade';
      return null;
    }
    default:
      return 'data';
  }
}

/**
 * The gate above, read-only, with the bus and lift downloads switched on. For colouring the map: a second
 * copy of these rules would sooner or later light up a run the router refuses.
 */
export function refusalUnder(options: RouteOptions): (e: SkiEdge) => Refusal | null {
  const rules = rulesOf(withAids(options), true);
  return (e) => refusal(e, rules);
}

/* ---------------------------- time model ---------------------------------- */

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}
export function toClock(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
/** The time we dare plan with, never later than what is posted. */
export function planningClose(e: SkiEdge): number | null {
  if (e.kind !== 'lift') return null;
  const posted = e.closesAt === null ? UNVERIFIED_CLOSE : toMinutes(e.closesAt);
  return e.closesAtVerified ? posted : Math.min(posted, UNVERIFIED_CLOSE);
}

function edgeMinutes(e: SkiEdge, o: RouteOptions): number {
  if (e.kind === 'lift') return (e.minutes ?? 10) + QUEUE_MIN;
  if (e.kind === 'navette') return (e.minutes ?? 30) + BUS_WAIT_MIN;
  if (e.kind === 'walk') return e.minutes ?? e.lengthM / 60;
  let t = e.lengthM / (PACE[o.maxGrade] ?? PACE.green);
  if (e.mogul) t *= 1.6;
  if (o.equipment === 'snowboard' && e.flat === 'yes') t += Math.min(e.lengthM, 300) / 50;
  if (o.equipment === 'snowboard' && e.flat === 'possible') t += Math.min(e.lengthM, 150) / 75;
  return t;
}
/** Preference on top of time: what we would rather not send people through. */
function reluctance(e: SkiEdge, o: RouteOptions): number {
  let p = e.kind === 'lift' ? 2 : 0;
  if (e.kind === 'walk') {
    p = e.lengthM / 100;
    // By bus or on foot the hike up to UCPA is simply the last leg. On a ski day it must not beat a chairlift.
    const hike = facility(e.id) === BOOT_HIKE;
    if (!(hike && (o.transportOnly === true || o.allowNavetteFallback === true))) {
      p += Math.max(0, -(e.dropM ?? 0)) * CLIMB_COST;
      if (hike) p += HIKE_COST; // downhill too: ski to the front instead of walking down the road
    }
  }
  if (e.kind === 'piste') {
    if (RANK[e.grade ?? 'unknown'] >= RANK.red) p += 0.5; // not worth a red sign to save seconds
    if (e.mogul) p += 4;
    if (e.grade === 'natur') p += 6;
    if (o.equipment === 'snowboard') p += e.flat === 'yes' ? 6 : e.flat === 'possible' ? 1 : 0;
  }
  return p;
}

/* ----------------------------- Dijkstra ----------------------------------- */

interface HeapItem { cost: number; node: string }
class Heap {
  private a: HeapItem[] = [];
  get size() {
    return this.a.length;
  }
  push(item: HeapItem) {
    const a = this.a;
    let i = a.push(item) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (a[up]!.cost <= item.cost) break;
      a[i] = a[up]!;
      i = up;
    }
    a[i] = item;
  }
  pop(): HeapItem | undefined {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length > 0 && last) {
      let i = 0;
      for (;;) {
        let k = 2 * i + 1;
        if (k >= a.length) break;
        if (k + 1 < a.length && a[k + 1]!.cost < a[k]!.cost) k++;
        if (a[k]!.cost >= last.cost) break;
        a[i] = a[k]!;
        i = k;
      }
      a[i] = last;
    }
    return top;
  }
}

interface SearchTweaks {
  navette: boolean;
  /** Extra cost per lift facility or for all lifts. */
  penalty?: (e: SkiEdge) => number;
  /** Minutes only, no preferences. */
  fastest?: boolean;
}

function shortest(ix: Index, from: string, to: string, o: RouteOptions, tw: SearchTweaks): SkiEdge[] | null {
  const rules = rulesOf(o, tw.navette);
  const run = (weightless: boolean): SkiEdge[] | null => {
    const best = new Map<string, { cost: number; clock: number; via: SkiEdge | null }>();
    const done = new Set<string>();
    const heap = new Heap();
    best.set(from, { cost: 0, clock: o.departAtMinutes ?? 0, via: null });
    heap.push({ cost: 0, node: from });
    while (heap.size > 0) {
      const { node } = heap.pop()!;
      if (done.has(node)) continue;
      done.add(node);
      if (node === to) break;
      const here = best.get(node)!;
      for (const e of ix.out.get(node) ?? []) {
        if (done.has(e.to) || refusal(e, rules)) continue;
        const minutes = edgeMinutes(e, o);
        if (o.departAtMinutes !== undefined) {
          const close = planningClose(e);
          if (close !== null && here.clock + QUEUE_MIN > close) continue;
          if (e.kind === 'navette' && here.clock > NAVETTE_LAST) continue;
        }
        const cost = here.cost + minutes + (weightless ? 0 : reluctance(e, o) + (tw.penalty?.(e) ?? 0));
        if (cost < (best.get(e.to)?.cost ?? Infinity)) {
          best.set(e.to, { cost, clock: here.clock + minutes, via: e });
          heap.push({ cost, node: e.to });
        }
      }
    }
    if (!best.has(to)) return null;
    const path: SkiEdge[] = [];
    for (let n = to; n !== from; ) {
      const via = best.get(n)!.via!;
      path.unshift(via);
      n = via.from;
    }
    return path;
  };
  if (tw.fastest) return run(true);
  // With a clock, the pleasant path can miss a lift that the fastest one would catch.
  return run(false) ?? (o.departAtMinutes === undefined ? null : run(true));
}

function flood(ix: Index, start: string, rules: Rules, way: 'forward' | 'backward', allow: (e: SkiEdge) => boolean = () => true): Set<string> {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const n = queue.pop()!;
    for (const e of (way === 'forward' ? ix.out : ix.inc).get(n) ?? []) {
      const next = way === 'forward' ? e.to : e.from;
      if (!seen.has(next) && !refusal(e, rules) && allow(e)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

/** All nodes reachable from (or able to reach) a place. Ignores the clock. */
export function reachableFrom(
  graph: SkiGraph,
  place: string,
  options: RouteOptions,
  way: 'forward' | 'backward' = 'forward',
): Set<string> {
  const ix = indexOf(graph);
  const start = resolve(ix, place);
  if (start === null) return new Set();
  return flood(ix, start, rulesOf(options, options.allowNavetteFallback === true), way);
}

/** Every aid the resort offers without skiing harder: the bus, and riding whitelisted lifts down. */
const withAids = (o: RouteOptions): RouteOptions => ({ ...o, allowNavetteFallback: true, allowPedestrianDownload: true });

/**
 * Pistes these options allow, but from whose end nothing leads back to UCPA: no run, lift, bus or ride
 * down. Bois de Saule on blue is the classic one: same colour as the way home, and it ends in the valley.
 */
export function computeNoReturnEdgeIds(graph: SkiGraph, options: RouteOptions): Set<string> {
  return noReturnIn(indexOf(graph), options).ids;
}
function noReturnIn(ix: Index, options: RouteOptions): NoReturn {
  const rules = rulesOf(withAids(options), true);
  const key = [rules.cap, rules.avoidDrag, rules.natur, rules.noPistes, ...[...rules.closed].sort()].join('|');
  const hit = ix.noReturn.get(key);
  if (hit) return hit;
  const canGetHome = flood(ix, resolve(ix, HOME_HUB)!, rules, 'backward');
  const ids = new Set<string>();
  for (const e of ix.edges.values()) if (e.kind === 'piste' && !refusal(e, rules) && !canGetHome.has(e.to)) ids.add(e.id);
  const eleOf = (id: string) => ix.nodes.get(id)?.ele ?? 0;
  const forks = new Set<string>();
  for (const id of ids) {
    const e = ix.edges.get(id)!;
    if (!canGetHome.has(e.from)) continue;
    const lowest = Math.min(...[...flood(ix, e.to, rules, 'forward')].map(eleOf));
    if (eleOf(e.from) - lowest >= NO_RETURN_LOSS_M) forks.add(id);
  }
  const result = { ids, forks };
  ix.noReturn.set(key, result);
  return result;
}

/* ------------------------------ steps ------------------------------------- */

const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`);
const worstFlat = (a: FlatFlag, b: FlatFlag): FlatFlag => {
  const order: FlatFlag[] = ['no', 'unknown', 'possible', 'yes'];
  return order[Math.max(order.indexOf(a), order.indexOf(b))]!;
};

function titleOf(s: RouteStep): string {
  switch (s.kind) {
    case 'piste': {
      const what = `${GRADE_ZH[s.grade ?? 'unknown']}${s.name ? ` ${s.name}` : '连接段'}`;
      const drop = s.dropM >= 5 ? `，落差 ${Math.round(s.dropM)} m` : '，基本是平的';
      return `滑${what}（${km(s.lengthM)}${drop}）`;
    }
    case 'lift':
      return `坐${LIFT_ZH[s.liftType ?? 'unknown']} ${s.name ?? ''}${s.isDownload ? ' 下行' : ''}（约 ${Math.round(s.minutes)} 分钟，含排队）`;
    case 'navette':
      return `坐免费 Navette 到 ${s.toName ?? '下一站'}（约 ${Math.round(s.minutes)} 分钟，含等车）`;
    case 'walk': {
      const climb = s.climbM >= 5 ? `，上坡 ${Math.round(s.climbM)} m` : '';
      return `${s.toName ? `步行到 ${s.toName}` : '步行换道'}（${km(s.lengthM)}${climb}）`;
    }
  }
}

const climbOf = (e: SkiEdge) => (e.kind === 'walk' ? Math.max(0, -e.dropM) : 0);
/** A few metres of snow between two drawn lines. Anything reviewed by hand or uphill has to be said out loud. */
const isMinorWalk = (e: SkiEdge) => e.kind === 'walk' && e.connection !== 'reviewed' && e.lengthM <= 40 && climbOf(e) < CLIMB_STEP_M;

function buildSteps(ix: Index, path: SkiEdge[], o: RouteOptions): RouteStep[] {
  const steps: RouteStep[] = [];
  const add = (s: RouteStep, e: SkiEdge) => {
    s.lengthM += e.lengthM;
    s.dropM += e.dropM;
    s.climbM += climbOf(e);
    s.minutes += edgeMinutes(e, o);
    s.edgeIds.push(e.id);
    s.toName = placeName(ix, e.to);
    if (e.kind === 'piste') {
      s.flat = worstFlat(s.flat, e.flat);
      s.mogul ||= e.mogul;
    }
    if (e.hazardNote && !s.hazards.includes(e.hazardNote)) s.hazards.push(e.hazardNote);
  };
  const open = (e: SkiEdge): RouteStep => ({
    kind: e.kind, title: '', name: e.kind === 'walk' ? null : e.name, grade: e.kind === 'piste' ? e.grade : null, liftType: e.liftType, isDownload: e.isDownload,
    fromName: placeName(ix, e.from), toName: null, lengthM: 0, dropM: 0, climbM: 0, minutes: 0, flat: 'no', mogul: false,
    hazards: [], junctions: [], edgeIds: [],
  });
  for (const e of path) {
    let s = steps[steps.length - 1];
    if (s && e.kind === 'piste' && s.kind === 'piste') {
      // Same sign on the pole = same instruction.
      const sameRun = s.name === e.name && s.grade === e.grade;
      // A short link that is no harder is just part of the run you are on.
      const link = e.lengthM <= (e.name === null ? 150 : 60) && RANK[e.grade ?? 'unknown'] <= RANK[s.grade ?? 'unknown'];
      if (sameRun || link) {
        add(s, e);
        continue;
      }
    }
    // Crossing a few metres of snow between two drawn lines is not an instruction.
    if (s?.kind === 'piste' && isMinorWalk(e) && s.climbM + climbOf(e) < CLIMB_STEP_M) {
      add(s, e);
      continue;
    }
    if (s && e.kind === 'walk' && s.kind === 'walk') {
      add(s, e);
      continue;
    }
    s = open(e);
    add(s, e);
    steps.push(s);
  }
  // Fold tiny walks that opened a step into whatever follows, and rejoin runs split by a link.
  const out: RouteStep[] = [];
  const join = (into: RouteStep, s: RouteStep) => {
    into.lengthM += s.lengthM;
    into.dropM += s.dropM;
    into.climbM += s.climbM;
    into.minutes += s.minutes;
    into.edgeIds.push(...s.edgeIds);
    into.toName = s.toName;
    into.flat = worstFlat(into.flat, s.flat);
    into.mogul ||= s.mogul;
    for (const h of s.hazards) if (!into.hazards.includes(h)) into.hazards.push(h);
  };
  for (const [i, s] of steps.entries()) {
    const prev = out[out.length - 1];
    const next = steps[i + 1];
    if (s.kind === 'walk' && s.lengthM <= 40 && next && next.climbM + s.climbM < CLIMB_STEP_M && s.edgeIds.every((id) => isMinorWalk(ix.edges.get(id)!))) {
      next.edgeIds.unshift(...s.edgeIds);
      next.minutes += s.minutes;
      next.climbM += s.climbM;
      for (const h of s.hazards) if (!next.hazards.includes(h)) next.hazards.unshift(h);
      next.fromName = s.fromName ?? next.fromName;
      if (next.kind === 'piste') next.lengthM += s.lengthM;
      continue;
    }
    // A few metres of unnamed snow before a named run of the same colour or harder: part of that run.
    if (s.kind === 'piste' && s.name === null && s.lengthM <= 100 && next?.kind === 'piste' && RANK[s.grade ?? 'unknown'] <= RANK[next.grade ?? 'unknown']) {
      next.edgeIds.unshift(...s.edgeIds);
      next.lengthM += s.lengthM;
      next.dropM += s.dropM;
      next.climbM += s.climbM;
      next.minutes += s.minutes;
      for (const h of s.hazards) if (!next.hazards.includes(h)) next.hazards.unshift(h);
      next.flat = worstFlat(next.flat, s.flat);
      next.fromName = s.fromName;
      continue;
    }
    if (prev && prev.kind === 'piste' && s.kind === 'piste' && prev.name !== null && prev.name === s.name && prev.grade === s.grade) join(prev, s);
    else out.push(s);
  }
  const onRoute = new Set(path.map((e) => e.id));
  for (const [i, s] of out.entries()) {
    const next = out[i + 1];
    s.lengthM = Math.round(s.lengthM);
    s.dropM = Math.round(s.dropM);
    s.climbM = Math.round(s.climbM);
    s.minutes = Math.max(1, Math.round(s.minutes));
    s.title = titleOf(s);
    if (s.kind === 'walk' && s.toName === null && next?.kind === 'piste' && next.name) s.title = s.title.replace('步行换道', `步行换到 ${next.name}`);
    if (s.kind === 'piste') s.junctions = junctionsOf(ix, s, onRoute, o, next?.kind !== 'piste');
  }
  // Where one run turns into the next, both see the same fork. Say it once, for the run you turn onto.
  for (let i = 1; i < out.length; i++) {
    const [a, b] = [out[i - 1]!, out[i]!];
    const atStart = new Set(b.junctions.filter((j) => j.atM === 0).map(forkKey));
    a.junctions = a.junctions.filter((j) => j.atM < a.lengthM || !atStart.has(forkKey(j)));
  }
  return out;
}

function metresBetween(a: SkiNode, b: SkiNode): number {
  const perDegree = 111_195;
  return Math.hypot((a.lat - b.lat) * perDegree, (a.lon - b.lon) * perDegree * Math.cos((a.lat * Math.PI) / 180));
}
const forkKey = (j: JunctionAlert) => `${j.name}/${j.grade}`;
const FORK_ORDER: JunctionAlert['reason'][] = ['over_limit', 'no_return', 'harder'];

/**
 * Forks that must not be taken by mistake, at every graph node you ski through, including snapped starts:
 * runs harder than the one you are on, and runs of any colour that do not lead home. The latter are also
 * looked for just below the end of the run: Bois de Saule starts some 120 m past the chairs of Arc 1600,
 * and OSM draws no piste across the village front.
 */
function junctionsOf(ix: Index, step: RouteStep, onRoute: Set<string>, o: RouteOptions, runEnds: boolean): JunctionAlert[] {
  const rank = RANK[step.grade ?? 'unknown'];
  const cap = CAP[o.maxGrade] ?? CAP.green;
  const noReturn = noReturnIn(ix, o).forks;
  const alerts: JunctionAlert[] = [];
  // No left/right: OSM junction geometry is too coarse to bet someone's safety on it.
  const keep = step.name ? `跟着${GRADE_ZH[step.grade ?? 'unknown']} ${step.name} 的牌子` : `沿这段没名字的${GRADE_ZH[step.grade ?? 'unknown']}继续`;
  const look = (node: string, atM: number, hop: boolean) => {
    for (const e of ix.out.get(node) ?? []) {
      if (onRoute.has(e.id)) continue;
      if (e.kind === 'walk' && e.connection === 'derived-snap' && hop) look(e.to, atM, false);
      if (e.kind !== 'piste' || e.grade === null) continue;
      const reason: JunctionAlert['reason'] | null =
        RANK[e.grade] > cap ? 'over_limit' : noReturn.has(e.id) ? 'no_return' : RANK[e.grade] > rank ? 'harder' : null;
      if (reason === null || e.grade === 'green') continue; // no green fork is ever harder, nor (see the tests) a trap
      // The same name on both signs: a warning by name would only confuse.
      if (reason === 'no_return' && e.name !== null && e.name === step.name) continue;
      // At a walk or a snap the same fork shows up under several nodes.
      if (alerts.some((a) => a.name === e.name && a.grade === e.grade)) continue;
      const other = e.name ? `${GRADE_ZH[e.grade]} ${e.name}` : `旁边那条没名字的${GRADE_ZH[e.grade]}`;
      const why = reason === 'no_return' ? '离线图里没有从那边回来的路。' : '';
      alerts.push({ atM: Math.round(atM), name: e.name, grade: e.grade, reason, text: `岔口：${keep}，不要进${other}。${why}` });
    }
  };
  let at = 0;
  for (const id of step.edgeIds) {
    const e = ix.edges.get(id)!;
    look(e.from, at, true);
    at += e.lengthM;
  }
  const end = ix.edges.get(step.edgeIds[step.edgeIds.length - 1]!)!.to;
  look(end, step.lengthM, true);
  if (runEnds) {
    const here = ix.nodes.get(end)!;
    for (const id of noReturn) {
      const e = ix.edges.get(id)!;
      const start = ix.nodes.get(e.from)!;
      if (e.grade === null || e.grade === 'green' || onRoute.has(id) || start.ele > here.ele + 3 || metresBetween(here, start) > OVERSHOOT_M) continue;
      if (alerts.some((a) => a.name === e.name && a.grade === e.grade)) continue;
      const other = e.name ? `${GRADE_ZH[e.grade]} ${e.name}` : `没名字的${GRADE_ZH[e.grade]}`;
      alerts.push({ atM: step.lengthM, name: e.name, grade: e.grade, reason: 'no_return', text: `到底就停下，不要顺势滑进下面的${other}。离线图里没有从那边回来的路。` });
    }
  }
  return alerts.sort((a, b) => FORK_ORDER.indexOf(a.reason) - FORK_ORDER.indexOf(b.reason) || a.atM - b.atM);
}

/* ------------------------------ results ----------------------------------- */

const emptyResult = (from: string, to: string): RouteResult => ({
  ok: false, from, to, steps: [], edgeIds: [], totalMinutes: 0, minutesRange: [0, 0], pisteM: 0, dropM: 0, liftCount: 0,
  hardestGrade: null, usesNavette: false, usesDownload: false, altitude: [], notes: [], failure: null,
});

function toResult(ix: Index, from: string, to: string, path: SkiEdge[], o: RouteOptions): RouteResult {
  const r = emptyResult(from, to);
  const steps = buildSteps(ix, path, o);
  const total = path.reduce((s, e) => s + edgeMinutes(e, o), 0);
  const runs = path.filter((e) => e.kind === 'piste');
  const lifts = path.filter((e) => e.kind === 'lift');
  const start = resolve(ix, from)!;
  const altitude: AltitudePoint[] = [
    { distanceM: 0, ele: ix.nodes.get(start)?.ele ?? 0, kind: null, grade: null, label: placeName(ix, from) },
  ];
  let d = 0;
  for (const e of path) {
    d += e.lengthM;
    altitude.push({ distanceM: d, ele: ix.nodes.get(e.to)?.ele ?? 0, kind: e.kind, grade: e.grade, label: placeName(ix, e.to) });
  }
  const notes: string[] = [];
  if (o.equipment === 'snowboard' && runs.length > 0) {
    if (runs.some((e) => e.flat === 'yes')) notes.push('这条路有平路，单板要准备单脚蹬一段。');
    else if (runs.some((e) => e.flat === 'possible')) notes.push('这条路可能有平路，具体多长没有可靠数据。');
    if (runs.some((e) => e.flat === 'unknown')) notes.push('这条路有几段的平路情况没有数据。');
  }
  const unsure = [...new Set(lifts.filter((e) => !e.closesAtVerified && !e.isDownload).map((e) => e.name ?? '无名缆车'))];
  if (unsure.length > 0) notes.push(`没有核实过关闭时间，按 16:00 估算：${unsure.join('、')}。`);
  if (lifts.some((e) => e.isDownload)) notes.push('末班下行时间没有核实。上去之前先问工作人员最后一趟几点下来。');
  if (path.some((e) => e.kind === 'navette')) notes.push('班车 20–30 分钟一班，以站牌为准。');
  return {
    ...r, ok: true, steps, edgeIds: path.map((e) => e.id), totalMinutes: Math.round(total),
    minutesRange: [Math.round(total * QUICK), Math.round(total * SLOW)],
    pisteM: Math.round(runs.reduce((s, e) => s + e.lengthM, 0)), dropM: Math.round(runs.reduce((s, e) => s + e.dropM, 0)),
    liftCount: lifts.length,
    hardestGrade: runs.reduce<PisteGrade | null>((w, e) => (w === null || RANK[e.grade!] > RANK[w] ? e.grade : w), null),
    usesNavette: path.some((e) => e.kind === 'navette'), usesDownload: lifts.some((e) => e.isDownload), altitude, notes,
  };
}

/**
 * Strict route search. Never exceeds the options; when nothing fits it says what is in the way
 * and offers only options that are already checked. It never offers a harder grade.
 */
export function findRoute(graph: SkiGraph, from: string, to: string, options: RouteOptions): RouteResult {
  const ix = indexOf(graph);
  const a = resolve(ix, from);
  const b = resolve(ix, to);
  if (a === null || b === null) {
    return {
      ...emptyResult(from, to),
      failure: { code: 'unknown_place', message: '不认识这个地点，请重新选一个。', blocking: [], suggestions: [] },
    };
  }
  const path =
    shortest(ix, a, b, options, { navette: false }) ??
    (options.allowNavetteFallback ? shortest(ix, a, b, options, { navette: true }) : null);
  if (path) {
    const result = toResult(ix, from, to, path, options);
    const now = options.departAtMinutes;
    if (now !== undefined && b !== resolve(ix, HOME_HUB)) {
      const arrival = now + result.minutesRange[1];
      // Going up to a place that can only be left by riding a lift down: is that ride still there on arrival?
      const upLift = path.filter((e) => e.kind === 'lift' && !e.isDownload).at(-1);
      const leaveOnSnowOrBus = { ...options, allowPedestrianDownload: false, allowNavetteFallback: true };
      const stranded = upLift !== undefined && !reachableFrom(graph, b, leaveOnSnowOrBus).has(resolve(ix, HOME_HUB)!);
      const back = computeReturnToUCPA(graph, to, options, arrival);
      if (stranded && (back.status === 'too_late' || back.status === 'after_dark')) {
        return {
          ...emptyResult(from, to),
          failure: {
            code: 'blocked',
            message: `现在上去太晚了。按慢速 ${toClock(arrival)} 才到，要坐缆车才能下来，留不出末班的余量。改天早点去。`,
            blocking: [{ reason: 'closing_time', name: upLift.name, grade: null }],
            suggestions: [{ kind: 'ask_staff', text: '还想上去，先问缆车工作人员最后一趟下行几点。', route: null }],
          },
        };
      }
      if (stranded && back.latestDepartureMinutes !== null) result.notes.unshift(`到了以后最晚 ${toClock(back.latestDepartureMinutes)} 就要坐缆车往下走。`);
      else if (back.status === 'too_late' || back.status === 'after_dark') result.notes.unshift(`按慢速 ${toClock(arrival)} 到，那时已经赶不回 UCPA 了。`);
    }
    if (now !== undefined && now > limitsOf(path, options).dark) result.notes.unshift('按慢速算，这条路滑到一半天就黑了。今天别走。');
    // Getting there is half the question. Say so when the same rules offer no way back.
    if (!reachableFrom(graph, b, options).has(resolve(ix, HOME_HUB)!)) {
      const byLift = reachableFrom(graph, b, { ...options, allowPedestrianDownload: true, allowNavetteFallback: true });
      result.notes.unshift(
        byLift.has(resolve(ix, HOME_HUB)!)
          ? '到了以后，按你选的难度滑不回来，要坐缆车下行或 Navette 回家。出发前先问末班时间。'
          : '到了以后，按你选的难度没有查到回 UCPA 的路。',
      );
    }
    return result;
  }
  return { ...emptyResult(from, to), failure: explain(ix, from, to, a, b, options) };
}

function explain(ix: Index, from: string, to: string, a: string, b: string, o: RouteOptions): RouteFailure {
  const rules = rulesOf(o, false);
  // Loosen everything the user controls, only to see what is in the way. Never shown as a route.
  const loosest: RouteOptions = { maxGrade: 'black', includeNatur: true, avoidDragLifts: false, equipment: o.equipment };
  const probes: RouteOptions[] = [
    { ...o, departAtMinutes: undefined },
    { ...o, departAtMinutes: undefined, closedEdgeIds: [] },
    { ...o, departAtMinutes: undefined, avoidDragLifts: false },
    { ...o, departAtMinutes: undefined, maxGrade: 'red', includeNatur: false },
    { ...o, departAtMinutes: undefined, maxGrade: 'black', includeNatur: false },
    loosest,
  ];
  const blocking: BlockingItem[] = [];
  const put = (item: BlockingItem) => {
    if (!blocking.some((x) => x.reason === item.reason && x.name === item.name && x.grade === item.grade)) blocking.push(item);
  };
  for (const probe of probes) {
    const path = shortest(ix, a, b, probe, { navette: false });
    if (!path) continue;
    for (const e of path) {
      const why = refusal(e, rules);
      if (why && why !== 'mode' && why !== 'data') put({ reason: why, name: e.name, grade: e.grade });
    }
    if (blocking.length === 0 && o.departAtMinutes !== undefined) {
      let clock = o.departAtMinutes;
      for (const e of path) {
        const close = planningClose(e);
        if (close !== null && clock + QUEUE_MIN > close) put({ reason: 'closing_time', name: e.name, grade: null });
        clock += edgeMinutes(e, o);
      }
    }
    break;
  }

  const suggestions: RouteSuggestion[] = [];
  const stillFine = (p: SkiEdge[]) => o.departAtMinutes === undefined || o.departAtMinutes <= latestOf(limitsOf(p, o));
  if (!o.allowNavetteFallback) {
    const p = shortest(ix, a, b, o, { navette: true });
    if (p?.some((e) => e.kind === 'navette') && stillFine(p)) {
      const route = toResult(ix, from, to, p, o);
      suggestions.push({ kind: 'navette', text: `可以坐 Navette，约 ${route.totalMinutes} 分钟。`, route });
    }
  }
  if (!o.allowPedestrianDownload) {
    const down = { ...o, allowPedestrianDownload: true };
    const p = shortest(ix, a, b, down, { navette: false }) ?? shortest(ix, a, b, down, { navette: true });
    const ride = p?.find((e) => e.isDownload);
    if (p && ride && stillFine(p)) {
      const route = toResult(ix, from, to, p, down);
      suggestions.push({ kind: 'pedestrian_download', text: `可以坐 ${ride.name ?? '缆车'} 下来，不用滑。先问工作人员末班下行几点。`, route });
    }
  }
  suggestions.push({ kind: 'ask_staff', text: '找缆车工作人员或雪道巡逻队，他们知道今天哪条能走。', route: null });

  const cap = o.transportOnly ? '只坐车不滑' : `${GRADE_ZH[o.maxGrade] ?? '绿道'}以内`;
  const first = blocking[0];
  const at = first?.name ? ` ${first.name} ` : '一段无名道';
  const message = !first
    ? `${o.transportOnly ? '只坐缆车和步行到不了' : '没有找到能走的路'}。图上这两处没有连起来。`
    : first.reason === 'closed'
      ? `你标记了${at}关闭，绕不过去。`
      : first.reason === 'drag_lift'
        ? `没有避开拖牵的路线，卡在${at}这部拖牵。`
        : first.reason === 'closing_time'
          ? `滑回去来不及了，没关系。${at}那时已经停了，换个方式走。`
          : `没有全程${cap}的路线，卡在${at.trimEnd()}（${GRADE_ZH[first.grade ?? 'unknown']}）。`;
  return { code: first ? 'blocked' : 'disconnected', message, blocking, suggestions };
}

/* ---------------------------- way home ------------------------------------ */

const isLateBackLift = (e: SkiEdge) => e.kind === 'lift' && (e.name === 'Comborcière' || e.name === 'Pré-Saint-Esprit');

/** Latest safe departures for one path, moving slowly. Infinity = that limit does not apply. */
interface Limits {
  /** Every lift still boarded with the safety buffer to spare. */
  lift: number;
  /** Off the snow and at the door by HOME_BY; at the bus stop by then after any run or lift. */
  dark: number;
  /** The last bus. */
  bus: number;
}

/** The one test every plan has to pass, whether it ends at home, at a bus stop or at a meeting point. */
function limitsOf(path: SkiEdge[], o: RouteOptions): Limits {
  const l: Limits = { lift: Infinity, dark: Infinity, bus: Infinity };
  let elapsed = 0;
  let skied = false;
  let rode = false;
  for (const [i, e] of path.entries()) {
    const close = planningClose(e);
    if (close !== null) l.lift = Math.min(l.lift, close - elapsed - QUEUE_MIN * SLOW - SAFETY_BUFFER);
    if (e.kind === 'navette') l.bus = Math.min(l.bus, NAVETTE_LAST - elapsed);
    elapsed += edgeMinutes(e, o) * SLOW;
    skied ||= e.kind === 'piste';
    rode ||= e.kind === 'lift';
    const next = path[i + 1];
    // Riding up and walking home through the village needs no daylight. Chasing a bus by lift does.
    if ((skied && !next) || ((skied || rode) && next?.kind === 'navette')) {
      l.dark = Math.min(l.dark, HOME_BY - elapsed);
      skied = rode = false;
    }
  }
  return l;
}
const latestOf = (l: Limits) => Math.floor(Math.min(l.lift, l.dark, l.bus));

interface Way {
  path: SkiEdge[];
  limits: Limits;
  latest: number;
  /** Lifts, pistes: whatever depends on snow, opening hours and daylight. */
  lifts: SkiEdge[];
  pistes: boolean;
}
function wayOf(path: SkiEdge[] | null, o: RouteOptions): Way | null {
  if (!path) return null;
  const limits = limitsOf(path, o);
  return { path, limits, latest: latestOf(limits), lifts: path.filter((e) => e.kind === 'lift'), pistes: path.some((e) => e.kind === 'piste') };
}

/**
 * Every way home that really uses the bus, best first. Searched stop by stop, so that a lift route which
 * merely looks cheaper can never hide a bus that is still running. Avoids lifts: they are what might be shut.
 */
function waysByBus(ix: Index, start: string, home: string, o: RouteOptions): Way[] {
  const now = o.departAtMinutes ?? 0;
  const terminus = resolve(ix, BUS_TERMINUS)!;
  // Whoever can walk to the terminus is already where every bus goes.
  const onFoot = flood(ix, start, rulesOf(o, false), 'forward', (e) => e.kind === 'walk');
  if (onFoot.has(terminus) || onFoot.has(home)) return [];
  const penalty = (e: SkiEdge) => (e.kind === 'lift' ? 60 : 0);
  const found: { way: Way; cost: number }[] = [];
  for (const stop of ix.hubs.values()) {
    if (!stop.hasNavette || stop.nodeId === terminus) continue;
    for (const fastest of [false, true]) {
      const toStop = shortest(ix, start, stop.nodeId, o, { navette: false, penalty, fastest });
      if (!toStop || toStop.some((e) => e.to === terminus || e.to === home)) continue;
      const spent = toStop.reduce((t, e) => t + edgeMinutes(e, o), 0);
      const ride = shortest(ix, stop.nodeId, home, { ...o, departAtMinutes: now + spent, transportOnly: true }, { navette: true, penalty });
      if (!ride?.some((e) => e.kind === 'navette')) continue;
      const path = [...toStop, ...ride];
      found.push({ way: wayOf(path, o)!, cost: path.reduce((t, e) => t + edgeMinutes(e, o) + penalty(e), 0) });
    }
  }
  return found.sort((a, b) => a.cost - b.cost).map((f) => f.way);
}

type NoBusZone = 'villaroger' | 'peisey';

/** Read off the graph, not off a map rectangle: does every way home need a lift on that side? */
function noBusZone(ix: Index, start: string, home: string, o: RouteOptions): NoBusZone | null {
  const rules = rulesOf(withAids(o), true);
  if (!flood(ix, start, rules, 'forward').has(home)) {
    const side = ix.nodes.get(start)!.side;
    return side === 'villaroger' || side === 'peisey' ? side : null;
  }
  for (const side of ['villaroger', 'peisey'] as const)
    if (!flood(ix, start, rules, 'forward', (e) => e.kind !== 'lift' || e.side !== side).has(home)) return side;
  return null;
}

/** In a village, or a short walk from one: a warm place and a taxi, whatever the hour. */
function inVillage(ix: Index, start: string, o: RouteOptions): boolean {
  const near = flood(ix, start, rulesOf(o, false), 'forward', (e) => e.kind === 'walk');
  if ([...ix.hubs.values()].some((h) => h.roadAccess && near.has(h.nodeId))) return true;
  // The funicular starts in Bourg-Saint-Maurice, next to the railway station.
  return [...near].some((n) => (ix.out.get(n) ?? []).some((e) => e.liftType === 'funicular' && !e.isDownload));
}

/** The same question from outside, for wording: `too_late` reads differently in a village and on the mountain. */
export function startsInVillage(graph: SkiGraph, fromId: string, options: RouteOptions): boolean {
  const ix = indexOf(graph);
  const start = resolve(ix, fromId);
  return start !== null && inVillage(ix, start, options);
}

const RESCUE = '雪道救援 +33 (0)4 79 07 85 66，紧急情况拨 112';

export function computeReturnToUCPA(
  graph: SkiGraph,
  fromId: string,
  options: RouteOptions,
  currentTimeMinutes: number,
): ReturnPlan {
  const ix = indexOf(graph);
  const now = currentTimeMinutes;
  const phase = now >= CONSERVATIVE_FROM ? 'conservative' : now >= BUFFER_FROM ? 'buffer' : 'normal';
  const start = resolve(ix, fromId);
  const home = resolve(ix, HOME_HUB)!;
  const plan: ReturnPlan = {
    phase, status: 'no_route', headline: '', primary: null, backup: null, backupKind: null, latestDepartureMinutes: null, noFreeNavette: false, notes: [],
  };
  if (start === null) return { ...plan, headline: '你离哪个村或缆车最近？先选一个地点。' };
  if (start === home) return { ...plan, status: 'home', headline: '到家了。鞋脱掉，晚饭见。' };

  const back = ix.nodes.get(start)!.side === 'back';
  const zone = noBusZone(ix, start, home, options);
  plan.noFreeNavette = zone !== null;

  // The valley-floor lifts have no bus behind them if they stop, so Bois de l'Ours is preferred all day,
  // and strongly so from 15:00 on.
  const penalty = (e: SkiEdge) => (isLateBackLift(e) ? (phase === 'normal' ? 10 : 45) : 0);
  const inTime = (w: Way | null | undefined): boolean => !!w && now <= w.latest;
  const isWalk = (w: Way | null): boolean => w !== null && w.path.every((e) => e.kind === 'walk');

  const survey = (allowPedestrianDownload: boolean | undefined) => {
    // The bus has its own search, so here "bus allowed" must not make the uphill hike look like a ski day.
    const o: RouteOptions = { ...options, allowPedestrianDownload, allowNavetteFallback: false, departAtMinutes: now };
    const ski = wayOf(shortest(ix, start, home, o, { navette: false, penalty }), o);
    const quick = wayOf(shortest(ix, start, home, o, { navette: false, fastest: true }), o);
    const foot = wayOf(shortest(ix, start, home, { ...o, transportOnly: true }, { navette: false }), o);
    const buses = waysByBus(ix, start, home, o);
    return {
      o, ski, foot,
      /** Not the nicest way home, but one that is still in time when the nicest is not. */
      spare: [quick, foot].find(inTime) ?? null,
      /** Reached on skis or on foot; no lift can shut in front of it. */
      bus: buses.find((w) => inTime(w) && w.lifts.length === 0) ?? null,
      liftBus: buses.find((w) => inTime(w) && w.lifts.length > 0) ?? null,
      all: [ski, quick, foot, ...buses].filter((w) => w !== null),
    };
  };
  type Survey = ReturnType<typeof survey>;
  const usable = (s: Survey) => inTime(s.ski) || s.spare || s.bus || s.liftBus;
  let s = survey(options.allowPedestrianDownload);
  if (!usable(s) && options.allowPedestrianDownload !== true) {
    // Riding a lift down is easier than anything the skier ruled out, so offer it unasked.
    const withRide = survey(true);
    if (usable(withRide) || s.all.length === 0) s = withRide;
  }
  const { o } = s;
  const result = (w: Way) => toResult(ix, fromId, HOME_HUB, w.path, o);
  const limit = (w: Way) => (w.pistes || w.lifts.length > 0 ? w.latest : null);

  const useBus = (w: Way) => {
    plan.status = 'navette';
    plan.primary = result(w);
    plan.latestDepartureMinutes = limit(w);
    const at = w.path.findIndex((e) => e.kind === 'navette');
    const stop = ix.hubByNode.get(w.path[at]!.from);
    const before = w.path.slice(0, at);
    const by = plan.latestDepartureMinutes === null ? '' : `最晚 ${toClock(plan.latestDepartureMinutes)} 动身。`;
    const place = stop?.shortName ?? '班车站';
    const ride = before.find((e) => e.kind === 'lift');
    if (ride?.isDownload) plan.headline = `先坐缆车下行，再到 ${place} 坐 Navette。${by}`;
    else if (ride && zone) plan.headline = `先坐缆车翻回 ${place}，再改坐 Navette。${by}缆车一停就走不了。`;
    else if (ride) plan.headline = `先坐 ${ride.name ?? '缆车'}，再到 ${place} 坐 Navette。${by}`;
    else if (phase === 'conservative' && back) plan.headline = `现在往回走吧。最后一趟留给回家的路：去 ${place} 坐 Navette。${by}`;
    else plan.headline = `一路滑回家来不及了，没关系。我们${before.some((e) => e.kind === 'piste') ? '滑到' : '去'} ${place}，坐 Navette 回家。${by}`;
    plan.notes.push('下车的 Gare Routière 离 UCPA 约 420 m，一路上坡。扛着板走，留足约 17 分钟。');
    if (stop?.id === 'arc-2000-bowl' && stop.note) plan.notes.push(stop.note);
    if (plan.primary.usesDownload) plan.notes.push('先坐缆车下行。现在就去问末班下行几点，别等。');
  };
  const useWalk = (w: Way) => {
    plan.status = 'walk_home';
    plan.primary = result(w);
    const climb = w.path.reduce((t, e) => t + climbOf(e), 0);
    plan.headline = `走回去就行，约 ${plan.primary.totalMinutes} 分钟${climb >= 5 ? `，上坡 ${Math.round(climb)} m` : ''}。`;
    plan.notes.push(now > HOME_BY ? '天黑了，走有灯的路，别上雪道。' : '走人行的路，别逆着雪道往上爬。');
  };
  const useSki = (w: Way) => {
    const tight = w.latest - now < TIGHT_MIN;
    plan.status = tight ? 'tight' : 'on_time';
    plan.primary = result(w);
    plan.latestDepartureMinutes = w.latest;
    const by = `最晚 ${toClock(w.latest)} 动身。`;
    const how = w.lifts.length === 0 ? '往家滑就到，不用再坐缆车。' : w.pistes ? '' : '坐缆车上去，再走一小段就到。';
    plan.headline = tight ? `现在就走，余量很小。${how}${by}` : phase === 'normal' ? `${how}${by}` : `该往回走了。${how}${by}`;
  };
  const setBackup = (w: Way | null, kind: ReturnPlan['backupKind']) => {
    if (!w) return;
    plan.backup = result(w);
    plan.backupKind = kind;
  };

  const walk = [s.foot, s.ski].find(isWalk) ?? null;
  const { ski, bus } = s;
  if (ski && isWalk(ski)) useWalk(ski);
  else if (ski && inTime(ski)) {
    if (phase === 'conservative' && back && ski.lifts.length > 0 && bus) {
      useBus(bus);
      setBackup(ski, 'ski_unverified');
    } else {
      useSki(ski);
      setBackup(bus ?? s.liftBus, 'navette');
      if (walk) plan.notes.push(`不想再坐缆车也行：走回去约 ${Math.round(walk.path.reduce((t, e) => t + edgeMinutes(e, o), 0))} 分钟，一路上坡。`);
    }
  } else if (walk) useWalk(walk);
  else if (bus) useBus(bus);
  else if (s.spare && (s.spare.latest - now >= TIGHT_MIN || !s.liftBus)) {
    useSki(s.spare);
    setBackup(s.liftBus, 'navette');
  } else if (s.liftBus) useBus(s.liftBus);
  else {
    // With every aid allowed and no clock, is there a way? Then the only problem is the hour.
    const possible = flood(ix, start, rulesOf(withAids(options), true), 'forward').has(home);
    const village = inVillage(ix, start, options);
    // Everything but daylight would still work, or daylight is gone altogether.
    const onlyDark = now > HOME_BY || s.all.some((w) => now <= Math.min(w.limits.lift, w.limits.bus) && now > w.limits.dark);
    plan.status = !possible ? 'no_route' : onlyDark && !village ? 'after_dark' : 'too_late';
    if (plan.status === 'no_route') plan.headline = '按你选的难度，没有查到回 UCPA 的路。先别往下滑，问缆车工作人员。';
    else if (plan.status === 'after_dark')
      plan.headline =
        now > HOME_BY
          ? '天黑了，别再往下滑。待在有人或避风的地方，打雪道救援 +33 (0)4 79 07 85 66，紧急情况拨 112。'
          : '按慢速算，天黑前已经留不出滑下山的余量。别自己往下滑，现在就找缆车工作人员或巡逻队，也可以打雪道救援 +33 (0)4 79 07 85 66。';
    else {
      // Our caution rules it out, not the timetable: still name it. Never when it would end in the dark.
      const late = s.all.find((w) => now <= w.limits.dark && now <= w.limits.bus) ?? null;
      setBackup(late, 'ski_late');
      const first = late?.lifts[0]?.name;
      plan.headline = first
        ? `按安全余量已经来不及了。现在就去 ${first} 站问工作人员还开不开，坐不上就请他们帮忙安排下山。`
        : village
          ? '按我们查到的时间，缆车和班车都赶不上了。先看站牌或问工作人员；不行就留在室内，叫出租车，或打给 UCPA。'
          : '滑回去来不及了。现在就找缆车工作人员，请他们帮忙安排下山。';
    }
  }

  if (zone) {
    plan.notes.push(
      zone === 'villaroger'
        ? 'Villaroger 没有到 1600 的免费班车。错过缆车就只能叫出租车，路很远。'
        : 'Peisey-Vallandry 没有到 1600 的免费班车。错过缆车就只能叫出租车。',
    );
    if (now >= 12 * 60 && plan.primary) plan.notes.push('午后别在这边久留，给连坐的缆车留出余量。');
  }
  if (back && phase !== 'normal' && plan.primary)
    plan.notes.push('别顺着 Vallée de l’Arc 滑过 Arc 1950，再往下是谷底的 Comborcière，离家更远。');
  if (!plan.primary) plan.notes.push(`${RESCUE}，UCPA 客服 +33 (0)1 80 30 12 30。`);
  return plan;
}

/* ------------------------------ meetups ------------------------------------ */

const GETS_HOME: ReturnPlan['status'][] = ['home', 'walk_home', 'on_time', 'tight', 'navette'];

/**
 * Where can two squads meet and both still get home? The squads may start in different places.
 * A hub is dropped, not merely ranked lower, when either squad could miss a lift on the way there,
 * or could not start home safely after `dwellMinutes` together.
 */
export function computeMeetupPlans(
  graph: SkiGraph,
  startAId: string,
  squadAOptions: RouteOptions,
  squadBOptions: RouteOptions,
  currentTimeMinutes: number,
  startBId: string = startAId,
  dwellMinutes = 15,
): MeetupPlan[] {
  const ix = indexOf(graph);
  const now = currentTimeMinutes;
  const [startA, startB] = [resolve(ix, startAId), resolve(ix, startBId)];
  const plans: MeetupPlan[] = [];
  for (const hub of graph.hubs) {
    if (!hub.meetup || (hub.nodeId === startA && hub.nodeId === startB)) continue;
    const outbound = (from: string, options: RouteOptions): RouteResult | null => {
      const o = { ...options, departAtMinutes: now };
      const r = findRoute(graph, from, hub.id, o);
      return r.ok && now <= latestOf(limitsOf(r.edgeIds.map((id) => ix.edges.get(id)!), o)) ? r : null;
    };
    const routeA = outbound(startAId, squadAOptions);
    const routeB = routeA && outbound(startBId, squadBOptions);
    if (!routeA || !routeB) continue;
    const etaA = now + routeA.totalMinutes;
    const etaB = now + routeB.totalMinutes;
    // Plan on the slow end for whoever takes longer, so nobody stands in the cold.
    const meetAt = Math.ceil((now + Math.max(routeA.minutesRange[1], routeB.minutesRange[1])) / 5) * 5;
    const leaveAt = meetAt + Math.max(0, dwellMinutes);
    const returnA = computeReturnToUCPA(graph, hub.id, squadAOptions, leaveAt);
    const returnB = computeReturnToUCPA(graph, hub.id, squadBOptions, leaveAt);
    if (!GETS_HOME.includes(returnA.status) || !GETS_HOME.includes(returnB.status)) continue;
    // Without a lift or a run on the way back there is no hard limit; dusk still ends the meeting.
    const slack = Math.min(...[returnA, returnB].map((p) => (p.latestDepartureMinutes ?? HOME_BY) - leaveAt));
    if (slack < 0) continue;
    const wait = Math.abs(etaA - etaB);
    const firstSquad = wait <= 2 ? 'same' : etaA < etaB ? 'A' : 'B';
    plans.push({
      hub, meetAtMinutes: meetAt, etaA, etaB, firstSquad, waitMinutes: wait, routeA, routeB, dwellMinutes: leaveAt - meetAt, returnA, returnB,
      returnMarginMinutes: slack, tight: slack < 60,
      summary:
        `${toClock(meetAt)} 在${hub.meetSpot}见。A 组约 ${toClock(etaA)} 到，B 组约 ${toClock(etaB)} 到` +
        (firstSquad === 'same' ? '，差不多同时。' : `，${firstSquad} 组可以多滑 ${wait} 分钟。`),
    });
  }
  // From UCPA, "meet at the bottom of the road" is no ski plan. Keep it, last, for days when nothing else works.
  const doorstep = (p: MeetupPlan) => startAId === HOME_HUB && startBId === HOME_HUB && p.hub.id === BUS_TERMINUS;
  // Slack for getting home first, then little waiting, then little travel.
  const score = (p: MeetupPlan) =>
    (doorstep(p) ? 5000 : 0) + (p.tight ? 1000 - p.returnMarginMinutes : 0) + p.waitMinutes + (p.meetAtMinutes - now) * 0.5;
  return plans.sort((x, y) => score(x) - score(y) || x.hub.id.localeCompare(y.hub.id));
}

/* -------------------------------- GPS --------------------------------------- */

export const AMBIGUITY_M = 30;
const TOO_FAR_M = 150;

function toPixel(d: SkiDisplay, lat: number, lon: number): [number, number] {
  const R = 6378137;
  const x = (R * lon * Math.PI) / 180;
  const y = R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const b = d.bounds;
  return [((x - b.minMercX) / (b.maxMercX - b.minMercX)) * d.width, ((b.maxMercY - y) / (b.maxMercY - b.minMercY)) * d.height];
}
function distanceToLine(p: [number, number], pts: number[]): number {
  let best = Infinity;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const [ax, ay, bx, by] = [pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!];
    const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - ax) * (bx - ax) + (p[1] - ay) * (by - ay)) / len2));
    best = Math.min(best, Math.hypot(p[0] - ax - t * (bx - ax), p[1] - ay - t * (by - ay)));
  }
  return best;
}

/**
 * Which run am I on? Naming the wrong one is worse than admitting doubt, so anything within
 * 30 m of the best match is returned too, and poor or unknown accuracy always means "ambiguous".
 * Under a cable you are more likely riding it than skiing below it, so that is ambiguous as well.
 */
export function findNearestLocation(
  graph: SkiGraph,
  display: SkiDisplay,
  lat: number,
  lon: number,
  accuracyM?: number,
): GpsMatchResult {
  const none = (status: 'off_map' | 'far', message: string): GpsMatchResult => ({ status, candidates: [], message });
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return none('off_map', '没有拿到定位。选一下最近的缆车？');
  const ix = indexOf(graph);
  const accuracy = accuracyM !== undefined && Number.isFinite(accuracyM) && accuracyM >= 0 ? accuracyM : null;
  const p = toPixel(display, lat, lon);
  if (p[0] < 0 || p[1] < 0 || p[0] > display.width || p[1] > display.height)
    return none('off_map', '你现在不在这张图的范围里。可以手动选一个地点。');

  const found: GpsCandidate[] = [];
  /** Runs we draw but cannot route: never a starting point, but reason enough to doubt. */
  let offGraphM = Infinity;
  for (const d of display.pistes) {
    const e = d.routable ? ix.edges.get(d.id) : undefined;
    const distanceM = distanceToLine(p, d.pts) * display.metresPerPx;
    if (e) found.push({ kind: 'piste', id: e.id, name: e.name, grade: e.grade, distanceM, onCable: false, nodeId: e.to });
    else offGraphM = Math.min(offGraphM, distanceM);
  }
  for (const d of display.lifts) {
    const e = d.routable ? ix.edges.get(d.id) : undefined;
    if (!e) continue;
    const ends: [number, number, string][] = [
      [d.pts[0]!, d.pts[1]!, e.from],
      [d.pts[d.pts.length - 2]!, d.pts[d.pts.length - 1]!, e.to],
    ];
    const stations = ends.map(([x, y, nodeId]): GpsCandidate => ({
      kind: 'lift', id: e.id, name: ix.nodes.get(nodeId)?.name ?? e.name, grade: null, distanceM: Math.hypot(p[0] - x, p[1] - y) * display.metresPerPx, onCable: false, nodeId,
    }));
    found.push(...stations);
    // Away from both stations the cable itself counts. The next place to get off is the top.
    if (stations.every((c) => c.distanceM > AMBIGUITY_M))
      found.push({ kind: 'lift', id: e.id, name: e.name, grade: null, distanceM: distanceToLine(p, d.pts) * display.metresPerPx, onCable: true, nodeId: e.to });
  }
  for (const h of graph.hubs) {
    const [x, y] = toPixel(display, h.lat, h.lon);
    found.push({ kind: 'hub', id: h.id, name: h.shortName, grade: null, distanceM: Math.hypot(p[0] - x, p[1] - y) * display.metresPerPx, onCable: false, nodeId: h.nodeId });
  }
  found.sort((x, y) => x.distanceM - y.distanceM);
  const best = found[0];
  const reach = Math.max(TOO_FAR_M, Math.min(accuracy ?? 0, 300));
  if (!best || best.distanceM > reach) return none('far', '附近没有雪道或缆车。选一下最近的缆车？');

  const gate = best.distanceM + Math.max(AMBIGUITY_M, accuracy ?? 0);
  const seen = new Set<string>();
  const candidates: GpsCandidate[] = [];
  for (const c of found) {
    if (c.distanceM > gate || candidates.length >= 4) break;
    const key = c.kind === 'piste' ? `piste/${c.name ?? c.id}/${c.grade}` : `${c.kind}/${c.nodeId}/${c.onCable}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ ...c, distanceM: Math.round(c.distanceM) });
  }
  const say = (c: GpsCandidate) => c.onCable ? `${c.name ?? '无名'} 缆车上` : c.name ?? (c.grade ? `一条无名${GRADE_ZH[c.grade]}` : '无名缆车');
  if (candidates.length === 1 && !best.onCable && offGraphM > gate && accuracy !== null && accuracy <= AMBIGUITY_M && best.distanceM <= AMBIGUITY_M)
    return { status: 'matched', candidates, message: `你在 ${say(candidates[0]!)} 附近。` };
  return { status: 'ambiguous', candidates, message: `可能在 ${[...new Set(candidates.map(say))].join(' 或 ')}。看一眼现场的牌子再选。` };
}

/* ------------------------------ sharing -------------------------------------- */

const SHARE_VERSION = '1';
const SHARE_GRADES: MaxGrade[] = ['green', 'blue', 'red', 'black'];
const SHARE_MOVERS: SharedMeetup['mover'][] = ['A', 'B', 'both'];
/** No 0/O/1/I/L: the code gets read out loud on a chairlift. */
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** 4 characters, same content = same code. Catches typos and old versions, not tampering. */
function checkCode(body: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < body.length; i++) {
    h ^= body.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h = (h ^ (h >>> 15)) >>> 0;
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += CODE_ALPHABET[h % CODE_ALPHABET.length];
    h = Math.floor(h / CODE_ALPHABET.length);
  }
  return code;
}

/** Everything goes in the URL fragment, which browsers do not send to the server. */
export function encodeMeetupPlan(plan: SharedMeetup): { hash: string; code: string } {
  const body = [
    SHARE_VERSION, plan.date.replaceAll('-', ''), plan.hubId, plan.meetAtMinutes.toString(36), plan.waitMinutes.toString(36),
    plan.fallbackHubId, SHARE_MOVERS.indexOf(plan.mover), SHARE_GRADES.indexOf(plan.gradeA), SHARE_GRADES.indexOf(plan.gradeB),
  ].join('.');
  const code = checkCode(body);
  return { hash: `#m=${body}.${code}`, code };
}

/** 20270229 and 20269999 are not days. */
function isRealDay(ymd: string): boolean {
  if (!/^\d{8}$/.test(ymd)) return false;
  const iso = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(iso);
}

/**
 * Pass the graph to make sure the places still exist, and today's date (Europe/Paris, YYYY-MM-DD or
 * YYYYMMDD) to learn whether the meetup is already over. This module has no clock of its own.
 *
 * Chat apps glue things to the end of a link: "&from=chat", a full stop, the next sentence. The plan ends at
 * the first character it cannot contain, and the check code still has to match what is left.
 */
export function decodeMeetupPlan(hash: string, graph?: SkiGraph, todayYmd?: string): DecodeResult {
  const body = /^#?m=([\w.-]+)/.exec(hash.trim())?.[1]?.replace(/[._-]+$/, '');
  if (!body || body.length > 300) return { ok: false, error: 'malformed' };
  const parts = body.split('.');
  if (parts[0] !== SHARE_VERSION) return { ok: false, error: 'version' };
  if (parts.length !== 10) return { ok: false, error: 'malformed' };
  const code = parts[9]!.toUpperCase();
  if (checkCode(parts.slice(0, 9).join('.')) !== code) return { ok: false, error: 'checksum' };
  const [, date, hubId, meetAt, wait, fallbackHubId, mover, a, b] = parts as [string, string, string, string, string, string, string, string, string];
  // Number('') is 0, so every field is matched as text first.
  const minutes = (v: string) => (/^[0-9a-z]{1,3}$/.test(v) ? Number.parseInt(v, 36) : NaN);
  const pick = <T,>(list: T[], v: string): T | undefined => (/^\d$/.test(v) ? list[Number(v)] : undefined);
  const meetAtMinutes = minutes(meetAt);
  const waitMinutes = minutes(wait);
  const who = pick(SHARE_MOVERS, mover);
  const gradeA = pick(SHARE_GRADES, a);
  const gradeB = pick(SHARE_GRADES, b);
  if (!isRealDay(date) || !(meetAtMinutes < 1440) || !(waitMinutes < 1440) || !who || !gradeA || !gradeB) return { ok: false, error: 'malformed' };
  if (graph) {
    const { hubs } = indexOf(graph);
    if (!hubs.has(hubId) || !hubs.has(fallbackHubId)) return { ok: false, error: 'unknown_hub' };
  }
  const today = todayYmd?.replaceAll('-', '');
  return {
    ok: true, code, stale: today !== undefined && date < today,
    plan: { date: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`, hubId, meetAtMinutes, waitMinutes, fallbackHubId, mover: who, gradeA, gradeB },
  };
}
