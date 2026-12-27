import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { encodeMeetupPlan, HOME_BY, HOME_HUB, toClock } from '@/engine/router';
import type { MaxGrade, MeetupPlan, ReturnPlan, SkiGraph } from '@/engine/types';
import { CloseIcon, PeakMarkIcon, ShareIcon } from '@/components/icons/AlpineIcons';

/* ------------------------------------------------------------------ */
/* Card content                                                        */
/* ------------------------------------------------------------------ */

/** A frozen agreement. The clock keeps moving; a card that was shared must not. */
export interface MeetupCard {
  hubName: string;
  meetSpot: string;
  ele: number;
  /** HH:mm */
  meetAt: string;
  zone: 'CET' | 'CEST';
  dwellMinutes: number;
  /** HH:mm, or null when the meeting point is UCPA itself. */
  latestLeave: string | null;
  leaveNote: string;
  fallbackHub: string;
  fallbackSpot: string;
  /** YYYY-MM-DD */
  date: string;
  code: string;
  hash: string;
  /** Worked out for a demo time, so it must never pass for a real plan. */
  simulated: boolean;
}

const PARIS_DAY = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
});

export function parisToday(): { date: string; zone: 'CET' | 'CEST' } {
  const now = new Date();
  const parts = PARIS_DAY.formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  const ahead = (Number(read('hour')) - now.getUTCHours() + 24) % 24;
  return {
    date: `${read('year')}-${read('month')}-${read('day')}`,
    zone: ahead === 2 ? 'CEST' : 'CET',
  };
}

/** 1731 -> 1 731 m, with a space that never breaks. */
export const formatEle = (ele: number) =>
  `${String(Math.round(ele)).replace(/\B(?=(\d{3})+$)/g, '\u00a0')}\u00a0m`;

export interface LeaveInfo {
  /** Minutes since midnight. Already includes the router's own safety margins. */
  latest: number;
  /** Whose way home sets the time for everyone. */
  squad: 'A' | 'B' | 'both';
  /**
   * home: the meeting point is UCPA.
   * daylight: no lift or run on the way back, only dusk ends the day.
   * deadline: at least one squad has a last safe departure.
   */
  kind: 'home' | 'daylight' | 'deadline';
}

export function describeLeave(plan: MeetupPlan): LeaveInfo {
  const { returnA, returnB } = plan;
  // Same rule as returnMarginMinutes in computeMeetupPlans.
  const limit = (back: ReturnPlan) => back.latestDepartureMinutes ?? HOME_BY;
  const [a, b] = [limit(returnA), limit(returnB)];
  const open = returnA.latestDepartureMinutes === null && returnB.latestDepartureMinutes === null;
  return {
    latest: Math.min(a, b),
    squad: a === b ? 'both' : a < b ? 'A' : 'B',
    kind:
      returnA.status === 'home' && returnB.status === 'home'
        ? 'home'
        : open
          ? 'daylight'
          : 'deadline',
  };
}

function leaveNoteOf({ kind, squad }: LeaveInfo): string {
  if (kind === 'home') return '碰头的地方就是 UCPA，到了不用再赶路。';
  if (kind === 'daylight') return '回程不赶缆车，按天黑前收板算。两组一起走。';
  const who = squad === 'both' ? '两组同一时限' : `以 ${squad} 组的回程为准`;
  return `${who}。按慢速算，已留排队、末班和天黑的余量。`;
}

export function buildMeetupCard(
  graph: SkiGraph,
  plan: MeetupPlan,
  squads: { gradeA: MaxGrade; gradeB: MaxGrade; simulated: boolean },
): MeetupCard {
  const { date, zone } = parisToday();
  // UCPA is the one place this plan has already checked for both squads: their way home.
  const fallbackId = plan.hub.id === HOME_HUB ? 'arc-1600-front' : HOME_HUB;
  const fallback = graph.hubs.find((hub) => hub.id === fallbackId) ?? plan.hub;
  const leave = describeLeave(plan);
  const { hash, code } = encodeMeetupPlan({
    date,
    hubId: plan.hub.id,
    meetAtMinutes: plan.meetAtMinutes,
    waitMinutes: plan.dwellMinutes,
    fallbackHubId: fallback.id,
    mover: plan.routeA.totalMinutes === 0 ? 'B' : plan.routeB.totalMinutes === 0 ? 'A' : 'both',
    gradeA: squads.gradeA,
    gradeB: squads.gradeB,
  });
  return {
    hubName: plan.hub.name,
    meetSpot: plan.hub.meetSpot,
    ele: plan.hub.ele,
    meetAt: toClock(plan.meetAtMinutes),
    zone,
    dwellMinutes: plan.dwellMinutes,
    latestLeave: leave.kind === 'home' ? null : toClock(leave.latest),
    leaveNote: leaveNoteOf(leave),
    fallbackHub: fallback.shortName,
    fallbackSpot: fallback.meetSpot,
    date,
    code,
    hash,
    simulated: squads.simulated,
  };
}

/* ------------------------------------------------------------------ */
/* PNG poster: 1080 x 1440, every slot at a fixed height               */
/* ------------------------------------------------------------------ */

const POSTER_W = 1080;
const POSTER_H = 1440;
const FRAME = { x: 40, y: 40, w: 1000, h: 1360, r: 36 };
const LEFT = 88;
const RIGHT = POSTER_W - LEFT;
const COLUMN_2 = 560;

/** Fractions of the frame width; heights in poster pixels above the frame's foot. */
const RIDGE: readonly (readonly [number, number])[] = [
  [0, 58], [0.07, 78], [0.13, 70], [0.2, 92], [0.27, 84], [0.35, 112], [0.42, 96], [0.48, 124],
  [0.54, 104], [0.6, 92], [0.66, 122], [0.72, 138], [0.765, 172], [0.8, 146], [0.84, 118],
  [0.89, 84], [0.94, 62], [1, 70],
];

function drawPoster(card: MeetupCard): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = POSTER_W;
  canvas.height = POSTER_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available');

  const css = getComputedStyle(document.documentElement);
  const color = (token: string) => css.getPropertyValue(`--color-${token}`).trim();
  const sans = css.getPropertyValue('--font-sans').replace(/\s+/g, ' ').trim() || 'sans-serif';

  interface TextStyle {
    size: number;
    weight?: number;
    fill?: string;
    align?: CanvasTextAlign;
    max?: number;
  }
  /** Shrinks long text to its slot, so nothing below ever moves. Returns the drawn width. */
  const write = (value: string, x: number, y: number, style: TextStyle): number => {
    const { size, weight = 400, fill = 'ink', align = 'left', max = RIGHT - LEFT } = style;
    let fitted = size;
    const setFont = () => {
      ctx.font = `${weight} ${fitted}px ${sans}`;
    };
    setFont();
    while (fitted > size * 0.55 && ctx.measureText(value).width > max) {
      fitted -= 2;
      setFont();
    }
    ctx.fillStyle = color(fill);
    ctx.textAlign = align;
    ctx.fillText(value, x, y, max);
    return Math.min(max, ctx.measureText(value).width);
  };
  const label = (value: string, x: number, y: number) =>
    write(value, x, y, { size: 30, fill: 'granite', max: x === LEFT ? 420 : RIGHT - x });
  const line = (x1: number, y1: number, x2: number, y2: number, token: string, width = 2) => {
    ctx.strokeStyle = color(token);
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  // arcTo instead of roundRect(), which older iPhones do not have.
  const box = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };
  const perforation = (y: number) => {
    ctx.setLineDash([12, 12]);
    line(FRAME.x + 36, y, FRAME.x + FRAME.w - 36, y, 'line-strong', 3);
    ctx.setLineDash([]);
    const notches = [
      { x: FRAME.x, from: -Math.PI / 2 },
      { x: FRAME.x + FRAME.w, from: Math.PI / 2 },
    ];
    for (const { x, from } of notches) {
      ctx.fillStyle = color('parchment');
      ctx.beginPath();
      ctx.arc(x, y, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, 22, from, from + Math.PI);
      ctx.stroke();
    }
  };

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color('parchment');
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);
  box(FRAME.x, FRAME.y, FRAME.w, FRAME.h, FRAME.r);
  ctx.fillStyle = color('surface');
  ctx.fill();

  // Ridge at the foot, clipped to the ticket.
  ctx.save();
  ctx.clip();
  const foot = FRAME.y + FRAME.h;
  const ridge = (lower: number) => {
    ctx.beginPath();
    RIDGE.forEach(([fx, height], i) => {
      const x = FRAME.x + fx * FRAME.w;
      const y = foot - height + lower;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
  };
  ridge(0);
  ctx.lineTo(FRAME.x + FRAME.w, foot);
  ctx.lineTo(FRAME.x, foot);
  ctx.closePath();
  ctx.fillStyle = color('sunken');
  ctx.fill();
  for (const lower of [28, 56, 84]) {
    ridge(lower);
    ctx.strokeStyle = color('line');
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ridge(0);
  ctx.strokeStyle = color('ink');
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();

  box(FRAME.x, FRAME.y, FRAME.w, FRAME.h, FRAME.r);
  ctx.strokeStyle = color('line-strong');
  ctx.lineWidth = 3;
  ctx.stroke();

  // Header
  ctx.save();
  ctx.translate(LEFT, 86);
  ctx.scale(2.3, 2.3);
  ctx.strokeStyle = color('ink');
  ctx.lineWidth = 1.75;
  ctx.stroke(
    new Path2D(
      'M1.5 20.5L7.5 11.5L9.5 13.5L14 4L16.5 9.5L18 8.5L22.5 20.5ZM14 4L12.5 10.5L14.5 13L13 17',
    ),
  );
  ctx.restore();
  write('ArcCompass · Les Arcs', 160, 130, { size: 34, weight: 600, max: 500 });
  let titleRight = RIGHT;
  if (card.simulated) {
    box(RIGHT - 96, 92, 96, 52, 10);
    ctx.fillStyle = color('terracotta');
    ctx.fill();
    write('演示', RIGHT - 48, 129, { size: 30, weight: 600, fill: 'white', align: 'center', max: 80 });
    titleRight -= 116;
  }
  write('汇合卡', titleRight, 130, { size: 34, weight: 600, align: 'right', max: 200 });
  line(LEFT, 172, RIGHT, 172, 'line');

  // 1 · Where
  label('汇合地点', LEFT, 232);
  write(card.hubName, LEFT, 308, { size: 64, weight: 700 });
  write(`${card.meetSpot} · 约 ${formatEle(card.ele)}`, LEFT, 372, { size: 42, weight: 500 });
  perforation(424);

  // 2 · When, 3 · latest departure
  label('约定碰头时间', LEFT, 486);
  const timeWidth = write(card.meetAt, LEFT, 598, { size: 108, weight: 700, max: 330 });
  write(card.zone, LEFT + timeWidth + 14, 598, { size: 32, fill: 'granite', max: 90 });
  write(`停留 ${card.dwellMinutes} 分钟`, LEFT, 654, { size: 34, weight: 500, max: 420 });
  line(524, 458, 524, 664, 'line');
  label('全员最晚动身回 UCPA', COLUMN_2, 486);
  if (card.latestLeave) {
    const leaveWidth = write(card.latestLeave, COLUMN_2, 598, { size: 108, weight: 700, max: 330 });
    write(card.zone, COLUMN_2 + leaveWidth + 14, 598, { size: 32, fill: 'granite', max: 90 });
    write('两组一起走', COLUMN_2, 654, { size: 34, weight: 500, max: RIGHT - COLUMN_2 });
  } else {
    write('到了就是家', COLUMN_2, 590, { size: 64, weight: 700, max: RIGHT - COLUMN_2 });
  }
  write(card.leaveNote, LEFT, 716, { size: 30, fill: 'granite' });
  line(LEFT, 752, RIGHT, 752, 'line');

  // 4 · Plan B
  label('风大、人多或没等到人，就去', LEFT, 812);
  write(`${card.fallbackHub} · ${card.fallbackSpot}`, LEFT, 880, { size: 48, weight: 700 });
  perforation(932);

  // 5 · Check code
  label('核对短码', LEFT, 992);
  [...card.code].forEach((char, i) => {
    const x = LEFT + i * 106;
    box(x, 1016, 92, 112, 14);
    ctx.fillStyle = color('parchment');
    ctx.fill();
    ctx.strokeStyle = color('line-strong');
    ctx.lineWidth = 3;
    ctx.stroke();
    write(char, x + 46, 1098, { size: 72, weight: 700, align: 'center', max: 80 });
  });
  label('日期（法国时间）', COLUMN_2, 992);
  write(card.date, COLUMN_2, 1094, { size: 62, weight: 700, max: RIGHT - COLUMN_2 });
  write('短码一样，才是同一张卡。缆车和天气以现场为准。', LEFT, 1184, { size: 28, fill: 'granite' });

  return canvas;
}

async function posterFile(card: MeetupCard): Promise<File> {
  const canvas = drawPoster(card);
  try {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('PNG encoding failed');
    return new File([blob], `arccompass-${card.date}-${card.code}.png`, { type: 'image/png' });
  } finally {
    // iOS keeps canvas memory for a long time and has little of it.
    canvas.width = 0;
    canvas.height = 0;
  }
}

function download(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers read the blob only after the click has returned.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/* ------------------------------------------------------------------ */
/* Sharing                                                             */
/* ------------------------------------------------------------------ */

/**
 * What goes into the group chat. null for a card made on demo time: the link cannot say so, and whoever
 * opens it would see a real appointment. `page` comes without a query, because a sender's `?now=` must not
 * put the whole group on demo time either.
 */
export function shareMessage(card: MeetupCard, page: string): string | null {
  if (card.simulated) return null;
  const leave = card.latestLeave ? `最晚 ${card.latestLeave} 一起回 UCPA` : '碰头的地方就是 UCPA';
  return `汇合：${card.meetAt} ${card.hubName}（${card.meetSpot}），${leave}。核对短码 ${card.code}\n${page}${card.hash}`;
}

/** Also copies the position on the help tab. */
export async function copyText(value: string, host: HTMLElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // Missing or refused, as in some in-app browsers. The old way needs a field inside the dialog.
  }
  if (!host) return false;
  const focused = document.activeElement;
  const field = document.createElement('textarea');
  field.value = value;
  field.readOnly = true;
  field.className = 'fixed top-0 left-0 opacity-0';
  host.append(field);
  field.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  field.remove();
  if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  return copied;
}

/* ------------------------------------------------------------------ */
/* Dialog                                                              */
/* ------------------------------------------------------------------ */

export interface MeetupCardModalProps {
  card: MeetupCard;
  onClose: () => void;
}

/** One phone screen, no scrolling at normal text size: the screenshot is the offline ticket. */
export function MeetupCardModal({ card, onClose }: MeetupCardModalProps) {
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const [status, setStatus] = useState('');
  const [manualText, setManualText] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // The dialog lives next to #root, so making #root inert keeps focus in here.
  useEffect(() => {
    const opener = document.activeElement;
    const root = document.getElementById('root');
    const wasInert = root?.inert ?? false;
    if (root) root.inert = true;
    dialogRef.current?.focus({ preventScroll: true });
    // Capture phase: runs before the shell's own Escape handler, wherever the focus is.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault(); // Handled here: the tab sheet below stays open.
      onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      if (root) root.inert = wasInert;
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  const copyLink = async () => {
    const message = shareMessage(card, `${window.location.origin}${window.location.pathname}`);
    if (message === null) return;
    const copied = await copyText(message, dialogRef.current);
    setManualText(copied ? null : message);
    setStatus(copied ? '已复制，直接发微信群' : '没能自动复制。长按下面这段，手动复制。');
  };

  const savePng = async () => {
    setManualText(null);
    setStatus('');
    setSaving(true);
    try {
      const file = await posterFile(card);
      if (navigator.canShare?.({ files: [file] })) {
        try {
          // On an iPhone this is the only way into the photo library, and the shortest one into WeChat.
          await navigator.share({ files: [file], title: 'ArcCompass 汇合卡' });
          return;
        } catch (error) {
          // They closed the share sheet. Anything else falls through to the download.
          if (error instanceof DOMException && error.name === 'AbortError') return;
        }
      }
      if (/MicroMessenger/i.test(navigator.userAgent)) {
        setStatus('微信里可能存不了图片，直接截屏发群就行。');
        return;
      }
      download(file);
      setStatus('图片已生成，去下载里找。没看到就直接截屏。');
    } catch {
      setStatus('图片没有生成。直接截屏，内容一样全。');
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fade-in fixed inset-0 z-50 flex justify-center">
      <div aria-hidden="true" className="absolute inset-0 bg-ink/40" onClick={onClose} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        tabIndex={-1}
        className="safe-top safe-x paper-grain relative flex h-full w-full max-w-108 flex-col bg-parchment text-ink outline-none min-[960px]:h-auto min-[960px]:max-h-[calc(100dvh-4rem)] min-[960px]:self-center min-[960px]:rounded-sheet"
      >
        <header className="flex h-12 flex-none items-center justify-between pl-4 pr-1">
          <h2 id={`${id}-title`} className="text-body font-semibold">
            截屏发群，没网也能看
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭汇合卡"
            className="press grid size-12 flex-none place-items-center rounded-paper active:bg-sunken"
          >
            <CloseIcon size={22} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 py-1">
          <Ticket card={card} />
        </div>

        <footer className="safe-bottom flex-none">
          <div className="px-4 pt-2 pb-2">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={copyLink}
                disabled={card.simulated}
                aria-describedby={card.simulated ? `${id}-demo` : undefined}
                className="press flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-paper bg-ink px-2 text-label font-semibold text-white disabled:border disabled:border-line disabled:bg-sunken disabled:text-granite"
              >
                <ShareIcon size={18} className="flex-none" />
                复制分享链接
              </button>
              <button
                type="button"
                onClick={savePng}
                disabled={saving}
                className="press flex min-h-12 flex-1 items-center justify-center rounded-paper border border-line-strong bg-surface px-2 text-label font-semibold active:bg-sunken"
              >
                {saving ? '正在生成' : '保存图片卡 (PNG)'}
              </button>
            </div>
            {card.simulated && (
              <p id={`${id}-demo`} className="mt-1.5 text-label">
                演示时间下不生成分享链接，请先在右上角切回真实时间再发给队友。切回后要重新生成汇合卡。
              </p>
            )}
            {/* Keeps its line, so the card never jumps when a message appears. */}
            <p role="status" className="mt-1 min-h-5 text-center text-label">
              {status}
            </p>
            {manualText && (
              <textarea
                readOnly
                rows={3}
                value={manualText}
                aria-label="要发到群里的话"
                onFocus={(event) => event.currentTarget.select()}
                className="mt-1 w-full rounded-paper border border-line-strong bg-surface p-3 text-body"
              />
            )}
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Printed ticket                                                      */
/* ------------------------------------------------------------------ */

function Ticket({ card }: { card: MeetupCard }) {
  return (
    <article className="relative my-auto flex-none rounded-paper border border-line-strong bg-surface px-4 py-3 shadow-paper">
      <div className="flex items-center gap-2 border-b border-line pb-2 text-label font-semibold">
        <PeakMarkIcon size={20} className="flex-none" />
        <span className="min-w-0 flex-1 truncate">ArcCompass · Les Arcs</span>
        {card.simulated && (
          <span className="rounded bg-terracotta px-1.5 text-micro font-semibold text-white">
            演示
          </span>
        )}
        <span className="flex-none">汇合卡</span>
      </div>

      <div className="pt-2.5">
        <SlotLabel>汇合地点</SlotLabel>
        <p className="text-title font-semibold">{card.hubName}</p>
        <p className="text-body font-medium">
          {card.meetSpot}
          <span className="tnum whitespace-nowrap text-label font-normal text-granite">
            {' '}
            约 {formatEle(card.ele)}
          </span>
        </p>
      </div>

      <Perforation />

      <div className="grid grid-cols-2">
        <div className="pr-3">
          <SlotLabel>约定碰头时间</SlotLabel>
          <ClockTime value={card.meetAt} zone={card.zone} />
          <p className="tnum text-label">停留 {card.dwellMinutes} 分钟</p>
        </div>
        <div className="border-l border-line pl-3">
          <SlotLabel>最晚动身回 UCPA</SlotLabel>
          {card.latestLeave ? (
            <>
              <ClockTime value={card.latestLeave} zone={card.zone} />
              <p className="text-label">全员一起走</p>
            </>
          ) : (
            <p className="text-display font-bold">到了就是家</p>
          )}
        </div>
      </div>
      <p className="tnum mt-1.5 text-micro text-granite">{card.leaveNote}</p>

      <div className="mt-2.5 border-t border-line pt-2.5">
        <SlotLabel>风大、人多或没等到人，就去</SlotLabel>
        <p className="text-body font-semibold">
          {card.fallbackHub} · {card.fallbackSpot}
        </p>
      </div>

      <Perforation />

      <div className="flex items-end justify-between gap-3">
        <div>
          <SlotLabel>核对短码</SlotLabel>
          <p className="mt-1 flex gap-1.5" role="img" aria-label={[...card.code].join(' ')}>
            {[...card.code].map((char, i) => (
              <span
                key={i}
                aria-hidden="true"
                className="tnum grid h-10 w-8 place-items-center rounded border border-line-strong bg-parchment text-display font-bold"
              >
                {char}
              </span>
            ))}
          </p>
        </div>
        <div className="text-right">
          <SlotLabel>日期（法国时间）</SlotLabel>
          <p className="tnum mt-1 text-title/10 font-semibold whitespace-nowrap">{card.date}</p>
        </div>
      </div>
      <p className="mt-1.5 text-micro text-granite">短码一样，才是同一张卡。缆车和天气以现场为准。</p>
    </article>
  );
}

function SlotLabel({ children }: { children: ReactNode }) {
  return <p className="text-micro text-granite">{children}</p>;
}

function ClockTime({ value, zone }: { value: string; zone: string }) {
  return (
    <p className="tnum whitespace-nowrap text-clock font-bold">
      {value} <span className="text-micro font-medium text-granite">{zone}</span>
    </p>
  );
}

/** Dashed tear line with a half-round notch cut into each edge of the ticket. */
function Perforation() {
  const notch = 'absolute -top-2 h-4 w-2.5 border border-line-strong bg-parchment';
  return (
    <div aria-hidden="true" className="relative my-3 border-t border-dashed border-line-strong">
      <span className={`${notch} -left-[17px] rounded-r-full border-l-0`} />
      <span className={`${notch} -right-[17px] rounded-l-full border-r-0`} />
    </div>
  );
}
