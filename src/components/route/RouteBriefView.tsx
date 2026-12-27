/**
 * A route you can read on one chairlift ride: the whole trip as a list, or one step at a time.
 * Stepping is always by hand; nothing here claims to know that you have arrived.
 */
import { useEffect, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import { planningClose, toClock } from '@/engine/router';
import type { JunctionAlert, PisteGrade, RouteResult, RouteStep, SkiEdge, SkiGraph } from '@/engine/types';
import {
  ChevronRightIcon,
  LiftTypeIcon,
  NavetteBusIcon,
  PISTE_LABEL,
  PisteBadge,
  SnowboardIcon,
  WalkIcon,
  WarningTriangleIcon,
} from '@/components/icons/AlpineIcons';
import type { SkiProfile } from '@/components/shell/ProfileSheet';
import { LIFT_WORD, clusterRuns, formatEle } from './LocationPicker';
import type { PlacePick } from './LocationPicker';

/* ------------------------------------------------------------------ */
/* Closures                                                            */
/* ------------------------------------------------------------------ */

/** Both directions of a lift share the part before `~`; the router closes them together. */
const facility = (edgeId: string) => edgeId.split('~')[0]!;

/**
 * Everything one "closed" sign covers: a lift, or all pieces of the run with that name. Closing a single
 * OSM fragment would send people around it and straight back onto the same closed run.
 */
export function closureIdsFor(graph: SkiGraph, step: RouteStep): string[] {
  const onStep = new Set(step.edgeIds);
  if (step.kind === 'lift') {
    return [...new Set(graph.edges.filter((e) => e.kind === 'lift' && onStep.has(e.id)).map((e) => facility(e.id)))];
  }
  if (step.kind !== 'piste') return [];
  const pieces = graph.edges.filter((e) => e.kind === 'piste' && onStep.has(e.id));
  const signed = pieces.filter((e) => e.name === step.name && e.grade === step.grade);
  if (step.name === null || signed.length === 0) return pieces.map((e) => e.id);
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const namesakes = graph.edges.filter((e) => e.kind === 'piste' && e.name === step.name && e.grade === step.grade);
  return clusterRuns(namesakes, nodes)
    .filter((run) => run.some((e) => onStep.has(e.id)))
    .flat()
    .map((e) => e.id);
}

/* ------------------------------------------------------------------ */
/* Wording                                                             */
/* ------------------------------------------------------------------ */

export function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)}\u00a0km` : `${Math.max(10, Math.round(m / 10) * 10)}\u00a0m`;
}

export const formatRange = ([quick, slow]: [number, number]): string => (quick === slow ? `${slow} 分` : `${quick}–${slow} 分`);

const PISTE_FR: Record<PisteGrade, string | null> = {
  green: 'Piste verte',
  blue: 'Piste bleue',
  red: 'Piste rouge',
  black: 'Piste noire',
  natur: "Natur'",
  unknown: null,
};

/** The engine's title without its trailing figures, which get a line of their own. */
export function StepTitle({ step }: { step: RouteStep }) {
  const plain = step.title.replace(/（[^（）]*）$/, '').trim();
  const at = step.name ? plain.indexOf(step.name) : -1;
  if (!step.name || at < 0) return <>{plain}</>;
  return (
    <>
      {plain.slice(0, at)}
      <span lang="fr">{step.name}</span>
      {plain.slice(at + step.name.length)}
    </>
  );
}

function signWord(step: RouteStep): string | null {
  if (step.kind === 'lift') return LIFT_WORD[step.liftType ?? 'unknown'].fr;
  if (step.kind === 'piste') return PISTE_FR[step.grade ?? 'unknown'];
  return step.kind === 'navette' ? 'Navette gratuite' : null;
}

function factsOf(step: RouteStep): string {
  const time = `约 ${step.minutes} 分`;
  switch (step.kind) {
    case 'lift':
      return `${step.dropM < 0 ? '上升' : '下降'} ${Math.abs(step.dropM)} m · ${time}，含排队`;
    case 'navette':
      return `${time}，含等车`;
    case 'walk':
      return [formatDistance(step.lengthM), step.climbM > 0 ? `上坡 ${step.climbM} m` : null, time].filter(Boolean).join(' · ');
    case 'piste':
      return [formatDistance(step.lengthM), step.dropM >= 5 ? `落差 ${step.dropM} m` : '基本是平的', time, step.mogul ? '有雪包' : null]
        .filter(Boolean)
        .join(' · ');
  }
}

function lastRide(step: RouteStep, edges: ReadonlyMap<string, SkiEdge>): string | null {
  if (step.kind !== 'lift') return null;
  if (step.isDownload) return '末班下行时间没有核实，先问工作人员。';
  const lift = step.edgeIds.map((id) => edges.get(id)).find((e) => e?.kind === 'lift');
  const close = lift ? planningClose(lift) : null;
  if (!lift || close === null) return null;
  return lift.closesAtVerified ? `平常约 ${toClock(close)} 停，以站牌为准。` : `停运时间没有核实，按 ${toClock(close)} 估算。`;
}

const JUNCTION_BADGE: Record<JunctionAlert['reason'], string> = {
  over_limit: '不走',
  no_return: '那边回不来',
  harder: '更陡，不走',
};

function junctionPlace(j: JunctionAlert, step: RouteStep): string {
  if (j.atM <= 20) return '这段一开始';
  if (j.atM >= step.lengthM - 20) return '这段末尾';
  return `滑出约 ${formatDistance(j.atM)}`;
}

/* ------------------------------------------------------------------ */
/* View                                                                */
/* ------------------------------------------------------------------ */

export interface RouteBriefViewProps {
  route: RouteResult;
  graph: SkiGraph;
  /** null = the whole list, otherwise one step at a time. */
  activeStepIndex: number | null;
  onSelectStep: (idx: number | null) => void;
  closedEdgeIds: string[];
  /**
   * Called once per edge, several times in one tap when a run consists of several pieces.
   * The host must update from the previous state: `setClosed((ids) => ...)`.
   */
  onToggleClosedEdge: (edgeId: string) => void;
  profile: SkiProfile;
  ceilingRaisedNotice?: string | null;
  /** One summary line, no altitude strip. */
  compactHeader?: boolean;
  /** Make room and show this step on the map. Without it the button is left out. */
  onShowStepOnMap?: (idx: number) => void;
  /** "I am at the start of this step": plan again from there. */
  onStartFromStep?: (place: PlacePick) => void;
}

export function RouteBriefView({
  route,
  graph,
  activeStepIndex,
  onSelectStep,
  closedEdgeIds,
  onToggleClosedEdge,
  profile,
  ceilingRaisedNotice = null,
  compactHeader = false,
  onShowStepOnMap,
  onStartFromStep,
}: RouteBriefViewProps) {
  const edges = useMemo(() => new Map(graph.edges.map((e) => [e.id, e])), [graph]);
  const { steps } = route;
  const snowboard = profile.equipment === 'snowboard';
  const index = activeStepIndex;
  const active = index === null ? undefined : steps[index];

  if (steps.length === 0) return null;

  const markClosed = (step: RouteStep) => {
    const already = new Set(closedEdgeIds.map(facility));
    // Step numbers mean something else on the new route.
    if (index !== null) onSelectStep(null);
    for (const id of closureIdsFor(graph, step)) if (!already.has(facility(id))) onToggleClosedEdge(id);
  };

  if (active && index !== null) {
    const first = edges.get(active.edgeIds[0] ?? '');
    return (
      <StepFocus
        step={active}
        index={index}
        count={steps.length}
        range={route.minutesRange}
        snowboard={snowboard}
        lastRideText={lastRide(active, edges)}
        onSelectStep={onSelectStep}
        onMarkClosed={() => markClosed(active)}
        onShowOnMap={onShowStepOnMap && (() => onShowStepOnMap(index))}
        onStartHere={
          onStartFromStep && first && index > 0
            ? () => onStartFromStep({ id: first.from, label: active.fromName ?? `${active.name ?? '这一段'} 起点` })
            : undefined
        }
      />
    );
  }

  return (
    <div>
      <Summary route={route} />
      {!compactHeader && <AltitudeStrip route={route} />}

      <div className="mt-3 flex flex-col gap-2 empty:hidden">
        {ceilingRaisedNotice && <Notice>{ceilingRaisedNotice}</Notice>}
        {snowboard && <FlatNotice route={route} />}
        {/* The flat-ground sentences are already said, with step numbers, by FlatNotice. */}
        {route.notes
          .filter((note) => !(snowboard && note.includes('平路')))
          .map((note) => (
            <Notice key={note}>{note}</Notice>
          ))}
      </div>

      <ol className="m-0 mt-4 flex list-none flex-col gap-2 p-0">
        {steps.map((step, i) => (
          <li key={`${i}-${step.edgeIds[0]}`} className="paper-card">
            <button
              type="button"
              onClick={() => onSelectStep(i)}
              className="press flex w-full items-start gap-3 rounded-paper p-3 text-left active:bg-sunken"
            >
              <span className="tnum w-5 flex-none text-center text-body font-semibold">{i + 1}</span>
              <StepIcon step={step} size={24} className="mt-0.5 flex-none" />
              <span className="min-w-0 flex-1">
                <span className="block text-body font-semibold">
                  <StepTitle step={step} />
                </span>
                <SignWord step={step} />
                <span className="tnum block text-label">{factsOf(step)}</span>
              </span>
              <ChevronRightIcon size={18} className="mt-1 flex-none text-granite" />
            </button>
            <div className="px-3 pb-3 empty:hidden">
              <StepWarnings step={step} snowboard={snowboard} lastRideText={lastRide(step, edges)} limit={3} />
              {(step.kind === 'lift' || step.kind === 'piste') && <ClosedButton step={step} onClick={() => markClosed(step)} />}
            </div>
          </li>
        ))}
      </ol>

      {steps.length > 1 && (
        <button
          type="button"
          onClick={() => onSelectStep(0)}
          className="press mt-4 h-14 w-full rounded-paper bg-ink text-title font-semibold text-white"
        >
          一段一段看
        </button>
      )}
    </div>
  );
}

/* ---------- One step at a time ---------- */

interface StepFocusProps {
  step: RouteStep;
  index: number;
  count: number;
  range: [number, number];
  snowboard: boolean;
  lastRideText: string | null;
  onSelectStep: (idx: number | null) => void;
  onMarkClosed: () => void;
  onShowOnMap?: () => void;
  onStartHere?: () => void;
}

function StepFocus({
  step,
  index,
  count,
  range,
  snowboard,
  lastRideText,
  onSelectStep,
  onMarkClosed,
  onShowOnMap,
  onStartHere,
}: StepFocusProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  // The list above may have been scrolled far down.
  useEffect(() => {
    rootRef.current?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const stepButton =
    'press h-14 rounded-paper border border-line-strong bg-surface text-body font-semibold active:bg-sunken disabled:border-line disabled:font-normal disabled:text-granite';

  return (
    <div ref={rootRef}>
      <div className="flex items-center justify-between gap-2">
        <p className="tnum text-label">
          第 {index + 1} / {count} 段 · 全程 {formatRange(range)}
        </p>
        <button
          type="button"
          onClick={() => onSelectStep(null)}
          className="press h-12 flex-none rounded-paper px-3 text-label font-semibold underline underline-offset-4 active:bg-sunken"
        >
          看全程
        </button>
      </div>

      <div className="paper-card mt-1 p-4" aria-live="polite">
        <div className="flex items-start gap-3">
          <StepIcon step={step} size={32} className="flex-none" />
          <div className="min-w-0 flex-1">
            <p className="text-display font-semibold">
              <StepTitle step={step} />
            </p>
            <SignWord step={step} />
            <p className="tnum mt-1 text-body">{factsOf(step)}</p>
            {step.toName && step.kind !== 'navette' && step.kind !== 'walk' && <p className="text-body">到 {step.toName}</p>}
          </div>
        </div>
        <StepWarnings step={step} snowboard={snowboard} lastRideText={lastRideText} limit={null} />
      </div>

      {count > 1 && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" disabled={index === 0} onClick={() => onSelectStep(index - 1)} className={stepButton}>
            上一处
          </button>
          <button type="button" disabled={index === count - 1} onClick={() => onSelectStep(index + 1)} className={stepButton}>
            下一处
          </button>
        </div>
      )}
      {onShowOnMap && (
        <button type="button" onClick={onShowOnMap} className={`${stepButton} mt-2 w-full`}>
          在地图上看这一段
        </button>
      )}
      <div className="mt-1 flex flex-wrap gap-x-4">
        {(step.kind === 'lift' || step.kind === 'piste') && <ClosedButton step={step} onClick={onMarkClosed} />}
        {onStartHere && (
          <button type="button" onClick={onStartHere} className="press min-h-12 text-label font-semibold underline underline-offset-4">
            我到这一段了，从这里重算
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------- Pieces ---------- */

function StepIcon({ step, size, className }: { step: RouteStep; size: number; className?: string }) {
  switch (step.kind) {
    case 'lift':
      return <LiftTypeIcon liftType={step.liftType ?? 'unknown'} size={size} className={className} />;
    case 'piste':
      return <PisteBadge grade={step.grade ?? 'unknown'} size={size} decorative className={className} />;
    case 'navette':
      return <NavetteBusIcon size={size} className={className} />;
    case 'walk':
      return <WalkIcon size={size} className={className} />;
  }
}

function SignWord({ step }: { step: RouteStep }) {
  const word = signWord(step);
  return word ? (
    <span lang="fr" className="block text-label text-granite">
      {word}
      {step.kind !== 'navette' && step.name ? ` ${step.name}` : ''}
    </span>
  ) : null;
}

function ClosedButton({ step, onClick }: { step: RouteStep; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`看到${step.name ?? '这一段'}关了？标记关闭并重新找路`}
      className="press min-h-12 text-label font-semibold underline underline-offset-4"
    >
      看到它关了？
    </button>
  );
}

/** Ink, icon, plain words. No colour of its own. */
export function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="tnum flex items-start gap-2 text-label">
      <WarningTriangleIcon size={18} className="mt-px flex-none" />
      <span className="min-w-0 flex-1">{children}</span>
    </p>
  );
}

function Summary({ route }: { route: RouteResult }) {
  const facts = [
    route.liftCount > 0 ? `缆车 ${route.liftCount} 部` : '不坐缆车',
    route.pisteM > 0 ? `滑 ${formatDistance(route.pisteM)}` : '不用滑',
    route.pisteM > 0 ? `落差 ${route.dropM} m` : null,
    route.usesNavette ? '含免费班车' : null,
  ].filter(Boolean);
  return (
    <div>
      <p className="tnum text-display font-semibold">{formatRange(route.minutesRange)}</p>
      <p className="tnum text-body">{facts.join(' · ')}</p>
      {route.hardestGrade && (
        <p className="mt-1 flex items-center gap-1.5 text-label">
          <PisteBadge grade={route.hardestGrade} size={18} decorative className="flex-none" />
          最难的一段是{PISTE_LABEL[route.hardestGrade]}
        </p>
      )}
    </div>
  );
}

/** Says which steps, and says separately what the data does not know. */
function FlatNotice({ route }: { route: RouteResult }) {
  const numbers = (flat: RouteStep['flat']) => route.steps.flatMap((s, i) => (s.kind === 'piste' && s.flat === flat ? [i + 1] : []));
  const [sure, maybe, unknown] = [numbers('yes'), numbers('possible'), numbers('unknown')];
  // A step reports only its worst flag, so the engine's own note can know about gaps the steps hide.
  const gaps = unknown.length > 0 || route.notes.some((n) => n.includes('平路情况没有数据'));
  if (sure.length === 0 && maybe.length === 0 && !gaps) return null;
  return (
    <div className="rounded-paper border border-line-strong bg-surface p-3">
      <p className="flex items-center gap-2 text-body font-semibold">
        <SnowboardIcon size={20} className="flex-none" />
        单板留意平路
      </p>
      <div className="tnum mt-1 text-label">
        {sure.length > 0 && <p>第 {sure.join('、')} 段有平路，要准备单脚蹬一段。</p>}
        {maybe.length > 0 && <p>第 {maybe.join('、')} 段可能有平路，多长没有可靠数据。</p>}
        {gaps && <p>{unknown.length > 0 ? `第 ${unknown.join('、')} 段` : '还有几小段'}平不平没有数据，到了再看。</p>}
      </div>
    </div>
  );
}

function StepWarnings({
  step,
  snowboard,
  lastRideText,
  limit,
}: {
  step: RouteStep;
  snowboard: boolean;
  lastRideText: string | null;
  /** The engine sorts the most serious first, so a cut never hides the worst. null = all, in riding order. */
  limit: number | null;
}) {
  const junctions = limit === null ? [...step.junctions].sort((a, b) => a.atM - b.atM) : step.junctions.slice(0, limit);
  const rest = step.junctions.length - junctions.length;
  const flat = snowboard && step.kind === 'piste' && (step.flat === 'yes' || step.flat === 'possible');
  if (junctions.length === 0 && step.hazards.length === 0 && !flat && !lastRideText) return null;
  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-line pt-2">
      {lastRideText && <p className="tnum text-label">{lastRideText}</p>}
      {junctions.map((j) => (
        <div key={`${j.atM}/${j.name}/${j.grade}`} className="rounded-paper border border-line-strong p-2">
          <p className="tnum flex flex-wrap items-center gap-x-1.5 text-label font-semibold">
            <WarningTriangleIcon size={18} className="flex-none" />
            {junctionPlace(j, step)}
            <PisteBadge grade={j.grade} size={18} decorative className="flex-none" />
            <span>
              {j.name ? <span lang="fr">{j.name}</span> : `没名字的${PISTE_LABEL[j.grade]}`}：{JUNCTION_BADGE[j.reason]}
            </span>
          </p>
          <p className="mt-1 text-label">{j.text}</p>
        </div>
      ))}
      {rest > 0 && <p className="tnum text-label">这段还有 {rest} 个岔口，点开这一段看全。</p>}
      {step.hazards.map((h) => (
        <Notice key={h}>{h}</Notice>
      ))}
      {flat && <Notice>{step.flat === 'yes' ? '这段有平路，单板要准备单脚蹬。' : '这段可能有平路，多长没有可靠数据。'}</Notice>}
    </div>
  );
}

/* ---------- Altitude strip ---------- */

interface Milestone {
  index: number;
  ele: number;
  via: 'lift' | 'bus' | 'slope';
}

/** Start, both ends of every ride, finish. Everything in between would only be DEM noise. */
function milestonesOf(route: RouteResult): Milestone[] {
  const out: Milestone[] = [];
  const push = (index: number, via: Milestone['via'], always = false) => {
    const ele = route.altitude[index]?.ele;
    const last = out[out.length - 1];
    if (ele === undefined || last?.index === index) return;
    // Walking across to the next station is not a feature of the mountain.
    if (!always && via === 'slope' && last && Math.abs(ele - last.ele) < 20) return;
    out.push({ index, ele, via });
  };
  let at = 0;
  push(0, 'slope', true);
  for (const step of route.steps) {
    const start = at;
    at += step.edgeIds.length; // altitude[n] is the point after n edges
    if (step.kind !== 'lift' && step.kind !== 'navette') continue;
    push(start, 'slope');
    push(at, step.kind === 'lift' ? 'lift' : 'bus');
  }
  push(at, 'slope', true);
  return out;
}

const DASH: Record<Milestone['via'], string | undefined> = { lift: '5 3', bus: '1.5 3', slope: undefined };

function AltitudeStrip({ route }: { route: RouteResult }) {
  const points = milestonesOf(route);
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || points.length < 2) return null;
  const low = Math.min(...points.map((p) => p.ele));
  const span = Math.max(100, Math.max(...points.map((p) => p.ele)) - low);
  const x = (i: number) => (i / (points.length - 1)) * 100;
  const y = (ele: number) => 94 - ((ele - low) / span) * 88;
  const peaks = points.flatMap((p, i) => {
    const [before, after] = [points[i - 1], points[i + 1]];
    return before && after && p.ele > before.ele && p.ele >= after.ele ? [{ ...p, i }] : [];
  });
  const spoken = [
    `起点约 ${formatEle(first.ele)}`,
    ...peaks.map((p) => `上到约 ${formatEle(p.ele)}`),
    `终点约 ${formatEle(last.ele)}`,
  ].join('，');

  return (
    <figure className="m-0 mt-3">
      <div role="img" aria-label={`海拔示意：${spoken}`}>
        <div className="relative mt-6 h-14">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden="true">
            {points.slice(1).map((p, i) => (
              <path
                key={p.index}
                d={`M${x(i)} ${y(points[i]!.ele)}L${x(i + 1)} ${y(p.ele)}`}
                fill="none"
                stroke="var(--color-ink)"
                strokeWidth={2}
                strokeDasharray={DASH[p.via]}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          {peaks.map((p) => (
            <span
              key={p.index}
              className="tnum absolute -translate-x-1/2 -translate-y-full whitespace-nowrap pb-0.5 text-micro font-semibold"
              style={{ left: `${x(p.i)}%`, top: `${y(p.ele)}%` }}
            >
              {formatEle(p.ele)}
            </span>
          ))}
        </div>
        <div className="tnum mt-1 flex justify-between text-micro font-semibold">
          <span>起点 {formatEle(first.ele)}</span>
          <span>终点 {formatEle(last.ele)}</span>
        </div>
      </div>
      <figcaption className="text-micro text-granite">
        海拔为约数，横向不按比例。实线滑或走，虚线坐缆车{route.usesNavette ? '，点线坐班车' : ''}。
      </figcaption>
    </figure>
  );
}
