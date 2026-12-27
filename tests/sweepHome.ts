import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { classifyPistes } from '../src/engine/classify';
import { computeReturnToUCPA } from '../src/engine/router';
import type { MaxGrade, RouteOptions } from '../src/engine/types';
import { gateDestination, type DestinationItem } from '../src/routing/gateDestination';
import { at, graph } from './helpers';

const { destinations } = JSON.parse(readFileSync(new URL('../src/data/les-arcs-destinations.json', import.meta.url), 'utf8')) as {
  destinations: DestinationItem[];
};
const home = destinations.find((d) => d.kind === 'home')!;
/** Not only the hubs: 设为起点 can put someone at the lower end of any run. */
const STARTS = [...new Set(graph.edges.filter((e) => e.kind === 'piste').map((e) => e.to))];

/** The way home from everywhere. A line on the map never follows a run whose card says it leads nowhere, or it says so. */
export function sweepHome(maxGrade: MaxGrade, { detours, warned }: { detours: boolean; warned: boolean }) {
  it.each(['11:00', '14:50', '15:55'])(`home, ${maxGrade}, %s: stays off every trap, or says that it cannot`, (time) => {
    const options: RouteOptions = { maxGrade, includeNatur: false, equipment: 'ski', avoidDragLifts: true, closedEdgeIds: [] };
    const now = at(time);
    const traps = new Set([...classifyPistes(graph, home.nodeId, options)].filter(([, c]) => c === 'trap').map(([id]) => id));
    const crosses = (ids: readonly string[]) => ids.some((id) => traps.has(id));
    const seen = { ways: 0, detours: 0, warned: 0 };
    for (const from of STARTS) {
      const plain = computeReturnToUCPA(graph, from, options, now);
      const r = gateDestination(graph, from, home, options, now);
      const must = (ok: boolean, what: string) => {
        if (!ok) throw new Error(`${from} ${time}: ${what}`);
      };
      if (r.kind !== 'return') throw new Error(from);
      must(r.plan.status === plain.status, 'another kind of way home');
      if (r.plan.primary === null) continue;
      seen.ways++;
      must(crosses(r.plan.primary.edgeIds) === (r.trapWarning !== undefined), `crosses a trap, and says ${r.trapWarning}`);
      if (r.trapWarning !== undefined) {
        seen.warned++;
        const around = computeReturnToUCPA(graph, from, { ...options, closedEdgeIds: [...traps] }, now);
        must(around.primary === null || around.status !== plain.status, 'there was a way around');
      } else if (crosses(plain.primary!.edgeIds)) {
        seen.detours++;
        must(!/标记|关闭了/.test(JSON.stringify([r.plan.notes, r.plan.primary.notes])), 'blames a closure that nobody has marked');
      }
    }
    if (time !== '11:00') return;
    expect(seen.ways).toBeGreaterThan(maxGrade === 'green' ? 20 : 200);
    expect([seen.detours > 0, seen.warned > 0]).toEqual([detours, warned]);
  }, 60_000);
}
