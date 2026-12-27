/**
 * Where the modules meet: the sidebar, the gate and the map. Each can be right on its own while the map still draws a
 * way that the words refuse, or the build leaves the rescue page without its numbers.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { classifyLifts, classifyPistes, trapClusterEdgeIds } from '../src/engine/classify';
import { closureIdsForEdge, facilityOf } from '../src/engine/closures';
import type { MaxGrade, RouteStep, SkiEdge } from '../src/engine/types';
import { FeaturePopover } from '../src/map/FeaturePopover';
import type { InspectedFeature, PisteVisualState } from '../src/map/types';
import { gateDestination, originNodeForPisteEdge } from '../src/routing/gateDestination';
import type { DestinationItem } from '../src/routing/gateDestination';
import { classesForCards, destinationOfFeature, originOfFeature, routeBounds, routeOverlayOf, stepFocus, trapsBeforeLevel, viewOnlyIds, visualStates } from '../src/routing/mapState';
import { tripSummary } from '../src/sidebar/DestinationSidebar';
import { originOfPlace, routeOf, routeOptionsOf, stepsOf, tripKeyOf } from '../src/sidebar/tripModel';
import { useTrip } from '../src/sidebar/useTrip';
import type { Trip } from '../src/sidebar/useTrip';
import { DEFAULT_PROFILE } from '../src/state/profile';
import viteConfig from '../vite.config';
import { at, byId, display, GRADES, graph, HUBS, lift } from './helpers';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (path: string) => readFileSync(ROOT + path, 'utf8');
const { destinations } = JSON.parse(read('src/data/les-arcs-destinations.json')) as { destinations: DestinationItem[] };
const hub = (id: string) => destinations.find((d) => d.hubId === id)!;
const home = hub('ucpa-1600');
const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
const place = (nodeId: string): [number, number] => [nodes.get(nodeId)!.lon, nodes.get(nodeId)!.lat];
const run = (name: string, grade = 'blue') => graph.edges.filter((e) => e.kind === 'piste' && e.name === name && e.grade === grade);

type Way = Pick<Trip, 'origin' | 'destination' | 'options' | 'trapClusterIds' | 'result' | 'route' | 'steps' | 'activeStep' | 'routeEdgeIds' | 'focusEdgeIds'>;
/** What `useTrip` works out, without a browser. */
function wayOf(from: DestinationItem, to: DestinationItem, now = at('10:30'), maxGrade: MaxGrade = 'blue', activeStep: number | null = null, closed: string[] = []): Way {
  const origin = originOfPlace(from);
  const options = routeOptionsOf({ ...DEFAULT_PROFILE, maxGrade }, closed);
  const result = gateDestination(graph, origin.nodeId, to, options, now);
  const route = routeOf(result);
  const steps = stepsOf(route);
  return {
    origin, destination: to, options, trapClusterIds: trapClusterEdgeIds(graph, options), result, route, steps, activeStep,
    routeEdgeIds: route?.edgeIds ?? [], focusEdgeIds: activeStep === null ? [] : steps[activeStep]!.edgeIds,
  };
}
const viewOnly = { pistes: viewOnlyIds(display.pistes), lifts: viewOnlyIds(display.lifts) };
/** Both kinds of line in one map, as they are drawn. */
const drawn = (way: Way, levelChosen = true) =>
  new Map([
    ...visualStates(classifyPistes(graph, way.origin.nodeId, way.options), viewOnly.pistes, way, levelChosen),
    ...visualStates(classifyLifts(graph, way.origin.nodeId, way.options), viewOnly.lifts, way, levelChosen),
  ]);
const idsIn = (states: ReadonlyMap<string, PisteVisualState>, ...wanted: PisteVisualState[]) => [...states].filter(([, s]) => wanted.includes(s)).map(([id]) => id).sort();
const isLine = (e: SkiEdge) => e.kind === 'piste' || e.kind === 'lift';

describe('the sidebar', () => {
  it('starts closed when the real hook runs, with nothing asked and nothing drawn', () => {
    let trip: Trip | undefined;
    const Probe = () => {
      trip = useTrip({
        graph, destinations,
        resort: { profile: DEFAULT_PROFILE, levelChosen: true, closedEdgeIds: [] } as unknown as Parameters<typeof useTrip>[0]['resort'],
        clock: { minutes: at('10:30'), zone: 'CET', simulated: false },
        gps: { status: 'idle', lastFix: null, position: null, match: null, request: () => {} },
      });
      return null;
    };
    renderToStaticMarkup(createElement(Probe));
    expect(trip).toMatchObject({ open: false, picking: null, destination: null, route: null, activeStep: null, routeEdgeIds: [] });
    expect(routeOverlayOf(graph, trip!)).toBeNull();
  });

  it('is never remembered: only the level, the closures and the last fix are stored', () => {
    const files = readdirSync(`${ROOT}src`, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));
    const keys = files.flatMap((f) => [...read(`src/${f}`).matchAll(/'arc-compass:([\w-]+)'/g)].map((m) => m[1]!));
    expect([...new Set(keys)].sort()).toEqual(['closed', 'last-fix', 'profile']);
    const storing = files.filter((f) => /localStorage|sessionStorage/.test(read(`src/${f}`))).sort();
    expect(storing).toEqual(['hooks/useResortState.ts', 'state/lastFix.ts']);
  });

  it('stands beside the map, not in it, and has the only bar for choosing on the map', () => {
    const app = read('src/App.tsx');
    expect(app).toMatch(/<div className="map-root" data-sidebar-open=\{trip\.open\}>\s*<Suspense[\s\S]*?<\/Suspense>\s*<\/div>[\s\S]*<DestinationSidebar /);
    expect(app).not.toContain('static-sos-link');
    const map = read('src/map/SkiMap3D.tsx');
    expect(map).toMatch(/不能作为\{PICK_WORD\[pickMode\]\}，换一处/);
    expect(map).not.toMatch(/在地图上点一个|>取消</);
  });

  it('says in one line which step is in focus, and keeps the hour of the way home', () => {
    expect(tripSummary(wayOf(home, hub('arc-2000-bowl')))).toMatch(/^→ Arc 2000 · \d+ 步$/);
    expect(tripSummary(wayOf(home, hub('arc-2000-bowl'), at('10:30'), 'blue', 1))).toMatch(/^→ Arc 2000 · 第 2\/\d+ 步$/);
    expect(tripSummary(wayOf(hub('arc-2000-bowl'), home, at('14:00'), 'blue', 0))).toMatch(/^回 UCPA · \d\d:\d\d 前 · 第 1\/\d+ 步$/);
  });
});

describe('the lines on the map', () => {
  const idle = (grade: MaxGrade, closed: string[] = []): Way => ({ ...wayOf(home, home, at('10:30'), grade, null, closed), routeEdgeIds: [], focusEdgeIds: [] });

  it.each(GRADES)('mark traps and harder runs exactly as the classifier does: %s', (grade) => {
    const way = idle(grade);
    const states = drawn(way);
    for (const [id, of] of [...classifyPistes(graph, home.nodeId, way.options), ...classifyLifts(graph, home.nodeId, way.options)])
      if (states.get(id) !== (of === 'trap' || of === 'over_limit' ? of : 'normal')) throw new Error(`${id}: ${of} is drawn ${states.get(id)}`);
    expect(states.size).toBeGreaterThan(1000);
    if (grade !== 'green') for (const e of run('Bois de Saule')) expect(states.get(e.id), e.id).toBe('trap');
  });

  it('are the whole map in full colour until a level is chosen, except what is closed', () => {
    const closed = closureIdsForEdge(graph, run('Belvédère')[0]!.id);
    const way = idle('blue', closed);
    const states = drawn(way, false);
    expect(new Set(states.values())).toEqual(new Set(['normal', 'closed']));
    expect(idsIn(states, 'closed')).toEqual([...closed].sort());
    // Nor does a card speak of a level that nobody has chosen.
    const classes = classifyPistes(graph, home.nodeId, way.options);
    expect(new Set(classesForCards(classes, false).values())).toEqual(new Set(['closed']));
    expect(classesForCards(classes, true)).toBe(classes);
  });

  it('keep a closed lift closed, whichever direction was marked, also behind a route', () => {
    const id = lift('Vagère').id;
    for (const marked of [id, `${id}~down`]) {
      expect(drawn(idle('blue', [marked])).get(id)).toBe('closed');
      const way = wayOf(home, hub('arc-2000-bowl'), at('10:30'), 'blue', null, [marked]);
      expect(way.route?.edgeIds.length).toBeGreaterThan(0);
      expect(drawn(way).get(id)).toBe('closed');
    }
  });

  it('show the way, its step in focus, and fade everything else, also what no route can use', () => {
    const plain = wayOf(home, hub('arc-2000-bowl'));
    const solid = [...new Set(plain.route!.edgeIds.filter((id) => isLine(byId.get(id)!)).map(facilityOf))].sort();
    expect(idsIn(drawn(plain), 'route')).toEqual(solid);
    expect(new Set(drawn(plain).values())).toEqual(new Set(['route', 'dim']));
    for (const id of [...viewOnly.pistes, ...viewOnly.lifts]) expect(drawn(plain).get(id), id).toBe('dim');
    for (const [i, step] of plain.steps.entries()) {
      const states = drawn(wayOf(home, hub('arc-2000-bowl'), at('10:30'), 'blue', i));
      const focus = [...new Set(step.edgeIds.filter((id) => isLine(byId.get(id)!)).map(facilityOf))].sort();
      expect(idsIn(states, 'active')).toEqual(focus);
      expect(idsIn(states, 'active', 'route')).toEqual(solid);
    }
  });

  it('light the one line of a lift that is ridden down', () => {
    const id = graph.edges.find((e) => e.isDownload)!.id;
    const states = visualStates(classifyLifts(graph, home.nodeId, { maxGrade: 'blue' }), [], { routeEdgeIds: [id], focusEdgeIds: [] }, true);
    expect(idsIn(states, 'route')).toEqual([facilityOf(id)]);
  });
});

describe('the words and the map', () => {
  const TIMES = ['10:00', '14:50', '15:55', '16:10', '16:30', '21:00'].map(at);
  /** From every hub to every hub, home included, at every level. */
  const ways = (['blue', 'red', 'black'] as const).flatMap((grade) => HUBS.flatMap((from) => HUBS.flatMap((to) => TIMES.map((now) => wayOf(hub(from), hub(to), now, grade)))));

  it('agree everywhere: no refusal has a line, and no line crosses a trap, a harder run or an unknown ride down', () => {
    const seen = { refused: 0, drawn: 0 };
    for (const way of ways) {
      const overlay = routeOverlayOf(graph, way);
      const refused = way.result!.kind === 'refused' || (way.result!.kind === 'return' && way.result!.plan.primary === null);
      if (refused || way.routeEdgeIds.length === 0) {
        if (overlay !== null) throw new Error(`${way.origin.label} -> ${way.destination!.name}: a line without a way`);
        if (refused) seen.refused++;
        continue;
      }
      seen.drawn++;
      expect([overlay!.edgeIds.length + overlay!.transferLines.length > 0, overlay!.stepMarkers.length]).toEqual([true, way.steps.length]);
      // The way home as well: useTrip promises that a card never warns of a line that is drawn.
      const classes = classifyPistes(graph, way.origin.nodeId, way.options);
      for (const id of overlay!.edgeIds) {
        const e = byId.get(id)!;
        if ((e.kind === 'piste' && classes.get(id) !== 'safe' && !(way.result!.kind === 'return' && way.result!.trapWarning)) || (e.isDownload && !e.closesAtVerified && way.result!.kind === 'route')) throw new Error(`${way.origin.label} -> ${way.destination!.name}: ${id}`);
      }
    }
    expect(seen.refused).toBeGreaterThan(100);
    expect(seen.drawn).toBeGreaterThan(100);
  }, 60_000);

  it('never draw a bus or a walk as a run: they are lines of their own from stop to stop', () => {
    const buses = ways.filter((w) => w.route?.steps.some((s) => s.kind === 'navette'));
    expect(buses.length).toBeGreaterThan(0);
    for (const way of buses) {
      const overlay = routeOverlayOf(graph, way)!;
      for (const id of [...overlay.edgeIds, ...overlay.activeStepEdgeIds]) if (!isLine(byId.get(id)!)) throw new Error(`solid ${id}`);
      const transfers = way.route!.steps.filter((s) => s.kind === 'walk' || s.kind === 'navette');
      expect(overlay.transferLines.map((l) => l.kind)).toEqual(transfers.map((s) => s.kind));
      for (const [i, step] of transfers.entries()) {
        const { coords } = overlay.transferLines[i]!;
        expect([coords[0], coords.at(-1)]).toEqual([place(byId.get(step.edgeIds[0]!)!.from), place(byId.get(step.edgeIds.at(-1)!)!.to)]);
      }
      for (const e of graph.edges.filter((x) => x.kind === 'navette')) expect(drawn(way).has(e.id)).toBe(false);
    }
  }, 60_000);

  it('count the steps alike, half way along each, with a pin on both ends', () => {
    const way = wayOf(home, hub('arc-2000-bowl'), at('10:30'), 'blue', 1);
    const overlay = routeOverlayOf(graph, way, display)!;
    expect(overlay.stepMarkers.map((m) => m.label)).toEqual(way.steps.map((_, i) => String(i + 1)));
    expect(overlay.stepMarkers.map(({ lon, lat }) => ({ lon, lat }))).toEqual(way.steps.map((s) => stepFocus(graph, s, display)));
    // On neither pin, and no two in one place.
    const metres = (a: readonly number[], b: readonly number[]) => Math.hypot((a[0]! - b[0]!) * 77_900, (a[1]! - b[1]!) * 111_195);
    const spots = [...overlay.stepMarkers, overlay.origin!, overlay.destination!].map((m) => [m.lon, m.lat]);
    for (const [i, a] of spots.entries()) for (const b of spots.slice(i + 1)) expect(metres(a, b)).toBeGreaterThan(5);
    expect(overlay.stepMarkers.filter((m) => m.active).map((m) => m.index)).toEqual([1]);
    expect([overlay.origin, overlay.destination].map((p) => [p!.lon, p!.lat])).toEqual([place(home.nodeId), place(hub('arc-2000-bowl').nodeId)]);
    expect([overlay.origin!.label, overlay.destination!.label]).toEqual(['UCPA 1600', 'Arc 2000']);
  });

  it('do not name a trap as the start', () => {
    const trap = run('Bois de Saule')[0]!;
    const way = wayOf(home, hub('arc-1800-mille8'));
    const origin = { ...way.origin, label: 'Bois de Saule', edgeId: trap.id };
    expect(routeOverlayOf(graph, { ...way, origin })!.origin!.label).toBe('所选位置');
  });
});

describe('the camera', () => {
  const way = wayOf(home, hub('arc-2000-bowl'));

  it('frames the whole way with both ends', () => {
    const [[west, south], [east, north]] = routeBounds(graph, way.routeEdgeIds, [way.origin.nodeId, way.destination!.nodeId])!;
    for (const id of [way.origin.nodeId, way.destination!.nodeId, ...way.routeEdgeIds.flatMap((e) => [byId.get(e)!.from, byId.get(e)!.to])]) {
      const [lon, lat] = place(id);
      expect(lon >= west && lon <= east && lat >= south && lat <= north, id).toBe(true);
    }
    expect(routeBounds(graph, ['nope'], [])).toBeNull();
  });

  it('looks at the middle of a step, and at the stop of a bus', () => {
    for (const step of way.steps) {
      const { lon, lat } = stepFocus(graph, step)!;
      const [[west, south], [east, north]] = routeBounds(graph, step.edgeIds, [])!;
      expect(lon >= west && lon <= east && lat >= south && lat <= north).toBe(true);
    }
    const bus = wayOf(hub('arc-1950'), home, at('15:55')).steps.find((s) => s.kind === 'navette')!;
    const { lon, lat } = stepFocus(graph, bus)!;
    expect([lon, lat]).toEqual(place(byId.get(bus.edgeIds[0]!)!.from));
    expect(stepFocus(graph, { ...bus, edgeIds: [] })).toBeNull();
  });
});

describe('the numbers of the steps', () => {
  const lines = new Map(
    ['pistes', 'lifts'].flatMap((l) => (JSON.parse(read(`public/map-v3/${l}.geojson`)) as { features: { properties: { id: string }; geometry: { coordinates: [number, number][] } }[] }).features).map((f) => [f.properties.id, f.geometry.coordinates]),
  );
  /** Metres from a point to a drawn line. */
  const off = (p: { lon: number; lat: number }, line: [number, number][]) =>
    Math.min(...line.slice(1).map((b, i) => {
      const [ax, ay, bx, by] = [(line[i]![0] - p.lon) * 77_900, (line[i]![1] - p.lat) * 111_195, (b[0] - p.lon) * 77_900, (b[1] - p.lat) * 111_195];
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(ax + t * dx, ay + t * dy);
    }));

  it('stand on the run as it is drawn, not on the straight line between its ends', () => {
    let checked = 0;
    for (const e of graph.edges.filter((x) => isLine(x) && !x.isDownload)) {
      const at = stepFocus(graph, { kind: e.kind, edgeIds: [e.id] } as RouteStep, display)!;
      const far = off(at, lines.get(e.id)!);
      if (!(far < 25)) throw new Error(`${e.id} ${e.name}: ${far} m`);
      checked++;
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('count a bus half way between its stops, so that the first number does not hide the start', () => {
    const way = wayOf(hub('arc-1950'), home, at('15:55'));
    const [first] = routeOverlayOf(graph, way, display)!.stepMarkers;
    expect(way.steps[0]!.kind).toBe('navette');
    expect([first!.lon, first!.lat]).not.toEqual(place(way.origin.nodeId));
  });
});

describe('a question', () => {
  it('is the same one a minute later, and another one with every other place, setting or closure', () => {
    const o = routeOptionsOf(DEFAULT_PROFILE, []);
    const bowl = hub('arc-2000-bowl');
    const keys = [
      tripKeyOf(home.nodeId, bowl, o, true), tripKeyOf(bowl.nodeId, bowl, o, true), tripKeyOf(home.nodeId, home, o, true), tripKeyOf(home.nodeId, bowl, o, false),
      tripKeyOf(home.nodeId, bowl, { ...o, maxGrade: 'red' }, true), tripKeyOf(home.nodeId, bowl, routeOptionsOf(DEFAULT_PROFILE, ['x']), true), tripKeyOf(home.nodeId, null, o, true),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(tripKeyOf(home.nodeId, bowl, routeOptionsOf({ ...DEFAULT_PROFILE }, []), true)).toBe(keys[0]);
    // The camera follows this key and nothing that a clock can change.
    const effect = /const shownTrip = [\s\S]*?\}, \[/.exec(read('src/App.tsx'))![0];
    expect(effect).toContain('shownTrip.current === tripKey) return;\n    shownTrip.current = tripKey;');
    expect(effect).not.toMatch(/clock|minutes/);
  });
});

describe('a card', () => {
  const run = (over: Partial<InspectedFeature> = {}): InspectedFeature => ({ kind: 'piste', id: 'p', name: 'X', grade: 'blue', edgeIds: ['p'], primaryEdgeId: 'p', nodeId: 'n', destinationId: 'd', lon: 0, lat: 0, ...over });
  const card = (feature: InspectedFeature, over: Partial<Parameters<typeof FeaturePopover>[0]> = {}) => {
    const none = () => {};
    return renderToStaticMarkup(createElement(FeaturePopover, {
      feature, pisteClass: 'safe', trapHint: false, closedEdgeIds: [], sidebarOpen: false, onClose: none, onGoTo: none, onSetOrigin: none, onMarkClosed: none, onReopenClosed: none, onChooseLevel: none, ...over,
    }));
  };
  const buttons = (markup: string) => [...markup.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1]);

  it('offers to go only where the gate could say yes', () => {
    expect(buttons(card(run()))).toEqual(['去这里', '设为起点', '这里关了']);
    for (const pisteClass of ['trap', 'over_limit'] as const) expect(buttons(card(run(), { pisteClass })), pisteClass).toEqual(['设为起点', '这里关了']);
    expect(buttons(card(run(), { pisteClass: 'closed', closedEdgeIds: ['p'] }))).toEqual(['恢复', '设为起点']);
  });

  it('takes one word to reopen, for runs and lifts alike, and never on the button that closes', () => {
    const lift = run({ kind: 'lift', edgeIds: ['l', 'l~down'], grade: null });
    expect(buttons(card(lift))).toEqual(['去这里', '设为起点', '这里关了']);
    const closed = card(lift, { closedEdgeIds: ['l~down'] });
    expect(buttons(closed)).toEqual(['恢复', '去这里', '设为起点']);
    expect(closed).toContain('今天已标记关闭');
    const source = read('src/map/FeaturePopover.tsx');
    expect(source).toMatch(/onClick=\{\(\) => onMarkClosed\(f\.edgeIds\)\}>这里关了</);
    expect(source).not.toMatch(/取消关闭|重新打开/);
    expect(read('src/App.tsx')).toMatch(/onMarkClosed=\{addClosedEdges\}\s*onReopenClosed=\{toggleClosedEdges\}/);
  });

  it('keeps red for difficulty', () => {
    const warned = card(run(), { pisteClass: 'trap' });
    expect(warned).toContain('按当前水平，滑下去回不来');
    expect(warned).not.toContain('bg-piste-red');
  });

  it('asks for a level where that would change the answer, and says why there is no way', () => {
    const asked = card(run(), { pisteClass: null, trapHint: true });
    expect(asked).toContain('选了水平后，地图会标出按该水平回不来的雪道');
    expect(buttons(asked)).toEqual(['选水平', '去这里', '设为起点', '这里关了']);
    expect(asked).not.toMatch(/role="alert"|按当前水平/);
    expect(card(run({ edgeIds: [], nodeId: null, destinationId: null }), { pisteClass: null })).toContain('不在路线数据里');
    expect(card(run(), { pisteClass: 'unreachable' })).toContain('当前设置下从出发地到不了');
    const hint = (chosen: boolean) => trapsBeforeLevel(graph, home.nodeId, [], chosen);
    const saule = graph.edges.filter((e) => e.kind === 'piste' && e.name === 'Bois de Saule');
    for (const e of saule) expect([hint(false).has(e.id), hint(true).has(e.id)], e.id).toEqual([true, false]);
    for (const e of graph.edges.filter((x) => x.kind === 'piste' && x.name === 'Belvédère' && x.grade === 'blue')) expect(hint(false).has(e.id), e.id).toBe(false);
  });
});

describe('a tap on the map', () => {
  const tap = (over: Partial<InspectedFeature>): InspectedFeature => ({ kind: 'place', id: 'x', name: 'X', edgeIds: [], lon: 0, lat: 0, ...over });
  const go = (f: InspectedFeature) => destinationOfFeature(graph, destinations, f);
  const start = (f: InspectedFeature) => originOfFeature(graph, destinations, f);

  it('takes the entry of the directory first', () => {
    const arpette = destinations.find((d) => d.kind === 'piste' && d.name === 'Arpette')!;
    expect(go(tap({ kind: 'piste', destinationId: arpette.id, nodeId: arpette.endNodeId }))).toBe(arpette);
  });

  it('starts from the lower end of the piece that was tapped, never from the top of the run', () => {
    for (const e of graph.edges.filter((x) => x.kind === 'piste')) {
      const origin = start(tap({ kind: 'piste', id: e.id, primaryEdgeId: e.id, edgeIds: closureIdsForEdge(graph, e.id), destinationId: destinations.find((d) => d.edgeIds.includes(e.id))?.id ?? null }));
      if (origin?.nodeId !== e.to || origin.nodeId !== originNodeForPisteEdge(graph, e.id)) throw new Error(e.id);
    }
    expect(start(tap({ kind: 'piste', edgeIds: [run('Arpette')[0]!.id] }))!.nodeId).toBe(run('Arpette')[0]!.to);
    expect(start(tap({ kind: 'piste', edgeIds: [run('Arpette')[0]!.id] }))!.label).toBe('Arpette 途中');
    expect(start(tap({ kind: 'piste' }))).toBeNull();
  });

  it('sends every other place through the same gate, and offers no run without a top', () => {
    const summit = lift('Aiguille Rouge');
    const station = go(tap({ kind: 'station', id: `${summit.id}:top`, name: 'Aiguille Rouge', nodeId: summit.to, edgeIds: [summit.id] }))!;
    expect(station).toMatchObject({ kind: 'hub', nodeId: summit.to, name: 'Aiguille Rouge 上站' });
    const options = routeOptionsOf(DEFAULT_PROFILE, []);
    expect(gateDestination(graph, home.nodeId, station, options, at('10:30')).kind).toBe('refused');
    const tow = graph.edges.find((e) => e.kind === 'lift' && !e.isDownload && !destinations.some((d) => d.edgeIds.includes(e.id)))!;
    const unlisted = go(tap({ kind: 'lift', id: tow.id, primaryEdgeId: tow.id, nodeId: tow.from, edgeIds: closureIdsForEdge(graph, tow.id) }))!;
    expect(unlisted).toMatchObject({ kind: 'lift', nodeId: tow.from, endNodeId: tow.to });
    expect(gateDestination(graph, home.nodeId, unlisted, routeOptionsOf(DEFAULT_PROFILE, [tow.id]), at('10:30'))).toMatchObject({ kind: 'refused', reason: 'closed' });
    expect(go(tap({ kind: 'piste', nodeId: tow.from }))).toBeNull();
    expect([go(tap({ nodeId: 'nope' })), go(tap({})), start(tap({}))]).toEqual([null, null, null]);
    // Its lower station is the lift, with everything the gate asks of one.
    const tetras = byId.get('l263347888')!;
    const foot = go(tap({ kind: 'station', id: 'l263347888:bottom', name: 'Tétras', nodeId: tetras.from, primaryEdgeId: tetras.id, edgeIds: closureIdsForEdge(graph, tetras.id) }))!;
    expect(foot).toMatchObject({ kind: 'lift', name: 'Tétras', nodeId: tetras.from, endNodeId: tetras.to, edgeIds: ['l263347888'] });
    const ask = (avoidDragLifts: boolean, closed: string[] = []) => gateDestination(graph, home.nodeId, foot, { ...routeOptionsOf(DEFAULT_PROFILE, closed), avoidDragLifts }, at('10:30'));
    expect(ask(true)).toMatchObject({ kind: 'refused', reason: 'over_limit' });
    expect(ask(true, ['l263347888'])).toMatchObject({ kind: 'refused', reason: 'closed' });
    expect(ask(false, ['l263347888'])).toMatchObject({ kind: 'refused', reason: 'closed' });
    const allowed = ask(false);
    expect(allowed.kind === 'route' && allowed.liftTopWarning).toMatch(/到顶后/);
    expect(start(tap({ kind: 'station', id: `${summit.id}:top`, name: 'Aiguille Rouge', nodeId: summit.to }))).toMatchObject({ nodeId: summit.to, label: 'Aiguille Rouge 上站' });
  });
});

describe('the build', () => {
  const config = viteConfig({ command: 'build', mode: 'production', isPreview: false });
  if (config instanceof Promise) throw new Error('the config has become asynchronous');

  it('writes both numbers into the rescue page as links, and nothing of the map', () => {
    const plugins = (config.plugins ?? []).flat(9) as { name?: string; transformIndexHtml?: { handler: (html: string, ctx: { filename: string }) => string } }[];
    const page = plugins.find((p) => p?.name === 'inject-rescue-numbers')!.transformIndexHtml!.handler(read('sos.html'), { filename: `${ROOT}sos.html` });
    const link = (tel: string) => new RegExp(`<a [^>]*href="tel:${tel.replace('+', '\\+')}"[^>]*>([\\s\\S]*?)</a>`).exec(page)?.[1]?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(link('+33479078566')).toContain('+33 4 79 07 85 66');
    expect(link('112')).toContain('112');
    expect(page).not.toMatch(/%%|maplibre/);
    expect(Object.keys(config.build!.rollupOptions!.input as Record<string, string>)).toEqual(['main', 'sos']);
  });

  it('is made for browsers in which the worker of MapLibre runs, and keeps everything for the day without a network', () => {
    expect(config.build!.target).toBe('es2022');
    const source = read('vite.config.ts');
    const extensions = /globPatterns: \['\*\*\/\*\.\{([^}]+)\}'\]/.exec(source)![1]!.split(',');
    expect(extensions).toEqual(expect.arrayContaining(['js', 'mjs', 'html', 'geojson', 'pbf', 'png', 'woff2']));
    expect(source).toContain('navigateFallbackDenylist: [/\\/sos\\.html(?:$|\\?)/]');
  });

  it('ships the map, its letters and its terrain, and nothing of v2', () => {
    const count = (dir: string, end: string) => readdirSync(`${ROOT}public/${dir}`, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith(end)).length;
    expect([count('map-v3', '.geojson'), count('glyphs', '.pbf'), count('dem-v3', '.png')]).toEqual([9, 4, 22]);
    for (const gone of ['src/world', 'src/v2', 'src/components', 'src/state/meetupCard.ts', 'public/terrain-v2', 'public/stills-v2']) expect(existsSync(ROOT + gone), gone).toBe(false);
  });
});
