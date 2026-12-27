import { useEffect, useRef } from 'react';
import { closingLabel } from '@/copy/signpost';
import { facilityOf } from '@/engine/closures';
import type { PisteGrade } from '@/engine/types';
import { PISTE_LABEL } from '@/state/gradeLabel';
import type { InspectedFeature, SkiMap3DProps } from './types';

export type PisteClass = 'safe' | 'over_limit' | 'trap' | 'unreachable' | 'closed';

const LIFT_LABEL: Readonly<Record<string, string>> = {
  gondola: '厢式缆车', cable_car: '大缆车', chair_lift: '吊椅', mixed_lift: '混合缆车', funicular: '缆索铁路', drag_lift: '拖牵', platter: '拖牵',
  't-bar': '拖牵', 'j-bar': '拖牵', rope_tow: '拖牵', magic_carpet: '魔毯',
};
export const liftLabel = (aerialway: string | null | undefined): string => LIFT_LABEL[aerialway ?? ''] ?? '缆车';

const BADGE: Record<PisteGrade, string> = {
  green: 'bg-piste-green text-alabaster', blue: 'bg-piste-blue text-alabaster', red: 'bg-piste-red text-alabaster', black: 'bg-piste-black text-alabaster',
  natur: 'border border-ink text-ink', unknown: 'border border-ink text-ink',
};

/** `2 190 m`. The heights come from a 27 m grid, so the last digit would be made up. Surveyed peaks keep theirs. */
const height = (m: number, step = 10) => `${String(Math.round(m / step) * step).replace(/\B(?=(\d{3})+$)/g, '\u00a0')}\u00a0m`;
const length = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)}\u00a0km` : `${Math.round(m)}\u00a0m`);

const PRIMARY = 'min-h-[44px] bg-ink px-[18px] font-bold text-alabaster';
const SECONDARY = 'min-h-[44px] border border-ink px-[14px] text-ink';

/** Can someone be sent here? A piste without an entry in the directory has no top that the gate could check. */
export const canGoTo = (f: InspectedFeature): boolean => Boolean(f.destinationId) || (f.kind !== 'piste' && Boolean(f.nodeId));
export const canStartFrom = (f: InspectedFeature): boolean => Boolean(f.destinationId ?? f.nodeId);

interface FeaturePopoverProps {
  feature: InspectedFeature;
  /** The worst class of any piece of the run, as the gate judges it. */
  pisteClass: PisteClass | null;
  /** No level yet, and this run leads nowhere for a careful beginner. */
  trapHint: boolean;
  closedEdgeIds: readonly string[];
  sidebarOpen: boolean;
  onClose: () => void;
  onGoTo: SkiMap3DProps['onGoToFeature'];
  onSetOrigin: SkiMap3DProps['onSetOriginFeature'];
  onMarkClosed: SkiMap3DProps['onMarkClosed'];
  onReopenClosed: SkiMap3DProps['onReopenClosed'];
  onChooseLevel: SkiMap3DProps['onChooseLevel'];
}

export function FeaturePopover(props: FeaturePopoverProps) {
  const { feature: f, pisteClass, trapHint, closedEdgeIds, sidebarOpen, onClose, onGoTo, onSetOrigin, onMarkClosed, onReopenClosed, onChooseLevel } = props;
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus({ preventScroll: true }), [f]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      // Out of sight behind the open drawer of a phone: then the key is meant for the drawer.
      if (close.current?.offsetParent == null) return;
      event.stopImmediatePropagation();
      onClose();
    };
    // On the way down, before the sidebar hears it: one press closes one thing, the card first.
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [onClose]);

  const closed = new Set(closedEdgeIds.map(facilityOf));
  // Reopening takes exactly the marked pieces: a half-closed run would otherwise be closed completely.
  const marked = f.edgeIds.filter((id) => closed.has(facilityOf(id)));
  const isClosed = marked.length > 0;

  const isPiste = f.kind === 'piste';
  const isLift = f.kind === 'lift' || f.kind === 'station';
  // The gate would refuse these anyway. A card that says no does not offer to go.
  const refused = isPiste && (isClosed || pisteClass === 'trap' || pisteClass === 'over_limit');
  const goes = canGoTo(f) && !refused;
  const facts = isPiste
    ? [f.lengthM != null && length(f.lengthM), f.dropM != null && `落差 ${Math.round(f.dropM)}\u00a0m`]
    : [f.subtitle, f.showEle === true && f.eleM != null && height(f.eleM, f.kind === 'place' ? 1 : 10)];
  const closing = isLift ? closingLabel({ kind: 'lift', isDownload: false, closesAt: f.closesAt ?? null, closesAtVerified: f.closesAtVerified ?? false }) : null;
  const remark = !isPiste ? null : f.edgeIds.length === 0 ? '不在路线数据里' : pisteClass === 'unreachable' ? '当前设置下从出发地到不了' : null;

  return (
    <section
      role="dialog"
      aria-label={f.name}
      className={`absolute left-[14px] z-[4] max-h-[calc(100%-96px)] w-[calc(100%-28px)] max-w-[400px] overflow-y-auto border border-ink/18 bg-alabaster p-[16px] text-ink ${sidebarOpen ? 'max-[959px]:hidden min-[960px]:left-[394px]' : ''}`}
      style={{ bottom: 'calc(max(env(safe-area-inset-bottom, 0px) + 14px, 14px) + 52px)', touchAction: 'pan-y' }}
    >
      {isPiste && pisteClass === 'trap' && (
        <p role="alert" className="mr-[40px] mb-[10px] bg-ink px-[10px] py-[8px] font-bold text-alabaster">按当前水平，滑下去回不来</p>
      )}
      {isPiste && pisteClass === 'over_limit' && (
        <p className="mr-[40px] mb-[10px] border border-ink px-[10px] py-[8px] font-bold">超出当前选择的水平</p>
      )}
      {isClosed && (
        <div className="mr-[40px] mb-[10px] flex items-center justify-between gap-[12px]">
          <p className="font-bold">今天已标记关闭</p>
          <button type="button" aria-label={`恢复 ${f.name}`} className={SECONDARY} onClick={() => onReopenClosed(marked)}>恢复</button>
        </div>
      )}

      <button ref={close} type="button" aria-label="关闭卡片" className="absolute top-[4px] right-[4px] flex h-[44px] w-[44px] items-center justify-center" onClick={onClose}>
        <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="m2 2 12 12M14 2 2 14" />
        </svg>
      </button>

      <h2 className="mr-[40px] text-tight font-bold break-words">{f.name}</h2>
      <p className="mt-[4px] flex flex-wrap items-center gap-x-[10px] gap-y-[4px]">
        {isPiste && (
          <span className={`px-[8px] py-[1px] text-note font-bold ${BADGE[f.grade ?? 'unknown']}`}>{f.grade === 'natur' ? "Natur'" : PISTE_LABEL[f.grade ?? 'unknown']}</span>
        )}
        {f.kind === 'lift' && <span>{liftLabel(f.aerialway)}</span>}
        {facts.filter((fact) => typeof fact === 'string' && fact !== '').map((fact) => <span key={String(fact)}>{fact}</span>)}
      </p>
      {f.eleStart != null && f.eleEnd != null && (
        // A magic carpet can begin and end on the same height to ten metres. Once is enough then.
        <p className="mt-[2px]">{[...new Set([height(f.eleStart), height(f.eleEnd)])].join(' → ')}</p>
      )}
      {closing !== null && <p className="mt-[2px] text-note text-ink-2">{closing}</p>}
      {f.note && <p className="mt-[4px] text-note text-ink-2">{f.note}</p>}
      {remark !== null && <p className="mt-[4px] text-note text-ink-2">{remark}</p>}
      {isPiste && trapHint && (
        <div className="mt-[10px] border-t border-ink pt-[10px]">
          <p>选了水平后，地图会标出按该水平回不来的雪道</p>
          <button type="button" className={`mt-[8px] ${SECONDARY}`} onClick={onChooseLevel}>选水平</button>
        </div>
      )}

      {(goes || canStartFrom(f)) && (
        <div className="mt-[14px] flex flex-wrap gap-[8px]">
          {goes && <button type="button" className={PRIMARY} onClick={() => onGoTo(f)}>去这里</button>}
          {canStartFrom(f) && <button type="button" className={SECONDARY} onClick={() => onSetOrigin(f)}>设为起点</button>}
          {f.edgeIds.length > 0 && !isClosed && (
            <button type="button" className={SECONDARY} onClick={() => onMarkClosed(f.edgeIds)}>这里关了</button>
          )}
        </div>
      )}
    </section>
  );
}
