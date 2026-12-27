import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE } from '../src/components/shell/ProfileSheet';
import { computeReturnToUCPA } from '../src/engine/router';
import { isFresh, newerFix, parisClock, parseClosed, parseDemoTime, parseProfile, returnAdvice, toFix, toggleClosed, toggleClosedGroup } from '../src/hooks/useResortState';
import { at, graph, HUBS } from './helpers';

describe('what the app remembers', () => {
  it('falls back to the cautious profile when the stored one is damaged', () => {
    for (const bad of [null, 'x', 3, [], {}]) expect(parseProfile(bad)).toEqual(DEFAULT_PROFILE);
    expect(parseProfile({ maxGrade: 'natur', equipment: 'toString', avoidDragLifts: 'no', includeNatur: true })).toEqual(DEFAULT_PROFILE);
  });

  it('keeps a valid profile, and ungroomed runs only with black', () => {
    const black = { maxGrade: 'black', includeNatur: true, equipment: 'snowboard', avoidDragLifts: false } as const;
    expect(parseProfile(black)).toEqual(black);
    expect(parseProfile({ ...black, maxGrade: 'red' }).includeNatur).toBe(false);
  });

  it('forgets closures on a new day', () => {
    const monday = ['a', 'b'].reduce((s, id) => toggleClosed(s, id, '2026-12-28', '09:12'), parseClosed(null));
    expect(monday).toEqual({ date: '2026-12-28', ids: ['a', 'b'], markedAt: { a: '09:12', b: '09:12' } });
    expect(toggleClosed(monday, 'a', '2026-12-28', '10:00')).toEqual({ date: '2026-12-28', ids: ['b'], markedAt: { b: '09:12' } });
    expect(toggleClosed(monday, 'c', '2026-12-29', '09:00')).toEqual({ date: '2026-12-29', ids: ['c'], markedAt: { c: '09:00' } });
    expect(parseClosed({ date: '2026-12-28', ids: ['a', 1, null] }).ids).toEqual(['a']);
  });

  it('reads ?now= strictly', () => {
    expect(parseDemoTime('?now=15:15')).toBe(915);
    expect(parseDemoTime('?now=9%3A05')).toBe(545);
    for (const bad of ['', '?now=', '?now=24:00', '?now=15:60', '?now=1515', '?now=15:15x']) expect(parseDemoTime(bad)).toBeNull();
  });
});

describe('dock wording', () => {
  it('always has something to say, and names a time only when the router gave one', () => {
    for (const hub of HUBS)
      for (const now of ['10:00', '15:15', '15:55', '16:30', '22:00']) {
        const plan = computeReturnToUCPA(graph, hub, { maxGrade: 'blue' }, at(now));
        const { hint, deadline } = returnAdvice(plan);
        const where = `${hub} ${now} ${plan.status}`;
        expect(hint, where).not.toMatch(/null|undefined/);
        expect(hint.length, where).toBeLessThanOrEqual(20);
        expect(/\d\d:\d\d/.test(hint), where).toBe(plan.latestDepartureMinutes !== null);
        if (plan.primary === null && plan.status !== 'home') expect(deadline, where).toBe('先看求助');
      }
  });
});

describe('closing a whole run', () => {
  const DAY = '2026-12-28';
  const none = parseClosed(null);

  it('closes and reopens every piece in one update', () => {
    const closed = toggleClosedGroup(none, ['a', 'b', 'a'], DAY, '09:12');
    expect(closed).toEqual({ date: DAY, ids: ['a', 'b'], markedAt: { a: '09:12', b: '09:12' } });
    expect(toggleClosedGroup(closed, ['b', 'a'], DAY, '11:00')).toEqual({ date: DAY, ids: [], markedAt: {} });
  });

  it('completes a half-closed run instead of leaving holes, and keeps earlier times', () => {
    const half = toggleClosed(none, 'a', DAY, '09:12');
    expect(toggleClosedGroup(half, ['a', 'b'], DAY, '10:30')).toEqual({ date: DAY, ids: ['a', 'b'], markedAt: { a: '09:12', b: '10:30' } });
  });

  it('counts one direction of a lift for both', () => {
    const up = toggleClosed(none, 'l1', DAY, '09:12');
    expect(toggleClosedGroup(up, ['l1', 'l1~down'], DAY, '10:00').ids).toEqual([]);
    const both = toggleClosedGroup(none, ['l1', 'l1~down'], DAY, '09:12');
    expect(toggleClosedGroup(both, ['l1'], DAY, '10:00')).toEqual({ date: DAY, ids: [], markedAt: {} });
  });

  it('starts empty on a new day, and ignores an empty tap', () => {
    const monday = toggleClosedGroup(none, ['a'], DAY, '09:12');
    expect(toggleClosedGroup(monday, ['a', 'b'], '2026-12-29', '08:55')).toEqual({ date: '2026-12-29', ids: ['a', 'b'], markedAt: { a: '08:55', b: '08:55' } });
    expect(toggleClosedGroup(monday, [], DAY, '10:00')).toBe(monday);
  });

  it('reads marks stored without times, and drops damaged ones', () => {
    expect(parseClosed({ date: DAY, ids: ['a'] })).toEqual({ date: DAY, ids: ['a'], markedAt: {} });
    expect(parseClosed({ date: DAY, ids: ['a', 'b'], markedAt: { a: '09:12', b: 7, gone: '08:00' } }).markedAt).toEqual({ a: '09:12' });
    expect(parseClosed({ date: DAY, ids: ['toString'], markedAt: 'x' }).markedAt).toEqual({});
  });
});

describe('the last position', () => {
  const now = Date.UTC(2026, 11, 28, 13, 32);
  const coords = { latitude: 45.57, longitude: 6.8, accuracy: 12 };

  it('carries the time it was taken, on the Paris clock', () => {
    expect(toFix({ coords, timestamp: now - 60_000 }, now)).toEqual({ lat: 45.57, lon: 6.8, accuracyM: 12, acquiredAtMs: now - 60_000, acquiredClock: '14:31' });
    expect(parisClock(Date.UTC(2026, 6, 1, 22, 5))).toBe('00:05');
  });

  it('never dates a fix in the future, and refuses one without coordinates', () => {
    for (const timestamp of [now + 9e6, 0, NaN]) expect(toFix({ coords, timestamp }, now)?.acquiredAtMs).toBe(now);
    expect(toFix({ coords: { ...coords, latitude: NaN }, timestamp: now }, now)).toBeNull();
  });

  it('keeps the latest place when answers overtake each other, and is fresh for five minutes', () => {
    const [early, late] = [toFix({ coords, timestamp: now - 10_000 }, now)!, toFix({ coords, timestamp: now }, now)!];
    expect(newerFix(null, early)).toBe(early);
    expect(newerFix(late, early)).toBe(late);
    expect(newerFix(early, late)).toBe(late);
    expect(isFresh(late, now + 299_999)).toBe(true);
    expect(isFresh(late, now + 300_000)).toBe(false);
  });
});
