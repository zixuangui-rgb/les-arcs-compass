/**
 * One question: where are you (or where to)? Three ways to answer, all offline except the GPS fix itself:
 * the sign in front of you, a position fix, or one of the nine audited hubs.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { HOME_HUB, findNearestLocation } from '@/engine/router';
import type {
  GpsCandidate,
  GpsMatchResult,
  HubPoint,
  LiftType,
  PisteGrade,
  SkiDisplay,
  SkiEdge,
  SkiGraph,
  SkiNode,
} from '@/engine/types';
import {
  CheckIcon,
  CloseIcon,
  LiftTypeIcon,
  LocateIcon,
  MeetupIcon,
  PeakMarkIcon,
  PISTE_LABEL,
  PisteBadge,
  UcpaChaletIcon,
  WarningTriangleIcon,
} from '@/components/icons/AlpineIcons';

/** `id` is a hub id or a graph node id; the router accepts both. */
export interface PlacePick {
  id: string;
  label: string;
}

/* ------------------------------------------------------------------ */
/* Shared wording                                                      */
/* ------------------------------------------------------------------ */

/** Rounded to 10 m, like the desk panel: the DEM is not more precise than that. */
export function formatEle(ele: number): string {
  return `${String(Math.round(ele / 10) * 10).replace(/\B(?=(\d{3})+$)/g, '\u00a0')}\u00a0m`;
}

/** The French word is the one printed on the station. */
export const LIFT_WORD: Record<LiftType, { zh: string; fr: string | null }> = {
  gondola: { zh: '厢式缆车', fr: 'Télécabine' },
  cable_car: { zh: '大型缆车', fr: 'Téléphérique' },
  chair_lift: { zh: '吊椅', fr: 'Télésiège' },
  mixed_lift: { zh: '混合缆车', fr: 'Télémix' },
  funicular: { zh: '缆索铁路', fr: 'Funiculaire' },
  drag_lift: { zh: '拖牵', fr: 'Téléski' },
  magic_carpet: { zh: '魔毯', fr: 'Tapis' },
  unknown: { zh: '类型不明的缆车', fr: null },
};

/* ------------------------------------------------------------------ */
/* Sign index                                                          */
/* ------------------------------------------------------------------ */

/** "Vallée de l'Arc" and "vallee de l arc" become the same string. */
export function foldName(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function metresBetween(a: SkiNode, b: SkiNode): number {
  const perDegree = 111_195;
  return Math.hypot((a.lat - b.lat) * perDegree, (a.lon - b.lon) * perDegree * Math.cos((a.lat * Math.PI) / 180));
}

/** OSM cuts one run into many pieces; pieces this close carry the same sign. */
const SAME_RUN_M = 300;

/**
 * Splits pieces that share a name and a grade into separate runs. Needed because names repeat:
 * there is a Belvédère above 1600 and another one above 1800.
 */
export function clusterRuns(edges: readonly SkiEdge[], nodes: ReadonlyMap<string, SkiNode>): SkiEdge[][] {
  const near = (a: SkiEdge, b: SkiEdge) =>
    [a.from, a.to].some((p) =>
      [b.from, b.to].some((q) => {
        if (p === q) return true;
        const [m, n] = [nodes.get(p), nodes.get(q)];
        return m !== undefined && n !== undefined && metresBetween(m, n) <= SAME_RUN_M;
      }),
    );
  const left = [...edges];
  const runs: SkiEdge[][] = [];
  while (left.length > 0) {
    const run = [left.pop()!];
    for (let i = 0; i < run.length; i++) {
      for (let k = left.length - 1; k >= 0; k--) {
        if (near(run[i]!, left[k]!)) run.push(...left.splice(k, 1));
      }
    }
    runs.push(run);
  }
  return runs;
}

interface SignStop {
  id: string;
  /** 上站, 下端, ... */
  word: string;
  ele: number;
}

interface SignEntry {
  key: string;
  name: string;
  folded: string;
  what: { kind: 'lift'; liftType: LiftType } | { kind: 'piste'; grade: PisteGrade } | { kind: 'hub' };
  /** Nearest hub, to tell namesakes apart. */
  near: string | null;
  stops: SignStop[];
}

/** Top, bottom and, on a long run, one real junction in between. */
function stopsOf(run: SkiEdge[], nodes: ReadonlyMap<string, SkiNode>): SignStop[] {
  const all = [...new Set(run.flatMap((e) => [e.from, e.to]))]
    .map((id) => nodes.get(id))
    .filter((n) => n !== undefined)
    .sort((a, b) => b.ele - a.ele);
  const top = all[0];
  const bottom = all[all.length - 1];
  if (!top || !bottom) return [];
  const half = (top.ele + bottom.ele) / 2;
  const middle = all.reduce((best, n) => (Math.abs(n.ele - half) < Math.abs(best.ele - half) ? n : best), top);
  const stops: SignStop[] = [{ id: top.id, word: '上端', ele: top.ele }];
  if (top.ele - middle.ele >= 60 && middle.ele - bottom.ele >= 60) stops.push({ id: middle.id, word: '中段', ele: middle.ele });
  if (bottom.id !== top.id) stops.push({ id: bottom.id, word: '下端', ele: bottom.ele });
  return stops;
}

const signCache = new WeakMap<SkiGraph, SignEntry[]>();

function signsOf(graph: SkiGraph): SignEntry[] {
  const hit = signCache.get(graph);
  if (hit) return hit;

  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const nearestHub = (id: string | undefined): string | null => {
    const here = id === undefined ? undefined : nodes.get(id);
    if (!here) return null;
    let best: { name: string; m: number } | null = null;
    for (const h of graph.hubs) {
      const at = nodes.get(h.nodeId);
      if (!at) continue;
      const m = metresBetween(here, at);
      if (best === null || m < best.m) best = { name: h.shortName, m };
    }
    return best?.name ?? null;
  };

  const signs: SignEntry[] = graph.hubs.map((h) => ({
    key: h.id,
    name: h.shortName,
    folded: foldName(`${h.shortName} ${h.name}`),
    what: { kind: 'hub' },
    near: null,
    stops: [{ id: h.id, word: '就是这里', ele: h.ele }],
  }));

  const runs = new Map<string, SkiEdge[]>();
  for (const e of graph.edges) {
    if (e.name === null) continue;
    if (e.kind === 'lift' && !e.isDownload) {
      signs.push({
        key: e.id,
        name: e.name,
        folded: foldName(e.name),
        what: { kind: 'lift', liftType: e.liftType ?? 'unknown' },
        near: nearestHub(e.from),
        stops: [
          { id: e.from, word: '下站', ele: nodes.get(e.from)?.ele ?? 0 },
          { id: e.to, word: '上站', ele: nodes.get(e.to)?.ele ?? 0 },
        ],
      });
    } else if (e.kind === 'piste') {
      const key = `${e.name}|${e.grade}`;
      const list = runs.get(key);
      if (list) list.push(e);
      else runs.set(key, [e]);
    }
  }
  for (const [key, edges] of runs) {
    for (const [i, run] of clusterRuns(edges, nodes).entries()) {
      const first = run[0]!;
      const stops = stopsOf(run, nodes);
      signs.push({
        key: `${key}|${i}`,
        name: first.name!,
        folded: foldName(first.name!),
        what: { kind: 'piste', grade: first.grade ?? 'unknown' },
        near: nearestHub(stops[stops.length - 1]?.id),
        stops,
      });
    }
  }
  signCache.set(graph, signs);
  return signs;
}

/** Lower is better, null = no match. Spaces and apostrophes never decide: "larc" finds "l'Arc". */
function matchRank(folded: string, query: string): number | null {
  if (folded.startsWith(query)) return 0;
  if (folded.includes(` ${query}`)) return 1;
  return folded.replaceAll(' ', '').includes(query.replaceAll(' ', '')) ? 2 : null;
}

const KIND_ORDER = { hub: 0, lift: 1, piste: 2 } as const;
const MAX_RESULTS = 12;

function searchSigns(graph: SkiGraph, query: string): SignEntry[] {
  return signsOf(graph)
    .map((sign) => ({ sign, rank: matchRank(sign.folded, query) }))
    .filter((x): x is { sign: SignEntry; rank: number } => x.rank !== null)
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        KIND_ORDER[a.sign.what.kind] - KIND_ORDER[b.sign.what.kind] ||
        a.sign.name.localeCompare(b.sign.name, 'fr'),
    )
    .map((x) => x.sign);
}

/* ------------------------------------------------------------------ */
/* Hub sectors                                                         */
/* ------------------------------------------------------------------ */

const SECTORS: { title: string; holds: (h: HubPoint) => boolean }[] = [
  { title: '1600 这一侧', holds: (h) => h.side === 'front' && h.roadAccess },
  { title: '山脊另一侧', holds: (h) => h.side === 'back' && h.roadAccess },
  { title: '高处，没有公路', holds: (h) => !h.roadAccess },
  { title: '两头的山谷，没有到 1600 的免费班车', holds: (h) => (h.side === 'peisey' || h.side === 'villaroger') && h.roadAccess },
];

/** The summit hub sits at the lift station, a little below the surveyed top. */
const hubEle = (h: HubPoint) => (h.id === 'aiguille-rouge-summit' ? '峰顶 3\u00a0226\u00a0m' : `约 ${formatEle(h.ele)}`);

/* ------------------------------------------------------------------ */
/* Picker                                                              */
/* ------------------------------------------------------------------ */

type GpsState =
  | { phase: 'idle' | 'locating' }
  | { phase: 'failed'; message: string }
  | { phase: 'done'; match: GpsMatchResult; accuracyM: number };

const GPS_ERROR: Record<number, string> = {
  1: '没有定位权限。没关系，照着眼前的路牌输三个字母就行。',
  2: '手机现在拿不到位置。照着眼前的路牌输三个字母吧。',
  3: '等了 15 秒还没定到位。照着眼前的路牌输三个字母更快。',
};

export interface LocationPickerProps {
  graph: SkiGraph;
  display: SkiDisplay;
  /** Position fixes only make sense for the origin. */
  purpose: 'origin' | 'destination';
  /** Currently chosen place. */
  value: PlacePick | null;
  onPick: (place: PlacePick) => void;
  onClose: () => void;
}

/** Replaces the panel content while open, so the sheet header and 回 UCPA stay reachable. */
export function LocationPicker({ graph, display, purpose, value, onPick, onClose }: LocationPickerProps) {
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const query = foldName(text);

  // Not the search field: a keyboard popping up would cover the hubs.
  useEffect(() => {
    rootRef.current?.scrollIntoView({ block: 'start' });
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  const home = graph.hubs.find((h) => h.id === HOME_HUB);

  return (
    <div
      ref={rootRef}
      role="group"
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault(); // Handled here: the tab sheet stays open.
        onClose();
      }}
      className="outline-none"
    >
      <div className="-mt-2 -mr-3 flex items-center justify-between">
        <h3 id={`${id}-title`} className="text-title font-semibold">
          {purpose === 'origin' ? '你在哪儿？' : '想去哪儿？'}
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="不改了，返回"
          className="press grid size-12 place-items-center rounded-paper active:bg-sunken"
        >
          <CloseIcon size={22} />
        </button>
      </div>

      <label htmlFor={`${id}-search`} className="block text-body font-semibold">
        看路牌搜位置
      </label>
      <p id={`${id}-search-hint`} className="text-label text-granite">
        输缆车或雪道牌子上的三个字母，重音不用管。
      </p>
      <div className="relative mt-2">
        <input
          id={`${id}-search`}
          type="text"
          inputMode="search"
          enterKeyHint="search"
          lang="fr"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="com, val, cach"
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-describedby={`${id}-search-hint`}
          className="h-14 w-full rounded-paper border border-line-strong bg-surface pl-3 pr-14 text-body font-semibold text-ink placeholder:font-normal placeholder:text-granite"
        />
        {text !== '' && (
          <button
            type="button"
            onClick={() => setText('')}
            aria-label="清空"
            className="press absolute top-1 right-1 grid size-12 place-items-center rounded-paper active:bg-sunken"
          >
            <CloseIcon size={18} />
          </button>
        )}
      </div>

      {query !== '' ? (
        <SignResults graph={graph} query={query} purpose={purpose} onPick={onPick} />
      ) : (
        <>
          {purpose === 'origin' && <GpsSection graph={graph} display={display} onPick={onPick} />}

          {home && (
            <div className="mt-5">
              <HubRow hub={home} selected={isAt(value, home)} onPick={onPick} home />
            </div>
          )}
          {SECTORS.map(({ title, holds }) => {
            const hubs = graph.hubs.filter((h) => h.id !== HOME_HUB && holds(h));
            if (hubs.length === 0) return null;
            return (
              <section key={title} className="mt-4">
                <h4 className="mb-2 text-label font-semibold text-granite">{title}</h4>
                <div className="flex flex-col gap-2">
                  {hubs.map((h) => (
                    <HubRow key={h.id} hub={h} selected={isAt(value, h)} onPick={onPick} />
                  ))}
                </div>
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}

const isAt = (place: PlacePick | null, h: HubPoint) => place?.id === h.id || place?.id === h.nodeId;

function HubRow({
  hub,
  selected,
  onPick,
  home = false,
}: {
  hub: HubPoint;
  selected: boolean;
  onPick: (place: PlacePick) => void;
  home?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onPick({ id: hub.id, label: hub.shortName })}
      className="press flex min-h-14 w-full items-center gap-3 rounded-paper border border-line-strong bg-surface px-3 py-2 text-left active:bg-sunken aria-pressed:border-pine aria-pressed:bg-pine-wash aria-pressed:ring-1 aria-pressed:ring-pine"
    >
      {home ? (
        <UcpaChaletIcon size={26} className="flex-none text-pine" />
      ) : hub.roadAccess ? (
        <MeetupIcon size={24} className="flex-none text-granite" />
      ) : (
        <PeakMarkIcon size={24} className="flex-none text-granite" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-body font-semibold">{hub.shortName}</span>
        {home && <span className="block text-label text-granite">我们住的地方</span>}
      </span>
      <span className="tnum flex-none text-label">{hubEle(hub)}</span>
      <CheckIcon size={20} className={`flex-none text-pine ${selected ? '' : 'invisible'}`} />
    </button>
  );
}

/* ---------- Search results ---------- */

function SignResults({
  graph,
  query,
  purpose,
  onPick,
}: {
  graph: SkiGraph;
  query: string;
  purpose: 'origin' | 'destination';
  onPick: (place: PlacePick) => void;
}) {
  const hits = useMemo(() => searchSigns(graph, query), [graph, query]);
  const shown = hits.slice(0, MAX_RESULTS);

  if (shown.length === 0) {
    return (
      <p role="status" className="mt-4 text-body">
        离线图里没查到这个名字。少输一两个字母，或者看看旁边另一块牌子。
      </p>
    );
  }

  return (
    <div className="mt-4">
      <p role="status" className="tnum text-label text-granite">
        {hits.length > MAX_RESULTS ? `找到 ${hits.length} 个，先列前 ${MAX_RESULTS} 个。多输一个字母会更准。` : `找到 ${hits.length} 个`}
      </p>
      {purpose === 'origin' && shown.some((s) => s.what.kind === 'piste') && (
        <p className="mt-1 text-label">在雪道中间，就选你下方最近的那个点。</p>
      )}
      <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
        {shown.map((sign) => (
          <li key={sign.key} className="paper-card p-3">
            <div className="flex items-start gap-3">
              <SignIcon sign={sign} />
              <div className="min-w-0 flex-1">
                <p lang="fr" className="text-body font-semibold">
                  {sign.name}
                </p>
                <p className="text-label text-granite">
                  <SignKind sign={sign} />
                  {sign.near && ` · 靠 ${sign.near} 这边`}
                </p>
              </div>
            </div>
            <div className="mt-2 flex gap-2">
              {sign.stops.map((stop) => (
                <button
                  key={stop.id}
                  type="button"
                  aria-label={`${sign.name} ${stop.word}，约 ${formatEle(stop.ele)}`}
                  onClick={() => onPick({ id: stop.id, label: sign.what.kind === 'hub' ? sign.name : `${sign.name} ${stop.word}` })}
                  className="press flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center rounded-paper border border-line-strong active:bg-sunken"
                >
                  <span className="text-label font-semibold">{stop.word}</span>
                  <span className="tnum text-micro text-granite">约 {formatEle(stop.ele)}</span>
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SignIcon({ sign }: { sign: SignEntry }): ReactNode {
  switch (sign.what.kind) {
    case 'lift':
      return <LiftTypeIcon liftType={sign.what.liftType} size={24} className="mt-0.5 flex-none" />;
    case 'piste':
      return <PisteBadge grade={sign.what.grade} size={24} decorative className="mt-0.5 flex-none" />;
    case 'hub':
      return <MeetupIcon size={24} className="mt-0.5 flex-none" />;
  }
}

function SignKind({ sign }: { sign: SignEntry }): ReactNode {
  if (sign.what.kind === 'hub') return '地点';
  if (sign.what.kind === 'piste') return PISTE_LABEL[sign.what.grade];
  const { zh, fr } = LIFT_WORD[sign.what.liftType];
  return (
    <>
      {zh}
      {fr && <span lang="fr"> {fr}</span>}
    </>
  );
}

/* ---------- GPS ---------- */

function GpsSection({
  graph,
  display,
  onPick,
}: {
  graph: SkiGraph;
  display: SkiDisplay;
  onPick: (place: PlacePick) => void;
}) {
  const [gps, setGps] = useState<GpsState>({ phase: 'idle' });
  /** Late answers to an abandoned request must not land. */
  const ticket = useRef(0);
  useEffect(
    () => () => {
      ticket.current += 1;
    },
    [],
  );

  const locate = () => {
    if (!('geolocation' in navigator)) {
      setGps({ phase: 'failed', message: '这台手机不提供定位。照着眼前的路牌输三个字母吧。' });
      return;
    }
    const mine = ++ticket.current;
    setGps({ phase: 'locating' });
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (mine !== ticket.current) return;
        setGps({
          phase: 'done',
          match: findNearestLocation(graph, display, coords.latitude, coords.longitude, coords.accuracy),
          accuracyM: coords.accuracy,
        });
      },
      (error) => {
        if (mine !== ticket.current) return;
        setGps({ phase: 'failed', message: GPS_ERROR[error.code] ?? GPS_ERROR[2]! });
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 10_000 },
    );
  };

  return (
    <section className="mt-4">
      <button
        type="button"
        onClick={locate}
        disabled={gps.phase === 'locating'}
        className="press flex min-h-14 w-full items-center gap-3 rounded-paper border border-line-strong bg-surface px-3 py-2 text-left active:bg-sunken"
      >
        <LocateIcon size={24} className="flex-none" />
        <span className="min-w-0 flex-1">
          <span className="block text-body font-semibold">
            {gps.phase === 'locating' ? '正在定位' : gps.phase === 'idle' ? '用手机定位' : '再定位一次'}
          </span>
          <span className="block text-label text-granite">只在这部手机上用，不上传。</span>
        </span>
      </button>

      <div aria-live="polite">
        {gps.phase === 'failed' && <p className="mt-2 text-label">{gps.message}</p>}
        {gps.phase === 'done' && <GpsAnswer graph={graph} match={gps.match} accuracyM={gps.accuracyM} onPick={onPick} />}
      </div>
    </section>
  );
}

function GpsAnswer({
  graph,
  match,
  accuracyM,
  onPick,
}: {
  graph: SkiGraph;
  match: GpsMatchResult;
  accuracyM: number;
  onPick: (place: PlacePick) => void;
}) {
  const ambiguous = match.status === 'ambiguous';
  return (
    <div className="mt-3">
      {ambiguous && (
        <p className="flex items-center gap-2 text-body font-semibold">
          <WarningTriangleIcon size={20} className="flex-none" />
          你更靠近哪一个？
        </p>
      )}
      <p className={ambiguous ? 'mt-1 text-label' : 'text-body font-semibold'}>{match.message}</p>
      <p className="tnum mt-1 text-label text-granite">
        手机给的误差约 {Math.round(accuracyM)} m。
        {match.candidates.length > 0 && (ambiguous ? '以眼前牌子上的名字为准。' : '和眼前的牌子对得上，就点它。')}
      </p>
      {match.candidates.length > 0 && (
        <div className="mt-2 flex flex-col gap-2">
          {match.candidates.map((c) => (
            <CandidateChip key={`${c.kind}/${c.id}/${c.nodeId}`} graph={graph} candidate={c} onPick={onPick} />
          ))}
        </div>
      )}
    </div>
  );
}

function CandidateChip({
  graph,
  candidate: c,
  onPick,
}: {
  graph: SkiGraph;
  candidate: GpsCandidate;
  onPick: (place: PlacePick) => void;
}) {
  const grade = c.grade ?? 'unknown';
  const name = c.name ?? (c.kind === 'piste' ? `没名字的${PISTE_LABEL[grade]}` : '没名字的缆车');
  const detail =
    c.kind === 'piste'
      ? `${PISTE_LABEL[grade]} · 从你下方的岔口开始算`
      : c.onCable
        ? '正坐在上面 · 从上站开始算'
        : c.kind === 'lift'
          ? '缆车站'
          : '地点';
  const label = c.kind === 'piste' ? `${name} 下方岔口` : c.onCable ? `${name} 上站` : name;
  return (
    <button
      type="button"
      onClick={() => onPick({ id: c.kind === 'hub' ? c.id : c.nodeId, label })}
      className="press flex min-h-14 w-full items-center gap-3 rounded-paper border border-line-strong bg-surface px-3 py-2 text-left active:bg-sunken"
    >
      {c.kind === 'piste' ? (
        <PisteBadge grade={grade} size={24} decorative className="flex-none" />
      ) : c.kind === 'lift' ? (
        <LiftTypeIcon liftType={graph.edges.find((e) => e.id === c.id)?.liftType ?? 'unknown'} size={24} className="flex-none" />
      ) : (
        <MeetupIcon size={24} className="flex-none" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-body font-semibold">{name}</span>
        <span className="block text-label text-granite">{detail}</span>
      </span>
      <span className="tnum flex-none text-label">约 {c.distanceM} m</span>
    </button>
  );
}
