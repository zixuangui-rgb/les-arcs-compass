/** The words for a position: which run or station it was matched to, and why there is none. Same grammar as signpost.ts. */
import type { GpsCandidate, PisteGrade } from '@/engine/types';

const RUN: Record<PisteGrade, string> = {
  green: '绿道', blue: '蓝道', red: '红道', black: '黑道', natur: '未压雪道', unknown: '等级未核实的雪道',
};

/** A sign on site always has a colour or a station: a lift and a run can share one name. */
export function candidateLabel({ kind, name, grade, onCable }: GpsCandidate): string {
  if (kind === 'hub') return name ?? '无名地点';
  if (kind === 'piste') return name === null ? `无名${RUN[grade ?? 'unknown']}` : `${RUN[grade ?? 'unknown']} ${name}`;
  return onCable ? `${name ?? '无名'} 缆车上` : (name ?? '无名缆车');
}

export const GPS_LINE = {
  locating: '正在定位',
  failed: '没拿到定位',
  off_map: '不在雪场范围内',
  far: '附近没有雪道或缆车',
} as const;
