import { CEILING_LABEL } from '@/state/profile';
import type { SkiProfile, SkillCeiling } from '@/state/profile';
import { GradeBar, Section, Toggle } from './parts';

export interface LevelPickerProps {
  profile: SkiProfile;
  levelChosen: boolean;
  onLevel: (grade: SkillCeiling) => void;
  onProfile: (next: SkiProfile) => void;
}

const LEVELS = Object.keys(CEILING_LABEL) as SkillCeiling[];

export function LevelPicker({ profile, levelChosen, onLevel, onProfile }: LevelPickerProps) {
  return (
    <Section title="水平">
      {!levelChosen && <p className="pb-2 font-bold">请先选今天能滑的最高难度</p>}
      {/* Buttons, not radio buttons: an arrow key must not raise the level by itself. */}
      <div role="group" aria-label="最高难度" className="level-row">
        {LEVELS.map((grade) => (
          <button key={grade} type="button" aria-pressed={levelChosen && profile.maxGrade === grade} className="level-btn" onClick={() => onLevel(grade)}>
            <GradeBar grade={grade} />
            {CEILING_LABEL[grade]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-6">
        <Toggle label="避开拖牵" on={profile.avoidDragLifts} onChange={(avoidDragLifts) => onProfile({ ...profile, avoidDragLifts })} />
        {levelChosen && profile.maxGrade === 'black' && (
          <Toggle label="包含 Natur' 未压雪道" on={profile.includeNatur} onChange={(includeNatur) => onProfile({ ...profile, includeNatur })} />
        )}
      </div>
    </Section>
  );
}
