/**
 * From the trip to the map: what is lit, what fades, which way is drawn, and what a tap on the map means. The map
 * itself knows nothing about routes, and nothing in here decides about safety: the classes come from `classify.ts`,
 * the way from `gateDestination`. Pure functions, no React, no map.
 */
import { classifyPistes } from '@/engine/classify';
import type { LiftClass, PisteClass } from '@/engine/classify';
import { facilityOf } from '@/engine/closures';
import type { RouteStep, SkiDisplay, SkiEdge, SkiGraph, SkiNode } from '@/engine/types';
import type { InspectedFeature, PisteVisualState, RouteOverlayData } from '@/map/types';
import { originName, originOfNode, originOfPisteEdge, originOfPlace, routeOptionsOf } from '@/sidebar/tripModel';
import type { TripOrigin } from '@/sidebar/tripModel';
import type { Trip } from '@/sidebar/useTrip';
import { DEFAULT_PROFILE } from '@/state/profile';
import type { DestinationItem } from './gateDestination';

interface Index {
  nodes: ReadonlyMap<string, SkiNode>;
  edges: ReadonlyMap<string, SkiEdge>;
}
const cache = new WeakMap<SkiGraph, Index>();
function indexOf(graph: SkiGraph): Index {
  const known = cache.get(graph);
  if (known) return known;
  const index = { nodes: new Map(graph.nodes.map((n) => [n.id, n])), edges: new Map(graph.edges.map((e) => [e.id, e])) };
  cache.set(graph, index);
  return index;
}

/* ------------------------------ lines -------------------------------------- */

/** Lines the map draws but no route can use. They have no class, and still have to step back behind a route. */
export const viewOnlyIds = (lines: SkiDisplay['pistes'] | SkiDisplay['lifts']): string[] => lines.filter((l) => !l.routable).map((l) => l.id);

/**
 * How every piste or lift is drawn. Closed wins over everything. With a way on the map, the rest fades; without one,
 * the level marks what is not for this skier, and before a level is chosen the whole map stands in full colour.
 */
export function visualStates(
  classes: ReadonlyMap<string, PisteClass | LiftClass>,
  viewOnly: readonly string[],
  { routeEdgeIds, focusEdgeIds }: Pick<Trip, 'routeEdgeIds' | 'focusEdgeIds'>,
  levelChosen: boolean,
): Map<string, PisteVisualState> {
  // A lift ridden down is on the way as `id~down`, but there is one line for both directions.
  const way = new Set(routeEdgeIds.map(facilityOf));
  const focus = new Set(focusEdgeIds.map(facilityOf));
  const stateOf = (id: string, of: PisteClass | LiftClass): PisteVisualState => {
    if (of === 'closed') return 'closed';
    if (way.size > 0) return focus.has(id) ? 'active' : way.has(id) ? 'route' : 'dim';
    return levelChosen && (of === 'trap' || of === 'over_limit') ? of : 'normal';
  };
  const states = new Map([...classes].map(([id, of]) => [id, stateOf(id, of)] as const));
  if (way.size > 0) for (const id of viewOnly) states.set(id, 'dim');
  return states;
}

/** For the card of a run. Until somebody has chosen a level, no card may say what is above it. */
export const classesForCards = (classes: ReadonlyMap<string, PisteClass>, levelChosen: boolean): ReadonlyMap<string, PisteClass> =>
  levelChosen ? classes : new Map([...classes].filter(([, of]) => of === 'closed'));

/**
 * Runs that lead nowhere for a careful beginner. Before a level is chosen their cards cannot say so, but they can say that
 * there is something to ask. Once it is chosen the classes themselves speak, and this is empty.
 */
export const trapsBeforeLevel = (graph: SkiGraph, from: string, closedEdgeIds: readonly string[], levelChosen: boolean): ReadonlySet<string> =>
  new Set(levelChosen ? [] : [...classifyPistes(graph, from, routeOptionsOf(DEFAULT_PROFILE, closedEdgeIds))].filter(([, of]) => of === 'trap').map(([id]) => id));

/* ------------------------------ the way ------------------------------------ */

type Position = [number, number];

const positionOf = (graph: SkiGraph, nodeId: string): Position | null => {
  const node = indexOf(graph).nodes.get(nodeId);
  return node ? [node.lon, node.lat] : null;
};

/** The nodes a chain of edges runs through, in order. */
function positionsAlong(graph: SkiGraph, edgeIds: readonly string[]): Position[] {
  const edges = edgeIds.flatMap((id) => indexOf(graph).edges.get(id) ?? []);
  return edges.flatMap((e, i) => (i === 0 ? [e.from, e.to] : [e.to])).flatMap((id) => {
    const at = positionOf(graph, id);
    return at ? [at] : [];
  });
}

const lineCache = new WeakMap<SkiDisplay, ReadonlyMap<string, Position[]>>();
/** Runs and lifts as they are drawn, by edge id. The graph only knows the two ends, and a run may swing 300 m wide. */
function linesOf(display: SkiDisplay): ReadonlyMap<string, Position[]> {
  const known = lineCache.get(display);
  if (known) return known;
  const { width, height, bounds: b } = display;
  const R = 6_378_137;
  const place = (x: number, y: number): Position => {
    const [mx, my] = [b.minMercX + (x / width) * (b.maxMercX - b.minMercX), b.maxMercY - (y / height) * (b.maxMercY - b.minMercY)];
    return [(mx / R) * (180 / Math.PI), (2 * Math.atan(Math.exp(my / R)) - Math.PI / 2) * (180 / Math.PI)];
  };
  const lines = new Map([...display.pistes, ...display.lifts].map((l) => [l.id, Array.from({ length: l.pts.length / 2 }, (_, i) => place(l.pts[2 * i]!, l.pts[2 * i + 1]!))] as const));
  lineCache.set(display, lines);
  return lines;
}

const apart = (a: Position, b: Position) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]);

/** The point at this share of the length of a line. */
function pointAlong(line: readonly Position[], share: number): Position | null {
  let left = share * line.slice(1).reduce((sum, p, i) => sum + apart(line[i]!, p), 0);
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const length = apart(a, b);
    if (left <= length || i === line.length - 1) {
      const t = length > 0 ? Math.min(1, left / length) : 0;
      return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    }
    left -= length;
  }
  return null;
}

const isTransfer = (step: RouteStep): step is RouteStep & { kind: 'walk' | 'navette' } => step.kind === 'walk' || step.kind === 'navette';

/** null = nothing is drawn: no way, a refusal, or already there. */
export function routeOverlayOf(
  graph: SkiGraph,
  { route, steps, activeStep, routeEdgeIds, focusEdgeIds, origin, destination, trapClusterIds }: Pick<
    Trip,
    'route' | 'steps' | 'activeStep' | 'routeEdgeIds' | 'focusEdgeIds' | 'origin' | 'destination' | 'trapClusterIds'
  >,
  display?: SkiDisplay,
): RouteOverlayData | null {
  if (route === null || destination === null || routeEdgeIds.length === 0) return null;
  // Only what is skied or ridden becomes a solid line. Walks and buses are `transferLines`, and nothing else.
  const solid = (ids: readonly string[]) => ids.filter((id) => ['piste', 'lift'].includes(indexOf(graph).edges.get(id)?.kind ?? ''));
  const pin = (nodeId: string, label: string) => {
    const at = positionOf(graph, nodeId);
    return at && { lon: at[0], lat: at[1], label };
  };
  return {
    edgeIds: solid(routeEdgeIds),
    activeStepEdgeIds: solid(focusEdgeIds),
    stepMarkers: steps.flatMap((step, index) => {
      // Half way along, so that no number hides a pin or the number before it.
      const at = middleOf(graph, step, display);
      return at ? [{ index, ...at, label: String(index + 1), active: index === activeStep }] : [];
    }),
    // All steps of the way, also the joins of a few metres that the list leaves out: the line must not have gaps.
    transferLines: route.steps.filter(isTransfer).map((step) => ({ kind: step.kind, coords: positionsAlong(graph, step.edgeIds) })),
    origin: pin(origin.nodeId, originName(origin, trapClusterIds)),
    destination: pin(destination.nodeId, destination.name),
  };
}

/** West, south, east and north of the way with both of its ends. null = there is nothing to look at. */
export function routeBounds(graph: SkiGraph, edgeIds: readonly string[], endNodeIds: readonly string[]): [Position, Position] | null {
  const { edges } = indexOf(graph);
  const ids = new Set([...edgeIds.flatMap((id) => { const e = edges.get(id); return e ? [e.from, e.to] : []; }), ...endNodeIds]);
  const all = [...ids].flatMap((id) => { const at = positionOf(graph, id); return at ? [at] : []; });
  if (all.length === 0) return null;
  const [lons, lats] = [all.map((p) => p[0]), all.map((p) => p[1])];
  return [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]];
}

/** Half way along a step, on the line as it is drawn where `display` has one, otherwise straight from node to node. */
function middleOf(graph: SkiGraph, step: RouteStep, display?: SkiDisplay): { lon: number; lat: number } | null {
  const { nodes, edges } = indexOf(graph);
  const pieces = step.edgeIds.flatMap((id) => edges.get(id) ?? []);
  let left = pieces.reduce((sum, e) => sum + e.lengthM, 0) / 2;
  for (const { id, from, to, lengthM } of pieces) {
    const [a, b] = [nodes.get(from), nodes.get(to)];
    if (a && b && left <= lengthM) {
      const share = lengthM > 0 ? left / lengthM : 0;
      // A lift ridden down has no line of its own: half of that one is the same half.
      const drawn = id === facilityOf(id) ? display && linesOf(display).get(id) : undefined;
      const at = pointAlong(drawn && drawn.length > 1 ? drawn : [[a.lon, a.lat], [b.lon, b.lat]], share);
      return at && { lon: at[0], lat: at[1] };
    }
    left -= lengthM;
  }
  return null;
}

/** Where to look for one step: half way along it. For the bus its stop, because half way there is only a road. */
export function stepFocus(graph: SkiGraph, step: RouteStep, display?: SkiDisplay): { lon: number; lat: number } | null {
  if (step.kind !== 'navette') return middleOf(graph, step, display);
  const stop = positionsAlong(graph, step.edgeIds)[0];
  return stop ? { lon: stop[0], lat: stop[1] } : null;
}

/* ------------------------------ a tap -------------------------------------- */

const STATION: Readonly<Record<string, string>> = { bottom: '下站', top: '上站' };
/** A station carries the name of its lift. As a place to go to or start from it needs its end as well. */
const placeName = (f: InspectedFeature): string => (f.kind === 'station' ? `${f.name} ${STATION[f.id.split(':').at(-1)!] ?? '车站'}` : f.name);

/**
 * What 去这里 asks the gate for. A place the directory leaves out gets an entry of its own, so that it goes through the
 * same gate. null = nothing to ask: such a run has no top that the gate could check.
 */
export function destinationOfFeature(graph: SkiGraph, destinations: readonly DestinationItem[], f: InspectedFeature): DestinationItem | null {
  const listed = destinations.find((d) => d.id === f.destinationId);
  if (listed) return listed;
  const node = f.kind === 'piste' || !f.nodeId ? undefined : indexOf(graph).nodes.get(f.nodeId);
  if (!node) return null;
  // The lower station is the lift: 去这里 there means riding it, so it answers for a tow, a closure and what waits above.
  const isLift = f.kind === 'lift' || (f.kind === 'station' && f.id.endsWith(':bottom'));
  return {
    id: `map:${f.kind}:${f.id}`,
    kind: isLift ? 'lift' : 'hub',
    // The screen adds 下站 to a lift by itself.
    name: isLift ? f.name : placeName(f),
    subtitle: f.subtitle ?? '',
    grade: null,
    aerialway: f.aerialway ?? null,
    nodeId: node.id,
    endNodeId: isLift ? (indexOf(graph).edges.get(f.primaryEdgeId ?? '')?.to ?? null) : null,
    hubId: null,
    edgeIds: f.edgeIds,
    lon: node.lon,
    lat: node.lat,
    eleM: node.ele,
    eleStart: f.eleStart ?? null,
    eleEnd: f.eleEnd ?? null,
    lengthM: f.lengthM ?? null,
    dropM: f.dropM ?? null,
    search: '',
  };
}

/** What 设为起点 means. On a run the lower end of the piece that was tapped, never the top. */
export function originOfFeature(graph: SkiGraph, destinations: readonly DestinationItem[], f: InspectedFeature): TripOrigin | null {
  if (f.kind === 'piste') return originOfPisteEdge(graph, f.primaryEdgeId ?? f.edgeIds[0] ?? '');
  const listed = destinations.find((d) => d.id === f.destinationId);
  if (listed) return originOfPlace(listed);
  return f.nodeId ? originOfNode(f.nodeId, placeName(f)) : null;
}
