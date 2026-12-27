import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { CloseIcon, LocateIcon, PeakMarkIcon, PISTE_LABEL, WarningTriangleIcon } from '@/components/icons/AlpineIcons';
import { HelpPanel } from '@/components/help/HelpPanel';
import { AlpineMap } from '@/components/map/AlpineMap';
import type { MapLayerMode } from '@/components/map/AlpineMap';
import { facilityOf } from '@/components/map/FeatureDrawerCard';
import { MeetupPanel } from '@/components/meetup/MeetupPanel';
import type { PlacePick } from '@/components/route/LocationPicker';
import { DEFAULT_ROUTE_REQUEST, departureFor, RoutePanel, routeOptionsOf } from '@/components/route/RoutePanel';
import type { RouteMode, RouteRequest } from '@/components/route/RoutePanel';
import { MobileShell, useMountainClock } from '@/components/shell/MobileShell';
import type { SheetSize, ShellTab } from '@/components/shell/MobileShell';
import { computeReturnToUCPA, decodeMeetupPlan, findRoute, HOME_HUB } from '@/engine/router';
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

function Compass({ graph, display }: ResortData) {
  const { today, profile, setProfile, closedEdgeIds, toggleClosedEdge, simulatedMinutes, setSimulatedMinutes } =
    useResortState();

  const [activeTab, setActiveTab] = useState<ShellTab | null>(null);
  const [sheetSize, setSheetSize] = useState<SheetSize>('half');
  const [layerMode, setLayerMode] = useState<MapLayerMode>('safe');
  /** Whose lines are on the map. They stay there after the sheet closes. */
  const [mapSource, setMapSource] = useState<'route' | 'meetup' | null>(null);

  const [place, setPlace] = useState<PlacePick>(DEFAULT_ROUTE_REQUEST.origin);
  const [routeMode, setRouteMode] = useState<RouteMode>('plan');
  const [request, setRequest] = useState<RouteRequest>(DEFAULT_ROUTE_REQUEST);
  const [panelRoute, setPanelRoute] = useState<RouteResult | null>(null);
  const [activeStep, setActiveStep] = useState<number | null>(null);
  const [meetupPlan, setMeetupPlan] = useState<MeetupPlan | null>(null);

  // Someone asking for help must never read advice worked out for a demo time.
  const demoMinutes = activeTab === 'help' ? null : simulatedMinutes;
  const clock = useMountainClock(demoMinutes);
  const gps = useGps(graph, display, Date.now());
  const [gpsCardOpen, setGpsCardOpen] = useState(false);

  const options = useMemo(() => routeOptionsOf(profile, closedEdgeIds), [profile, closedEdgeIds]);
  const returnPlan = useMemo(
    () => computeReturnToUCPA(graph, place.id, options, clock.minutes),
    [graph, place.id, options, clock.minutes],
  );
  const advice = returnAdvice(returnPlan);

  /* ---------- Getting around ---------- */

  const openTab = (tab: ShellTab | null) => {
    setActiveTab(tab);
    if (tab === null) setSheetSize('half');
    else setSheetSize((size) => (size === 'peek' ? 'half' : size));
    if (tab === 'route' || tab === 'meetup') setMapSource(tab);
  };

  const openRoute = (mode: RouteMode, change: Partial<RouteRequest>) => {
    setRouteMode(mode);
    setRequest((prev) => ({ ...prev, startedAt: null, ...change }));
    setActiveStep(null);
    openTab('route');
    setSheetSize('half');
  };

  /** The dock and the return panel answer for the same place, or they would disagree. */
  const openReturn = (from: PlacePick) => {
    // Real people leave the help page for this. Their way home runs on real time.
    if (activeTab === 'help') setSimulatedMinutes(null);
    setPlace(from);
    openRoute('return', { origin: from, showBackup: false });
  };
  const goHome = () => openReturn(place);

  const changeMode = (mode: RouteMode) => {
    // "From Arc 2000" on the form means more than a place set earlier; "from UCPA" does not.
    if (mode === 'return') openReturn(request.origin.id === HOME_HUB ? place : request.origin);
    else openRoute('plan', {});
  };

  const changeRequest = (next: RouteRequest) => {
    // In return mode, or half way along a route, a new start means "I am here". On the plan form it may be tomorrow.
    if (next.origin.id !== request.origin.id && (routeMode === 'return' || activeStep !== null)) setPlace(next.origin);
    setRequest(next);
  };

  const standAt = (here: PlacePick) => {
    setPlace(here);
    setRequest((prev) => ({ ...prev, origin: here, showBackup: false, startedAt: null }));
  };

  /* ---------- A friend's link ---------- */

  const hash = useSyncExternalStore(subscribeToHash, readHash);
  const [dismissedHash, setDismissedHash] = useState<string | null>(null);
  const shared = useMemo(
    () => (hash.startsWith('#m=') ? decodeMeetupPlan(hash, graph, today) : null),
    [hash, graph, today],
  );
  const linkWorks = shared?.ok === true;
  useEffect(() => {
    if (!linkWorks) return;
    setActiveTab('meetup');
    setSheetSize('half');
    setMapSource('meetup');
  }, [hash, linkWorks]);

  /* ---------- What the map draws ---------- */

  // An open route panel reports its own result. With the sheet closed, a run marked closed on the map,
  // a new ceiling or a new start would otherwise leave the old line lying there.
  const { origin, destination, allowPedestrianDownload, allowNavetteFallback, showBackup } = request;
  const routeInputs = [graph, options, origin.id, destination?.id, allowPedestrianDownload, allowNavetteFallback, routeMode];
  const seenInputs = useRef(routeInputs);
  useEffect(() => {
    const changed = routeInputs.some((value, i) => value !== seenInputs.current[i]);
    seenInputs.current = routeInputs;
    if (!changed || activeTab === 'route') return;
    const result =
      routeMode === 'plan' && destination
        ? findRoute(graph, origin.id, destination.id, {
            ...options,
            allowPedestrianDownload,
            allowNavetteFallback,
            departAtMinutes: departureFor(clock.minutes).minutes,
          })
        : null;
    setPanelRoute(result?.ok ? result : null);
    setActiveStep(null);
    setRequest((prev) => ({ ...prev, startedAt: null }));
  });

  // Meetup routes follow each squad's own settings, so only the panel can redo them. Until then, draw nothing wrong.
  useEffect(() => {
    const closed = new Set(closedEdgeIds.map(facilityOf));
    setMeetupPlan((plan) =>
      plan && [...plan.routeA.edgeIds, ...plan.routeB.edgeIds].some((id) => closed.has(facilityOf(id))) ? null : plan,
    );
  }, [closedEdgeIds]);

  const drawn = activeTab === 'help' ? null : mapSource;
  const livePlan = showBackup && returnPlan.primary && returnPlan.backup ? returnPlan.backup : returnPlan.primary;
  const routeOnMap = routeMode === 'return' && activeTab !== 'route' && activeStep === null ? livePlan : panelRoute;
  const activeRoute = drawn === 'route' ? routeOnMap : drawn === 'meetup' ? (meetupPlan?.routeA ?? null) : null;
  const secondaryRoute = drawn === 'meetup' ? (meetupPlan?.routeB ?? null) : null;

  /* ---------- Render ---------- */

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
            onToggleClosedEdge={toggleClosedEdge}
            onPickOrigin={(id, label) => {
              const here = { id, label };
              setPlace(here);
              openRoute('plan', { origin: here, showBackup: false });
            }}
            onPickDestination={(id, label) => openRoute('plan', { destination: { id, label } })}
            onRequestGps={requestGps}
            gpsStatus={gps.status}
            sheetOpen={sheetOpen}
            sheetPeeking={sheetPeeking}
          />

          {/* Clear of the status bar, the compass, the sheet, and the middle where the GPS dot lands. */}
          <div
            className="pointer-events-none absolute left-2.5 right-16 z-10 flex flex-col items-start gap-2"
            style={{
              top: 'calc(3.5rem + env(safe-area-inset-top, 0px))',
              bottom: sheetOpen ? 'calc(52% + 4.5rem)' : '54%',
            }}
          >
            {shared?.ok === false && dismissedHash !== hash && (
              <MapNote title="汇合链接读不出来" onClose={() => setDismissedHash(hash)}>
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
      returnHint={advice.hint}
      returnDeadline={advice.deadline}
      onReturnHome={goHome}
      returnOpen={activeTab === 'route' && routeMode === 'return'}
    >
      {activeTab === 'route' && (
        <RoutePanel
          mode={routeMode}
          onModeChange={changeMode}
          graph={graph}
          display={display}
          profile={profile}
          nowMinutes={clock.minutes}
          simulated={clock.simulated}
          request={request}
          onRequestChange={changeRequest}
          closedEdgeIds={closedEdgeIds}
          onToggleClosedEdge={toggleClosedEdge}
          activeStepIndex={activeStep}
          onSelectStep={setActiveStep}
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
          clockMinutes={clock.minutes}
          simulated={clock.simulated}
          startAId={place.id}
          closedEdgeIds={closedEdgeIds}
          incomingSharedPlan={shared?.ok ? shared : null}
          onSelectPlan={setMeetupPlan}
          onNavigateToHub={(hubId) => {
            const hub = graph.hubs.find((h) => h.id === hubId);
            if (hub) openRoute('plan', { origin: place, destination: { id: hub.id, label: hub.shortName } });
          }}
          onReturnHome={goHome}
        />
      )}
      {activeTab === 'help' && (
        <HelpPanel
          gpsMatch={gps.match}
          gpsPosition={gps.position}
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
