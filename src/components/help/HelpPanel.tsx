/**
 * Help tab. Three facts first, each one tap away from an action; reading matter
 * stays folded underneath. Always on real mountain time, never on demo time.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { CuratedInfo, GpsMatchResult, PisteGrade } from '@/engine/types';
import type { GpsFix, GpsStatus } from '@/hooks/useResortState';
import {
  CableCarIcon,
  ChevronIcon,
  ChevronRightIcon,
  LayersIcon,
  LocateIcon,
  PeakMarkIcon,
  PhoneIcon,
  PisteBadge,
  RescueCrossIcon,
  RouteIcon,
  ShareIcon,
  UcpaChaletIcon,
  WarningTriangleIcon,
} from '@/components/icons/AlpineIcons';
import { copyText } from '@/components/meetup/MeetupCardModal';
import { formatClock, useMountainClock } from '@/components/shell/MobileShell';
import {
  accuracyLabel,
  describeNearby,
  fixAge,
  formatCoordinates,
  FrenchCardOverlay,
  gpsFailure,
  nationalPhone,
  telHref,
} from './FrenchCardOverlay';
import type { FrenchCard } from './FrenchCardOverlay';

/* ------------------------------------------------------------------ */
/* Content                                                             */
/* ------------------------------------------------------------------ */

type FrenchCardId = 'injured' | 'stuck' | 'lost' | 'download';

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

type TriageId = 'injured' | 'stuck' | 'lost';

const GRADES: { grade: PisteGrade; fr: string; zh: string }[] = [
  { grade: 'green', fr: 'Vert', zh: '绿，最缓' },
  { grade: 'blue', fr: 'Bleu', zh: '蓝，较缓' },
  { grade: 'red', fr: 'Rouge', zh: '红，较陡' },
  { grade: 'black', fr: 'Noir', zh: '黑，最陡' },
];

const WEEK: { day: string; plan: string }[] = [
  { day: '周日', plan: '抵达，领装备。鞋痛当天就去换。' },
  { day: '周一、周二', plan: '在 1600 这一面热身，先认熟回家的路。' },
  { day: '周三、周四', plan: '看天气去山脊、林间，或坐缆车登顶。晴朗、风小的日子先留给山顶。' },
  { day: '周五', plan: '把最喜欢的几圈再滑一遍，早点收。' },
  { day: '周六', plan: '还装备，返程。' },
];

/* ------------------------------------------------------------------ */
/* Panel                                                               */
/* ------------------------------------------------------------------ */

interface LocationProps {
  /** The last position ever taken, however old. */
  lastFix: GpsFix | null;
  /** What was near it. */
  lastMatch: GpsMatchResult | null;
  gpsStatus: GpsStatus;
  gpsError: string | null;
  onRequestGps: () => void;
}

export interface HelpPanelProps extends LocationProps {
  /** display.info: the only source of phone numbers. */
  info: CuratedInfo;
  /** Straight to the way back to UCPA. */
  onOpenReturnHome: () => void;
  /** The sightseeing route to the Aiguille Rouge. */
  onOpenSummitRoute: () => void;
}

export function HelpPanel({
  info,
  lastFix,
  lastMatch,
  gpsStatus,
  gpsError,
  onRequestGps,
  onOpenReturnHome,
  onOpenSummitRoute,
}: HelpPanelProps) {
  const id = useId();
  const cards = useMemo(() => frenchCards(info), [info]);
  // Safety rule: null, always. A demo time must never reach this page.
  // It also renders once a minute, which keeps the age of the position honest.
  const clock = useMountainClock(null);
  const [open, setOpen] = useState<TriageId | null>(null);
  const [cardId, setCardId] = useState<FrenchCardId | null>(null);
  const closeCard = useCallback(() => setCardId(null), []);

  const askedOnce = useRef(false);
  const triage = (triageId: TriageId) => ({
    open: open === triageId,
    onToggle: () => {
      const opening = open !== triageId;
      setOpen(opening ? triageId : null);
      // Nobody should have to look for a second button while a friend lies in the snow.
      if (opening && triageId === 'injured' && !askedOnce.current) {
        askedOnce.current = true;
        if (gpsStatus !== 'locating') onRequestGps();
      }
    },
  });
  const gps: LocationProps = { lastFix, lastMatch, gpsStatus, gpsError, onRequestGps };
  const location = <LocationNote {...gps} />;

  return (
    <div className="flex flex-col gap-7 pb-4">
      <section aria-label="直接拨号">
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <a
            href={telHref(info.pisteRescuePhone)}
            className="press flex min-h-16 items-center gap-2.5 rounded-paper bg-ink px-3 py-2 text-white no-underline"
          >
            <PhoneIcon size={24} className="flex-none" />
            <span className="min-w-0">
              <span className="sr-only">拨打 </span>
              <span className="block text-title font-semibold">雪道救援</span>
              <span className="tnum block text-label whitespace-nowrap">{nationalPhone(info.pisteRescuePhone)}</span>
            </span>
          </a>
          <a
            href={telHref(info.emergencyPhone)}
            className="press flex min-h-16 items-center gap-2.5 rounded-paper border-2 border-ink bg-surface px-3 py-2 text-ink no-underline active:bg-sunken"
          >
            <PhoneIcon size={24} className="flex-none" />
            <span>
              <span className="sr-only">拨打 </span>
              <span className="tnum block text-title font-semibold">{info.emergencyPhone}</span>
              <span className="block text-label whitespace-nowrap">欧洲急救</span>
            </span>
          </a>
        </div>
        <p className="mt-2 text-label font-semibold">
          本工具完全离线运行，不会自动替你通知救援，请直接拨打电话或向旁人出示法语卡。
        </p>
      </section>

      <section aria-labelledby={`${id}-now`}>
        <h3 id={`${id}-now`} className="text-title font-semibold">
          先停在雪道边。现在是哪种情况？
        </h3>

        <div className="mt-3 flex flex-col gap-2">
          <TriageCard title="有人受伤" Icon={RescueCrossIcon} {...triage('injured')}>
            <CallButton
              phone={info.pisteRescuePhone}
              label={
                <>
                  Les Arcs 雪道救援 <span lang="fr">Secours sur Pistes</span>
                </>
              }
              primary
            />
            <CallButton phone={info.emergencyPhone} label="欧洲急救，免费" />
            <p className="tnum text-label">
              没有 SIM 卡的手机不一定能拨通 {info.emergencyPhone}。打不出去，就马上借旁边人的手机。
            </p>
            {location}
            <p className="text-body">
              等人来的时候：在伤者上方几步远交叉插一副雪板，提醒后面的人。别搬动伤者，注意保暖。
            </p>
            <ShowCardButton onClick={() => setCardId('injured')}>给旁边的人看法语卡</ShowCardButton>
          </TriageCard>

          <TriageCard title="我卡住了，不敢滑" Icon={WarningTriangleIcon} {...triage('stuck')}>
            <p className="text-body">没关系，停下来就对了。不用自己滑下去。</p>
            <ol className="m-0 flex list-none flex-col gap-3 p-0">
              <Step n={1}>先横板靠雪道边停稳，避开正中间滑行线。</Step>
              <Step n={2}>
                站稳了再脱下雪板，喘口气，不要勉强硬滑。坡很陡或雪很硬就先别脱，坐下等。
              </Step>
              <Step n={3}>挥手请路过的滑手或工作人员帮忙。</Step>
            </ol>
            <ShowCardButton primary onClick={() => setCardId('stuck')}>
              给路过的人看法语卡
            </ShowCardButton>
            <CallButton phone={info.pisteRescuePhone} label="附近没人，就打给雪道救援" />
            {location}
          </TriageCard>

          <TriageCard title="我迷路了" Icon={LocateIcon} {...triage('lost')}>
            <p className="text-body">
              不急，先看看眼前的牌子。说出雪道或缆车的名字，我们从那里往家找路。
            </p>
            <button
              type="button"
              onClick={onOpenReturnHome}
              className="press flex min-h-14 w-full items-center gap-3 rounded-paper bg-pine px-4 py-2 text-left text-body font-semibold text-parchment active:bg-pine-deep"
            >
              <UcpaChaletIcon size={26} className="flex-none" />
              <span className="min-w-0 flex-1">报眼前路牌，带我回 UCPA 1600</span>
              <ChevronRightIcon size={18} className="flex-none" />
            </button>
            <ShowCardButton onClick={() => setCardId('lost')}>用法语卡问路</ShowCardButton>
            {location}
          </TriageCard>
        </div>
      </section>

      <section aria-labelledby={`${id}-craft`}>
        <h3 id={`${id}-craft`} className="text-title font-semibold">
          实用高山锦囊
        </h3>
        <div className="mt-3 border-t border-line-strong">
          <Fold title="看懂法国雪道标牌" Icon={LayersIcon}>
            <PisteSigns />
          </Fold>
          <Fold title="坐缆车看 Aiguille Rouge" Icon={PeakMarkIcon}>
            <SummitChecklist
              onAskDownload={() => setCardId('download')}
              onOpenSummitRoute={onOpenSummitRoute}
            />
          </Fold>
          <Fold title="住在 UCPA 1600：一周和班车" Icon={UcpaChaletIcon}>
            <UcpaWeek />
          </Fold>
          <Fold title="离线、数据和现场安全" Icon={WarningTriangleIcon}>
            <AboutData time={`${formatClock(clock.minutes)} ${clock.zone}`} />
          </Fold>
        </div>
      </section>

      {cardId && (
        <FrenchCardOverlay card={cards[cardId]} {...gps} onClose={closeCard} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Triage                                                              */
/* ------------------------------------------------------------------ */

interface TriageCardProps {
  title: string;
  Icon: typeof RescueCrossIcon;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}

function TriageCard({ title, Icon, open, onToggle, children }: TriageCardProps) {
  const bodyId = useId();
  const cardRef = useRef<HTMLDivElement>(null);

  // The sheet is half a screen: bring the action up instead of asking for a scroll.
  useEffect(() => {
    if (open) cardRef.current?.scrollIntoView({ block: 'start' });
  }, [open]);

  return (
    <div
      ref={cardRef}
      className={`scroll-mt-2 rounded-paper border bg-surface ${
        open ? 'border-ink ring-1 ring-ink' : 'border-line-strong'
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        className="press flex min-h-14 w-full items-center gap-3 rounded-paper px-4 py-2 text-left active:bg-sunken"
      >
        <Icon size={26} className="flex-none" />
        <span className="min-w-0 flex-1 text-title font-semibold">{title}</span>
        <ChevronIcon direction={open ? 'up' : 'down'} size={20} className="flex-none" />
      </button>
      {open && (
        <div id={bodyId} className="flex flex-col gap-3 px-4 pt-1 pb-4">
          {children}
        </div>
      )}
    </div>
  );
}

function CallButton({
  phone,
  label,
  primary = false,
}: {
  phone: string;
  label: ReactNode;
  primary?: boolean;
}) {
  return (
    <a
      href={telHref(phone)}
      className={`press flex min-h-14 items-center gap-3 rounded-paper border-2 border-ink px-4 py-2 no-underline ${
        primary ? 'bg-ink text-white' : 'bg-surface text-ink active:bg-sunken'
      }`}
    >
      <PhoneIcon size={26} className="flex-none" />
      <span className="min-w-0">
        <span className="sr-only">拨打 </span>
        <span className="tnum block text-display font-semibold whitespace-nowrap">{phone.replace('(0)', '')}</span>
        <span className="block text-label">{label}</span>
      </span>
    </a>
  );
}

function ShowCardButton({
  onClick,
  primary = false,
  children,
}: {
  onClick: () => void;
  primary?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      className={`press flex min-h-14 w-full items-center gap-3 rounded-paper border px-4 py-2 text-left text-body font-semibold ${
        primary
          ? 'border-ink bg-ink text-white'
          : 'border-line-strong bg-surface text-ink active:bg-sunken'
      }`}
    >
      <span className="min-w-0 flex-1">{children}</span>
      <ChevronRightIcon size={18} className="flex-none" />
    </button>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="tnum flex-none text-display font-semibold">{n}.</span>
      <span className="min-w-0 pt-0.5 text-body">{children}</span>
    </li>
  );
}

/** Ready to paste into a chat. The time travels with it: whoever reads it later must see how old it is. */
export function locationMessage(fix: GpsFix, match: GpsMatchResult | null, now: number): string {
  const nearby = describeNearby(match, fix);
  return [
    `我的位置：${formatCoordinates(fix)}，精度 ${accuracyLabel(fix, '未知')}。`,
    nearby ? `${nearby.zh}。` : '',
    `${fixAge(fix, now).zh}（法国时间）。`,
  ].join('');
}

function LocationNote({ lastFix, lastMatch, gpsStatus, gpsError, onRequestGps }: LocationProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<{ fix: GpsFix; ok: boolean; text: string } | null>(null);
  const nearby = describeNearby(lastMatch, lastFix);
  const locating = gpsStatus === 'locating';
  // What was copied before says nothing about a newer position.
  const receipt = copied !== null && copied.fix === lastFix ? copied : null;

  const copyLocation = async (fix: GpsFix) => {
    const text = locationMessage(fix, lastMatch, Date.now());
    setCopied({ fix, ok: await copyText(text, rootRef.current), text });
  };

  const button =
    'press flex min-h-12 items-center gap-2 rounded-paper border border-line-strong bg-surface px-3 text-label font-semibold active:bg-sunken';
  return (
    <div ref={rootRef} className="border-y border-line py-3">
      <div aria-live="polite">
        {gpsError && !locating && (
          <p className="mb-1 text-label">
            {gpsFailure(gpsError)}
            {lastFix && '下面是上一次的坐标。'}
          </p>
        )}
        {lastFix ? (
          <>
            <p className="tnum text-label">我的坐标，精度 {accuracyLabel(lastFix, '未知')}</p>
            <p className="tnum text-title font-semibold">{formatCoordinates(lastFix)}</p>
            {nearby && <p className="text-body">{nearby.zh}</p>}
          </>
        ) : (
          !gpsError && !locating && <p className="text-body">还没有坐标。</p>
        )}
      </div>
      {/* Outside the live region, or a screen reader would read it out every minute. */}
      {lastFix && <p className="tnum text-label font-semibold">{fixAge(lastFix, Date.now()).zh}</p>}
      <p className="mt-1 text-body font-semibold">请报眼前雪道标牌名字和柱子上的数字。</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={onRequestGps} disabled={locating} aria-busy={locating} className={button}>
          <LocateIcon size={20} className="flex-none" />
          {locating ? '正在获取坐标…' : lastFix ? '走动过，重新定位' : '获取我的坐标'}
        </button>
        {lastFix && (
          <button type="button" onClick={() => void copyLocation(lastFix)} className={button}>
            <ShareIcon size={20} className="flex-none" />
            复制位置发微信
          </button>
        )}
      </div>
      <p role="status" className="text-label">
        {receipt && <span className="mt-2 block">{receipt.ok ? '已复制，去微信里粘贴。' : '没能自动复制。长按下面这段，手动复制。'}</span>}
      </p>
      {receipt && !receipt.ok && (
        <textarea
          readOnly
          rows={3}
          value={receipt.text}
          aria-label="我的位置"
          onFocus={(event) => event.currentTarget.select()}
          className="mt-1 w-full rounded-paper border border-line-strong bg-surface p-3 text-body"
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Folded guides                                                       */
/* ------------------------------------------------------------------ */

function Fold({
  title,
  Icon,
  children,
}: {
  title: string;
  Icon: typeof LayersIcon;
  children: ReactNode;
}) {
  return (
    <details className="group border-b border-line-strong">
      <summary className="press flex min-h-14 cursor-pointer list-none items-center gap-3 py-2 active:bg-sunken [&::-webkit-details-marker]:hidden">
        <Icon size={24} className="flex-none" />
        <span className="min-w-0 flex-1 text-body font-semibold">{title}</span>
        <ChevronIcon size={20} className="flex-none group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-4 pt-1 pb-5 text-body">{children}</div>
    </details>
  );
}

function SubTitle({ children }: { children: ReactNode }) {
  return <h4 className="text-body font-semibold">{children}</h4>;
}

function Notes({ children }: { children: ReactNode }) {
  return <ul className="m-0 flex list-disc flex-col gap-2 pl-5">{children}</ul>;
}

/* ---------- 1. Signs ---------- */

function PisteSigns() {
  return (
    <>
      <figure className="m-0">
        <MarkerNumbersFigure />
        <figcaption className="mt-2">
          圆牌上的数字越往下越小，到 1 就快到底了。求助时报「雪道名 + 数字」。
        </figcaption>
      </figure>

      <figure className="m-0">
        <EdgePolesFigure />
        <figcaption className="mt-2">
          起雾时看边杆：面朝山下，橙色段更长的那根通常在雪道右侧。现场不一样时，听工作人员的。
        </figcaption>
      </figure>

      <div>
        <SubTitle>四种颜色</SubTitle>
        <ul className="m-0 mt-2 grid list-none grid-cols-2 gap-x-3 gap-y-3 p-0">
          {GRADES.map(({ grade, fr, zh }) => (
            <li key={grade} className="flex items-center gap-2">
              <PisteBadge grade={grade} size={26} decorative className="flex-none" />
              <span className="min-w-0">
                <span lang="fr" className="block font-semibold">
                  {fr}
                </span>
                <span className="block text-label">{zh}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 flex items-start gap-2">
          <PisteBadge grade="natur" size={26} decorative className="flex-none" />
          <span className="min-w-0">
            <strong lang="fr" className="font-semibold">
              Natur&apos;
            </strong>{' '}
            是不压雪的道，雪面随天气变，可能有雪包和硬雪。第一次来别进。
          </span>
        </p>
        <p className="mt-3 text-label">
          小图标的形状是这张地图自己加的。山上只认颜色、名字和数字。
        </p>
      </div>

      <p>
        Arc 1600 一带绿道很少，初学后主要走蓝道。还不会刹车和转弯，先跟教练在练习区学。
      </p>
      <p className="text-micro text-granite">
        颜色体系参照 <span className="whitespace-nowrap">AFNOR NF S52-102</span>。图为示意。
      </p>
    </>
  );
}

const SVG_LABEL = { fontSize: 15, fill: 'var(--color-ink)' } as const;

/** x along the slope line y = 60 + 0.28125x. */
const MARKERS = [
  { n: 12, x: 50, ground: 74 },
  { n: 6, x: 150, ground: 102 },
  { n: 1, x: 250, ground: 130 },
];

function MarkerNumbersFigure() {
  return (
    <svg
      viewBox="0 0 320 188"
      className="block h-auto w-full"
      role="img"
      aria-label="一条下坡的蓝道，三根标杆从上到下写着 12、6、1"
    >
      <path d="M0 60L320 150V188H0Z" fill="var(--color-sunken)" />
      <path d="M0 60L320 150" fill="none" stroke="var(--color-ink)" strokeWidth={1.75} />
      {MARKERS.map(({ n, x, ground }) => (
        <g key={n}>
          <path d={`M${x} ${ground}V${ground - 24}`} stroke="var(--color-ink)" strokeWidth={4} />
          <circle
            cx={x}
            cy={ground - 40}
            r={19}
            fill="var(--color-piste-blue)"
            stroke="var(--color-piste-casing)"
            strokeWidth={2.5}
          />
          <text
            x={x}
            y={ground - 34}
            textAnchor="middle"
            fontSize={18}
            fontWeight={700}
            fill="var(--color-white)"
          >
            {n}
          </text>
        </g>
      ))}
      <g fill="none" stroke="var(--color-ink)" strokeWidth={1.75}>
        <path d="M60 95L215 138.6" strokeDasharray="6 4" />
        <path d="M206.5 129.5L217 139.2L203 142" />
      </g>
      <text x={14} y={150} {...SVG_LABEL}>
        往下滑，数字变小
      </text>
      <text x={250} y={174} textAnchor="middle" {...SVG_LABEL}>
        1：快到底了
      </text>
    </svg>
  );
}

/** There is no orange token, so the orange part is hatched and named instead. */
function EdgePolesFigure() {
  const hatch = `hatch${useId().replace(/\W/g, '')}`;
  return (
    <svg
      viewBox="0 0 320 172"
      className="block h-auto w-full"
      role="img"
      aria-label="面朝山下看：左侧边杆顶端的橙色段短，右侧边杆顶端的橙色段长"
    >
      <defs>
        <pattern
          id={hatch}
          width={5}
          height={5}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width={5} height={5} fill="var(--color-surface)" />
          <rect width={1.75} height={5} fill="var(--color-ink)" />
        </pattern>
      </defs>

      <path d="M80 140L132 30H188L240 140Z" fill="var(--color-sunken)" />
      <path d="M80 140L132 30M240 140L188 30" stroke="var(--color-line-strong)" strokeWidth={1.5} />

      <g fill="none" stroke="var(--color-ink)" strokeWidth={1.75}>
        <path d="M160 92V44M153 52L160 43L167 52" />
      </g>
      <text x={160} y={114} textAnchor="middle" {...SVG_LABEL}>
        下滑方向
      </text>

      {[
        { x: 54, band: 14, label: '左侧：橙色短' },
        { x: 266, band: 48, label: '右侧：橙色长' },
      ].map(({ x, band, label }) => (
        <g key={x}>
          <rect x={x - 6} y={24} width={12} height={116} fill="var(--color-ink)" />
          <rect
            x={x - 6}
            y={24}
            width={12}
            height={band}
            fill={`url(#${hatch})`}
            stroke="var(--color-ink)"
            strokeWidth={1.5}
          />
          <text x={x} y={162} textAnchor="middle" {...SVG_LABEL}>
            {label}
          </text>
        </g>
      ))}
    </svg>
  );
}

/* ---------- 2. Summit ---------- */

function SummitChecklist({
  onAskDownload,
  onOpenSummitRoute,
}: {
  onAskDownload: () => void;
  onOpenSummitRoute: () => void;
}) {
  return (
    <>
      <p className="tnum">
        不滑黑道也能上去看。从 Arc 2000 坐两段缆车上去，再坐同样两段下来。峰顶 3 226
        m，缆车上站约 3 190 m，最后一小段要走。
      </p>

      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        <Step n={1}>
          坐 <strong className="font-semibold">Varet</strong> 吊厢上去。
        </Step>
        <Step n={2}>
          <span className="tnum">在约 2 730 m 的 Varet 上站</span>
          脱板、抱板，在站内步行换乘。
        </Step>
        <Step n={3}>
          坐 <strong className="font-semibold">Aiguille Rouge</strong> 大缆车到上站。
        </Step>
        <Step n={4}>原路坐两段缆车下来。</Step>
      </ol>

      <div className="flex items-start gap-3 rounded-paper border-2 border-ink bg-surface p-3">
        <WarningTriangleIcon size={26} className="flex-none" />
        <p className="min-w-0 font-semibold">
          换乘时别跟着人群滑出站外。外面有红道、黑道和未压雪的坡。
        </p>
      </div>

      <div>
        <SubTitle>上去之前确认三件事</SubTitle>
        <div className="mt-2">
          <Notes>
            <li>
              <strong className="font-semibold">最后一趟几点下来。</strong>
              <span className="tnum">
                冬季上行末班参考：Aiguille Rouge 约 15:35，Varet 约 16:05。
              </span>
              下行末班我们没有核实，一定要问工作人员。
            </li>
            <li>
              <strong className="font-semibold">今天开不开。</strong>
              风大时常停运，看现场屏幕。
            </li>
            <li>
              <strong className="font-semibold">雪票包不包括。</strong>
              问清楚你的票能不能坐这两段，上下都要算。
            </li>
          </Notes>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={onOpenSummitRoute}
          className="press flex min-h-14 w-full items-center gap-3 rounded-paper bg-ink px-4 py-2 text-left text-body font-semibold text-white"
        >
          <RouteIcon size={24} className="flex-none" />
          <span className="min-w-0 flex-1">查看登顶路线</span>
          <ChevronRightIcon size={18} className="flex-none" />
        </button>
        <ShowCardButton onClick={onAskDownload}>
          <span className="flex items-center gap-3">
            <CableCarIcon size={24} className="flex-none" />
            用法语问：能坐缆车下来吗
          </span>
        </ShowCardButton>
      </div>
    </>
  );
}

/* ---------- 3. UCPA and the week ---------- */

function UcpaWeek() {
  return (
    <>
      <div>
        <SubTitle>地址</SubTitle>
        <p lang="fr" className="tnum mt-1">
          57 route des Écureuils, Arc 1600
        </p>
        <p className="mt-1">最近的三部缆车：Mont-Blanc、Cachette、Combettes。</p>
      </div>

      <div>
        <SubTitle>午饭怎么吃</SubTitle>
        <div className="mt-1">
          <Notes>
            <li>早餐时打包野餐：适合晴天、要去 1950、2000 或 Peisey 的人。</li>
            <li>滑回 UCPA 吃热的：适合头两天、坏天气，或下午有课。</li>
          </Notes>
        </div>
        <p className="mt-2 text-label">供餐时间和要不要提前说，问前台。</p>
      </div>

      <div>
        <SubTitle>
          免费班车 <span lang="fr">Navette</span>
        </SubTitle>
        <p className="tnum mt-1">
          都从 <span lang="fr">Arc 1600 Gare Routière</span> 出发，约 07:00 到 21:30
          或更晚，20–30 分钟一班。以站牌为准。
        </p>
        <div className="tnum mt-2">
          <Notes>
            <li>1600 ↔ 1800</li>
            <li>1600 ↔ 1950 ↔ 2000</li>
          </Notes>
        </div>
        <p className="tnum mt-2">
          下车后走回 UCPA 约 420 m，要爬升约 105 m。抱着雪板，留 17 分钟左右。
        </p>
        <p className="mt-2 flex items-start gap-2 font-semibold">
          <WarningTriangleIcon size={24} className="flex-none" />
          <span className="min-w-0">
            Villaroger 和 Peisey-Vallandry 没有到 1600 的免费直达班车。
          </span>
        </p>
      </div>

      <div>
        <SubTitle>一周营期节奏</SubTitle>
        <dl className="m-0 mt-1">
          {WEEK.map(({ day, plan }) => (
            <div key={day} className="flex gap-3 border-b border-line py-2 last:border-b-0">
              <dt className="w-22 flex-none font-semibold">{day}</dt>
              <dd className="m-0 min-w-0 flex-1">{plan}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-1 text-label">只是个参考。课程和抵离时间以 UCPA 通知为准。</p>
      </div>

      <div>
        <SubTitle>救援保险</SubTitle>
        <p className="mt-1">
          法国雪道救援通常收费。出发前确认 UCPA 套餐或雪票是否含救援保险，例如{' '}
          <span lang="fr">Carré Neige</span>。真受伤了，先打电话，别为费用犹豫。
        </p>
      </div>
    </>
  );
}

/* ---------- 4. Offline, data, limits ---------- */

function AboutData({ time }: { time: string }) {
  return (
    <>
      <p>
        山上现在 <strong className="tnum text-display font-semibold">{time}</strong>
        <span className="block text-label">法国时间。求助页不用演示时间。</span>
      </p>

      <div>
        <SubTitle>没有网络时</SubTitle>
        <div className="mt-1">
          <Notes>
            <li>有网时完整打开过一次，之后断网也能看地图、算路线。打电话仍然需要手机信号。</li>
            <li>
              在 iPhone 微信里直接打开，离线内容留不住。请用 Safari
              打开，再添加到主屏幕，趁有网从图标打开一次。
            </li>
            <li>约好汇合后截一张图。没网、没电前，截图最可靠。</li>
          </Notes>
        </div>
      </div>

      <div className="flex items-start gap-3 rounded-paper border-2 border-ink bg-surface p-3">
        <WarningTriangleIcon size={26} className="flex-none" />
        <p className="min-w-0 font-semibold">
          这里不知道缆车今天开没开、有没有因风停运，也不判断雪崩风险。以山上的官方指示牌、工作人员和{' '}
          <span lang="fr">Paradiski Yuge</span> 为准。
        </p>
      </div>

      <div>
        <SubTitle>数据从哪里来</SubTitle>
        <div className="tnum mt-1">
          <Notes>
            <li>雪道和缆车：© OpenStreetMap contributors，ODbL。</li>
            <li>
              高度：约 27 m 的 Terrarium 高程数据，算路时用约 63 m
              的网格。窄的陡坎和路堤看不出来。
            </li>
            <li>缆车末班：lesarcs.com 的冬季常规时间，仅供参考。</li>
          </Notes>
        </div>
      </div>

      <p className="text-micro text-granite">非官方作品，与 UCPA、Les Arcs 无隶属关系。</p>
    </>
  );
}
