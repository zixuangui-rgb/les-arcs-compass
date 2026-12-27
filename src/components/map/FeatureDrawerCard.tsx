import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import type {
  LiftType,
  PisteGrade,
  ResortSide,
  SkiDisplay,
  SkiEdge,
  SkiGraph,
} from '@/engine/types';
import {
  CheckIcon,
  CloseIcon,
  LiftTypeIcon,
  PeakMarkIcon,
  PISTE_LABEL,
  PisteBadge,
  UcpaChaletIcon,
  WarningTriangleIcon,
} from '@/components/icons/AlpineIcons';
import { CEILING_LABEL } from '@/components/shell/ProfileSheet';
import type { SkiProfile } from '@/components/shell/ProfileSheet';
import { closureIdsForEdge, facilityOf, runSummaryForEdge } from '@/engine/closures';
import type { MapSelection } from './AlpineMap';

export { facilityOf };

/* ------------------------------------------------------------------ */
/* Words and numbers                                                   */
/* ------------------------------------------------------------------ */

const LIFT_LABEL: Record<LiftType, string> = {
  gondola: '厢式缆车',
  cable_car: '大型缆车',
  chair_lift: '吊椅',
  mixed_lift: '混合缆车',
  funicular: '缆索铁路',
  drag_lift: '拖牵',
  magic_carpet: '魔毯',
  unknown: '类型不明的缆车',
};

const SIDE_LABEL: Record<ResortSide, string> = {
  front: '前山，1600 和 1800 这一面',
  back: '后山，1950 和 2000 那一面',
  peisey: 'Peisey-Vallandry 树林区',
  villaroger: 'Villaroger 谷底一侧',
};

/** Where "from here" and "to here" start for a whole zone. */
const ZONE_HUB: Record<string, string> = {
  'zone-1600': 'ucpa-1600',
  'zone-1800': 'arc-1800-mille8',
  'zone-peisey': 'plan-peisey',
  'zone-2000': 'arc-2000-bowl',
  'zone-aiguille-rouge': 'aiguille-rouge-summit',
  'zone-villaroger': 'villaroger-base',
};

/** 3226 -> 3 226 m, with a space that never wraps. */
export function formatMetres(metres: number): string {
  return `${String(Math.round(metres)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}\u00a0m`;
}

function formatLength(metres: number): string {
  return metres >= 1000 ? `${(metres / 1000).toFixed(1)}\u00a0km` : formatMetres(metres);
}

/** The summit itself. The hub's own height is the cable car station below it, and OSM says 3227. */
export const SUMMIT_ELE = 3226;
const SUMMIT_HUB = 'aiguille-rouge-summit';

const RANK: Record<PisteGrade, number> = {
  green: 0,
  blue: 1,
  red: 2,
  black: 3,
  natur: 4,
  unknown: 5,
};

/** Why the router would refuse this run for this skier. null = it is fine. */
export function pisteLimit(
  piste: { grade: PisteGrade; mogul: boolean; groomed: SkiEdge['groomed'] },
  profile: SkiProfile,
): string | null {
  const ceiling = CEILING_LABEL[profile.maxGrade];
  if (piste.grade === 'unknown') return '难度没有数据，路线不会带你走。';
  if (piste.grade === 'natur') {
    return profile.maxGrade === 'black' && profile.includeNatur
      ? null
      : "这条没有压雪，你没有选 Natur'，路线不会带你走。";
  }
  if (RANK[piste.grade] > RANK[profile.maxGrade]) return `比「${ceiling}」难，路线不会带你走。`;
  if ((piste.mogul || piste.groomed === 'no') && RANK[profile.maxGrade] < RANK.red) {
    return `有雪包或没有压雪，「${ceiling}」的路线不会走这里。`;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* One shape for all four kinds                                        */
/* ------------------------------------------------------------------ */

interface Place {
  id: string;
  label: string;
}

interface Feature {
  icon: ReactNode;
  name: string;
  /** Marks the name as French for screen readers. */
  french: boolean;
  context: string;
  stats: { label: string; value: string }[];
  /** Plain facts, most useful first. */
  facts: string[];
  /** Can hurt someone. The only lines with a warning triangle. */
  hazards: string[];
  /** Good to know before setting off, e.g. why no route goes here. */
  notes: string[];
  origin: Place | null;
  destination: Place | null;
  /** Says which exact point the two buttons use. */
  pickHint: string | null;
  /** The whole run or lift, to mark as closed. Empty when it is not part of any route. */
  closeIds: string[];
}

const ORIENTATION_ONLY = '只画出来帮你认路，不参与路线计算。';

function hazardOf(graph: SkiGraph, edge: SkiEdge | undefined): string[] {
  if (!edge?.hazardNote) return [];
  return [graph.meta.hazardNotes[edge.hazardNote] ?? edge.hazardNote];
}

function describe(
  selection: NonNullable<MapSelection>,
  display: SkiDisplay,
  graph: SkiGraph,
  profile: SkiProfile,
): Feature | null {
  switch (selection.kind) {
    case 'piste': {
      const piste = display.pistes.find((p) => p.id === selection.id);
      if (!piste) return null;
      const edge = graph.edges.find((e) => e.id === piste.id);
      // OSM cuts a run into slices. The sign, the length and the closure all belong to the whole run.
      const run = edge ? runSummaryForEdge(graph, edge.id) : null;
      const bottom = graph.nodes.find((n) => n.id === run?.bottomNodeId);
      const limit = pisteLimit({ ...piste, groomed: edge?.groomed ?? 'unknown' }, profile);
      const label = piste.name ?? `没名字的${PISTE_LABEL[piste.grade]}`;

      const stats: Feature['stats'] = [];
      if (run) {
        stats.push({ label: '全长', value: formatLength(run.totalLengthM) });
        stats.push({ label: '落差', value: formatMetres(run.totalDropM) });
      }
      if (run && bottom) {
        stats.push({
          label: '海拔',
          value: `${formatMetres(bottom.ele + run.totalDropM)} → ${formatMetres(bottom.ele)}`,
        });
      }

      const facts: string[] = [];
      if (!edge) facts.push(ORIENTATION_ONLY);
      if (piste.mogul) facts.push('有雪包。');
      else if (edge?.groomed === 'no') facts.push('没有压雪。');
      if (edge && !edge.hazardNote && edge.flat === 'yes') facts.push('中间有平路，单板要单脚蹬一段。');
      if (edge && !edge.hazardNote && edge.flat === 'possible') facts.push('可能有平路，单板留点速度。');

      return {
        icon: <PisteBadge grade={piste.grade} size={30} decorative />,
        name: label,
        french: piste.name !== null,
        context: [PISTE_LABEL[piste.grade], edge && SIDE_LABEL[edge.side]].filter(Boolean).join(' · '),
        stats,
        facts,
        hazards: hazardOf(graph, edge),
        notes: limit ? [limit] : [],
        // Mid-run you can only slide on, so a route starts at the lower end of the tapped slice.
        origin: edge ? { id: edge.to, label: `${label} ${edge.to === run?.bottomNodeId ? '下端' : '中段'}` } : null,
        destination: run ? { id: run.topNodeId, label: `${label} 起点` } : null,
        pickHint: edge ? '出发从你点的这一段往下算，导航会带你到整条雪道的起点。' : null,
        closeIds: edge ? closureIdsForEdge(graph, edge.id) : [],
      };
    }

    case 'lift': {
      const lift = display.lifts.find((l) => l.id === selection.id);
      if (!lift) return null;
      const edge = graph.edges.find((e) => e.id === lift.id);
      const type = LIFT_LABEL[lift.liftType];
      const label = lift.name ?? `没名字的${type}`;

      const stats: Feature['stats'] = [];
      if (edge) stats.push({ label: '长度', value: formatLength(edge.lengthM) });
      if (lift.bottomEle !== null && lift.topEle !== null) {
        stats.push({ label: '上升', value: formatMetres(Math.abs(lift.topEle - lift.bottomEle)) });
        stats.push({
          label: '海拔',
          value: `${formatMetres(lift.bottomEle)} → ${formatMetres(lift.topEle)}`,
        });
      }

      const facts: string[] = [];
      if (!edge) facts.push(ORIENTATION_ONLY);
      if (edge?.closesAt) {
        facts.push(
          edge.closesAtVerified
            ? `平时 ${edge.closesAt} 停止上行，来自官网常规时间。今天以站牌为准。`
            : `约 ${edge.closesAt} 停止上行，是估计，没有核实。先看站牌。`,
        );
      } else if (edge) {
        facts.push('关闭时间不知道，先看站牌。');
      }
      if (edge?.minutes != null) facts.push(`坐一趟约 ${Math.max(1, Math.round(edge.minutes))} 分钟，不含排队。`);
      if (lift.pedestrianDown === 'yes') facts.push('可以坐着下山。末班下行几点没有核实，先问工作人员。');

      const dragBlocked = lift.liftType === 'drag_lift' && profile.avoidDragLifts;
      return {
        icon: <LiftTypeIcon liftType={lift.liftType} size={28} />,
        name: label,
        french: lift.name !== null,
        context: [type, edge && SIDE_LABEL[edge.side]].filter(Boolean).join(' · '),
        stats,
        facts,
        hazards: hazardOf(graph, edge),
        notes: dragBlocked ? ['你选了避开拖牵，路线不会带你坐这条。'] : [],
        origin: edge ? { id: edge.from, label: `${label} 下站` } : null,
        destination: edge ? { id: edge.from, label: `${label} 下站` } : null,
        pickHint: edge ? '出发和导航都按下站算。' : null,
        closeIds: edge ? closureIdsForEdge(graph, edge.id) : [],
      };
    }

    case 'hub': {
      const hub = graph.hubs.find((h) => h.id === selection.id);
      if (!hub) return null;
      const home = hub.id === 'ucpa-1600';
      return {
        icon: home ? (
          <UcpaChaletIcon size={28} className="text-pine" />
        ) : (
          <PeakMarkIcon size={28} />
        ),
        // The height is in the row below, written the same way as everywhere else.
        name: hub.name.replace(/\s*3226\s?m$/, ''),
        french: false,
        context: home ? `我们住这里 · ${SIDE_LABEL[hub.side]}` : SIDE_LABEL[hub.side],
        stats: [
          {
            label: '海拔',
            value: hub.id === SUMMIT_HUB ? formatMetres(SUMMIT_ELE) : `约 ${formatMetres(hub.ele)}`,
          },
        ],
        facts: [
          `碰头就站在：${hub.meetSpot}。`,
          ...(hub.hasNavette ? ['附近有免费 Navette 班车，班次看站牌。'] : []),
          ...(hub.roadAccess ? [] : ['没有公路，车开不到这里。']),
        ],
        hazards: [],
        notes: hub.note ? [hub.note] : [],
        origin: { id: hub.id, label: hub.shortName },
        destination: { id: hub.id, label: hub.shortName },
        pickHint: null,
        closeIds: [],
      };
    }

    case 'zone': {
      const zone = display.zones.find((z) => z.id === selection.id);
      if (!zone) return null;
      const hub = graph.hubs.find((h) => h.id === ZONE_HUB[zone.id]);
      const place = hub ? { id: hub.id, label: hub.shortName } : null;
      return {
        icon: <PeakMarkIcon size={28} />,
        name: zone.name,
        french: false,
        context: SIDE_LABEL[zone.side],
        stats: [],
        facts: [zone.memory.replace(/3226\s?m/, formatMetres(SUMMIT_ELE)), `怎么回家：${zone.wayHome}`],
        hazards: [],
        notes: [],
        origin: place,
        destination: place,
        pickHint: hub ? `出发和导航都按 ${hub.shortName} 算。` : null,
        closeIds: [],
      };
    }
  }
}

/* ------------------------------------------------------------------ */
/* Card                                                                */
/* ------------------------------------------------------------------ */

export interface FeatureDrawerCardProps {
  selection: NonNullable<MapSelection>;
  display: SkiDisplay;
  graph: SkiGraph;
  profile: SkiProfile;
  closedEdgeIds: string[];
  /** Edge id -> 'HH:mm' of the sighting. */
  closedAtByEdge?: Record<string, string>;
  onToggleClosedEdge: (edgeId: string) => void;
  /** A whole run or lift in one go. Without it, its pieces go through onToggleClosedEdge one by one. */
  onToggleClosedEdges?: (edgeIds: string[]) => void;
  onPickOrigin: (hubOrNodeId: string, label: string) => void;
  onPickDestination: (hubOrNodeId: string, label: string) => void;
  onClose: () => void;
}

/** Shrinks and scrolls inside whatever height the host leaves it. */
export function FeatureDrawerCard({
  selection,
  display,
  graph,
  profile,
  closedEdgeIds,
  closedAtByEdge = {},
  onToggleClosedEdge,
  onToggleClosedEdges,
  onPickOrigin,
  onPickDestination,
  onClose,
}: FeatureDrawerCardProps) {
  const titleId = useId();
  const cardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
  }, []);

  const feature = describe(selection, display, graph, profile);
  if (!feature) return null;

  const { origin, destination, closeIds } = feature;
  const own = new Set(closeIds.map(facilityOf));
  const marked = closedEdgeIds.filter((id) => own.has(facilityOf(id)));
  const markedFacilities = new Set(marked.map(facilityOf));
  // Same rule as toggleClosedGroup: only a run that is closed from top to bottom can be reopened.
  const closed = closeIds.length > 0 && markedFacilities.size === own.size;
  const partly = !closed && marked.length > 0;
  const seenAt = marked.map((id) => closedAtByEdge[id]).filter((t) => t !== undefined).sort().pop();

  const toggleClosure = () => {
    if (onToggleClosedEdges) {
      onToggleClosedEdges(closeIds);
      return;
    }
    // Un-marking must pass back the very ids that were stored, e.g. a `~down` one.
    const changing = closed ? marked : closeIds.filter((id) => !markedFacilities.has(facilityOf(id)));
    for (const id of changing) onToggleClosedEdge(id);
  };

  return (
    <section
      ref={cardRef}
      tabIndex={-1}
      aria-labelledby={titleId}
      className="paper-card fade-in pointer-events-auto flex min-h-0 w-full flex-col overflow-hidden outline-none"
    >
      <header className="flex flex-none items-center gap-3 pt-1 pl-3">
        <span className="grid size-9 flex-none place-items-center">{feature.icon}</span>
        <div className="min-w-0 flex-1 py-1">
          <h3
            id={titleId}
            lang={feature.french ? 'fr' : undefined}
            className="line-clamp-2 text-title/6 font-semibold break-words"
          >
            {feature.name}
          </h3>
          <p className="line-clamp-2 text-label text-granite">{feature.context}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭这张卡片"
          className="press grid size-12 flex-none place-items-center self-start rounded-paper active:bg-sunken"
        >
          <CloseIcon size={22} />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-2">
        {feature.stats.length > 0 && (
          <dl className="m-0 mt-1 flex flex-wrap gap-x-5 gap-y-1 border-t border-line pt-2">
            {feature.stats.map(({ label, value }) => (
              <div key={label}>
                <dt className="text-micro text-granite">{label}</dt>
                <dd className="tnum m-0 text-label font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
        )}

        {(closed || partly) && (
          <p className="tnum mt-2 border-l-3 border-ink pl-2.5 text-label font-semibold">
            {closed
              ? `你${seenAt ? ` ${seenAt} ` : ''}看到它关了，路线会绕开。`
              : '只标了其中一部分。点下面的按钮，整条都算关。'}
          </p>
        )}
        {feature.hazards.map((text) => (
          <p key={text} className="mt-2 flex items-start gap-2 text-label">
            <WarningTriangleIcon size={18} className="mt-px flex-none" />
            <span className="min-w-0">{text}</span>
          </p>
        ))}
        {feature.notes.map((text) => (
          <p key={text} className="mt-2 border-l-3 border-line-strong pl-2.5 text-label font-medium">
            {text}
          </p>
        ))}
        {feature.facts.map((text) => (
          <p key={text} className="tnum mt-1.5 text-label">
            {text}
          </p>
        ))}
        {feature.pickHint && <p className="mt-1.5 text-micro text-granite">{feature.pickHint}</p>}
      </div>

      {(origin || destination || closeIds.length > 0) && (
        <footer className="flex flex-none flex-col gap-2 border-t border-line p-2">
          {(origin || destination) && (
            <div className="grid grid-cols-2 gap-2">
              {origin && (
                <button
                  type="button"
                  onClick={() => onPickOrigin(origin.id, origin.label)}
                  className="press h-12 rounded-paper border border-line-strong bg-surface text-label font-semibold active:bg-sunken"
                >
                  从这里出发
                </button>
              )}
              {destination && (
                <button
                  type="button"
                  onClick={() => onPickDestination(destination.id, destination.label)}
                  className="press h-12 rounded-paper bg-ink text-label font-semibold text-white"
                >
                  导航到这里
                </button>
              )}
            </div>
          )}
          {closeIds.length > 0 && (
            <button
              type="button"
              aria-pressed={closed}
              onClick={toggleClosure}
              className="press flex h-12 items-center justify-center gap-2 rounded-paper border border-line-strong text-label font-medium active:bg-sunken aria-pressed:border-ink aria-pressed:bg-sunken aria-pressed:font-semibold"
            >
              {closed ? <CheckIcon size={18} /> : <CloseIcon size={16} />}
              我看到它关了
              <span className="text-micro font-normal text-granite">
                {closed ? '再点一下撤销' : own.size > 1 ? '整条，只记今天' : '只记今天'}
              </span>
            </button>
          )}
        </footer>
      )}
    </section>
  );
}
