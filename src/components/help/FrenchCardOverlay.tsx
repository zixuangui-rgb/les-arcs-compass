/**
 * A sentence in French, big enough to hold up to a stranger on bright snow.
 * Also home of the "where am I" wording, shared with HelpPanel so that the
 * card and the panel can never disagree about how sure we are.
 */
import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { GpsMatchResult } from '@/engine/types';
import type { GpsFix, GpsStatus } from '@/hooks/useResortState';
import { CloseIcon, LocateIcon } from '@/components/icons/AlpineIcons';
import { accuracyLabel, describeNearby, fixAge, formatCoordinates, gpsFailure } from '@/state/sosFormat';
import type { FrenchCard } from '@/state/sosFormat';
import { useScreenAwake } from '@/state/screenAwake';

export { accuracyLabel, describeNearby, fixAge, formatCoordinates, gpsFailure, nationalPhone, telHref } from '@/state/sosFormat';
export type { FrenchCard, NearbyNote } from '@/state/sosFormat';

/* ------------------------------------------------------------------ */
/* Overlay                                                             */
/* ------------------------------------------------------------------ */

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
