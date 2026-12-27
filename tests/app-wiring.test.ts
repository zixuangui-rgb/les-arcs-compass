/**
 * Where the modules meet. Each of them can be right on its own while the app still sends someone onto a closed
 * run, passes a demo off as a real appointment, or loses the position of someone hurt.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { groupClosedEdges } from '../src/engine/closures';
import { computeMeetupPlans, computeReturnToUCPA, decodeMeetupPlan, encodeMeetupPlan, findRoute } from '../src/engine/router';
import type { GpsMatchResult, RouteResult, RouteStep, SharedMeetup } from '../src/engine/types';
import { isFresh, parseClosed, toFix, toggleClosed, toggleClosedGroup } from '../src/hooks/useResortState';
import { buildMeetupCard, shareMessage } from '../src/state/meetupCard';
import { DEFAULT_PROFILE } from '../src/state/profile';
import type { SkiProfile } from '../src/state/profile';
import { describeNearby, fixAge, frenchCards, locationMessage, nationalPhone, telHref } from '../src/state/sosFormat';
import { closureIdsFor, departureAt, followPhone, heldDeparture, hintForDestination, hintForPlace, ownSquad, squadsFor } from '../src/state/stepState';
import { arrivalOf } from '../src/v2/meetupModel';
import { ArrivalStrip } from '../src/v2/MeetupStrip';
import { buildRoute } from '../src/v2/routeModel';
import { RouteStrip } from '../src/v2/RouteStrip';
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
    const before = toggleClosed(nothing, belvedere[0]!, DAY, '09:12');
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

  const [plan] = computeMeetupPlans(graph, 'ucpa-1600', { maxGrade: 'black' }, blue, at('10:00'));
  const cardFor = (simulated: boolean) => buildMeetupCard(graph, plan!, { gradeA: 'black', gradeB: 'blue', simulated });

  it('is never made from a demo card', () => {
    expect(cardFor(true).simulated).toBe(true);
    expect(shareMessage(cardFor(true), 'https://example.org/')).toBeNull();
  });

  it('comes with a message that says it all, and still opens', () => {
    const card = cardFor(false);
    const message = shareMessage(card, 'https://example.org/')!;
    for (const part of [`汇合：${card.meetAt} ${card.hubName}（${card.meetSpot}）`, `核对短码 ${card.code}\nhttps://example.org/#m=`]) expect(message).toContain(part);
    if (card.latestLeave) expect(message).toContain(`最晚 ${card.latestLeave} 一起回 UCPA`);
    expect(message).not.toContain('now=');
    expect(decodeMeetupPlan(message.slice(message.lastIndexOf('#m=')), graph, card.date)).toMatchObject({ ok: true, code: card.code, stale: false });
  });

  it('tells the receiver until when to wait, and can be put away', () => {
    const shared = decodeMeetupPlan(encodeMeetupPlan(agreed).hash, graph, DAY);
    if (!shared.ok) throw new Error(shared.error);
    const html = renderToStaticMarkup(
      createElement(ArrivalStrip, { solid: false, wechat: false, view: arrivalOf(graph, shared, DAY, at('10:00')), onGo: () => {}, onClose: () => {} }),
    );
    for (const text of ['等到 12:45', '记下了 · 关闭', '导航去汇合点']) expect(html).toContain(text);
  });
});

describe('who holds the phone', () => {
  const black: SkiProfile = { ...DEFAULT_PROFILE, maxGrade: 'black', equipment: 'snowboard' };

  it('puts the profile into their own squad', () => {
    expect(ownSquad(DEFAULT_PROFILE)).toBe('B');
    expect(squadsFor(DEFAULT_PROFILE).squadB).toEqual({ maxGrade: 'blue', equipment: 'ski', avoidDragLifts: true });
    expect(ownSquad(black)).toBe('A');
    expect(squadsFor(black).squadA).toEqual({ maxGrade: 'black', equipment: 'snowboard', avoidDragLifts: true });
  });

  it('moves their squad and leaves the other one where it was set down', () => {
    const apart = { startAId: 'arc-1950', startBId: 'plan-peisey', apart: true };
    expect(followPhone(apart, 'arc-1800-mille8', 'A')).toEqual({ ...apart, startAId: 'arc-1800-mille8' });
    expect(followPhone(apart, 'arc-1800-mille8', 'B')).toEqual({ ...apart, startBId: 'arc-1800-mille8' });
    expect(followPhone({ ...apart, apart: false }, 'arc-1950', 'B')).toEqual({ startAId: 'arc-1950', startBId: 'arc-1950', apart: false });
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
    const files = ['App.tsx', ...['v2', 'copy', 'state', 'sos', 'hooks'].flatMap((dir) => readdirSync(new URL(dir, src)).map((f) => `${dir}/${f}`))];
    expect(files.length).toBeGreaterThan(30);
    for (const file of files) expect(readFileSync(new URL(file, src), 'utf8'), file).not.toMatch(/79\D{0,8}07\D{0,8}85|\b112\b/);
  });

  it('dial from any country and read like a French number', () => {
    expect(telHref(info.pisteRescuePhone)).toBe('tel:+33479078566');
    expect(telHref(info.emergencyPhone)).toBe('tel:112');
    expect(nationalPhone(info.pisteRescuePhone)).toBe('04\u00a079\u00a007\u00a085\u00a066');
  });

  it('come before anything that has to be opened first', () => {
    // Filled in by the build; v2-classify-and-signpost.test.ts checks the numbers themselves.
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

describe('stepping through a route', () => {
  it('freezes the departure only for someone who is stepping, and not forever', () => {
    expect(heldDeparture(true, at('10:00'), at('10:40'))).toBe(at('10:00'));
    expect(heldDeparture(false, at('10:00'), at('10:40'))).toBeNull();
    expect(heldDeparture(true, null, at('10:40'))).toBeNull();
    expect(heldDeparture(true, at('10:00'), at('13:01'))).toBeNull();
    expect(heldDeparture(true, at('10:00'), at('09:30'))).toBeNull();
  });

  it('goes home now, but plans for when the lifts run', () => {
    expect(departureAt('return', at('20:00'))).toBe(at('20:00'));
    expect(departureAt('plan', at('20:00'))).toBe(at('09:30'));
  });

  it('shows one step at a time, and leaves the mountain to the rest', () => {
    const model = buildRoute({ graph, from: 'arc-2000-bowl', goal: 'ucpa-1600', options: blue, departAt: at('14:00') });
    const last = model.steps.length - 1;
    expect(last).toBeGreaterThanOrEqual(2);
    const render = (step: number) =>
      renderToStaticMarkup(
        createElement(RouteStrip, {
          solid: false, graph, model, step, clusters: new Set<string>(), origin: '从 Arc 2000 出发', rescuePhone: display.info.pisteRescuePhone, notice: null, canClose: true,
          onStep: () => {}, onOrigin: () => {}, onChangeSkill: () => {}, onClosed: () => {}, onNotice: () => {}, onChoose: () => {},
        }),
      );
    for (const text of [`2 / ${last + 1} · `, '上一段', '下一段']) expect(render(1)).toContain(text);
    expect(render(1).match(/<h2/g)).toHaveLength(1);
    expect(render(0)).not.toContain('上一段');
    expect(render(0)).toContain('从 Arc 2000 出发');
    expect(render(1)).not.toContain('从 Arc 2000 出发');
    expect(render(last)).not.toContain('下一段');
  });
});

describe('the dock line', () => {
  const plan = { ...computeReturnToUCPA(graph, 'arc-2000-bowl', blue, at('11:00')), status: 'on_time' as const, latestDepartureMinutes: at('15:10') };

  it('says from where, and until when', () => {
    expect(hintForPlace(plan, 'Arc 2000')).toBe('从 Arc 2000 · 15:10 前走');
    expect(hintForPlace({ ...plan, status: 'tight' }, 'Arc 2000')).toBe('现在就走，15:10 前 · 从 Arc 2000');
    expect(hintForDestination(plan, 'Arc 2000')).toBe('到 Arc 2000 后，最晚 15:10 往回走');
  });

  it('shortens the name, never the time', () => {
    for (const hint of [hintForPlace(plan, 'Aiguille Rouge 峰顶 旁边'), hintForDestination(plan, 'Aiguille Rouge 峰顶')]) {
      expect(hint).toContain('…');
      expect(hint).toContain('15:10');
    }
  });

  it('warns when nobody would get back from there, and leaves home alone', () => {
    const late = { ...plan, status: 'too_late' as const, primary: null, latestDepartureMinutes: null };
    expect(hintForDestination(late, 'Arc 2000')).toBe('现在去 Arc 2000，来不及回来');
    const home = computeReturnToUCPA(graph, 'ucpa-1600', blue, at('11:00'));
    expect([hintForDestination(home, 'UCPA 1600'), hintForPlace(home, 'UCPA 1600')]).toEqual([null, null]);
  });
});
