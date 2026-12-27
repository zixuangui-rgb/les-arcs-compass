import { useRef } from 'react';
import { IN_WECHAT, RUN, signName, squadNames } from '@/copy/screen';
import { toClock } from '@/engine/router';
import type { HubPoint, MeetupPlan } from '@/engine/types';
import type { SkillCeiling } from '@/state/profile';
import type { SquadId } from '@/state/stepState';
import type { Covered } from '@/world/framing';
import { CaretDown, Swatch } from './glyphs';
import { arrivalLine } from './meetupModel';
import type { ArrivalView, MeetupSetup } from './meetupModel';
import { MistStrip } from './MistStrip';

const LEVELS: readonly SkillCeiling[] = ['blue', 'red', 'black'];
const SWIPE_PX = 48;

export interface MeetupStripProps {
  solid: boolean;
  onCover?: (covered: Covered | null) => void;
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
    <div role="group" aria-label={`${squad} 组`} className="flex flex-wrap items-center">
      <Swatch squad={squad} />
      {LEVELS.map((level) => (
        <button key={level} type="button" aria-pressed={level === grade} className={`hit justify-center ${level === grade ? 'font-bold' : ''}`} onClick={() => onGrade(level)}>
          {RUN[level]}
        </button>
      ))}
      {/* On a narrow phone the start has a line of its own: a place whose name is cut is no choice. */}
      <label className="flex min-h-14 w-full items-center pl-9 min-[380px]:ml-auto min-[380px]:w-auto min-[380px]:pl-0">
        <span className="mr-1 flex-none text-note text-ink-2">从</span>
        <span className="relative flex items-center">
          <select
            aria-label={`${squad} 组出发地`} value={start}
            className="min-h-14 appearance-none bg-transparent pr-5 [field-sizing:content] min-[380px]:text-right"
            onChange={(e) => onStart(e.target.value)}
          >
            {starts.map((s) => (
              <option key={s.id} value={s.id}>
                {s.shortName}
              </option>
            ))}
          </select>
          <span className="pointer-events-none absolute right-0">
            <CaretDown />
          </span>
        </span>
      </label>
    </div>
  );
}

export function MeetupStrip({ solid, onCover, plan, insteadOf, more, setup, starts, editing, onNext, onEdit, onGrade, onStart, onTicket }: MeetupStripProps) {
  const { squadA, squadB, startA, startB } = setup;
  const names = squadNames(squadA.maxGrade, squadB.maxGrade);
  const label = (id: string) => starts.find((s) => s.id === id)?.shortName ?? '所选位置';
  const from = startA === startB ? `从 ${label(startA)} 出发` : `${names.a}从 ${label(startA)}，${names.b}从 ${label(startB)}`;
  const place = plan ? signName(plan.hub.shortName) : '';
  const downAt = useRef<number | null>(null);
  return (
    <MistStrip solid={solid} label="碰头" onCover={onCover}>
      <div
        // Sideways belongs to this strip; otherwise the browser would take the finger away as a scroll.
        className="touch-pan-y"
        onPointerDown={(e) => {
          // A thumb that slides off a word has not asked for another place.
          downAt.current = e.target instanceof Element && e.target.closest('button, a, select, label') ? null : e.clientX;
        }}
        onPointerCancel={() => {
          downAt.current = null;
        }}
        onPointerUp={(e) => {
          if (more && downAt.current !== null && Math.abs(e.clientX - downAt.current) > SWIPE_PX) onNext();
          downAt.current = null;
        }}
      >
        <div className="flex items-center gap-x-3.5 min-[360px]:gap-x-5 min-[380px]:gap-x-7">
          <h2 className="mr-auto text-title">{plan ? toClock(plan.meetAtMinutes) : ''}</h2>
          {plan && more && !editing && (
            <button type="button" className="hit hit-word -my-1.5" onClick={onNext}>
              换地点
            </button>
          )}
          <button type="button" aria-expanded={editing} className="hit hit-word -my-1.5" onClick={onEdit}>
            {editing ? '好了' : '改'}
          </button>
          {plan && (
            <button type="button" className="hit hit-word -my-1.5 font-bold" onClick={onTicket}>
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
            <p className="mb-2 flex flex-wrap items-center gap-x-3 text-note text-ink-2">
              <span className="flex items-center gap-x-1.5"><Swatch squad="A" />{names.a}</span>
              <span className="flex items-center gap-x-1.5"><Swatch squad="B" />{names.b}</span>
              <span>{arrivalLine(plan, names)}</span>
              <span>{from}</span>
            </p>
          )}
        </div>
      </div>
      {editing && (
        <div>
          <SquadRow squad="A" grade={squadA.maxGrade} start={startA} starts={starts} onGrade={(g) => onGrade('A', g)} onStart={(id) => onStart('A', id)} />
          <SquadRow squad="B" grade={squadB.maxGrade} start={startB} starts={starts} onGrade={(g) => onGrade('B', g)} onStart={(id) => onStart('B', id)} />
        </div>
      )}
    </MistStrip>
  );
}

/** A friend's link. It says when and where, and changes nothing in the settings of whoever opens it. */
export function ArrivalStrip({ solid, onCover, view, wechat, onGo, onClose }: {
  solid: boolean;
  onCover?: (covered: Covered | null) => void;
  view: ArrivalView;
  wechat: boolean;
  onGo: () => void;
  onClose: () => void;
}) {
  return (
    <MistStrip solid={solid} label="收到的约定" onCover={onCover}>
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
      <div className="flex justify-between gap-x-6">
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
