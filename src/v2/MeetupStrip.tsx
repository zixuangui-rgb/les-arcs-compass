import { useRef } from 'react';
import { IN_WECHAT, RUN, signName, squadNames } from '@/copy/screen';
import { toClock } from '@/engine/router';
import type { HubPoint, MeetupPlan } from '@/engine/types';
import type { SkillCeiling } from '@/state/profile';
import type { SquadId } from '@/state/stepState';
import { Swatch } from './glyphs';
import { arrivalLine } from './meetupModel';
import type { ArrivalView, MeetupSetup } from './meetupModel';
import { MistStrip } from './MistStrip';

const LEVELS: readonly SkillCeiling[] = ['blue', 'red', 'black'];
const SWIPE_PX = 48;

export interface MeetupStripProps {
  solid: boolean;
  onTop?: (top: number | null) => void;
  /** null = no place from which both squads get home. */
  plan: MeetupPlan | null;
  /** The place that was asked for, when it had to be another one. */
  insteadOf: string | null;
  more: boolean;
  setup: MeetupSetup;
  starts: readonly Pick<HubPoint, 'id' | 'shortName'>[];
  editing: boolean;
  onNext: () => void;
  onEdit: () => void;
  onGrade: (squad: SquadId, grade: SkillCeiling) => void;
  onStart: (squad: SquadId, id: string) => void;
  onTicket: () => void;
}

function SquadRow({ squad, grade, start, starts, onGrade, onStart }: {
  squad: SquadId;
  grade: string;
  start: string;
  starts: MeetupStripProps['starts'];
  onGrade: (grade: SkillCeiling) => void;
  onStart: (id: string) => void;
}) {
  return (
    <div role="group" aria-label={`${squad} 组`} className="flex items-center">
      <Swatch squad={squad} />
      {LEVELS.map((level) => (
        <button key={level} type="button" aria-pressed={level === grade} className={`hit justify-center ${level === grade ? 'font-bold' : ''}`} onClick={() => onGrade(level)}>
          {RUN[level]}
        </button>
      ))}
      <label className="ml-auto flex min-h-14 min-w-0 items-center">
        <span className="mr-1 flex-none text-note text-ink-2">从</span>
        <select aria-label={`${squad} 组出发地`} value={start} className="min-h-14 min-w-0 appearance-none bg-transparent text-right" onChange={(e) => onStart(e.target.value)}>
          {starts.map((s) => (
            <option key={s.id} value={s.id}>
              {s.shortName}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function MeetupStrip({ solid, onTop, plan, insteadOf, more, setup, starts, editing, onNext, onEdit, onGrade, onStart, onTicket }: MeetupStripProps) {
  const { squadA, squadB, startA, startB } = setup;
  const names = squadNames(squadA.maxGrade, squadB.maxGrade);
  const label = (id: string) => starts.find((s) => s.id === id)?.shortName ?? '所选位置';
  const from = startA === startB ? `从 ${label(startA)} 出发` : `${names.a}从 ${label(startA)}，${names.b}从 ${label(startB)}`;
  const place = plan ? signName(plan.hub.shortName) : '';
  const downAt = useRef<number | null>(null);
  return (
    <MistStrip solid={solid} label="碰头" onTop={onTop}>
      <div
        onPointerDown={(e) => {
          downAt.current = e.clientX;
        }}
        onPointerUp={(e) => {
          if (more && downAt.current !== null && Math.abs(e.clientX - downAt.current) > SWIPE_PX) onNext();
          downAt.current = null;
        }}
      >
        <div className="flex items-center gap-x-5">
          <h2 className="mr-auto text-title">{plan ? toClock(plan.meetAtMinutes) : ''}</h2>
          {plan && more && !editing && (
            <button type="button" className="hit -my-1.5 justify-center" onClick={onNext}>
              换地点
            </button>
          )}
          <button type="button" aria-expanded={editing} className="hit -my-1.5 justify-center" onClick={onEdit}>
            {editing ? '好了' : '改'}
          </button>
          {plan && (
            <button type="button" className="hit -my-1.5 justify-end font-bold" onClick={onTicket}>
              出票
            </button>
          )}
        </div>
        <div role="status">
          {plan ? (
            <p>
              {place} · {plan.hub.meetSpot}
            </p>
          ) : (
            <p className="font-bold">没有两组都回得去的地点。</p>
          )}
          {insteadOf && plan && <p className="text-note text-ink-2">{insteadOf} 凑不成。换到 {place}。</p>}
          {plan && !editing && (
            <p className="flex flex-wrap items-center gap-x-3 text-note text-ink-2">
              <span className="flex items-center gap-x-1.5"><Swatch squad="A" />{names.a}</span>
              <span className="flex items-center gap-x-1.5"><Swatch squad="B" />{names.b}</span>
              <span>{arrivalLine(plan, names)}</span>
              <span>{from}</span>
            </p>
          )}
        </div>
      </div>
      {editing && (
        <div className="-mb-4">
          <SquadRow squad="A" grade={squadA.maxGrade} start={startA} starts={starts} onGrade={(g) => onGrade('A', g)} onStart={(id) => onStart('A', id)} />
          <SquadRow squad="B" grade={squadB.maxGrade} start={startB} starts={starts} onGrade={(g) => onGrade('B', g)} onStart={(id) => onStart('B', id)} />
        </div>
      )}
    </MistStrip>
  );
}

/** A friend's link. It says when and where, and changes nothing in the settings of whoever opens it. */
export function ArrivalStrip({ solid, onTop, view, wechat, onGo, onClose }: {
  solid: boolean;
  onTop?: (top: number | null) => void;
  view: ArrivalView;
  wechat: boolean;
  onGo: () => void;
  onClose: () => void;
}) {
  return (
    <MistStrip solid={solid} label="收到的约定" onTop={onTop}>
      {view.otherDay && <p className="font-bold">{view.otherDay}</p>}
      <h2 className="text-title">{view.meetAt}</h2>
      <p>{view.place}</p>
      {view.lines.map((line, i) => (
        <p key={line} className={i === 0 ? undefined : 'text-note text-ink-2'}>
          {line}
        </p>
      ))}
      <p className="text-note text-ink-2">核对码 {view.code}</p>
      {wechat && <p className="text-note text-ink-2">{IN_WECHAT}</p>}
      <div className="-mb-4 flex justify-between gap-x-6">
        {view.goTo && (
          <button type="button" className="hit font-bold" onClick={onGo}>
            {view.goTo.label}
          </button>
        )}
        <button type="button" className="hit" onClick={onClose}>
          记下了 · 关闭
        </button>
      </div>
    </MistStrip>
  );
}
