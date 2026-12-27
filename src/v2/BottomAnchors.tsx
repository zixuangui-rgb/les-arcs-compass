import { toClock } from '@/engine/router';

export interface BottomAnchorsProps {
  /** Only with a confirmed start. Without one there is no hour, not even an estimate. */
  deadline: { minutes: number; urgent: boolean } | null;
  /** 13px under 回 UCPA: where the hour is counted from, or what to check on site. */
  footnote: string | null;
  onHome: () => void;
  /** Runs before the browser leaves for sos.html. It must never hold it up. */
  onSos: () => void;
  onAbout: (() => void) | null;
}

/** The way home and the way to help. One instance, on top of everything, always in the same place. */
export function BottomAnchors({ deadline, footnote, onHome, onSos, onAbout }: BottomAnchorsProps) {
  return (
    <>
      <button type="button" className="anchor anchor-home text-body" onClick={onHome}>
        <span>回 UCPA</span>
        {deadline &&
          (deadline.urgent ? (
            <span className="now ml-3">现在动身</span>
          ) : (
            <span className="ml-3">
              <span className="hour">{toClock(deadline.minutes)}</span> 前动身
            </span>
          ))}
      </button>
      {footnote && <p className="footnote left-[calc(var(--edge)+env(safe-area-inset-left,0px))] text-note text-ink-2">{footnote}</p>}
      {/* A plain link to a page of its own. It works when everything above has gone wrong. */}
      <a href="sos.html" data-sos-live className="anchor anchor-sos text-body font-bold" onClick={onSos}>
        SOS
      </a>
      {onAbout && (
        <button type="button" className="footnote right-[calc(var(--edge)+env(safe-area-inset-right,0px))] text-note text-ink-2" aria-label="© OpenStreetMap，关于" onClick={onAbout}>
          {/* Beside a deadline or a footnote a narrow phone has no room for the whole credit. It is one tap away, in 关于. */}
          ©<span className={deadline || footnote ? 'hidden min-[440px]:inline' : undefined}>&nbsp;OpenStreetMap</span>
        </button>
      )}
    </>
  );
}
