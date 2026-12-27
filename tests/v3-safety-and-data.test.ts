import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classifyPistes } from '../src/engine/classify';
import { closureIdsForEdge } from '../src/engine/closures';
import { computeReturnToUCPA } from '../src/engine/router';
import type { RouteOptions } from '../src/engine/types';
import {
  gateDestination,
  originNodeForPisteEdge,
  parisNowMinutes,
  searchDestinations,
  type DestinationItem,
  type GateResult,
} from '../src/routing/gateDestination';
import { assertLegal, at, byId, graph } from './helpers';
import { ENGINE_VOICE } from './sweepGate';

/** The map data, the directory and named cases. Every destination at every level: sweep-gate-*.test.ts. */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

type Position = [number, number];
interface Feature {
  type: string;
  properties: Record<string, unknown> & { id?: string; name?: string | null; flow?: boolean; edgeIds?: string[] };
  geometry: { type: string; coordinates: unknown };
}
const LAYERS = ['buildings', 'contours', 'forests', 'lifts', 'piste-areas', 'piste-names', 'pistes', 'places', 'stations'] as const;
type Layer = (typeof LAYERS)[number];
const layers = Object.fromEntries(
  LAYERS.map((name) => [name, (JSON.parse(read(`public/map-v3/${name}.geojson`)) as { features: Feature[] }).features]),
) as Record<Layer, Feature[]>;

const catalogue = JSON.parse(read('src/data/les-arcs-destinations.json')) as { destinations: DestinationItem[] };
const { destinations } = catalogue;
const pistes = destinations.filter((d) => d.kind === 'piste');
const lifts = destinations.filter((d) => d.kind === 'lift');

const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
const MORNING = at('10:30');

const named = (kind: DestinationItem['kind'], name: string): DestinationItem[] => {
  const hits = destinations.filter((d) => d.kind === kind && d.name === name);
  if (hits.length === 0) throw new Error(`no ${kind} called ${name}`);
  return hits;
};
const hub = (id: string) => destinations.find((d) => d.hubId === id)!;
const go = (dest: DestinationItem, o: RouteOptions, now = MORNING, from = 'ucpa-1600') => gateDestination(graph, from, dest, o, now);
const reasonOf = (r: GateResult) => (r.kind === 'refused' ? r.reason : r.kind);

/* ------------------------------- the map --------------------------------- */

describe('public/map-v3', () => {
  it('holds exactly the nine layers, each a sound FeatureCollection', () => {
    expect(readdirSync(new URL('../public/map-v3', import.meta.url)).sort()).toEqual(LAYERS.map((l) => `${l}.geojson`));
    const flat = (c: unknown): Position[] =>
      typeof (c as Position)[0] === 'number' ? [c as Position] : (c as unknown[]).flatMap(flat);
    for (const name of LAYERS) {
      expect(layers[name].length, name).toBeGreaterThan(0);
      for (const { type, geometry: g, properties } of layers[name]) {
        const where = `${name} ${JSON.stringify(properties)}`;
        if (type !== 'Feature') throw new Error(where);
        const points = flat(g.coordinates);
        if (points.length === 0 || points.some((p) => p.length !== 2 || !p.every(Number.isFinite))) throw new Error(`bad position: ${where}`);
        const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? (g.coordinates as unknown[]) : [];
        if ((lines as Position[][]).some((l) => l.length < 2)) throw new Error(`degenerate line: ${where}`);
        const rings = g.type === 'Polygon' ? (g.coordinates as Position[][]) : [];
        if (rings.some((r) => r.length < 4 || String(r[0]) !== String(r.at(-1)))) throw new Error(`open ring: ${where}`);
      }
    }
  });

  it('has no whitespace that nobody can type, in any layer or in the directory', () => {
    const files = [...LAYERS.map((l) => `public/map-v3/${l}.geojson`), 'src/data/les-arcs-destinations.json'];
    for (const f of files) expect(read(f), f).not.toMatch(/[^\S ]/);
  });

  it('gives the Vanoise Express one label, two terminals and no arrow', () => {
    const cables = layers.lifts.filter((f) => f.properties.name?.startsWith('Vanoise Express')).map((f) => f.properties);
    expect(cables).toHaveLength(2);
    for (const c of cables) {
      expect(c).toMatchObject({ name: 'Vanoise Express', flow: false, routable: false, edgeIds: [] });
      expect(c.note).toBe('跨山谷往返 La Plagne（需 Paradiski 通票，本图不含对岸路线）');
    }
    expect(cables.map((c) => c.labelHidden).sort()).toEqual([false, true]);
    const stations = layers.stations.filter((f) => f.properties.liftName === 'Vanoise Express').map((f) => f.properties);
    expect(stations).toHaveLength(4);
    expect(stations.every((s) => s.role === 'terminal' && s.nodeId === null)).toBe(true);
    expect(stations.filter((s) => !s.labelHidden)).toHaveLength(2);
    expect(destinations.some((d) => d.name.startsWith('Vanoise Express'))).toBe(false);
  });

  it('draws arrows only where the direction is known', () => {
    for (const { properties: p } of layers.lifts) {
      if (p.flow && (p.eleMax as number) - (p.eleMin as number) < 3) throw new Error(`level lift with an arrow: ${p.id}`);
    }
    const carpet = layers.lifts.find((f) => f.properties.id === 'osm-1152407522')!;
    expect(carpet.properties.flow).toBe(false);
    // Its OSM order, not the order the DEM would like.
    const osm = JSON.parse(read('data/raw-cache/les-arcs-overpass.json')) as { elements: { type: string; id: number; lon: number; lat: number; nodes: number[] }[] };
    const way = osm.elements.find((e) => e.type === 'way' && e.id === 1152407522)!;
    const first = osm.elements.find((e) => e.type === 'node' && e.id === way.nodes[0])!;
    const [lon, lat] = (carpet.geometry.coordinates as Position[])[0]!;
    expect(Math.abs(lon - first.lon) + Math.abs(lat - first.lat)).toBeLessThan(3e-6);
    for (const { properties: p } of layers.pistes) {
      if (p.edgeIds!.length === 0 && p.flow && (p.dropM as number) < 3) throw new Error(`level piste with an arrow: ${p.id}`);
    }
    // The neighbouring run goes the other way, whatever the DEM says.
    expect(layers.pistes.find((f) => f.properties.id === 'osm-971113612')!.properties.flow).toBe(false);
  });

  it('prints heights next to surveyed peaks and Col de la Chal, never next to a village', () => {
    for (const { properties: p } of layers.places) {
      expect(p.showEle, String(p.name)).toBe(p.kind === 'peak' || p.id === 'col-de-la-chal');
    }
    const villages = ['UCPA 1600', 'Arc 1600', 'Arc 1800', 'Arc 1950', 'Arc 2000', 'Plan Peisey', 'Vallandry', 'Villaroger'];
    for (const name of villages) expect(layers.places.filter((f) => f.properties.name === name).map((f) => f.properties.showEle), name).toEqual([false]);
    const peak = (name: string) => layers.places.find((f) => f.properties.kind === 'peak' && f.properties.name === name)!.properties.ele;
    expect([peak('Aiguille Rouge'), peak('Mont Pourri'), peak('Aiguille Grive')]).toEqual([3226, 3779, 2732]);
  });

  it('rounds the heights of stations to ten metres', () => {
    for (const { properties: p } of layers.stations) expect(p.eleDisplayM).toBe(Math.round((p.eleM as number) / 10) * 10);
  });

  it('has one point and one height for a place, on the map and in the directory', () => {
    const places = layers.places.filter((f) => ['home', 'hub', 'village'].includes(f.properties.kind as string));
    expect(places).toHaveLength(10);
    for (const { properties: p, geometry } of places) {
      const d = destinations.find((x) => x.id === (p.hubId ? `hub:${p.hubId}` : `village:${p.id}`))!;
      expect({ name: d.name, at: [d.lon, d.lat], ele: d.eleM, node: d.nodeId }).toEqual({ name: p.name, at: geometry.coordinates, ele: p.ele, node: p.nodeId });
    }
    const text = JSON.stringify([layers.places, catalogue]);
    expect(text).not.toContain('3190');
    expect(hub('aiguille-rouge-summit').subtitle).toContain('3226');
  });

  it('leads from any edge id to its feature without a search, and agrees with the graph', () => {
    const owner = new Map([...layers.pistes, ...layers.lifts].flatMap((f) => f.properties.edgeIds!.map((id) => [id, f] as const)));
    const drawable = graph.edges.filter((e) => e.kind === 'piste' || e.kind === 'lift');
    expect(owner.size).toBe(drawable.length);
    for (const e of drawable) {
      const f = owner.get(e.id);
      if (f?.properties.id !== e.id.split('~')[0]) throw new Error(`${e.id} is not on ${f?.properties.id}`);
      if (e.kind === 'piste' && f!.properties.grade !== e.grade) throw new Error(`${e.id}: grade`);
    }
  });

  it('colours an area like the run on it, or not at all', () => {
    for (const { properties: p } of layers['piste-areas']) expect(p.surface).toBe(p.grade === null ? 'neutral' : 'graded');
    expect(layers['piste-areas'].some((f) => f.properties.surface === 'neutral')).toBe(true);
    const area = (osmId: number) => layers['piste-areas'].find((f) => f.properties.osmId === osmId)!.properties.grade;
    expect(area(226836589)).toBe('natur'); // Bois de l'Ours: black in OSM, ungroomed in the graph
  });
});

/* ----------------------------- the directory ------------------------------ */

describe('les-arcs-destinations.json', () => {
  it('lists runs that go down, and no fragments', () => {
    expect(pistes.length).toBeGreaterThan(100);
    for (const d of pistes) {
      const [top, bottom] = [nodeById.get(d.nodeId)!, nodeById.get(d.endNodeId!)!];
      if (!(d.nodeId !== d.endNodeId && d.eleStart! > d.eleEnd! && top.ele > bottom.ele)) throw new Error(`does not go down: ${d.id}`);
      if (d.lengthM! < 150 || d.dropM! < 15) throw new Error(`fragment: ${d.id} ${d.lengthM} m, ${d.dropM} m`);
    }
  });

  it('leaves out the tows that lead nowhere, but keeps them on the map', () => {
    for (const name of ['Éterlou', 'Lac des Combes']) {
      expect(destinations.some((d) => d.name === name), name).toBe(false);
      expect(layers.lifts.some((f) => f.properties.name === name), name).toBe(true);
    }
  });

  it('covers the same pieces as one closed sign', () => {
    for (const d of [...pistes, ...lifts]) expect([...d.edgeIds].sort(), d.id).toEqual(closureIdsForEdge(graph, d.edgeIds[0]!).sort());
  });

  it('keeps every entry complete, unique and on the graph', () => {
    expect(new Set(destinations.map((d) => d.id)).size).toBe(destinations.length);
    const fields = ['aerialway', 'dropM', 'edgeIds', 'eleEnd', 'eleM', 'eleStart', 'endNodeId', 'grade', 'hubId', 'id', 'kind', 'lat', 'lengthM', 'lon', 'name', 'nodeId', 'search', 'subtitle'];
    for (const d of destinations) {
      expect(Object.keys(d).sort(), d.id).toEqual(fields);
      expect(nodeById.has(d.nodeId) && (d.endNodeId === null || nodeById.has(d.endNodeId)), d.id).toBe(true);
      expect(d.search, d.id).not.toContain('一侧');
    }
  });
});

/* ---------------------------- by name ------------------------------------- */

describe('gateDestination: by name', () => {
  const BLUE: RouteOptions = { maxGrade: 'blue' };
  const BLUE_WITH_TOWS: RouteOptions = { maxGrade: 'blue', avoidDragLifts: false };

  it.each([
    ['piste', 'Bois de Saule'],
    ['piste', 'Tommelet'],
    ['lift', 'Tommelet'],
    ['lift', 'Millerette'],
    ['lift', 'Grand Col'],
    ['piste', 'Grand Col'],
    ['lift', 'Rhonaz'],
    ['piste', 'Rhonaz'],
    ['lift', 'Premiers Virages'],
    ['lift', 'Rhodos'],
    ['piste', 'Rhodos'],
    ['piste', 'Aiguille Rouge'],
  ] as const)('keeps a blue skier away from the %s %s', (kind, name) => {
    for (const d of named(kind, name)) for (const from of ['ucpa-1600', 'arc-1800-mille8', 'arc-2000-bowl']) expect(go(d, BLUE, MORNING, from).kind, d.id).toBe('refused');
  });

  const HOME_AGAIN = ['on_time', 'tight', 'walk_home', 'navette', 'home'];
  const CAREFUL: RouteOptions = { maxGrade: 'blue', avoidDragLifts: true };
  const classes = classifyPistes(graph, 'ucpa-1600', CAREFUL);

  it.each([
    ['piste', 'Arpette'], // 6.1 km with 354 m of side branches that nothing leads to
    ['lift', 'Comborcière'], // the shortest way there cuts across a trap
    ['piste', 'Belvédère'], // the same
  ] as const)('leads a blue skier from UCPA to the %s %s, past every trap, and home again', (kind, name) => {
    for (const d of named(kind, name).filter((x) => x.grade === null || x.grade === 'blue')) {
      const r = go(d, CAREFUL);
      if (r.kind !== 'route') throw new Error(`${d.id}: ${reasonOf(r)}`);
      expect(r.route.edgeIds.length).toBeGreaterThan(0);
      assertLegal(r.route, 'ucpa-1600', d.nodeId, CAREFUL);
      for (const edge of [...r.route.edgeIds, ...(r.descent?.edgeIds ?? [])].map((id) => byId.get(id)!)) {
        if (edge.kind === 'piste') expect(classes.get(edge.id), `${edge.id} ${edge.name}`).toBe('safe');
      }
      expect(HOME_AGAIN).toContain(r.returnPlan.status);
      expect(r.returnPlan.primary?.usesDownload).toBe(false);
    }
  });

  it('forgives a side branch only when it is out of reach, never when it is a trap, closed or harder', () => {
    const arpette = named('piste', 'Arpette')[0]!;
    const own = arpette.edgeIds.map((id) => classes.get(id));
    expect(new Set(own)).toEqual(new Set(['safe', 'unreachable']));
    const add = (name: string, grade: string) => {
      const extra = graph.edges.find((e) => e.kind === 'piste' && e.name === name && e.grade === grade)!.id;
      return reasonOf(go({ ...arpette, edgeIds: [...arpette.edgeIds, extra] }, CAREFUL));
    };
    expect(add('Bois de Saule', 'blue')).toBe('trap');
    expect(add('Secret', 'red')).toBe('over_limit');
    expect(go({ ...arpette, edgeIds: [...arpette.edgeIds, 'nope'] }, CAREFUL).kind).toBe('refused');
    const side = arpette.edgeIds.find((id) => classes.get(id) === 'unreachable')!;
    expect(reasonOf(go(arpette, { ...CAREFUL, closedEdgeIds: [side] }))).toBe('closed');
    // Only side branches and nothing else: there is no run to ski.
    expect(reasonOf(go({ ...arpette, edgeIds: [side] }, CAREFUL))).toBe('unreachable');
  });

  it('goes around a trap without forgetting what the skier has marked closed', () => {
    const lift = named('lift', 'Comborcière')[0]!;
    const first = go(lift, CAREFUL);
    if (first.kind !== 'route') throw new Error('no route');
    let around = 0;
    for (const id of first.route.edgeIds.filter((x) => ['piste', 'lift'].includes(byId.get(x)!.kind))) {
      const closed = closureIdsForEdge(graph, id);
      const r = go(lift, { ...CAREFUL, closedEdgeIds: closed });
      if (r.kind !== 'route') {
        // Nobody marked the traps closed, so no refusal may say so.
        if (r.kind === 'refused' && r.reason === 'trap') expect(r.message).not.toContain('标记');
        continue;
      }
      around++;
      expect(r.route.edgeIds.filter((x) => closed.includes(x) || classes.get(x) === 'trap')).toEqual([]);
    }
    expect(around).toBeGreaterThan(0);
  });

  it('explains every refusal in its own words, without the voice of the engine and without a harder level', () => {
    // Late in the day, when lifts are closing. The morning, at every level: sweepGate.ts.
    for (const d of destinations) {
      const r = go(d, CAREFUL, at('15:40'));
      if (r.kind === 'refused') expect(r.message, d.id).not.toMatch(ENGINE_VOICE);
    }
  });

  it('keeps a blue skier away from the summit, and says that the ride down is a guess', () => {
    expect(reasonOf(go(hub('aiguille-rouge-summit'), BLUE))).toBe('unverified_download');
  });

  it('refuses the traps even to a blue skier who takes drag lifts', () => {
    for (const d of [...named('piste', 'Bois de Saule'), ...named('lift', 'Millerette'), ...named('lift', 'Grand Col')]) {
      expect(reasonOf(go(d, BLUE_WITH_TOWS)), d.id).toBe('trap');
    }
  });

  it('never leads a blue skier to the top of a harder run, and never suggests a harder level', () => {
    const harder = pistes.filter((d) => !['green', 'blue'].includes(d.grade!));
    expect(harder.length).toBeGreaterThan(34);
    for (const d of harder) {
      const r = go(d, BLUE);
      expect(reasonOf(r), d.id).toBe('over_limit');
      expect(r.kind === 'refused' && r.message).toMatch(/^这条是.+，超出当前选择的水平。$/);
    }
  });

  it('warns when a lift can be reached but not ridden', () => {
    const r = go(named('lift', 'Aiguille Rouge')[0]!, BLUE);
    expect(r).toMatchObject({ kind: 'route', liftTopWarning: '仅导航至下站：到顶后按当前水平没有核实过的回程。' });
    const fine = go(named('lift', 'Vagère')[0]!, BLUE);
    expect(fine).toMatchObject({ kind: 'route', liftTopWarning: null });
  });

  it('plans the way home with the planner for the way home, at any hour', () => {
    const home = destinations.find((d) => d.kind === 'home')!;
    for (const now of [MORNING, at('16:30'), at('22:00')]) {
      expect(go(home, BLUE, now, 'arc-1800-mille8')).toEqual({ kind: 'return', plan: computeReturnToUCPA(graph, 'arc-1800-mille8', BLUE, now) });
    }
  });

  it('sends nobody out after dark, nor with a broken clock', () => {
    const vagere = named('lift', 'Vagère')[0]!;
    for (const now of [at('16:20'), at('16:30'), at('23:00'), NaN]) expect(reasonOf(go(vagere, BLUE, now))).toBe('after_dark');
    for (const d of destinations) if (d.kind !== 'home') expect(reasonOf(go(d, { maxGrade: 'black' }, at('16:30'))), d.id).toBe('after_dark');
  });

  it('refuses late in the day what it allows in the morning', () => {
    const far = hub('arc-2000-bowl');
    expect(go(far, BLUE).kind).toBe('route');
    for (let now = at('15:00'); now < at('16:20'); now += 10) {
      const r = go(far, BLUE, now);
      if (r.kind === 'route') expect(now + r.route.minutesRange[1]).toBeLessThan(at('16:20'));
      if (now >= at('16:00')) expect(r.kind).toBe('refused');
    }
  });

  it('believes a closed sign', () => {
    const lift = named('lift', 'Vagère')[0]!;
    expect(reasonOf(go(lift, { ...BLUE, closedEdgeIds: lift.edgeIds }))).toBe('closed');
    const run = pistes.find((d) => go(d, BLUE).kind === 'route')!;
    expect(reasonOf(go(run, { ...BLUE, closedEdgeIds: [run.edgeIds[0]!] }))).toBe('closed');
  });

  it('leads to no run whose own way down is broken: Écureuils hangs on a connector under another sign', () => {
    const run = destinations.find((d) => d.id === 'piste:p1080295481')!;
    const all: RouteOptions = { maxGrade: 'black', includeNatur: true, avoidDragLifts: true };
    const open = go(run, all);
    if (open.kind !== 'route') throw new Error(reasonOf(open));
    const connectors = open.descent!.edgeIds.filter((id) => !run.edgeIds.includes(id));
    expect(connectors).toEqual(['p1544590172']);
    // Its own pieces are all open, its top can be reached and its bottom has a way home. Only the run does not lead down.
    expect(go(run, { ...all, closedEdgeIds: connectors })).toMatchObject({ kind: 'refused', reason: 'unreachable' });
  });

  it('skis the run it was asked for in the time that is left', () => {
    let checked = 0;
    for (const run of pistes.filter((_, i) => i % 2 === 0)) {
      const r = go(run, CAREFUL, at('14:30'));
      if (r.kind !== 'route') continue;
      checked++;
      expect(r.descent, run.id).toMatchObject({ ok: true, to: run.endNodeId });
      expect(r.descent!.edgeIds.filter((id) => classes.get(id) === 'trap'), run.id).toEqual([]);
      expect(at('14:30') + r.route.minutesRange[1] + r.descent!.minutesRange[1]).toBeLessThan(at('16:20'));
    }
    expect(checked).toBeGreaterThan(3);
  });

  it('speaks like a sign, not like a system', () => {
    for (const now of [MORNING, at('15:40'), at('16:30'), at('20:00')]) for (const d of destinations) {
      const r = go(d, BLUE, now);
      if (r.kind === 'refused' && /拦截|提供|规划|如需/.test(r.message)) throw new Error(`${d.id}: ${r.message}`);
    }
    // Between the last departure and sunset it is late, but not dark.
    const says = (now: string) => { const r = go(hub('arc-2000-bowl'), BLUE, at(now)); return r.kind === 'refused' ? r.message : ''; };
    expect([says('16:30').slice(0, 3), says('16:50').slice(0, 3)]).toEqual(['太晚了', '天黑了']);
  });

  it('says no to an entry it cannot check', () => {
    const run = pistes.find((d) => go(d, BLUE).kind === 'route')!;
    expect(go({ ...run, edgeIds: [] }, BLUE).kind).toBe('refused');
    expect(go({ ...run, edgeIds: ['nope'] }, BLUE).kind).toBe('refused');
    expect(go({ ...named('lift', 'Vagère')[0]!, edgeIds: [] }, BLUE).kind).toBe('refused');
    expect(reasonOf(go(hub('arc-1600-front'), BLUE, MORNING, 'nowhere'))).toBe('unknown_place');
  });
});

/* ------------------------------ helpers ----------------------------------- */

describe('origin, search and clock', () => {
  it('starts from the downhill end of a piste', () => {
    for (const e of graph.edges.filter((x) => x.kind === 'piste')) expect(originNodeForPisteEdge(graph, e.id)).toBe(byId.get(e.id)!.to);
    expect(originNodeForPisteEdge(graph, 'nope')).toBeNull();
    expect(originNodeForPisteEdge(graph, lifts[0]!.edgeIds[0]!)).toBeNull();
  });

  it('ranks names before everything else', () => {
    const search = (q: string) => searchDestinations(destinations, q).map((d) => d.name);
    const hits = search('1600');
    expect(hits.slice(0, 2).sort()).toEqual(['Arc 1600', 'UCPA 1600']);
    expect(hits.length).toBeLessThan(20); // not the whole front side
    expect(search('Arc')[0]).toMatch(/^Arc/);
    expect(search('rouge')[0]).toMatch(/^Aiguille Rouge/);
    // A synthetic list: the subtitle match comes first in the input and last in the result.
    const base = destinations[0]!;
    const list = [
      { ...base, id: 'c', name: 'Grizzly', search: 'grizzly 1600' },
      { ...base, id: 'b', name: 'Arc 1600', search: 'arc 1600' },
      { ...base, id: 'a', name: '1600 Express', search: '1600 express' },
    ];
    expect(searchDestinations(list, '1600').map((d) => d.id)).toEqual(['a', 'b', 'c']);
  });

  it('ignores case, accents and punctuation', () => {
    const ids = (q: string) => searchDestinations(destinations, q).map((d) => d.id);
    expect(ids('ecureuils').length).toBeGreaterThan(0);
    expect(ids('ÉCUREUILS')).toEqual(ids('ecureuils'));
    expect(ids('pre saint esprit')).toEqual(ids('Pré-Saint-Esprit'));
    expect(ids("bois de l'ours")).toEqual(ids('Bois de l’Ours'));
    expect(ids('  ')).toEqual([]);
    // Built in Python, searched in TypeScript: both must fold alike.
    for (const d of destinations) expect(ids(d.name), d.name).toContain(d.id);
    for (const d of destinations) expect(searchDestinations([{ ...d, name: '' }], d.name), d.name).toHaveLength(1);
  });

  it('reads the clock in Paris, winter and summer', () => {
    expect(parisNowMinutes(Date.UTC(2026, 11, 27, 9, 30))).toBe(at('10:30'));
    expect(parisNowMinutes(Date.UTC(2026, 11, 27, 23, 5))).toBe(at('00:05'));
    expect(parisNowMinutes(Date.UTC(2026, 6, 1, 8, 30))).toBe(at('10:30'));
    expect(parisNowMinutes()).toBeGreaterThanOrEqual(0);
  });
});

/* ------------------------------ offline ----------------------------------- */

describe('the first day without a network', () => {
  const config = read('vite.config.ts');
  const files = (dir: string) => readdirSync(new URL(`../public/${dir}`, import.meta.url), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name);

  it('precaches the map, the lettering, the terrain and the worker', () => {
    const extensions = /globPatterns: \['\*\*\/\*\.\{([^}]+)\}'\]/.exec(config)![1]!.split(',');
    expect(extensions).toEqual(['js', 'mjs', 'css', 'html', 'svg', 'png', 'webp', 'json', 'geojson', 'pbf', 'woff2', 'txt']);
    expect(files('dem-v3').filter((f) => f.endsWith('.png'))).toHaveLength(22);
    expect(files('glyphs').filter((f) => f.endsWith('.pbf'))).toHaveLength(4);
    expect(config).toContain('maximumFileSizeToCacheInBytes: 10 * 1024 * 1024');
  });

  it('keeps the rescue page a page of its own', () => {
    expect(config).toContain('navigateFallbackDenylist: [/\\/sos\\.html(?:$|\\?)/]');
    expect(config).toContain("sos: fileOf('./sos.html')");
    expect(config).toContain('injectRescueNumbers(),');
  });

  it('shows SOS bottom left, outside React, and never hides it', () => {
    const html = read('index.html');
    expect(html).toMatch(/<\/noscript>\s*<a id="static-sos-link" href="sos\.html">SOS<\/a>/);
    // A browser that cannot read the app says so, with and without scripts, and only once.
    const notice = '地图载入中。打不开就更新系统或换浏览器；求助在左下角。';
    expect(/<div id="root"><p [^>]*>([^<]*)<\/p><\/div>/.exec(html)![1]).toBe(notice);
    expect(/<noscript>([\s\S]*?)<\/noscript>/.exec(html)![1]).toMatch(new RegExp(`#root \\{ display: none; \\}[\\s\\S]*${notice}`));
    expect(html.match(/#static-sos-link \{/g)).toHaveLength(1);
    const rule = /#static-sos-link \{([^}]*)\}/.exec(html)![1]!;
    expect(rule).toMatch(/left: max\(env\(safe-area-inset-left, 0px\) \+ 14px, 14px\)/);
    expect(rule).toMatch(/bottom: max\(env\(safe-area-inset-bottom, 0px\) \+ 14px, 14px\)/);
    expect(rule).not.toMatch(/display: none|right:|radius|shadow|blur/);
    for (const line of ['background: #f7f5f0;', 'border: 1px solid #121c26;', 'min-width: 44px;', 'min-height: 44px;']) expect(rule).toContain(line);
    expect(html).not.toContain('stills-v2');
  });
});
