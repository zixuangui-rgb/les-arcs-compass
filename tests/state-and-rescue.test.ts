/**
 * State without a screen: what a closed sign covers, the last position someone can read out and the rescue numbers. Each of them can be right on its own while the app still sends someone onto a closed run.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { groupClosedEdges } from '../src/engine/closures';
import { decodeMeetupPlan, encodeMeetupPlan, findRoute } from '../src/engine/router';
import type { GpsMatchResult, RouteResult, RouteStep, SharedMeetup } from '../src/engine/types';
import { isFresh, parseClosed, toFix, toggleClosedGroup } from '../src/hooks/useResortState';
import { describeNearby, fixAge, frenchCards, locationMessage, nationalPhone, telHref } from '../src/state/sosFormat';
import { closureIdsFor } from '../src/state/stepState';
import { at, byId, display, graph, HUBS } from './helpers';

const DAY = '2026-12-28';
const NEXT_DAY = '2026-12-29';
const nothing = parseClosed(null);
const sorted = (ids: readonly string[]) => [...ids].sort();
const blue = { maxGrade: 'blue' as const };

const routes: RouteResult[] = HUBS.flatMap((from) =>
  HUBS.filter((to) => to !== from).map((to) => findRoute(graph, from, to, { ...blue, departAtMinutes: at('10:00') })),
).filter((r) => r.ok && r.steps.length > 0);
const stepsOf = (kind: RouteStep['kind']) => routes.flatMap((route) => route.steps.filter((s) => s.kind === kind).map((step) => ({ route, step })));

describe('a run marked closed on a route step', () => {
  it('covers the whole named run, not just the pieces the route uses', () => {
    let longer = 0;
    for (const { step } of stepsOf('piste')) {
      if (step.name === null) continue;
      const ids = closureIdsFor(graph, step);
      const own = step.edgeIds.filter((id) => byId.get(id)!.name === step.name && byId.get(id)!.grade === step.grade);
      expect(ids).toEqual(expect.arrayContaining(own));
      for (const id of ids) expect(byId.get(id)).toMatchObject({ kind: 'piste', name: step.name, grade: step.grade });
      if (ids.length > own.length) longer++;
    }
    expect(longer).toBeGreaterThan(0);
  });

  it('covers both directions of a lift', () => {
    const lifts = stepsOf('lift');
    expect(lifts.length).toBeGreaterThan(0);
    for (const { step } of lifts) {
      const ids = closureIdsFor(graph, step);
      expect(ids).toEqual(expect.arrayContaining(step.edgeIds.filter((id) => byId.get(id)!.kind === 'lift')));
      for (const id of ids) if (byId.has(`${id}~down`)) expect(ids).toContain(`${id}~down`);
    }
  });

  it('never sends the new route back onto it', () => {
    for (const { route, step } of [...stepsOf('piste'), ...stepsOf('lift')].slice(0, 40)) {
      const closed = closureIdsFor(graph, step);
      const again = findRoute(graph, route.from, route.to, { ...blue, departAtMinutes: at('10:00'), closedEdgeIds: closed });
      if (again.ok) expect(again.edgeIds.filter((id) => closed.includes(id))).toEqual([]);
    }
  });

  it('has nothing to close on foot or on the bus', () => {
    for (const { step } of [...stepsOf('walk'), ...stepsOf('navette')]) expect(closureIdsFor(graph, step)).toEqual([]);
  });
});

describe('from the tap to the pill and back', () => {
  const belvedere = graph.edges.filter((e) => e.kind === 'piste' && e.name === 'Belvédère' && e.grade === 'blue').map((e) => e.id);

  it('shows one pill with the time, and one tap on it reopens everything', () => {
    const closed = toggleClosedGroup(nothing, belvedere, DAY, '09:12');
    const groups = groupClosedEdges(graph, closed.ids, closed.markedAt);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ label: 'Belvédère', markedAt: '09:12' });
    expect(toggleClosedGroup(closed, groups[0]!.edgeIds, DAY, '11:00')).toEqual({ date: DAY, ids: [], markedAt: {} });
  });

  it('undoes only what the tap has added', () => {
    const before = toggleClosedGroup(nothing, [belvedere[0]!], DAY, '09:12');
    const added = belvedere.slice(1);
    const after = toggleClosedGroup(before, added, DAY, '10:30');
    expect(sorted(after.ids)).toEqual(sorted(belvedere));
    expect(toggleClosedGroup(after, added, DAY, '10:31')).toEqual(before);
  });

  it('starts the next day in Paris with an open mountain', () => {
    const monday = toggleClosedGroup(nothing, belvedere, DAY, '15:40');
    const varet = graph.edges.find((e) => e.kind === 'lift' && e.name === 'Varet')!.id;
    expect(toggleClosedGroup(monday, [varet], NEXT_DAY, '08:55')).toEqual({ date: NEXT_DAY, ids: [varet], markedAt: { [varet]: '08:55' } });
  });
});

describe('a meetup link', () => {
  const agreed: SharedMeetup = {
    date: DAY, hubId: 'arc-2000-bowl', meetAtMinutes: at('12:30'), waitMinutes: 15, fallbackHubId: 'ucpa-1600', mover: 'both', gradeA: 'black', gradeB: 'blue',
  };

  it('survives WeChat, and a code typed in small letters', () => {
    const { hash, code } = encodeMeetupPlan(agreed);
    const small = hash.slice(0, -4) + code.toLowerCase();
    for (const link of [hash, small])
      for (const junk of ['', '&from=singlemessage&isappinstalled=0', '，快来', '。', ' 12:30 见'])
        expect(decodeMeetupPlan(link + junk, graph, DAY), link + junk).toEqual({ ok: true, plan: agreed, code, stale: false });
    expect(decodeMeetupPlan(`${hash}&from=singlemessage`, graph, NEXT_DAY)).toMatchObject({ ok: true, stale: true });
  });
});

describe('the last position on the rescue page', () => {
  const taken = Date.UTC(2026, 11, 28, 13, 32);
  const fix = toFix({ coords: { latitude: 45.57, longitude: 6.8, accuracy: 12 }, timestamp: taken }, taken)!;
  const later = taken + 6 * 60_000;
  const match: GpsMatchResult = {
    status: 'matched',
    message: '',
    candidates: [{ kind: 'piste', id: 'x', name: 'Belvédère', grade: 'blue', distanceM: 8, onCable: false, nodeId: 'n' }],
  };

  it('is too old to route from after five minutes, but is still read out with its age', () => {
    expect(isFresh(fix, later)).toBe(false);
    expect(fixAge(fix, later)).toEqual({ zh: '14:32 取得 · 6 分钟前', fr: 'relevé à 14:32, il y a 6\u00a0min' });
    expect(fixAge(fix, taken).zh).toBe('14:32 取得 · 刚刚');
    expect(fixAge(fix, taken + 65 * 60_000)).toEqual({ zh: '14:32 取得 · 1 小时 5 分钟前', fr: 'relevé à 14:32, il y a 1\u00a0h\u00a005' });
  });

  it('goes into the chat with coordinates, run and time', () => {
    const message = locationMessage(fix, match, later);
    for (const part of ['45.57000° N, 6.80000° E', '± 12 m', 'Belvédère（蓝道）', '14:32 取得 · 6 分钟前']) expect(message).toContain(part);
  });

  it('names the colour of the run in French', () => {
    expect(describeNearby(match, fix)?.fr).toBe('Près de : piste Belvédère (bleue)');
  });
});

describe('rescue numbers', () => {
  const { info } = display;

  it('are read from the curated data everywhere', () => {
    const cards = frenchCards({ ...info, pisteRescuePhone: '+33 (0)4 11 22 33 44' });
    for (const text of [cards.injured.fr, cards.injured.zh]) expect(text).toContain('04\u00a011\u00a022\u00a033\u00a044');
    const src = new URL('../src/', import.meta.url);
    const files = ['App.tsx', 'main.tsx', ...['map', 'sidebar', 'routing', 'copy', 'state', 'sos', 'hooks'].flatMap((dir) => readdirSync(new URL(dir, src)).map((f) => `${dir}/${f}`))];
    expect(files.length).toBeGreaterThan(30);
    const source = (file: string) => readFileSync(new URL(file, src), 'utf8');
    for (const file of files) expect(source(file), file).not.toMatch(/79\D{0,8}07\D{0,8}85|\b112\b/);
  });

  it('dial from any country and read like a French number', () => {
    expect(telHref(info.pisteRescuePhone)).toBe('tel:+33479078566');
    expect(telHref(info.emergencyPhone)).toBe('tel:112');
    expect(nationalPhone(info.pisteRescuePhone)).toBe('04\u00a079\u00a007\u00a085\u00a066');
  });

  it('come before anything that has to be opened first', () => {
    // Filled in by the build; v3-app-wiring.test.ts checks the numbers themselves.
    const html = readFileSync(new URL('../sos.html', import.meta.url), 'utf8');
    const triage = html.indexOf('有人受伤');
    for (const phone of ['%%PISTE_RESCUE_TEL%%', '%%EMERGENCY_TEL%%']) {
      const link = html.indexOf(`href="tel:${phone}"`);
      expect(link).toBeGreaterThan(-1);
      expect(link).toBeLessThan(triage);
    }
    expect(html).toContain('离线运行，不会自动报警。拨号需要手机信号。');
  });
});
