/** The time on the mountain, Europe/Paris, whatever the phone's own time zone. */
import { useEffect, useState } from 'react';

export const DAY = 24 * 60;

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

const PARIS_DAY = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
});

export function parisToday(): { date: string; zone: 'CET' | 'CEST' } {
  const now = new Date();
  const parts = PARIS_DAY.formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  const ahead = (Number(read('hour')) - now.getUTCHours() + 24) % 24;
  return {
    date: `${read('year')}-${read('month')}-${read('day')}`,
    zone: ahead === 2 ? 'CEST' : 'CET',
  };
}

/** 1731 -> 1 731 m, with a space that never breaks. */
export const formatEle = (ele: number) =>
  `${String(Math.round(ele)).replace(/\B(?=(\d{3})+$)/g, '\u00a0')}\u00a0m`;
