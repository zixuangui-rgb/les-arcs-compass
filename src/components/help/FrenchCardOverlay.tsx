/**
 * A sentence in French, big enough to hold up to a stranger on bright snow.
 * Also home of the "where am I" wording, shared with HelpPanel so that the
 * card and the panel can never disagree about how sure we are.
 */
import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { GpsCandidate, GpsMatchResult } from '@/engine/types';
import { CloseIcon, LocateIcon, PISTE_LABEL } from '@/components/icons/AlpineIcons';

/* ------------------------------------------------------------------ */
/* Location wording                                                    */
/* ------------------------------------------------------------------ */

export interface GpsPosition {
  lat: number;
  lon: number;
  accuracyM: number;
}

/** Same gate as findNearestLocation: beyond this, no single run is named as fact. */
const AMBIGUITY_M = 30;

export function formatCoordinates({ lat, lon }: GpsPosition): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(5)}° ${ns}, ${Math.abs(lon).toFixed(5)}° ${ew}`;
}

const hasAccuracy = ({ accuracyM }: GpsPosition) => Number.isFinite(accuracyM) && accuracyM >= 0;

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

/** Station names carry Chinese suffixes; a pisteur needs them in French. */
function placeFr({ kind, name, onCable }: GpsCandidate): string {
  const french = (name ?? '')
    .replace(/\s*上站/g, " (gare d'arrivée)")
    .replace(/\s*下站/g, ' (gare de départ)')
    .replace(/[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]+/g, '')
    .replace(/\s*\/\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (kind === 'piste') return french ? `piste ${french}` : 'une piste sans nom';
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
  position: GpsPosition | null | undefined,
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

export const accuracyLabel = (position: GpsPosition, unknown: string): string =>
  hasAccuracy(position) ? `± ${Math.max(1, Math.round(position.accuracyM))} m` : unknown;

/* ------------------------------------------------------------------ */
/* Overlay                                                             */
/* ------------------------------------------------------------------ */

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
  gpsPosition?: GpsPosition | null;
  gpsMatch?: GpsMatchResult | null;
  onClose: () => void;
}

export function FrenchCardOverlay({ card, gpsPosition, gpsMatch, onClose }: FrenchCardOverlayProps) {
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const position = card.withLocation ? gpsPosition : null;
  const nearby = describeNearby(gpsMatch, position);

  // Everything behind the card goes inert. Focus can only return once that is lifted.
  useEffect(() => {
    const opener = document.activeElement;
    const root = document.getElementById('root');
    if (root) root.inert = true;
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      if (root) root.inert = false;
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
                <p className="text-label">
                  Position GPS ({accuracyLabel(position, 'précision inconnue')})
                </p>
                <p className="tnum text-title font-semibold">{formatCoordinates(position)}</p>
                {nearby && <p className="mt-1 text-body">{nearby.fr}</p>}
              </div>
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
