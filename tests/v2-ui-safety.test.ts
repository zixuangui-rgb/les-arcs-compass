/**
 * The v2 screen, rendered. What is offered, what is refused, and that the words and the mountain never disagree.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { lineNote, placeCaveat, signName, squadNames } from '../src/copy/screen';
import type { LineContext } from '../src/copy/screen';
import { classifyLifts, classifyPistes, isUnverifiedDownloadRoute, trapClusterEdgeIds } from '../src/engine/classify';
import { closureIdsForEdge } from '../src/engine/closures';
import { computeReturnToUCPA, decodeMeetupPlan, encodeMeetupPlan, findRoute } from '../src/engine/router';
import type { RouteOptions, SharedMeetup } from '../src/engine/types';
import { DEFAULT_PROFILE } from '../src/state/profile';
import { AboutSurface } from '../src/v2/AboutSurface';
import { BottomAnchors } from '../src/v2/BottomAnchors';
import { TopErrorBoundary } from '../src/v2/boundaries';
import { IdleShell } from '../src/v2/IdleShell';
import { arrivalOf, issueTicket, meetupPlans } from '../src/v2/meetupModel';
import type { MeetupSetup } from '../src/v2/meetupModel';
import { ArrivalStrip, MeetupStrip } from '../src/v2/MeetupStrip';
import { HOLD_THE_PICTURE, MeetupTicket } from '../src/v2/MeetupTicket';
import { PlaceSurface } from '../src/v2/PlaceSurface';
import { buildRoute, countedFrom, deadlineOf, FIX_COUNTS_MS, hereLine, isQuiet, originLine, originOfCandidate, originOfEdge, originOfHub, placeOffer, stepMeta, stepWords, stillThere } from '../src/v2/routeModel';
import type { RouteModel } from '../src/v2/routeModel';
import { AskStrip, RouteStrip } from '../src/v2/RouteStrip';
import { hubsNear, NEIGHBOURS } from '../src/v2/stage';
import { layoutRows, ticketRows } from '../src/v2/ticketImage';
import { TopBar } from '../src/v2/TopBar';
import { dismiss, IDLE, resumable, SOLID_SURFACES } from '../src/v2/uiState';
import type { UiState } from '../src/v2/uiState';
import { createFrame } from '../src/world/frame';
import type { TerrainMeta } from '../src/world/frame';
import { hops } from '../src/world/rig';
import { SceneAdapter } from '../src/world/sceneAdapter';
import { PisteVisualState as S, VIEWPOINTS } from '../src/world/types';
import { at, byId, display, graph, HUBS, lift } from './helpers';

const HOME = 'ucpa-1600';
const SUMMIT = 'aiguille-rouge-summit';
const DAY = '2026-12-28';
const blue: RouteOptions = { maxGrade: 'blue', avoidDragLifts: true };
const clusters = trapClusterEdgeIds(graph, blue);
const hub = (id: string) => graph.hubs.find((h) => h.id === id)!;
const nothing = () => {};
const html = (element: ReactElement) => renderToStaticMarkup(element);
const solids = (markup: string) => markup.split('data-solid').length - 1;
const RESCUE = 'href="tel:+33479078566"';
const EMERGENCY = 'href="tel:112"';
const text = (markup: string) => markup.replace(/<[^>]+>/g, '');

const strip = (model: RouteModel, step = 0, ids: ReadonlySet<string> = clusters) =>
  html(
    createElement(RouteStrip, {
      solid: false, graph, model, step, clusters: ids, origin: '从所选位置出发', info: display.info, notice: null, canClose: true,
      onStep: nothing, onOrigin: nothing, onChangeSkill: nothing, onClosed: nothing, onNotice: nothing, onChoose: nothing,
    }),
  );

/** What the mountain would draw next to these words. */
const adapter = new SceneAdapter(graph, display);
function paint(model: RouteModel | null, from: string, o: RouteOptions, now: number) {
  const state = adapter.apply({
    pistes: classifyPistes(graph, from, o), lifts: classifyLifts(graph, from, o), plan: model?.scene ?? { kind: 'idle' }, muted: isQuiet(now, model),
  });
  return { active: state.activeCount, walks: state.walks.length, lit: state.states.filter((s) => s === S.SAFE_REACHABLE).length };
}

describe('second 0', () => {
  const shell = html(createElement(IdleShell, { profile: DEFAULT_PROFILE, viewpoint: 'front-core', failed: false, onRetry: nothing, onViewpoint: nothing, onHome: nothing }));

  it('has one real link to help, which needs no script to work', () => {
    const links = [...shell.matchAll(/<a [^>]*>SOS<\/a>/g)].map((m) => m[0]);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatch(/href="sos\.html"/);
    expect(links[0]).toMatch(/data-sos-live/);
    expect(shell.match(/SOS/g)).toHaveLength(1);
  });

  it('has no tab bar, no sheet, no card and no dialog', () => {
    expect(shell).not.toMatch(/<nav|role="tab|role="dialog|<form|<input|data-solid|surface|rounded|shadow|border/);
    expect(existsSync(new URL('../src/components', import.meta.url))).toBe(false);
  });

  it('says three things, where the picture is, and whose map it is', () => {
    const words = shell.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '|').split('|').map((t) => t.trim()).filter((t) => t && t !== '·');
    expect([...new Set(words)].sort()).toEqual(['1800', 'Peisey', 'SOS', '前山', '后山', '回 UCPA', '蓝道以内'].sort());
  });

  it('hands over to the static link when the app is gone', () => {
    const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(index).toMatch(/#root:has\(\[data-sos-live\]\) ~ #static-sos-link \{\s*display: none;/);
    expect(index).not.toContain('主要功能');
    const broken = new TopErrorBoundary({ children: null });
    broken.state = { failed: true };
    const markup = html(broken.render() as ReactElement);
    expect(markup).toContain('重新打开');
    expect(markup).not.toMatch(/data-sos-live|SOS/);
  });
});

describe('the bottom line', () => {
  const anchors = (deadline: { minutes: number; urgent: boolean } | null) =>
    html(createElement(BottomAnchors, { deadline, footnote: null, onHome: nothing, onSos: nothing, onAbout: nothing }));

  it('shows an hour only from 15:00 on, or when it is tight', () => {
    const plan = { ...computeReturnToUCPA(graph, 'arc-2000-bowl', blue, at('11:00')), status: 'on_time' as const, latestDepartureMinutes: at('15:10') };
    expect(deadlineOf(plan, at('14:59'))).toBeNull();
    expect(deadlineOf(plan, at('15:00'))).toEqual({ minutes: at('15:10'), urgent: false });
    expect(deadlineOf({ ...plan, status: 'tight' }, at('13:00'))).toEqual({ minutes: at('15:10'), urgent: true });
    expect(deadlineOf({ ...plan, latestDepartureMinutes: null }, at('15:30'))).toBeNull();
    expect(deadlineOf(computeReturnToUCPA(graph, HOME, blue, at('15:30')), at('15:30'))).toBeNull();
  });

  it('says it in one breath', () => {
    expect(anchors(null)).not.toMatch(/动身/);
    expect(anchors({ minutes: at('15:10'), urgent: false }).replace(/<[^>]+>/g, '')).toContain('15:10 前动身');
    expect(anchors({ minutes: at('15:10'), urgent: true })).toContain('现在动身');
  });
});

describe('the sky row', () => {
  const open = (maxGrade: 'blue' | 'black') =>
    html(createElement(TopBar, { profile: { ...DEFAULT_PROFILE, maxGrade }, open: true, viewpoint: 'front-core', onOpen: nothing, onProfile: nothing, onViewpoint: nothing }));

  it('spreads out three levels without a sheet, and natur only for black', () => {
    for (const text of ['蓝道以内', '红道以内', '黑道全山', '避开拖牵']) expect(open('blue')).toContain(text);
    expect(open('blue')).not.toContain('不压雪道');
    expect(open('black')).toContain('不压雪道');
    expect(open('black')).not.toMatch(/data-solid|role="radio/);
  });
});

describe('one surface', () => {
  const setup: MeetupSetup = { squadA: { maxGrade: 'black', equipment: 'ski', avoidDragLifts: false }, squadB: { maxGrade: 'blue', equipment: 'ski', avoidDragLifts: true }, startA: HOME, startB: HOME };
  const [plan] = meetupPlans(graph, setup, [], at('10:00'));
  const ticket = issueTicket(graph, plan!, { gradeA: 'black', gradeB: 'blue' }, false, 'https://example.org/');
  const route = buildRoute({ graph, from: 'arc-2000-bowl', goal: HOME, options: blue, departAt: at('14:00') });
  const offer = placeOffer(graph, hub('arc-1950'), null, blue, at('10:00'));
  const meetup = (solid: boolean, editing = false) =>
    html(createElement(MeetupStrip, { solid, plan: plan!, insteadOf: null, more: true, setup, starts: graph.hubs, editing, onNext: nothing, onEdit: nothing, onGrade: nothing, onStart: nothing, onTicket: nothing }));
  const ask = (solid: boolean) =>
    html(createElement(AskStrip, { solid, trouble: 'denied', accuracyM: null, candidates: [], hubs: graph.hubs, onCandidate: nothing, onHub: nothing, onLocate: nothing }));

  it('is all there ever is, and words on the mist have none', () => {
    const drawn: Partial<Record<UiState['kind'], string[]>> = {
      place: [html(createElement(PlaceSurface, { hub: hub('arc-1950'), offer, onGo: nothing, onMeet: nothing }))],
      ticket: [html(createElement(MeetupTicket, { ticket, wechat: false, onClose: nothing }))],
      about: [html(createElement(AboutSurface, { statusNote: 'X', demoMinutes: 900, wechat: false, onRealTime: nothing }))],
      route: [strip(route), ask(false)],
      meetup: [meetup(false), meetup(false, true)],
    };
    for (const [kind, markups] of Object.entries(drawn)) for (const markup of markups) expect(solids(markup), kind).toBe(SOLID_SURFACES[kind as UiState['kind']]);
    // Without WebGL there is no mist. Then the same words stand on the one sheet.
    expect([meetup(true), ask(true)].map(solids)).toEqual([1, 1]);
  });

  it('lets a tap put everything away except what would be lost', () => {
    const received = { kind: 'meetup', hubId: 'arc-1950', editing: false, received: {} as never } as UiState;
    const ticketState: UiState = { kind: 'ticket', ticket };
    const walking: UiState = { kind: 'route', goal: HOME, ask: null, notice: null };
    expect(dismiss({ kind: 'place', hubId: 'arc-1950' }, 'tap')).toEqual(IDLE);
    expect(dismiss({ kind: 'about' }, 'tap')).toEqual(IDLE);
    expect(dismiss(ticketState, 'tap')).toBe(ticketState);
    expect(dismiss(received, 'tap')).toBe(received);
    expect(dismiss({ kind: 'skill', resume: resumable(walking) }, 'tap')).toBe(walking);
    expect(dismiss({ ...walking, notice: { text: 'x' } } as UiState, 'tap')).toEqual(walking);
    for (const state of [ticketState, received, walking, { kind: 'about' } as UiState]) expect(dismiss(state, 'key')).toEqual(IDLE);
  });

  it('starts squads in different villages and tells them apart by shape', () => {
    const apart = { ...setup, startA: 'arc-1800-mille8' };
    const [first] = meetupPlans(graph, apart, [], at('10:00'));
    const markup = html(createElement(MeetupStrip, { solid: false, plan: first!, insteadOf: 'Arc 2000', more: false, setup: apart, starts: graph.hubs, editing: false, onNext: nothing, onEdit: nothing, onGrade: nothing, onStart: nothing, onTicket: nothing }));
    for (const text of ['黑道组从 Arc 1800，蓝道组从 UCPA 1600', 'Arc 2000 凑不成。换到']) expect(markup).toContain(text);
    expect(markup).toMatch(/<rect[^>]*squad-a/);
    expect(markup).toMatch(/<path d="M0 1h20M0 5h20" stroke="var\(--color-squad-b\)"/);
    expect(squadNames('red', 'red')).toEqual({ a: 'A 组', b: 'B 组' });
    expect(meetup(false, true).match(/<select/g)).toHaveLength(2);
  });
});

describe('a place', () => {
  const surface = (id: string, o: RouteOptions, from: string | null = null) =>
    html(createElement(PlaceSurface, { hub: hub(id), offer: placeOffer(graph, hub(id), from, o, at('10:00')), onGo: nothing, onMeet: nothing }));

  it('offers no way up Aiguille Rouge to anyone who can only ride down at an unknown hour', () => {
    for (const maxGrade of ['blue', 'red'] as const) {
      const markup = surface(SUMMIT, { maxGrade });
      expect(markup, maxGrade).not.toContain('去这里');
      expect(markup, maxGrade).toContain('下行时刻未核实。');
    }
    expect(surface(SUMMIT, { maxGrade: 'black' })).toContain('去这里');
  });

  it('offers no meeting where nobody should wait', () => {
    expect(graph.hubs.filter((h) => !h.meetup).map((h) => h.id).sort()).toEqual([SUMMIT, 'villaroger-base']);
    for (const { id, meetup } of graph.hubs) expect(surface(id, { maxGrade: 'black' }).includes('在这里碰头'), id).toBe(meetup);
  });

  it('agrees with the classifier from every place and at every level', () => {
    for (const maxGrade of ['blue', 'red', 'black'] as const)
      for (const from of HUBS)
        for (const to of HUBS) {
          const o = { maxGrade };
          const { go } = placeOffer(graph, hub(to), from, o, at('10:00'));
          if (!go) continue;
          const route = findRoute(graph, from, to, { ...o, allowNavetteFallback: true, departAtMinutes: at('10:00') });
          expect(route.ok && !isUnverifiedDownloadRoute(graph, route, o), `${maxGrade} ${from} ${to}`).toBe(true);
        }
  }, 30_000);

  it('knows its wind and its missing bus, and leaves the way home to the bottom line', () => {
    expect(Object.fromEntries(graph.hubs.map((h) => [h.id, placeCaveat(h)]).filter(([, note]) => note !== null))).toEqual({
      'col-de-la-chal': '迎风。天气差就换到村里。', 'plan-peisey': '没有到 1600 的免费班车。', 'villaroger-base': '没有到 1600 的免费班车，午后别来。',
    });
    expect(surface(HOME, blue)).not.toContain('去这里');
    expect(surface(SUMMIT, blue)).not.toMatch(/峰顶|×|<svg/);
    expect(signName('Aiguille Rouge 峰顶')).toBe('Aiguille Rouge');
  });
});

describe('the words and the mountain', () => {
  const TIMES = ['10:00', '14:50', '15:30', '15:55', '16:10', '16:30', '17:30', '21:00'].map(at);

  it('say the same on the way home, at every hour and level', () => {
    const seen = new Set<string>();
    for (const maxGrade of ['blue', 'red', 'black'] as const)
      for (const from of HUBS)
        for (const now of TIMES) {
          const o = { maxGrade };
          const where = `${maxGrade} ${from} ${now}`;
          const plan = computeReturnToUCPA(graph, from, o, now);
          const model = buildRoute({ graph, from, goal: HOME, options: o, departAt: now });
          const markup = strip(model);
          const map = paint(model, from, o, now);
          seen.add(plan.status);
          expect(markup, where).not.toContain(plan.headline);
          expect(markup, where).not.toMatch(/undefined|NaN|null/);
          if (model.kind === 'refused') {
            expect(['after_dark', 'too_late', 'no_route'], where).toContain(plan.status);
            expect(markup, where).toContain(RESCUE);
            expect(markup, where).toContain('+33 4 79 07 85 66');
            if (plan.status === 'after_dark') expect(markup, where).toContain(EMERGENCY);
            expect(markup, where).not.toContain('no-underline');
            expect(markup.match(/<a /g)!.length, where).toBe(markup.match(/underline decoration-2/g)!.length);
            expect(map, where).toEqual({ active: 0, walks: 0, lit: 0 });
          } else {
            expect(markup, where).not.toContain('tel:');
            expect(map.lit === 0 || model.kind === 'arrived', where).toBe(true);
          }
        }
    for (const status of ['home', 'on_time', 'navette', 'too_late', 'after_dark']) expect(seen, status).toContain(status);
  }, 30_000);

  it('refuse together, with the number, when no setting leads home', () => {
    const closedEdgeIds = graph.edges.filter((e) => e.kind !== 'walk').map((e) => e.id);
    const model = buildRoute({ graph, from: SUMMIT, goal: HOME, options: { ...blue, closedEdgeIds }, departAt: at('11:00') });
    expect(model.copy.lines[0]).toBe('没有蓝道以内的路回 UCPA。');
    const markup = strip(model);
    for (const text of [RESCUE, '改水平']) expect(markup).toContain(text);
    expect(paint(model, SUMMIT, { ...blue, closedEdgeIds }, at('11:00'))).toEqual({ active: 0, walks: 0, lit: 0 });
  });

  it('draw every way that is described, and none that is not', () => {
    for (const maxGrade of ['blue', 'red', 'black'] as const)
      for (const from of HUBS)
        for (const goal of HUBS.filter((h) => h !== HOME))
          for (const now of [at('10:00'), at('16:10')]) {
            const o = { maxGrade };
            const model = buildRoute({ graph, from, goal, options: o, departAt: now });
            const { active, walks, lit } = paint(model, from, o, now);
            const where = `${maxGrade} ${from} ${goal} ${now} ${model.key}`;
            if (model.kind === 'steps') expect(active + walks > 0 || model.steps.some((s) => s.kind === 'navette'), where).toBe(true);
            else expect(active, where).toBe(0);
            if (model.kind === 'refused') expect(lit, where).toBe(0);
          }
  }, 30_000);

  it('refuse a run that would end in the dark, although every lift on it still runs', () => {
    const route = findRoute(graph, 'arc-1950', 'arc-1800-mille8', { ...blue, departAtMinutes: at('15:30') });
    expect(route.ok && at('15:30') + route.minutesRange[1] > at('16:20')).toBe(true);
    const model = buildRoute({ graph, from: 'arc-1950', goal: 'arc-1800-mille8', options: blue, departAt: at('15:30') });
    expect(model.kind).toBe('refused');
    expect(strip(model)).toContain('不给滑行路线');
  });

  it('go quiet at 16:20, also when nothing was asked', () => {
    expect(paint(null, HOME, blue, at('16:19')).lit).toBeGreaterThan(20);
    for (const now of ['16:20', '16:50', '23:00']) expect(paint(null, HOME, blue, at(now)).lit, now).toBe(0);
  });
});

describe('one step', () => {
  const steps = (from: string, goal: string) => buildRoute({ graph, from, goal, options: blue, departAt: at('10:00') });

  it('never sends anyone after a sign that leads to where nothing comes back', () => {
    for (const goal of HUBS) {
      const model = steps('n150558623', goal);
      for (const i of model.steps.keys()) expect(strip(model, i).replace(/勿入[^。]*。/g, ''), `${goal} ${i}`).not.toContain('Bois de Saule');
    }
    expect(strip(steps('n150558623', 'arc-1800-mille8'))).toMatch(/1 \/ \d · 滑 109 m[\s\S]*Cachette 下站/);
    expect(stepWords(graph, steps('n150558623', 'arc-1800-mille8').steps, 1, clusters).next).toBe('然后 跟蓝牌 Belvédère');
  });

  it('shows the first fork and the next sign together, and says in words that there are more forks', () => {
    const model = steps('arc-2000-bowl', HOME);
    const i = model.steps.findIndex((s) => s.junctions.filter((j) => j.reason === 'over_limit').length > 1);
    const { forks, next } = stepWords(graph, model.steps, i, clusters);
    expect(forks.length).toBeGreaterThan(1);
    for (const fork of forks) expect(fork).toMatch(/^勿入/);
    const markup = strip(model, i);
    for (const words of [forks[0]!, '另一处岔口', next!]) expect(text(markup)).toContain(words);
    // One counter on the screen, and it counts steps.
    expect(text(markup).match(/\d+ \/ \d+/g)).toEqual([`${i + 1} / ${model.steps.length}`]);
    expect(text(markup)).not.toContain('下一步');
  });

  // Both start where a tap or a fix really puts people: at the end of the run above.
  it.each([['Lys', 'n619485326', 'arc-2000-bowl'], ['Premiers Virages', 'n10718953673', 'arc-1800-mille8']])('keeps the warning and the way out side by side on %s', (name, from, goal) => {
    const model = steps(from, goal);
    expect(model.steps[0]).toMatchObject({ kind: 'piste', name });
    const { leave, next } = stepWords(graph, model.steps, 0, clusters);
    expect(leave).toBe('后段回不来，按指示转出');
    expect(next).toMatch(/^然后 ./);
    const markup = strip(model);
    expect(text(markup)).toContain(name);
    for (const words of [leave!, next!]) expect(markup).toContain(`>${words}</p>`);
  });

  it('gives the name a line of its own, and the two buttons another', () => {
    const model = steps('arc-2000-bowl', HOME);
    const markup = strip(model, 1);
    const heading = /<h2[^>]*data-step-name[^>]*>([\s\S]*?)<\/h2>/.exec(markup)![1]!;
    expect(heading).not.toContain('<button');
    const row = markup.slice(markup.indexOf('data-step-row'));
    for (const words of ['上一段', '下一段']) expect(row).toContain(words);
    expect(markup.indexOf('data-step-row')).toBeGreaterThan(markup.indexOf('</h2>'));
  });

  it('offers 这里关了 in sight, only where there is a sign that can close', () => {
    const model = steps('arc-2000-bowl', HOME);
    const at = (canClose: boolean) => html(createElement(RouteStrip, {
      solid: false, graph, model, step: 0, clusters, origin: 'x', info: display.info, notice: null, canClose,
      onStep: nothing, onOrigin: nothing, onChangeSkill: nothing, onClosed: nothing, onNotice: nothing, onChoose: nothing,
    }));
    expect(text(at(true))).toContain('这里关了');
    expect(text(at(false))).not.toContain('这里关了');
  });

  it('prints an hour only with where it comes from, and the climb after the bus', () => {
    const bus = buildRoute({ graph, from: 'arc-1950', goal: HOME, options: blue, departAt: at('15:55') });
    expect(bus.steps.map((s) => s.kind)).toEqual(['navette', 'walk']);
    expect([stepWords(graph, bus.steps, 0, clusters).own, stepMeta(graph, bus.steps[0]!), stepWords(graph, bus.steps, 1, clusters).own]).toEqual(['到 Arc 1600 下车', '20–30 分钟一班，以站牌为准', '上坡 105 m，扛板走']);
    expect(strip(bus)).not.toMatch(/前动身|末班/);
    for (const goal of HUBS) for (const s of steps(HOME, goal).steps.filter((x) => x.kind === 'lift')) expect(stepMeta(graph, s)).toMatch(/^末班 \d\d:\d\d（常规时刻）$|^末班未核实$/);
  });

  it('has a start that a person or the phone has given', () => {
    const run = graph.edges.find((e) => e.kind === 'piste' && e.name === 'Arpette')!;
    expect(originOfEdge(graph, run.id)).toEqual({ id: run.to, label: 'Arpette', edgeId: run.id, gpsAtMs: null });
    expect(originOfEdge(graph, lift('Varet').id)).toMatchObject({ id: lift('Varet').to, edgeId: null });
    expect(originLine(originOfHub(hub('arc-2000-bowl')), true, clusters)).toBe('从 Arc 2000 出发');
    expect(originLine(originOfEdge(graph, run.id)!, false, clusters)).toBe('从 Arpette 附近出发');
    const trap = graph.edges.find((e) => clusters.has(e.id))!;
    expect([originLine(originOfEdge(graph, trap.id)!, false, clusters), countedFrom(originOfEdge(graph, trap.id)!, clusters)]).toEqual(['从所选位置出发', '从所选位置起算']);
    expect(originOfCandidate({ kind: 'piste', id: run.id, name: null, grade: 'blue', distanceM: 4, onCable: false, nodeId: run.to }, 7)).toEqual({ id: run.to, label: null, edgeId: run.id, gpsAtMs: 7 });
  });
});

describe('after dark', () => {
  const model = buildRoute({ graph, from: 'col-de-la-chal', goal: HOME, options: blue, departAt: at('20:00') });

  it('gives both numbers, dialable and underlined, and does not talk of setting off', () => {
    expect(model.kind).toBe('refused');
    const here = hereLine(originOfHub(hub('col-de-la-chal')), true, clusters);
    const markup = html(createElement(RouteStrip, {
      solid: false, graph, model, step: 0, clusters, origin: here, info: display.info, notice: null, canClose: false,
      onStep: nothing, onOrigin: nothing, onChangeSkill: nothing, onClosed: nothing, onNotice: nothing, onChoose: nothing,
    }));
    for (const words of [RESCUE, EMERGENCY, '雪道救援', '欧洲急救', '+33 4 79 07 85 66', '你在 Col de la Chal']) expect(markup).toContain(words);
    expect(markup.match(/underline decoration-2/g)).toHaveLength(2);
    expect(markup).not.toMatch(/no-underline|出发/);
  });

  it('also when it is the way to another place that ends in the dark', () => {
    const late = buildRoute({ graph, from: 'arc-1950', goal: 'arc-1800-mille8', options: blue, departAt: at('15:30') });
    expect(late).toMatchObject({ kind: 'refused', copy: { showRescue: true, showEmergency: true } });
  });
});

describe('a start from the phone', () => {
  const fix = { gpsAtMs: 1_000_000 };

  it('lapses after five minutes, unless somebody is on the way that began there', () => {
    expect([stillThere(fix, fix.gpsAtMs + FIX_COUNTS_MS - 1, false), stillThere(fix, fix.gpsAtMs + FIX_COUNTS_MS, false)]).toEqual([true, false]);
    // A fix of 10:30 in Arc 2000 sets no hour at 15:10.
    expect(stillThere(fix, fix.gpsAtMs + 280 * 60_000, false)).toBe(false);
    expect(stillThere(fix, fix.gpsAtMs + 280 * 60_000, true)).toBe(true);
    expect(stillThere(originOfHub(hub('arc-1950')), Number.MAX_SAFE_INTEGER, false)).toBe(true);
  });

  it('is asked for with the places in the picture first, all of them, without the destination', () => {
    const frame = createFrame(JSON.parse(readFileSync(new URL('../public/terrain-v2/terrain-meta.json', import.meta.url), 'utf8')) as TerrainMeta);
    for (const viewpoint of VIEWPOINTS) {
      const near = hubsNear(graph.hubs, frame, viewpoint, HOME).map((h) => h.id);
      expect([...near].sort()).toEqual(HUBS.filter((h) => h !== HOME).sort());
    }
    expect(hubsNear(graph.hubs, frame, 'front-core', 'arc-2000-bowl').slice(0, 2).map((h) => h.id)).toEqual([HOME, 'arc-1600-front']);
    expect(hubsNear(graph.hubs, frame, 'front-peisey', HOME)[0]!.id).toBe('plan-peisey');
    expect(hubsNear(graph.hubs, frame, 'back-bowl', HOME).slice(0, 2).map((h) => h.id).sort()).toEqual(['arc-1950', 'arc-2000-bowl']);
    const markup = html(createElement(AskStrip, { solid: false, trouble: null, accuracyM: null, candidates: [], hubs: hubsNear(graph.hubs, null, 'front-core', HOME), onCandidate: nothing, onHub: nothing, onLocate: nothing }));
    expect(markup).toContain('flex-wrap');
    expect(markup).not.toMatch(/overflow-x|-mx-/);
    expect(markup).not.toContain('UCPA 1600');
  });
});

describe('a tap on a line', () => {
  const context = (o: RouteOptions, closedAtByEdge: Record<string, string> = {}): LineContext => ({
    graph, options: o, from: HOME, pistes: classifyPistes(graph, HOME, o), lifts: classifyLifts(graph, HOME, o), closedAtByEdge,
  });
  const run = (name: string, grade: string) => graph.edges.find((e) => e.kind === 'piste' && e.name === name && e.grade === grade)!.id;
  const note = (id: string, o = blue) => lineNote(id, null, context(o));

  it('says why, and offers a change only where one would help', () => {
    expect(note(run('Arolles', 'red'))).toEqual({ text: '红道 Arolles · 超出当前设置', action: '改' });
    expect(note(run('Bois de Saule', 'blue'))).toEqual({ text: 'Bois de Saule · 滑下去回不来', action: null });
    expect(note(run('Belvédère', 'blue'))).toEqual({ text: '蓝道 Belvédère', action: '这里关了' });
    const natur = graph.edges.find((e) => e.grade === 'natur' && e.kind === 'piste')!;
    expect(note(natur.id, { maxGrade: 'black' })).toMatchObject({ action: '改' });
    expect(note(natur.id, { maxGrade: 'black' }).text).toContain('不压雪道');
  });

  it('never talks anyone up the summit lift', () => {
    for (const maxGrade of ['blue', 'red'] as const) expect(note(lift('Aiguille Rouge').id, { maxGrade })).toEqual({ text: 'Aiguille Rouge 缆车 · 下行时刻未核实', action: null });
  });

  it('remembers what was closed, and when', () => {
    const closedEdgeIds = closureIdsForEdge(graph, run('Belvédère', 'blue'));
    const closedAt = Object.fromEntries(closedEdgeIds.map((id) => [id, '14:20']));
    expect(lineNote(closedEdgeIds[0]!, null, context({ ...blue, closedEdgeIds }, closedAt))).toEqual({ text: 'Belvédère · 14:20 标记关闭', action: '撤销' });
  });

  it('has words for every line on the map', () => {
    for (const o of [blue, { maxGrade: 'black' as const, includeNatur: true }]) {
      const c = context(o);
      for (const line of [...display.pistes.filter((p) => byId.has(p.id)), ...display.lifts]) expect(lineNote(line.id, line.name, c).text, line.id).not.toMatch(/undefined|null|^ | {2}/);
    }
  }, 20_000);
});

describe('the ticket', () => {
  const setup: MeetupSetup = { squadA: { maxGrade: 'black', equipment: 'ski', avoidDragLifts: false }, squadB: { maxGrade: 'blue', equipment: 'ski', avoidDragLifts: true }, startA: HOME, startB: HOME };
  const [plan] = meetupPlans(graph, setup, [], at('10:00'));
  const issue = (simulated: boolean) => issueTicket(graph, plan!, { gradeA: 'black', gradeB: 'blue' }, simulated, 'https://example.org/');
  const render = (simulated: boolean) => html(createElement(MeetupTicket, { ticket: issue(simulated), wechat: false, onClose: nothing }));

  it('is marked on demo time, on the picture too, and carries no link', () => {
    expect(render(true)).toMatch(/font-bold">演示</);
    expect(ticketRows(issue(true))[0]).toMatchObject({ text: '演示', bold: true });
    expect(issue(true).message).toBeNull();
    for (const text of ['#m=', 'https://', '复制文字']) expect(render(true)).not.toContain(text);
  });

  it('says it all for real, in words, on the picture and in the link', () => {
    const ticket = issue(false);
    const markup = render(false);
    expect(markup).not.toContain('演示');
    expect(ticketRows(ticket).map((r) => r.text)).not.toContain('演示');
    for (const text of [ticket.place, ticket.meetSpot, ticket.meetAt, ticket.waitUntil, ticket.fallback, ticket.mover, ticket.code, '发送图片', '复制文字', '关闭']) expect(markup).toContain(text);
    for (const text of [ticket.place, ticket.meetAt, ticket.waitUntil, ticket.fallback]) expect(ticketRows(ticket).map((r) => r.text)).toContain(text);
    expect(ticket.message).toContain(`https://example.org/#m=`);
    expect(ticket.waitUntil).toMatch(/^等到 \d\d:\d\d$/);
  });

  it('never claims in WeChat what WeChat does not do', () => {
    const inside = html(createElement(MeetupTicket, { ticket: issue(false), wechat: true, onClose: nothing }));
    expect(inside).not.toMatch(/发送图片|图片已保存/);
    expect(inside).toContain('截屏发给对方。');
    expect(HOLD_THE_PICTURE).toBe('微信内请长按图片转发，或直接截屏。');
    expect(render(false)).toMatch(/disabled:opacity-50[^>]*disabled=""/);
  });

  it('sets a long name smaller on the picture and breaks a long line, and squeezes neither', () => {
    // As wide as B612 and a Chinese font would be, near enough: 0.62 and 1 of the size.
    const width = (font: string, words: string) => {
      const size = Number(/(\d+)px/.exec(font)![1]);
      return [...words].reduce((sum, c) => sum + size * (/[\u3000-\u9fff\uff00-\uffef]/.test(c) ? 1 : 0.62), 0);
    };
    const view = { ...issue(false), place: 'Col de la Chal', meetSpot: 'Vanoise Express 站门口，左手边第二个售票窗口的正对面', fallback: '没等到，去 Vanoise Express 站门口，左手边第二个窗口' };
    const rows = layoutRows(ticketRows(view), width);
    expect(rows.find((r) => r.text === 'Col de la Chal')).toMatchObject({ size: 28, leading: 32 });
    expect(layoutRows(ticketRows({ ...view, place: 'Arc 1950' }), width).find((r) => r.text === 'Arc 1950')).toMatchObject({ size: 40 });
    for (const r of rows) expect(width(`${r.size}px`, r.text), r.text).toBeLessThanOrEqual(326);
    const spot = rows.slice(1, rows.findIndex((r) => r.text === view.meetAt)).map((r) => r.text);
    expect(spot.length).toBeGreaterThan(1);
    expect(spot.join('').replaceAll(' ', '')).toBe(view.meetSpot.replaceAll(' ', ''));
    expect(rows.filter((r) => r.rule)).toHaveLength(1);
    expect(readFileSync(new URL('../src/v2/ticketImage.ts', import.meta.url), 'utf8')).toMatch(/fillText\(r\.text, EDGE, y \+ r\.leading \/ 2\)/);
  });

  const agreed: SharedMeetup = { date: DAY, hubId: 'arc-1950', meetAtMinutes: at('12:15'), waitMinutes: 15, fallbackHubId: HOME, mover: 'A', gradeA: 'black', gradeB: 'blue' };
  const arrive = (today: string, now: string, junk = '') => {
    const read = decodeMeetupPlan(encodeMeetupPlan(agreed).hash + junk, graph, today);
    if (!read.ok) throw new Error(read.error);
    const view = arrivalOf(graph, read, today, at(now));
    return { view, markup: html(createElement(ArrivalStrip, { solid: false, view, wechat: false, onGo: nothing, onClose: nothing })) };
  };

  it('arrives through WeChat with the hour to wait until and the way there', () => {
    const { markup } = arrive(DAY, '10:00', '&from=singlemessage&isappinstalled=0');
    for (const text of ['12:15', 'Arc 1950 · Marmottes 吊椅下站旁', '等到 12:30', '没等到，去 UCPA 正门口', '蓝道组不动，黑道组过来', '导航去汇合点', '记下了 · 关闭']) expect(markup).toContain(text);
    expect(solids(markup)).toBe(0);
  });

  it('leads nowhere on another day, and to the other place once the wait is over', () => {
    const late = arrive('2026-12-29', '10:00');
    expect(late.markup).toContain('12 月 28 日的约定，已过期。');
    expect(late.markup.indexOf('已过期')).toBeLessThan(late.markup.indexOf('12:15'));
    expect(late.markup).not.toContain('导航');
    expect(arrive('2026-12-27', '10:00').view).toMatchObject({ otherDay: '12 月 28 日', goTo: null });
    expect(arrive(DAY, '12:30').view.goTo?.hubId).toBe('arc-1950');
    expect(arrive(DAY, '12:31').view).toMatchObject({ lines: ['已过 12:30。去 UCPA 正门口。'], goTo: { hubId: HOME } });
  });
});

describe('the arrow keys', () => {
  it('follow the camera graph, and every way there is a way back', () => {
    for (const id of VIEWPOINTS)
      for (const to of Object.values(NEIGHBOURS[id])) {
        expect(hops(id, to), `${id} ${to}`).toEqual([id, to]);
        expect(Object.values(NEIGHBOURS[to]).length).toBeGreaterThan(0);
      }
    const seen = new Set<string>(['front-core']);
    for (const id of seen) for (const to of Object.values(NEIGHBOURS[id as 'front-core'])) seen.add(to);
    expect([...seen].sort()).toEqual([...VIEWPOINTS].sort());
  });
});
