import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { classifyPistes, isUnverifiedDownloadRoute } from '../src/engine/classify';
import { computeReturnToUCPA, findRoute } from '../src/engine/router';
import type { MaxGrade, RouteOptions } from '../src/engine/types';
import { gateDestination, type DestinationItem } from '../src/routing/gateDestination';
import { assertLegal, at, edgesOf, graph, RANK } from './helpers';

const { destinations } = JSON.parse(readFileSync(new URL('../src/data/les-arcs-destinations.json', import.meta.url), 'utf8')) as {
  destinations: DestinationItem[];
};
const STARTS = ['ucpa-1600', 'arc-1800-mille8', 'arc-2000-bowl'];
const NOW = at('10:30');
/** The router comforts, exclaims, and may point to a harder level. The gate does not. */
export const ENGINE_VOICE = /没关系|改天|[！…]|改成|试试|提高/;
const GETS_HOME = ['on_time', 'tight', 'walk_home', 'navette', 'home'];

/**
 * Every destination under one ceiling, with and without drag lifts, from every start. One file per ceiling, so they run in
 * parallel. `atLeast`: routes per start, so that the sweep cannot pass by refusing everything.
 */
export function sweepGate(maxGrade: MaxGrade, atLeast: number) {
  it.each([true, false])(`gate, ${maxGrade}, avoidDragLifts %s: no trap, no harder run, no guess, and a way home`, (avoidDragLifts) => {
    const o: RouteOptions = { maxGrade, avoidDragLifts };
    for (const from of STARTS) {
      const classes = classifyPistes(graph, from, o);
      let allowed = 0;
      for (const d of destinations) {
        const r = gateDestination(graph, from, d, o, NOW);
        const must = (ok: boolean, what: string) => {
          if (!ok) throw new Error(`${from} -> ${d.id} ${d.name} ${JSON.stringify(o)}: ${what}`);
        };
        must((r.kind === 'return') === (d.kind === 'home'), 'home has its own planner, and only home');
        must(r.kind !== 'refused' || r.message.length > 5, 'unexplained refusal');
        must(r.kind !== 'refused' || !ENGINE_VOICE.test(r.message), 'not the words of the gate');
        if (r.kind !== 'route') continue;
        allowed++;
        assertLegal(r.route, from, d.nodeId, o);
        for (const e of edgesOf(r.route)) {
          if (e.kind !== 'piste') continue;
          must(classes.get(e.id) !== 'trap', `trap ${e.id}`);
          must(classes.get(e.id) === 'safe' && RANK[e.grade!] <= RANK[maxGrade], `over the limit ${e.id}`);
        }
        if (d.kind === 'piste') {
          // A side branch that nothing leads to is allowed. A trap, a harder piece or a closed one never is.
          const own = d.edgeIds.map((id) => classes.get(id));
          must(own.includes('safe') && own.every((c) => c === 'safe' || c === 'unreachable'), 'the run itself is not safe');
          const down = findRoute(graph, d.nodeId, d.endNodeId!, o);
          must(down.ok, 'the run does not lead from its top to its bottom');
          must(down.edgeIds.every((id) => classes.get(id) !== 'trap'), 'a trap on the way down the run');
        }
        // The far end of the visit, worked out here again rather than taken from the gate.
        const end = d.kind === 'piste' ? d.endNodeId! : d.nodeId;
        must(!isUnverifiedDownloadRoute(graph, r.route, o), 'unverified download');
        must(!isUnverifiedDownloadRoute(graph, { ...r.route, to: end }, o), 'unverified download from the far end');
        for (const home of [r.returnPlan, computeReturnToUCPA(graph, end, o, NOW + r.route.minutesRange[1])]) {
          must(GETS_HOME.includes(home.status), `no way home: ${home.status}`);
          must(!home.primary?.usesDownload, 'home by an unverified ride down');
        }
      }
      expect(allowed, `${maxGrade} from ${from}`).toBeGreaterThanOrEqual(atLeast);
    }
  }, 60_000);
}
