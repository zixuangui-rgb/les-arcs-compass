import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import bounds from '../src/data/map-bounds.json';
import curated from '../data/curated-overrides.json';
import {
  HOME_BY,
  computeMeetupPlans,
  computeNoReturnEdgeIds,
  computeReturnToUCPA,
  decodeMeetupPlan,
  encodeMeetupPlan,
  findNearestLocation,
  findRoute,
  planningClose,
  reachableFrom,
} from '../src/engine/router';
import type { MaxGrade, ReturnPlan, RouteOptions, SharedMeetup, SkiGraph } from '../src/engine/types';
import { GRADES, HUBS, RANK, WHITELIST, assertLegal, at, byId, display, edgesOf, graph, lift, names, slowMinutes } from './helpers';

describe('graph data', () => {
  it('has the nine hubs, each joined to the network by a short walk', () => {
    expect(graph.hubs.map((h) => h.id)).toEqual(HUBS);
    for (const h of graph.hubs) {
      const walks = graph.edges.filter((e) => e.kind === 'walk' && e.from === h.nodeId);
      expect(walks.length, h.id).toBeGreaterThan(0);
    }
  });

  it('has unique ids and no dangling edges', () => {
    expect(byId.size).toBe(graph.edges.length);
    const nodes = new Set(graph.nodes.map((n) => n.id));
    for (const e of graph.edges) expect(nodes.has(e.from) && nodes.has(e.to), e.id).toBe(true);
  });

  it('has no uphill piste beyond the 6 m DEM tolerance, and no downhill lift', () => {
    const pistes = graph.edges.filter((e) => e.kind === 'piste');
    expect(pistes.length).toBeGreaterThan(300);
    for (const e of pistes) expect(e.dropM, `${e.id} ${e.name}`).toBeGreaterThanOrEqual(-6);
    for (const e of graph.edges.filter((x) => x.kind === 'lift' && !x.isDownload)) expect(e.dropM, e.name ?? e.id).toBeLessThan(0);
  });

  it('allows riding down on the audited whitelist only', () => {
    const down = graph.edges.filter((e) => e.isDownload);
    expect(down.map((e) => e.name).sort()).toEqual([...WHITELIST].sort());
    for (const e of graph.edges.filter((x) => x.kind === 'lift'))
      expect(e.pedestrianDown, e.name ?? e.id).toBe(WHITELIST.includes(e.name ?? '') ? 'yes' : 'no');
    // The OSM oneway trap: Cachette is an open chair tagged oneway=no.
    expect(lift('Cachette').pedestrianDown).toBe('no');
  });

  it('runs the free bus only through Arc 1600', () => {
    const pairs = graph.edges.filter((e) => e.kind === 'navette').map((e) => [e.from, e.to].map((x) => x.replace('hub-', '')).sort().join('|'));
    expect([...new Set(pairs)].sort()).toEqual([
      'arc-1600-front|arc-1800-mille8', 'arc-1600-front|arc-1950', 'arc-1600-front|arc-2000-bowl', 'arc-1950|arc-2000-bowl',
    ]);
    expect(pairs).not.toContain('arc-1800-mille8|arc-2000-bowl');
    expect(pairs.some((p) => /villaroger|peisey/.test(p))).toBe(false);
  });

  it('keeps verified closing times and plans the rest at 16:00 or earlier', () => {
    const verified: Record<string, string> = {
      'Aiguille Rouge': '15:35', Varet: '16:05', Arcabulle: '16:20', "Bois de l'Ours": '16:20', Plagnettes: '16:20', Comborcière: '16:25',
    };
    for (const [name, time] of Object.entries(verified)) {
      expect(lift(name)).toMatchObject({ closesAt: time, closesAtVerified: true });
      expect(planningClose(lift(name))).toBe(at(time));
    }
    for (const e of graph.edges.filter((x) => x.kind === 'lift' && !x.closesAtVerified)) {
      if (!e.isDownload) expect(e.closesAt, e.name ?? e.id).toBe('16:15');
      expect(planningClose(e)!, e.name ?? e.id).toBeLessThanOrEqual(at('16:00'));
    }
  });

  it('drops Sainte-Foy, polygons, abandoned runs, freight ropeways and carpets', () => {
    for (const n of graph.nodes) expect(n.lon).toBeLessThanOrEqual(6.878);
    const ids = new Set(graph.edges.flatMap((e) => e.osmIds));
    // Mont-Blanc polygon, abandoned Varet run, zip line, Catex freight line, Sainte-Foy chair.
    for (const id of [226837871, 222285535, 1044571988, 1150433859, 23137723]) expect(ids.has(id), String(id)).toBe(false);
    expect(graph.edges.some((e) => e.liftType === 'magic_carpet')).toBe(false);
    expect(display.lifts.some((l) => l.liftType === 'magic_carpet')).toBe(true);
  });

  it('snaps automatically up to 35 m and by hand up to 250 m', () => {
    for (const e of graph.edges.filter((x) => x.kind === 'walk' && !x.id.startsWith('walk-')))
      expect(e.lengthM, e.id).toBeLessThanOrEqual(e.connection === 'derived-snap' ? 35 : 250);
  });

  it('files backcountry and freeride runs under natur, and keeps the mogul flag', () => {
    const grade = (id: number) => graph.edges.find((e) => e.osmIds.includes(id))?.grade;
    expect(grade(226708644)).toBe('natur'); // Tuffes: red + backcountry in OSM
    expect(graph.edges.some((e) => e.mogul && e.name === 'Dou de l\'Homme')).toBe(true);
  });

  it('marks every curated hazard on at least one edge', () => {
    const used = new Set(graph.edges.map((e) => e.hazardNote));
    for (const h of curated.hazards) {
      expect(used.has(h.id), h.id).toBe(true);
      expect(graph.meta.hazardNotes[h.id]).toBe(h.note);
    }
  });
});

describe('display pack', () => {
  it('matches the basemap and stays inside it', () => {
    expect([display.width, display.height]).toEqual([bounds.width, bounds.height]);
    for (const s of [...display.pistes, ...display.lifts])
      for (let i = 0; i < s.pts.length; i += 2) {
        expect(s.pts[i]! >= 0 && s.pts[i]! <= 1200, s.id).toBe(true);
        expect(s.pts[i + 1]! >= 0 && s.pts[i + 1]! <= 1205, s.id).toBe(true);
      }
    expect(display.zones).toHaveLength(6);
    expect(display.peaks.find((p) => p.name === 'Aiguille Rouge')?.ele).toBe(3227);
  });

  it('draws every routable piste and lift under its edge id', () => {
    const drawn = new Set([...display.pistes, ...display.lifts].map((d) => d.id));
    for (const e of graph.edges)
      if ((e.kind === 'piste' && e.lengthM > 20) || (e.kind === 'lift' && !e.isDownload)) expect(drawn.has(e.id), `${e.id} ${e.name}`).toBe(true);
  });

  it('carries the verified phone numbers', () => {
    expect(display.info).toMatchObject({
      pisteRescuePhone: '+33 (0)4 79 07 85 66', emergencyPhone: '112', ucpaPhone: '+33 (0)1 80 30 12 30',
      ucpaAddress: '57 route des Écureuils, Arc 1600',
    });
  });
});

describe('golden routes', () => {
  const go = (from: string, to: string, o: RouteOptions) => {
    const r = findRoute(graph, from, to, o);
    expect(r.ok, `${from} -> ${to}: ${r.failure?.message}`).toBe(true);
    assertLegal(r, from, to, o);
    return r;
  };

  it('1. UCPA to the three doorstep chairs', () => {
    for (const n of ['Mont-Blanc', 'Cachette', 'Combettes']) expect(go('ucpa-1600', lift(n).from, { maxGrade: 'blue' }).liftCount).toBe(0);
  });
  it('2. every 1600-side chair top gets home on blue: without another lift from above UCPA, with one from below', () => {
    for (const n of ['Mont-Blanc', 'Cachette', 'Clocheret'])
      expect(go(lift(n).to, 'ucpa-1600', { maxGrade: 'blue' }).liftCount, n).toBe(0);
    // Combettes ends lower than UCPA. "No lift" used to mean a 105 m climb in ski boots.
    const r = go(lift('Combettes').to, 'ucpa-1600', { maxGrade: 'blue' });
    expect(r.liftCount).toBe(1);
    expect(r.edgeIds).not.toContain('walk-ucpa-1600-arc-1600-front~back');
  });
  it('3. Arc 1800 to UCPA, blue snowboarder, no drag lifts', () => {
    const r = go('arc-1800-mille8', 'ucpa-1600', { maxGrade: 'blue', equipment: 'snowboard' });
    expect(r.notes.some((n) => n.includes('平路'))).toBe(true);
  });
  it('4. UCPA to Arc 1800, blue snowboarder, no drag lifts', () => {
    go('ucpa-1600', 'arc-1800-mille8', { maxGrade: 'blue', equipment: 'snowboard' });
  });
  it('5. Arc 2000 to UCPA on blue and on red', () => {
    for (const maxGrade of ['blue', 'red'] as const) go('arc-2000-bowl', 'ucpa-1600', { maxGrade });
  });
  it('6. Arc 1950 to UCPA on blue and on red', () => {
    for (const maxGrade of ['blue', 'red'] as const) go('arc-1950', 'ucpa-1600', { maxGrade });
  });
  it('7. Aiguille Rouge summit to Arc 2000 by lift only, both sections', () => {
    const r = go('aiguille-rouge-summit', 'arc-2000-bowl', { maxGrade: 'green', transportOnly: true, allowPedestrianDownload: true });
    expect(r.steps.filter((s) => s.isDownload).map((s) => s.name)).toEqual(['Aiguille Rouge', 'Varet']);
    expect(r.pisteM).toBe(0);
  });
  it('8. UCPA to the summit and back without skiing', () => {
    const o: RouteOptions = { maxGrade: 'green', transportOnly: true, allowPedestrianDownload: true, allowNavetteFallback: true };
    expect(names(go('ucpa-1600', 'aiguille-rouge-summit', o))).toEqual(expect.arrayContaining(['Navette', 'Varet', 'Aiguille Rouge']));
    go('aiguille-rouge-summit', 'ucpa-1600', o);
  });
  it('9. Villaroger to UCPA on red, with an honest lift count', () => {
    const r = go('villaroger-base', 'ucpa-1600', { maxGrade: 'red' });
    expect(r.liftCount).toBeGreaterThanOrEqual(2);
    expect(names(r)).toContain('Villaroger');
  });
  it('10. Peisey-Vallandry to UCPA on blue', () => {
    go('plan-peisey', 'ucpa-1600', { maxGrade: 'blue' });
  });
  it('11. UCPA to Arc 2000 on blue', () => {
    go('ucpa-1600', 'arc-2000-bowl', { maxGrade: 'blue' });
  });
  it('12. UCPA to Col de la Chal, the real saddle at about 2530 m', () => {
    go('ucpa-1600', 'col-de-la-chal', { maxGrade: 'blue' });
    expect(graph.hubs.find((h) => h.id === 'col-de-la-chal')!.ele).toBeGreaterThan(2500);
  });
  it('13. the black descent from the summit to Villaroger', () => {
    const r = go('aiguille-rouge-summit', 'villaroger-base', { maxGrade: 'black' });
    expect(r.hardestGrade).toBe('black');
    expect(r.dropM).toBeGreaterThan(1900);
  });
});

describe('fail-closed invariants', () => {
  it('uses every edge kind only when allowed, checked edge by edge', () => {
    // For each piste, the best route to its end can only cross it if the ceiling allows it.
    for (const e of graph.edges.filter((x) => x.kind === 'piste'))
      for (const maxGrade of GRADES) {
        if (RANK[e.grade!] <= RANK[maxGrade]) continue;
        const r = findRoute(graph, e.from, e.to, { maxGrade });
        expect(r.edgeIds, `${e.name} ${e.grade} under ${maxGrade}`).not.toContain(e.id);
      }
  }, 60_000);

  it('needs both includeNatur and black for natur runs', () => {
    const natur = graph.edges.filter((e) => e.grade === 'natur');
    expect(natur.length).toBeGreaterThan(5);
    for (const e of natur)
      for (const o of [{ maxGrade: 'black' }, { maxGrade: 'red', includeNatur: true }, { maxGrade: 'blue', includeNatur: true }] as RouteOptions[])
        expect(findRoute(graph, e.from, e.to, o).edgeIds).not.toContain(e.id);
    expect(natur.some((e) => findRoute(graph, e.from, e.to, { maxGrade: 'black', includeNatur: true }).edgeIds.includes(e.id))).toBe(true);
  });

  it('treats missing or nonsense options as the strictest ones', () => {
    const r = findRoute(graph, lift('Mont-Blanc').to, 'ucpa-1600', { maxGrade: 'purple' as MaxGrade });
    expect(r.ok).toBe(false);
    const drag = graph.edges.find((e) => e.liftType === 'drag_lift')!;
    expect(findRoute(graph, drag.from, drag.to, { maxGrade: 'black' }).edgeIds).not.toContain(drag.id);
    expect(findRoute(graph, drag.from, drag.to, { maxGrade: 'black', avoidDragLifts: false }).edgeIds).toContain(drag.id);
  });

  it('never routes over an unknown grade', () => {
    for (const e of graph.edges.filter((x) => x.grade === 'unknown'))
      expect(findRoute(graph, e.from, e.to, { maxGrade: 'black', includeNatur: true, avoidDragLifts: false }).edgeIds).not.toContain(e.id);
  });

  it('honours closures, including the ride down on the same lift', () => {
    const o: RouteOptions = { maxGrade: 'blue' };
    const before = findRoute(graph, 'arc-2000-bowl', 'ucpa-1600', o);
    const first = edgesOf(before).find((e) => e.kind === 'lift')!;
    const after = findRoute(graph, 'arc-2000-bowl', 'ucpa-1600', { ...o, closedEdgeIds: [first.id] });
    expect(after.ok).toBe(true);
    expect(after.edgeIds).not.toContain(first.id);

    const shut = findRoute(graph, 'aiguille-rouge-summit', 'arc-2000-bowl', {
      maxGrade: 'blue', allowPedestrianDownload: true, closedEdgeIds: [lift('Aiguille Rouge').id],
    });
    expect(shut.ok).toBe(false);
    expect(shut.failure!.blocking.length).toBeGreaterThan(0);
  });

  it('never boards a lift after its planning close', () => {
    for (const from of HUBS)
      for (const departAtMinutes of [at('15:20'), at('15:40'), at('15:58'), at('16:15')]) {
        const r = findRoute(graph, from, 'ucpa-1600', { maxGrade: 'red', allowPedestrianDownload: true, departAtMinutes });
        for (const e of edgesOf(r)) if (e.kind === 'lift') expect(planningClose(e)!, `${from} ${e.name}`).toBeGreaterThanOrEqual(departAtMinutes);
      }
  });
});

describe('route wording', () => {
  it('merges OSM fragments: no two neighbouring steps share a name and grade', () => {
    for (const from of HUBS)
      for (const to of HUBS) {
        const { steps } = findRoute(graph, from, to, { maxGrade: 'red' });
        for (let i = 1; i < steps.length; i++) {
          const [a, b] = [steps[i - 1]!, steps[i]!];
          expect(a.kind === 'piste' && b.kind === 'piste' && a.name !== null && a.name === b.name && a.grade === b.grade).toBe(false);
        }
      }
    const home = findRoute(graph, lift('Mont-Blanc').to, 'ucpa-1600', { maxGrade: 'blue' });
    expect(home.steps.some((s) => /^滑蓝道 Mont-Blanc（2\.\d km，落差 4\d\d m）$/.test(s.title))).toBe(true);
    expect(home.steps.length).toBeLessThanOrEqual(5);
  });

  it('keeps every edge in exactly one step', () => {
    const r = findRoute(graph, 'villaroger-base', 'ucpa-1600', { maxGrade: 'red' });
    expect(r.steps.flatMap((s) => s.edgeIds)).toEqual(r.edgeIds);
  });

  it('warns at real junctions where a harder run leaves an easier one, without left or right', () => {
    const r = findRoute(graph, lift('Cachette').to, 'ucpa-1600', { maxGrade: 'blue' });
    const alerts = r.steps.flatMap((s) => s.junctions);
    expect(alerts.map((a) => a.name)).toContain('Cachette');
    for (const a of alerts) expect(a.text).not.toMatch(/[左右]/);
    // Each alert must correspond to a harder edge in the graph.
    for (const a of alerts) expect(graph.edges.some((e) => e.name === a.name && e.grade === a.grade)).toBe(true);
  });

  it('never shows a grade above the hardest edge it covers, nor hides one', () => {
    const r = findRoute(graph, 'aiguille-rouge-summit', 'villaroger-base', { maxGrade: 'black' });
    for (const s of r.steps.filter((x) => x.kind === 'piste')) {
      const worst = Math.max(...s.edgeIds.map((id) => byId.get(id)!).filter((e) => e.kind === 'piste').map((e) => RANK[e.grade!]));
      expect(RANK[s.grade!]).toBe(worst);
    }
  });

  it('says why there is no route and never proposes a harder grade', () => {
    const r = findRoute(graph, 'aiguille-rouge-summit', 'arc-2000-bowl', { maxGrade: 'blue' });
    expect(r.ok).toBe(false);
    expect(r.failure!.message).toContain('Aiguille Rouge');
    const ride = r.failure!.suggestions.find((s) => s.kind === 'pedestrian_download')!;
    assertLegal(ride.route!, 'aiguille-rouge-summit', 'arc-2000-bowl', { maxGrade: 'blue', allowPedestrianDownload: true });
    expect(JSON.stringify(r.failure!.suggestions.map((s) => s.text))).not.toMatch(/红道|黑道|升/);

    const bus = findRoute(graph, 'ucpa-1600', 'arc-2000-bowl', { maxGrade: 'green' });
    expect(bus.ok).toBe(false);
    expect(bus.failure!.suggestions.map((s) => s.kind)).toContain('navette');
  });

  it('warns before sending someone where their grade cannot bring them back', () => {
    const r = findRoute(graph, 'ucpa-1600', 'aiguille-rouge-summit', { maxGrade: 'blue' });
    expect(r.ok).toBe(true);
    expect(r.notes[0]).toContain('滑不回来');
  });

  it('gives a rising distance and real heights for the altitude strip', () => {
    const { altitude } = findRoute(graph, 'arc-1950', 'ucpa-1600', { maxGrade: 'blue' });
    for (let i = 1; i < altitude.length; i++) expect(altitude[i]!.distanceM).toBeGreaterThan(altitude[i - 1]!.distanceM);
    for (const p of altitude) expect(p.ele).toBeGreaterThan(1000);
  });

  it('rejects places it does not know', () => {
    expect(findRoute(graph, 'nowhere', 'ucpa-1600', { maxGrade: 'blue' }).failure!.code).toBe('unknown_place');
  });
});

describe('way home', () => {
  const blue: RouteOptions = { maxGrade: 'blue' };

  it('reaches UCPA from every hub at noon, on blue', () => {
    for (const h of HUBS) {
      const p = computeReturnToUCPA(graph, h, blue, at('12:00'));
      expect(p.primary !== null || p.status === 'home', h).toBe(true);
    }
  });

  it('goes over Bois de l’Ours between 15:00 and 15:45, not the valley floor', () => {
    const p = computeReturnToUCPA(graph, 'arc-1950', blue, at('15:05'));
    expect(p.phase).toBe('buffer');
    expect(p.status).toBe('on_time');
    expect(names(p.primary!)).toContain("Bois de l'Ours");
    expect(names(p.primary!)).toContain('Arpette');
    expect(names(p.primary!)).not.toContain('Comborcière');
    expect(p.backup!.usesNavette).toBe(true);
    expect(p.latestDepartureMinutes!).toBeGreaterThanOrEqual(at('15:05'));
  });

  it('switches to the bus from 15:45 on the back side, for every ceiling', () => {
    for (const hub of ['arc-1950', 'arc-2000-bowl'])
      for (const maxGrade of GRADES)
        for (const t of ['15:45', '16:10', '17:30']) {
          const p = computeReturnToUCPA(graph, hub, { maxGrade }, at(t));
          expect(p.phase).toBe('conservative');
          expect(p.status, `${hub} ${maxGrade} ${t}`).toBe('navette');
          expect(p.primary!.usesNavette).toBe(true);
          expect(p.primary!.steps.at(-1)!.toName).toBe('UCPA 1600');
          expect(p.notes.join()).toContain('上坡');
        }
  });

  it('never lets a lift route hide a bus that can still be reached on skis', () => {
    // Regression: red skiers at Col de la Chal were told "too late" while blue skiers got the bus.
    for (const maxGrade of ['blue', 'red', 'black'] as const)
      for (const t of ['15:25', '15:40']) {
        const p = computeReturnToUCPA(graph, 'col-de-la-chal', { maxGrade }, at(t));
        expect([p.primary, p.backup].some((r) => r?.usesNavette), `${maxGrade} ${t}`).toBe(true);
        expect(p.latestDepartureMinutes!, `${maxGrade} ${t}`).toBeGreaterThanOrEqual(at(t));
      }
  });

  it('flags the two valleys without a free bus, and does not invent one', () => {
    for (const hub of ['villaroger-base', 'plan-peisey']) {
      const p = computeReturnToUCPA(graph, hub, blue, at('16:30'));
      expect(p.noFreeNavette).toBe(true);
      expect(p.status).toBe('too_late');
      expect(p.primary).toBeNull();
      expect(p.notes.join()).toContain('没有到 1600 的免费班车');
      expect(p.notes.join()).toContain('+33 (0)4 79 07 85 66');
    }
    expect(computeReturnToUCPA(graph, 'arc-1950', blue, at('16:30')).noFreeNavette).toBe(false);
  });

  it('offers the ride down from the summit without being asked, and stops once it is shut', () => {
    const p = computeReturnToUCPA(graph, 'aiguille-rouge-summit', blue, at('15:05'));
    expect(p.primary!.usesDownload).toBe(true);
    expect(computeReturnToUCPA(graph, 'aiguille-rouge-summit', blue, at('15:50')).status).toBe('too_late');
  });

  it('knows when you are home', () => {
    expect(computeReturnToUCPA(graph, 'ucpa-1600', blue, at('16:00')).status).toBe('home');
  });
});

describe('meetups', () => {
  const expert: RouteOptions = { maxGrade: 'black' };
  const novice: RouteOptions = { maxGrade: 'blue', equipment: 'snowboard' };

  it('only offers places both squads can reach and both can get home from', () => {
    const plans = computeMeetupPlans(graph, 'ucpa-1600', expert, novice, at('10:00'));
    expect(plans.length).toBeGreaterThanOrEqual(3);
    for (const p of plans) {
      assertLegal(p.routeA, 'ucpa-1600', p.hub.id, expert);
      assertLegal(p.routeB, 'ucpa-1600', p.hub.id, novice);
      expect(p.returnA.primary !== null || p.returnA.status === 'home').toBe(true);
      expect(p.returnB.primary !== null || p.returnB.status === 'home').toBe(true);
      expect(p.meetAtMinutes).toBeGreaterThanOrEqual(Math.max(p.etaA, p.etaB));
      expect(p.meetAtMinutes % 5).toBe(0);
      expect(p.waitMinutes).toBe(Math.abs(p.etaA - p.etaB));
      expect(p.tight).toBe(p.returnMarginMinutes < 60);
    }
    // Places without a way home for beginners are not meeting points.
    expect(plans.map((p) => p.hub.id)).not.toContain('aiguille-rouge-summit');
    expect(plans.map((p) => p.hub.id)).not.toContain('villaroger-base');
  });

  it('ranks comfortable plans before tight ones', () => {
    const tight = computeMeetupPlans(graph, 'arc-1800-mille8', expert, novice, at('13:15')).map((p) => p.tight);
    expect([...tight].sort((a, b) => Number(a) - Number(b))).toEqual(tight);
  });
});

describe('GPS matching', () => {
  it('names a run only when nothing else is close', () => {
    const r = findNearestLocation(graph, display, 45.5882, 6.8106, 10);
    expect(r.status).toBe('matched');
    expect(r.candidates[0]).toMatchObject({ kind: 'piste', name: 'Mont-Blanc', grade: 'blue' });
  });

  it('starts routes from the downhill end of the matched run', () => {
    const c = findNearestLocation(graph, display, 45.5882, 6.8106, 10).candidates[0]!;
    expect(c.nodeId).toBe(byId.get(c.id)!.to);
  });

  it('returns several candidates when runs are within 30 m of each other', () => {
    const { lat, lon } = graph.nodes.find((n) => n.id === lift('Cachette').to)!;
    const r = findNearestLocation(graph, display, lat, lon, 10);
    expect(r.status).toBe('ambiguous');
    expect(r.candidates.length).toBeGreaterThan(1);
    expect(r.message).toContain('或');
  });

  it('is never certain with a poor fix', () => {
    expect(findNearestLocation(graph, display, 45.5882, 6.8106, 80).status).toBe('ambiguous');
  });

  it('admits being off the map or far from any run', () => {
    expect(findNearestLocation(graph, display, 48.85, 2.35).status).toBe('off_map');
    expect(findNearestLocation(graph, display, Number.NaN, 6.8).status).toBe('off_map');
    expect(findNearestLocation(graph, display, 45.6, 6.83).status).toBe('far');
  });
});

describe('shared meetup link', () => {
  const plan: SharedMeetup = {
    date: '2026-12-28', hubId: 'arc-1800-mille8', meetAtMinutes: at('12:30'), waitMinutes: 15, fallbackHubId: 'ucpa-1600',
    mover: 'A', gradeA: 'black', gradeB: 'blue',
  };

  it('round-trips in under 300 characters with a stable 4-character code', () => {
    const a = encodeMeetupPlan(plan);
    expect(a.hash.length).toBeLessThan(300);
    expect(a.code).toMatch(/^[2-9A-HJKMNP-Z]{4}$/);
    expect(encodeMeetupPlan({ ...plan })).toEqual(a);
    expect(decodeMeetupPlan(a.hash)).toEqual({ ok: true, plan, code: a.code, stale: false });
  });

  it('changes the code when anything changes', () => {
    const codes = [plan, { ...plan, meetAtMinutes: at('12:35') }, { ...plan, date: '2026-12-29' }, { ...plan, hubId: 'arc-1950' }, { ...plan, gradeB: 'red' as const }]
      .map((p) => encodeMeetupPlan(p).code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('fails politely on damaged, foreign or old links', () => {
    const { hash } = encodeMeetupPlan(plan);
    expect(decodeMeetupPlan(hash.replace('20261228', '20261229'))).toEqual({ ok: false, error: 'checksum' });
    expect(decodeMeetupPlan(hash.replace('m=1.', 'm=9.'))).toEqual({ ok: false, error: 'version' });
    for (const bad of ['', '#', '#m=', '#m=1.2.3', `#m=${'x'.repeat(500)}`, '#m=<script>']) expect(decodeMeetupPlan(bad).ok).toBe(false);
  });

  it('survives what chat apps glue to the end of a link', () => {
    const { hash, code } = encodeMeetupPlan(plan);
    const junk = ['&from=wechat', '?from=singlemessage&isappinstalled=0', ' 快来', '\n12:30 见', '。', '，快来abc', '）', '"', '>', '.', '...', '-', '%E3%80%82%E5%BF%AB', '#wechat_redirect', `&x=${'y'.repeat(500)}`];
    for (const tail of junk) expect(decodeMeetupPlan(hash + tail, graph), tail).toEqual({ ok: true, plan, code, stale: false });
    expect(decodeMeetupPlan(`${hash.replace('20261228', '20261229')}&from=wechat`)).toEqual({ ok: false, error: 'checksum' });
    expect(decodeMeetupPlan(`${hash.slice(0, 12)}&${hash.slice(12)}`).ok).toBe(false);
  });

  it('returns the code in capitals, however it was typed', () => {
    const { hash, code } = encodeMeetupPlan(plan);
    expect(decodeMeetupPlan(hash.slice(0, -4) + code.toLowerCase())).toMatchObject({ ok: true, code });
  });
});

/* ------------------- Gate 2 regressions, one block per finding ------------------- */

const blue: RouteOptions = { maxGrade: 'blue' };
const HIKE_UP = 'walk-ucpa-1600-arc-1600-front~back';
const RESCUE = '+33 (0)4 79 07 85 66';
const home = (from: string, t: string, o: RouteOptions = blue) => computeReturnToUCPA(graph, from, o, at(t));
const nodeAt = (id: string) => graph.nodes.find((n) => n.id === id)!;

describe('gate 2 · C1 darkness', () => {
  it('refuses to let anyone ski from Col de la Chal after dusk', () => {
    for (const maxGrade of ['blue', 'red', 'black'] as const)
      for (const t of ['16:25', '16:30', '17:30', '20:00', '22:00']) {
        const p = home('col-de-la-chal', t, { maxGrade });
        expect(p.status, `${maxGrade} ${t}`).toBe('after_dark');
        expect([p.primary, p.backup, p.backupKind, p.latestDepartureMinutes]).toEqual([null, null, null, null]);
        for (const text of [p.headline, p.notes.join()]) {
          expect(text).toContain(RESCUE);
          expect(text).toContain('112');
        }
      }
  });

  it('does the same from the top of Varet and the Comborcière valley floor', () => {
    for (const place of [lift('Varet').to, lift('Comborcière').from, 'aiguille-rouge-summit']) expect(home(place, '17:30').status, place).toBe('after_dark');
  });

  it('closes the gate before dusk, when a slow skier would no longer make the bus stop', () => {
    const last = home('col-de-la-chal', '15:20').latestDepartureMinutes!;
    expect(last).toBeLessThan(HOME_BY - 30);
    expect(home('col-de-la-chal', '16:00')).toMatchObject({ status: 'after_dark', primary: null });
  });

  it('sends people in a village indoors and to a taxi, not to the ski patrol', () => {
    for (const place of ['arc-2000-bowl', 'villaroger-base', lift("Funiculaire Les Arcs' Express").from]) {
      const p = home(place, '22:00');
      expect(p.status, place).toBe('too_late');
      expect(p.headline, place).toContain('出租车');
    }
  });

  it('says so when a plain route would run into the dark', () => {
    expect(findRoute(graph, 'col-de-la-chal', 'arc-1950', { ...blue, departAtMinutes: at('20:00') }).notes[0]).toContain('天就黑了');
    expect(findRoute(graph, 'col-de-la-chal', 'arc-1950', { ...blue, departAtMinutes: at('12:00') }).notes.join()).not.toContain('天就黑了');
  });
});

describe('gate 2 · C2 lifts in front of a bus', () => {
  it('holds Plan Peisey to the same lift margin whether the trip ends on skis or on a bus', () => {
    expect(home('plan-peisey', '15:50')).toMatchObject({ status: 'too_late', primary: null, noFreeNavette: true });
    const p = home('plan-peisey', '15:05');
    expect(p.status).toBe('navette');
    expect(p.headline).toMatch(/^先坐缆车翻回 Arc 1800，再改坐 Navette/);
    expect(p.headline).not.toContain('没关系');
    // Peisey is planned to close at 16:00: 20 minutes of buffer plus a slow queue before that.
    expect(p.latestDepartureMinutes!).toBeLessThanOrEqual(at('16:00') - 20);
    expect(home('plan-peisey', '15:50').notes.join()).toContain('没有到 1600 的免费班车');
  });

  it('is as honest about Villaroger, on red', () => {
    const red: RouteOptions = { maxGrade: 'red' };
    expect(home('villaroger-base', '15:30', red)).toMatchObject({ status: 'too_late', primary: null });
    const p = home('villaroger-base', '15:10', red);
    expect(p.status).toBe('navette');
    expect(p.headline).toMatch(/^先坐缆车翻回 Arc 1950，再改坐 Navette/);
  });

  it('never rides up from Arc 1600 or the funicular just to catch a bus back to Arc 1600', () => {
    for (const place of ['arc-1600-front', lift("Funiculaire Les Arcs' Express").from, lift('Cachette').from, lift('Combettes').from])
      for (const t of ['12:00', '15:20', '15:35', '15:50', '17:00', '21:00']) {
        const p = home(place, t);
        for (const r of [p.primary, p.backup]) expect(r?.usesNavette ?? false, `${place} ${t}`).toBe(false);
      }
  });

  it('keeps the direct way home from the Comborcière valley floor while that chair is safely open', () => {
    for (const maxGrade of ['blue', 'red'] as const)
      for (const t of ['14:30', '15:20', '15:35']) {
        const p = home(lift('Comborcière').from, t, { maxGrade });
        expect(p.primary!.usesNavette, `${maxGrade} ${t}`).toBe(false);
        expect(names(p.primary!)).toContain('Comborcière');
        expect(p.primary!.totalMinutes).toBeLessThan(45);
      }
    // Even in the conservative phase, for someone quick enough.
    const late = home(lift('Comborcière').from, '15:45', { maxGrade: 'black' });
    expect(late).toMatchObject({ phase: 'conservative' });
    expect(late.primary?.usesNavette).toBe(false);
  });

  it('gives a bus plan a deadline when it starts with a run or a lift, and none when it is only a walk', () => {
    expect(home('col-de-la-chal', '15:20').latestDepartureMinutes).toBeGreaterThanOrEqual(at('15:20'));
    expect(home('arc-1950', '15:50')).toMatchObject({ status: 'navette', latestDepartureMinutes: null });
  });

  it('labels every backup', () => {
    expect(home('arc-1950', '12:00').backupKind).toBe('navette');
    const late = home('villaroger-base', '15:20');
    expect(late).toMatchObject({ status: 'too_late', backupKind: 'ski_late' });
    expect(late.backup).not.toBeNull();
    // On the real graph nobody at Arc 1950 is still in time at 15:45 (black skiers miss it by minutes),
    // so this branch runs on a copy with runs half as long: the bus goes first, the ski route is the labelled backup.
    const short: SkiGraph = { ...graph, edges: graph.edges.map((e) => (e.kind === 'piste' ? { ...e, lengthM: e.lengthM / 2 } : e)) };
    const quick = computeReturnToUCPA(short, 'arc-1950', { maxGrade: 'black' }, at('15:45'));
    expect(quick).toMatchObject({ status: 'navette', backupKind: 'ski_unverified' });
    expect(quick.backup!.usesNavette).toBe(false);
  });
});

describe('gate 2 · C3 what a status promises', () => {
  it('walks home from Arc 1600 at 22:00, without skiing copy or a deadline in the past', () => {
    const p = home('arc-1600-front', '22:00');
    expect(p).toMatchObject({ status: 'walk_home', latestDepartureMinutes: null, backup: null });
    expect(p.primary).toMatchObject({ pisteM: 0, liftCount: 0, edgeIds: [HIKE_UP] });
    expect(p.headline).toContain('走回去');
    expect(p.headline).toContain('上坡 105 m');
    expect(p.headline).not.toMatch(/滑|天快黑/);
  });

  it('says tight when less than ten minutes are left', () => {
    const last = home('arc-1950', '12:00').latestDepartureMinutes!;
    expect(computeReturnToUCPA(graph, 'arc-1950', blue, last - 9).status).toBe('tight');
    expect(computeReturnToUCPA(graph, 'arc-1950', blue, last - 10).status).toBe('on_time');
    expect(computeReturnToUCPA(graph, 'arc-1950', blue, last + 1).status).toBe('navette');
  });

  it('prefers Bois de l’Ours over the valley floor all day long', () => {
    for (const t of ['10:00', '14:30', '15:05']) {
      expect(names(home('arc-1950', t).primary!), t).toContain("Bois de l'Ours");
      expect(names(home('arc-1950', t).primary!), t).not.toContain('Comborcière');
    }
  });

  it('reads "no free bus" off the graph: every way home needs a lift on that side', () => {
    const wayOut = (place: string, side: string) =>
      reachableFrom(graph, place, {
        ...blue, allowNavetteFallback: true, allowPedestrianDownload: true,
        closedEdgeIds: graph.edges.filter((e) => e.kind === 'lift' && e.side === side).map((e) => e.id),
      }).has('hub-ucpa-1600');
    for (const e of graph.edges.filter((x) => x.kind === 'lift' && !x.isDownload))
      for (const place of [e.from, e.to]) {
        const p = home(place, '12:00');
        if (p.primary) expect(p.noFreeNavette, `${e.name} ${place}`).toBe(!wayOut(place, 'villaroger') || !wayOut(place, 'peisey'));
      }
  });
});

describe('gate 2 · the 105 m hike does not hijack a ski day', () => {
  it('rides a chair home from Arc 1600 by day', () => {
    const r = findRoute(graph, 'arc-1600-front', 'ucpa-1600', blue);
    expect(r.edgeIds).not.toContain(HIKE_UP);
    expect(names(r)).toContain('Mont-Blanc');
    expect(home('arc-1600-front', '13:00')).toMatchObject({ status: 'on_time' });
  });

  it('still walks it for a bus trip, on foot, or once the chairs are shut', () => {
    for (const o of [{ allowNavetteFallback: true }, { transportOnly: true }, { departAtMinutes: at('17:00') }, { closedEdgeIds: ['Mont-Blanc', 'Cachette', 'Combettes'].map((n) => lift(n).id) }])
      expect(findRoute(graph, 'arc-1600-front', 'ucpa-1600', { ...blue, ...o }).edgeIds, JSON.stringify(o)).toEqual([HIKE_UP]);
  });

  it('never ends a daytime ski route from any lift top with that climb', () => {
    for (const e of graph.edges.filter((x) => x.kind === 'lift' && !x.isDownload))
      expect(findRoute(graph, e.to, 'ucpa-1600', blue).edgeIds, e.name ?? e.id).not.toContain(HIKE_UP);
  });
});

describe('gate 2 · C4 meetups and the summit', () => {
  const black: RouteOptions = { maxGrade: 'black' };
  const board: RouteOptions = { maxGrade: 'blue', equipment: 'snowboard' };
  const ok: ReturnPlan['status'][] = ['home', 'walk_home', 'on_time', 'tight', 'navette'];

  it('never proposes a place either squad cannot safely leave', () => {
    for (const start of ['ucpa-1600', 'arc-1800-mille8', 'arc-1950', 'plan-peisey'])
      for (const t of ['10:00', '13:00', '14:00', '15:00', '15:30', '16:00', '16:45', '18:00'])
        for (const p of computeMeetupPlans(graph, start, black, board, at(t))) {
          const what = `${start} ${t} ${p.hub.id}`;
          expect(p.returnMarginMinutes, what).toBeGreaterThanOrEqual(0);
          expect(p.dwellMinutes, what).toBe(15);
          for (const r of [p.returnA, p.returnB]) {
            expect(ok, what).toContain(r.status);
            if (r.latestDepartureMinutes !== null) expect(r.latestDepartureMinutes, what).toBeGreaterThanOrEqual(p.meetAtMinutes + 15);
          }
        }
  });

  it('from UCPA at 15:00 leaves out Col de la Chal and everything else behind the ridge', () => {
    const hubs = computeMeetupPlans(graph, 'ucpa-1600', black, board, at('15:00')).map((p) => p.hub.id);
    for (const h of ['col-de-la-chal', 'arc-1950', 'arc-2000-bowl', 'plan-peisey']) expect(hubs).not.toContain(h);
  });

  it('boards every lift on the way there with the slow-end margin', () => {
    for (const t of ['14:30', '15:00', '15:30'])
      for (const start of ['ucpa-1600', 'arc-1950'])
        for (const p of computeMeetupPlans(graph, start, black, blue, at(t)))
          for (const [r, o] of [[p.routeA, black], [p.routeB, blue]] as const) {
            let clock = at(t);
            for (const e of edgesOf(r)) {
              if (e.kind === 'lift') expect(clock + 4 * 1.4 + 20, `${t} ${p.hub.id} ${e.name}`).toBeLessThanOrEqual(planningClose(e)!);
              clock += slowMinutes(e, o);
            }
          }
  });

  it('takes two different starting points', () => {
    const plans = computeMeetupPlans(graph, 'arc-2000-bowl', black, board, at('11:00'), 'ucpa-1600');
    expect(plans.length).toBeGreaterThan(2);
    for (const p of plans) {
      assertLegal(p.routeA, 'arc-2000-bowl', p.hub.id, black);
      assertLegal(p.routeB, 'ucpa-1600', p.hub.id, board);
    }
    // One squad may already be there; that is a fine place to meet.
    expect(plans.find((p) => p.hub.id === 'arc-2000-bowl')?.routeA.totalMinutes).toBe(0);
  });

  it('honours a longer stay', () => {
    const short = computeMeetupPlans(graph, 'ucpa-1600', black, board, at('12:00'));
    const long = computeMeetupPlans(graph, 'ucpa-1600', black, board, at('12:00'), 'ucpa-1600', 90);
    expect(long.length).toBeLessThanOrEqual(short.length);
    for (const p of long) if (p.returnA.latestDepartureMinutes !== null) expect(p.returnA.latestDepartureMinutes).toBeGreaterThanOrEqual(p.meetAtMinutes + 90);
  });

  it('puts the doorstep of Arc 1600 last when both squads start at UCPA', () => {
    const hubs = computeMeetupPlans(graph, 'ucpa-1600', black, board, at('10:00')).map((p) => p.hub.id);
    expect(hubs.length).toBeGreaterThan(3);
    expect(hubs.indexOf('arc-1600-front')).toBe(hubs.length - 1);
  });

  it('refuses the summit at 15:10 to anyone who needs the lift to come down', () => {
    const walker: RouteOptions = { maxGrade: 'green', transportOnly: true, allowPedestrianDownload: true, allowNavetteFallback: true };
    for (const o of [blue, { maxGrade: 'red' } as RouteOptions, walker]) {
      const late = findRoute(graph, 'arc-2000-bowl', 'aiguille-rouge-summit', { ...o, departAtMinutes: at('15:10') });
      expect(late).toMatchObject({ ok: false, steps: [], edgeIds: [] });
      expect(late.failure!.blocking).toEqual([{ reason: 'closing_time', name: 'Aiguille Rouge', grade: null }]);
      expect(late.failure!.message).toContain('太晚');
      const early = findRoute(graph, 'arc-2000-bowl', 'aiguille-rouge-summit', { ...o, departAtMinutes: at('11:00') });
      expect(early.ok).toBe(true);
      expect(early.notes.join()).toMatch(/最晚 \d\d:\d\d 就要坐缆车往下走/);
    }
    // Black skiers can ski off it.
    expect(findRoute(graph, 'arc-2000-bowl', 'aiguille-rouge-summit', { maxGrade: 'black', departAtMinutes: at('15:10') }).ok).toBe(true);
  });
});

describe('gate 2 · C5/C6 the graph itself', () => {
  const walk = (a: string, b: string) => graph.edges.find((e) => e.kind === 'walk' && e.from === a && e.to === b);

  it('has the Arc 2000 hub on the snowfront by the Varet base', () => {
    const hub = graph.hubs.find((h) => h.id === 'arc-2000-bowl')!;
    expect([hub.lat, hub.lon]).toEqual([45.5693, 6.8283]);
    expect(Math.abs(hub.ele - nodeAt(lift('Varet').from).ele)).toBeLessThanOrEqual(8);
    for (const n of ['Varet', 'Saint-Jacques']) expect(walk(hub.nodeId, lift(n).from)!.lengthM, n).toBeLessThan(80);
  });

  it('crosses the Arc 2000 snowfront both ways', () => {
    const [varet, jacques, lanchettes, cabriolet] = [lift('Varet').from, lift('Saint-Jacques').from, lift('Lanchettes').from, lift('Cabriolet').to];
    for (const [a, b] of [[varet, jacques], [lanchettes, cabriolet]] as const)
      for (const e of [walk(a, b), walk(b, a)]) expect(e).toMatchObject({ connection: 'reviewed' });
    expect(findRoute(graph, varet, jacques, blue)).toMatchObject({ liftCount: 0, pisteM: 0 });
    expect(walk(varet, jacques)!.lengthM).toBeLessThan(80);
  });

  it('lets a blue skier out of the Lanchettes base', () => {
    for (const to of ['arc-2000-bowl', 'arc-1950', 'ucpa-1600']) {
      const r = findRoute(graph, lift('Lanchettes').from, to, blue);
      expect(r.ok, to).toBe(true);
      assertLegal(r, lift('Lanchettes').from, to, blue);
      expect(names(r)).not.toContain('Lanchettes');
    }
  });

  it('snaps nothing across a drop of more than 8 m', () => {
    for (const e of graph.edges.filter((x) => x.connection === 'derived-snap')) expect(Math.abs(e.dropM), e.id).toBeLessThanOrEqual(8);
  });

  it('does not let a downhill "walk" carry a green skier onto a blue run', () => {
    const slides = graph.edges.filter((e) => e.kind === 'walk' && e.grade !== null);
    expect(slides.length).toBe(3);
    for (const e of slides) {
      expect(findRoute(graph, e.from, e.to, { maxGrade: 'green' }).edgeIds).not.toContain(e.id);
      expect(findRoute(graph, e.from, e.to, { maxGrade: 'red' }).edgeIds).toContain(e.id);
    }
  });

  it('warns about wind and the last ride on Aiguille Rouge, and about the missing funicular stop', () => {
    const r = findRoute(graph, 'arc-2000-bowl', 'aiguille-rouge-summit', blue);
    expect(r.steps.find((s) => s.name === 'Aiguille Rouge')!.hazards.join()).toMatch(/大风.*末班/);
    const saule = findRoute(graph, lift("Funiculaire Les Arcs' Express").to, lift('Millerette').from, blue);
    expect(saule.steps.flatMap((s) => s.hazards).join()).toContain('离线图不含缆索铁路中途站，请勿滑下 1600 村口以下林道');
  });

  it('stores long sentences once and hands out the full text', () => {
    const raw = JSON.stringify(graph);
    for (const text of [...Object.values(graph.meta.hazardNotes), ...Object.values(graph.meta.closesAtSources)])
      expect(raw.split(JSON.stringify(text).slice(1, -1)).length - 1, text).toBe(1);
    for (const e of graph.edges) {
      if (e.hazardNote !== null) expect(graph.meta.hazardNotes).toHaveProperty([e.hazardNote]);
      if (e.closesAtSource !== null) expect(graph.meta.closesAtSources).toHaveProperty([e.closesAtSource]);
    }
    const varet = findRoute(graph, lift('Varet').from, lift('Varet').to, blue);
    expect(varet.steps.flatMap((s) => s.hazards)).toContain(curated.hazards.find((h) => h.id === 'varet-transfer')!.note);
  });

  it('states the real DEM spacing in the audit report', () => {
    const report = readFileSync(new URL('../docs/graph-audit-report.md', import.meta.url), 'utf8');
    expect(report).toContain('格距约 63 m');
    expect(report).toContain('27 m 的 Terrarium');
    expect(report).not.toContain('27 m 级 DEM');
  });
});

describe('gate 2 · forks', () => {
  const forks = (from: string, to: string, o: RouteOptions) => findRoute(graph, from, to, o).steps.flatMap((s) => s.junctions);
  const greens = graph.edges.filter((e) => e.grade === 'green');

  it('tells green skiers about blue forks', () => {
    const seen = greens.flatMap((a) => greens.flatMap((b) => forks(a.from, b.to, { maxGrade: 'green' })));
    const toBlue = seen.filter((j) => j.grade === 'blue');
    expect(toBlue.length).toBeGreaterThan(0);
    for (const j of toBlue) expect(j).toMatchObject({ reason: 'over_limit' });
  });

  it('flags runs of the same colour that do not lead home, Bois de Saule first of all', () => {
    const ids = computeNoReturnEdgeIds(graph, blue);
    const saule = graph.edges.filter((e) => e.name === 'Bois de Saule' && e.lengthM > 200);
    expect(saule.length).toBeGreaterThan(0);
    for (const e of saule) expect(ids.has(e.id), e.id).toBe(true);
    for (const id of ids) {
      expect(byId.get(id)).toMatchObject({ kind: 'piste' });
      expect(findRoute(graph, byId.get(id)!.to, 'ucpa-1600', { ...blue, allowNavetteFallback: true, allowPedestrianDownload: true }).ok, id).toBe(false);
    }
    const alert = forks(lift('Mont-Blanc').to, 'arc-1600-front', blue).find((j) => j.name === 'Bois de Saule');
    expect(alert).toMatchObject({ grade: 'blue', reason: 'no_return' });
    expect(alert!.text).toContain('没有从那边回来的路');
    expect(forks(lift('Cachette').to, lift('Clocheret').from, blue).concat(forks(lift('Mont-Blanc').to, 'ucpa-1600', blue)).every((j) => j.name !== 'Bois de Saule')).toBe(true);
  });

  it('has no green trap that the alert type could not express', () => {
    // JunctionAlert.grade has no 'green'. If this ever fails, the type has to grow.
    for (const maxGrade of GRADES) {
      const trapped = computeNoReturnEdgeIds(graph, { maxGrade });
      const ok = reachableFrom(graph, 'ucpa-1600', { maxGrade, allowNavetteFallback: true, allowPedestrianDownload: true }, 'backward');
      for (const e of greens.filter((x) => trapped.has(x.id) && ok.has(x.from))) {
        const lowest = Math.min(...[...reachableFrom(graph, e.to, { maxGrade })].map((n) => nodeAt(n).ele));
        expect(nodeAt(e.from).ele - lowest, `${maxGrade} ${e.id}`).toBeLessThan(25);
      }
    }
  });

  it('names each fork once where two runs meet, and puts forks above the ceiling first', () => {
    const order = ['over_limit', 'no_return', 'harder'];
    let checked = 0;
    for (const e of graph.edges.filter((x) => x.kind === 'lift' && !x.isDownload))
      for (const maxGrade of ['blue', 'red'] as const) {
        const { steps } = findRoute(graph, e.to, 'ucpa-1600', { maxGrade });
        for (const [i, s] of steps.entries()) {
          const ranks = s.junctions.map((j) => order.indexOf(j.reason));
          expect(ranks).toEqual([...ranks].sort());
          for (const j of s.junctions) {
            checked++;
            if (RANK[j.grade] > RANK[maxGrade]) expect(j.reason).toBe('over_limit');
            if (j.name === null) expect(j.text).toMatch(/没名字的/);
            expect(j.text).not.toMatch(/null|undefined|的牌子的牌子|[左右]/);
          }
          const next = steps[i + 1];
          for (const j of s.junctions.filter((x) => x.atM >= s.lengthM))
            expect(next?.junctions.some((k) => k.atM === 0 && k.name === j.name && k.grade === j.grade) ?? false, `${e.name} ${j.text}`).toBe(false);
        }
      }
    expect(checked).toBeGreaterThan(50);
  });
});

describe('gate 2 · steps', () => {
  it('keeps the reviewed uphill walk at the top of Aiguille Rouge as its own step', () => {
    const r = findRoute(graph, lift('Aiguille Rouge').to, 'villaroger-base', { maxGrade: 'black' });
    expect(r.steps[0]).toMatchObject({ kind: 'walk', climbM: 10 });
    expect(r.steps[0]!.title).toContain('上坡 10 m');
  });

  it('never hides a reviewed or climbing walk inside a run or a lift ride', () => {
    for (const from of [...HUBS, ...graph.edges.filter((e) => e.kind === 'lift').map((e) => e.to)])
      for (const to of ['ucpa-1600', 'arc-2000-bowl', 'plan-peisey']) {
        const r = findRoute(graph, from, to, { maxGrade: 'red' });
        for (const s of r.steps) {
          const walks = s.edgeIds.map((id) => byId.get(id)!).filter((e) => e.kind === 'walk');
          const climb = walks.reduce((t, e) => t + Math.max(0, -e.dropM), 0);
          expect(s.climbM).toBe(climb); // never offset by the downhill part
          if (s.kind === 'walk') continue;
          expect(climb, s.title).toBeLessThan(6);
          for (const e of walks) expect(e.connection, `${s.title} ${e.id}`).toBe('derived-snap');
        }
        expect(r.steps.flatMap((s) => s.edgeIds)).toEqual(r.edgeIds);
      }
  });

  it('says out loud that the way home crosses the Mont-Blanc run', () => {
    const r = findRoute(graph, 'arc-1800-mille8', 'ucpa-1600', blue);
    const crossing = r.steps.find((s) => s.hazards.some((h) => h.includes('横过 Mont-Blanc')));
    expect(crossing?.kind).toBe('walk');
  });
});

describe('gate 2 · GPS', () => {
  it('does not mistake a chairlift rider for a skier on the run below', () => {
    for (const n of ['Mont-Blanc', 'Cachette', 'Vagère', 'Varet'])
      for (const f of [0.3, 0.5, 0.7]) {
        const [a, b] = [nodeAt(lift(n).from), nodeAt(lift(n).to)];
        const r = findNearestLocation(graph, display, a.lat + f * (b.lat - a.lat), a.lon + f * (b.lon - a.lon), 10);
        expect(r.status, `${n} ${f}`).toBe('ambiguous');
        // The next place to get off is the top.
        expect(r.candidates[0], `${n} ${f}`).toMatchObject({ kind: 'lift', onCable: true, name: n, nodeId: lift(n).to });
        expect(r.message).toContain('缆车上');
      }
  });

  it('treats a missing or nonsense accuracy as unknown', () => {
    for (const accuracy of [undefined, Number.NaN, -1, Infinity]) expect(findNearestLocation(graph, display, 45.5882, 6.8106, accuracy).status).toBe('ambiguous');
    expect(findNearestLocation(graph, display, 45.5882, 6.8106, 10).status).toBe('matched');
  });
});

describe('gate 2 · shared links', () => {
  const plan: SharedMeetup = {
    date: '2026-12-28', hubId: 'arc-1800-mille8', meetAtMinutes: at('12:30'), waitMinutes: 15, fallbackHubId: 'ucpa-1600', mover: 'A', gradeA: 'black', gradeB: 'blue',
  };
  const decode = (p: Partial<SharedMeetup>, g?: SkiGraph, today?: string) => decodeMeetupPlan(encodeMeetupPlan({ ...plan, ...p }).hash, g, today);

  it('rejects days that do not exist, even with a valid code', () => {
    for (const date of ['2026-99-99', '2027-02-29', '2026-00-10', '2026-04-31']) expect(decode({ date }), date).toEqual({ ok: false, error: 'malformed' });
    expect(decode({ date: '2028-02-29' }).ok).toBe(true);
  });

  it('rejects places this graph does not have', () => {
    for (const p of [{ hubId: 'arc-9999' }, { fallbackHubId: 'nowhere' }]) {
      expect(decode(p, graph)).toEqual({ ok: false, error: 'unknown_hub' });
      expect(decode(p).ok).toBe(true); // without a graph it cannot know
    }
    expect(decode({}, graph).ok).toBe(true);
  });

  it('marks yesterday’s meetup as stale', () => {
    for (const [today, stale] of [['2026-12-27', false], ['2026-12-28', false], ['2026-12-29', true], ['20261229', true], ['2027-01-01', true]] as const)
      expect(decode({}, graph, today), today).toMatchObject({ ok: true, stale });
  });

  it('rejects an endless wait', () => {
    expect(decode({ waitMinutes: 5000 }).ok).toBe(false);
  });
});
