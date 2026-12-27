import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { classifyLifts, classifyPistes } from '@/engine/classify';
import type { SkiDisplay, SkiGraph } from '@/engine/types';
import { useGps, useResortState } from '@/hooks/useResortState';
import type { InspectedFeature, SkiMapHandle } from '@/map/types';
import type { DestinationItem } from '@/routing/gateDestination';
import { classesForCards, destinationOfFeature, originOfFeature, routeBounds, routeOverlayOf, stepFocus, trapsBeforeLevel, viewOnlyIds, visualStates } from '@/routing/mapState';
import { DestinationSidebar } from '@/sidebar/DestinationSidebar';
import { useTrip } from '@/sidebar/useTrip';
import { useMountainClock } from '@/state/mountainClock';
import type { MountainClock } from '@/state/mountainClock';

/** MapLibre, in a chunk of its own. The rescue page never asks for it. */
const SkiMap3D = lazy(() => import('./map/SkiMap3D'));

interface ResortData {
  graph: SkiGraph;
  display: SkiDisplay;
  destinations: readonly DestinationItem[];
}

/** Three chunks of their own, precached with the rest. TypeScript reads JSON enums as plain strings, hence the casts. */
async function loadResort(): Promise<ResortData> {
  const [graph, display, directory] = await Promise.all([
    import('@/data/les-arcs-graph.json'),
    import('@/data/les-arcs-display.json'),
    import('@/data/les-arcs-destinations.json'),
  ]);
  return {
    graph: graph.default as unknown as SkiGraph,
    display: display.default as unknown as SkiDisplay,
    destinations: directory.default.destinations as unknown as DestinationItem[],
  };
}

/** Close enough to see the run under one's feet. */
const CLOSE_UP = 14.8;
/** Below this the drawer lies over the map; from here on it stands beside it. Same number as in index.css. */
const isPhone = () => window.innerWidth < 960;

/** Snow, before there is a map. SOS stands outside of #root and stays in sight. */
const Snow = () => (
  <p role="status" className="map-loading">
    正在载入地图
  </p>
);

interface ResortProps extends ResortData {
  resort: ReturnType<typeof useResortState>;
  clock: MountainClock;
}

function Resort({ graph, display, destinations, resort, clock }: ResortProps) {
  const { levelChosen, closedEdgeIds, addClosedEdges, toggleClosedEdges } = resort;
  const gps = useGps(graph, display, Date.now());
  const trip = useTrip({ graph, destinations, resort, clock, gps });
  const { origin, destination, options, routeEdgeIds, focusEdgeIds, tripKey, chooseOrigin, chooseDestination, setOpen } = trip;
  /** Null until the map can be moved. State and not a ref: a way found before that is shown as soon as it can. */
  const [map, setMap] = useState<SkiMapHandle | null>(null);

  /* ---------- What is on the map ---------- */

  const pistes = useMemo(() => classifyPistes(graph, origin.nodeId, options), [graph, origin.nodeId, options]);
  const lifts = useMemo(() => classifyLifts(graph, origin.nodeId, options), [graph, origin.nodeId, options]);
  const viewOnly = useMemo(() => ({ pistes: viewOnlyIds(display.pistes), lifts: viewOnlyIds(display.lifts) }), [display]);
  const pisteClassById = useMemo(() => classesForCards(pistes, levelChosen), [pistes, levelChosen]);
  const trapHintIds = useMemo(() => trapsBeforeLevel(graph, origin.nodeId, closedEdgeIds, levelChosen), [graph, origin.nodeId, closedEdgeIds, levelChosen]);
  const pisteStates = useMemo(() => visualStates(pistes, viewOnly.pistes, { routeEdgeIds, focusEdgeIds }, levelChosen), [pistes, viewOnly, routeEdgeIds, focusEdgeIds, levelChosen]);
  const liftStates = useMemo(() => visualStates(lifts, viewOnly.lifts, { routeEdgeIds, focusEdgeIds }, levelChosen), [lifts, viewOnly, routeEdgeIds, focusEdgeIds, levelChosen]);
  const { route, steps, activeStep, trapClusterIds } = trip;
  const routeOverlay = useMemo(
    () => routeOverlayOf(graph, { route, steps, activeStep, routeEdgeIds, focusEdgeIds, origin, destination, trapClusterIds }, display),
    [graph, display, route, steps, activeStep, routeEdgeIds, focusEdgeIds, origin, destination, trapClusterIds],
  );

  /* ---------- Where the camera goes ---------- */

  // Only a tap asks for a position, so a new one is always wanted. When it also becomes the start of a way, that way
  // comes one render later and has the last word.
  const shownFix = useRef(gps.position);
  useEffect(() => {
    if (map === null || gps.position === null || shownFix.current === gps.position) return;
    shownFix.current = gps.position;
    map.flyTo({ lon: gps.position.lon, lat: gps.position.lat, zoom: CLOSE_UP });
  }, [map, gps.position]);

  // The way is worked out again every minute, and may become another one or none. The camera only follows a person: a new
  // start, a new destination or another setting. It never moves because a minute has passed.
  const shownTrip = useRef('');
  useEffect(() => {
    if (map === null || shownTrip.current === tripKey) return;
    shownTrip.current = tripKey;
    if (destination === null || routeEdgeIds.length === 0) return;
    const bounds = routeBounds(graph, routeEdgeIds, [origin.nodeId, destination.nodeId]);
    if (bounds) map.fitBounds(bounds, { padding: 64 });
  }, [map, graph, tripKey, routeEdgeIds, origin.nodeId, destination]);

  const showStep = (index: number) => {
    const at = stepFocus(graph, steps[index]!, display);
    if (at) map?.flyTo({ ...at, zoom: CLOSE_UP, pitch: 54 });
    if (isPhone()) setOpen(false);
  };

  /* ---------- What a tap on the map does ---------- */

  const goTo = (feature: InspectedFeature) => {
    const place = destinationOfFeature(graph, destinations, feature);
    if (place) chooseDestination(place);
  };
  const startFrom = (feature: InspectedFeature) => {
    const place = originOfFeature(graph, destinations, feature);
    if (place) chooseOrigin(place);
  };

  return (
    <>
      <div className="map-root" data-sidebar-open={trip.open}>
        <Suspense fallback={<Snow />}>
          <SkiMap3D
            ref={setMap}
            graph={graph}
            destinations={destinations}
            pisteStates={pisteStates}
            liftStates={liftStates}
            routeOverlay={routeOverlay}
            pisteClassById={pisteClassById}
            trapHintIds={trapHintIds}
            closedEdgeIds={closedEdgeIds}
            gpsFix={gps.position}
            gpsStatus={gps.status}
            onRequestGps={gps.request}
            sidebarOpen={trip.open}
            pickMode={trip.picking}
            onPickFeature={(feature, mode) => (mode === 'origin' ? startFrom : goTo)(feature)}
            onGoToFeature={goTo}
            onSetOriginFeature={startFrom}
            onMarkClosed={addClosedEdges}
            onReopenClosed={toggleClosedEdges}
            onChooseLevel={() => setOpen(true)}
            onMapTapBlank={() => {
              if (trip.open && isPhone()) setOpen(false);
            }}
          />
        </Suspense>
      </div>
      {/* Beside the map, not in it: SOS lies over the map and behind the open drawer, which has a link of its own. */}
      <DestinationSidebar graph={graph} display={display} destinations={destinations} resort={resort} clock={clock} gps={gps} trip={trip} onFocusStep={showStep} />
    </>
  );
}

export default function App() {
  // Both here: the clock renders this once a minute, and that is how the closures of yesterday are noticed.
  const resort = useResortState();
  const clock = useMountainClock(resort.simulatedMinutes);
  const [data, setData] = useState<ResortData | null>(null);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  useEffect(() => {
    loadResort().then(setData, (error: unknown) => setFailure({ error }));
  }, []);

  // To the ErrorBoundary, which offers to load the page again and leaves SOS alone.
  if (failure !== null) throw failure.error;
  if (data === null) return <div className="map-root"><Snow /></div>;
  return <Resort {...data} resort={resort} clock={clock} />;
}
