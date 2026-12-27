import { useEffect, useRef } from 'react';
import type { TouchEvent } from 'react';
import { toClock } from '@/engine/router';
import type { SkiDisplay, SkiGraph } from '@/engine/types';
import type { useGps, useResortState } from '@/hooks/useResortState';
import type { DestinationItem } from '@/routing/gateDestination';
import { formatClock } from '@/state/mountainClock';
import type { MountainClock } from '@/state/mountainClock';
import { LevelPicker } from './LevelPicker';
import { Cross, SignIcon } from './parts';
import { PlaceSearch } from './PlaceSearch';
import { RouteSteps } from './RouteSteps';
import type { Trip } from './useTrip';

/** Mount it beside `.map-root`, not inside: in there the static SOS link would lie on top of the drawer. */
export interface DestinationSidebarProps {
  graph: SkiGraph;
  display: SkiDisplay;
  destinations: readonly DestinationItem[];
  resort: ReturnType<typeof useResortState>;
  clock: MountainClock;
  gps: ReturnType<typeof useGps>;
  trip: Trip;
  /** The map highlights and flies there. */
  onFocusStep?: (index: number) => void;
}

/** One line for the closed sidebar. The hour of the last way home comes before the step: it must survive a narrow screen. */
export function tripSummary({ destination, result, steps, activeStep }: Pick<Trip, 'destination' | 'result' | 'steps' | 'activeStep'>): string | null {
  if (destination === null) return null;
  const name = destination.kind === 'home' ? '回 UCPA' : `→ ${destination.name}`;
  if (result === null) return `${name} · 先选水平`;
  if (result.kind === 'refused') return `${name} · 没有路线`;
  const progress = activeStep === null ? `${steps.length} 步` : `第 ${activeStep + 1}/${steps.length} 步`;
  if (result.kind === 'route') return steps.length === 0 ? `${name} · 已在这里` : `${name} · ${progress}`;
  const { status, primary, latestDepartureMinutes: latest } = result.plan;
  if (status === 'home') return name;
  if (primary === null) return `${name} · 先看求助`;
  if (latest === null) return `${name} · ${progress}`;
  return `${name} · ${toClock(latest)} 前${activeStep === null ? '' : ` · ${progress}`}`;
}

const SWIPE_MIN_PX = 60;

export function DestinationSidebar({ graph, display, destinations, resort, clock, gps, trip, onFocusStep }: DestinationSidebarProps) {
  const { open, setOpen, picking } = trip;
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);

  // The button that was pressed goes away with its side. The keyboard moves on to the other one.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    (open ? close : trigger).current?.focus({ preventScroll: true });
  }, [open]);

  // The answer stands below the fields. Whoever has just picked a place is shown it, or the question that comes first.
  const { destination } = trip;
  const { levelChosen } = resort;
  useEffect(() => {
    if (destination === null || body.current === null) return;
    const answer = levelChosen ? body.current.querySelector<HTMLElement>('#route-answer') : null;
    body.current.scrollTop = answer === null ? 0 : answer.offsetTop - body.current.offsetTop;
  }, [destination, levelChosen]);

  useEffect(() => {
    if (!open && picking === null) return;
    const onKey = (e: KeyboardEvent) => {
      // While Chinese is being typed, Escape belongs to the input method.
      if (e.key !== 'Escape' || e.isComposing) return;
      if (open) setOpen(false);
      else trip.cancelPicking();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, picking, setOpen, trip.cancelPicking]);

  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches.length === 1 ? e.touches[0]! : null;
    touch.current = t && { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e: TouchEvent) => {
    const from = touch.current;
    const to = e.changedTouches[0];
    touch.current = null;
    if (!from || !to) return;
    const [dx, dy] = [to.clientX - from.x, to.clientY - from.y];
    if (dx < -SWIPE_MIN_PX && Math.abs(dx) > 2 * Math.abs(dy)) setOpen(false);
  };

  const focusStep = (index: number) => {
    trip.focusStep(index);
    onFocusStep?.(index);
  };
  const summary = tripSummary(trip);

  return (
    <>
      {!open && (
        <div className="sidebar-trigger">
          {picking !== null ? (
            <>
              <p role="status" className="px-3">
                {picking === 'origin' ? '点地图选出发地' : '点地图选终点'}
              </p>
              <button ref={trigger} type="button" className="trigger-part hairline-left font-bold" onClick={trip.cancelPicking}>
                取消
              </button>
            </>
          ) : (
            <>
              <button ref={trigger} type="button" aria-expanded={false} aria-controls="destination-sidebar" className="trigger-part font-bold" onClick={() => setOpen(true)}>
                {summary === null && <SignIcon />}
                <span className="truncate">{summary ?? '想去哪'}</span>
              </button>
              {summary !== null && (
                <button type="button" aria-label="清除路线" className="trigger-part hairline-left" onClick={() => trip.chooseDestination(null)}>
                  <Cross />
                </button>
              )}
            </>
          )}
        </div>
      )}
      {/* On a phone the strip of map beside the drawer closes it. */}
      {open && <div aria-hidden="true" className="sidebar-aside" onClick={() => setOpen(false)} />}
      <aside
        id="destination-sidebar"
        aria-label="想去哪"
        aria-hidden={!open}
        inert={!open}
        data-open={open}
        className="sidebar-drawer"
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        onTouchCancel={() => { touch.current = null; }}
      >
        <header className="sidebar-head">
          <h1 className="font-bold">想去哪</h1>
          <p className="ml-auto text-note text-ink-2">
            {formatClock(clock.minutes)} {clock.zone}
            {clock.simulated && '（演示时间）'}
          </p>
          <button ref={close} type="button" aria-label="关闭" className="icon-btn" onClick={() => setOpen(false)}>
            <Cross />
          </button>
        </header>
        <div ref={body} className="sidebar-body">
          <LevelPicker profile={resort.profile} levelChosen={resort.levelChosen} onLevel={resort.chooseLevel} onProfile={resort.setProfile} />
          <PlaceSearch destinations={destinations} trip={trip} gps={gps} />
          <RouteSteps
            graph={graph}
            info={display.info}
            trip={trip}
            clockMinutes={clock.minutes}
            closedEdgeIds={resort.closedEdgeIds}
            closedAtByEdge={resort.closedAtByEdge}
            onFocusStep={focusStep}
            onClosed={resort.addClosedEdges}
            onReopen={resort.toggleClosedEdges}
          />
        </div>
        <footer className="sidebar-foot">
          <p className="text-note text-ink-2">路线基于 OSM 与地形数据，以现场雪道牌为准</p>
          <a href="sos.html" className="word-btn font-bold underline">
            紧急求助 · SOS
          </a>
        </footer>
      </aside>
    </>
  );
}
