/**
 * What the app remembers between launches, and the phone's own position.
 * Nothing here ever leaves the device.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parisToday } from '@/components/meetup/MeetupCardModal';
import { CEILING_LABEL, DEFAULT_PROFILE, EQUIPMENT_LABEL } from '@/components/shell/ProfileSheet';
import type { SkiProfile } from '@/components/shell/ProfileSheet';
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
}

const NOTHING_CLOSED: string[] = [];

export function parseClosed(stored: unknown): ClosedToday {
  if (!isRecord(stored) || typeof stored.date !== 'string' || !Array.isArray(stored.ids)) return { date: '', ids: [] };
  return { date: stored.date, ids: stored.ids.filter((id): id is string => typeof id === 'string') };
}

export function toggleClosed(prev: ClosedToday, edgeId: string, today: string): ClosedToday {
  const ids = prev.date === today ? prev.ids : [];
  return { date: today, ids: ids.includes(edgeId) ? ids.filter((id) => id !== edgeId) : [...ids, edgeId] };
}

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

  // Several ids can arrive in one tap, so each toggle builds on the one before.
  const toggleClosedEdge = useCallback((edgeId: string) => {
    const day = parisToday().date;
    setClosed((prev) => toggleClosed(prev, edgeId, day));
  }, []);

  // The shell does this too, but not on the help tab, where it is told there is no demo time.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') setSimulatedMinutes(null);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  return {
    today,
    profile,
    setProfile,
    closedEdgeIds: closed.date === today ? closed.ids : NOTHING_CLOSED,
    toggleClosedEdge,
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
  /** Date.now() when it arrived. */
  at: number;
}

export type GpsStatus = 'idle' | 'locating' | 'ready' | 'error';

/** On skis an older fix is another place. The rescue card must not read it out as "here". */
const FIX_MAX_AGE_MS = 5 * 60_000;

/** GeolocationPositionError.PERMISSION_DENIED */
const DENIED = 1;

/** Asks once per tap, never in the background. `now` only has to move every minute or so. */
export function useGps(graph: SkiGraph, display: SkiDisplay, now: number) {
  const [status, setStatus] = useState<GpsStatus>('idle');
  const [fix, setFix] = useState<GpsFix | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const latestRequest = useRef(0);

  const request = useCallback(() => {
    const id = ++latestRequest.current;
    const fail = (message: string) => {
      if (id !== latestRequest.current) return;
      setFailure(message);
      setStatus('error');
    };
    if (!('geolocation' in navigator)) {
      fail('这个浏览器拿不到定位。在地图上点一个地方也行。');
      return;
    }
    setStatus('locating');
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (id !== latestRequest.current) return;
        setFix({ lat: coords.latitude, lon: coords.longitude, accuracyM: coords.accuracy, at: Date.now() });
        setFailure(null);
        setStatus('ready');
      },
      (error) =>
        fail(
          error.code === DENIED
            ? '定位没有打开。看眼前的牌子，在地图上点一个地方也行。'
            : '暂时没拿到定位。到开阔的地方再试，或在地图上点一个地方。',
        ),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
    );
  }, []);

  const position = fix !== null && now - fix.at < FIX_MAX_AGE_MS ? fix : null;
  const match = useMemo<GpsMatchResult | null>(() => {
    if (position) return findNearestLocation(graph, display, position.lat, position.lon, position.accuracyM);
    return failure === null ? null : { status: 'off_map', candidates: [], message: failure };
  }, [graph, display, position, failure]);

  return { status: status === 'ready' && !position ? 'idle' : status, position, match, request };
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
