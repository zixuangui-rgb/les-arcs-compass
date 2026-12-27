import { IN_WECHAT } from '@/copy/screen';
import { toClock } from '@/engine/router';
import { Surface } from './Surface';

export function AboutSurface({ statusNote, demoMinutes, wechat, onRealTime }: {
  /** From the curated data: what the app does not know about today. */
  statusNote: string;
  demoMinutes: number | null;
  wechat: boolean;
  onRealTime: () => void;
}) {
  return (
    <Surface title="关于">
      <h2 className="font-bold">关于</h2>
      {demoMinutes !== null && (
        <p>
          演示时间 {toClock(demoMinutes)} ·{' '}
          <button type="button" className="-my-4 min-h-14 font-bold" onClick={onRealTime}>
            恢复真实时间
          </button>
        </p>
      )}
      <p className="mt-2">{statusNote}</p>
      <div className="mt-3 text-note text-ink-2">
        <p>
          雪道、缆车与森林 ·{' '}
          <a href="https://www.openstreetmap.org/copyright" rel="noreferrer">
            © OpenStreetMap contributors
          </a>
          ，ODbL
        </p>
        <p>高程 · Terrarium，Mapzen / AWS Open Data</p>
        <p>
          字体 ·{' '}
          <a href={`${import.meta.env.BASE_URL}fonts/OFL-B612.txt`}>B612，SIL OFL 1.1</a>
        </p>
        <p>位置只留在这部手机上。</p>
        {wechat && <p>{IN_WECHAT}</p>}
      </div>
    </Surface>
  );
}
