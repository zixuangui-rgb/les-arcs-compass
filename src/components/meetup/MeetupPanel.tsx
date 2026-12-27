import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { groupClosedEdges } from '@/engine/closures';
import { computeMeetupPlans, HOME_HUB, planningClose, toClock } from '@/engine/router';
import type {
  DecodeResult,
  Equipment,
  MeetupPlan,
  ReturnPlan,
  RouteOptions,
  RouteResult,
  RouteStep,
  SkiEdge,
  SkiGraph,
} from '@/engine/types';
import {
  CheckIcon,
  ChevronIcon,
  ChevronRightIcon,
  LiftTypeIcon,
  MeetupIcon,
  NavetteBusIcon,
  PisteBadge,
  ShareIcon,
  SkiIcon,
  SnowboardIcon,
  UcpaChaletIcon,
  WalkIcon,
  WarningTriangleIcon,
} from '@/components/icons/AlpineIcons';
import { CEILING_LABEL, EQUIPMENT_LABEL } from '@/components/shell/ProfileSheet';
import type { SkiProfile, SkillCeiling } from '@/components/shell/ProfileSheet';
import { ClosedPills } from '@/components/route/RoutePanel';
import {
  buildMeetupCard,
  describeLeave,
  formatEle,
  MeetupCardModal,
  parisToday,
} from './MeetupCardModal';
import type { MeetupCard } from './MeetupCardModal';

/* ------------------------------------------------------------------ */
/* Contract                                                            */
/* ------------------------------------------------------------------ */

/** What decodeMeetupPlan() returns when the link is fine. */
export type DecodedMeetupPlan = Extract<DecodeResult, { ok: true }>;

export interface MeetupPanelProps {
  graph: SkiGraph;
  /** Whoever holds the phone. Their squad skis like this until they say otherwise. */
  profile: SkiProfile;
  /** Minutes since midnight, Europe/Paris. */
  clockMinutes: number;
  /** clockMinutes is a demo time. Cards made from it say so. */
  simulated?: boolean;
  /** Where the phone is: hub or graph node, e.g. from GPS. People can still change it here. */
  startAId?: string;
  /** Pass it only when the host knows where both squads are. */
  startBId?: string;
  /** Lifts and runs someone saw closed today. */
  closedEdgeIds?: readonly string[];
  /** Edge id -> 'HH:mm' of the sighting. */
  closedAtByEdge?: Record<string, string>;
  /** Reopen from here. Without it the closures are only named. */
  onToggleClosedEdges?: (edgeIds: string[]) => void;
  /** From a friend's link. */
  incomingSharedPlan?: DecodedMeetupPlan | null;
  /** Read and understood: forget the link, or it greets them at every launch. */
  onDismissIncoming?: () => void;
  /** Show the place on the map. */
  onFocusHub?: (hubId: string) => void;
  /** Draw routeA and routeB. Called again when the clock changes the plan; null clears the map. */
  onSelectPlan: (plan: MeetupPlan | null) => void;
  /** `askOrigin`: find out where they are first, do not assume UCPA. */
  onNavigateToHub: (hubId: string, askOrigin?: boolean) => void;
  onReturnHome: () => void;
}

type SquadId = 'A' | 'B';

interface Squad {
  maxGrade: SkillCeiling;
  equipment: Equipment;
  avoidDragLifts: boolean;
}

interface Draft {
  /** The starting points handed in by the host when this draft was made. */
  seed: string;
  /** The profile the squads were filled in from. */
  profileKey: string;
  squadA: Squad;
  squadB: Squad;
  startAId: string;
  startBId: string;
  apart: boolean;
  dwellMinutes: number;
  selectedHubId: string | null;
  lastCard: MeetupCard | null;
}

/** The shell unmounts this panel whenever the sheet closes to show the map. */
let rememberedDraft: Draft | null = null;

const CEILINGS: SkillCeiling[] = ['blue', 'red', 'black'];

const GEAR: { value: Equipment; Icon: typeof SkiIcon }[] = [
  { value: 'ski', Icon: SkiIcon },
  { value: 'snowboard', Icon: SnowboardIcon },
];

const DWELLS = [
  { minutes: 15, label: '碰个头' },
  { minutes: 30, label: '吃野餐' },
  { minutes: 60, label: '吃午饭' },
];

/** From here on an empty list means it is late, not that the settings are odd. */
const LATE_FROM = 15 * 60;

/** Only what we know. Opening hours and indoor seats have not been checked anywhere. */
const FOOD_HINT: Record<string, string> = {
  'ucpa-1600': '可以回来吃热午餐，供餐时间问前台',
  'arc-2000-bowl': '地方开阔，适合带野餐。室内座位没核实',
  'col-de-la-chal': '山脊上风大，野餐看天气。室内座位没核实',
};
const foodHint = (plan: MeetupPlan) =>
  FOOD_HINT[plan.hub.id] ??
  (plan.hub.roadAccess ? '在村镇一侧，找室内吃饭更方便' : '室内座位没核实，带上野餐');

const squadLabel = ({ maxGrade, equipment, avoidDragLifts }: Squad) =>
  [CEILING_LABEL[maxGrade], EQUIPMENT_LABEL[equipment], ...(avoidDragLifts ? ['避拖牵'] : [])].join(' · ');

/* ---------- Who holds the phone ---------- */

/** A is the squad that skis everything. */
export const ownSquad = (profile: SkiProfile): SquadId => (profile.maxGrade === 'black' ? 'A' : 'B');

/** One squad is the person with the phone, exactly as in their profile. The other is a guess to correct. */
export function squadsFor(profile: SkiProfile): { squadA: Squad; squadB: Squad } {
  const { maxGrade, equipment, avoidDragLifts } = profile;
  const own: Squad = { maxGrade, equipment, avoidDragLifts };
  return ownSquad(profile) === 'A'
    ? { squadA: own, squadB: { maxGrade: 'blue', equipment: 'snowboard', avoidDragLifts: true } }
    : { squadA: { maxGrade: 'black', equipment: 'ski', avoidDragLifts: false }, squadB: own };
}

type Starts = Pick<Draft, 'startAId' | 'startBId' | 'apart'>;

/** The phone has moved. Its own squad moves with it; a squad set down somewhere else stays there. */
export function followPhone(prev: Starts, here: string, own: SquadId): Starts {
  if (!prev.apart) return { startAId: here, startBId: here, apart: false };
  return own === 'A' ? { ...prev, startAId: here } : { ...prev, startBId: here };
}

/* ------------------------------------------------------------------ */
/* Panel                                                               */
/* ------------------------------------------------------------------ */

export function MeetupPanel({
  graph,
  profile,
  clockMinutes,
  simulated = false,
  startAId = HOME_HUB,
  startBId,
  closedEdgeIds,
  closedAtByEdge,
  onToggleClosedEdges,
  incomingSharedPlan = null,
  onDismissIncoming,
  onFocusHub,
  onSelectPlan,
  onNavigateToHub,
  onReturnHome,
}: MeetupPanelProps) {
  const id = useId();
  const own = ownSquad(profile);
  const seed = `${startAId}|${startBId ?? ''}`;
  const profileKey = `${profile.maxGrade}|${profile.equipment}|${profile.avoidDragLifts}`;
  const placesAfter = (prev: Starts): Starts =>
    startBId === undefined ? followPhone(prev, startAId, own) : { startAId, startBId, apart: startBId !== startAId };
  const [draft, setDraft] = useState<Draft>(
    () =>
      rememberedDraft ?? {
        ...placesAfter({ startAId, startBId: startAId, apart: false }),
        ...squadsFor(profile),
        seed,
        profileKey,
        dwellMinutes: 15,
        selectedHubId: null,
        lastCard: null,
      },
  );
  // The host moved the starting point: follow it, keep how people ski. A new profile: the other way round.
  if (draft.seed !== seed) setDraft({ ...draft, ...placesAfter(draft), seed, selectedHubId: null });
  else if (draft.profileKey !== profileKey) setDraft({ ...draft, ...squadsFor(profile), profileKey, selectedHubId: null });
  useEffect(() => {
    rememberedDraft = draft;
  }, [draft]);
  const patch = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));

  const [editing, setEditing] = useState<SquadId | null>(null);
  const [openCard, setOpenCard] = useState<MeetupCard | null>(null);

  const { squadA, squadB, apart, dwellMinutes, selectedHubId, lastCard } = draft;
  const closedKey = closedEdgeIds?.join('|') ?? '';
  const plansWithout = (closed: readonly string[] | undefined) => {
    const optionsOf = (squad: Squad): RouteOptions => ({ ...squad, closedEdgeIds: closed });
    return computeMeetupPlans(
      graph,
      draft.startAId,
      optionsOf(squadA),
      optionsOf(squadB),
      clockMinutes,
      apart ? draft.startBId : draft.startAId,
      dwellMinutes,
    );
  };
  // closedKey stands in for closedEdgeIds, which may be a new array on every render.
  const planInputs = [graph, clockMinutes, draft.startAId, draft.startBId, apart, squadA, squadB, dwellMinutes, closedKey];
  const plans = useMemo(() => plansWithout(closedEdgeIds), planInputs);
  const edges = useMemo(() => new Map(graph.edges.map((edge) => [edge.id, edge])), [graph]);

  const selectedPlan = plans.find((plan) => plan.hub.id === selectedHubId) ?? null;
  const droppedHub =
    selectedHubId !== null && selectedPlan === null
      ? graph.hubs.find((hub) => hub.id === selectedHubId)
      : undefined;
  // Would it still work with everything open? Then the closures are the reason, not the hour.
  const droppedByClosure = useMemo(
    () => droppedHub !== undefined && closedKey !== '' && plansWithout(undefined).some((plan) => plan.hub.id === droppedHub.id),
    [droppedHub, ...planInputs],
  );

  // Tell the map about every change, including the plan going away, but stay silent until a first choice.
  // A choice from before the sheet was closed counts: the map may still be showing it.
  const onSelectPlanRef = useRef(onSelectPlan);
  const hasChosen = useRef(rememberedDraft !== null && rememberedDraft.selectedHubId !== null);
  useEffect(() => {
    onSelectPlanRef.current = onSelectPlan;
  }, [onSelectPlan]);
  useEffect(() => {
    if (selectedHubId === null && !hasChosen.current) return;
    hasChosen.current = true;
    onSelectPlanRef.current(selectedPlan);
  }, [selectedHubId, selectedPlan]);

  const makeCard = (plan: MeetupPlan) => {
    const card = buildMeetupCard(graph, plan, {
      gradeA: squadA.maxGrade,
      gradeB: squadB.maxGrade,
      simulated,
    });
    patch({ lastCard: card });
    setOpenCard(card);
  };

  const today = parisToday().date;
  const placeOptions = graph.hubs.map((hub) => ({ id: hub.id, label: hub.shortName }));
  for (const place of [startAId, startBId, draft.startAId, draft.startBId]) {
    if (place === undefined || placeOptions.some((option) => option.id === place)) continue;
    const name = graph.nodes.find((node) => node.id === place)?.name;
    placeOptions.unshift({ id: place, label: name ? `${name}（地图选点）` : '地图上选的位置' });
  }

  return (
    <div className="flex flex-col gap-4">
      {incomingSharedPlan && (
        <IncomingCard
          graph={graph}
          shared={incomingSharedPlan}
          today={today}
          clockMinutes={clockMinutes}
          onNavigateToHub={onNavigateToHub}
          onFocusHub={onFocusHub}
          onDismiss={onDismissIncoming}
        />
      )}

      {lastCard?.date === today && (
        <button
          type="button"
          onClick={() => setOpenCard(lastCard)}
          className="press flex min-h-14 w-full items-center gap-3 rounded-paper border border-line-strong bg-surface px-3 py-2 text-left active:bg-sunken"
        >
          <ShareIcon size={22} className="flex-none" />
          <span className="min-w-0 flex-1">
            <span className="tnum block text-label font-semibold">
              {lastCard.simulated && (
                <span className="mr-1.5 rounded bg-terracotta px-1.5 text-micro font-semibold text-white">演示</span>
              )}
              上一张汇合卡 · {lastCard.meetAt} · {lastCard.code}
            </span>
            <span className="block text-micro text-granite">
              改了计划要重新生成，请队友核对新短码。
            </span>
          </span>
          <ChevronRightIcon size={18} className="flex-none text-granite" />
        </button>
      )}

      <section aria-label="两组怎么分" className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-2">
          {(['A', 'B'] as const).map((squadId) => (
            <button
              key={squadId}
              type="button"
              aria-expanded={editing === squadId}
              aria-controls={editing === squadId ? `${id}-editor` : undefined}
              onClick={() => setEditing(editing === squadId ? null : squadId)}
              className="press flex min-h-16 flex-col justify-center gap-1 rounded-paper border border-line-strong bg-surface px-3 py-2 text-left active:bg-sunken aria-expanded:border-ink aria-expanded:ring-1 aria-expanded:ring-ink"
            >
              <span className="flex w-full items-center gap-2 text-body font-semibold">
                <SquadMark squad={squadId} />
                <span className="flex-1">
                  {squadId} 组{squadId === own && <span className="text-label font-medium"> · 我</span>}
                </span>
                <ChevronIcon
                  direction={editing === squadId ? 'up' : 'down'}
                  size={16}
                  className="flex-none text-granite"
                />
              </span>
              <span className="text-label">{squadLabel(squadId === 'A' ? squadA : squadB)}</span>
            </button>
          ))}
        </div>

        {editing !== null && (
          <SquadEditor
            id={`${id}-editor`}
            name={`${editing} 组`}
            squad={editing === 'A' ? squadA : squadB}
            onChange={(next) => patch(editing === 'A' ? { squadA: next } : { squadB: next })}
          />
        )}

        <label className="flex min-h-12 items-center gap-3">
          <span className="min-w-0 flex-1 text-body">两组现在在不同位置？</span>
          <input
            type="checkbox"
            role="switch"
            className="switch"
            checked={apart}
            onChange={(event) => {
              // Back together means: where the phone is.
              const mine = own === 'A' ? draft.startAId : draft.startBId;
              patch(event.target.checked ? { apart: true } : { apart: false, startAId: mine, startBId: mine });
            }}
          />
        </label>
        <PlaceSelect
          label={apart ? 'A 组现在在' : '两组现在在'}
          value={draft.startAId}
          options={placeOptions}
          onChange={(place) => patch(apart ? { startAId: place } : { startAId: place, startBId: place })}
        />
        {apart && (
          <PlaceSelect
            label="B 组现在在"
            value={draft.startBId}
            options={placeOptions}
            onChange={(place) => patch({ startBId: place })}
          />
        )}

        <div role="group" aria-labelledby={`${id}-dwell`}>
          <p id={`${id}-dwell`} className="mb-1.5 text-label font-semibold">
            碰头停留
          </p>
          <div className="grid grid-cols-3 gap-2">
            {DWELLS.map(({ minutes, label }) => (
              <Choice
                key={minutes}
                pressed={dwellMinutes === minutes}
                onClick={() => patch({ dwellMinutes: minutes })}
              >
                <span className="flex flex-col items-center">
                  <span className="tnum">{minutes} 分</span>
                  <span className="text-micro font-normal text-granite">{label}</span>
                </span>
              </Choice>
            ))}
          </div>
        </div>
      </section>

      {closedEdgeIds && closedEdgeIds.length > 0 && onToggleClosedEdges && (
        <section aria-label="两组都会绕开的地方">
          <p className="text-label text-granite">你标记了关闭，两组都会绕开：</p>
          <ClosedPills
            graph={graph}
            closedEdgeIds={closedEdgeIds}
            closedAtByEdge={closedAtByEdge}
            onToggleClosedEdges={onToggleClosedEdges}
          />
        </section>
      )}

      {droppedHub && (
        <Notice>
          {droppedByClosure
            ? `你标记了 ${closedNames(graph, closedEdgeIds ?? [])} 关闭，绕开以后，两组去 ${droppedHub.shortName} 就到不了或赶不及回来，已从列表拿掉。`
            : `按现在的时间和设置，两组去 ${droppedHub.shortName} 就赶不及回来了，已从列表拿掉。`}
          要是已经约好，先联系队友换个地方。
        </Notice>
      )}

      {plans.length > 0 ? (
        <section aria-labelledby={`${id}-hubs`}>
          <h3 id={`${id}-hubs`} className="text-body font-semibold">
            在哪碰头
          </h3>
          <p className="tnum text-label text-granite">
            {plans.length} 个地方，两组都到得了，也都回得来。
          </p>
          <ul className="m-0 mt-2 flex list-none flex-col gap-3 p-0">
            {plans.map((plan) => {
              const selected = plan.hub.id === selectedHubId;
              return (
                <li key={plan.hub.id}>
                  <HubCard
                    plan={plan}
                    selected={selected}
                    cue={arrivalCue(plan, !apart || draft.startAId === draft.startBId, edges)}
                    onToggle={() => patch({ selectedHubId: selected ? null : plan.hub.id })}
                    onMakeCard={() => makeCard(plan)}
                  />
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-micro text-granite">
            时间都是估算。今天哪些缆车在开，上去之前看一眼现场屏幕。
          </p>
        </section>
      ) : (
        <NoHubs late={clockMinutes >= LATE_FROM} onReturnHome={onReturnHome} />
      )}

      {openCard && <MeetupCardModal card={openCard} onClose={() => setOpenCard(null)} />}
    </div>
  );
}

/** "Varet、Belvédère 等 4 处" */
function closedNames(graph: SkiGraph, closedEdgeIds: readonly string[]): string {
  const names = [...new Set(groupClosedEdges(graph, closedEdgeIds).map((group) => group.label))];
  return names.length > 2 ? `${names.slice(0, 2).join('、')} 等 ${names.length} 处` : names.join('、');
}

/* ------------------------------------------------------------------ */
/* Timing                                                              */
/* ------------------------------------------------------------------ */

/** Same reserve as the router: 20 minutes plus a slow queue before a lift closes. */
const LIFT_RESERVE = 26;

/** The early squad boards everything before the meeting time, so check each lift against that. */
function canLeaveLater(route: RouteResult, plan: MeetupPlan, edges: Map<string, SkiEdge>): boolean {
  return route.edgeIds.every((edgeId) => {
    const edge = edges.get(edgeId);
    if (!edge) return false;
    const close = planningClose(edge);
    return close === null || plan.meetAtMinutes + LIFT_RESERVE <= close;
  });
}

function arrivalCue(plan: MeetupPlan, together: boolean, edges: Map<string, SkiEdge>): string {
  const { firstSquad, waitMinutes } = plan;
  if (firstSquad === 'same') return '两组差不多同时到，一起出发就好';
  const other = firstSquad === 'A' ? 'B' : 'A';
  if (together && canLeaveLater(firstSquad === 'A' ? plan.routeA : plan.routeB, plan, edges))
    return `${other} 组提前 ${waitMinutes} 分钟出发，正好同一时间碰头`;
  return waitMinutes <= 15
    ? `${firstSquad} 组早到约 ${waitMinutes} 分钟，可以先占阳光长椅`
    : `${firstSquad} 组早到约 ${waitMinutes} 分钟，先找个暖和的地方坐坐`;
}

function marginText(plan: MeetupPlan): { badge: string; note: string } {
  const { kind, latest, squad } = describeLeave(plan);
  const margin = plan.returnMarginMinutes;
  if (kind === 'home') return { badge: '碰头的地方就是 UCPA', note: '到了就是家，不用再赶末班。' };
  if (kind === 'daylight')
    return {
      badge: `汇合停留后离天黑收板还有 ${margin} 分钟余量`,
      note: `回程不赶缆车，最晚 ${toClock(latest)} 一起动身。`,
    };
  const who =
    squad === 'both' ? '两组的回程时限一样' : `${squad} 组的回程时限更早，全队跟着 ${squad} 组走`;
  return {
    // The router's limit sits before the last lift, so the text must not call it the last lift.
    badge: `汇合停留后距末班安全线还有 ${margin} 分钟余量`,
    note: `${who}：最晚 ${toClock(latest)} 动身。`,
  };
}

/* ------------------------------------------------------------------ */
/* Hub card                                                            */
/* ------------------------------------------------------------------ */

interface HubCardProps {
  plan: MeetupPlan;
  selected: boolean;
  cue: string;
  onToggle: () => void;
  onMakeCard: () => void;
}

function HubCard({ plan, selected, cue, onToggle, onMakeCard }: HubCardProps) {
  const id = useId();
  const [showRoutes, setShowRoutes] = useState(false);
  const { hub, routeA, routeB } = plan;
  const margin = marginText(plan);
  const longest = Math.max(routeA.totalMinutes, routeB.totalMinutes, 1);

  return (
    <article
      className={`rounded-paper border bg-surface ${
        selected ? 'border-pine ring-1 ring-pine' : 'border-line-strong'
      }`}
    >
      <button
        type="button"
        aria-pressed={selected}
        onClick={onToggle}
        className="press block w-full rounded-paper p-3 text-left active:bg-sunken aria-pressed:bg-pine-wash"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-title font-semibold">
              {hub.shortName}
              {selected && <CheckIcon size={20} className="flex-none text-pine" />}
            </span>
            <span className="block text-body">{hub.meetSpot}</span>
          </span>
          <span className="flex-none text-right">
            <span className="tnum block text-clock font-semibold">
              {toClock(plan.meetAtMinutes)}
            </span>
            <span className="tnum block text-label text-granite">约 {formatEle(hub.ele)}</span>
          </span>
        </span>
        <span className="mt-0.5 block text-label text-granite">{foodHint(plan)}</span>

        <span className="mt-3 flex flex-col gap-1.5">
          <EtaRow squad="A" minutes={routeA.totalMinutes} longest={longest} />
          <EtaRow squad="B" minutes={routeB.totalMinutes} longest={longest} />
        </span>
        <span className="tnum mt-1.5 block text-label">{cue}</span>

        <span className="mt-3 flex items-start gap-2 border-t border-line pt-2.5">
          {plan.tight ? (
            <WarningTriangleIcon size={20} className="flex-none" />
          ) : (
            <UcpaChaletIcon size={20} className="flex-none" />
          )}
          <span className="min-w-0 flex-1">
            <span className="tnum block text-label font-semibold">{margin.badge}</span>
            <span className="tnum block text-label">{margin.note}</span>
          </span>
        </span>
      </button>

      {selected && (
        <div className="border-t border-line p-3">
          {hub.note && <Notice>{hub.note}</Notice>}
          <button
            type="button"
            aria-expanded={showRoutes}
            aria-controls={showRoutes ? `${id}-routes` : undefined}
            onClick={() => setShowRoutes(!showRoutes)}
            className="press flex min-h-12 w-full items-center gap-2 rounded-paper text-left text-body font-semibold active:bg-sunken"
          >
            <span className="flex-1">两组怎么走</span>
            <span className="tnum text-label font-normal text-granite">
              缆车 A {routeA.liftCount} 趟 · B {routeB.liftCount} 趟
            </span>
            <ChevronIcon
              direction={showRoutes ? 'up' : 'down'}
              size={18}
              className="flex-none text-granite"
            />
          </button>
          {showRoutes && (
            <div id={`${id}-routes`} className="mb-3 flex flex-col gap-4">
              <RouteSummary squad="A" route={routeA} back={plan.returnA} />
              <RouteSummary squad="B" route={routeB} back={plan.returnB} />
            </div>
          )}
          <button
            type="button"
            onClick={onMakeCard}
            className="press mt-1 flex min-h-14 w-full items-center justify-center gap-2 rounded-paper bg-ink px-3 py-2 text-body font-semibold text-white"
          >
            <ShareIcon size={20} className="flex-none" />
            生成汇合卡（截屏 / 发微信群）
          </button>
        </div>
      )}
    </article>
  );
}

/** Same colours as the two lines on the map; the letter carries the meaning on its own. */
const SQUAD_FILL: Record<SquadId, string> = {
  A: 'bg-pine text-parchment',
  B: 'bg-terracotta text-white',
};

function SquadMark({ squad }: { squad: SquadId }) {
  return (
    <span
      aria-hidden="true"
      className={`grid size-6 flex-none place-items-center rounded-full text-micro font-semibold ${SQUAD_FILL[squad]}`}
    >
      {squad}
    </span>
  );
}

function EtaRow({ squad, minutes, longest }: { squad: SquadId; minutes: number; longest: number }) {
  return (
    <span className="flex items-center gap-2 text-label">
      <SquadMark squad={squad} />
      <span className="flex-none">{squad} 组</span>
      <span aria-hidden="true" className="h-2 min-w-0 flex-1 rounded-full bg-sunken">
        <span
          className={`block h-full rounded-full ${SQUAD_FILL[squad]}`}
          style={{ width: `${(minutes / longest) * 100}%` }}
        />
      </span>
      <span className="tnum min-w-18 flex-none text-right font-semibold">
        {minutes === 0 ? '已在这里' : `约 ${minutes} 分`}
      </span>
    </span>
  );
}

function StepIcon({ step }: { step: RouteStep }) {
  switch (step.kind) {
    case 'piste':
      return <PisteBadge grade={step.grade ?? 'unknown'} size={20} decorative className="flex-none" />;
    case 'lift':
      return <LiftTypeIcon liftType={step.liftType ?? 'unknown'} size={20} className="flex-none" />;
    case 'navette':
      return <NavetteBusIcon size={20} className="flex-none" />;
    case 'walk':
      return <WalkIcon size={20} className="flex-none" />;
  }
}

function RouteSummary({
  squad,
  route,
  back,
}: {
  squad: SquadId;
  route: RouteResult;
  back: ReturnPlan;
}) {
  return (
    <section>
      <h4 className="flex items-center gap-2 text-label font-semibold">
        <SquadMark squad={squad} />
        <span className="tnum">
          {squad} 组 ·{' '}
          {route.steps.length === 0
            ? '已经在这里，原地等就好'
            : `${route.steps.length} 步，坐 ${route.liftCount} 趟缆车`}
        </span>
      </h4>
      {route.steps.length > 0 && (
        <ol className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
          {route.steps.map((step, i) => {
            // Sorted by the router, most serious first. Merely harder forks are left to the route view.
            const fork = step.junctions.find((junction) => junction.reason !== 'harder');
            return (
              <li key={i} className="flex gap-2 text-label">
                <StepIcon step={step} />
                <span className="min-w-0 flex-1">
                  <span className="tnum block">{step.title}</span>
                  {step.hazards.map((hazard) => (
                    <Caution key={hazard}>{hazard}</Caution>
                  ))}
                  {fork && <Caution>{fork.text}</Caution>}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {route.notes.map((note) => (
        <p key={note} className="tnum mt-1.5 text-label text-granite">
          {note}
        </p>
      ))}
      <p className="tnum mt-2 flex gap-2 text-label">
        <UcpaChaletIcon size={20} className="flex-none text-pine" />
        <span className="min-w-0 flex-1">回程：{back.headline}</span>
      </p>
    </section>
  );
}

function Caution({ children }: { children: ReactNode }) {
  return (
    <span className="tnum mt-1 flex gap-1.5 font-medium">
      <WarningTriangleIcon size={16} className="mt-0.5 flex-none" />
      <span className="min-w-0 flex-1">{children}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="flex gap-2 rounded-paper bg-sunken px-3 py-2.5 text-label font-medium">
      <WarningTriangleIcon size={20} className="flex-none" />
      <span className="min-w-0 flex-1">{children}</span>
    </p>
  );
}

function NoHubs({ late, onReturnHome }: { late: boolean; onReturnHome: () => void }) {
  return (
    <section className="rounded-paper border border-line-strong bg-surface p-4">
      <p className="text-body font-medium">
        {late
          ? '时间不早了，别再约去远处汇合，直接各自回 UCPA 1600 碰头最稳妥。'
          : '按现在的设置，没有两组都到得了、也都回得来的地方。先把停留改短，或者直接回 UCPA 1600 碰头。'}
      </p>
      <button
        type="button"
        onClick={onReturnHome}
        className="press mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-paper bg-pine px-3 text-title font-semibold text-parchment active:bg-pine-deep"
      >
        <UcpaChaletIcon size={24} className="flex-none" />
        查看回 UCPA 路线
      </button>
    </section>
  );
}

interface IncomingCardProps {
  graph: SkiGraph;
  shared: DecodedMeetupPlan;
  today: string;
  clockMinutes: number;
  onNavigateToHub: (hubId: string, askOrigin?: boolean) => void;
  onFocusHub?: (hubId: string) => void;
  onDismiss?: () => void;
}

const INCOMING_BUTTON =
  'press min-h-12 flex-1 rounded-paper border border-line-strong bg-surface px-3 text-label font-semibold active:bg-sunken';

const inWeChat = () => typeof navigator !== 'undefined' && /MicroMessenger/i.test(navigator.userAgent);

function IncomingCard({ graph, shared, today, clockMinutes, onNavigateToHub, onFocusHub, onDismiss }: IncomingCardProps) {
  const id = useId();
  const { plan, code, stale } = shared;
  const hub = graph.hubs.find((h) => h.id === plan.hubId);
  const fallback = graph.hubs.find((h) => h.id === plan.fallbackHubId);
  const isYesterday = Date.parse(today) - Date.parse(plan.date) === 86_400_000;
  const missed =
    !stale && plan.date === today && clockMinutes > plan.meetAtMinutes + plan.waitMinutes;

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="rounded-paper border-2 border-ink bg-surface p-4 shadow-paper"
    >
      <h3 id={`${id}-title`} className="flex items-center gap-2 text-title font-semibold">
        <MeetupIcon size={24} className="flex-none" />
        收到队友发来的汇合约定
      </h3>

      {inWeChat() && (
        <p className="mt-3 rounded-paper bg-sunken px-3 py-2.5 text-label font-medium">
          在微信里打开？点右上角 ··· 选在浏览器打开，离线才能用
        </p>
      )}

      {stale && (
        <div role="alert" className="mt-3">
          <Notice>
            注意：这是{isYesterday ? '昨天' : ` ${plan.date} `}
            的汇合链接，出发前请和队友重新确认时间！
          </Notice>
        </div>
      )}
      {missed && (
        <div className="mt-3">
          <Notice>约定的停留时间已经过了。先联系队友，联系不上就去备选地点。</Notice>
        </div>
      )}

      {hub ? (
        <>
          <p className="tnum mt-3 text-clock font-semibold">
            {toClock(plan.meetAtMinutes)}{' '}
            <span className="text-label font-medium">
              {plan.date === today ? '今天' : plan.date} · 等到 {toClock(plan.meetAtMinutes + plan.waitMinutes)}
            </span>
          </p>
          <p className="text-title font-semibold">{hub.shortName}</p>
          <p className="text-body">
            {hub.meetSpot}
            <span className="tnum text-label text-granite"> 约 {formatEle(hub.ele)}</span>
          </p>
          <dl className="m-0 mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 border-t border-line pt-3 text-label">
            <dt className="text-granite">没等到就去</dt>
            <dd className="m-0 font-semibold">
              {fallback ? `${fallback.shortName} · ${fallback.meetSpot}` : '先联系队友确认'}
            </dd>
            <dt className="text-granite">核对短码</dt>
            <dd className="tnum m-0 font-semibold tracking-widest">{code}</dd>
          </dl>
          <button
            type="button"
            onClick={() => onNavigateToHub(hub.id, true)}
            className={`press mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-paper px-3 text-title font-semibold ${
              stale ? 'border border-line-strong bg-surface active:bg-sunken' : 'bg-ink text-white'
            }`}
          >
            导航去汇合点
            <ChevronRightIcon size={20} className="flex-none" />
          </button>
        </>
      ) : (
        <p className="mt-3 text-body">这张地图里找不到约定的地点。请队友直接告诉你在哪碰头。</p>
      )}

      <div className="mt-2 flex gap-2">
        {hub && onFocusHub && (
          <button type="button" onClick={() => onFocusHub(hub.id)} className={INCOMING_BUTTON}>
            在地图上看
          </button>
        )}
        {onDismiss && (
          <button type="button" onClick={onDismiss} className={INCOMING_BUTTON}>
            记下了 · 关闭
          </button>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Controls                                                            */
/* ------------------------------------------------------------------ */

function Choice({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className="press flex min-h-12 items-center justify-center gap-1.5 rounded-paper border border-line-strong bg-surface px-1.5 py-1 text-label font-semibold active:bg-sunken aria-pressed:border-pine aria-pressed:bg-pine-wash aria-pressed:ring-1 aria-pressed:ring-pine"
    >
      {children}
    </button>
  );
}

function PlaceSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (place: string) => void;
}) {
  return (
    <label className="flex min-h-12 items-center gap-3">
      <span className="flex-none text-body">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-12 min-w-0 flex-1 rounded-paper border border-line-strong bg-surface px-2 text-body font-semibold text-ink"
      >
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function SquadEditor({
  id,
  name,
  squad,
  onChange,
}: {
  id: string;
  name: string;
  squad: Squad;
  onChange: (next: Squad) => void;
}) {
  return (
    <div
      id={id}
      role="group"
      aria-label={`${name}的设置`}
      className="flex flex-col gap-2 rounded-paper border border-line bg-parchment p-3"
    >
      <p className="text-label font-semibold">{name}最难滑到</p>
      <div className="grid grid-cols-3 gap-2">
        {CEILINGS.map((grade) => (
          <Choice
            key={grade}
            pressed={squad.maxGrade === grade}
            onClick={() => onChange({ ...squad, maxGrade: grade })}
          >
            <PisteBadge grade={grade} size={18} decorative className="flex-none" />
            {CEILING_LABEL[grade]}
          </Choice>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {GEAR.map(({ value, Icon }) => (
          <Choice
            key={value}
            pressed={squad.equipment === value}
            onClick={() =>
              onChange({
                ...squad,
                equipment: value,
                // Same rule as the profile sheet: a board switches it on, skis leave it alone.
                avoidDragLifts: value === 'snowboard' ? true : squad.avoidDragLifts,
              })
            }
          >
            <Icon size={20} className="flex-none" />
            {EQUIPMENT_LABEL[value]}
          </Choice>
        ))}
      </div>
      <label className="flex min-h-12 items-center gap-3">
        <span className="min-w-0 flex-1 text-body">
          避开拖牵 <span lang="fr">Téléski</span>
        </span>
        <input
          type="checkbox"
          role="switch"
          className="switch"
          checked={squad.avoidDragLifts}
          onChange={(event) => onChange({ ...squad, avoidDragLifts: event.target.checked })}
        />
      </label>
    </div>
  );
}
