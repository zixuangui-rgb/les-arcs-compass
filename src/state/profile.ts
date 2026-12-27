/** Who is skiing: the ceiling, the gear, and what to keep away from. No UI. */
import type { Equipment, MaxGrade } from '@/engine/types';

/** Green is not offered: green pistes alone never leave the 1600 side. */
export type SkillCeiling = Exclude<MaxGrade, 'green'>;

/** Field names match RouteOptions, so a profile spreads straight into the router. */
export interface SkiProfile {
  maxGrade: SkillCeiling;
  /** Only ever true together with maxGrade 'black', like the router. */
  includeNatur: boolean;
  equipment: Equipment;
  avoidDragLifts: boolean;
}

export const DEFAULT_PROFILE: SkiProfile = {
  maxGrade: 'blue',
  includeNatur: false,
  equipment: 'ski',
  avoidDragLifts: true,
};

export const CEILING_LABEL: Record<SkillCeiling, string> = {
  blue: '蓝道以内',
  red: '红道以内',
  black: '黑道全山',
};

export const EQUIPMENT_LABEL: Record<Equipment, string> = {
  ski: '双板',
  snowboard: '单板',
};
