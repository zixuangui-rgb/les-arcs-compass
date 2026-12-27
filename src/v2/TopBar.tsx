import { CEILING_LABEL } from '@/state/profile';
import type { SkiProfile, SkillCeiling } from '@/state/profile';
import { VIEWPOINTS } from '@/world/types';
import type { ViewpointId } from '@/world/types';
import { CaretDown, Ticks } from './glyphs';
import { VIEWPOINT_NAME } from './stage';

export interface TopBarProps {
  profile: SkiProfile;
  /** The levels are spread out where the current one stood. */
  open: boolean;
  viewpoint: ViewpointId;
  onOpen: () => void;
  onProfile: (next: SkiProfile, done: boolean) => void;
  onViewpoint: (id: ViewpointId) => void;
}

const CEILINGS = Object.keys(CEILING_LABEL) as SkillCeiling[];

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" aria-pressed={on} className="hit" onClick={() => onChange(!on)}>
      {label}
      <span className="ml-2 font-bold">{on ? '开' : '关'}</span>
    </button>
  );
}

/** Ink on the sky. The shader keeps these rows light enough in every viewpoint, so nothing lies behind the words. */
export function TopBar({ profile, open, viewpoint, onOpen, onProfile, onViewpoint }: TopBarProps) {
  if (open) {
    return (
      <div className="sky-row text-body" role="group" aria-label="水平">
        <div className="flex flex-wrap gap-x-6">
          {CEILINGS.map((maxGrade) => {
            const current = maxGrade === profile.maxGrade;
            return (
              // Buttons, not radio buttons: an arrow key must not raise the level by itself.
              <button
                key={maxGrade}
                type="button"
                aria-pressed={current}
                className={`hit ${current ? 'font-bold' : ''}`}
                onClick={() => onProfile({ ...profile, maxGrade, includeNatur: maxGrade === 'black' && profile.includeNatur }, true)}
              >
                {CEILING_LABEL[maxGrade]}
              </button>
            );
          })}
        </div>
        <div className="-mt-3 flex flex-wrap gap-x-6">
          <Toggle label="避开拖牵" on={profile.avoidDragLifts} onChange={(avoidDragLifts) => onProfile({ ...profile, avoidDragLifts }, false)} />
          {profile.maxGrade === 'black' && (
            <Toggle label="不压雪道" on={profile.includeNatur} onChange={(includeNatur) => onProfile({ ...profile, includeNatur }, false)} />
          )}
        </div>
      </div>
    );
  }
  const at = VIEWPOINTS.indexOf(viewpoint);
  const next = VIEWPOINTS[(at + 1) % VIEWPOINTS.length]!;
  return (
    <div className="sky-row flex justify-between text-body">
      <button type="button" aria-expanded={false} className="hit" onClick={onOpen}>
        {CEILING_LABEL[profile.maxGrade]}
        <CaretDown />
      </button>
      <button
        type="button"
        aria-label={`${VIEWPOINT_NAME[viewpoint]}，去 ${VIEWPOINT_NAME[next]}`}
        className="hit justify-end text-note text-ink-2 min-[960px]:hidden"
        onClick={() => onViewpoint(next)}
      >
        {VIEWPOINT_NAME[viewpoint]}
        <Ticks count={VIEWPOINTS.length} active={at} />
      </button>
      <div role="group" aria-label="机位" className="hidden items-center min-[960px]:flex">
        {VIEWPOINTS.map((id, i) => (
          <span key={id} className="flex items-center">
            {i > 0 && <span aria-hidden="true" className="px-1">·</span>}
            <button
              type="button"
              aria-current={id === viewpoint || undefined}
              className={`hit justify-center ${id === viewpoint ? 'font-bold' : ''}`}
              onClick={() => onViewpoint(id)}
            >
              {VIEWPOINT_NAME[id]}
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}
