/**
 * What one "closed" sign covers. OSM cuts a run into many pieces; people see one run with one name.
 * Closing a single piece would send them around it and straight back onto the same closed run, so the
 * map, its cards, the route list and the pills all ask here. Pure functions, no clock, no storage.
 */
import type { EdgeKind, PisteGrade, SkiEdge, SkiGraph, SkiNode } from './types.ts';

/** Both directions of a lift share the part before `~`. Same rule as the router. */
export const facilityOf = (edgeId: string): string => edgeId.split('~')[0] ?? edgeId;

export function metresBetween(a: SkiNode, b: SkiNode): number {
  const perDegree = 111_195;
  return Math.hypot((a.lat - b.lat) * perDegree, (a.lon - b.lon) * perDegree * Math.cos((a.lat * Math.PI) / 180));
}

/** OSM cuts one run into many pieces; pieces this close carry the same sign. */
const SAME_RUN_M = 300;

/**
 * Splits pieces that share a name and a grade into separate runs. Needed because names repeat:
 * there is a Belvédère above 1600 and another one above 1800.
 */
export function clusterRuns(edges: readonly SkiEdge[], nodes: ReadonlyMap<string, SkiNode>): SkiEdge[][] {
  const near = (a: SkiEdge, b: SkiEdge) =>
    [a.from, a.to].some((p) =>
      [b.from, b.to].some((q) => {
        if (p === q) return true;
        const [m, n] = [nodes.get(p), nodes.get(q)];
        return m !== undefined && n !== undefined && metresBetween(m, n) <= SAME_RUN_M;
      }),
    );
  const left = [...edges];
  const runs: SkiEdge[][] = [];
  while (left.length > 0) {
    const run = [left.pop()!];
    for (let i = 0; i < run.length; i++) {
      for (let k = left.length - 1; k >= 0; k--) {
        if (near(run[i]!, left[k]!)) run.push(...left.splice(k, 1));
      }
    }
    runs.push(run);
  }
  return runs;
}

/* ------------------------------ index ------------------------------------ */

interface Facility {
  /** Stable, whichever piece was asked for. */
  key: string;
  edges: SkiEdge[];
}

interface ClosureIndex {
  nodes: Map<string, SkiNode>;
  edges: Map<string, SkiEdge>;
  /** By edge id. */
  facilities: Map<string, Facility>;
  /** Nodes some lift, run or walk leads to from a hub, whatever the skier's ceiling. */
  reachable: Set<string>;
}

const cache = new WeakMap<SkiGraph, ClosureIndex>();

function indexOf(graph: SkiGraph): ClosureIndex {
  const known = cache.get(graph);
  if (known) return known;
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const bySign = new Map<string, SkiEdge[]>();
  for (const e of graph.edges) {
    const sign =
      e.kind === 'lift' ? `lift|${facilityOf(e.id)}` : e.kind === 'piste' && e.name !== null ? `piste|${e.name}|${e.grade}` : `edge|${e.id}`;
    const pieces = bySign.get(sign);
    if (pieces) pieces.push(e);
    else bySign.set(sign, [e]);
  }
  const facilities = new Map<string, Facility>();
  for (const [sign, pieces] of bySign) {
    for (const edges of sign.startsWith('piste|') ? clusterRuns(pieces, nodes) : [pieces]) {
      const first = edges.map((e) => e.id).sort()[0]!;
      const facility = { key: sign.startsWith('piste|') ? `${sign}|${first}` : sign, edges };
      for (const e of edges) facilities.set(e.id, facility);
    }
  }
  const onward = new Map<string, string[]>();
  for (const e of graph.edges) {
    const next = onward.get(e.from);
    if (next) next.push(e.to);
    else onward.set(e.from, [e.to]);
  }
  const reachable = new Set(graph.hubs.map((h) => h.nodeId));
  for (const id of reachable) for (const next of onward.get(id) ?? []) reachable.add(next);
  const index = { nodes, edges: new Map(graph.edges.map((e) => [e.id, e])), facilities, reachable };
  cache.set(graph, index);
  return index;
}

/* ------------------------------ one run ----------------------------------- */

/** The whole named run, or both directions of the lift. Unnamed pistes and ids the graph lacks stand alone. */
export function closureIdsForEdge(graph: SkiGraph, edgeId: string): string[] {
  return indexOf(graph).facilities.get(edgeId)?.edges.map((e) => e.id) ?? [edgeId];
}

export interface RunSummary {
  edgeIds: string[];
  name: string | null;
  /** Every piece added up, side branches included. For a lift, one ride. */
  totalLengthM: number;
  /** Highest point to lowest point, never negative. */
  totalDropM: number;
  /**
   * Where to send someone who wants to ski the run: its highest start that anything leads to. A few runs begin
   * with a stub in the map data that no route can reach. Empty when the graph does not know the edge.
   */
  topNodeId: string;
  bottomNodeId: string;
}

export function runSummaryForEdge(graph: SkiGraph, edgeId: string): RunSummary {
  const { nodes, edges, facilities, reachable } = indexOf(graph);
  const asked = edges.get(edgeId);
  const pieces = facilities.get(edgeId)?.edges;
  // Runs drawn for orientation only have no graph edge. The card must still open.
  if (!asked || !pieces) return { edgeIds: [edgeId], name: null, totalLengthM: 0, totalDropM: 0, topNodeId: '', bottomNodeId: '' };

  const eleOf = (id: string) => nodes.get(id)?.ele ?? 0;
  const edgeIds = pieces.map((e) => e.id);
  if (asked.kind !== 'piste') {
    const [topNodeId, bottomNodeId] = eleOf(asked.from) >= eleOf(asked.to) ? [asked.from, asked.to] : [asked.to, asked.from];
    return { edgeIds, name: asked.name, totalLengthM: asked.lengthM, totalDropM: Math.abs(asked.dropM), topNodeId, bottomNodeId };
  }
  const higher = (a: string, b: string) => (eleOf(b) > eleOf(a) ? b : a);
  const starts = pieces.map((e) => e.from);
  const summit = starts.reduce(higher);
  const topNodeId = starts.filter((id) => reachable.has(id)).reduce(higher, '') || summit;
  const bottomNodeId = pieces.map((e) => e.to).reduce((a, b) => (eleOf(b) < eleOf(a) ? b : a));
  return {
    edgeIds,
    name: asked.name,
    totalLengthM: pieces.reduce((sum, e) => sum + e.lengthM, 0),
    totalDropM: Math.max(0, Math.round(eleOf(summit) - eleOf(bottomNodeId))),
    topNodeId,
    bottomNodeId,
  };
}

/* ------------------------------ all closures ------------------------------ */

export interface ClosedGroup {
  key: string;
  /** What to call it: the name on the sign, or 没名字的蓝道. */
  label: string;
  kind: EdgeKind;
  /** null on lifts. */
  grade: PisteGrade | null;
  /** Only the pieces that are marked, so that toggling exactly these always reopens the group. */
  edgeIds: string[];
  /** The marked piece nearest the middle: one badge goes here. Always the uphill id on a lift, as in SkiDisplay. */
  centerEdgeId: string;
  /** 'HH:mm' of the latest sighting. */
  markedAt?: string;
}

const UNNAMED: Record<PisteGrade, string> = {
  green: '没名字的绿道',
  blue: '没名字的蓝道',
  red: '没名字的红道',
  black: '没名字的黑道',
  natur: "没名字的未压雪 Natur'",
  unknown: '没名字的雪道',
};

function labelOf(e: SkiEdge): string {
  if (e.name !== null) return e.name;
  if (e.kind === 'piste') return UNNAMED[e.grade ?? 'unknown'];
  return e.kind === 'lift' ? '没名字的缆车' : '没名字的连接段';
}

function centerOf(pieces: SkiEdge[], nodes: ReadonlyMap<string, SkiNode>): string {
  const mids = pieces.flatMap((e) => {
    const [a, b] = [nodes.get(e.from), nodes.get(e.to)];
    return a && b ? [{ id: e.id, lengthM: e.lengthM, mid: { ...a, lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 } }] : [];
  });
  const total = mids.reduce((sum, m) => sum + m.lengthM, 0);
  const first = mids[0];
  if (!first || total === 0) return pieces[0]!.id;
  const weigh = (pick: (n: SkiNode) => number) => mids.reduce((sum, m) => sum + pick(m.mid) * m.lengthM, 0) / total;
  const centre = { ...first.mid, lat: weigh((n) => n.lat), lon: weigh((n) => n.lon) };
  return mids.reduce((best, m) => (metresBetween(m.mid, centre) < metresBetween(best.mid, centre) ? m : best)).id;
}

/**
 * One group per closed run or lift, in the order they were marked. Ids the graph no longer has are left
 * out: they close nothing.
 */
export function groupClosedEdges(
  graph: SkiGraph,
  closedEdgeIds: readonly string[],
  closedAtByEdge: Readonly<Record<string, string>> = {},
): ClosedGroup[] {
  const { nodes, edges, facilities } = indexOf(graph);
  const marked = new Map<Facility, SkiEdge[]>();
  for (const id of new Set(closedEdgeIds)) {
    const [edge, facility] = [edges.get(id), facilities.get(id)];
    if (!edge || !facility) continue;
    const pieces = marked.get(facility);
    if (pieces) pieces.push(edge);
    else marked.set(facility, [edge]);
  }
  return [...marked].map(([{ key }, pieces]) => {
    const first = pieces[0]!;
    const markedAt = pieces.map((e) => closedAtByEdge[e.id]).filter((t) => t !== undefined).sort().pop();
    return {
      key,
      label: labelOf(first),
      kind: first.kind,
      grade: first.kind === 'piste' ? first.grade : null,
      edgeIds: pieces.map((e) => e.id),
      centerEdgeId: first.kind === 'lift' ? facilityOf(first.id) : centerOf(pieces, nodes),
      ...(markedAt !== undefined && { markedAt }),
    };
  });
}
