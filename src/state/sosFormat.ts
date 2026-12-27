/**
 * Every word and number of the rescue page, for the app and for the standalone sos.html. Phone numbers
 * always come in as an argument. Keep the imports light: sos.html must not pull in the router or the graph.
 */
import type { CuratedInfo, GpsCandidate, GpsMatchResult, PisteGrade } from '@/engine/types';
import { PISTE_LABEL } from '@/state/gradeLabel';
import type { GpsFix } from '@/state/lastFix';

/** Same value as the router's AMBIGUITY_M, which a test checks. Importing it would load the whole router. */
const AMBIGUITY_M = 30;

/* ------------------------------------------------------------------ */
/* Phone numbers                                                       */
/* ------------------------------------------------------------------ */

/** Dialled as printed, minus the (0) that is only for calls inside France. */
export const telHref = (phone: string): string => `tel:${phone.replace('(0)', '').replace(/[^\d+]/g, '')}`;

/** "+33 (0)4 79 ..." -> "04 79 ...", the way a French phone dials it. Never breaks across lines. */
export const nationalPhone = (phone: string): string => phone.replace(/^\+33\s*\(0\)\s*/, '0').replace(/\s/g, '\u00a0');

/* ------------------------------------------------------------------ */
/* Location wording                                                    */
/* ------------------------------------------------------------------ */

type GpsPoint = Pick<GpsFix, 'lat' | 'lon' | 'accuracyM'>;

export function formatCoordinates({ lat, lon }: GpsPoint): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(5)}° ${ns}, ${Math.abs(lon).toFixed(5)}° ${ew}`;
}

const hasAccuracy = ({ accuracyM }: GpsPoint) => Number.isFinite(accuracyM) && accuracyM >= 0;

/** Someone hurt does not move, so old coordinates still help. Their age is always next to them. */
export function fixAge({ acquiredAtMs, acquiredClock }: GpsFix, now: number): { zh: string; fr: string } {
  const minutes = Math.max(0, Math.floor((now - acquiredAtMs) / 60_000));
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  const zh = minutes < 1 ? '刚刚' : hours === 0 ? `${minutes} 分钟前` : `${hours} 小时${rest > 0 ? ` ${rest} 分钟` : ''}前`;
  const ago = hours === 0 ? `${minutes}\u00a0min` : `${hours}\u00a0h\u00a0${String(rest).padStart(2, '0')}`;
  return {
    zh: `${acquiredClock} 取得 · ${zh}`,
    fr: `relevé à ${acquiredClock}${minutes < 1 ? '' : `, il y a ${ago}`}`,
  };
}

function placeZh({ kind, name, grade, onCable }: GpsCandidate): string {
  if (kind === 'hub') return name ?? '无名地点';
  if (kind === 'lift') {
    if (onCable) return `${name ?? '无名'} 缆车上`;
    // Stations already read "Varet 上站".
    return name?.endsWith('站') ? name : `${name ?? '无名'} 缆车`;
  }
  const level = grade ? PISTE_LABEL[grade] : '雪道';
  return name ? `${name}（${level}）` : `一条无名${level}`;
}

/** The colour on the sign (AFNOR). Pisteurs find a run by name, colour and marker number. */
const GRADE_FR: Record<PisteGrade, string> = {
  green: ' (verte)',
  blue: ' (bleue)',
  red: ' (rouge)',
  black: ' (noire)',
  natur: " (Natur', non damée)",
  unknown: '',
};

/** Station names carry Chinese suffixes; a pisteur needs them in French. */
function placeFr({ kind, name, grade, onCable }: GpsCandidate): string {
  const french = (name ?? '')
    .replace(/\s*上站/g, " (gare d'arrivée)")
    .replace(/\s*下站/g, ' (gare de départ)')
    .replace(/[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]+/g, '')
    .replace(/\s*\/\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (kind === 'piste') return `${french ? `piste ${french}` : 'une piste sans nom'}${GRADE_FR[grade ?? 'unknown']}`;
  if (kind === 'lift') {
    const lift = french ? `remontée ${french}` : 'une remontée';
    return onCable ? `sur la ligne : ${lift}` : lift;
  }
  return french || 'un lieu sans nom';
}

export interface NearbyNote {
  /** False = say "maybe", and send people to the sign in front of them. */
  certain: boolean;
  zh: string;
  fr: string;
}

export function describeNearby(
  match: GpsMatchResult | null | undefined,
  position: GpsPoint | null | undefined,
): NearbyNote | null {
  if (!match || !position || match.candidates.length === 0) return null;
  const certain =
    match.status === 'matched' &&
    match.candidates.length === 1 &&
    hasAccuracy(position) &&
    position.accuracyM <= AMBIGUITY_M;
  const zh = [...new Set(match.candidates.map(placeZh))].join(' 或 ');
  const fr = [...new Set(match.candidates.map(placeFr))].join(' ou ');
  return certain
    ? { certain, zh: `在 ${zh} 附近`, fr: `Près de : ${fr}` }
    : { certain, zh: `可能在 ${zh}，不能确定`, fr: `Peut-être : ${fr} (à vérifier sur place)` };
}

export const accuracyLabel = (position: GpsPoint, unknown: string): string =>
  hasAccuracy(position) ? `± ${Math.max(1, Math.round(position.accuracyM))} m` : unknown;

/** Only the fact. What the app says after it is about picking places on the map, no use to someone hurt. */
export const gpsFailure = (message: string): string => `${message.split('。')[0]}。`;

/** Ready to paste into a chat. The time travels with it: whoever reads it later must see how old it is. */
export function locationMessage(fix: GpsFix, match: GpsMatchResult | null, now: number): string {
  const nearby = describeNearby(match, fix);
  return [
    `我的位置：${formatCoordinates(fix)}，精度 ${accuracyLabel(fix, '未知')}。`,
    nearby ? `${nearby.zh}。` : '',
    `${fixAge(fix, now).zh}（法国时间）。`,
  ].join('');
}

/* ------------------------------------------------------------------ */
/* French cards                                                        */
/* ------------------------------------------------------------------ */

export interface FrenchCard {
  /** Chinese name of the card, for the person holding the phone. */
  title: string;
  fr: string;
  zh: string;
  /** Print the coordinates under the sentence. */
  withLocation: boolean;
}

export type FrenchCardId = 'injured' | 'stuck' | 'lost' | 'download';

/** Phone numbers come from the curated data only. \u00a0 keeps French punctuation from breaking apart. */
export const frenchCards = ({ pisteRescuePhone }: CuratedInfo): Record<FrenchCardId, FrenchCard> => ({
  injured: {
    title: '有人受伤',
    fr: `Bonjour, mon ami(e) est blessé(e). Pouvez-vous appeler les secours sur pistes au ${nationalPhone(pisteRescuePhone)}\u00a0?`,
    zh: `您好，我的朋友受伤了。能帮忙打 ${nationalPhone(pisteRescuePhone)} 叫雪道救援吗？`,
    withLocation: true,
  },
  stuck: {
    title: '我卡住了',
    fr: "Je suis bloqué(e), je n'arrive pas à descendre. Pouvez-vous prévenir les pisteurs, s'il vous plaît\u00a0?",
    zh: '我卡住了，下不去。能帮我通知巡逻队吗？',
    withLocation: true,
  },
  lost: {
    title: '我迷路了',
    fr: 'Bonjour, je suis un peu perdu(e). Comment rejoindre Arc\u00a01600 par les pistes bleues ou la navette gratuite\u00a0?',
    zh: '您好，我有点迷路了。怎么走蓝道或坐免费班车回 Arc 1600？',
    withLocation: true,
  },
  download: {
    title: '能不能坐缆车下来',
    fr: 'Bonjour, peut-on redescendre en téléphérique sans skier\u00a0?',
    zh: '您好，不滑雪的话，可以坐缆车下来吗？',
    withLocation: false,
  },
});
