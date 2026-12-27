import { describe, expect, it } from 'vitest';
import { closureIdsForEdge, facilityOf, groupClosedEdges, runSummaryForEdge } from '../src/engine/closures';
import { findRoute } from '../src/engine/router';
import { byId, display, graph, lift } from './helpers';

const pieces = (name: string, grade: string) => graph.edges.filter((e) => e.kind === 'piste' && e.name === name && e.grade === grade);
const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
const belvedere = pieces('Belvédère', 'blue').map((e) => e.id);
const sorted = (ids: string[]) => [...ids].sort();

describe('what one closed sign covers', () => {
  it('gives every piece of a run the same whole run', () => {
    expect(belvedere.length).toBeGreaterThan(20);
    for (const id of belvedere) expect(sorted(closureIdsForEdge(graph, id))).toEqual(sorted(belvedere));
  });

  it('keeps namesakes elsewhere on the mountain open', () => {
    const lys = pieces('Lys', 'blue').map((e) => e.id);
    const runs = new Set(lys.map((id) => sorted(closureIdsForEdge(graph, id)).join()));
    expect(runs.size).toBe(2);
    expect(sorted([...runs].flatMap((r) => r.split(',')))).toEqual(sorted(lys));
    for (const id of lys) for (const other of closureIdsForEdge(graph, id)) expect(byId.get(other)).toMatchObject({ name: 'Lys', grade: 'blue' });
  });

  it('takes both directions of a lift, from either one', () => {
    const { id } = lift('Varet');
    expect(sorted(closureIdsForEdge(graph, id))).toEqual([id, `${id}~down`]);
    expect(sorted(closureIdsForEdge(graph, `${id}~down`))).toEqual([id, `${id}~down`]);
    expect(closureIdsForEdge(graph, lift('Droset').id)).toEqual([lift('Droset').id]);
  });

  it('leaves unnamed pistes and unknown ids alone', () => {
    for (const e of graph.edges.filter((x) => x.kind === 'piste' && x.name === null)) expect(closureIdsForEdge(graph, e.id)).toEqual([e.id]);
    expect(closureIdsForEdge(graph, 'osm-1')).toEqual(['osm-1']);
  });

  it('really keeps routes off the run', () => {
    const o = { maxGrade: 'blue' as const };
    const before = findRoute(graph, 'arc-1800-mille8', 'ucpa-1600', o);
    const used = before.ok ? before.edgeIds.find((id) => byId.get(id)!.kind === 'piste' && byId.get(id)!.name) : undefined;
    expect(used).toBeDefined();
    const closed = closureIdsForEdge(graph, used!);
    const after = findRoute(graph, 'arc-1800-mille8', 'ucpa-1600', { ...o, closedEdgeIds: closed });
    if (after.ok) expect(after.edgeIds.filter((id) => closed.includes(id))).toEqual([]);
  });
});

describe('run summary', () => {
  it('is the same from every piece, and goes from the highest start to the lowest end', () => {
    const all = belvedere.map((id) => runSummaryForEdge(graph, id));
    for (const s of all) expect(s).toEqual(all[0]);
    const { topNodeId, bottomNodeId, totalDropM, totalLengthM, name } = all[0]!;
    const eles = belvedere.flatMap((id) => [byId.get(id)!.from, byId.get(id)!.to]).map((n) => nodes.get(n)!.ele);
    expect(name).toBe('Belvédère');
    expect(nodes.get(topNodeId)!.ele).toBe(Math.max(...eles));
    expect(nodes.get(bottomNodeId)!.ele).toBe(Math.min(...eles));
    expect(totalDropM).toBe(Math.round(Math.max(...eles) - Math.min(...eles)));
    expect(totalLengthM).toBeGreaterThan(Math.max(...belvedere.map((id) => byId.get(id)!.lengthM)));
  });

  it('starts every piste where a piece starts, with sane figures', () => {
    for (const e of graph.edges.filter((x) => x.kind === 'piste')) {
      const s = runSummaryForEdge(graph, e.id);
      expect(s.edgeIds.some((id) => byId.get(id)!.from === s.topNodeId), e.id).toBe(true);
      expect(s.totalDropM, e.id).toBeGreaterThanOrEqual(0);
      expect(s.totalLengthM, e.id).toBeGreaterThanOrEqual(e.lengthM);
    }
  });

  it('never names a top that no route can reach when the run has a better one', () => {
    const o = { maxGrade: 'black', includeNatur: true, avoidDragLifts: false, allowPedestrianDownload: true } as const;
    for (const [name, grade] of [['Clocheret', 'red'], ['Clapet', 'blue'], ['Bois de Saule', 'blue'], ['Eldorador', 'blue'], ['Traversée 2', 'blue']] as const) {
      const s = runSummaryForEdge(graph, pieces(name, grade)[0]!.id);
      expect(findRoute(graph, 'ucpa-1600', s.topNodeId, o).ok, name).toBe(true);
    }
  });

  it('counts a lift once, top station on top in both directions', () => {
    const up = lift('Varet');
    const s = runSummaryForEdge(graph, up.id);
    expect(s).toMatchObject({ name: 'Varet', totalLengthM: up.lengthM, totalDropM: Math.abs(up.dropM), topNodeId: up.to, bottomNodeId: up.from });
    expect(runSummaryForEdge(graph, `${up.id}~down`)).toEqual(s);
  });

  it('does not throw for a run that is only drawn', () => {
    expect(runSummaryForEdge(graph, 'osm-1')).toMatchObject({ edgeIds: ['osm-1'], topNodeId: '', totalLengthM: 0 });
  });
});

describe('closed groups', () => {
  it('makes one group per run and lift, in the order they were marked', () => {
    const varet = closureIdsForEdge(graph, lift('Varet').id);
    const ids = [...belvedere, ...varet];
    const groups = groupClosedEdges(graph, ids, Object.fromEntries(ids.map((id) => [id, varet.includes(id) ? '10:05' : '09:12'])));
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ label: 'Belvédère', kind: 'piste', grade: 'blue', markedAt: '09:12' });
    expect(sorted(groups[0]!.edgeIds)).toEqual(sorted(belvedere));
    expect(groups[1]).toMatchObject({ label: 'Varet', kind: 'lift', grade: null, edgeIds: varet, centerEdgeId: lift('Varet').id, markedAt: '10:05' });
  });

  it('separates namesakes and unnamed pieces, each with its own key', () => {
    const lys = pieces('Lys', 'blue').map((e) => e.id);
    const unnamed = graph.edges.filter((e) => e.kind === 'piste' && e.name === null && e.grade === 'blue').slice(0, 3).map((e) => e.id);
    const groups = groupClosedEdges(graph, [...lys, ...unnamed]);
    expect(groups.map((g) => g.label)).toEqual(['Lys', 'Lys', '没名字的蓝道', '没名字的蓝道', '没名字的蓝道']);
    expect(new Set(groups.map((g) => g.key)).size).toBe(5);
    expect(groups.every((g) => !('markedAt' in g))).toBe(true);
  });

  it('keeps the key of a half-closed run, but lists only what is marked', () => {
    const [whole] = groupClosedEdges(graph, belvedere);
    const [half] = groupClosedEdges(graph, [belvedere[3]!, belvedere[3]!]);
    expect(half).toMatchObject({ key: whole!.key, edgeIds: [belvedere[3]], centerEdgeId: belvedere[3] });
  });

  it('puts every badge on something the map draws', () => {
    const drawn = new Set([...display.pistes, ...display.lifts].map((d) => d.id));
    const groups = groupClosedEdges(graph, graph.edges.filter((e) => e.kind === 'piste' || e.kind === 'lift').map((e) => e.id));
    expect(groups.filter((g) => !drawn.has(g.centerEdgeId) || !g.edgeIds.some((id) => facilityOf(id) === g.centerEdgeId))).toEqual([]);
  });

  it('ignores ids an older map had', () => {
    expect(groupClosedEdges(graph, ['w0#0'])).toEqual([]);
  });
});
