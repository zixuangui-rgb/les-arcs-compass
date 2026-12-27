import { expect, it } from 'vitest';
import { findRoute, reachableFrom } from '../src/engine/router';
import type { MaxGrade, RouteOptions } from '../src/engine/types';
import { HUBS, assertLegal, graph } from './helpers';

const VARIANTS: Omit<RouteOptions, 'maxGrade'>[] = [
  {},
  { equipment: 'snowboard', avoidDragLifts: true },
  { avoidDragLifts: false, allowPedestrianDownload: true, allowNavetteFallback: true },
];

/** All pairs of hubs and lift stations under one ceiling. One file per ceiling, so they run in parallel. */
export function sweep(maxGrade: MaxGrade, atLeast: number) {
  it(`never leaks a grade, drag lift, natur run, download or bus: all station pairs, ${maxGrade}`, () => {
    const places = [...HUBS, ...new Set(graph.edges.filter((e) => e.kind === 'lift').flatMap((e) => [e.from, e.to]))];
    const nodeOf = (p: string) => graph.hubs.find((h) => h.id === p)?.nodeId ?? p;
    let ok = 0;
    for (const [i, from] of places.entries()) {
      const reach = VARIANTS.map((v) => reachableFrom(graph, from, { maxGrade, ...v }));
      for (const [j, to] of places.entries()) {
        if (from === to) continue;
        const v = (i + j) % VARIANTS.length;
        const o = { maxGrade, ...VARIANTS[v]! };
        const r = findRoute(graph, from, to, o);
        // Independent oracle: a plain flood fill must agree on whether a route exists.
        if (r.ok !== reach[v]!.has(nodeOf(to))) throw new Error(`${from} -> ${to}: search and flood fill disagree`);
        if (r.ok) {
          ok++;
          assertLegal(r, from, to, o);
        } else if (r.steps.length > 0 || r.failure!.message.length < 6) throw new Error(`${from} -> ${to}: unexplained failure`);
      }
    }
    expect(ok).toBeGreaterThan(atLeast);
  }, 60_000);
}
