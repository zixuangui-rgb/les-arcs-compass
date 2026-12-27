/**
 * The words of the v2 screen that are not about a single step: places, taps on the mountain, positions, meetups.
 * Same grammar as signpost.ts: nouns, numbers, verbs. The engine's own sentences never come through here.
 */
import { facilityOf } from '@/engine/closures';
import { HOME_HUB, reachableFrom, toClock } from '@/engine/router';
import type { GpsCandidate, HubPoint, MaxGrade, PisteGrade, RouteOptions, SkiEdge, SkiGraph } from '@/engine/types';
import type { LiftClass, PisteClass } from '@/engine/classify';

export const RUN: Record<PisteGrade, string> = {
  green: '绿道', blue: '蓝道', red: '红道', black: '黑道', natur: '未压雪道', unknown: '等级未核实的雪道',
};

/* ------------------------------------------------------------------ */
/* Places                                                              */
/* ------------------------------------------------------------------ */

/** The name on the signs, without the Chinese part of our own label. */
export const signName = (name: string): string => name.replace(/[\s·/]*[\u3400-\u9fff]+/g, '').trim();

/** One line under the meeting spot, read off the structured fields. null = nothing to add. */
export function placeCaveat(hub: HubPoint): string | null {
  if (hub.id === HOME_HUB) return null;
  if (!hub.roadAccess) return hub.meetup ? '迎风。天气差就换到村里。' : null;
  if (hub.hasNavette) return null;
  return hub.side === 'villaroger' ? '没有到 1600 的免费班车，午后别来。' : '没有到 1600 的免费班车。';
}

export const UNVERIFIED_DOWN = '下行时刻未核实。';
export const TOO_LATE_TO_GO = '今天来不及上去。';
export const NO_WAY_THERE = (maxGrade: MaxGrade): string => `没有${RUN[maxGrade]}以内的路去。`;

/* ------------------------------------------------------------------ */
/* Where are you                                                       */
/* ------------------------------------------------------------------ */

/** A sign on site always has a colour or a station: a lift and a run can share one name. */
export function candidateLabel({ kind, name, grade, onCable }: GpsCandidate): string {
  if (kind === 'hub') return name ?? '无名地点';
  if (kind === 'piste') return name === null ? `无名${RUN[grade ?? 'unknown']}` : `${RUN[grade ?? 'unknown']} ${name}`;
  return onCable ? `${name ?? '无名'} 缆车上` : (name ?? '无名缆车');
}

export type GpsTrouble = 'locating' | 'denied' | 'failed' | 'off_map' | 'far' | null;
export const GPS_LINE: Record<NonNullable<GpsTrouble>, string> = {
  locating: '正在定位',
  denied: '定位没开',
  failed: '没拿到定位',
  off_map: '不在雪场范围内',
  far: '附近没有雪道或缆车',
};

/* ------------------------------------------------------------------ */
/* A tap on a line                                                     */
/* ------------------------------------------------------------------ */

export type LineAction = '改' | '撤销' | '这里关了';
export interface LineNote {
  text: string;
  action: LineAction | null;
}

export interface LineContext {
  graph: SkiGraph;
  options: RouteOptions;
  /** Where the map was classified from. */
  from: string;
  pistes: ReadonlyMap<string, PisteClass>;
  lifts: ReadonlyMap<string, LiftClass>;
  closedAtByEdge: Readonly<Record<string, string>>;
}

const RANK: Record<PisteGrade, number> = { green: 0, blue: 1, red: 2, black: 3, natur: 9, unknown: 9 };

function closedNote(edge: SkiEdge, name: string, closedAt: Readonly<Record<string, string>>): LineNote {
  const time = Object.entries(closedAt).find(([id]) => facilityOf(id) === facilityOf(edge.id))?.[1];
  return { text: `${name} · ${time === undefined ? '' : `${time} `}标记关闭`, action: '撤销' };
}

/** No `改` where no setting helps: offering one would talk people into more than they can ski. */
function pisteNote(edge: SkiEdge, c: LineContext): LineNote {
  const grade = edge.grade ?? 'unknown';
  const name = edge.name ?? `无名${RUN[grade]}`;
  const full = edge.name === null ? name : `${RUN[grade]} ${edge.name}`;
  switch (c.pistes.get(edge.id)) {
    case 'safe':
      return { text: full, action: '这里关了' };
    case 'closed':
      return closedNote(edge, name, c.closedAtByEdge);
    case 'trap':
      return { text: `${name} · 滑下去回不来`, action: null };
    case 'over_limit':
      if (grade === 'natur') return { text: edge.name === null ? '不压雪道' : `${name} · 不压雪道`, action: '改' };
      if (grade === 'unknown') return { text: `${edge.name ?? '无名雪道'} · 等级未核实`, action: null };
      return RANK[grade] <= RANK[c.options.maxGrade] ? { text: `${name} · 不压雪`, action: null } : { text: `${full} · 超出当前设置`, action: '改' };
    default:
      return { text: `${full} · 从这里到不了`, action: null };
  }
}

function liftNote(edge: SkiEdge, c: LineContext): LineNote {
  const drag = edge.liftType === 'drag_lift';
  const name = edge.name === null ? (drag ? '无名拖牵' : '无名缆车') : drag ? `拖牵 ${edge.name}` : `${edge.name} 缆车`;
  switch (c.lifts.get(edge.id)) {
    case 'safe':
      return { text: name, action: '这里关了' };
    case 'closed':
      return closedNote(edge, name, c.closedAtByEdge);
    case 'over_limit':
      return { text: `${name} · 已避开`, action: '改' };
    default: {
      const down = c.graph.edges.find((e) => e.isDownload && facilityOf(e.id) === edge.id);
      if (down && !down.closesAtVerified) return { text: `${name} · 下行时刻未核实`, action: null };
      const reach = reachableFrom(c.graph, c.from, { ...c.options, allowNavetteFallback: true, allowPedestrianDownload: true });
      return reach.has(edge.from)
        ? { text: `${name} · 上去后没有${RUN[c.options.maxGrade]}以内的路`, action: '改' }
        : { text: `${name} · 从这里到不了`, action: null };
    }
  }
}

/** One line for a run or lift that was tapped. `name` serves lines that are on the map but not in the graph. */
export function lineNote(edgeId: string, name: string | null, c: LineContext): LineNote {
  const edge = c.graph.edges.find((e) => e.id === edgeId);
  if (!edge) return { text: `${name ?? '无名缆车'} · 不在路线里`, action: null };
  return edge.kind === 'lift' ? liftNote(edge, c) : pisteNote(edge, c);
}

/** To tell two lines under one finger apart. */
export const lineName = (kind: 'piste' | 'lift', name: string | null, grade: PisteGrade | undefined): string =>
  kind === 'lift' ? `${name ?? '无名'} 缆车` : name === null ? `无名${RUN[grade ?? 'unknown']}` : `${RUN[grade ?? 'unknown']} ${name}`;

/* ------------------------------------------------------------------ */
/* Getting back from a place                                           */
/* ------------------------------------------------------------------ */

export const leaveAgainBy = (minutes: number): string => `到了以后，${toClock(minutes)} 前往回走。`;
export const NOT_BACK_TODAY = '现在去，今天回不来。';
export const LOOK_AT_THE_SIGNS = '今天开没开，看现场牌子。';

/* ------------------------------------------------------------------ */
/* Meetups                                                             */
/* ------------------------------------------------------------------ */

/** Never a nickname. Two squads of the same level are A and B. */
export function squadNames(gradeA: MaxGrade, gradeB: MaxGrade): { a: string; b: string } {
  return gradeA === gradeB ? { a: 'A 组', b: 'B 组' } : { a: `${RUN[gradeA]}组`, b: `${RUN[gradeB]}组` };
}

export function moverLine(mover: 'A' | 'B' | 'both', names: { a: string; b: string }): string {
  if (mover === 'both') return `${names.a}和${names.b}都过来`;
  return mover === 'A' ? `${names.b}不动，${names.a}过来` : `${names.a}不动，${names.b}过来`;
}

/** 2026-12-28 -> 12 月 28 日 */
export function dayLabel(ymd: string): string {
  const [, month, day] = ymd.split('-').map(Number);
  return `${month} 月 ${day} 日`;
}

export const LINK_PROBLEM: Record<'malformed' | 'checksum' | 'version' | 'unknown_hub', string> = {
  malformed: '链接不完整，让对方发图片。',
  checksum: '链接不完整，让对方发图片。',
  version: '链接版本不符，刷新后再开。',
  unknown_hub: '找不到这个地点，问对方。',
};
export const IN_WECHAT = '右上角菜单，用浏览器打开。';
