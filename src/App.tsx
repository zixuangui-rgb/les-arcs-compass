import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { CloseIcon, LocateIcon, PeakMarkIcon, PISTE_LABEL, WarningTriangleIcon } from '@/components/icons/AlpineIcons';
import { HelpPanel } from '@/components/help/HelpPanel';
import { AlpineMap } from '@/components/map/AlpineMap';
import type { AlpineMapProps, MapLayerMode } from '@/components/map/AlpineMap';
import { MeetupPanel } from '@/components/meetup/MeetupPanel';
import type { GpsProps, PlacePick } from '@/components/route/LocationPicker';
import { StepThroughButton } from '@/components/route/RouteBriefView';
import {
  DEFAULT_ROUTE_REQUEST,
  departureAt,
  heldDeparture,
  hintForDestination,
  hintForPlace,
  RoutePanel,
  routeOptionsOf,
} from '@/components/route/RoutePanel';
import type { RouteMode, RouteRequest } from '@/components/route/RoutePanel';
import { MobileShell, useMountainClock } from '@/components/shell/MobileShell';
import type { SheetSize, ShellTab } from '@/components/shell/MobileShell';
import { facilityOf } from '@/engine/closures';
import { computeReturnToUCPA, decodeMeetupPlan, findNearestLocation, findRoute, HOME_HUB } from '@/engine/router';
import type { GpsCandidate, GpsMatchResult, MeetupPlan, RouteResult, SkiDisplay, SkiGraph } from '@/engine/types';
import { returnAdvice, useGps, useResortState } from '@/hooks/useResortState';

/* ------------------------------------------------------------------ */
/* Loading                                                             */
/* ------------------------------------------------------------------ */

interface ResortData {
  graph: SkiGraph;
  display: SkiDisplay;
}

/** Two chunks of their own, precached with the rest. TypeScript reads JSON enums as plain strings, hence the casts. */
async function loadResort(): Promise<ResortData> {
  const [graph, display] = await Promise.all([
    import('@/data/les-arcs-graph.json'),
    import('@/data/les-arcs-display.json'),
  ]);
  return { graph: graph.default as unknown as SkiGraph, display: display.default as unknown as SkiDisplay };
}

export default function App() {
  const [resort, setResort] = useState<ResortData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    loadResort().then(
      (data) => live && setResort(data),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, []);

  if (resort) return <Compass {...resort} />;
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center">
      <div role="status" className="flex flex-col items-center gap-3">
        <PeakMarkIcon size={40} className="text-pine" />
        <p className="text-body">{failed ? '雪道图没有铺开。连上网再试一次。' : '正在铺开 Les Arcs 雪道图…'}</p>
        {failed && (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="press h-14 rounded-paper bg-ink px-6 text-body font-semibold text-white"
          >
            再试一次
          </button>
        )}
      </div>
    </main>
  );
}

/* ------------------------------------------------------------------ */
/* The app                                                             */
/* ------------------------------------------------------------------ */

const SUMMIT: PlacePick = { id: 'aiguille-rouge-summit', label: 'Aiguille Rouge 峰顶' };

const subscribeToHash = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};
const readHash = () => window.location.hash;

/** Read and dealt with. replaceState is silent, so tell useSyncExternalStore ourselves. */
function clearHash() {
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  window.dispatchEvent(new Event('hashchange'));
}

/** Degrees to map pixels, Web Mercator like the map itself. */
function onMap({ bounds, width, height }: SkiDisplay, { lat, lon }: { lat: number; lon: number }): { x: number; y: number } {
  const radius = 6_378_137;
  const mercX = (radius * lon * Math.PI) / 180;
  const mercY = radius * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return {
    x: ((mercX - bounds.minMercX) / (bounds.maxMercX - bounds.minMercX)) * width,
    y: ((bounds.maxMercY - mercY) / (bounds.maxMercY - bounds.minMercY)) * height,
  };
}

function Compass({ graph, display }: ResortData) {
  const {
    today,
    profile,
    setProfile,
    closedEdgeIds,
    closedAtByEdge,
    toggleClosedEdge,
    toggleClosedEdges,
    simulatedMinutes,
    setSimulatedMinutes,
  } = useResortState();

  const [activeTab, setActiveTab] = useState<ShellTab | null>(null);
  const [sheetSize, setSheetSize] = useState<SheetSize>('half');
  const [layerMode, setLayerMode] = useState<MapLayerMode>('safe');
  /** Whose lines are on the map. They stay there after the sheet closes. */
  const [mapSource, setMapSource] = useState<'route' | 'meetup' | null>(null);
  /** Every tab opened or closed puts the map's own card away: the two must never stack. */
  const [selectionResetKey, setSelectionResetKey] = useState(0);
  const [focusTarget, setFocusTarget] = useState<AlpineMapProps['focusTarget']>(null);

  const [place, setPlace] = useState<PlacePick>(DEFAULT_ROUTE_REQUEST.origin);
  /** False while `place` is only the default. Nobody has said they are at UCPA. */
  const [placeConfirmed, setPlaceConfirmed] = useState(false);
  /** The route panel is asking "where are you now?", so the answer is about here, not about a plan. */
  const [askingWhere, setAskingWhere] = useState(false);
  /** A new panel is the way to open its picker, also when the tab was open already. */
  const [routePanelKey, setRoutePanelKey] = useState(0);
  const [routePicking, setRoutePicking] = useState(false);
  const grownForSearch = useRef(false);
  const [routeMode, setRouteMode] = useState<RouteMode>('plan');
  const [request, setRequest] = useState<RouteRequest>(DEFAULT_ROUTE_REQUEST);
  const [panelRoute, setPanelRoute] = useState<RouteResult | null>(null);
  const [activeStep, setActiveStep] = useState<number | null>(null);
  const [meetupPlan, setMeetupPlan] = useState<MeetupPlan | null>(null);

  // Opening the help tab ends the demo for good. This covers the render in between.
  const demoMinutes = activeTab === 'help' ? null : simulatedMinutes;
  const clock = useMountainClock(demoMinutes);

  const gps = useGps(graph, display, Date.now());
  const { lastFix } = gps;
  const [gpsCardOpen, setGpsCardOpen] = useState(false);
  // useGps() puts the reason into the match, unless an earlier position is still fresh.
  const gpsError =
    gps.status !== 'error' ? null : gps.position ? '这次没拿到新的定位。先用刚才那次的。' : (gps.match?.message ?? '暂时没拿到定位。');
  // For the help tab. The map and the routes use gps.match, which goes away after five minutes.
  const lastMatch = useMemo(
    () => (lastFix ? findNearestLocation(graph, display, lastFix.lat, lastFix.lon, lastFix.accuracyM) : null),
    [graph, display, lastFix],
  );
  const pickerGps: GpsProps = {
    gpsPosition: gps.position,
    gpsMatch: gps.match,
    gpsStatus: gps.status,
    gpsError,
    onRequestGps: gps.request,
  };
  // The map says what went wrong. A card left waiting would pop up at some later fix.
  useEffect(() => {
    if (gps.status === 'error') setGpsCardOpen(false);
  }, [gps.status]);

  const options = useMemo(() => routeOptionsOf(profile, closedEdgeIds), [profile, closedEdgeIds]);
  const returnPlan = useMemo(
    () => computeReturnToUCPA(graph, place.id, options, clock.minutes),
    [graph, place.id, options, clock.minutes],
  );
  const advice = returnAdvice(returnPlan);

  /* ---------- Getting around ---------- */

  const moveTo = (here: PlacePick) => {
    setPlace(here);
    setPlaceConfirmed(true);
  };

  const openTab = (tab: ShellTab | null) => {
    setActiveTab(tab);
    setSelectionResetKey((key) => key + 1);
    setAskingWhere(false);
    grownForSearch.current = false;
    if (tab === null) setSheetSize('half');
    else setSheetSize((size) => (size === 'peek' ? 'half' : size));
    // Whoever needed help is really out there. No demo time comes back after that.
    if (tab === 'help') setSimulatedMinutes(null);
    // The meetup tab takes over the map once a place to meet is chosen, not before.
    if (tab === 'route') setMapSource('route');
  };

  const openRoute = (mode: RouteMode, change: Partial<RouteRequest>, askWhere = false) => {
    setRouteMode(mode);
    setRequest((prev) => ({ ...prev, startedAt: null, ...change }));
    setActiveStep(null);
    openTab('route');
    setSheetSize('half');
    if (askWhere) {
      setAskingWhere(true);
      setRoutePanelKey((key) => key + 1);
    }
  };

  /** The dock and the return panel answer for the same place, or they would disagree. */
  const openReturn = (from: PlacePick) => {
    const known = placeConfirmed || from.id !== HOME_HUB;
    setPlace(from);
    setPlaceConfirmed(known);
    openRoute('return', { origin: from, showBackup: false }, !known);
  };
  const goHome = () => openReturn(place);

  const changeMode = (mode: RouteMode) => {
    // "From Arc 2000" on the form means more than a place set earlier; "from UCPA" does not.
    if (mode === 'return') openReturn(request.origin.id === HOME_HUB ? place : request.origin);
    else openRoute('plan', {});
  };

  const changeRequest = (next: RouteRequest) => {
    // In return mode, half way along a route, or when asked, a new start means "I am here". On the plan form it may
    // be tomorrow. Compared by identity: choosing UCPA once more is an answer too.
    if (next.origin !== request.origin && (routeMode === 'return' || activeStep !== null || askingWhere)) {
      moveTo(next.origin);
      setAskingWhere(false);
    }
    setRequest(next);
  };

  const standAt = (here: PlacePick) => {
    moveTo(here);
    setRequest((prev) => ({ ...prev, origin: here, showBackup: false, startedAt: null }));
  };

  const selectStep = (idx: number | null) => {
    setActiveStep(idx);
    // The strip only has room for one step. The whole route needs the list back.
    if (idx === null) setSheetSize((size) => (size === 'peek' ? 'half' : size));
  };

  const onPickingChange = (picking: boolean) => {
    setRoutePicking(picking);
    if (picking) return;
    setAskingWhere(false);
    if (!grownForSearch.current) return;
    grownForSearch.current = false;
    setSheetSize('half');
  };

  const focusHub = (hubId: string) => {
    const hub = graph.hubs.find((h) => h.id === hubId);
    if (hub) setFocusTarget((prev) => ({ ...onMap(display, hub), zoom: 1.8, key: (prev?.key ?? 0) + 1 }));
  };

  /* ---------- A friend's link ---------- */

  const hash = useSyncExternalStore(subscribeToHash, readHash);
  const shared = useMemo(
    () => (hash.startsWith('#m=') ? decodeMeetupPlan(hash, graph, today) : null),
    [hash, graph, today],
  );
  const sharedHubId = shared?.ok ? shared.plan.hubId : null;
  useEffect(() => {
    if (sharedHubId === null) return;
    openTab('meetup');
    setSheetSize('half');
    focusHub(sharedHubId);
  }, [hash, sharedHubId]);

  /* ---------- What the map draws ---------- */

  const { origin, destination, allowPedestrianDownload, allowNavetteFallback, showBackup, startedAt } = request;
  const livePlan = showBackup && returnPlan.primary && returnPlan.backup ? returnPlan.backup : returnPlan.primary;
  // Stands still while someone steps through a route, otherwise it follows the clock.
  const departAt = heldDeparture(activeStep !== null, startedAt, clock.minutes) ?? departureAt(routeMode, clock.minutes);

  // An open route panel reports its own result. With the sheet closed, a run marked closed on the map, a new
  // ceiling, a new start or simply a later hour would otherwise leave the old line lying there.
  const routeInputs = [
    graph, options, origin.id, destination?.id, allowPedestrianDownload, allowNavetteFallback, showBackup, routeMode, departAt,
  ];
  const seenInputs = useRef(routeInputs);
  useEffect(() => {
    const changed = routeInputs.some((value, i) => value !== seenInputs.current[i]);
    seenInputs.current = routeInputs;
    if (!changed || activeTab === 'route') return;
    const found =
      routeMode === 'return'
        ? livePlan
        : destination
          ? findRoute(graph, origin.id, destination.id, {
              ...options,
              allowPedestrianDownload,
              allowNavetteFallback,
              departAtMinutes: departAt,
            })
          : null;
    const next = found?.ok ? found : null;
    setPanelRoute(next);
    // The same way a minute later: step 3 is still step 3.
    if (next?.edgeIds.join() === panelRoute?.edgeIds.join()) return;
    setActiveStep(null);
    setRequest((prev) => (prev.startedAt === null ? prev : { ...prev, startedAt: null }));
  });

  // Meetup routes follow each squad's own settings, so only the panel can redo them. Until then, draw nothing wrong.
  useEffect(() => {
    const closed = new Set(closedEdgeIds.map(facilityOf));
    setMeetupPlan((plan) =>
      plan && [...plan.routeA.edgeIds, ...plan.routeB.edgeIds].some((id) => closed.has(facilityOf(id))) ? null : plan,
    );
  }, [closedEdgeIds]);

  const drawn = activeTab === 'help' ? null : mapSource;
  const routeOnMap = routeMode === 'return' && activeTab !== 'route' && activeStep === null ? livePlan : panelRoute;
  const activeRoute = drawn === 'route' ? routeOnMap : drawn === 'meetup' ? (meetupPlan?.routeA ?? null) : null;
  const secondaryRoute = drawn === 'meetup' ? (meetupPlan?.routeB ?? null) : null;

  /* ---------- The dock ---------- */

  // Still "at UCPA", but a plan leads away from it: the hour that matters is the one at the far end.
  const headingOut =
    place.id === HOME_HUB && mapSource === 'route' && routeMode === 'plan' && panelRoute !== null && panelRoute.steps.length > 0;
  const farEnd = headingOut && destination && destination.id !== HOME_HUB ? destination : null;
  const arriveAt = departAt + (panelRoute?.minutesRange[1] ?? 0);
  const farEndId = farEnd?.id;
  const farEndPlan = useMemo(
    () => (farEndId === undefined ? null : computeReturnToUCPA(graph, farEndId, options, arriveAt)),
    [graph, farEndId, options, arriveAt],
  );
  const returnHint =
    (farEnd && farEndPlan ? hintForDestination(farEndPlan, farEnd.label) : place.id !== HOME_HUB ? hintForPlace(returnPlan, place.label) : null) ??
    advice.hint;

  /* ---------- Render ---------- */

  const canStepThrough =
    activeTab === 'route' && sheetSize !== 'peek' && !routePicking && activeStep === null && (panelRoute?.steps.length ?? 0) > 1;
  const sheetOpen = activeTab !== null && sheetSize !== 'peek';
  const sheetPeeking = activeTab !== null && sheetSize === 'peek';
  const sheetTitle =
    activeTab === 'route'
      ? routeMode === 'return'
        ? '回 UCPA 1600'
        : '路线'
      : activeTab === 'meetup'
        ? '小队汇合'
        : activeTab === 'help'
          ? '求助与锦囊'
          : undefined;

  const requestGps = () => {
    setGpsCardOpen(true);
    gps.request();
  };

  return (
    <MobileShell
      map={
        <>
          <AlpineMap
            display={display}
            graph={graph}
            profile={profile}
            layerMode={layerMode}
            onLayerModeChange={setLayerMode}
            activeRoute={activeRoute}
            secondaryRoute={secondaryRoute}
            activeStepIndex={drawn === 'route' ? activeStep : null}
            currentHubId={place.id}
            gpsPosition={gps.position}
            closedEdgeIds={closedEdgeIds}
            closedAtByEdge={closedAtByEdge}
            onToggleClosedEdge={toggleClosedEdge}
            onToggleClosedEdges={toggleClosedEdges}
            onPickOrigin={(id, label) => {
              const here = { id, label };
              moveTo(here);
              openRoute('plan', { origin: here, showBackup: false });
            }}
            onPickDestination={(id, label) => openRoute('plan', { destination: { id, label } })}
            onRequestGps={requestGps}
            gpsStatus={gps.status}
            gpsError={gpsError}
            onDismissGpsError={gps.dismissError}
            sheetOpen={sheetOpen}
            sheetPeeking={sheetPeeking}
            // Its card needs the room the sheet has taken.
            onMapFeatureSelect={(hasSelection) => {
              if (hasSelection && activeTab !== null) setSheetSize('peek');
            }}
            selectionResetKey={selectionResetKey}
            focusTarget={focusTarget}
          />

          {/* Clear of the status bar, the compass and the sheet. Notes only take the height they need. */}
          <div
            className="pointer-events-none absolute left-2.5 right-16 z-10 flex flex-col items-start gap-2"
            style={{
              top: 'calc(3.5rem + env(safe-area-inset-top, 0px))',
              bottom: sheetOpen ? 'calc(52% + 0.75rem)' : sheetPeeking ? '8rem' : '5rem',
            }}
          >
            {shared?.ok === false && (
              <MapNote title="汇合链接读不出来" onClose={clearHash}>
                <p className="flex items-start gap-2 text-label">
                  <WarningTriangleIcon size={18} className="mt-px flex-none" />
                  请队友重新发一次，或直接问清时间和地点。
                </p>
              </MapNote>
            )}
            {gpsCardOpen && activeTab !== 'help' && gps.status === 'ready' && gps.match && gps.match.status !== 'off_map' && (
              <GpsNote
                match={gps.match}
                onConfirm={(here) => {
                  setGpsCardOpen(false);
                  standAt(here);
                }}
                onClose={() => setGpsCardOpen(false)}
              />
            )}
            {activeTab === null && activeRoute && (
              <button
                type="button"
                onClick={() => setMapSource(null)}
                className="press pointer-events-auto flex h-12 flex-none items-center rounded-paper"
              >
                <span className="paper-pill text-label font-semibold">
                  收起路线
                  <CloseIcon size={14} />
                </span>
              </button>
            )}
          </div>
        </>
      }
      profile={profile}
      onProfileChange={setProfile}
      // Null on the help tab as well: the advice below is real there, so it must not be labelled a demo.
      simulatedMinutes={demoMinutes}
      onSimulatedMinutesChange={setSimulatedMinutes}
      activeTab={activeTab}
      onActiveTabChange={openTab}
      sheetSize={sheetSize}
      onSheetSizeChange={setSheetSize}
      sheetTitle={sheetTitle}
      sheetFooter={
        canStepThrough && (
          <StepThroughButton
            onClick={() => {
              // Going for real now, so the plan stops following the clock.
              setRequest((prev) => ({ ...prev, startedAt: departureAt(routeMode, clock.minutes) }));
              setActiveStep(0);
            }}
          />
        )
      }
      returnHint={returnHint}
      returnDeadline={advice.deadline}
      returnUrgent={returnPlan.status === 'tight'}
      onReturnHome={goHome}
      returnOpen={activeTab === 'route' && routeMode === 'return'}
    >
      {activeTab === 'route' && (
        <RoutePanel
          key={routePanelKey}
          {...pickerGps}
          mode={routeMode}
          onModeChange={changeMode}
          graph={graph}
          display={display}
          profile={profile}
          nowMinutes={clock.minutes}
          simulated={clock.simulated}
          request={request}
          onRequestChange={changeRequest}
          hostReturnPlan={origin.id === place.id ? returnPlan : null}
          closedEdgeIds={closedEdgeIds}
          closedAtByEdge={closedAtByEdge}
          onToggleClosedEdges={toggleClosedEdges}
          sheetSize={sheetSize}
          openPickerImmediately={askingWhere}
          onPickingChange={onPickingChange}
          onSearchFocus={() => {
            if (sheetSize === 'full') return;
            grownForSearch.current = true;
            setSheetSize('full');
          }}
          stepButtonInFooter
          activeStepIndex={activeStep}
          onSelectStep={selectStep}
          onRouteChange={setPanelRoute}
          onShowStepOnMap={(idx) => {
            setActiveStep(idx);
            setSheetSize('peek');
          }}
          onOpenHelp={() => openTab('help')}
        />
      )}
      {activeTab === 'meetup' && (
        <MeetupPanel
          graph={graph}
          profile={profile}
          clockMinutes={clock.minutes}
          simulated={clock.simulated}
          startAId={place.id}
          closedEdgeIds={closedEdgeIds}
          closedAtByEdge={closedAtByEdge}
          onToggleClosedEdges={toggleClosedEdges}
          incomingSharedPlan={shared?.ok ? shared : null}
          onDismissIncoming={clearHash}
          onFocusHub={(hubId) => {
            setSheetSize('peek');
            focusHub(hubId);
          }}
          onSelectPlan={(plan) => {
            setMeetupPlan(plan);
            if (plan) setMapSource('meetup');
          }}
          onNavigateToHub={(hubId, askOrigin = false) => {
            const hub = graph.hubs.find((h) => h.id === hubId);
            if (hub) openRoute('plan', { origin: place, destination: { id: hub.id, label: hub.shortName } }, askOrigin);
          }}
          onReturnHome={goHome}
        />
      )}
      {activeTab === 'help' && (
        <HelpPanel
          info={display.info}
          lastFix={lastFix}
          lastMatch={lastMatch}
          gpsStatus={gps.status}
          gpsError={gpsError}
          onRequestGps={gps.request}
          onOpenReturnHome={goHome}
          onOpenSummitRoute={() => openRoute('plan', { destination: SUMMIT, allowPedestrianDownload: true })}
        />
      )}
    </MobileShell>
  );
}

/* ------------------------------------------------------------------ */
/* Notes on the map                                                    */
/* ------------------------------------------------------------------ */

function MapNote({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="paper-card fade-in pointer-events-auto flex min-h-0 w-full max-w-80 flex-col overflow-hidden"
    >
      <header className="flex flex-none items-center gap-2 pl-3">
        <h3 className="min-w-0 flex-1 text-body font-semibold">{title}</h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭"
          className="press grid size-12 flex-none place-items-center rounded-paper active:bg-sunken"
        >
          <CloseIcon size={20} />
        </button>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-3 pb-3">{children}</div>
    </section>
  );
}

/** The routing start the engine chose: the lower end of a run, or the top station when under a cable. */
function placeOf({ kind, id, name, grade, onCable, nodeId }: GpsCandidate): PlacePick {
  if (kind === 'hub') return { id, label: name ?? id };
  if (kind === 'piste') return { id: nodeId, label: `${name ?? `没名字的${PISTE_LABEL[grade ?? 'unknown']}`} 下端` };
  const lift = name ?? '没名字的缆车';
  return { id: nodeId, label: onCable ? `${lift} 上站` : lift };
}

/** GPS only suggests. Nothing moves until someone who can read the sign says so. */
function GpsNote({ match, onConfirm, onClose }: { match: GpsMatchResult; onConfirm: (here: PlacePick) => void; onClose: () => void }) {
  return (
    <MapNote title="你在哪一处？" onClose={onClose}>
      <p role="status" className="text-label">
        {match.message}
      </p>
      {match.candidates.length > 0 && (
        <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
          {match.candidates.map((candidate) => {
            const here = placeOf(candidate);
            return (
              <li key={`${candidate.kind}-${candidate.id}-${candidate.nodeId}`}>
                <button
                  type="button"
                  onClick={() => onConfirm(here)}
                  className="press flex min-h-12 w-full items-center gap-2 rounded-paper border border-line-strong px-3 py-1 text-left text-label font-semibold active:bg-sunken"
                >
                  <LocateIcon size={18} className="flex-none" />
                  <span className="min-w-0 flex-1">{here.label}</span>
                  <span className="tnum flex-none font-normal text-granite">{candidate.distanceM} m</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-2 text-micro text-granite">位置只在这部手机上用。</p>
    </MapNote>
  );
}
