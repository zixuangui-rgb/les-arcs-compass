/**
 * A sentence in French, big enough to hold up to a stranger on bright snow.
 * Also home of the "where am I" wording, shared with HelpPanel so that the
 * card and the panel can never disagree about how sure we are.
 */
import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AMBIGUITY_M } from '@/engine/router';
import type { GpsCandidate, GpsMatchResult, PisteGrade } from '@/engine/types';
import type { GpsFix, GpsStatus } from '@/hooks/useResortState';
import { CloseIcon, LocateIcon, PISTE_LABEL } from '@/components/icons/AlpineIcons';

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

/* ------------------------------------------------------------------ */
/* Overlay                                                             */
/* ------------------------------------------------------------------ */

/** Phones dim after 30 seconds, just when a stranger is reading out a number. Not every browser can stop that. */
function useScreenAwake(): void {
  useEffect(() => {
    let open = true;
    let lock: WakeLockSentinel | null = null;
    const letGo = (held: WakeLockSentinel | null) => {
      held?.release().catch(() => {});
    };
    // The browser drops the lock whenever the page is hidden, so ask again on return.
    const hold = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const held = (await navigator.wakeLock?.request('screen')) ?? null;
        if (!open) {
          letGo(held);
          return;
        }
        letGo(lock);
        lock = held;
      } catch {
        // Low battery or not allowed. The card works without it.
      }
    };
    void hold();
    document.addEventListener('visibilitychange', hold);
    return () => {
      open = false;
      document.removeEventListener('visibilitychange', hold);
      letGo(lock);
    };
  }, []);
}

export interface FrenchCard {
  /** Chinese name of the card, for the person holding the phone. */
  title: string;
  fr: string;
  zh: string;
  /** Print the coordinates under the sentence. */
  withLocation: boolean;
}

export interface FrenchCardOverlayProps {
  card: FrenchCard;
  /** The last position ever taken. Never expires here. */
  lastFix: GpsFix | null;
  lastMatch: GpsMatchResult | null;
  gpsStatus: GpsStatus;
  gpsError: string | null;
  onRequestGps: () => void;
  onClose: () => void;
}

export function FrenchCardOverlay({
  card,
  lastFix,
  lastMatch,
  gpsStatus,
  gpsError,
  onRequestGps,
  onClose,
}: FrenchCardOverlayProps) {
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const position = card.withLocation ? lastFix : null;
  const nearby = describeNearby(lastMatch, position);
  const locating = gpsStatus === 'locating';
  useScreenAwake();

  // Everything behind the card goes inert. Focus can only return once that is lifted.
  useEffect(() => {
    const opener = document.activeElement;
    const root = document.getElementById('root');
    const wasInert = root?.inert ?? false;
    if (root) root.inert = true;
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      if (root) root.inert = wasInert;
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  // Capture phase on the document: works wherever focus is, and runs before the
  // shell's own Escape handler, which would close the help sheet underneath.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  // In the body, so no sheet height, overflow or transform can crop it.
  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-fr ${id}-zh`}
      tabIndex={-1}
      className="fade-in safe-top safe-x fixed inset-0 z-50 flex flex-col bg-surface text-ink outline-none"
    >
      <header className="flex-none border-b border-line px-5 py-3">
        <h2 id={`${id}-title`} className="text-label font-semibold">
          {card.title} · 把屏幕转给对方看
        </h2>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-5 py-5">
        <div className="mx-auto my-auto w-full max-w-160">
          {/* The one place larger than text-display: it is read by someone else,
              at arm's length. Derived from the token, so it scales with it. */}
          <p
            id={`${id}-fr`}
            lang="fr"
            className="font-bold text-pretty"
            style={{ fontSize: 'calc(var(--text-display) * 1.55)', lineHeight: 1.25 }}
          >
            {card.fr}
          </p>
          <p id={`${id}-zh`} className="mt-5 border-t border-line-strong pt-4 text-title">
            {card.zh}
          </p>

          {position && (
            <div lang="fr" className="mt-5 flex items-start gap-3 border-t border-line pt-4">
              <LocateIcon size={24} className="mt-0.5 flex-none" />
              <div className="min-w-0">
                <p className="tnum text-label">
                  Position GPS ({accuracyLabel(position, 'précision inconnue')}), {fixAge(position, Date.now()).fr}
                </p>
                <p className="tnum text-title font-semibold">{formatCoordinates(position)}</p>
                {nearby && <p className="mt-1 text-body">{nearby.fr}</p>}
              </div>
            </div>
          )}

          {card.withLocation && !lastFix && (
            <div className="mt-5 border-t border-line pt-4">
              <button
                type="button"
                onClick={onRequestGps}
                disabled={locating}
                aria-busy={locating}
                className="press flex min-h-14 w-full items-center justify-center gap-2 rounded-paper border border-line-strong bg-surface px-4 text-body font-semibold active:bg-sunken"
              >
                <LocateIcon size={22} className="flex-none" />
                {locating ? '正在获取坐标…' : '获取 GPS 坐标'}
              </button>
              <div role="status">
                {gpsError && !locating && <p className="mt-2 text-label">{gpsFailure(gpsError)}</p>}
              </div>
              <p className="mt-2 text-body font-semibold">
                请同时指认雪道边圆牌号码（<span lang="fr">balise n°</span>）
              </p>
            </div>
          )}
        </div>
      </div>

      <footer className="safe-bottom flex-none border-t border-line">
        <div className="px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="press flex h-14 w-full items-center justify-center gap-2 rounded-paper bg-ink text-title font-semibold text-white"
          >
            <CloseIcon size={22} />
            关闭
          </button>
        </div>
      </footer>
    </div>,
    document.body,
  );
}
