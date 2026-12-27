import { readFileSync } from 'node:fs';
import { toMinutes } from '../src/engine/router';
import type { MaxGrade, RouteOptions, RouteResult, SkiDisplay, SkiEdge, SkiGraph } from '../src/engine/types';

const load = <T>(p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8')) as T;
export const graph = load<SkiGraph>('../src/data/les-arcs-graph.json');
export const display = load<SkiDisplay>('../src/data/les-arcs-display.json');

export const byId = new Map(graph.edges.map((e) => [e.id, e]));
export const edgesOf = (r: RouteResult) => r.edgeIds.map((id) => byId.get(id)!);
export const lift = (name: string): SkiEdge => {
  const hits = graph.edges.filter((e) => e.kind === 'lift' && !e.isDownload && e.name === name);
  if (hits.length !== 1) throw new Error(`${name}: ${hits.length} lifts`);
  return hits[0]!;
};
export const names = (r: RouteResult) => edgesOf(r).map((e) => e.name);
export const at = (hhmm: string) => toMinutes(hhmm);

export const GRADES: MaxGrade[] = ['green', 'blue', 'red', 'black'];
export const RANK = { green: 0, blue: 1, red: 2, black: 3, natur: 4, unknown: 99 };
export const WHITELIST = ['Aiguille Rouge', 'Varet', 'Transarc I', 'Transarc II', 'Cabriolet', 'Dahu', 'Télévillage', "Funiculaire Les Arcs' Express"];
export const HUBS = ['ucpa-1600', 'arc-1600-front', 'arc-1800-mille8', 'arc-1950', 'arc-2000-bowl', 'col-de-la-chal', 'plan-peisey', 'aiguille-rouge-summit', 'villaroger-base'];

/**
 * Every rule a route must respect, checked on raw edges rather than on the router's own summary.
 * Plain throws instead of expect(): this runs on thousands of routes.
 */
export function assertLegal(r: RouteResult, from: string, to: string, o: RouteOptions) {
  const must = (ok: boolean, what: string, e?: SkiEdge) => {
    if (!ok) throw new Error(`${from} -> ${to} ${JSON.stringify(o)}: ${what} at ${e?.id} ${e?.name}`);
  };
  const nodeOf = (p: string) => graph.hubs.find((h) => h.id === p)?.nodeId ?? p;
  const closed = (o.closedEdgeIds ?? []).map((id) => id.split('~')[0]);
  let here = nodeOf(from);
  for (const e of edgesOf(r)) {
    must(e.from === here, 'broken chain', e);
    here = e.to;
    if (e.kind === 'piste') {
      must(RANK[e.grade!] <= (o.includeNatur && o.maxGrade === 'black' ? RANK.natur : RANK[o.maxGrade]), 'grade leak', e);
      must(e.direction === 'verified' && e.dropM >= -6, 'uphill or unverified piste', e);
      must(!o.transportOnly, 'piste on a transport-only route', e);
      must(RANK[o.maxGrade] >= RANK.red || (e.groomed !== 'no' && !e.mogul), 'ungroomed run under a blue ceiling', e);
    }
    if (e.kind === 'lift') {
      must(e.liftType !== 'unknown' && e.liftType !== 'magic_carpet', 'lift type', e);
      must(o.avoidDragLifts === false || e.liftType !== 'drag_lift', 'drag lift leak', e);
      must(!e.isDownload || (o.allowPedestrianDownload === true && WHITELIST.includes(e.name ?? '')), 'download leak', e);
    }
    must(e.kind !== 'navette' || o.allowNavetteFallback === true, 'bus leak', e);
    must(!closed.includes(e.id.split('~')[0]!), 'closed edge used', e);
  }
  must(here === nodeOf(to), 'wrong destination');
}

/** The slow-end clock, written down a second time on purpose: tests must not borrow the engine's own arithmetic. */
export function slowMinutes(e: SkiEdge, o: RouteOptions): number {
  const pace = { green: 100, blue: 160, red: 240, black: 300 }[o.maxGrade];
  if (e.kind === 'lift') return (e.minutes! + 4) * 1.4;
  if (e.kind === 'navette') return (e.minutes! + 15) * 1.4;
  if (e.kind === 'walk') return e.minutes! * 1.4;
  return (e.lengthM / pace) * (e.mogul ? 1.6 : 1) * 1.4;
}
