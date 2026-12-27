/**
 * What a script can add to sos.html: the time, the coordinates, copying, and a screen that stays on. The numbers
 * and the French sentences are plain HTML outside this root, so nothing that goes wrong here can take them away.
 * Real time only. Must not import the app, the router, the graph or anything 3D.
 */
import { Fragment, StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { copyText } from '@/state/clipboard';
import { loadLastFix, newerFix, saveLastFix, toFix } from '@/state/lastFix';
import type { GpsFix } from '@/state/lastFix';
import { formatClock, useMountainClock } from '@/state/mountainClock';
import { useScreenAwake } from '@/state/screenAwake';
import { accuracyLabel, fixAge, formatCoordinates, locationMessage } from '@/state/sosFormat';

/** A first fix in flight mode, without help from the network, can take this long. */
const GPS_TIMEOUT_MS = 30_000;
/** GeolocationPositionError.PERMISSION_DENIED */
const DENIED = 1;

function useLastFix() {
  const [fix, setFix] = useState(loadLastFix);
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const locate = useCallback(() => {
    const fail = (message: string) => {
      setProblem(message);
      setLocating(false);
    };
    if (!('geolocation' in navigator)) {
      fail('这个浏览器拿不到定位。');
      return;
    }
    setProblem(null);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (found) => {
        const next = toFix(found, Date.now());
        if (!next) {
          fail('没拿到定位。');
          return;
        }
        setFix((prev) => newerFix(prev, next));
        setLocating(false);
      },
      (error) => fail(error.code === DENIED ? '定位没开。' : '没拿到定位。'),
      { enableHighAccuracy: true, timeout: GPS_TIMEOUT_MS, maximumAge: 0 },
    );
  }, []);

  useEffect(() => {
    if (fix) saveLastFix(fix);
  }, [fix]);

  return { fix, locating, problem, locate };
}

function useOpenCard(): boolean {
  const read = () => document.querySelector('.card:target') !== null;
  const [open, setOpen] = useState(read);
  useEffect(() => {
    const onHash = () => setOpen(read());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && read()) window.location.hash = 'sos';
    };
    window.addEventListener('hashchange', onHash);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('hashchange', onHash);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);
  return open;
}

function ScreenAwake() {
  useScreenAwake();
  return null;
}

/** Under a French sentence: for the stranger who makes the call. Accuracy and age are never left out. */
function FixForPisteurs({ fix, now }: { fix: GpsFix; now: number }) {
  return (
    <>
      <p className="note">Position GPS ({accuracyLabel(fix, 'précision inconnue')})</p>
      <p className="coordinates">{formatCoordinates(fix)}</p>
      <p className="note">{fixAge(fix, now).fr}</p>
    </>
  );
}

function SosLive({ slots }: { slots: readonly Element[] }) {
  // null, always: a demo time must never reach this page. The tick also keeps the age of the fix honest.
  const clock = useMountainClock(null);
  const now = Date.now();
  const { fix, locating, problem, locate } = useLastFix();
  const rootRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<{ fix: GpsFix; ok: boolean } | null>(null);
  const cardOpen = useOpenCard();

  const copy = async (at: GpsFix) => setCopied({ fix: at, ok: await copyText(locationMessage(at, null, Date.now()), rootRef.current) });
  // What was copied before says nothing about a newer position.
  const receipt = copied !== null && copied.fix === fix ? copied : null;

  return (
    <div ref={rootRef}>
      <p className="note">现在 {formatClock(clock.minutes)}（法国时间）</p>
      <div role="status">
        {fix ? <p className="coordinates">{formatCoordinates(fix)}</p> : <p>还没有坐标</p>}
        {problem && <p className="note">{problem}{fix && '上面是上一次的坐标。'}</p>}
        {receipt && <p className="note">{receipt.ok ? '已复制' : '没能自动复制。长按坐标，手动复制。'}</p>}
      </div>
      {fix && (
        <p className="note">
          {accuracyLabel(fix, '精度未知')} · {fixAge(fix, now).zh}
        </p>
      )}
      <div className="row">
        {fix && (
          <button type="button" className="action" onClick={() => void copy(fix)}>
            复制
          </button>
        )}
        <button type="button" className="action" onClick={locate} disabled={locating} aria-busy={locating}>
          {locating ? '正在定位' : fix ? '更新坐标' : '获取坐标'}
        </button>
      </div>
      {cardOpen && <ScreenAwake />}
      {fix && slots.map((slot, i) => <Fragment key={i}>{createPortal(<FixForPisteurs fix={fix} now={now} />, slot)}</Fragment>)}
    </div>
  );
}

const host = document.getElementById('sos-live');
if (host) {
  createRoot(host).render(
    <StrictMode>
      <SosLive slots={[...document.querySelectorAll('[data-fix]')]} />
    </StrictMode>,
  );
}
