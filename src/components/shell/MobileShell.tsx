import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, MouseEventHandler, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import type { PisteGrade } from '@/engine/types';
import {
  ChevronIcon,
  CloseIcon,
  MeetupIcon,
  PeakMarkIcon,
  PISTE_LABEL,
  PisteBadge,
  RescueCrossIcon,
  RouteIcon,
  SkiIcon,
  SnowboardIcon,
  UcpaChaletIcon,
} from '@/components/icons/AlpineIcons';
import { CEILING_LABEL, EQUIPMENT_LABEL, ProfileSheet } from './ProfileSheet';
import type { SkiProfile } from './ProfileSheet';

/* ------------------------------------------------------------------ */
/* Mountain time                                                       */
/* ------------------------------------------------------------------ */

const DAY = 24 * 60;

const PARIS_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export interface MountainClock {
  /** Minutes since midnight, Europe/Paris. Same unit as RouteOptions. */
  minutes: number;
  zone: 'CET' | 'CEST';
  simulated: boolean;
}

function readParis(): Pick<MountainClock, 'minutes' | 'zone'> {
  const now = new Date();
  const parts = PARIS_TIME.formatToParts(now);
  const read = (type: 'hour' | 'minute') =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const minutes = (read('hour') % 24) * 60 + read('minute');
  const utc = now.getUTCHours() * 60 + now.getUTCMinutes();
  return { minutes, zone: (minutes - utc + DAY) % DAY === 120 ? 'CEST' : 'CET' };
}

/** Pass null for real time. The rescue card must always pass null. */
export function useMountainClock(simulatedMinutes: number | null): MountainClock {
  const [real, setReal] = useState(readParis);

  useEffect(() => {
    let timer: number | undefined;
    const tick = () => {
      window.clearTimeout(timer);
      setReal(readParis());
      timer = window.setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    // Timers stall while the phone is in a pocket, so re-read on wake.
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    tick();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return {
    minutes: simulatedMinutes ?? real.minutes,
    zone: real.zone,
    simulated: simulatedMinutes !== null,
  };
}

export function formatClock(minutes: number): string {
  const wrapped = ((Math.round(minutes) % DAY) + DAY) % DAY;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(wrapped / 60))}:${pad(wrapped % 60)}`;
}

/* ------------------------------------------------------------------ */
/* Top status bar                                                      */
/* ------------------------------------------------------------------ */

export interface TopStatusBarProps {
  profile: SkiProfile;
  clock: MountainClock;
  openPanel?: 'profile' | 'time' | null;
  onOpenProfile: MouseEventHandler<HTMLButtonElement>;
  onOpenTime: MouseEventHandler<HTMLButtonElement>;
}

/** Two paper labels in one 48px row. The left one truncates, nothing wraps. */
export function TopStatusBar({
  profile,
  clock,
  openPanel = null,
  onOpenProfile,
  onOpenTime,
}: TopStatusBarProps) {
  const ceiling = CEILING_LABEL[profile.maxGrade];
  const natur = profile.includeNatur ? "，含未压雪 Natur'" : '';
  const gear = EQUIPMENT_LABEL[profile.equipment];
  const time = formatClock(clock.minutes);
  const GearIcon = profile.equipment === 'snowboard' ? SnowboardIcon : SkiIcon;

  return (
    <header className="safe-top safe-x pointer-events-none absolute inset-x-0 top-0 z-20">
      <div className="flex h-12 items-center justify-between gap-2 px-2.5">
        <button
          type="button"
          onClick={onOpenProfile}
          aria-haspopup="dialog"
          aria-expanded={openPanel === 'profile'}
          aria-label={`${ceiling}${natur} · ${gear}，修改水平和装备`}
          className="press pointer-events-auto flex h-12 min-w-0 items-center rounded-paper"
        >
          <span className="paper-pill min-w-0 max-w-full overflow-hidden text-label font-semibold">
            <PisteBadge grade={profile.maxGrade} size={18} decorative className="flex-none" />
            <span className="min-w-0 truncate">{ceiling}</span>
            <GearIcon size={18} className="flex-none text-granite" />
            <ChevronIcon size={14} className="flex-none text-granite" />
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenTime}
          aria-haspopup="dialog"
          aria-expanded={openPanel === 'time'}
          aria-label={`${time} ${clock.zone}，${clock.simulated ? '演示时间' : '山上时间'}`}
          className="press pointer-events-auto flex h-12 flex-none items-center rounded-paper"
        >
          <span className="paper-pill text-label font-semibold">
            {clock.simulated && (
              <span className="rounded bg-terracotta px-1.5 text-micro font-semibold text-white">
                演示
              </span>
            )}
            <span className="tnum">{time}</span>
            {!clock.simulated && (
              <span className="text-micro font-medium text-granite">{clock.zone}</span>
            )}
          </span>
        </button>
      </div>
    </header>
  );
}

/* ------------------------------------------------------------------ */
/* Time popover                                                        */
/* ------------------------------------------------------------------ */

/** Labels name the time of day only. When to leave is the router's call. */
const DEMO_TIMES = [
  { minutes: 9 * 60 + 30, label: '出门' },
  { minutes: 13 * 60 + 30, label: '午后' },
  { minutes: 15 * 60 + 15, label: '傍晚' },
  { minutes: 15 * 60 + 55, label: '末班' },
];

const DEMO_STEP = 15;

export interface TimePopoverProps {
  clock: MountainClock;
  onSimulatedMinutesChange: (minutes: number | null) => void;
  onClose: () => void;
  /** Help tab: show the real time and no demo controls. */
  realTimeOnly?: boolean;
}

export function TimePopover({
  clock,
  onSimulatedMinutesChange,
  onClose,
  realTimeOnly = false,
}: TimePopoverProps) {
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
  }, []);

  const shift = (delta: number) =>
    onSimulatedMinutesChange(Math.min(DAY - 1, Math.max(0, clock.minutes + delta)));

  return (
    <div className="safe-top safe-x absolute inset-0 z-40">
      <div aria-hidden="true" className="absolute inset-0" onClick={onClose} />
      <div className="pointer-events-none relative flex h-full flex-col px-2.5 pt-12 pb-2.5">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault(); // Handled here: the tab sheet below stays open.
            onClose();
          }}
          className="paper-card fade-in pointer-events-auto ml-auto max-h-full w-full max-w-84 overflow-y-auto overscroll-contain p-4 pt-1 outline-none"
        >
          <div className="-mr-3 flex h-12 items-center justify-between">
            <h2 id={`${id}-title`} className="text-title font-semibold">
              {clock.simulated ? '演示时间' : '山上时间'}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="press grid size-12 place-items-center rounded-paper active:bg-sunken"
            >
              <CloseIcon size={22} />
            </button>
          </div>

          <p className="text-label text-granite">
            {realTimeOnly
              ? '求助时只看真实时间，按法国时间走。想试别的时间，先回到地图。'
              : '按法国时间走，和手机所在时区无关。想看看傍晚怎么回家，可以先拨到那个时间。'}
          </p>

          {realTimeOnly ? (
            <p className="tnum mt-3 text-clock font-semibold">
              {formatClock(clock.minutes)} {clock.zone}
            </p>
          ) : (
            <>
              <div className="mt-3 flex items-center justify-between gap-2">
                <StepButton label={`−${DEMO_STEP} 分`} onClick={() => shift(-DEMO_STEP)} />
                <output className="tnum text-clock font-semibold">
                  {formatClock(clock.minutes)}
                </output>
                <StepButton label={`+${DEMO_STEP} 分`} onClick={() => shift(DEMO_STEP)} />
              </div>

              <div className="mt-2 grid grid-cols-4 gap-2">
                {DEMO_TIMES.map(({ minutes, label }) => (
                  <button
                    key={minutes}
                    type="button"
                    aria-pressed={clock.simulated && clock.minutes === minutes}
                    onClick={() => onSimulatedMinutesChange(minutes)}
                    className="press flex h-14 flex-col items-center justify-center rounded-paper border border-line-strong aria-pressed:border-pine aria-pressed:bg-pine-wash aria-pressed:ring-1 aria-pressed:ring-pine"
                  >
                    <span className="text-micro text-granite">{label}</span>
                    <span className="tnum text-label font-semibold">{formatClock(minutes)}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {clock.simulated && (
            <button
              type="button"
              onClick={() => onSimulatedMinutesChange(null)}
              className="press mt-3 h-14 w-full rounded-paper bg-ink text-body font-semibold text-white"
            >
              回到真实时间
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function StepButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="press tnum h-12 rounded-paper border border-line-strong px-3 text-label font-medium active:bg-sunken"
    >
      {label}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Return home                                                         */
/* ------------------------------------------------------------------ */

export interface ReturnHomeDockProps {
  /** One calm phrase, e.g. 建议 15:10 前动身. It changes; the colour never does. */
  hint: string;
  onPress: () => void;
  /** Pill for a sheet header. */
  compact?: boolean;
  /** Shown in the compact pill, e.g. 15:10 or 坐班车. */
  returnDeadline?: string;
  /** Hardly any slack left: the pill says 现在走. */
  urgent?: boolean;
  /** The advice was worked out for a demo time, so say so. */
  simulated?: boolean;
  /** The help sheet is open: 先看求助 would send people in a circle. */
  onHelp?: boolean;
  /** The sheet shows the way home right now. */
  current?: boolean;
}

const CLOCK_TIME = /^\d{1,2}:\d{2}$/;

/** The chalet on the pill already says "home", so the words go to the deadline. */
function pillLabel({ returnDeadline, urgent, simulated, onHelp }: Pick<ReturnHomeDockProps, 'returnDeadline' | 'urgent' | 'simulated' | 'onHelp'>): string {
  if (onHelp) return '回 UCPA';
  const demo = simulated ? '演示 · ' : '';
  if (!returnDeadline) return `${demo}回 UCPA`;
  // 坐班车 or 先看求助 is an instruction already and takes no 现在走.
  if (!CLOCK_TIME.test(returnDeadline)) return `${demo}${returnDeadline}`;
  return urgent ? `${demo}现在走 ${returnDeadline}` : `${demo}${returnDeadline} 前走`;
}

export function ReturnHomeDock({
  hint,
  onPress,
  compact = false,
  returnDeadline,
  urgent = false,
  simulated = false,
  onHelp = false,
  current = false,
}: ReturnHomeDockProps) {
  const spokenHint = simulated ? `演示 · ${hint}` : hint;

  if (compact) {
    const label = pillLabel({ returnDeadline, urgent, simulated, onHelp });
    return (
      <button
        type="button"
        onClick={onPress}
        aria-label={`${label}，回 UCPA 1600，${hint}`}
        aria-current={current ? 'true' : undefined}
        className="press flex h-12 flex-none items-center rounded-paper"
      >
        <span className="tnum flex h-10 items-center gap-1 whitespace-nowrap rounded-[0.625rem] bg-pine px-2 text-label font-semibold text-parchment">
          <UcpaChaletIcon size={16} className="flex-none" />
          {label}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onPress}
      className="flex h-14 w-full items-center gap-3 bg-pine px-4 text-left text-parchment transition-colors duration-100 active:bg-pine-deep focus-visible:-outline-offset-5 focus-visible:outline-parchment"
    >
      <UcpaChaletIcon size={26} className="flex-none" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-title/6 font-semibold">回 UCPA 1600</span>
        <span className="tnum block truncate text-label">{spokenHint}</span>
      </span>
      <ChevronIcon direction="right" size={18} className="flex-none" />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Tabs                                                                */
/* ------------------------------------------------------------------ */

export type ShellTab = 'route' | 'meetup' | 'help';

const TABS: { id: ShellTab; label: string; Icon: typeof RouteIcon }[] = [
  { id: 'route', label: '路线', Icon: RouteIcon },
  { id: 'meetup', label: '汇合', Icon: MeetupIcon },
  { id: 'help', label: '求助', Icon: RescueCrossIcon },
];

const TAB_LABEL: Record<ShellTab, string> = { route: '路线', meetup: '汇合', help: '求助' };

export interface BottomTabBarProps {
  active: ShellTab | null;
  /** null = the active tab was tapped again: show the full map. */
  onChange: (tab: ShellTab | null) => void;
  /** Id of the sheet the tabs open. */
  sheetId?: string;
}

const tabButtonId = (sheetId: string, tab: ShellTab) => `${sheetId}-tab-${tab}`;

export function BottomTabBar({ active, onChange, sheetId }: BottomTabBarProps) {
  return (
    <nav aria-label="主要功能" className="safe-bottom flex-none border-t border-line bg-surface">
      <div className="grid h-14 grid-cols-3">
        {TABS.map(({ id, label, Icon }) => {
          const open = active === id;
          return (
            <button
              key={id}
              id={sheetId ? tabButtonId(sheetId, id) : undefined}
              type="button"
              aria-expanded={open}
              aria-controls={open ? sheetId : undefined}
              onClick={() => onChange(open ? null : id)}
              className={`relative flex h-14 flex-col items-center justify-center gap-0.5 active:bg-sunken focus-visible:-outline-offset-3 ${
                open ? 'font-semibold text-ink' : 'font-medium text-granite'
              }`}
            >
              {open && <span aria-hidden="true" className="absolute inset-x-6 top-0 h-0.75 bg-pine" />}
              <Icon size={24} />
              <span className="text-label/4.5">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/* ------------------------------------------------------------------ */
/* Shell                                                               */
/* ------------------------------------------------------------------ */

export type SheetSize = 'peek' | 'half' | 'full';

/** AlpineMap keeps PEEK_COVER_REM in step with `peek`. */
const SHEET_HEIGHT: Record<SheetSize, string> = {
  peek: '9.25rem',
  half: '56%',
  full: 'calc(100% - 3.25rem - env(safe-area-inset-top, 0px))',
};

/** One button walks through all three sizes: peek, half, full, peek. */
const NEXT_SIZE: Record<SheetSize, { size: SheetSize; label: string }> = {
  peek: { size: 'half', label: '展开半屏' },
  half: { size: 'full', label: '展开全屏' },
  full: { size: 'peek', label: '缩小，露出地图' },
};

const SIZE_ORDER: SheetSize[] = ['peek', 'half', 'full'];
/** Below this a finger is only trembling, and the tap still counts. */
const DRAG_SLOP = 10;
/** Past this the sheet moves on by one size. */
const DRAG_STEP = 36;

/** The sheet follows the finger on its header. One drag is one size; down from `peek` closes it. */
function useSheetDrag(size: SheetSize, onResize: (next: SheetSize) => void, onClose: () => void) {
  const sheetRef = useRef<HTMLElement>(null);
  const dragRef = useRef<{ id: number; startY: number; height: number; moving: boolean } | null>(null);
  const swallowClickRef = useRef(false);

  const finish = (dy: number) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag?.moving) return;
    // Hand the height back to React first; the transition then runs from wherever the finger left it.
    if (sheetRef.current) {
      sheetRef.current.style.transition = '';
      sheetRef.current.style.height = SHEET_HEIGHT[size];
    }
    if (Math.abs(dy) <= DRAG_STEP) return;
    const next = SIZE_ORDER[SIZE_ORDER.indexOf(size) + (dy < 0 ? 1 : -1)];
    if (next) onResize(next);
    else if (dy > 0) onClose();
  };

  const cancel = (event: ReactPointerEvent<HTMLElement>) => {
    if (dragRef.current?.id === event.pointerId) finish(0);
  };

  const headerProps = {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (!event.isPrimary || event.button !== 0 || !sheetRef.current) return;
      swallowClickRef.current = false;
      dragRef.current = {
        id: event.pointerId,
        startY: event.clientY,
        height: sheetRef.current.offsetHeight,
        moving: false,
      };
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      const sheet = sheetRef.current;
      if (!drag || !sheet || drag.id !== event.pointerId) return;
      const dy = event.clientY - drag.startY;
      if (!drag.moving) {
        if (Math.abs(dy) < DRAG_SLOP) return;
        // Captured only now: an earlier capture would take the click away from the buttons.
        drag.moving = true;
        swallowClickRef.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        sheet.style.transition = 'none';
      }
      const tallest = size === 'full' ? drag.height : (sheet.parentElement?.clientHeight ?? drag.height) - 52;
      sheet.style.height = `${Math.max(56, Math.min(tallest, drag.height - dy))}px`;
    },
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (drag?.id === event.pointerId) finish(event.clientY - drag.startY);
    },
    onPointerCancel: cancel,
    // Also fires after every normal pointerup, when there is nothing left to finish.
    onLostPointerCapture: cancel,
    // A drag that began on a button must not press it. Keyboard clicks have no detail.
    onClickCapture: (event: ReactMouseEvent<HTMLElement>) => {
      if (!swallowClickRef.current || event.detail === 0) return;
      swallowClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };

  return { sheetRef, headerProps };
}

export interface MobileShellProps {
  /** Must fill its parent. Keep labels out of the top 48px. */
  map: ReactNode;
  profile: SkiProfile;
  onProfileChange: (next: SkiProfile) => void;
  /** null = real mountain time. */
  simulatedMinutes: number | null;
  onSimulatedMinutesChange: (minutes: number | null) => void;
  activeTab: ShellTab | null;
  onActiveTabChange: (tab: ShellTab | null) => void;
  /** Content of the active tab. */
  children?: ReactNode;
  /** Omit to let the shell manage the size, starting at half. */
  sheetSize?: SheetSize;
  onSheetSizeChange?: (size: SheetSize) => void;
  /** Replaces the tab name, e.g. 去 Arc 1950. */
  sheetTitle?: string;
  /** Main action, pinned under the scrolling content. Leave it out at `peek`. */
  sheetFooter?: ReactNode;
  returnHint: string;
  /** Short form for the sheet header, e.g. 15:10 or 坐班车. Pass it whenever there is one. */
  returnDeadline?: string;
  /** Hardly any slack left: the header pill says 现在走 15:10. The colour stays the same. */
  returnUrgent?: boolean;
  onReturnHome: () => void;
  /** The sheet shows the way home right now. */
  returnOpen?: boolean;
  /** Replaces the default desktop side panel. */
  desk?: ReactNode;
}

export function MobileShell({
  map,
  profile,
  onProfileChange,
  simulatedMinutes,
  onSimulatedMinutesChange,
  activeTab,
  onActiveTabChange,
  children,
  sheetSize,
  onSheetSizeChange,
  sheetTitle,
  sheetFooter,
  returnHint,
  returnDeadline,
  returnUrgent = false,
  onReturnHome,
  returnOpen = false,
  desk,
}: MobileShellProps) {
  const sheetId = useId();
  // Someone asking for help must never read a demo time.
  const effectiveSimulated = activeTab === 'help' ? null : simulatedMinutes;
  const clock = useMountainClock(effectiveSimulated);
  // The host works out the return advice, so its label follows the host's time.
  const adviceSimulated = simulatedMinutes !== null;
  const [panel, setPanel] = useState<'profile' | 'time' | null>(null);
  const [ownSize, setOwnSize] = useState<SheetSize>('half');
  const size = sheetSize ?? ownSize;
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const closedTabRef = useRef<ShellTab | null>(null);

  // Focus can only return once `inert` has been lifted, hence the effect.
  useEffect(() => {
    if (panel !== null) return;
    openerRef.current?.focus({ preventScroll: true });
    openerRef.current = null;
  }, [panel]);

  // The close button unmounts with the sheet, so hand focus back to its tab.
  useEffect(() => {
    const closed = closedTabRef.current;
    closedTabRef.current = null;
    if (activeTab !== null) return;
    setOwnSize('half');
    if (closed) document.getElementById(tabButtonId(sheetId, closed))?.focus({ preventScroll: true });
  }, [activeTab, sheetId]);

  const closeSheet = useCallback(() => {
    closedTabRef.current = activeTab;
    onActiveTabChange(null);
  }, [activeTab, onActiveTabChange]);

  // On the document, because focus stays on the tab button or the map while the
  // sheet is open. A nested dialog keeps Escape for itself with preventDefault().
  useEffect(() => {
    if (activeTab === null || panel !== null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      closeSheet();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [activeTab, panel, closeSheet]);

  const resizeSheet = (next: SheetSize) => {
    setOwnSize(next);
    onSheetSizeChange?.(next);
  };
  const { sheetRef, headerProps } = useSheetDrag(size, resizeSheet, closeSheet);

  const openWith =
    (next: 'profile' | 'time'): MouseEventHandler<HTMLButtonElement> =>
    (event) => {
      openerRef.current = event.currentTarget;
      setPanel(next);
    };
  const closePanel = () => setPanel(null);

  return (
    <div className="shell-room">
      <aside className="shell-desk" aria-label="关于这张地图" inert={panel !== null}>
        {desk ?? <AlpineDesk profile={profile} clock={clock} />}
      </aside>

      <div className="shell-frame">
        <h1 className="sr-only">ArcCompass · Les Arcs</h1>

        <div className="safe-x flex min-h-0 flex-1 flex-col" inert={panel !== null}>
          <TopStatusBar
            profile={profile}
            clock={clock}
            openPanel={panel}
            onOpenProfile={openWith('profile')}
            onOpenTime={openWith('time')}
          />

          <main className="relative min-h-0 flex-1 overflow-hidden">
            {/* The map keeps its size; the sheet slides over it. `isolate` keeps
                every z-index inside the map below the dock and the sheet. */}
            <div className="absolute inset-x-0 top-0 bottom-14 isolate z-0" inert={size === 'full' && activeTab !== null}>
              {map}
            </div>

            {activeTab === null ? (
              <div className="absolute inset-x-0 bottom-0 z-10">
                <ReturnHomeDock
                  hint={returnHint}
                  onPress={onReturnHome}
                  simulated={adviceSimulated}
                />
              </div>
            ) : (
              <section
                ref={sheetRef}
                id={sheetId}
                aria-labelledby={`${sheetId}-title`}
                className="paper-sheet sheet-rise sheet-resize absolute inset-x-0 bottom-0 z-10 flex flex-col"
                style={{ height: SHEET_HEIGHT[size] }}
              >
                <header
                  {...headerProps}
                  className="relative flex h-14 flex-none cursor-grab touch-none items-center border-b border-line pl-3 pr-1 select-none active:cursor-grabbing"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-line-strong"
                  />
                  <h2
                    id={`${sheetId}-title`}
                    className="mr-1 truncate min-w-0 flex-1 text-title/6 font-semibold"
                  >
                    {sheetTitle ?? TAB_LABEL[activeTab]}
                  </h2>
                  {(!returnOpen || size === 'peek') && (
                    <ReturnHomeDock
                      compact
                      current={returnOpen}
                      onHelp={activeTab === 'help'}
                      hint={returnHint}
                      returnDeadline={returnDeadline}
                      urgent={returnUrgent}
                      simulated={adviceSimulated}
                      onPress={onReturnHome}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => resizeSheet(NEXT_SIZE[size].size)}
                    aria-label={NEXT_SIZE[size].label}
                    className="press grid size-12 flex-none place-items-center rounded-paper active:bg-sunken"
                  >
                    <ChevronIcon direction={size === 'full' ? 'down' : 'up'} size={22} />
                  </button>
                  <button
                    type="button"
                    onClick={closeSheet}
                    aria-label="收起，看地图"
                    className="press grid size-12 flex-none place-items-center rounded-paper active:bg-sunken"
                  >
                    <CloseIcon size={22} />
                  </button>
                </header>
                {/* Keyed, so a new tab always starts at the top. */}
                <div
                  key={activeTab}
                  className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 ${size === 'peek' ? 'py-2' : 'py-4'}`}
                >
                  {children}
                </div>
                {/* The tab bar underneath already clears the home indicator. */}
                {sheetFooter && (
                  <footer className="flex-none border-t border-line bg-surface px-4 py-2">
                    {sheetFooter}
                  </footer>
                )}
              </section>
            )}
          </main>

          <BottomTabBar active={activeTab} onChange={onActiveTabChange} sheetId={sheetId} />
        </div>

        <ProfileSheet
          open={panel === 'profile'}
          profile={profile}
          onChange={onProfileChange}
          onClose={closePanel}
        />
        {panel === 'time' && (
          <TimePopover
            clock={clock}
            onSimulatedMinutesChange={onSimulatedMinutesChange}
            onClose={closePanel}
            realTimeOnly={activeTab === 'help'}
          />
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Desktop side panel                                                  */
/* ------------------------------------------------------------------ */

/**
 * West-to-east section on a 480 x 280 canvas. For the named places, x follows
 * the longitude and y the height of the hubs in les-arcs-graph.json:
 *   x = (lon - 6.7547) * 4103, y = 27 + (3226 - ele) * 0.1.
 * Heights are rounded to 10 m and marked 约.
 */
const SECTION: {
  name: string;
  ele: string;
  x: number;
  y: number;
  above: boolean;
  home?: boolean;
}[] = [
  { name: 'Peisey', ele: '约 1 600 m', x: 35, y: 190, above: false },
  { name: 'Arc 1800', ele: '约 1 730 m', x: 106, y: 177, above: true },
  { name: 'UCPA 1600', ele: '约 1 740 m', x: 182, y: 176, above: false, home: true },
  { name: 'Col de la Chal', ele: '约 2 530 m', x: 231, y: 97, above: true },
  { name: 'Arc 1950 / 2000', ele: '约 2 030–2 120 m', x: 297, y: 142, above: false },
  { name: 'Aiguille Rouge', ele: '3 226 m', x: 386, y: 27, above: true },
  { name: 'Villaroger', ele: '约 1 190 m', x: 450, y: 231, above: false },
];

/** Passes through every SECTION point; the ground in between is a sketch. */
const RIDGE =
  'M0 212L14 203L22 198L35 190L48 185L61 188L78 180L92 182L106 177L121 170L134 175L149 171L165 179' +
  'L182 176L190 162L198 157L207 136L214 130L222 107L231 97L239 102L247 99L259 122L270 127L283 145' +
  'L297 142L310 138L322 121L331 116L343 87L352 78L362 51L371 46L379 32L386 27L392 38L398 44L405 71' +
  'L413 82L421 118L428 131L436 176L442 197L450 231L463 227L480 219';

/** Length of the tick between the ridge and its label. */
const LEADER = 14;

const LEGEND: PisteGrade[] = ['green', 'blue', 'red', 'black', 'natur'];

function AlpineDesk({ profile, clock }: { profile: SkiProfile; clock: MountainClock }) {
  return (
    <div className="p-2">
      <p className="flex items-center gap-2.5 text-display font-semibold">
        <PeakMarkIcon size={30} />
        ArcCompass
      </p>
      <p className="mt-1 text-body text-granite">看懂山，分头滑，一起回。</p>

      <figure className="m-0 mt-16">
        <div className="relative aspect-[480/280]">
          <svg viewBox="0 0 480 280" className="absolute inset-0 size-full" aria-hidden="true">
            <path d={`${RIDGE}V280H0Z`} fill="var(--color-sunken)" />
            <path d={RIDGE} fill="none" stroke="var(--color-ink)" strokeWidth={1.75} />
            {SECTION.map(({ name, x, y, above, home }) => (
              <path
                key={name}
                d={`M${x} ${y}V${above ? y - LEADER : y + LEADER}`}
                stroke={home ? 'var(--color-pine)' : 'var(--color-ink)'}
                strokeWidth={home ? 4 : 1.25}
              />
            ))}
          </svg>
          {SECTION.map(({ name, ele, x, y, above }) => (
            <p
              key={name}
              className="absolute m-0 whitespace-nowrap text-center text-micro"
              style={{
                left: `${(x / 480) * 100}%`,
                top: `${(y / 280) * 100}%`,
                transform: above
                  ? `translate(-50%, calc(-100% - ${LEADER + 2}px))`
                  : `translate(-50%, ${LEADER + 2}px)`,
              }}
            >
              <span className="block font-semibold">{name}</span>
              <span className="tnum block text-granite">{ele}</span>
            </p>
          ))}
        </div>
        <figcaption className="mt-6 text-label text-granite">
          西在左 · 东在右。我们住 1600，1950 在山脊另一边。山形为示意。
        </figcaption>
      </figure>

      <p className="tnum mt-6 border-t border-line pt-4 text-body">
        {clock.simulated ? '演示时间' : '山上现在'}{' '}
        <strong className="font-semibold">
          {formatClock(clock.minutes)} {clock.zone}
        </strong>
        ，地图按{CEILING_LABEL[profile.maxGrade]}、{EQUIPMENT_LABEL[profile.equipment]}来看。
      </p>

      <ul className="m-0 mt-4 flex list-none flex-wrap gap-x-4 gap-y-2 p-0">
        {LEGEND.map((grade) => (
          <li key={grade} className="flex items-center gap-1.5 text-label">
            <PisteBadge grade={grade} size={20} decorative />
            {PISTE_LABEL[grade]}
          </li>
        ))}
      </ul>

      <p className="mt-6 text-micro text-granite">
        非官方作品，与 UCPA、Les Arcs 无隶属关系。以现场标识和{' '}
        <span lang="fr">pisteurs</span> 的指示为准。地图数据 © OpenStreetMap contributors。
      </p>
    </div>
  );
}
