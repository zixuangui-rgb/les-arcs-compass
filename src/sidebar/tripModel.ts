/** From where, to where, and what the gate said. Pure: no clock, no storage, no screen. */
import { candidateLabel } from '@/copy/gps';
import { forkSignposts } from '@/copy/signpost';
import { HOME_BY } from '@/engine/router';
import type { GpsCandidate, RouteOptions, RouteResult, RouteStep, SkiGraph } from '@/engine/types';
import { hazardLines } from '@/routing/routeCopy';
import { originNodeForPisteEdge } from '@/routing/gateDestination';
import type { DestinationItem, GateResult } from '@/routing/gateDestination';
import type { GpsFix } from '@/state/lastFix';
import type { SkiProfile } from '@/state/profile';

export interface TripOrigin {
  nodeId: string;
  label: string;
  /** The entry of the directory it came from. Only such a start can change places with the destination. */
  place: DestinationItem | null;
  /** The run it was read off, if any: some runs must not be named as a place to start from. */
  edgeId: string | null;
  /** When and where the phone was. null = a person said so. */
  fix: GpsFix | null;
  /** Nobody has said anything yet. */
  assumed: boolean;
}

/** From a run its lower end, from a lift its lower station, otherwise the door. */
export function originOfPlace(place: DestinationItem, assumed = false): TripOrigin {
  const isRun = place.kind === 'piste' && place.endNodeId !== null;
  return {
    nodeId: isRun ? place.endNodeId! : place.nodeId,
    label: place.kind === 'lift' ? `${place.name} 下站` : isRun ? `${place.name} 底部` : place.name,
    place,
    edgeId: isRun ? (place.edgeIds[0] ?? null) : null,
    fix: null,
    assumed,
  };
}

/** A tap on a run counts from the lower end of the piece that was tapped. null = the map has it, the graph does not. */
export function originOfPisteEdge(graph: SkiGraph, edgeId: string): TripOrigin | null {
  const nodeId = originNodeForPisteEdge(graph, edgeId);
  if (nodeId === null) return null;
  const name = graph.edges.find((e) => e.id === edgeId)?.name ?? null;
  return { nodeId, label: name === null ? '所选位置' : `${name} 途中`, place: null, edgeId, fix: null, assumed: false };
}

/** A station that was tapped, or any other place the graph knows but the directory does not. */
export const originOfNode = (nodeId: string, label: string): TripOrigin => ({ nodeId, label, place: null, edgeId: null, fix: null, assumed: false });

export const originOfCandidate = (c: GpsCandidate, fix: GpsFix | null): TripOrigin => ({
  nodeId: c.nodeId,
  label: candidateLabel(c),
  place: null,
  edgeId: c.kind === 'piste' ? c.id : null,
  fix,
  assumed: false,
});

export const originName = (origin: TripOrigin, trapClusterIds: ReadonlySet<string>): string =>
  origin.edgeId !== null && trapClusterIds.has(origin.edgeId) ? '所选位置' : origin.label;

/** One set of options for the map, the words and the deadline, or they would disagree. */
export const routeOptionsOf = (profile: SkiProfile, closedEdgeIds: readonly string[]): RouteOptions => ({
  maxGrade: profile.maxGrade,
  includeNatur: profile.includeNatur,
  equipment: profile.equipment,
  avoidDragLifts: profile.avoidDragLifts,
  closedEdgeIds,
});

/** What a person has asked for: from where, to where, and under which settings. The clock is not part of it. */
export const tripKeyOf = (originNodeId: string, destination: DestinationItem | null, options: RouteOptions, levelChosen: boolean): string =>
  destination === null ? '' : JSON.stringify([originNodeId, destination.id, levelChosen, options]);

/**
 * The gate judges a departure at this minute. Whoever is already under way did not leave at this minute, so when nothing but
 * the clock has turned the same way into "too late", it stays on the map and is marked as late. From `HOME_BY` on, never.
 */
export function heldTrip(before: { key: string; result: GateResult } | null, key: string, fresh: GateResult | null, nowMinutes: number): { result: GateResult | null; late: boolean } {
  const holds =
    fresh?.kind === 'refused' && fresh.reason === 'too_late' && before !== null && before.key === key && before.result.kind === 'route' && nowMinutes < HOME_BY;
  return holds ? { result: before.result, late: true } : { result: fresh, late: false };
}

/** The way that may be drawn. null = none, and then nothing may be drawn either. */
export function routeOf(result: GateResult | null): RouteResult | null {
  if (result === null || result.kind === 'refused') return null;
  return result.kind === 'route' ? result.route : result.plan.primary;
}

/** Joins between two runs, a few metres long. One that comes with a warning stays. */
const JOIN_MAX_M = 25;
const isJoin = (s: RouteStep) => s.kind === 'walk' && s.lengthM < JOIN_MAX_M && s.climbM < 5 && s.hazards.length === 0;

export function stepsOf(route: RouteResult | null): readonly RouteStep[] {
  if (route === null) return [];
  const named = route.steps.filter((s) => !isJoin(s));
  return named.length > 0 ? named : route.steps;
}

/** Everything these steps warn of, forks first. */
export const warningsOf = (graph: SkiGraph, ...steps: readonly RouteStep[]): string[] => [
  ...new Set([...forkSignposts(steps.flatMap((s) => s.junctions)), ...steps.flatMap((s) => hazardLines(graph, s))]),
];

/**
 * The way ends at the top of the run that was asked for. The forks on the run itself come after that, so they are on no
 * step. Only from the pieces under its own name: the way to its lower end may leave it.
 */
export const warningsOnRun = (graph: SkiGraph, result: GateResult | null, destination: DestinationItem | null): string[] =>
  result?.kind !== 'route' || destination?.kind !== 'piste'
    ? []
    : warningsOf(graph, ...(result.descent?.steps ?? []).filter((s) => s.name === destination.name));

/** 6120 -> 6.1 km */
export const formatLength = (m: number): string => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
