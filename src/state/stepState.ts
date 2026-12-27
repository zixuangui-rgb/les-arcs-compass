/** What the sign at a step covers. No UI. */
import { closureIdsForEdge } from '@/engine/closures';
import type { RouteStep, SkiGraph } from '@/engine/types';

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
