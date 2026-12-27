import { useEffect, useState } from 'react';
import { candidateLabel, GPS_LINE } from '@/copy/screen';
import type { GpsTrouble } from '@/copy/screen';
import { briefly, formatStepHeader, sanitizeStepDisplayName } from '@/copy/signpost';
import type { CuratedInfo, GpsCandidate, HubPoint, SkiGraph } from '@/engine/types';
import { telHref } from '@/state/sosFormat';
import type { Covered } from '@/world/framing';
import type { PickHit } from '@/world/types';
import { MistStrip } from './MistStrip';
import { NoticeLine } from './NoticeLine';
import { stepMeta, stepWords } from './routeModel';
import type { RouteModel } from './routeModel';
import { FitName } from './text';
import type { Notice } from './uiState';

interface Shared {
  /** Without the 3D mist the words need a sheet to stand on. */
  solid: boolean;
  onCover?: (covered: Covered | null) => void;
}

/* ------------------------------------------------------------------ */
/* Where are you?                                                      */
/* ------------------------------------------------------------------ */

export interface AskStripProps extends Shared {
  trouble: GpsTrouble;
  /** Metres, when the phone has an answer that is not certain. */
  accuracyM: number | null;
  candidates: readonly GpsCandidate[];
  /** In the order they are offered: `hubsNear()`. */
  hubs: readonly HubPoint[];
  onCandidate: (c: GpsCandidate) => void;
  onHub: (hub: HubPoint) => void;
  onLocate: () => void;
}

const keyOf = (c: GpsCandidate) => `${c.kind}-${c.id}-${c.nodeId}`;

export function AskStrip({ solid, onCover, trouble, accuracyM, candidates, hubs, onCandidate, onHub, onLocate }: AskStripProps) {
  const [none, setNone] = useState(false);
  // `都不是` was said about other candidates than these.
  const offered = candidates.map(keyOf).join();
  useEffect(() => setNone(false), [offered]);
  const asking = candidates.length > 0 && !none;
  const note = asking
    ? accuracyM !== null && Number.isFinite(accuracyM) ? `± ${Math.max(1, Math.round(accuracyM))} m，看现场牌子` : '看现场牌子'
    : trouble ? GPS_LINE[trouble] : null;
  return (
    <MistStrip solid={solid} label="从哪里出发" onCover={onCover}>
      {note && (
        <p role="status" className="text-note text-ink-2">
          {note}
        </p>
      )}
      <h2 className="font-bold">你在哪？</h2>
      {/* All of them at once: what lies beyond the edge of a row that slides is not an answer anybody sees. */}
      <div className="live flex flex-wrap gap-x-5 gap-y-0">
        {asking ? (
          <>
            {candidates.map((c) => (
              <button key={keyOf(c)} type="button" className="hit min-h-12" onClick={() => onCandidate(c)}>
                {candidateLabel(c)}
              </button>
            ))}
            <button type="button" className="hit min-h-12" onClick={() => setNone(true)}>
              都不是
            </button>
          </>
        ) : (
          <>
            {trouble !== 'locating' && (
              <button type="button" className="hit min-h-12 font-bold" onClick={() => { setNone(false); onLocate(); }}>
                用定位
              </button>
            )}
            {hubs.map((hub) => (
              <button key={hub.id} type="button" className="hit min-h-12" onClick={() => onHub(hub)}>
                {hub.shortName}
              </button>
            ))}
          </>
        )}
      </div>
      <p className="mb-2 text-note text-ink-2">也可点山上的缆车或雪道</p>
    </MistStrip>
  );
}

/* ------------------------------------------------------------------ */
/* The way                                                             */
/* ------------------------------------------------------------------ */

export interface RouteStripProps extends Shared {
  graph: SkiGraph;
  model: RouteModel;
  step: number;
  clusters: ReadonlySet<string>;
  /** 从 Arc 2000 出发, or 你在 Arc 2000 where no way is offered. */
  origin: string;
  /** The rescue numbers as printed in the curated data. */
  info: Pick<CuratedInfo, 'pisteRescuePhone' | 'emergencyPhone'>;
  notice: Notice | null;
  /** There is something here that a sign can close. */
  canClose: boolean;
  onStep: (step: number) => void;
  onOrigin: () => void;
  onChangeSkill: () => void;
  onClosed: () => void;
  onNotice: () => void;
  onChoose: (hit: PickHit) => void;
}

/** Underlined like SOS: the same rule for everything that calls for help. */
function Call({ label, phone }: { label: string; phone: string }) {
  return (
    <a href={telHref(phone)} className="live flex min-h-14 min-w-14 flex-col justify-center">
      <span className="text-note text-ink-2">{label}</span>
      <span className="text-compact whitespace-nowrap underline decoration-2 underline-offset-[6px]">{phone.replace('(0)', '').replace(/\s+/g, ' ')}</span>
    </a>
  );
}

/** No way is offered: no line on the mountain, and the numbers right here instead of behind SOS. */
function Refusal({ model, info, origin, onChangeSkill, onOrigin }: Pick<RouteStripProps, 'model' | 'info' | 'origin' | 'onChangeSkill' | 'onOrigin'>) {
  const { lines, showRescue, showEmergency, offerChange } = model.copy;
  return (
    <>
      <div role="status">
        {lines.map((line, i) => (
          <p key={line} className={i === 0 ? 'font-bold' : undefined}>
            {line}
          </p>
        ))}
      </div>
      {(showRescue || showEmergency) && (
        <div className="mt-1 mb-1 flex flex-wrap justify-between gap-x-4">
          {showRescue && <Call label="雪道救援" phone={info.pisteRescuePhone} />}
          {showEmergency && <Call label="欧洲急救" phone={info.emergencyPhone} />}
        </div>
      )}
      <div className="flex justify-between gap-x-6">
        <button type="button" className="hit text-note" onClick={onOrigin}>
          {origin} · <span className="ml-1 font-bold">改</span>
        </button>
        {offerChange && (
          <button type="button" className="hit font-bold" onClick={onChangeSkill}>
            改水平
          </button>
        )}
      </div>
    </>
  );
}

function Steps({ graph, model, step: at, clusters, origin, canClose, onStep, onOrigin, onClosed, quiet }: RouteStripProps & { quiet: boolean }) {
  const { steps, copy } = model;
  const step = steps[at]!;
  const name = sanitizeStepDisplayName(graph, step, steps[at + 1], clusters);
  const { leave, forks, own, next } = stepWords(graph, steps, at, clusters);
  const [turned, setTurned] = useState(0);
  useEffect(() => setTurned(0), [model.key, at]);

  const meta = stepMeta(graph, step);
  const brief = briefly(copy.lines);
  return (
    <>
      {at === 0 && !quiet && (
        // The dot belongs between the two. Where the second takes a line of its own, it falls off the edge.
        <p className="flex flex-wrap gap-x-4 overflow-x-clip text-note">
          {brief && <span className="font-bold">{brief}</span>}
          <button type="button" className="relative -mt-4 -mb-1 pt-4 pb-1 before:absolute before:-left-2.5 before:content-['·']" onClick={onOrigin}>
            {origin} · <span className="font-bold">改</span>
          </button>
        </p>
      )}
      <div className="flex justify-between gap-x-4 text-note text-ink-2">
        <p>
          {formatStepHeader(at, steps.length, step, clusters)}
          {meta && ` · ${meta}`}
        </p>
        {canClose && (
          <button type="button" aria-label={`${name}，这里关了`} className="-mt-2 -mb-4 flex-none self-start pt-2 pb-4 pl-4 text-ink" onClick={onClosed}>
            这里关了
          </button>
        )}
      </div>
      {/* The name on the sign has a line of its own. Nothing stands beside it, so nothing can run into it. */}
      <h2 data-step-name className="pointer-events-none">
        <FitName>{name}</FitName>
      </h2>
      <div role="status">
        {leave && <p className="font-bold">{leave}</p>}
        {forks.length > 0 && (
          <div className="flex items-baseline justify-between gap-x-4">
            <p>{forks[turned % forks.length]}</p>
            {forks.length > 1 && (
              <button type="button" className="-my-3 flex-none py-3 text-note text-ink-2" onClick={() => setTurned(turned + 1)}>
                另一处岔口
              </button>
            )}
          </div>
        )}
        {own && <p>{own}</p>}
        {next && <p>{next}</p>}
      </div>
      {steps.length > 1 && (
        <div data-step-row className="flex justify-between gap-x-6">
          {at > 0 && (
            <button type="button" className="hit" onClick={() => onStep(at - 1)}>
              上一段
            </button>
          )}
          {at < steps.length - 1 && (
            <button type="button" className="hit ml-auto justify-end font-bold" onClick={() => onStep(at + 1)}>
              下一段
            </button>
          )}
        </div>
      )}
    </>
  );
}

export function RouteStrip(props: RouteStripProps) {
  const { solid, onCover, model, notice, onNotice, onChoose } = props;
  return (
    <MistStrip solid={solid} label="路线" onCover={onCover}>
      {notice && <NoticeLine notice={notice} onAction={onNotice} onChoose={onChoose} />}
      {model.kind === 'arrived' && <p role="status" className="mb-2 font-bold">{model.copy.lines.join('')}</p>}
      {model.kind === 'refused' && <Refusal {...props} />}
      {model.kind === 'steps' && <Steps {...props} quiet={notice !== null} />}
    </MistStrip>
  );
}
