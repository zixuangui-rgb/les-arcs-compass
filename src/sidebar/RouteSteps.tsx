import { briefly, formatStepHeader, formatStepSignpost, leaveWarning, returnSignpost, sanitizeStepDisplayName, stepClosingLabel } from '@/copy/signpost';
import { groupClosedEdges } from '@/engine/closures';
import { startsInVillage } from '@/engine/router';
import type { CuratedInfo, RouteStep, SkiGraph } from '@/engine/types';
import { leaveAgainLine, returnNoteLines, routeNoteLines } from '@/routing/routeCopy';
import { closureIdsFor } from '@/state/stepState';
import { GradeBar, LiftMark, Rescue, Section } from './parts';
import { formatLength, warningsOf, warningsOnRun } from './tripModel';
import type { Trip } from './useTrip';

export interface RouteStepsProps {
  graph: SkiGraph;
  info: Pick<CuratedInfo, 'pisteRescuePhone' | 'emergencyPhone'>;
  trip: Trip;
  clockMinutes: number;
  closedEdgeIds: readonly string[];
  closedAtByEdge: Readonly<Record<string, string>>;
  onFocusStep: (index: number) => void;
  onClosed: (edgeIds: string[]) => void;
  onReopen: (edgeIds: string[]) => void;
}

/** Numbers beside the name: how long, how far down, or until when. */
function metaOf(graph: SkiGraph, step: RouteStep): string | null {
  switch (step.kind) {
    case 'lift':
      return stepClosingLabel(graph, step);
    case 'navette':
      return '20–30 分钟一班，以站牌为准';
    case 'walk':
      return `约 ${step.minutes} 分钟${step.climbM >= 5 ? `，上坡 ${step.climbM} m` : ''}`;
    case 'piste':
      return `${formatLength(step.lengthM)}${step.dropM >= 5 ? ` · 落差 ${step.dropM} m` : ''}`;
  }
}

function Step({ graph, trip, index, onFocusStep, onClosed }: Pick<RouteStepsProps, 'graph' | 'trip' | 'onFocusStep' | 'onClosed'> & { index: number }) {
  const { steps, trapClusterIds, activeStep } = trip;
  const step = steps[index]!;
  const next = steps[index + 1];
  const name = sanitizeStepDisplayName(graph, step, next, trapClusterIds);
  const leave = leaveWarning(step, trapClusterIds);
  // Not `step.edgeIds[0]`: that is often a few metres of link in front of the run, which the sign does not close.
  const closes = closureIdsFor(graph, step);
  const active = activeStep === index;
  return (
    <li className="route-step" data-active={active || undefined}>
      <button
        type="button"
        aria-pressed={active}
        aria-label={`第 ${index + 1} 步，${formatStepSignpost(graph, step, next, trapClusterIds)}`}
        className="row-btn"
        onClick={() => onFocusStep(index)}
      >
        {step.kind === 'piste' ? <GradeBar grade={step.grade ?? 'unknown'} /> : step.kind === 'lift' ? <LiftMark /> : <span aria-hidden="true" className="grade-bar" />}
        <span>
          <span className="block text-note text-ink-2">{formatStepHeader(index, steps.length, step, trapClusterIds)}</span>
          {/* Beside 坐 Navette the bare name of the stop would read as the place it goes to. */}
          <span className="block font-bold">{step.kind === 'navette' && step.fromName !== null ? `在 ${name} 上车` : name}</span>
          <span className="block text-note text-ink-2">{metaOf(graph, step)}</span>
          {step.kind === 'navette' && step.toName !== null && <span className="block text-note">到 {step.toName} 下车</span>}
        </span>
      </button>
      {leave && <p className="warning font-bold">{leave}</p>}
      {warningsOf(graph, step).map((line) => (
        <p key={line} className="warning">
          {line}
        </p>
      ))}
      <div className="step-actions">
        {active && (
          <button type="button" className="word-btn text-note min-[960px]:hidden" onClick={() => trip.setOpen(false)}>
            在地图上看
          </button>
        )}
        {closes.length > 0 && (
          <button type="button" aria-label={`${name}，这里关了`} className="word-btn ml-auto text-note" onClick={() => onClosed(closes)}>
            这里关了
          </button>
        )}
      </div>
    </li>
  );
}

function ClosedToday({ graph, closedEdgeIds, closedAtByEdge, onReopen }: Pick<RouteStepsProps, 'graph' | 'closedEdgeIds' | 'closedAtByEdge' | 'onReopen'>) {
  const groups = groupClosedEdges(graph, closedEdgeIds, closedAtByEdge);
  if (groups.length === 0) return null;
  return (
    <details className="closed-list" open={groups.length <= 3}>
      <summary>今日已标记关闭（{groups.length}）</summary>
      <ul>
        {groups.map((g) => (
          <li key={g.key} className="flex items-center gap-x-3">
            {g.grade ? <GradeBar grade={g.grade} /> : <LiftMark />}
            <span>
              {g.label}
              {g.markedAt && <span className="text-note text-ink-2"> · {g.markedAt}</span>}
            </span>
            <button type="button" aria-label={`恢复 ${g.label}`} className="word-btn ml-auto" onClick={() => onReopen(g.edgeIds)}>
              恢复
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

const Lines = ({ lines, className = 'warning' }: { lines: readonly string[]; className?: string }) =>
  lines.map((line) => (
    <p key={line} className={className}>
      {line}
    </p>
  ));

/** What stands above the steps: when to leave, what to know, or why there is no way. */
function Answer({ graph, info, trip, clockMinutes }: Pick<RouteStepsProps, 'graph' | 'info' | 'trip' | 'clockMinutes'>) {
  const { result, late, destination, origin, options, steps } = trip;
  if (result === null || destination === null) return null;
  if (result.kind === 'refused') {
    return (
      <div role="status">
        <p className="font-bold">{result.message}</p>
        {result.reason === 'after_dark' && <Rescue info={info} />}
      </div>
    );
  }
  if (result.kind === 'return') {
    const { plan } = result;
    // The start is an assumption until somebody has said otherwise. It must not tell a skier on the mountain they are home.
    if (plan.status === 'home' && origin.assumed) return <p className="font-bold">出发地现在是 UCPA 1600。人在山上，先改出发地。</p>;
    const inVillage = startsInVillage(graph, origin.nodeId, options);
    const copy = returnSignpost(plan, { clockMinutes, maxGrade: options.maxGrade, inVillage, graph });
    const refused = plan.primary === null && plan.status !== 'home';
    return (
      <div role="status">
        {refused ? (
          copy.lines.map((line, i) => (
            <p key={line} className={i === 0 ? 'font-bold' : undefined}>
              {line}
            </p>
          ))
        ) : (
          <p className="route-strip">{briefly(copy.lines)}</p>
        )}
        {refused && <Rescue info={info} />}
        {result.trapWarning && <p className="warning font-bold">{result.trapWarning}</p>}
        <Lines lines={returnNoteLines(plan)} />
      </div>
    );
  }
  const leave = leaveAgainLine(result.returnPlan, destination.kind === 'piste');
  return (
    <div role="status">
      {leave && <p className="route-strip">{leave}</p>}
      {late && <p className="warning font-bold">按原起点现在动身已偏晚；若已在途中请更新出发地</p>}
      {result.liftTopWarning && <p className="warning font-bold">{result.liftTopWarning}</p>}
      <Lines lines={routeNoteLines(result.route)} />
      {steps.length === 0 && <p>已在这里。</p>}
    </div>
  );
}

export function RouteSteps(props: RouteStepsProps) {
  const { graph, trip } = props;
  const { destination, result, steps } = trip;
  const onRun = warningsOnRun(graph, result, destination);
  return (
    <>
      {destination && result && (
        <Section title="路线" id="route-answer">
          <div className="flex items-baseline justify-between gap-x-4">
            <h2 className="font-bold">{destination.kind === 'home' ? '回 UCPA 1600' : `去 ${destination.name}`}</h2>
            <button type="button" className="word-btn" onClick={() => trip.chooseDestination(null)}>
              清除路线
            </button>
          </div>
          <Answer {...props} />
          {steps.length > 0 && (
            <ol>
              {steps.map((step, i) => (
                <Step key={`${i}-${step.edgeIds[0]}`} {...props} index={i} />
              ))}
            </ol>
          )}
          {result.kind === 'route' && destination.kind === 'piste' && (
            <div className="route-step">
              <p className="flex items-center gap-x-3 font-bold">
                <GradeBar grade={destination.grade ?? 'unknown'} />
                到 {destination.name} 起点
              </p>
              <Lines lines={onRun} />
            </div>
          )}
          {result.kind === 'route' && destination.kind === 'lift' && steps.length > 0 && <p className="route-step font-bold">到 {destination.name} 下站</p>}
        </Section>
      )}
      <ClosedToday {...props} />
    </>
  );
}
