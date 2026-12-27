/**
 * What the app remembers between launches, and the phone's own position.
 * Nothing here ever leaves the device.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parisToday } from '@/components/meetup/MeetupCardModal';
import { CEILING_LABEL, DEFAULT_PROFILE, EQUIPMENT_LABEL } from '@/components/shell/ProfileSheet';
import type { SkiProfile } from '@/components/shell/ProfileSheet';
import { facilityOf } from '@/engine/closures';
import { findNearestLocation, toClock } from '@/engine/router';
import type { GpsMatchResult, ReturnPlan, SkiDisplay, SkiGraph } from '@/engine/types';

/* ------------------------------------------------------------------ */
/* Storage                                                             */
/* ------------------------------------------------------------------ */

const PROFILE_KEY = 'arc-compass:profile';
const CLOSED_KEY = 'arc-compass:closed';

/** Private mode, a full disk or a broken value must never stop the map from opening. */
function load(key: string): unknown {
  try {
    const text = window.localStorage.getItem(key);
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

function save(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The choice still holds until the app is closed.
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const isKeyOf = <K extends string>(labels: Record<K, string>, value: unknown): value is K =>
  typeof value === 'string' && Object.hasOwn(labels, value);

/** Field by field, so an old or damaged value falls back to the cautious default. */
export function parseProfile(stored: unknown): SkiProfile {
  if (!isRecord(stored)) return DEFAULT_PROFILE;
  const maxGrade = isKeyOf(CEILING_LABEL, stored.maxGrade) ? stored.maxGrade : DEFAULT_PROFILE.maxGrade;
  return {
    maxGrade,
    includeNatur: maxGrade === 'black' && stored.includeNatur === true,
    equipment: isKeyOf(EQUIPMENT_LABEL, stored.equipment) ? stored.equipment : DEFAULT_PROFILE.equipment,
    avoidDragLifts: stored.avoidDragLifts !== false,
  };
}

/** "I saw it closed" is only true for the day it was seen, Europe/Paris. */
export interface ClosedToday {
  /** YYYY-MM-DD */
  date: string;
  ids: string[];
  /** Edge id -> 'HH:mm' of the sighting. Marks made by an older version have none. */
  markedAt: Record<string, string>;
}

const NOTHING_CLOSED: string[] = [];
/** Yesterday's marks do not count. */
const marksOf = (prev: ClosedToday, today: string): Pick<ClosedToday, 'ids' | 'markedAt'> =>
  prev.date === today ? prev : { ids: [], markedAt: {} };
const NEVER_MARKED: Record<string, string> = {};

export function parseClosed(stored: unknown): ClosedToday {
  if (!isRecord(stored) || typeof stored.date !== 'string' || !Array.isArray(stored.ids)) return { date: '', ids: [], markedAt: {} };
  const ids = stored.ids.filter((id): id is string => typeof id === 'string');
  const times = isRecord(stored.markedAt) ? stored.markedAt : {};
  const markedAt = Object.fromEntries(
    ids.flatMap((id) => {
      const time = Object.hasOwn(times, id) ? times[id] : undefined;
      return typeof time === 'string' ? [[id, time]] : [];
    }),
  );
  return { date: stored.date, ids, markedAt };
}

const without = (markedAt: Record<string, string>, gone: (id: string) => boolean) =>
  Object.fromEntries(Object.entries(markedAt).filter(([id]) => !gone(id)));

/** Exactly one id. Prefer `toggleClosedGroup`, which knows about whole runs. */
export function toggleClosed(prev: ClosedToday, edgeId: string, today: string, timeLabel: string): ClosedToday {
  const { ids, markedAt } = marksOf(prev, today);
  return ids.includes(edgeId)
    ? { date: today, ids: ids.filter((id) => id !== edgeId), markedAt: without(markedAt, (id) => id === edgeId) }
    : { date: today, ids: [...ids, edgeId], markedAt: { ...markedAt, [edgeId]: timeLabel } };
}

/**
 * One tap on a whole run or lift. Reopens it when all of it is closed, otherwise closes what is missing, so
 * a half-closed run never ends up with holes. One direction of a lift counts for both, as in the router.
 */
export function toggleClosedGroup(
  prev: ClosedToday,
  edgeIds: readonly string[],
  today: string,
  timeLabel: string,
): ClosedToday {
  const { ids, markedAt } = marksOf(prev, today);
  if (edgeIds.length === 0) return prev;
  const closed = new Set(ids.map(facilityOf));
  if (edgeIds.every((id) => closed.has(facilityOf(id)))) {
    const opening = new Set(edgeIds.map(facilityOf));
    const opens = (id: string) => opening.has(facilityOf(id));
    return { date: today, ids: ids.filter((id) => !opens(id)), markedAt: without(markedAt, opens) };
  }
  const added = [...new Set(edgeIds)].filter((id) => !ids.includes(id));
  return {
    date: today,
    ids: [...ids, ...added],
    markedAt: { ...markedAt, ...Object.fromEntries(added.map((id) => [id, timeLabel])) },
  };
}

const PARIS_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** '14:32' on the mountain, whatever the phone's own time zone. */
export const parisClock = (ms: number): string => PARIS_CLOCK.format(ms);

/** `?now=15:15` opens the app at a demo time. Anything unclear means real time. */
export function parseDemoTime(search: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(new URLSearchParams(search).get('now') ?? '');
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** The host must render once a minute (useMountainClock), so that midnight is noticed. */
export function useResortState() {
  const [profile, setProfile] = useState(() => parseProfile(load(PROFILE_KEY)));
  const [closed, setClosed] = useState(() => parseClosed(load(CLOSED_KEY)));
  const [simulatedMinutes, setSimulatedMinutes] = useState(() => parseDemoTime(window.location.search));
  const today = parisToday().date;

  useEffect(() => save(PROFILE_KEY, profile), [profile]);
  useEffect(() => save(CLOSED_KEY, closed), [closed]);

  /** A whole run or lift in one update. The label is the real time in Paris unless the caller knows better. */
  const toggleClosedEdges = useCallback((edgeIds: string[], timeLabel = parisClock(Date.now())) => {
    const day = parisToday().date;
    setClosed((prev) => toggleClosedGroup(prev, edgeIds, day, timeLabel));
  }, []);

  // Several ids can arrive in one tap, so each toggle builds on the one before.
  const toggleClosedEdge = useCallback((edgeId: string) => {
    const [day, time] = [parisToday().date, parisClock(Date.now())];
    setClosed((prev) => toggleClosed(prev, edgeId, day, time));
  }, []);

  // A demo time forgotten yesterday must not become today's advice. Only here: the shell is told there is no
  // demo time while the help tab is open.
  const isDemo = simulatedMinutes !== null;
  useEffect(() => {
    if (!isDemo) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') setSimulatedMinutes(null);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [isDemo]);

  const closedToday = closed.date === today;
  return {
    today,
    profile,
    setProfile,
    closedEdgeIds: closedToday ? closed.ids : NOTHING_CLOSED,
    closedAtByEdge: closedToday ? closed.markedAt : NEVER_MARKED,
    toggleClosedEdge,
    toggleClosedEdges,
    simulatedMinutes,
    setSimulatedMinutes,
  };
}

/* ------------------------------------------------------------------ */
/* Position                                                            */
/* ------------------------------------------------------------------ */

export interface GpsFix {
  lat: number;
  lon: number;
  accuracyM: number;
  /** When the phone was there, not when the answer arrived. */
  acquiredAtMs: number;
  /** The same moment as '14:32', Europe/Paris. */
  acquiredClock: string;
}

export type GpsStatus = 'idle' | 'locating' | 'ready' | 'error';

/** On skis an older fix is another place: too old to route from or to name a run by. */
const FIX_MAX_AGE_MS = 5 * 60_000;

const NO_FIX = '暂时没拿到定位。到开阔的地方再试，或在地图上点一个地方。';

/** GeolocationPositionError.PERMISSION_DENIED */
const DENIED = 1;

/** null when the phone reports no usable coordinates. A clock ahead of ours counts as now. */
export function toFix({ coords, timestamp }: Pick<GeolocationPosition, 'timestamp'> & {
  coords: Pick<GeolocationCoordinates, 'latitude' | 'longitude' | 'accuracy'>;
}, now: number): GpsFix | null {
  const { latitude: lat, longitude: lon, accuracy: accuracyM } = coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const acquiredAtMs = timestamp > 0 ? Math.min(timestamp, now) : now;
  return { lat, lon, accuracyM, acquiredAtMs, acquiredClock: parisClock(acquiredAtMs) };
}

/** Answers can overtake each other. The latest place wins, not the latest answer. */
export const newerFix = (prev: GpsFix | null, next: GpsFix): GpsFix =>
  prev !== null && prev.acquiredAtMs > next.acquiredAtMs ? prev : next;

export const isFresh = (fix: GpsFix, now: number): boolean => now - fix.acquiredAtMs < FIX_MAX_AGE_MS;

/**
 * Asks once per tap, never in the background. `now` only has to move every minute or so.
 *
 * `lastFix` never expires: someone hurt may read out old coordinates, with the time next to them.
 * `position` and `match` are for the map and for routes, and vanish after five minutes.
 */
export function useGps(graph: SkiGraph, display: SkiDisplay, now: number) {
  const [status, setStatus] = useState<GpsStatus>('idle');
  const [lastFix, setLastFix] = useState<GpsFix | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const latestRequest = useRef(0);
  /** The newest request that had been made when a fix last arrived. */
  const answeredUpTo = useRef(0);

  const request = useCallback(() => {
    const id = ++latestRequest.current;
    const fail = (message: string) => {
      // A later tap is still waiting, or an earlier one has answered in the meantime.
      if (id !== latestRequest.current || id <= answeredUpTo.current) return;
      setFailure(message);
      setStatus('error');
    };
    if (!('geolocation' in navigator)) {
      fail('这个浏览器拿不到定位。在地图上点一个地方也行。');
      return;
    }
    setStatus('locating');
    navigator.geolocation.getCurrentPosition(
      (found) => {
        const fix = toFix(found, Date.now());
        if (!fix) {
          fail(NO_FIX);
          return;
        }
        // Any fix is welcome, also the one from the first of two hurried taps.
        answeredUpTo.current = latestRequest.current;
        setLastFix((prev) => newerFix(prev, fix));
        setFailure(null);
        setStatus('ready');
      },
      (error) =>
        fail(
          error.code === DENIED
            ? '定位没有打开。看眼前的牌子，在地图上点一个地方也行。'
            : NO_FIX,
        ),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 15_000 },
    );
  }, []);

  const dismissError = useCallback(() => {
    setFailure(null);
    setStatus((prev) => (prev === 'error' ? 'idle' : prev));
  }, []);

  const position = lastFix !== null && isFresh(lastFix, now) ? lastFix : null;
  const match = useMemo<GpsMatchResult | null>(() => {
    if (position) return findNearestLocation(graph, display, position.lat, position.lon, position.accuracyM);
    return failure === null ? null : { status: 'off_map', candidates: [], message: failure };
  }, [graph, display, position, failure]);

  return { status: status === 'ready' && !position ? 'idle' : status, lastFix, position, match, request, dismissError };
}

/* ------------------------------------------------------------------ */
/* Dock wording                                                        */
/* ------------------------------------------------------------------ */

/** `hint` fits one line of the dock, `deadline` fits the small pill in the sheet header. */
export function returnAdvice(plan: ReturnPlan): { hint: string; deadline: string | undefined } {
  const latest = plan.latestDepartureMinutes === null ? null : toClock(plan.latestDepartureMinutes);
  switch (plan.status) {
    case 'home':
      // UCPA is also the default place, so this must not claim that anybody is home.
      return { hint: '还在山上？点这里选你在哪', deadline: undefined };
    case 'walk_home':
      return { hint: `走回去就到，约 ${plan.primary?.totalMinutes ?? 0} 分钟`, deadline: '走回去' };
    case 'navette':
      return { hint: latest ? `坐免费班车，最晚 ${latest} 动身` : '坐免费班车回家', deadline: '坐班车' };
    case 'on_time':
      return { hint: `建议 ${latest} 前动身`, deadline: latest ?? undefined };
    case 'tight':
      return { hint: `现在就走，最晚 ${latest}`, deadline: latest ?? undefined };
    case 'after_dark':
      return { hint: '别再往下滑，先看求助', deadline: '先看求助' };
    case 'too_late':
      return { hint: '滑回去来不及了，先看怎么办', deadline: '先看求助' };
    case 'no_route':
      return { hint: '没查到能走的路，先看怎么办', deadline: '先看求助' };
  }
}
