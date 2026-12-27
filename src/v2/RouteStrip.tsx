import { useEffect, useRef, useState } from 'react';
import { candidateLabel, GPS_LINE } from '@/copy/screen';
import type { GpsTrouble } from '@/copy/screen';
import { formatStepHeader, sanitizeStepDisplayName } from '@/copy/signpost';
import type { GpsCandidate, HubPoint, SkiGraph } from '@/engine/types';
import { telHref } from '@/state/sosFormat';
import type { PickHit } from '@/world/types';
import { MistStrip } from './MistStrip';
import { NoticeLine } from './NoticeLine';
import { stepLines, stepMeta } from './routeModel';
import type { RouteModel } from './routeModel';
import { FitName } from './text';
import type { Notice } from './uiState';

interface Shared {
  /** Without the 3D mist the words need a sheet to stand on. */
  solid: boolean;
  onTop?: (top: number | null) => void;
}

/* ------------------------------------------------------------------ */
/* Where are you?                                                      */
/* ------------------------------------------------------------------ */

export interface AskStripProps extends Shared {
  trouble: GpsTrouble;
  /** Metres, when the phone has an answer that is not certain. */
  accuracyM: number | null;
  candidates: readonly GpsCandidate[];
  hubs: readonly HubPoint[];
  onCandidate: (c: GpsCandidate) => void;
  onHub: (hub: HubPoint) => void;
  onLocate: () => void;
}

export function AskStrip({ solid, onTop, trouble, accuracyM, candidates, hubs, onCandidate, onHub, onLocate }: AskStripProps) {
  const [none, setNone] = useState(false);
  const asking = candidates.length > 0 && !none;
  const note = asking
    ? accuracyM !== null && Number.isFinite(accuracyM) ? `± ${Math.max(1, Math.round(accuracyM))} m，看现场牌子` : '看现场牌子'
    : trouble ? GPS_LINE[trouble] : null;
  return (
    <MistStrip solid={solid} label="从哪里出发" onTop={onTop}>
      {note && (
        <p role="status" className="text-note text-ink-2">
          {note}
        </p>
      )}
      <h2 className="font-bold">你在哪？</h2>
      <div className="live -mx-6 flex gap-x-6 overflow-x-auto px-6 [scrollbar-width:none]">
        {asking ? (
          <>
            {candidates.map((c) => (
              <button key={`${c.kind}-${c.id}-${c.nodeId}`} type="button" className="hit" onClick={() => onCandidate(c)}>
                {candidateLabel(c)}
              </button>
            ))}
            <button type="button" className="hit" onClick={() => setNone(true)}>
              都不是
            </button>
          </>
        ) : (
          <>
            {trouble !== 'locating' && (
              <button type="button" className="hit font-bold" onClick={() => { setNone(false); onLocate(); }}>
                用定位
              </button>
            )}
            {hubs.map((hub) => (
              <button key={hub.id} type="button" className="hit" onClick={() => onHub(hub)}>
                {hub.shortName}
              </button>
            ))}
          </>
        )}
      </div>
      <p className="text-note text-ink-2">也可点山上的缆车或雪道</p>
    </MistStrip>
  );
}

/* ------------------------------------------------------------------ */
/* The way                                                             */
/* ------------------------------------------------------------------ */

/** Gloves tap twice. The second word appears elsewhere, and a tap this soon after the first is the same tap. */
const CONFIRM_AFTER_MS = 400;

export interface RouteStripProps extends Shared {
  graph: SkiGraph;
  model: RouteModel;
  step: number;
  clusters: ReadonlySet<string>;
  /** 从 Arc 2000 出发 */
  origin: string;
  /** The piste rescue number as printed in the curated data. */
  rescuePhone: string;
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

/** No way is offered: no line on the mountain, and the number right here instead of behind SOS. */
function Refusal({ model, rescuePhone, origin, onChangeSkill, onOrigin }: Pick<RouteStripProps, 'model' | 'rescuePhone' | 'origin' | 'onChangeSkill' | 'onOrigin'>) {
  const { lines, showRescue, offerChange } = model.copy;
  return (
    <>
      <div role="status">
        {lines.map((line, i) => (
          <p key={line} className={i === 0 ? 'font-bold' : undefined}>
            {line}
          </p>
        ))}
      </div>
      {showRescue && (
        <a href={telHref(rescuePhone)} className="live flex min-h-14 flex-col justify-center no-underline">
          <span className="text-note text-ink-2">雪道救援</span>
          <span className="text-compact">{rescuePhone.replace('(0)', '').replace(/\s+/g, ' ')}</span>
        </a>
      )}
      <div className="-mb-4 flex justify-between gap-x-6">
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
  const lines = stepLines(graph, steps, at, clusters);
  const [turned, setTurned] = useState(0);
  const [closing, setClosing] = useState(false);
  const askedAt = useRef(0);
  useEffect(() => {
    setTurned(0);
    setClosing(false);
  }, [model.key, at]);

  const meta = stepMeta(graph, step);
  const said = lines[turned % Math.max(lines.length, 1)];
  const heading = <FitName>{name}</FitName>;
  return (
    <>
      {at === 0 && !quiet && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <p className={copy.lines.length > 0 ? 'font-bold' : 'hidden'}>{copy.lines.join('')}</p>
          <button type="button" className="-my-4 py-4 text-note" onClick={onOrigin}>
            {origin} · <span className="font-bold">改</span>
          </button>
        </div>
      )}
      <p className="flex justify-between gap-x-4 text-note text-ink-2">
        <span>{formatStepHeader(at, steps.length, step, clusters)}</span>
        {meta && <span>{meta}</span>}
      </p>
      <div role="status">
        <div className="flex items-center gap-x-5">
          <h2 className="min-w-0 flex-1">
            {canClose ? (
              <button
                type="button"
                aria-label={`${name}，标记关闭`}
                className="-my-1.5 block max-w-full py-1.5 text-left"
                onClick={() => {
                  askedAt.current = performance.now();
                  setClosing(!closing);
                }}
              >
                {heading}
              </button>
            ) : (
              heading
            )}
          </h2>
          {closing ? (
            <button
              type="button"
              className="hit -my-1.5 font-bold"
              onClick={() => {
                if (performance.now() - askedAt.current >= CONFIRM_AFTER_MS) onClosed();
              }}
            >
              这里关了
            </button>
          ) : (
            <>
              {at > 0 && (
                <button type="button" className="hit -my-1.5 justify-end" onClick={() => onStep(at - 1)}>
                  上一段
                </button>
              )}
              {at < steps.length - 1 && (
                <button type="button" className="hit -my-1.5 justify-end font-bold" onClick={() => onStep(at + 1)}>
                  下一段
                </button>
              )}
            </>
          )}
        </div>
        {/* One sentence at a time. The others are counted, so that nobody misses that there are more. */}
        {said !== undefined &&
          (lines.length > 1 ? (
            <button type="button" className="flex w-full items-baseline justify-between gap-x-4 text-left" onClick={() => setTurned(turned + 1)}>
              <span>{said}</span>
              <span className="flex-none text-note text-ink-2">
                {(turned % lines.length) + 1} / {lines.length}
              </span>
            </button>
          ) : (
            <p>{said}</p>
          ))}
      </div>
    </>
  );
}

export function RouteStrip(props: RouteStripProps) {
  const { solid, onTop, model, notice, onNotice, onChoose } = props;
  return (
    <MistStrip solid={solid} label="路线" onTop={onTop}>
      {notice && <NoticeLine notice={notice} onAction={onNotice} onChoose={onChoose} />}
      {model.kind === 'arrived' && <p role="status" className="font-bold">{model.copy.lines.join('')}</p>}
      {model.kind === 'refused' && <Refusal {...props} />}
      {model.kind === 'steps' && <Steps {...props} quiet={notice !== null} />}
    </MistStrip>
  );
}
