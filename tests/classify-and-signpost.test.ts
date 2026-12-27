/**
 * What the map may light up, what the signs may say, and the rescue page that has to work
 * when nothing else does. Run names appear in here as fixtures only; `src/` must not contain any.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  briefly,
  closingLabel,
  formatStepHeader,
  formatStepSignpost,
  hereSignpost,
  isBorrowedStep,
  forkSignposts,
  leaveWarning,
  originSignpost,
  RETURN_COPY,
  returnSignpost,
  sanitizeStepDisplayName,
  stepClosingLabel,
} from '../src/copy/signpost';
import type { ReturnContext } from '../src/copy/signpost';
import { classifyLifts, classifyPistes, isUnverifiedDownloadRoute, trapClusterEdgeIds } from '../src/engine/classify';
import { closureIdsForEdge } from '../src/engine/closures';
import {
  AMBIGUITY_M,
  computeNoReturnEdgeIds,
  computeReturnToUCPA,
  findRoute,
  reachableFrom,
  refusalUnder,
  startsInVillage,
} from '../src/engine/router';
import type { GpsMatchResult, JunctionAlert, ReturnPlan, RouteOptions, RouteStep, SkiEdge } from '../src/engine/types';
import { addClosedGroup, parseClosed, toggleClosedGroup } from '../src/hooks/useResortState';
import { parseFix } from '../src/state/lastFix';
import * as mountainClock from '../src/state/mountainClock';
import * as profile from '../src/state/profile';
import * as sosFormat from '../src/state/sosFormat';
import * as stepState from '../src/state/stepState';
import viteConfig from '../vite.config';
import { at, byId, display, GRADES, graph, HUBS, lift } from './helpers';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (path: string) => readFileSync(ROOT + path, 'utf8');
const HOME = 'ucpa-1600';
const blue: RouteOptions = { maxGrade: 'blue', avoidDragLifts: true };
const SETTINGS: RouteOptions[] = GRADES.flatMap((maxGrade) => [true, false].map((avoidDragLifts) => ({ maxGrade, avoidDragLifts })));
const label = (o: RouteOptions) => `${o.maxGrade}, ${o.avoidDragLifts ? 'no drag lifts' : 'drag lifts'}`;
const run = (name: string) => graph.edges.filter((e) => e.kind === 'piste' && e.name === name);

/* ------------------------------------------------------------------ */

describe('state without a screen', () => {
  it('imports no component from the hook, the state, the engine, the copy or the rescue page', () => {
    const files = ['state', 'engine', 'hooks', 'copy', 'sos'].flatMap((dir) =>
      readdirSync(`${ROOT}src/${dir}`, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => `src/${dir}/${f}`),
    );
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) expect(read(file), file).not.toMatch(/['"](?:@\/|(?:\.\.?\/)+)components\//);
  });

  it('has one home for each of these, and no second copy anywhere in src', () => {
    const owners: [string, Record<string, unknown>, string[]][] = [
      ['src/state/profile.ts', profile, ['DEFAULT_PROFILE', 'CEILING_LABEL', 'EQUIPMENT_LABEL']],
      ['src/state/mountainClock.ts', mountainClock, ['parisToday', 'formatEle', 'formatClock']],
      ['src/state/stepState.ts', stepState, ['closureIdsFor']],
      ['src/state/sosFormat.ts', sosFormat, ['telHref', 'nationalPhone', 'fixAge', 'describeNearby', 'frenchCards', 'locationMessage']],
    ];
    const files = readdirSync(`${ROOT}src`, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => `src/${f}`);
    const sources = files.map((file) => [file, read(file)] as const);
    for (const [owner, module, names] of owners)
      for (const name of names) {
        expect(module[name], name).toBeDefined();
        const defined = sources.filter(([, text]) => new RegExp(`(?:function|const|let)\\s+${name}\\b`).test(text)).map(([file]) => file);
        expect(defined, name).toEqual([owner]);
      }
  });

  it('keeps the threshold for naming a place in step with the router', () => {
    const match: GpsMatchResult = {
      status: 'matched', message: '', candidates: [{ kind: 'piste', id: 'x', name: 'X', grade: 'blue', distanceM: 1, onCable: false, nodeId: 'n' }],
    };
    const certain = (accuracyM: number) => sosFormat.describeNearby(match, { lat: 45, lon: 6, accuracyM })?.certain;
    expect([certain(AMBIGUITY_M), certain(AMBIGUITY_M + 1)]).toEqual([true, false]);
  });
});

describe('这里关了', () => {
  const DAY = '2026-12-28';
  const none = parseClosed(null);
  const ids = closureIdsForEdge(graph, run('Belvédère')[0]!.id);

  it('stays closed however often a glove taps', () => {
    const once = addClosedGroup(none, ids, DAY, '14:20');
    let state = once;
    for (const time of ['14:20', '14:20', '14:21', '14:35']) state = addClosedGroup(state, ids, DAY, time);
    expect(state).toBe(once);
    expect([...once.ids].sort()).toEqual([...ids].sort());
    expect(toggleClosedGroup(once, ids, DAY, '14:40').ids).toEqual([]);
  });

  it('completes a half-closed run, keeps earlier times, and starts afresh the next day', () => {
    const half = toggleClosedGroup(none, ['a'], DAY, '09:12');
    const whole = addClosedGroup(half, ['a', 'b', 'b'], DAY, '10:30');
    expect(whole).toEqual({ date: DAY, ids: ['a', 'b'], markedAt: { a: '09:12', b: '10:30' } });
    expect(addClosedGroup(whole, ['c'], '2026-12-29', '08:55')).toEqual({ date: '2026-12-29', ids: ['c'], markedAt: { c: '08:55' } });
    expect(addClosedGroup(whole, [], DAY, '11:00')).toBe(whole);
  });

  it('counts one direction of a lift for both', () => {
    const up = addClosedGroup(none, ['l1'], DAY, '09:12');
    expect(addClosedGroup(up, ['l1', 'l1~down'], DAY, '10:00')).toBe(up);
  });
});

/* ------------------------------------------------------------------ */

describe('classifyPistes', () => {
  it('never lights any piece of Bois de Saule, the 9 m throat included', () => {
    const pieces = run('Bois de Saule');
    expect(pieces).toHaveLength(7);
    for (const o of SETTINGS) {
      const classes = classifyPistes(graph, HOME, o);
      for (const e of pieces) expect(classes.get(e.id), `${label(o)} ${e.id}`).not.toBe('safe');
      if (o.maxGrade !== 'green') expect(classes.get('p227634404.1'), label(o)).toBe('trap');
    }
  });

  it('never lights any piece of Tommelet while drag lifts are avoided', () => {
    const classes = classifyPistes(graph, HOME, blue);
    expect(run('Tommelet').length).toBeGreaterThan(0);
    for (const e of run('Tommelet')) expect(classes.get(e.id), e.id).not.toBe('safe');
  });

  it('adds exactly 7 reachable pieces, 226 m, to what the engine calls a trap on blue', () => {
    const engine = computeNoReturnEdgeIds(graph, blue);
    const reach = reachableFrom(graph, HOME, { ...blue, allowNavetteFallback: true, allowPedestrianDownload: true });
    const added = [...classifyPistes(graph, HOME, blue)]
      .filter(([id, c]) => c === 'trap' && !engine.has(id) && reach.has(byId.get(id)!.from))
      .map(([id]) => byId.get(id)!);
    expect(added).toHaveLength(7);
    expect(added.reduce((sum, e) => sum + e.lengthM, 0)).toBe(226);
  });

  it.each(SETTINGS.map((o) => [label(o), o] as const))('obeys the router and gravity: %s', (_, o) => {
    const classes = classifyPistes(graph, HOME, o);
    const refused = refusalUnder(o);
    const engine = computeNoReturnEdgeIds(graph, o);
    const aids = { ...o, allowNavetteFallback: true, allowPedestrianDownload: true };
    const getsHome = reachableFrom(graph, HOME, aids, 'backward');
    const ele = new Map(graph.nodes.map((n) => [n.id, n.ele]));
    const onward = new Map<string, SkiEdge[]>();
    for (const e of graph.edges) if (refused(e) === null) onward.set(e.from, [...(onward.get(e.from) ?? []), e]);
    const isExit = (e: SkiEdge) => e.kind !== 'piste' && e.connection !== 'derived-snap';
    // 04, 5.7 no. 4: neighbouring runs are often joined by a guessed walk. It counts only where nobody has to climb.
    const isFlatSnap = (e: SkiEdge) => e.kind === 'walk' && e.connection === 'derived-snap' && -e.dropM < 6 && getsHome.has(e.to);

    expect(classes.size).toBe(graph.edges.filter((e) => e.kind === 'piste').length);
    let safe = 0;
    for (const [id, c] of classes) {
      const e = byId.get(id)!;
      if (refused(e) !== null) expect(c, id).toBe('over_limit');
      if (engine.has(id)) expect(c, id).toBe('trap');
      if (c !== 'safe') continue;
      safe++;
      // The strict form, wherever skis can run on: never only traps ahead and nothing real to stop for.
      const next = onward.get(e.to) ?? [];
      const slides = next.filter((n) => n.kind === 'piste');
      if (slides.length > 0 && !next.some(isExit)) expect(slides.some((n) => classes.get(n.id) !== 'trap'), id).toBe(true);
      // And all the way down, on lit runs only.
      const below = new Set([e.to]);
      let out = false;
      for (const node of below) {
        const here = onward.get(node) ?? [];
        out ||= here.some((n) => isExit(n) || isFlatSnap(n));
        for (const n of here) if (n.kind === 'piste' && classes.get(n.id) === 'safe') below.add(n.to);
      }
      const loss = ele.get(e.from)! - Math.min(...[...below].map((n) => ele.get(n)!));
      expect(out || loss < 25, `${id} ${e.name} runs into a dead end`).toBe(true);
    }
    expect(safe).toBeGreaterThan(0);
  });

  it('greys a closed run, both on the map and as the way to others', () => {
    const closedEdgeIds = closureIdsForEdge(graph, run('Belvédère')[0]!.id);
    const classes = classifyPistes(graph, HOME, { ...blue, closedEdgeIds });
    for (const id of closedEdgeIds) expect(classes.get(id)).toBe('closed');
  });

  it('lights nothing from a place it does not know', () => {
    expect([...classifyPistes(graph, 'nowhere', blue).values()]).not.toContain('safe');
    expect([...classifyLifts(graph, 'nowhere', blue).values()]).not.toContain('safe');
  });
});

describe('classifyLifts', () => {
  const on = (o: RouteOptions, name: string) => classifyLifts(graph, HOME, o).get(lift(name).id);

  it('fades lifts on blue whose top has no verified way home, and keeps the others', () => {
    for (const name of ['Aiguille Rouge', 'Grand Col', 'Lanchettes']) expect(on(blue, name), name).toBe('unreachable');
    for (const name of ['Varet', 'Cachette', 'Vagère', 'Arpette']) expect(on(blue, name), name).toBe('safe');
    expect(on({ maxGrade: 'red' }, 'Aiguille Rouge')).toBe('unreachable');
    expect(on({ maxGrade: 'black' }, 'Aiguille Rouge')).toBe('safe');
  });

  it('tells closed and avoided lifts apart, and has no entry for the ride down', () => {
    const classes = classifyLifts(graph, HOME, { ...blue, closedEdgeIds: [`${lift('Varet').id}~down`] });
    expect(classes.get(lift('Varet').id)).toBe('closed');
    for (const e of graph.edges.filter((x) => x.kind === 'lift')) {
      expect(classes.has(e.id), e.id).toBe(!e.isDownload);
      if (e.liftType === 'drag_lift') expect(classes.get(e.id), e.id).toBe('over_limit');
    }
  });
});

describe('the skier\'s own settings', () => {
  it('count for the way home: a closed run or an avoided drag lift can take it away', () => {
    const summit = lift('Aiguille Rouge').id;
    const closedEdgeIds = graph.edges.filter((e) => e.kind === 'piste' && e.grade === 'black').map((e) => e.id);
    const open: RouteOptions = { maxGrade: 'black' };
    const shut: RouteOptions = { ...open, closedEdgeIds };
    expect(classifyLifts(graph, HOME, open).get(summit)).toBe('safe');
    expect(classifyLifts(graph, HOME, shut).get(summit)).toBe('unreachable');
    const up = findRoute(graph, HOME, 'aiguille-rouge-summit', shut);
    expect(up.ok).toBe(true);
    // The same way up, judged by what is open today.
    expect([open, shut].map((o) => isUnverifiedDownloadRoute(graph, up, o))).toEqual([false, true]);
    // Out of Villaroger on blue, the way on needs a drag lift.
    for (const name of ['Villaroger', 'Droset'])
      expect([true, false].map((avoidDragLifts) => classifyLifts(graph, HOME, { maxGrade: 'blue', avoidDragLifts }).get(lift(name).id)), name).toEqual(['unreachable', 'safe']);
    // @ts-expect-error The options are required: leaving them out must not compile.
    expect(() => isUnverifiedDownloadRoute(graph, up)).toBeTypeOf('function');
  });
});

describe('isUnverifiedDownloadRoute', () => {
  const to = (hub: string, o: RouteOptions) => findRoute(graph, HOME, hub, o);

  it('holds back a summit that can only be left by a ride nobody has verified', () => {
    for (const maxGrade of ['blue', 'red'] as const) {
      const route = to('aiguille-rouge-summit', { maxGrade });
      expect(route.ok && !route.usesDownload).toBe(true);
      expect(isUnverifiedDownloadRoute(graph, route, { maxGrade })).toBe(true);
    }
    expect(isUnverifiedDownloadRoute(graph, to('aiguille-rouge-summit', { maxGrade: 'black' }), { maxGrade: 'black' })).toBe(false);
  });

  it('lets every other place through, and catches the ride itself', () => {
    for (const hub of HUBS.filter((h) => h !== HOME && h !== 'aiguille-rouge-summit')) {
      const route = to(hub, blue);
      expect(isUnverifiedDownloadRoute(graph, route, blue), hub).toBe(false);
    }
    const down = findRoute(graph, 'aiguille-rouge-summit', HOME, { ...blue, allowPedestrianDownload: true });
    expect(down.usesDownload).toBe(true);
    expect(isUnverifiedDownloadRoute(graph, down, blue)).toBe(true);
  });

  it('opens by itself once the data is verified', () => {
    const verified = { ...graph, edges: graph.edges.map((e) => (e.isDownload ? { ...e, closesAtVerified: true } : e)) };
    expect(isUnverifiedDownloadRoute(verified, findRoute(verified, HOME, 'aiguille-rouge-summit', blue), blue)).toBe(false);
    expect(classifyLifts(verified, HOME, blue).get(lift('Aiguille Rouge').id)).toBe('safe');
  });
});

/* ------------------------------------------------------------------ */

const BUTLER = /我们|没关系|放心|别怕|轻松|从容|[!！…吧哦呢啦]|\.\.\.|\p{Extended_Pictographic}/u;

describe('signs for a step', () => {
  const traps = trapClusterEdgeIds(graph, blue);
  const say = (steps: RouteStep[], i: number, ids = traps) => formatStepSignpost(graph, steps[i]!, steps[i + 1], ids);

  it('sends people from the Mont-Blanc station to the next lift, not after a trap sign', () => {
    const { steps } = findRoute(graph, 'n150558623', 'arc-1800-mille8', blue);
    expect(steps[0]).toMatchObject({ kind: 'piste', name: 'Bois de Saule' });
    expect(say(steps, 0)).toBe('滑向 Cachette 下站');
    expect(sanitizeStepDisplayName(graph, steps[0]!, steps[1], traps)).toBe('Cachette 下站');
    expect(say(steps, 0, new Set())).toBe('跟蓝牌 Bois de Saule');
    expect([say(steps, 1), say(steps, 2)]).toEqual(['坐吊椅 Cachette', '跟蓝牌 Belvédère']);
    expect(formatStepSignpost(graph, steps[0]!, null, traps)).toBe('沿雪滩衔接段前行');
  });

  it('gives a run as a run and a bus stop as a bus stop, never a trap for a trap', () => {
    const { steps } = findRoute(graph, 'n150558623', 'arc-1800-mille8', blue);
    const [borrowed, , next] = steps as [RouteStep, RouteStep, RouteStep];
    expect(formatStepSignpost(graph, borrowed, next, traps)).toBe('滑向 Belvédère');
    expect(formatStepSignpost(graph, borrowed, borrowed, traps)).toBe('沿雪滩衔接段前行');
    expect(formatStepSignpost(graph, borrowed, { ...next, kind: 'navette', name: 'Navette', fromName: 'Arc 1950' }, traps)).toBe('滑向 Arc 1950 班车站');
  });

  it('heads a borrowed connector with its length, and never with a sign to follow', () => {
    const { steps } = findRoute(graph, 'n150558623', 'arc-1800-mille8', blue);
    expect(steps.map((s) => isBorrowedStep(s, traps))).toEqual([true, false, false, false, false]);
    expect(steps.slice(0, 3).map((s, i) => formatStepHeader(i, steps.length, s, traps))).toEqual(['1 / 5 · 滑 109 m', '2 / 5 · 坐吊椅', '3 / 5 · 跟蓝牌']);
    const [borrowed, ride, run3] = steps as [RouteStep, RouteStep, RouteStep];
    const head = (s: RouteStep) => formatStepHeader(0, 1, s, traps);
    // 120 m is the first length that keeps its name.
    expect([119.9, 120].map((lengthM) => isBorrowedStep({ ...borrowed, lengthM }, traps))).toEqual([true, false]);
    expect([119.9, 120].map((lengthM) => leaveWarning({ ...borrowed, lengthM }, traps) !== null)).toEqual([false, true]);
    expect(head({ ...run3, name: null, lengthM: 340.4 })).toBe('1 / 1 · 滑 340 m');
    expect(head({ ...run3, grade: 'natur' })).toBe('1 / 1 · 未压雪道');
    expect(head({ ...ride, isDownload: true, liftType: 'cable_car' })).toBe('1 / 1 · 坐大缆车下行');
    expect([head({ ...run3, kind: 'navette' }), head({ ...run3, kind: 'walk' })]).toEqual(['1 / 1 · 坐 Navette', '1 / 1 · 步行']);
  });

  // Runs that are mostly trap but longer than a connector: they keep their name and carry a warning.
  const KNOWN_LONG: Record<string, string[]> = { blue: ['Lys', 'Premiers Virages'], red: [], black: [] };
  it.each([
    ['blue', HUBS],
    ['red', HUBS.slice(0, 3)],
    ['black', HUBS.slice(0, 3)],
  ] as const)('never names a trap as a direction, from every node of the graph: %s', (maxGrade, hubs) => {
    const o: RouteOptions = { maxGrade };
    const ids = trapClusterEdgeIds(graph, o);
    const trapNames = new Set([...ids].map((id) => byId.get(id)!.name!));
    expect(trapNames).toContain('Bois de Saule');
    const long = new Set<string>();
    let rewritten = 0;
    let routes = 0;
    for (const to of hubs) {
      // A place without a way there gets no steps, only a slow explanation. The sweeps prove that both agree.
      const starts = reachableFrom(graph, to, o, 'backward');
      for (const { id: from } of graph.nodes) {
        if (!starts.has(from)) continue;
        const { steps, ok } = findRoute(graph, from, to, o);
        expect(ok).toBe(true);
        if (steps.length > 0) routes++;
        for (const [i, step] of steps.entries()) {
          const line = say(steps, i, ids);
          const big = sanitizeStepDisplayName(graph, step, steps[i + 1], ids);
          if (`${line}${big}`.includes('Bois de Saule')) throw new Error(`${from} -> ${to}: ${line}`);
          if (step.kind !== 'piste' || !step.edgeIds.some((id) => ids.has(id))) continue;
          if (step.lengthM >= 120) {
            if (step.name !== null && trapNames.has(step.name)) long.add(step.name);
            if (!line.endsWith('，后段回不来，按指示转出')) throw new Error(`${from} -> ${to}: ${line}`);
            continue;
          }
          rewritten++;
          if (!/^\d+ \/ \d+ · 滑 \d+ m$/.test(formatStepHeader(i, steps.length, step, ids))) throw new Error(`${from} -> ${to}: header`);
          if (!/^滑向 .|^沿雪滩衔接段前行$/.test(line) || [...trapNames].some((n) => big.includes(n))) throw new Error(`${from} -> ${to}: ${line}`);
        }
      }
    }
    expect(routes).toBeGreaterThan(500);
    expect([...long].sort()).toEqual(KNOWN_LONG[maxGrade]);
    if (maxGrade === 'blue') expect(rewritten).toBeGreaterThan(0);
  }, 60_000);

  it('names a trap only to warn, and not as a starting point', () => {
    const fork = (name: string | null, reason: JunctionAlert['reason'], grade: JunctionAlert['grade'] = 'red'): JunctionAlert => ({ atM: 0, name, grade, reason, text: '' });
    expect(forkSignposts([fork('X', 'no_return', 'blue')])).toEqual(['勿入 X，回不来。']);
    expect(forkSignposts([fork('X', 'over_limit')])).toEqual(['勿入红道 X。']);
    // Neighbours of one kind share a line; another kind between them keeps its place in the order of the forks.
    expect(forkSignposts([fork('A', 'over_limit'), fork('B', 'over_limit'), fork('A', 'over_limit'), fork('H', 'harder'), fork('C', 'over_limit')])).toEqual(['勿入红道 A、B、C。']);
    expect(forkSignposts([fork('A', 'over_limit'), fork('K', 'over_limit', 'black'), fork('B', 'over_limit')])).toEqual(['勿入红道 A。', '勿入黑道 K。', '勿入红道 B。']);
    expect(forkSignposts([fork('A', 'no_return'), fork('B', 'no_return', 'blue'), fork(null, 'no_return'), fork(null, 'over_limit'), fork(null, 'over_limit')])).toEqual(['勿入 A、B，回不来。', '勿入无名红道，回不来。', '勿入无名红道。']);
    expect(forkSignposts([fork('H', 'harder')])).toEqual([]);
    expect(originSignpost('Bois de Saule', 'p227634404.1', traps)).toBe('从所选位置出发');
    expect(originSignpost('Arpette', run('Arpette')[0]!.id, traps)).toBe('从 Arpette 附近出发');
  });

  it('prints a closing time only when it is verified, and never the 16:00 estimate', () => {
    for (const e of graph.edges.filter((x) => x.kind === 'lift')) {
      const text = closingLabel(e)!;
      if (e.isDownload) expect(text, e.id).toBe('下行时刻未核实');
      else expect(text, e.id).toBe(e.closesAtVerified ? `末班 ${e.closesAt}（常规时刻）` : '末班未核实');
    }
    expect(closingLabel(run('Belvédère')[0]!)).toBeNull();
    const { steps } = findRoute(graph, HOME, 'aiguille-rouge-summit', blue);
    expect(steps.filter((s) => s.kind === 'lift').map((s) => stepClosingLabel(graph, s))).toContain('末班 15:35（常规时刻）');
  });
});

describe('the way home in eight states', () => {
  const plan = (status: ReturnPlan['status'], more: Partial<ReturnPlan> = {}): ReturnPlan => ({
    phase: 'normal', status, headline: 'HEADLINE', primary: null, backup: null, backupKind: null, latestDepartureMinutes: null, noFreeNavette: false, notes: [], ...more,
  });
  const context = (more: Partial<ReturnContext> = {}): ReturnContext => ({ clockMinutes: at('12:00'), maxGrade: 'blue', inVillage: false, graph, ...more });
  const lines = (p: ReturnPlan, more: Partial<ReturnContext> = {}) => returnSignpost(p, context(more)).lines;

  it('has one wording per status', () => {
    expect(Object.keys(RETURN_COPY).sort()).toEqual(['after_dark', 'home', 'navette', 'no_route', 'on_time', 'tight', 'too_late', 'walk_home']);
    expect(lines(plan('home'))).toEqual(['到 UCPA 了。']);
    expect(lines(plan('on_time', { latestDepartureMinutes: at('15:10') }))).toEqual(['15:10 前动身。']);
    expect(lines(plan('on_time'))).toEqual(['可滑回 UCPA。']);
    expect(lines(plan('tight', { latestDepartureMinutes: at('15:10') }))).toEqual(['现在动身。15:10 是最晚。']);
    expect(lines(plan('too_late'), { inVillage: true })).toEqual(['缆车和班车都赶不上了。', '留在室内，叫出租车。']);
    expect(lines(plan('too_late'))).toEqual(['滑回去来不及了。', '找缆车工作人员。']);
    expect(lines(plan('no_route'))).toEqual(['没有蓝道以内的路回 UCPA。', '找缆车工作人员。']);
    expect(lines(plan('no_route', { noFreeNavette: true })).at(-1)).toBe('这里没有到 1600 的免费班车。');
  });

  it('says it is dark only when it is', () => {
    const dark = ['天黑了，不再给滑行路线。', '留在有人处，打雪道救援。'];
    const late = ['太晚了，不再给滑行路线。', '找缆车工作人员。'];
    const early = ['天黑前滑不到了，不给滑行路线。', '找缆车工作人员。'];
    for (const [time, expected] of [['15:30', early], ['16:19', early], ['16:20', late], ['16:49', late], ['16:50', dark], ['22:00', dark]] as const)
      expect(lines(plan('after_dark'), { clockMinutes: at(time) }), time).toEqual(expected);
  });

  it('gives 112 beside the piste patrol wherever nobody may be there to answer', () => {
    const calls = (p: ReturnPlan, more: Partial<ReturnContext> = {}) => {
      const { showRescue, showEmergency } = returnSignpost(p, context(more));
      return [showRescue, showEmergency];
    };
    for (const time of ['15:30', '16:20', '16:50', '20:00', '23:59']) expect(calls(plan('after_dark'), { clockMinutes: at(time) }), time).toEqual([true, true]);
    expect(calls(plan('after_dark', { noFreeNavette: true }), { clockMinutes: at('20:00') })).toEqual([true, true]);
    expect(calls(plan('too_late'))).toEqual([true, true]);
    expect(calls(plan('too_late'), { inVillage: true })).toEqual([true, false]);
    for (const status of ['home', 'on_time', 'tight', 'walk_home'] as const) expect(calls(plan(status)), status).toEqual([false, false]);
  });

  it('fits above a step in one short line, and says where someone is when nobody sets off', () => {
    expect(briefly(['现在动身。15:19 是最晚。'])).toBe('现在动身，15:19 最晚');
    expect(briefly(['到了以后，15:12 前往回走。'])).toBe('到了以后，15:12 前往回走');
    expect(briefly(['去 Arc 1950，坐 Navette。', '15:10 前动身。'])).toBe('去 Arc 1950，坐 Navette，15:10 前动身');
    expect(briefly([])).toBe('');
    const traps = trapClusterEdgeIds(graph, blue);
    expect([hereSignpost('Col de la Chal', true, null, traps), hereSignpost('Arpette', false, run('Arpette')[0]!.id, traps)]).toEqual(['你在 Col de la Chal', '你在 Arpette 附近']);
    expect([hereSignpost(null, false, null, traps), hereSignpost('Bois de Saule', false, 'p227634404.1', traps)]).toEqual(['你在所选位置', '你在所选位置']);
  });

  it('puts the lift before the bus, and leaves out a time nobody gave', () => {
    const bus = computeReturnToUCPA(graph, 'arc-1950', blue, at('15:55'));
    expect(bus).toMatchObject({ status: 'navette', latestDepartureMinutes: null });
    expect(lines(bus)).toEqual(['去 Arc 1950，坐 Navette。']);
    const ride: RouteStep = { ...bus.primary!.steps[0]!, kind: 'lift', name: 'X', isDownload: false };
    const first = plan('navette', { latestDepartureMinutes: at('15:10'), primary: { ...bus.primary!, steps: [ride, ...bus.primary!.steps] } });
    expect(lines(first)).toEqual(['先坐 X，再到 Arc 1950 坐 Navette。', '15:10 前动身。']);
    const bowl = computeReturnToUCPA(graph, 'arc-2000-bowl', blue, at('16:10'));
    if (bowl.status === 'navette' && bowl.primary!.steps.find((s) => s.kind === 'navette')!.fromName === 'Arc 2000')
      expect(lines(bowl)).toContain('站点位置未核实，先问人。');
  });

  it('shows the climb of the walk home', () => {
    const walk = computeReturnToUCPA(graph, 'arc-1600-front', { ...blue, transportOnly: true }, at('18:00'));
    expect(walk.status).toBe('walk_home');
    expect(lines(walk)).toEqual([`走回去，约 ${walk.primary!.totalMinutes} 分钟。`, '上坡 105 m。']);
  });

  it('stays plain and short for every place and hour, and never repeats the engine', () => {
    const seen = new Set<string>();
    for (const maxGrade of ['blue', 'red', 'black'] as const)
      for (const from of HUBS)
        for (const time of ['10:00', '14:50', '15:30', '15:55', '16:10', '16:30', '17:30', '21:00']) {
          const o = { maxGrade };
          const p = computeReturnToUCPA(graph, from, o, at(time));
          const copy = returnSignpost(p, { clockMinutes: at(time), maxGrade, inVillage: startsInVillage(graph, from, o), graph });
          const where = `${from} ${time} ${p.status}: ${copy.lines.join('')}`;
          seen.add(p.status);
          expect(copy.lines.length, where).toBeGreaterThan(0);
          expect(copy.lines.join(''), where).not.toMatch(BUTLER);
          expect(copy.lines.join(''), where).not.toMatch(/undefined|null|NaN|安全/);
          expect(copy.lines, where).not.toContain(p.headline);
          for (const line of copy.lines) expect(line.match(/\p{Script=Han}/gu)?.length ?? 0, line).toBeLessThanOrEqual(18);
          expect(copy.showRescue, where).toBe(p.primary === null && p.status !== 'home');
          expect(copy.offerChange, where).toBe(p.status === 'no_route');
        }
    for (const status of ['home', 'on_time', 'navette', 'too_late', 'after_dark']) expect(seen, status).toContain(status);
  });
});

describe('the sources themselves', () => {
  it('list no run or lift by name', () => {
    const names = [...new Set(graph.edges.filter((e) => e.kind !== 'navette').flatMap((e) => (e.name === null ? [] : [e.name])))];
    expect(names).toEqual(expect.arrayContaining(['Bois de Saule', 'Tommelet', 'Aiguille Rouge', 'Lys', 'KL']));
    for (const file of ['src/engine/classify.ts', 'src/copy/signpost.ts']) {
      const source = read(file);
      expect(names.filter((n) => new RegExp(`(?<![\\p{L}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'u').test(source)), file).toEqual([]);
    }
  });

  it('have no butler in signpost.ts', () => {
    const source = read('src/copy/signpost.ts');
    expect(source).not.toMatch(/我们|没关系|放心|别怕|轻松|从容|[！…吧哦呢啦]|\p{Extended_Pictographic}/u);
    // `!` and `...` are also code, so those two are looked for in the text only.
    const texts = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').match(/'[^'\n]*'|`[^`]*`/g) ?? [];
    const copy = texts.filter((t) => /\p{Script=Han}/u.test(t)).map((t) => t.replace(/\$\{[^}]*\}/g, ''));
    expect(copy.length).toBeGreaterThan(40);
    for (const text of copy) expect(text).not.toMatch(BUTLER);
    expect(source).not.toMatch(/\.headline/);
  });
});

/* ------------------------------------------------------------------ */

describe('sos.html', () => {
  const html = read('sos.html');
  const { info } = display;

  const built = (() => {
    const config = viteConfig({ command: 'build', mode: 'production', isPreview: false });
    if (config instanceof Promise) throw new Error('the config has become asynchronous');
    const plugins = (config.plugins ?? []).flat(9) as { name?: string; transformIndexHtml?: { handler: (html: string, ctx: { filename: string }) => string } }[];
    const plugin = plugins.find((p) => p?.name === 'inject-rescue-numbers')!;
    return { config, inject: (source: string, filename = `${ROOT}sos.html`) => plugin.transformIndexHtml!.handler(source, { filename }) };
  })();

  it('holds no number in the sources and real links after the build', () => {
    const files = ['sos.html', 'src/sos/main.tsx', 'src/sos/sos.css', 'src/state/sosFormat.ts', 'src/copy/signpost.ts'];
    for (const file of files) expect(read(file), file).not.toMatch(/79\D{0,8}07\D{0,8}85|\b112\b/);
    const page = built.inject(html);
    expect(page).not.toContain('%%');
    expect(page.split(`href="${sosFormat.telHref(info.pisteRescuePhone)}"`)).toHaveLength(2);
    expect(page.split(`href="${sosFormat.telHref(info.emergencyPhone)}"`)).toHaveLength(2);
    for (const text of ['<span>+33 4 79</span>', '<span>07 85 66</span>', '<span>112</span>', '离线运行，不会自动报警。拨号需要手机信号。']) expect(page).toContain(text);
    expect(() => built.inject('%%NOT_A_NUMBER%%')).toThrow(/NOT_A_NUMBER/);
    expect(built.inject('%%X%%', `${ROOT}index.html`)).toBe('%%X%%');
  });

  it('puts both numbers before every other link, and lets them be copied', () => {
    const links = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);
    expect(links.slice(0, 3)).toEqual(['tel:%%PISTE_RESCUE_TEL%%', 'tel:%%EMERGENCY_TEL%%', 'index.html']);
    const number = /^\.number \{([^}]*)\}/m.exec(read('src/sos/sos.css'))![1]!;
    expect(number).toMatch(/-webkit-user-select: text;\s*user-select: text;/);
  });

  it('says the same French as the app, without a script', () => {
    const page = built.inject(html).replaceAll('&nbsp;', '\u00a0');
    const cards = sosFormat.frenchCards(info);
    for (const [id, card] of Object.entries(cards)) {
      const article = new RegExp(`<article class="card" id="fr-${id}">([\\s\\S]*?)</article>`).exec(page)?.[1];
      expect(article, id).toBeDefined();
      expect(article).toContain(card.fr);
      expect(article).toContain(card.zh);
      expect(article!.includes('data-fix'), id).toBe(card.withLocation);
      expect(page).toContain(`href="#fr-${id}"`);
    }
    // Without a script nothing may be left that does not react.
    expect(html).not.toMatch(/<button|onclick/i);
  });

  it('pulls in no 3D, no app, no router and no graph, however indirectly', () => {
    const seen = new Set(['src/sos/main.tsx']);
    const packages = new Set<string>();
    for (const file of seen) {
      const source = read(file);
      for (const [, path] of source.matchAll(/^(?:import|export)\s(?!type\b)(?:[^;'"=]*?\sfrom\s)?['"]([^'"]+)['"]/gm)) {
        if (!path!.startsWith('@/') && !path!.startsWith('.')) {
          packages.add(path!);
          continue;
        }
        const base = path!.startsWith('@/') ? `src/${path!.slice(2)}` : fileURLToPath(new URL(path!, `file://${ROOT}${file}`)).slice(ROOT.length);
        const found = ['', '.ts', '.tsx'].map((end) => base + end).find((p) => /\.\w+$/.test(p) && existsSync(ROOT + p));
        if (found === undefined) throw new Error(`${file}: ${path}`);
        seen.add(found);
      }
      expect(source, file).not.toMatch(/import\s*\(/);
    }
    expect([...packages].sort()).toEqual(['react', 'react-dom', 'react-dom/client']);
    expect([...seen].filter((f) => !/^src\/(?:sos|state)\//.test(f))).toEqual([]);
    for (const text of [html, read('src/sos/main.tsx')]) expect(text).not.toMatch(/['"/]three['"/]|maplibre|les-arcs-graph|\/App['"]/);
  });

  it('runs on real time only', () => {
    const source = read('src/sos/main.tsx');
    expect(source).toContain('useMountainClock(null)');
    expect(source).not.toMatch(/parseDemoTime|location\.search|simulated/);
  });

  it('is a page of its own, offline too', () => {
    const { config } = built;
    expect(Object.keys(config.build!.rollupOptions!.input as Record<string, string>)).toEqual(['main', 'sos']);
    const source = read('vite.config.ts');
    for (const text of ["globPatterns: ['**/*.{js,mjs,css,html,svg,png,webp,json,geojson,pbf,woff2,txt}']", 'navigateFallbackDenylist: [/\\/sos\\.html(?:$|\\?)/]', 'ignoreURLParametersMatching: [/^/]', "theme_color: '#6E95C2'", "background_color: '#F7F5F0'"])
      expect(source).toContain(text);
    // Workbox matches the list against path and query.
    const deny = new RegExp(/navigateFallbackDenylist: \[\/(.+)\/\]/.exec(source)![1]!);
    const at = (page: string) => deny.test(`/les-arcs-compass/${page}`);
    expect(['sos.html', 'sos.html?from=singlemessage', '', 'index.html?next=sos.html', 'xsos.html', 'sos.html5'].map(at)).toEqual([true, true, false, false, false, false]);
  });

  it('has its bold font on the way before the numbers are drawn, and one way back in one place', () => {
    expect(html).toContain('<link rel="preload" href="%BASE_URL%fonts/b612-700-latin.woff2" as="font" type="font/woff2" crossorigin />');
    expect(html.match(/<a class="action back" href="(?:index\.html|#sos)">返回<\/a>/g)).toHaveLength(5);
    expect(html.match(/返回/g)).toHaveLength(5);
    expect(read('src/sos/sos.css')).toMatch(/main #sos-live \+ h2 \{\s*margin-top: 20px;/);
  });

  // `pnpm build` comes after `pnpm test`, so a build older than its config says nothing about it.
  const isBuilt = existsSync(`${ROOT}dist/sw.js`) && statSync(`${ROOT}dist/sw.js`).mtimeMs > statSync(`${ROOT}vite.config.ts`).mtimeMs;
  it.skipIf(!isBuilt)('keeps the licence of the font offline, instead of answering with the app', () => {
    expect(read('dist/sw.js')).toMatch(/url:\s*"fonts\/OFL-B612\.txt"/);
    expect(existsSync(`${ROOT}dist/fonts/OFL-B612.txt`)).toBe(true);
  });

  it('is linked from outside the React root', () => {
    const index = read('index.html');
    expect(index).toMatch(/<\/noscript>\s*<a id="static-sos-link" href="sos\.html">SOS<\/a>\s*<script/);
    expect(index).toContain('<meta name="theme-color" content="#6E95C2" />');
    for (const weight of [400, 700])
      expect(index).toContain(`<link rel="preload" href="%BASE_URL%fonts/b612-${weight}-latin.woff2" as="font" type="font/woff2" crossorigin />`);
    const rule = /#static-sos-link \{([^}]*)\}/.exec(index)![1]!;
    expect(rule).toMatch(/position: fixed;\s*left: max\([^;]+;\s*bottom: max\(/);
    expect(index).not.toMatch(/stills-v2|as="image"/);
    expect(index).toContain('<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />');
  });
});

describe('the position handed to sos.html', () => {
  const now = Date.UTC(2026, 11, 28, 13, 32);
  const fix = { lat: 45.5726, lon: 6.826, accuracyM: 12, acquiredAtMs: now - 180_000, acquiredClock: '14:29' };

  it('survives with its age, and is dropped when damaged', () => {
    expect(parseFix(JSON.stringify(fix), now)).toEqual(fix);
    expect(parseFix(JSON.stringify({ ...fix, accuracyM: null }), now)?.accuracyM).toBeNaN();
    for (const bad of [null, '', '{', 'null', '[]', JSON.stringify({ ...fix, lat: '45' }), JSON.stringify({ ...fix, lat: 145 }), JSON.stringify({ ...fix, acquiredAtMs: 0 })])
      expect(parseFix(bad, now), String(bad)).toBeNull();
  });
});
