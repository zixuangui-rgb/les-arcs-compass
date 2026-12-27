import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE } from '../src/components/shell/ProfileSheet';
import { computeReturnToUCPA } from '../src/engine/router';
import { parseClosed, parseDemoTime, parseProfile, returnAdvice, toggleClosed } from '../src/hooks/useResortState';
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
    const monday = ['a', 'b'].reduce((s, id) => toggleClosed(s, id, '2026-12-28'), parseClosed(null));
    expect(monday).toEqual({ date: '2026-12-28', ids: ['a', 'b'] });
    expect(toggleClosed(monday, 'a', '2026-12-28').ids).toEqual(['b']);
    expect(toggleClosed(monday, 'c', '2026-12-29')).toEqual({ date: '2026-12-29', ids: ['c'] });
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
