/**
 * What the map may light up. The router answers "is there a way home from the end of this edge", which is
 * right for planning. A coloured line promises more: "you can ski this". So two rules are added on top, both
 * read off the graph. No run or lift is ever listed here by name. Pure functions, no clock, no storage.
 */
import { closureIdsForEdge } from './closures.ts';
import { computeNoReturnEdgeIds, HOME_HUB, reachableFrom, refusalUnder } from './router.ts';
import type { MaxGrade, RouteOptions, RouteResult, SkiEdge, SkiGraph } from './types.ts';

/** Anything but `safe` is drawn as a faint trace. */
export type PisteClass = 'safe' | 'trap' | 'closed' | 'over_limit' | 'unreachable';
export type LiftClass = 'safe' | 'closed' | 'over_limit' | 'unreachable';

/** One sign, one promise: past this share of trap metres the whole named run counts as a trap. */
const TRAP_MAJORITY = 0.5;

const metres = (edges: readonly SkiEdge[]) => edges.reduce((sum, e) => sum + e.lengthM, 0);

interface Traps {
  /** Every allowed piste that must not look skiable. */
  all: Set<string>;
  /** The allowed pieces of named runs that are mostly trap. Their names must not be given as a direction. */
  clusters: Set<string>;
}

function trapsIn(graph: SkiGraph, o: RouteOptions): Traps {
  const refused = refusalUnder(o);
  const allowed = graph.edges.filter((e) => refused(e) === null);
  const pistes = allowed.filter((e) => e.kind === 'piste');
  const allowedIds = new Set(pistes.map((e) => e.id));
  const onward = new Map<string, SkiEdge[]>();
  for (const e of allowed) {
    const here = onward.get(e.from);
    if (here) here.push(e);
    else onward.set(e.from, [e]);
  }
  const byId = new Map(graph.edges.map((e) => [e.id, e]));
  const runs = new Map<string, SkiEdge[]>();
  for (const e of pistes) {
    if (e.name === null) continue;
    const ids = closureIdsForEdge(graph, e.id);
    runs.set([...ids].sort()[0]!, ids.flatMap((id) => byId.get(id) ?? []));
  }

  const all = computeNoReturnEdgeIds(graph, o);
  const trap = new Set(all); // the router caches its own set
  const clusters = new Set<string>();

  /**
   * Rule A, gravity: skis carry on by themselves. When every run onward is a trap and nothing real stops there,
   * this run is part of the trap. A `derived-snap` walk was guessed by the importer; nobody can see it on the snow.
   */
  const fallsIn = (e: SkiEdge): boolean => {
    const next = onward.get(e.to) ?? [];
    const slides = next.filter((n) => n.kind === 'piste');
    const wayOut = next.some((n) => n.kind === 'lift' || n.kind === 'navette' || (n.kind === 'walk' && n.connection === 'reviewed'));
    return !wayOut && slides.length > 0 && slides.every((n) => trap.has(n.id));
  };

  // Each rule can feed the other, so both run until nothing changes.
  for (let changed = true; changed; ) {
    changed = false;
    for (const e of pistes) {
      if (!trap.has(e.id) && fallsIn(e)) {
        trap.add(e.id);
        changed = true;
      }
    }
    // Rule B, one sign: people read a name, not an edge.
    for (const [key, run] of runs) {
      if (metres(run.filter((e) => trap.has(e.id))) <= metres(run) * TRAP_MAJORITY) continue;
      for (const { id } of run) {
        if (!allowedIds.has(id)) continue;
        clusters.add(id);
        if (!trap.has(id)) changed = true;
        trap.add(id);
      }
      runs.delete(key);
    }
  }
  return { all: trap, clusters };
}

/** Pieces of every named run that is mostly trap, for `signpost.ts`: never send anyone after that name. */
export function trapClusterEdgeIds(graph: SkiGraph, o: RouteOptions): Set<string> {
  return trapsIn(graph, o).clusters;
}

const withAids = (o: RouteOptions): RouteOptions => ({ ...o, allowNavetteFallback: true, allowPedestrianDownload: true });

/** Every piste of the graph. An unknown `from` reaches nothing, so nothing lights up. */
export function classifyPistes(graph: SkiGraph, from: string, o: RouteOptions): Map<string, PisteClass> {
  const refused = refusalUnder(o);
  const trap = trapsIn(graph, o).all;
  const reach = reachableFrom(graph, from, withAids(o));
  const classes = new Map<string, PisteClass>();
  for (const e of graph.edges) {
    if (e.kind !== 'piste') continue;
    const why = refused(e);
    classes.set(
      e.id,
      why === 'closed' ? 'closed' : why !== null ? 'over_limit' : trap.has(e.id) ? 'trap' : reach.has(e.from) ? 'safe' : 'unreachable',
    );
  }
  return classes;
}

const isUnverifiedDownload = (e: SkiEdge): boolean => e.kind === 'lift' && e.isDownload && !e.closesAtVerified;

/** Places with a way home that nobody has to guess about: no ride down at an unknown hour, no trap run. */
function verifiedWayHome(graph: SkiGraph, o: RouteOptions): Set<string> {
  const refused = refusalUnder(o);
  const trap = trapsIn(graph, o).all;
  const back = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (refused(e) !== null || isUnverifiedDownload(e) || trap.has(e.id)) continue;
    const here = back.get(e.to);
    if (here) here.push(e.from);
    else back.set(e.to, [e.from]);
  }
  const home = graph.hubs.find((h) => h.id === HOME_HUB)?.nodeId;
  const seen = new Set(home === undefined ? [] : [home]);
  for (const node of seen) for (const before of back.get(node) ?? []) seen.add(before);
  return seen;
}

/**
 * Every uphill lift, under the id the map draws it by. The ride down has no line of its own and no entry here:
 * a missing id stays hidden. `unreachable` also covers a lift whose top has no verified way home, which is how a
 * summit lift fades on blue.
 */
export function classifyLifts(graph: SkiGraph, from: string, o: RouteOptions): Map<string, LiftClass> {
  const refused = refusalUnder(o);
  const reach = reachableFrom(graph, from, withAids(o));
  const getsHome = verifiedWayHome(graph, o);
  const classes = new Map<string, LiftClass>();
  for (const e of graph.edges) {
    if (e.kind !== 'lift' || e.isDownload) continue;
    const why = refused(e);
    classes.set(
      e.id,
      why === 'closed'
        ? 'closed'
        : why === 'drag_lift'
          ? 'over_limit'
          : why === null && reach.has(e.from) && getsHome.has(e.to)
            ? 'safe'
            : 'unreachable',
    );
  }
  return classes;
}

/** The easiest rules that could have produced this route. Blue at least: the app offers nothing easier. */
function rulesBehind({ hardestGrade }: RouteResult): RouteOptions {
  const natur = hardestGrade === 'natur';
  const maxGrade: MaxGrade = natur ? 'black' : hardestGrade === 'red' || hardestGrade === 'black' ? hardestGrade : 'blue';
  return { maxGrade, includeNatur: natur };
}

/**
 * True when this route must not be drawn (04, invariant 6): it rides a lift down at an hour nobody has verified,
 * or it ends where such a ride is the only way home. Going up, the route itself holds no download at all, so the
 * edges alone would not show it. Pass the skier's own options. Without them the most careful reading applies, which
 * may also refuse a summit that a black-run skier could leave on skis.
 */
export function isUnverifiedDownloadRoute(graph: SkiGraph, route: RouteResult, o: RouteOptions = rulesBehind(route)): boolean {
  if (!route.ok) return false;
  const onRoute = new Set(route.edgeIds);
  if (graph.edges.some((e) => onRoute.has(e.id) && isUnverifiedDownload(e))) return true;
  const end = graph.hubs.find((h) => h.id === route.to)?.nodeId ?? route.to;
  if (verifiedWayHome(graph, o).has(end)) return false;
  return reachableFrom(graph, HOME_HUB, withAids(o), 'backward').has(end);
}
