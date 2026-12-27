/**
 * The one feature, without a screen: from where, to where, and the answer of `gateDestination`. The sidebar and the
 * map read the same object, so a refusal in words can never stand next to a line on the snow.
 * Nothing in here is stored. `open` least of all: the map always starts alone.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { trapClusterEdgeIds } from '@/engine/classify';
import type { SkiGraph } from '@/engine/types';
import type { useGps, useResortState } from '@/hooks/useResortState';
import { gateDestination } from '@/routing/gateDestination';
import type { DestinationItem, GateResult } from '@/routing/gateDestination';
import type { MountainClock } from '@/state/mountainClock';
import { heldTrip, originOfCandidate, originOfPlace, routeOf, routeOptionsOf, stepsOf, tripKeyOf } from './tripModel';
import type { TripOrigin } from './tripModel';

export type Picking = 'origin' | 'destination' | null;

export interface TripInput {
  graph: SkiGraph;
  destinations: readonly DestinationItem[];
  resort: ReturnType<typeof useResortState>;
  clock: MountainClock;
  gps: ReturnType<typeof useGps>;
}

const NO_EDGES: readonly string[] = [];

export function useTrip({ graph, destinations, resort, clock, gps }: TripInput) {
  const { profile, levelChosen, closedEdgeIds } = resort;
  const home = useMemo(() => destinations.find((d) => d.kind === 'home')!, [destinations]);
  const [open, setOpen] = useState(false);
  const [origin, setOrigin] = useState<TripOrigin>(() => originOfPlace(home, true));
  const [destination, setDestination] = useState<DestinationItem | null>(null);
  const [picking, setPicking] = useState<Picking>(null);
  const [focus, setFocus] = useState<{ key: string; index: number } | null>(null);

  const options = useMemo(() => routeOptionsOf(profile, closedEdgeIds), [profile, closedEdgeIds]);
  const trapClusterIds = useMemo(() => trapClusterEdgeIds(graph, options), [graph, options]);
  const fresh = useMemo(
    () => (destination === null || !levelChosen ? null : gateDestination(graph, origin.nodeId, destination, options, clock.minutes)),
    [graph, origin.nodeId, destination, levelChosen, options, clock.minutes],
  );
  // The last way that was on the map, for a clock that turns while somebody is on it.
  const tripKey = tripKeyOf(origin.nodeId, destination, options, levelChosen);
  const shown = useRef<{ key: string; result: GateResult } | null>(null);
  const { result, late } = heldTrip(shown.current, tripKey, fresh, clock.minutes);
  useEffect(() => {
    shown.current = result?.kind === 'route' ? { key: tripKey, result } : null;
  }, [tripKey, result]);
  const route = routeOf(result);
  const steps = useMemo(() => stepsOf(route), [route]);
  // The way is worked out again every minute. The step in focus only goes when the way itself has changed.
  const key = route?.edgeIds.join() ?? '';
  const activeStep = focus !== null && focus.key === key && focus.index < steps.length ? focus.index : null;

  const chooseOrigin = useCallback((next: TripOrigin) => {
    setOrigin(next);
    setPicking(null);
    setOpen(true);
  }, []);
  const chooseDestination = useCallback((next: DestinationItem | null) => {
    setDestination(next);
    setPicking(null);
    if (next !== null) setOpen(true);
  }, []);
  const swap = useCallback(() => {
    if (origin.place === null || destination === null) return;
    setOrigin(originOfPlace(destination));
    setDestination(origin.place);
  }, [origin, destination]);
  const pickOnMap = useCallback((what: Exclude<Picking, null>) => {
    setPicking(what);
    setOpen(false);
  }, []);
  const cancelPicking = useCallback(() => {
    setPicking(null);
    setOpen(true);
  }, []);
  const focusStep = useCallback((index: number | null) => setFocus(index === null ? null : { key, index }), [key]);

  // A certain fix becomes the start, once, and only after somebody has asked for it here. An uncertain one is a question.
  const asked = useRef(false);
  const { request, match, position, status } = gps;
  const locate = useCallback(() => {
    asked.current = true;
    request();
  }, [request]);
  useEffect(() => {
    if (!asked.current || status !== 'ready' || match === null || position === null) return;
    asked.current = false;
    if (match.status === 'matched' && match.candidates.length === 1)
      setOrigin(originOfCandidate(match.candidates[0]!, position));
  }, [status, match, position]);

  return {
    home,
    open,
    setOpen,
    origin,
    chooseOrigin,
    destination,
    chooseDestination,
    swap: origin.place !== null && destination !== null ? swap : null,
    picking,
    pickOnMap,
    cancelPicking,
    locate,
    options,
    trapClusterIds,
    /** Changes with what a person asks for, never with the clock. Empty without a destination. */
    tripKey,
    result,
    /** The way was right when it was asked for and would be refused to someone who sets off now. Must be shown. */
    late,
    route,
    steps,
    activeStep,
    focusStep,
    /** For the map: the whole way, and the step in focus. Both empty whenever there is no way. */
    routeEdgeIds: route?.edgeIds ?? NO_EDGES,
    focusEdgeIds: activeStep === null ? NO_EDGES : steps[activeStep]!.edgeIds,
  };
}

export type Trip = ReturnType<typeof useTrip>;
