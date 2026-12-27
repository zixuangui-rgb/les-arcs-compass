/**
 * Content of the 路线 tab. `plan` answers "how do I get there", `return` answers "how do I get home"
 * with no form in front of it. The host owns the request, so switching tabs loses nothing.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { facilityOf, groupClosedEdges } from '@/engine/closures';
import { BUFFER_FROM, HOME_BY, HOME_HUB, computeReturnToUCPA, findRoute, toClock } from '@/engine/router';
import type {
  CuratedInfo,
  ReturnPlan,
  RouteFailure,
  RouteOptions,
  RouteResult,
  RouteSuggestion,
  SkiDisplay,
  SkiGraph,
} from '@/engine/types';
import {
  ChevronIcon,
  ChevronRightIcon,
  CloseIcon,
  LocateIcon,
  NavetteBusIcon,
  PISTE_LABEL,
  PhoneIcon,
  RescueCrossIcon,
  SwapIcon,
  UcpaChaletIcon,
  WalkIcon,
  WarningTriangleIcon,
} from '@/components/icons/AlpineIcons';
import { telHref } from '@/components/help/FrenchCardOverlay';
import type { SheetSize } from '@/components/shell/MobileShell';
import type { SkiProfile } from '@/components/shell/ProfileSheet';
import { LocationPicker } from './LocationPicker';
import type { GpsProps, PlacePick } from './LocationPicker';
import { ClosureReceiptBar, Hazard, Notice, RouteBriefView, StepTitle, formatDistance, formatRange } from './RouteBriefView';
import type { ClosureReceipt } from './RouteBriefView';

/* ------------------------------------------------------------------ */
/* Contract with the host                                              */
/* ------------------------------------------------------------------ */

export type RouteMode = 'plan' | 'return';

export interface RouteRequest {
  /** Start of a plan, and "where I am" for the way home. */
  origin: PlacePick;
  destination: PlacePick | null;
  allowPedestrianDownload: boolean;
  allowNavetteFallback: boolean;
  /** Return mode: show the alternative instead of the main plan. */
  showBackup: boolean;
  /**
   * Departure time frozen while someone steps through a route, otherwise null. Without it the plan would
   * be recomputed every minute from a start they left long ago, and change under them on the chairlift.
   */
  startedAt: number | null;
}

export const DEFAULT_ROUTE_REQUEST: RouteRequest = {
  origin: { id: HOME_HUB, label: 'UCPA 1600' },
  destination: null,
  allowPedestrianDownload: false,
  allowNavetteFallback: false,
  showBackup: false,
  startedAt: null,
};

/** Use the same options for the dock hint, or the dock and this panel could disagree. */
export function routeOptionsOf(profile: SkiProfile, closedEdgeIds: readonly string[]): RouteOptions {
  return {
    maxGrade: profile.maxGrade,
    includeNatur: profile.includeNatur,
    equipment: profile.equipment,
    avoidDragLifts: profile.avoidDragLifts,
    closedEdgeIds,
  };
}

export interface RoutePanelProps extends GpsProps {
  mode: RouteMode;
  onModeChange: (mode: RouteMode) => void;
  graph: SkiGraph;
  display: SkiDisplay;
  profile: SkiProfile;
  /** Minutes since midnight, Europe/Paris: useMountainClock().minutes. */
  nowMinutes: number;
  /** nowMinutes is a demo time. */
  simulated?: boolean;
  request: RouteRequest;
  onRequestChange: (next: RouteRequest) => void;
  /**
   * The way home the host has worked out for its own dock: same options, same minute. Pass it only when
   * `request.origin` is the place it was worked out for. Without it the panel does the work again.
   */
  hostReturnPlan?: ReturnPlan | null;
  closedEdgeIds: string[];
  /** Edge id -> 'HH:mm' of the sighting. */
  closedAtByEdge?: Record<string, string>;
  /** A whole run or lift in one call. */
  onToggleClosedEdges: (edgeIds: string[]) => void;
  sheetSize?: SheetSize;
  /** Ask "where are you?" first. Read once, when the panel mounts. */
  openPickerImmediately?: boolean;
  /** The picker has replaced the route, or is gone again. */
  onPickingChange?: (picking: boolean) => void;
  onSearchFocus?: () => void;
  /** The host pins 一段一段看 under the sheet. */
  stepButtonInFooter?: boolean;
  activeStepIndex: number | null;
  onSelectStep: (idx: number | null) => void;
  /** The route on screen, for the map. null = nothing to draw. */
  onRouteChange?: (route: RouteResult | null) => void;
  /** Shrink the sheet and centre the map on this step. */
  onShowStepOnMap: (idx: number) => void;
  /** Opens the help tab: phone numbers and French cards. */
  onOpenHelp: () => void;
  ceilingRaisedNotice?: string | null;
}

/* ------------------------------------------------------------------ */
/* Presets                                                             */
/* ------------------------------------------------------------------ */

const SUMMIT = 'aiguille-rouge-summit';
const SUMMIT_BASE = 'arc-2000-bowl';
/** Photos and a look around before queueing for the ride down. */
const SUMMIT_STAY_MIN = 20;

interface Preset {
  hub: string;
  title: string;
  short: string;
  detail: string;
  /** Riding down is the point of this trip. */
  rideDown?: boolean;
}

const PRESETS: Preset[] = [
  {
    hub: SUMMIT,
    title: '观光登顶 Aiguille Rouge（3\u00a0226 m）',
    short: 'Aiguille Rouge',
    detail: '坐缆车上去看，再坐缆车下来，不用滑黑道。',
    rideDown: true,
  },
  { hub: 'arc-1800-mille8', title: 'Arc 1800 · Mille8', short: 'Arc 1800', detail: '新手练习区和商业村。' },
  { hub: 'arc-2000-bowl', title: 'Arc 1950 / 2000 高山雪碗', short: 'Arc 2000', detail: '在山脊另一侧，回来要坐缆车或班车。' },
  { hub: 'col-de-la-chal', title: 'Col de la Chal 观景鞍部', short: 'Col de la Chal', detail: '约 2\u00a0530 m，迎风，天气好再去。' },
  {
    hub: 'plan-peisey',
    title: 'Peisey-Vallandry · Vanoise Express 站',
    short: 'Peisey',
    detail: '林间雪道。没有到 1600 的免费班车，早点往回走。',
  },
  {
    hub: 'villaroger-base',
    title: 'Villaroger 1\u00a0200 m 长距离下山',
    short: 'Villaroger',
    detail: '一路是红道和黑道。没有到 1600 的免费班车，午后别去。',
  },
];

/* ------------------------------------------------------------------ */
/* Time                                                                */
/* ------------------------------------------------------------------ */

const MORNING = 9 * 60 + 30;
const EVENING_FROM = 18 * 60;
const MORNING_UNTIL = 8 * 60 + 30;
/** A frozen departure older than this was forgotten, not ridden. */
const HOLD_MAX_MIN = 180;

/** At dinner people plan tomorrow. Between dusk and dinner they may still be out, so no guessing then. */
export function departureFor(now: number): { minutes: number; note: string | null } {
  if (now >= EVENING_FROM) return { minutes: MORNING, note: `今天的缆车已经停了，按明早 ${toClock(MORNING)} 出发算。` };
  if (now < MORNING_UNTIL) return { minutes: MORNING, note: `缆车还没开，按上午 ${toClock(MORNING)} 出发算。` };
  return { minutes: now, note: null };
}

/** On the way home it is always now. A plan waits for the lifts to run. */
export const departureAt = (mode: RouteMode, now: number): number => (mode === 'return' ? now : departureFor(now).minutes);

/** The frozen departure, or null when nobody is stepping through a route or it is too old to be true. */
export function heldDeparture(stepping: boolean, startedAt: number | null, now: number): number | null {
  return stepping && startedAt !== null && now >= startedAt && now - startedAt <= HOLD_MAX_MIN ? startedAt : null;
}

/* ------------------------------------------------------------------ */
/* Dock line                                                           */
/* ------------------------------------------------------------------ */

/** One line of a 320px phone. The time must survive, so the name gives way. */
const clip = (label: string, max: number) => (label.length > max ? `${label.slice(0, max - 1).trimEnd()}…` : label);

/** `plan` starts at the destination, at the slow arrival time. null = nothing useful to say. */
export function hintForDestination(plan: ReturnPlan, label: string): string | null {
  const name = clip(label, 12);
  if (plan.latestDepartureMinutes !== null) return `到 ${name} 后，最晚 ${toClock(plan.latestDepartureMinutes)} 往回走`;
  return plan.primary === null && plan.status !== 'home' ? `现在去 ${name}，来不及回来` : null;
}

/** Says from where. A time without a place is worthless once people have moved on. null = keep the general line. */
export function hintForPlace(plan: ReturnPlan, label: string): string | null {
  if (plan.latestDepartureMinutes === null) return null;
  const latest = toClock(plan.latestDepartureMinutes);
  const name = clip(label, 16);
  if (plan.status === 'tight') return `现在就走，${latest} 前 · 从 ${name}`;
  return plan.status === 'navette' ? `从 ${name} · ${latest} 前去坐班车` : `从 ${name} · ${latest} 前走`;
}

/* ------------------------------------------------------------------ */
/* Panel                                                               */
/* ------------------------------------------------------------------ */

export function RoutePanel({
  mode,
  onModeChange,
  graph,
  display,
  profile,
  nowMinutes,
  simulated = false,
  request,
  onRequestChange,
  hostReturnPlan = null,
  closedEdgeIds,
  closedAtByEdge,
  onToggleClosedEdges,
  sheetSize = 'half',
  openPickerImmediately = false,
  onPickingChange,
  onSearchFocus,
  stepButtonInFooter = false,
  activeStepIndex,
  onSelectStep,
  onRouteChange,
  onShowStepOnMap,
  onOpenHelp,
  ceilingRaisedNotice = null,
  gpsPosition,
  gpsMatch,
  gpsStatus,
  gpsError,
  onRequestGps,
}: RoutePanelProps) {
  const id = useId();
  const [picking, setPicking] = useState<'origin' | 'destination' | null>(openPickerImmediately ? 'origin' : null);
  const [receipt, setReceipt] = useState<ClosureReceipt | null>(null);
  const [lastMode, setLastMode] = useState(mode);
  // The dock must land on the result, never on a picker left open.
  if (mode !== lastMode) {
    setLastMode(mode);
    setPicking(null);
  }

  const { origin, destination, allowPedestrianDownload, allowNavetteFallback, startedAt } = request;
  const held = heldDeparture(activeStepIndex !== null, startedAt, nowMinutes);
  const departure = departureFor(nowMinutes);
  const returnAt = held ?? nowMinutes;
  const planAt = held ?? departure.minutes;

  const options = useMemo(() => routeOptionsOf(profile, closedEdgeIds), [profile, closedEdgeIds]);
  // A frozen departure is another minute than the host's.
  const known = held === null ? hostReturnPlan : null;
  const plan = useMemo(
    () => (mode === 'return' ? (known ?? computeReturnToUCPA(graph, origin.id, options, returnAt)) : null),
    [mode, known, graph, origin.id, options, returnAt],
  );
  const planned = useMemo(
    () =>
      mode === 'plan' && destination
        ? findRoute(graph, origin.id, destination.id, {
            ...options,
            allowPedestrianDownload,
            allowNavetteFallback,
            departAtMinutes: planAt,
          })
        : null,
    [mode, graph, origin.id, destination, options, allowPedestrianDownload, allowNavetteFallback, planAt],
  );

  // `ski_late` is beyond our own margin: it can be read, but it is never the plan on the map.
  const backupUsable = plan !== null && plan.primary !== null && plan.backup !== null;
  const onBackup = request.showBackup && backupUsable;
  const shown = mode === 'return' ? (plan ? (onBackup ? plan.backup : plan.primary) : null) : planned?.ok ? planned : null;

  const signature = `${mode}|${shown ? shown.edgeIds.join('|') : 'none'}`;
  // Keyed on the path, not on object identity: a host passing a fresh array each render must not loop.
  useEffect(() => {
    onRouteChange?.(shown);
  }, [signature]);

  // Step 3 of another route is not step 3 of this one.
  const seenSignature = useRef(signature);
  useEffect(() => {
    if (seenSignature.current === signature) return;
    seenSignature.current = signature;
    if (activeStepIndex !== null) onSelectStep(null);
    if (request.startedAt !== null) onRequestChange({ ...request, startedAt: null });
  });

  // The button that opened the picker was unmounted with it; give focus back to its successor.
  const openedFrom = useRef<'origin' | 'destination' | null>(null);
  useEffect(() => {
    if (picking !== null) {
      openedFrom.current = picking;
      return;
    }
    if (openedFrom.current) document.getElementById(`${id}-${openedFrom.current}`)?.focus();
    openedFrom.current = null;
  }, [picking, id]);

  const onPickingChangeRef = useRef(onPickingChange);
  useEffect(() => {
    onPickingChangeRef.current = onPickingChange;
  }, [onPickingChange]);
  const isPicking = picking !== null;
  useEffect(() => onPickingChangeRef.current?.(isPicking), [isPicking]);

  const update = (patch: Partial<RouteRequest>) => {
    setReceipt(null);
    onRequestChange({ ...request, startedAt: null, ...patch });
    if (activeStepIndex !== null) onSelectStep(null);
  };
  /** Tapping a card is only a look: the plan goes on following the clock. */
  const selectStep = (idx: number | null) => {
    if (idx === null && startedAt !== null) onRequestChange({ ...request, startedAt: null });
    onSelectStep(idx);
  };
  const stepThrough = (idx: number) => {
    if (held === null) onRequestChange({ ...request, startedAt: departureAt(mode, nowMinutes) });
    onSelectStep(idx);
  };

  if (picking !== null) {
    return (
      <LocationPicker
        key={picking}
        graph={graph}
        purpose={picking}
        value={picking === 'origin' ? origin : destination}
        gpsPosition={gpsPosition}
        gpsMatch={gpsMatch}
        gpsStatus={gpsStatus}
        gpsError={gpsError}
        onRequestGps={onRequestGps}
        onSearchFocus={onSearchFocus}
        onClose={() => setPicking(null)}
        onPick={(place) => {
          setPicking(null);
          update(picking === 'origin' ? { origin: place, showBackup: false } : { destination: place });
        }}
      />
    );
  }

  const brief = (route: RouteResult, compactHeader = false) => (
    <RouteBriefView
      route={route}
      graph={graph}
      activeStepIndex={activeStepIndex}
      onSelectStep={selectStep}
      onStepThrough={stepThrough}
      closedEdgeIds={closedEdgeIds}
      onToggleClosedEdges={onToggleClosedEdges}
      onMarkedClosed={setReceipt}
      profile={profile}
      ceilingRaisedNotice={ceilingRaisedNotice}
      compactHeader={compactHeader}
      sheetSize={sheetSize}
      // The answer above the way home already carries the tag.
      tag={mode === 'plan' && simulated ? <DemoTag /> : undefined}
      stepButtonInFooter={stepButtonInFooter}
      onShowStepOnMap={onShowStepOnMap}
      onStartFromStep={(place) => update({ origin: place, showBackup: false })}
    />
  );

  // One step at a time: nothing above it but what could make it wrong.
  if (activeStepIndex !== null && shown?.steps[activeStepIndex]) {
    const deadline = mode === 'return' && !onBackup ? (plan?.latestDepartureMinutes ?? null) : null;
    const demo = simulated ? '演示时间。' : '';
    const timing =
      held === null || nowMinutes <= held ? null : deadline !== null && nowMinutes > deadline ? (
        <Hazard>{`${demo}已经过了 ${toClock(deadline)} 这个最晚动身时间。还没出发的话，回到全程重新算。`}</Hazard>
      ) : (
        <Notice>{`${demo}按 ${toClock(held)} 出发算的。走岔了或晚了很多，就从现在的位置重算。`}</Notice>
      );
    const peeking = sheetSize === 'peek';
    return (
      <div className="flex flex-col gap-2">
        {!peeking && timing}
        {brief(shown)}
        {/* The one line of controls has to stay where the thumb is. */}
        {peeking && timing}
      </div>
    );
  }

  // Gone as soon as the run is open again, whichever way that happened: undoing twice would close it.
  const closedNow = new Set(closedEdgeIds.map(facilityOf));
  const undoable = receipt !== null && receipt.edgeIds.every((edgeId) => closedNow.has(facilityOf(edgeId)));
  const closures = (
    <>
      {receipt && undoable && (
        <ClosureReceiptBar
          receipt={receipt}
          onUndo={() => {
            setReceipt(null);
            onToggleClosedEdges(receipt.edgeIds);
          }}
        />
      )}
      <ClosedPills
        graph={graph}
        closedEdgeIds={closedEdgeIds}
        closedAtByEdge={closedAtByEdge}
        onToggleClosedEdges={onToggleClosedEdges}
      />
    </>
  );

  if (mode === 'return' && plan) {
    return (
      <div className="flex flex-col gap-4">
        <PlaceButton
          id={`${id}-origin`}
          caption="你在"
          place={origin}
          icon={<LocateIcon size={22} className="flex-none" />}
          onClick={() => setPicking('origin')}
        />
        {closures}
        <ReturnAnswer
          plan={plan}
          graph={graph}
          info={display.info}
          nowMinutes={nowMinutes}
          simulated={simulated}
          onBackup={onBackup}
          onToggleBackup={() => update({ showBackup: !request.showBackup })}
          onChangePlace={() => setPicking('origin')}
          onOpenHelp={onOpenHelp}
          brief={brief}
        />
        <button
          type="button"
          onClick={() => onModeChange('plan')}
          className="press flex min-h-12 items-center gap-1 self-start text-label font-semibold underline underline-offset-4"
        >
          想去别的地方
          <ChevronRightIcon size={16} />
        </button>
      </div>
    );
  }

  const choosePreset = (preset: Preset) => {
    const hub = graph.hubs.find((h) => h.id === preset.hub);
    if (!hub) return;
    update({
      destination: { id: hub.id, label: hub.shortName },
      allowPedestrianDownload: preset.rideDown === true || allowPedestrianDownload,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <PlaceButton id={`${id}-origin`} caption="从" place={origin} onClick={() => setPicking('origin')} />
          <PlaceButton id={`${id}-destination`} caption="到" place={destination} onClick={() => setPicking('destination')} />
        </div>
        <button
          type="button"
          disabled={!destination}
          aria-label="起点和终点对调"
          onClick={() => destination && update({ origin: destination, destination: origin })}
          className="press grid size-12 flex-none place-items-center rounded-paper border border-line-strong bg-surface active:bg-sunken disabled:border-line disabled:text-granite"
        >
          <SwapIcon size={22} />
        </button>
      </div>

      {closures}

      {nowMinutes >= BUFFER_FROM && nowMinutes < EVENING_FROM && (
        <GoHomeButton onClick={() => onModeChange('return')}>已经过了 {toClock(BUFFER_FROM)}，先看怎么回 UCPA</GoHomeButton>
      )}

      {!destination ? (
        <section>
          <h3 className="mb-2 text-body font-semibold">一点就能看路线</h3>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {PRESETS.map((preset) => (
              <li key={preset.hub}>
                <button
                  type="button"
                  onClick={() => choosePreset(preset)}
                  className="press flex min-h-16 w-full items-center gap-3 rounded-paper border border-line-strong bg-surface px-3 py-2 text-left active:bg-sunken"
                >
                  <span className="min-w-0 flex-1">
                    <span className="tnum block text-body font-semibold">{preset.title}</span>
                    <span className="tnum block text-label text-granite">{preset.detail}</span>
                  </span>
                  <ChevronRightIcon size={18} className="flex-none text-granite" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="换个目的地">
            {PRESETS.map((preset) => (
              <button
                key={preset.hub}
                type="button"
                aria-pressed={destination.id === preset.hub}
                onClick={() => choosePreset(preset)}
                className="press h-12 flex-none rounded-paper border border-line-strong bg-surface px-3 text-label font-semibold active:bg-sunken aria-pressed:border-pine aria-pressed:bg-pine-wash aria-pressed:ring-1 aria-pressed:ring-pine"
              >
                {preset.short}
              </button>
            ))}
          </div>

          {departure.note && (
            <Notice>
              {departure.note}
              {nowMinutes >= EVENING_FROM && '人还在山上的话，看回 UCPA 的方案。'}
            </Notice>
          )}

          {planned?.ok &&
            (planned.steps.length === 0 ? (
              <p className="text-body">起点和终点是同一个地方。换一个终点看看。</p>
            ) : (
              <>
                {destination.id === SUMMIT && (
                  <SummitDescent graph={graph} options={options} arriveAt={planAt + planned.minutesRange[1]} black={profile.maxGrade === 'black'} />
                )}
                {brief(planned)}
              </>
            ))}

          {planned?.failure && (
            <Refusal
              failure={planned.failure}
              onAccept={(route) =>
                update({
                  allowPedestrianDownload: allowPedestrianDownload || route.usesDownload,
                  allowNavetteFallback: allowNavetteFallback || route.usesNavette,
                })
              }
              onGoHome={() => onModeChange('return')}
            />
          )}

          <div className="border-t border-line pt-2">
            <SwitchRow
              title="允许坐缆车下山"
              detail="观光用。只算核实过能载人下行的缆车。"
              checked={allowPedestrianDownload}
              onChange={(checked) => update({ allowPedestrianDownload: checked })}
            />
            <SwitchRow
              title="允许搭配免费 Navette 班车"
              detail="滑不到的时候才会用上。"
              checked={allowNavetteFallback}
              onChange={(checked) => update({ allowNavetteFallback: checked })}
            />
          </div>
        </>
      )}

      <p className="text-micro text-granite">{display.info.statusNote}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Way home                                                            */
/* ------------------------------------------------------------------ */

interface ReturnAnswerProps {
  plan: ReturnPlan;
  graph: SkiGraph;
  info: CuratedInfo;
  nowMinutes: number;
  simulated: boolean;
  onBackup: boolean;
  onToggleBackup: () => void;
  onChangePlace: () => void;
  onOpenHelp: () => void;
  brief: (route: RouteResult, compactHeader?: boolean) => ReactNode;
}

function ReturnAnswer(props: ReturnAnswerProps) {
  const { plan, graph, info, simulated, onBackup, onToggleBackup, onChangePlace, brief } = props;
  const { primary, backup, latestDepartureMinutes: latest } = plan;
  const demo = simulated ? <DemoTag /> : null;

  switch (plan.status) {
    case 'home':
      return (
        <section className="paper-card p-4">
          <p className="flex items-center gap-2 text-title font-semibold">
            <UcpaChaletIcon size={26} className="flex-none text-pine" />
            你已经在 UCPA 1600 门口了
          </p>
          <p className="mt-1 text-body">{plan.headline}</p>
          {/* UCPA is also the default place, so "home" may only mean that nobody has said otherwise. */}
          <p className="mt-3 text-label">人还在山上？告诉我你在哪儿，马上给你回来的路。</p>
          <button
            type="button"
            onClick={onChangePlace}
            className="press mt-2 h-14 w-full rounded-paper bg-ink text-title font-semibold text-white"
          >
            我不在 UCPA
          </button>
        </section>
      );

    case 'walk_home': {
      const metres = primary?.steps.reduce((m, s) => m + s.lengthM, 0) ?? 0;
      const climb = primary?.steps.reduce((m, s) => m + s.climbM, 0) ?? 0;
      return (
        <>
          <section className="paper-card p-4">
            <p className="flex items-center gap-2 text-title font-semibold">
              <WalkIcon size={26} className="flex-none" />
              走回去就到
              {demo}
            </p>
            <p className="tnum mt-1 text-body">
              步行 {metres} m{climb > 0 && `，上坡 ${climb} m`}
              {primary && `，约 ${primary.totalMinutes} 分钟`}。
            </p>
            <p className="mt-1 text-label">不用赶缆车，也没有截止时间。慢慢走。</p>
          </section>
          <NoteList notes={plan.notes} />
          {primary && brief(primary, true)}
        </>
      );
    }

    case 'on_time':
    case 'tight':
    case 'navette': {
      const byBus = plan.status === 'navette';
      const route = onBackup ? backup : primary;
      return (
        <>
          {!onBackup && latest !== null && (
            <section className="rounded-paper bg-pine p-4 text-parchment">
              <p className="tnum flex flex-wrap items-baseline gap-x-2 text-title font-semibold">
                {plan.status === 'tight' ? '最晚' : '建议'}
                <span className="text-clock">{toClock(latest)}</span>
                {plan.status === 'tight' ? '动身' : '前动身'}
                {demo}
              </p>
              <p className="tnum mt-1 text-body">{plan.headline}</p>
            </section>
          )}
          {!onBackup && latest === null && (
            <p className="tnum flex flex-wrap items-center gap-2 text-body font-semibold">
              {plan.headline}
              {demo}
            </p>
          )}
          {onBackup && (
            <Notice>
              {plan.backupKind === 'ski_unverified'
                ? '这是备选：滑回去。时间算得过来，但今天缆车开没开没有核实，先问工作人员。'
                : '这是备选：坐免费班车。腿累了、不想滑了，也可以直接选它。'}
              {simulated && '（按演示时间算）'}
            </Notice>
          )}

          {route?.usesNavette && <BusCard route={route} graph={graph} info={info} calm={byBus && !onBackup} />}
          {!onBackup && <NoteList notes={plan.notes} withoutBusWalk={byBus} />}
          {route && brief(route)}

          {backup && (
            <button
              type="button"
              onClick={onToggleBackup}
              className="press flex min-h-14 w-full items-center gap-3 rounded-paper border border-line-strong bg-surface px-3 py-2 text-left active:bg-sunken"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-body font-semibold">
                  {onBackup ? '回到主方案' : plan.backupKind === 'navette' ? '备选：坐免费班车' : '备选：滑回去'}
                </span>
                {!onBackup && (
                  <span className="tnum block text-label text-granite">
                    {formatRange(backup.minutesRange)}
                    {plan.backupKind === 'ski_unverified' && '，先问清缆车今天开不开'}
                  </span>
                )}
              </span>
              <ChevronRightIcon size={18} className="flex-none text-granite" />
            </button>
          )}
        </>
      );
    }

    case 'after_dark':
    case 'too_late':
    case 'no_route':
      return <NoSkiingHome {...props} />;
  }
}

/** Which of the two lines, read off the stops the route really uses. */
function busLineOf(route: RouteResult, graph: SkiGraph): string {
  const mille8 = graph.hubs.find((h) => h.id === 'arc-1800-mille8')?.nodeId;
  const used = new Set(route.edgeIds);
  const rides = graph.edges.filter((e) => e.kind === 'navette' && used.has(e.id));
  return rides.some((e) => e.from === mille8 || e.to === mille8) ? '1600↔1800' : '1600↔1950↔2000';
}

function BusCard({ route, graph, info, calm }: { route: RouteResult; graph: SkiGraph; info: CuratedInfo; calm: boolean }) {
  const at = route.steps.findIndex((s) => s.kind === 'navette');
  const ride = route.steps[at];
  const last = route.steps[route.steps.length - 1];
  const hike = last?.kind === 'walk' && last.climbM > 0 ? last : null;
  return (
    <section className="paper-card p-4">
      <p className="flex items-center gap-2 text-title font-semibold">
        <NavetteBusIcon size={26} className="flex-none" />
        <span className="tnum">Navette {busLineOf(route, graph)}</span>
      </p>
      {calm && <p className="mt-1 text-body">坐免费班车回 1600 很正常，省力又稳妥。</p>}
      <ol className="tnum m-0 mt-2 flex list-none flex-col gap-1 p-0 text-body">
        {at > 0 && <li>先完成前面 {at} 段，到 {ride?.fromName ?? '班车站'}。</li>}
        <li>
          在 {ride?.fromName ?? '班车站'} 上车，到 Arc 1600 <span lang="fr">Gare Routière</span> 下车。
        </li>
        {hike && (
          <li>
            再走 {formatDistance(hike.lengthM)} 到 UCPA，一路上坡 {hike.climbM} m。扛着板走，留足约 {hike.minutes} 分钟。
          </li>
        )}
      </ol>
      <p className="tnum mt-2 text-label text-granite">{info.navetteNote}</p>
    </section>
  );
}

function NoSkiingHome({ plan, info, nowMinutes, simulated, onOpenHelp, onChangePlace }: ReturnAnswerProps) {
  const [showLate, setShowLate] = useState(false);
  const title =
    plan.status === 'no_route'
      ? '没有查到滑回去的路'
      : plan.status === 'after_dark'
        ? nowMinutes > HOME_BY
          ? '天黑了，不滑了'
          : '天黑前留不出滑下山的余量'
        : '滑回去来不及了';
  const why =
    plan.status === 'no_route'
      ? '按你选的难度和标记的关闭，图上没有一条能回 UCPA 的路，所以不给滑行路线。'
      : plan.status === 'after_dark'
        ? '天黑以后看不清雪面和牌子，所以不再给滑行路线。'
        : '要坐的缆车或班车已经停了，或者马上要停，所以不再给滑行路线。';
  const late = plan.backupKind === 'ski_late' ? plan.backup : null;

  return (
    <>
      <section className="paper-card p-4">
        <p className="flex flex-wrap items-center gap-2 text-title font-semibold">
          <WarningTriangleIcon size={24} className="flex-none" />
          {title}
          {simulated && <DemoTag />}
        </p>
        <p className="tnum mt-2 text-body">{plan.headline}</p>
        <p className="mt-2 text-label">{why}</p>
      </section>

      <button
        type="button"
        onClick={onOpenHelp}
        className="press flex min-h-14 w-full items-center justify-center gap-2 rounded-paper bg-ink px-3 text-title font-semibold text-white"
      >
        <RescueCrossIcon size={22} className="flex-none" />
        去求助页拨号 / 看法语卡
      </button>

      <div className="flex flex-col gap-2">
        <PhoneLink label="欧洲急救，有人受伤先打这个" phone={info.emergencyPhone} />
        <PhoneLink label="雪道救援，人还在雪道上" phone={info.pisteRescuePhone} />
        <PhoneLink label="UCPA 客服，人在村里、想问怎么回" phone={info.ucpaPhone} />
      </div>

      <section>
        <h3 className="text-body font-semibold">现在可以这样做</h3>
        <ul className="m-0 mt-1 flex list-disc flex-col gap-1 pl-5 text-body">
          <li>在缆车站附近：找工作人员，请他们帮忙安排下山。</li>
          <li>在村里：先进室内，请前台或游客中心帮忙叫出租车。</li>
          <li>在雪道上：停在雪道边，让上方的人看得见你。别往树林里走。</li>
        </ul>
      </section>

      <NoteList notes={plan.notes} />

      {late && (
        <section>
          <button
            type="button"
            aria-expanded={showLate}
            onClick={() => setShowLate(!showLate)}
            className="press flex min-h-14 w-full items-center gap-3 rounded-paper border border-line-strong bg-surface px-3 py-2 text-left active:bg-sunken"
          >
            <span className="min-w-0 flex-1 text-body font-semibold">工作人员说还开着？看这条路</span>
            <ChevronIcon direction={showLate ? 'up' : 'down'} size={18} className="flex-none text-granite" />
          </button>
          {showLate && (
            <div className="mt-3 flex flex-col gap-3">
              <Hazard>已经超出我们的安全余量。先问到每一部缆车都还开，再动身。</Hazard>
              <RouteOutline route={late} />
            </div>
          )}
        </section>
      )}

      <button
        type="button"
        onClick={onChangePlace}
        className="press min-h-12 self-start text-label font-semibold underline underline-offset-4"
      >
        位置不对？改一下
      </button>
    </>
  );
}

function PhoneLink({ label, phone }: { label: string; phone: string }) {
  return (
    <a
      href={telHref(phone)}
      className="press flex min-h-16 items-center gap-3 rounded-paper border border-line-strong bg-surface px-3 py-2 text-ink no-underline active:bg-sunken"
    >
      <PhoneIcon size={24} className="flex-none" />
      <span className="min-w-0 flex-1">
        <span className="tnum block text-display font-semibold">{phone}</span>
        <span className="block text-label">{label}</span>
      </span>
    </a>
  );
}

/** The router's notes that keep people from getting stranded. The rest is good to know. */
const STRANDING = /^别|^午后别|只能叫出租车|天黑了/;

/** The phone numbers have their own buttons, and the bus card already covers the walk from the stop. */
function NoteList({ notes, withoutBusWalk = false }: { notes: string[]; withoutBusWalk?: boolean }) {
  const rest = notes.filter((n) => !n.startsWith('雪道救援') && !(withoutBusWalk && n.startsWith('下车的 Gare Routière')));
  if (rest.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {rest.map((note) => (STRANDING.test(note) ? <Hazard key={note}>{note}</Hazard> : <Notice key={note}>{note}</Notice>))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Plan pieces                                                         */
/* ------------------------------------------------------------------ */

/** Going up is half the trip. Shows both rides down, or says that they would be missed. */
function SummitDescent({ graph, options, arriveAt, black }: { graph: SkiGraph; options: RouteOptions; arriveAt: number; black: boolean }) {
  const down = useMemo(
    () =>
      findRoute(graph, SUMMIT, SUMMIT_BASE, {
        ...options,
        transportOnly: true,
        allowPedestrianDownload: true,
        departAtMinutes: arriveAt + SUMMIT_STAY_MIN,
      }),
    [graph, options, arriveAt],
  );
  return (
    <section className="paper-card p-4">
      <h3 className="text-body font-semibold">看完怎么下来</h3>
      {down.ok ? (
        <>
          <p className="tnum mt-1 text-label">
            {black ? '不滑黑道的人' : '你'}坐缆车回 Arc 2000，约 {formatRange(down.minutesRange)}。两段分开问，每段都要问末班下行几点。
          </p>
          <div className="mt-2">
            <RouteOutline route={down} />
          </div>
        </>
      ) : (
        <p className="tnum mt-1 text-body">
          按慢速约 {toClock(arriveAt)} 到，再待 {SUMMIT_STAY_MIN} 分钟，就赶不上坐缆车下来了。{black ? '不滑黑道的人今天别上去。' : '改天早点去。'}
        </p>
      )}
      <div className="mt-2 flex flex-col gap-2">
        <Hazard>
          <span lang="fr">Varet</span> 上站和 <span lang="fr">Aiguille Rouge</span> 下站之间要走一小段换乘。跟着缆车的指示牌走，别随人群滑出去。
        </Hazard>
        <Notice>两部缆车都怕大风。出发前先看它们今天开不开。</Notice>
      </div>
    </section>
  );
}

/** Titles only, for a route that must not be confused with the one being followed. */
function RouteOutline({ route }: { route: RouteResult }) {
  return (
    <ol className="tnum m-0 flex list-decimal flex-col gap-1 pl-6 text-body">
      {route.steps.map((step, i) => (
        <li key={`${i}-${step.edgeIds[0]}`}>
          <StepTitle step={step} />
          <span className="text-label text-granite"> 约 {step.minutes} 分</span>
        </li>
      ))}
    </ol>
  );
}

const BLOCK_WORD: Record<RouteFailure['blocking'][number]['reason'], string> = {
  grade: '比你选的难度更难',
  natur: '没有压雪',
  drag_lift: '要坐拖牵',
  closed: '你标记了关闭',
  closing_time: '到的时候已经停了',
};

function Refusal({
  failure,
  onAccept,
  onGoHome,
}: {
  failure: RouteFailure;
  onAccept: (route: RouteResult) => void;
  onGoHome: () => void;
}) {
  const others = failure.blocking.slice(1, 4);
  return (
    <section className="flex flex-col gap-3">
      <div className="paper-card p-4">
        <p className="text-title font-semibold">按现在的条件，没有合适的路</p>
        <p className="tnum mt-1 text-body">{failure.message}</p>
        {others.length > 0 && (
          <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0 text-label">
            {others.map((b) => (
              <li key={`${b.reason}/${b.name}/${b.grade}`}>
                还有 {b.name ? <span lang="fr">{b.name}</span> : b.grade ? `一段没名字的${PISTE_LABEL[b.grade]}` : '一段无名路'}：
                {BLOCK_WORD[b.reason]}
              </li>
            ))}
          </ul>
        )}
      </div>
      {failure.suggestions.map((s) => (
        <Suggestion key={s.kind} suggestion={s} onAccept={onAccept} />
      ))}
      <GoHomeButton onClick={onGoHome}>查看回 UCPA 方案</GoHomeButton>
    </section>
  );
}

function Suggestion({ suggestion, onAccept }: { suggestion: RouteSuggestion; onAccept: (route: RouteResult) => void }) {
  const { route, text } = suggestion;
  if (!route) return <p className="tnum text-label">{text}</p>;
  return (
    <button
      type="button"
      onClick={() => onAccept(route)}
      className="press flex min-h-16 w-full items-center gap-3 rounded-paper border border-line-strong bg-surface px-3 py-2 text-left active:bg-sunken"
    >
      <span className="min-w-0 flex-1">
        <span className="tnum block text-body font-semibold">{text}</span>
        <span className="tnum block text-label text-granite">全程 {formatRange(route.minutesRange)}，点一下看这条</span>
      </span>
      <ChevronRightIcon size={18} className="flex-none text-granite" />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Small shared pieces                                                 */
/* ------------------------------------------------------------------ */

/** One pill per closed run or lift, however many OSM pieces are behind it. One tap reopens all of it. */
export function ClosedPills({
  graph,
  closedEdgeIds,
  closedAtByEdge,
  onToggleClosedEdges,
}: {
  graph: SkiGraph;
  closedEdgeIds: readonly string[];
  closedAtByEdge?: Record<string, string>;
  onToggleClosedEdges: (edgeIds: string[]) => void;
}) {
  const groups = useMemo(() => groupClosedEdges(graph, closedEdgeIds, closedAtByEdge), [graph, closedEdgeIds, closedAtByEdge]);

  if (groups.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-x-2 gap-y-1" role="group" aria-label="你标记的关闭">
      {groups.map(({ key, label, markedAt, edgeIds }) => (
        <button
          key={key}
          type="button"
          aria-label={`已关: ${label}${markedAt ? `，${markedAt} 标记` : ''}。点一下重新打开`}
          onClick={() => onToggleClosedEdges(edgeIds)}
          className="press flex h-12 max-w-full items-center rounded-paper"
        >
          <span className="paper-pill min-w-0 text-label font-semibold">
            <span className="min-w-0 truncate">已关: {label}</span>
            {markedAt && <span className="tnum flex-none font-normal text-granite">· {markedAt}</span>}
            <CloseIcon size={14} className="flex-none" />
          </span>
        </button>
      ))}
    </div>
  );
}

function PlaceButton({
  id,
  caption,
  place,
  icon,
  onClick,
}: {
  id: string;
  caption: string;
  place: PlacePick | null;
  icon?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      id={id}
      type="button"
      onClick={onClick}
      className="press flex min-h-14 w-full items-center gap-3 rounded-paper border border-line-strong bg-surface px-3 py-2 text-left active:bg-sunken"
    >
      {icon}
      <span className="flex-none text-label text-granite">{caption}</span>
      <span className={`min-w-0 flex-1 truncate text-body ${place ? 'font-semibold' : 'text-granite'}`}>
        {place?.label ?? '选一个地方'}
      </span>
      <span className="flex-none text-label font-semibold underline underline-offset-4">{place ? '换' : '选'}</span>
    </button>
  );
}

function GoHomeButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="press tnum flex min-h-14 w-full items-center gap-3 rounded-paper bg-pine px-3 py-2 text-left text-body font-semibold text-parchment active:bg-pine-deep"
    >
      <UcpaChaletIcon size={22} className="flex-none" />
      <span className="min-w-0 flex-1">{children}</span>
      <ChevronRightIcon size={18} className="flex-none" />
    </button>
  );
}

function SwitchRow({
  title,
  detail,
  checked,
  onChange,
}: {
  title: string;
  detail: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <label className="flex min-h-14 items-center gap-3 py-1">
      <span className="min-w-0 flex-1">
        <span id={`${id}-title`} className="block text-body font-semibold">
          {title}
        </span>
        <span id={`${id}-detail`} className="block text-label text-granite">
          {detail}
        </span>
      </span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-detail`}
      />
    </label>
  );
}

function DemoTag() {
  return <span className="rounded bg-terracotta px-1.5 text-micro font-semibold text-white">演示</span>;
}
