import { describe, expect, it } from 'vitest';
import { HOME_BY, computeReturnToUCPA, planningClose, toMinutes } from '../src/engine/router';
import type { RouteOptions } from '../src/engine/types';
import { HUBS, assertLegal, edgesOf, graph, slowMinutes } from './helpers';

const places = [...new Set([...HUBS, ...graph.edges.filter((e) => e.kind === 'lift').flatMap((e) => [e.from, e.to])])];
const times = ['12:00', '14:30', '15:10', '15:30', '15:45', '16:00', '16:15', '16:21', '17:30', '21:00', '22:30'].map(toMinutes);

/** Gate 2, C1-C3, for every hub and station: replays each plan on an independent slow clock. */
describe('every way home, all afternoon', () => {
  for (const maxGrade of ['blue', 'red'] as const)
    it(`never boards a lift late or skis into the dark: ${maxGrade}`, () => {
      const o: RouteOptions = { maxGrade };
      const seen = new Map<string, number>();
      for (const from of places)
        for (const now of times) {
          const p = computeReturnToUCPA(graph, from, o, now);
          const what = `${from} ${now} ${p.status}`;
          const must = (ok: boolean, why: string) => {
            if (!ok) throw new Error(`${what}: ${why}`);
          };
          seen.set(p.status, (seen.get(p.status) ?? 0) + 1);
          must((p.backup === null) === (p.backupKind === null), 'unlabelled backup');
          const usable = ['on_time', 'tight', 'walk_home', 'navette'].includes(p.status);
          must((p.primary !== null) === usable, 'primary does not match status');
          if (!usable) {
            must(p.latestDepartureMinutes === null, 'deadline without a plan');
            must(p.status === 'home' || p.notes.join().includes('+33 (0)4 79 07 85 66'), 'no rescue number');
            must(p.status === 'home' || p.notes.join().includes('112'), 'no 112');
          }
          must(p.latestDepartureMinutes === null || p.latestDepartureMinutes >= now, 'deadline in the past');
          for (const r of [p.primary, p.backup]) {
            if (!r) continue;
            assertLegal(r, from, 'ucpa-1600', { ...o, allowPedestrianDownload: true, allowNavetteFallback: true });
            must(!(now > HOME_BY && r.pisteM > 0), 'skiing after dusk');
            const path = edgesOf(r);
            const lastRun = path.map((e) => e.kind).lastIndexOf('piste');
            let clock = now;
            for (const [i, e] of path.entries()) {
              const late = p.backupKind === 'ski_late' && r === p.backup;
              if (e.kind === 'lift' && !late) must(clock + 4 * 1.4 + 20 <= planningClose(e)! + 1e-6, `lift ${e.name} too late`);
              clock += slowMinutes(e, o);
              if (i === lastRun) must(clock <= HOME_BY + 1e-6, `still skiing at ${clock}`);
            }
          }
          const r = p.primary;
          if (!r) continue;
          if (p.status === 'walk_home') must(r.pisteM === 0 && r.liftCount === 0 && !r.usesNavette && p.latestDepartureMinutes === null, 'not a walk');
          if (p.status === 'on_time' || p.status === 'tight') must(!r.usesNavette && r.pisteM + r.liftCount > 0 && p.latestDepartureMinutes !== null, 'not a ski plan');
          if (r.pisteM === 0) must(!p.headline.includes('往家滑'), 'skiing copy on a walk');
          if (p.status === 'navette') must(r.usesNavette && (p.latestDepartureMinutes !== null) === r.pisteM + r.liftCount > 0, 'bus deadline');
          if (p.status === 'navette' && r.liftCount > 0) must(!p.headline.includes('没关系') && p.headline.startsWith('先坐'), 'lift not mentioned');
        }
      // All branches really ran.
      for (const s of ['on_time', 'tight', 'walk_home', 'navette', 'after_dark', 'too_late']) expect(seen.get(s) ?? 0, s).toBeGreaterThan(0);
    }, 60_000);
});
