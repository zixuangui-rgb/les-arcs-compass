/** The sidebar: closed by default, nothing before a level, and every warning in sight. */
import { readdirSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { forkSignposts, leaveWarning } from '../src/copy/signpost';
import { trapClusterEdgeIds } from '../src/engine/classify';
import { computeReturnToUCPA, findRoute } from '../src/engine/router';
import type { JunctionAlert, MaxGrade, RouteStep } from '../src/engine/types';
import { parseLevelChosen, parseProfile, withLevel } from '../src/hooks/useResortState';
import { gateDestination } from '../src/routing/gateDestination';
import type { DestinationItem } from '../src/routing/gateDestination';
import { hazardLines, leaveAgainLine, returnNoteLines, routeNoteLines } from '../src/routing/routeCopy';
import { DestinationSidebar, tripSummary } from '../src/sidebar/DestinationSidebar';
import { ErrorBoundary } from '../src/sidebar/ErrorBoundary';
import { RouteSteps } from '../src/sidebar/RouteSteps';
import { heldTrip, originOfPlace, routeOf, routeOptionsOf, stepsOf, tripKeyOf } from '../src/sidebar/tripModel';
import type { Trip } from '../src/sidebar/useTrip';
import { DEFAULT_PROFILE } from '../src/state/profile';
import { closureIdsFor } from '../src/state/stepState';
import { at, byId, display, graph, HUBS } from './helpers';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const { destinations } = JSON.parse(read('src/data/les-arcs-destinations.json')) as { destinations: DestinationItem[] };
const byKey = (id: string) => destinations.find((d) => d.id === id)!;
const home = byKey('hub:ucpa-1600');
const named = (kind: string, name: string) => destinations.find((d) => d.kind === kind && d.name === name)!;
const html = (e: ReactElement) => renderToStaticMarkup(e);
const text = (markup: string) => markup.replace(/<[^>]+>/g, '|').replaceAll('&#x27;', "'").replaceAll('&amp;', '&');
const nothing = () => {};

/** The object `useTrip` returns, put together without a browser. */
function tripOf(over: { from?: DestinationItem; to?: DestinationItem | null; now?: number; grade?: MaxGrade; chosen?: boolean; open?: boolean; assumed?: boolean; closed?: string[] } = {}): Trip {
  const { from = home, to = null, now = at('10:30'), grade = 'blue', chosen = true, open = true, assumed = false, closed = [] } = over;
  const origin = originOfPlace(from, assumed);
  const options = routeOptionsOf({ ...DEFAULT_PROFILE, maxGrade: grade }, closed);
  const result = to === null || !chosen ? null : gateDestination(graph, origin.nodeId, to, options, now);
  const route = routeOf(result);
  return {
    tripKey: tripKeyOf(origin.nodeId, to, options, chosen), late: false,
    home, open, setOpen: nothing, origin, chooseOrigin: nothing, destination: to, chooseDestination: nothing, swap: null, picking: null,
    pickOnMap: nothing, cancelPicking: nothing, locate: nothing, options, trapClusterIds: trapClusterEdgeIds(graph, options), result, route,
    steps: stepsOf(route), activeStep: null, focusStep: nothing, routeEdgeIds: route?.edgeIds ?? [], focusEdgeIds: [],
  };
}
const steps = (trip: Trip, now = at('10:30'), closed: string[] = []) =>
  html(createElement(RouteSteps, {
    graph, info: display.info, trip, clockMinutes: now, closedEdgeIds: closed, closedAtByEdge: {}, onFocusStep: nothing, onClosed: nothing, onReopen: nothing,
  }));
const sidebar = (trip: Trip, chosen = true, simulated = false) =>
  html(createElement(DestinationSidebar, {
    graph, display, destinations, trip,
    clock: { minutes: at('10:30'), zone: 'CET', simulated },
    gps: { status: 'idle', lastFix: null, position: null, match: null, request: nothing },
    resort: {
      today: '2026-12-28', profile: DEFAULT_PROFILE, setProfile: nothing, levelChosen: chosen, chooseLevel: nothing, closedEdgeIds: [], closedAtByEdge: {},
      toggleClosedEdges: nothing, addClosedEdges: nothing, simulatedMinutes: null, setSimulatedMinutes: nothing,
    },
  }));

describe('the level', () => {
  it('counts as chosen only when a person has chosen it', () => {
    for (const bad of [null, 'x', [], {}, DEFAULT_PROFILE, { ...DEFAULT_PROFILE, levelChosen: 'yes' }, { maxGrade: 'natur', levelChosen: true }]) expect(parseLevelChosen(bad)).toBe(false);
    for (const maxGrade of ['green', 'blue', 'red', 'black']) {
      const stored = { ...DEFAULT_PROFILE, maxGrade, levelChosen: true };
      expect(parseLevelChosen(stored)).toBe(true);
      expect(parseProfile(stored)).toEqual({ ...DEFAULT_PROFILE, maxGrade });
    }
  });

  it('does not carry ungroomed runs below black, nor back up again', () => {
    const black = { ...DEFAULT_PROFILE, maxGrade: 'black' as const, includeNatur: true };
    expect(withLevel(black, 'black').includeNatur).toBe(true);
    expect(withLevel(withLevel(black, 'red'), 'black').includeNatur).toBe(false);
  });

  it('is asked for first, and until then there is no route and no level marked', () => {
    const markup = sidebar(tripOf({ to: byKey('hub:arc-2000-bowl'), chosen: false }), false);
    expect(markup).toContain('请先选今天能滑的最高难度');
    expect(markup).not.toMatch(/清除路线|route-step/);
    expect(markup.match(/aria-pressed="true"/g)).toBeNull();
    for (const label of ['绿道', '蓝道以内', '红道以内', '黑道全山', '避开拖牵']) expect(markup).toContain(label);
    expect(sidebar(tripOf())).not.toContain('请先选');
  });
});

describe('the drawer', () => {
  it('is closed at the start, out of reach, and remembers nothing', () => {
    const markup = sidebar(tripOf({ open: false }));
    expect(markup).toMatch(/<aside[^>]*aria-hidden="true"[^>]*inert=""[^>]*data-open="false"/);
    expect(markup).toMatch(/class="sidebar-trigger">.*想去哪/s);
    const hook = read('src/sidebar/useTrip.ts');
    expect(hook).toContain('const [open, setOpen] = useState(false)');
    for (const f of readdirSync(new URL('../src/sidebar', import.meta.url))) expect(read(`src/sidebar/${f}`), f).not.toMatch(/localStorage|sessionStorage/);
    expect(read('src/index.css')).toMatch(/\.sidebar-drawer \{[^}]*visibility: hidden;\s*transform: translateX\(-100%\);/);
  });

  it('has the clock, the demo mark, the way to help and where the data comes from', () => {
    const markup = sidebar(tripOf(), true, true);
    expect(text(markup)).toContain('10:30 CET（演示时间）');
    expect(text(sidebar(tripOf()))).not.toContain('演示');
    expect(markup).toMatch(/<a href="sos\.html"[^>]*>紧急求助 · SOS<\/a>/);
    expect(markup).toContain('路线基于 OSM 与地形数据，以现场雪道牌为准');
    expect(markup).not.toContain('sidebar-trigger');
  });

  it('offers home and seven places in one tap', () => {
    const markup = text(sidebar(tripOf()));
    for (const label of ['回 UCPA 1600', 'Arc 1600', 'Arc 1800', 'Arc 1950', 'Arc 2000', 'Peisey-Vallandry', 'Villaroger', 'Aiguille Rouge', '在地图上点选终点']) expect(markup).toContain(`|${label}|`);
  });

  it('says in one line what is going on while it is closed', () => {
    const go = (over: Parameters<typeof tripOf>[0]) => tripSummary(tripOf(over));
    const [arc2000, bowl] = [byKey('hub:arc-2000-bowl'), byKey('hub:arc-2000-bowl')];
    expect(go({})).toBeNull();
    expect(go({ to: arc2000 })).toMatch(/^→ Arc 2000 · \d+ 步$/);
    expect(go({ from: bowl, to: home, now: at('14:00') })).toMatch(/^回 UCPA · \d\d:\d\d 前$/);
    expect(go({ from: byKey('hub:col-de-la-chal'), to: home, now: at('17:30') })).toBe('回 UCPA · 先看求助');
    expect(go({ to: named('piste', 'Bois de Saule') })).toBe('→ Bois de Saule · 没有路线');
    expect(sidebar(tripOf({ to: arc2000, open: false }))).toContain('aria-label="清除路线"');
  });
});

describe('the way', () => {
  /** Every way the gate allows on blue and red, there and back. */
  const trips = (['blue', 'red'] as const).flatMap((grade) => [
    ...destinations.filter((d) => d.kind !== 'home').map((to) => tripOf({ to, grade })),
    ...HUBS.map((id) => tripOf({ from: destinations.find((d) => d.hubId === id)!, to: home, grade, now: at('14:30') })),
  ]).filter((t) => t.route !== null);

  /** Forks of one kind share a line, so the name is looked for in a line of its kind, whole and not as part of another. */
  const saysFork = (markup: string, alert: JunctionAlert, where: string): boolean => {
    const [alone] = forkSignposts([alert]);
    if (alone === undefined) return false;
    const [before, after] = alert.name === null ? [alone, ''] : (alone.split(alert.name) as [string, string]);
    const lines = markup.split('|').filter((l) => l.startsWith(before) && l.endsWith(after));
    const said = lines.some((l) => alert.name === null || l.slice(before.length, l.length - after.length).split('、').includes(alert.name));
    if (!said) throw new Error(`${where}: ${alone}`);
    return true;
  };

  it('shows every fork, every hazard, every note and every closing time', () => {
    expect(trips.length).toBeGreaterThan(100);
    const seen = { forks: 0, hazards: 0, notes: 0 };
    for (const trip of trips) {
      const markup = text(steps(trip));
      const must = (line: string | null) => line !== null && expect(markup, trip.destination!.id).toContain(`|${line}|`);
      // The raw steps of the engine, not the list on the screen: a warning must not go with a step that is left out.
      for (const step of trip.route!.steps) {
        for (const alert of step.junctions) if (saysFork(markup, alert, trip.destination!.id)) seen.forks++;
        for (const line of hazardLines(graph, step)) { must(line); seen.hazards++; }
        if (step.kind === 'lift') expect(markup).toMatch(/末班 \d\d:\d\d（常规时刻）|末班未核实|下行时刻未核实|下行末班/);
      }
      const notes = trip.result!.kind === 'return' ? returnNoteLines(trip.result!.plan) : routeNoteLines(trip.route!);
      for (const line of notes) { must(line); seen.notes++; }
      if (trip.result!.kind === 'route') must(trip.result!.liftTopWarning);
    }
    for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(0);
  });

  it('says where to turn off for someone who already stands on Lys and cannot stay off it', () => {
    const from: DestinationItem = { ...home, kind: 'hub', hubId: null, name: 'Lys', nodeId: 'n619485326' };
    const trip = tripOf({ from, to: home, now: at('11:00') });
    const warned = trip.steps.filter((s) => leaveWarning(s, trip.trapClusterIds) !== null);
    expect(warned.map((s) => s.name)).toContain('Lys');
    const markup = text(steps(trip));
    expect(markup.split('|后段回不来，按指示转出|')).toHaveLength(warned.length + 1);
    expect(markup).toContain('|途中经过回不来的雪道，看清牌子，按指示转出。|');
  });

  it('leads someone on Premiers Virages home without the 36 m of it that lead nowhere', () => {
    const from: DestinationItem = { ...home, kind: 'hub', hubId: null, name: 'Premiers Virages', nodeId: 'n10718953673' };
    const trip = tripOf({ from, to: home, now: at('11:00') });
    expect(trip.steps.length).toBeGreaterThan(0);
    expect(trip.steps.filter((s) => leaveWarning(s, trip.trapClusterIds) !== null)).toEqual([]);
    expect(text(steps(trip))).not.toContain('回不来的雪道');
  });

  it('says where the bus is boarded, not only a name that reads like where it goes', () => {
    const bus = tripOf({ from: byKey('hub:arc-1950'), to: home, now: at('15:55') });
    const step = bus.steps.find((s) => s.kind === 'navette')!;
    expect(text(steps(bus))).toMatch(new RegExp(`\\|在 ${step.fromName} 上车\\|[^在]*到\\|? ?${step.toName}`));
  });

  it('reads neighbouring forks of one kind out together', () => {
    const lines = text(steps(tripOf({ to: byKey('hub:arc-2000-bowl') }))).split('|');
    expect(lines).toContain('勿入红道 Arolles、Cachette、Clocheret。');
  });

  it('stays on the map when only the clock has turned, until nobody may be out any more', () => {
    const [bowl, vagere] = [byKey('hub:arc-2000-bowl'), named('lift', 'Vagère')];
    const ask = (to: DestinationItem, now: number, closed: string[] = []) => { const t = tripOf({ to, now, closed }); return { key: t.tripKey, result: t.result! }; };
    const morning = ask(bowl, at('10:30'));
    const late = Array.from({ length: 110 }, (_, i) => at('14:30') + i).find((now) => { const r = ask(bowl, now).result; return r.kind === 'refused' && r.reason === 'too_late'; })!;
    const fresh = ask(bowl, late);
    expect(heldTrip(morning, fresh.key, fresh.result, late)).toEqual({ result: morning.result, late: true });
    // Asked for now, by somebody who has not set off, it is refused as before.
    expect(heldTrip(null, fresh.key, fresh.result, late)).toEqual({ result: fresh.result, late: false });
    // Another place or another setting is another question.
    for (const other of [ask(vagere, at('10:30')), ask(bowl, at('10:30'), [vagere.edgeIds[0]!])]) expect(heldTrip(other, fresh.key, fresh.result, late).late).toBe(false);
    // Every other refusal stands, and from 16:20 on every one does.
    expect(heldTrip(morning, fresh.key, { kind: 'refused', reason: 'closed', message: '' }, late).result).toMatchObject({ kind: 'refused' });
    for (const now of [at('16:20'), at('20:00'), NaN]) expect(heldTrip(morning, fresh.key, fresh.result, now)).toEqual({ result: fresh.result, late: false });
    expect(heldTrip(morning, fresh.key, ask(bowl, at('16:20')).result, at('16:20')).result).toMatchObject({ kind: 'refused', reason: 'after_dark' });
    expect(text(steps({ ...tripOf({ to: bowl }), late: true }))).toContain('|按原起点现在动身已偏晚；若已在途中请更新出发地|');
    expect(text(steps(tripOf({ to: bowl })))).not.toContain('已偏晚');
  });

  it('folds no warning away: only the list of closures can be folded', () => {
    expect(read('src/sidebar/RouteSteps.tsx').match(/<details/g)).toHaveLength(1);
    const trip = tripOf({ to: named('lift', 'Aiguille Rouge') });
    expect(steps(trip)).toContain('仅导航至下站：到顶后按当前水平没有核实过的回程。');
  });

  it('warns of the forks on the run itself, which come after the last step', () => {
    const warned = trips.filter((t) => t.destination!.kind === 'piste' && t.result!.kind === 'route').flatMap((t) => {
      const forks = (t.result!.kind === 'route' ? t.result!.descent!.steps : []).filter((s) => s.name === t.destination!.name).flatMap((s) => s.junctions);
      const markup = text(steps(t));
      return forks.filter((fork) => saysFork(markup, fork, t.destination!.id));
    });
    expect(warned.length).toBeGreaterThan(0);
  });

  it('counts the last departure from the bottom of a run, and says so', () => {
    const run = tripOf({ to: named('piste', 'Arpette') });
    expect(text(steps(run))).toMatch(/\|滑到底后最晚 \d\d:\d\d 动身回 UCPA\|/);
    expect(text(steps(tripOf({ to: byKey('hub:arc-2000-bowl') })))).toMatch(/\|到达后最晚 \d\d:\d\d 动身/);
    for (const hub of HUBS) for (const now of ['10:00', '15:20']) {
      const plan = computeReturnToUCPA(graph, hub, { maxGrade: 'blue' }, at(now));
      if (plan.primary) expect(leaveAgainLine(plan, false)).toMatch(/^到达后/);
    }
  });

  it('closes the run on the sign, not the link in front of it', () => {
    let links = 0;
    for (const trip of trips) for (const step of trip.steps as RouteStep[]) {
      if (step.name === null || (step.kind !== 'piste' && step.kind !== 'lift')) continue;
      const ids = closureIdsFor(graph, step);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) expect(byId.get(id)).toMatchObject({ kind: step.kind, name: step.name });
      if (byId.get(step.edgeIds[0]!)!.name !== step.name) links++;
    }
    expect(links).toBeGreaterThan(0);
  });

  it('lists what is closed today, with the way back', () => {
    const closed = [...named('lift', 'Vagère').edgeIds];
    const markup = text(steps(tripOf({ to: named('lift', 'Vagère'), closed }), at('10:30'), closed));
    expect(markup).toContain('今日已标记关闭（1）');
    expect(markup).toContain('|恢复|');
    expect(markup).toContain('你标记了这部缆车关闭。');
  });
});

describe('no way', () => {
  it('shows the numbers and no step, and one way to the rescue page', () => {
    let refused = 0;
    for (const id of HUBS) for (const now of ['16:00', '16:30', '18:00', '22:00'].map(at)) {
      const trip = tripOf({ from: destinations.find((d) => d.hubId === id)!, to: home, now });
      if (trip.result!.kind !== 'return' || !['after_dark', 'too_late', 'no_route'].includes(trip.result!.plan.status)) continue;
      refused++;
      const markup = steps(trip, now);
      expect(markup).toContain('href="tel:+33479078566"');
      expect(markup).toContain('href="tel:112"');
      expect(sidebar(trip).split('href="sos.html"')).toHaveLength(2);
      expect(markup).not.toContain('<ol>');
    }
    expect(refused).toBeGreaterThan(5);
    const late = steps(tripOf({ to: named('lift', 'Vagère'), now: at('16:30') }), at('16:30'));
    expect(late).toContain('href="tel:+33479078566"');
  });

  it('never suggests a harder level, whatever is asked', () => {
    for (const grade of ['green', 'blue'] as const) for (const to of destinations) expect(text(steps(tripOf({ to, grade }))), to.id).not.toMatch(/改水平|提高|改成|试试/);
  });

  it('does not tell someone on the mountain that they are home', () => {
    expect(text(steps(tripOf({ to: home, assumed: true })))).toContain('先改出发地');
    expect(text(steps(tripOf({ to: home, assumed: false })))).toContain('到 UCPA 了');
  });
});

describe('hazards and notes in plain words', () => {
  const step = (hazards: string[]) => ({ hazards }) as RouteStep;

  it('keep every name and every hour of the original', () => {
    for (const [key, original] of Object.entries(graph.meta.hazardNotes)) {
      const [line] = hazardLines(graph, step([original]));
      expect(line, key).not.toBe(original.replaceAll('…', '')); // has words of its own
      const facts = original.match(/\d\d:\d\d|\d{4}|[A-Z][\p{L}'’]+(?:[ -][A-Zd][\p{L}'’]+)*/gu) ?? [];
      for (const fact of facts) if (key !== 'courbaton-flat' || !/^Route/.test(fact)) expect(line, `${key}: ${fact}`).toContain(fact);
    }
  });

  it('show a sentence they do not know rather than lose it', () => {
    expect(hazardLines(graph, step(['新的提醒！']))).toEqual(['新的提醒。']);
    expect(routeNoteLines({ ...findRoute(graph, 'ucpa-1600', 'arc-1950', { maxGrade: 'blue' }), notes: ['新的备注。'] })).toEqual(['新的备注。']);
  });

  it('never print the hour the planner assumes', () => {
    for (const id of HUBS) expect(routeNoteLines(findRoute(graph, 'ucpa-1600', id, { maxGrade: 'black' })).join()).not.toContain('16:00');
  });
});

describe('when everything breaks', () => {
  it('offers to load again and leaves the static SOS alone', () => {
    vi.stubGlobal('window', { location: { reload: nothing } });
    const broken = new ErrorBoundary({ children: null });
    broken.state = { failed: true };
    const markup = html(broken.render() as ReactElement);
    vi.unstubAllGlobals();
    expect(markup).toContain('重新加载页面');
    expect(markup).not.toMatch(/sos\.html|static-sos-link/);
    expect(read('src/index.css')).toMatch(/\.crash-notice \{(?![^}]*(?:position|height))[^}]*\}/);
  });
});

describe('the words and the look', () => {
  const files = ['sidebar', 'routing'].flatMap((dir) => readdirSync(new URL(`../src/${dir}`, import.meta.url)).map((f) => `src/${dir}/${f}`));
  const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, '');

  it('have no exclamation, no ellipsis, no promise of safety, no emoji and no butler', () => {
    expect(files.length).toBeGreaterThan(8);
    for (const file of files) {
      // routeCopy.ts has to name the two signs it takes out.
      const source = code(file).replace("replaceAll('！', '。').replaceAll('…', '')", '');
      expect(source, file).not.toMatch(/[！…]|安全|\p{Extended_Pictographic}/u);
      expect(source, file).not.toMatch(/我们|没关系|放心|别怕|轻松|从容|晚饭|鞋脱掉|跟着人群|智能|推荐|为你|\.headline/);
    }
  });

  it('read hazards and engine sentences only through routeCopy and signpost', () => {
    for (const file of files.filter((f) => f.startsWith('src/sidebar'))) {
      expect(code(file).replace('s.hazards.length === 0', ''), file).not.toMatch(/\.hazards\b|\.notes\b|\.headline\b|failure\??\.message|match\??\.message|alert\.text/);
    }
  });

  it('use no stock scale, blur, shadow, pill or icon library, in components or in the style sheet', () => {
    for (const file of files) expect(code(file), file).not.toMatch(/backdrop-blur|shadow-|rounded-full|lucide|text-(?:xs|sm|base|lg|xl)\b/);
    const css = read('src/index.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/backdrop-filter|blur\(|text-shadow/);
    expect([...css.matchAll(/box-shadow: ([^;]+);/g)].map((m) => m[1])).toEqual(['0 0 0 2px var(--color-ink)']);
    expect([...css.matchAll(/border-radius: ([^;]+);/g)].every((m) => m[1] === '0')).toBe(true);
    for (const gone of ['still', 'roof', 'strip', 'surface']) expect(css).not.toMatch(new RegExp(`\\.${gone}\\b`));
    for (const [token, hex] of [['green', '#1e9e57'], ['blue', '#1b66c9'], ['red', '#d92b2b'], ['black', '#17191c'], ['natur', '#8a5a00'], ['unknown', '#6e7580']]) expect(css).toContain(`--color-piste-${token}: ${hex};`);
  });
});
