/**
 * The controller. It asks the engine, hands one answer to the words and to the mountain, and knows which single
 * thing is open. Nothing is decided about safety in here: that is routeModel.ts, classify.ts and SceneAdapter.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { MouseEvent } from 'react';
import { lineNote, LINK_PROBLEM, LOOK_AT_THE_SIGNS } from '@/copy/screen';
import type { GpsTrouble } from '@/copy/screen';
import { classifyLifts, classifyPistes, trapClusterEdgeIds } from '@/engine/classify';
import { closureIdsForEdge, facilityOf } from '@/engine/closures';
import { computeReturnToUCPA, decodeMeetupPlan, HOME_BY, HOME_HUB } from '@/engine/router';
import type { GpsCandidate, HubPoint, SkiDisplay, SkiGraph } from '@/engine/types';
import { useGps } from '@/hooks/useResortState';
import type { useResortState } from '@/hooks/useResortState';
import { saveLastFix } from '@/state/lastFix';
import { useMountainClock } from '@/state/mountainClock';
import type { SkillCeiling } from '@/state/profile';
import { closureIdsFor, departureAt, followPhone, heldDeparture, ownSquad, squadsFor } from '@/state/stepState';
import type { SquadId, Starts } from '@/state/stepState';
import { liftFor, veilOf } from '@/world/framing';
import type { Covered, Subject } from '@/world/framing';
import type { PickHit, SceneInput, ScenePlan } from '@/world/types';
import { AboutSurface } from './AboutSurface';
import { BottomAnchors } from './BottomAnchors';
import { LandmarksLayer } from './LandmarksLayer';
import { arrivalOf, issueTicket, meetupPlans } from './meetupModel';
import type { MeetupSetup } from './meetupModel';
import { ArrivalStrip, MeetupStrip } from './MeetupStrip';
import { MeetupTicket } from './MeetupTicket';
import { MistStrip } from './MistStrip';
import { NoticeLine } from './NoticeLine';
import { PlaceSurface } from './PlaceSurface';
import { buildRoute, countedFrom, deadlineOf, hereLine, isQuiet, originLine, originOfCandidate, originOfEdge, originOfHub, placeOffer, routeOptionsOf, stillThere } from './routeModel';
import type { Origin } from './routeModel';
import { AskStrip, RouteStrip } from './RouteStrip';
import { hubsNear, NEIGHBOURS } from './stage';
import type { Direction } from './stage';
import { TopBar } from './TopBar';
import { dismiss, IDLE, resumable, SOLID_SURFACES } from './uiState';
import type { Notice, UiState } from './uiState';
import type { Stage } from './useStage';

/** A sheet rises under the finger: the second tap of a glove must not land on what has just appeared. */
const TAP_GUARD_MS = 350;
/** In here the arrow keys belong to what has the focus, not to the mountain. */
const OWN_KEYS = '[role="dialog"], [role="group"], .strip, .surface, select, input, textarea';

const subscribeToHash = (run: () => void) => {
  window.addEventListener('hashchange', run);
  return () => window.removeEventListener('hashchange', run);
};
/** replaceState is silent, so useSyncExternalStore has to be told. */
function clearHash() {
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  window.dispatchEvent(new Event('hashchange'));
}

/** How far along someone is. Kept while the words are put away, dropped when any input changes. */
interface Progress {
  goal: string;
  step: number;
  key: string;
  startedAt: number;
}

export interface CompassProps {
  graph: SkiGraph;
  display: SkiDisplay;
  stage: Stage;
  resort: ReturnType<typeof useResortState>;
  /** 回 UCPA was tapped before the data had arrived. */
  startHome: boolean;
}

export function Compass({ graph, display, stage, resort, startHome }: CompassProps) {
  const { today, profile, setProfile, closedEdgeIds, closedAtByEdge, toggleClosedEdges, addClosedEdges, simulatedMinutes, setSimulatedMinutes } = resort;
  const clock = useMountainClock(simulatedMinutes);
  const now = clock.minutes;
  const gps = useGps(graph, display, Date.now());
  const { handle } = stage;

  const [ui, setUi] = useState<UiState>(IDLE);
  /** Where they were when they last said so, or when the phone did. Read `origin` below: it knows how old that is. */
  const [stored, setStored] = useState<Origin | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [grades, setGrades] = useState<Partial<Record<SquadId, SkillCeiling>>>({});
  const [starts, setStarts] = useState<Starts>({ startAId: HOME_HUB, startBId: HOME_HUB, apart: false });
  const [covered, setCovered] = useState<Covered | null>(null);
  const wechat = useMemo(() => /MicroMessenger/i.test(navigator.userAgent), []);

  const hubOf = useCallback((id: string) => graph.hubs.find((h) => h.id === id), [graph]);
  const options = useMemo(() => routeOptionsOf(profile, closedEdgeIds), [profile, closedEdgeIds]);
  const clusters = useMemo(() => trapClusterEdgeIds(graph, options), [graph, options]);

  /* ---------- Where from ---------- */

  const move = (to: Origin | null) => {
    setStored(to);
    setProgress(null);
  };

  const goal = ui.kind === 'route' ? ui.goal : null;
  const ask = ui.kind === 'route' ? ui.ask : null;

  // Only a fix without any doubt answers by itself, and only while nobody has chosen to answer by hand.
  const { match, position, status: gpsStatus, request: requestGps } = gps;
  useEffect(() => {
    if (ask !== 'locate' || gpsStatus !== 'ready' || match?.status !== 'matched' || !position) return;
    move(originOfCandidate(match.candidates[0]!, position.acquiredAtMs));
    setUi((s) => (s.kind === 'route' ? { ...s, ask: null } : s));
  }, [ask, gpsStatus, match, position]);

  const [denied, setDenied] = useState(false);
  useEffect(() => {
    if (gpsStatus !== 'error') return setDenied(false);
    let open = true;
    // The hook reports one failure for all reasons; the browser knows whether it was a refusal.
    void navigator.permissions?.query({ name: 'geolocation' }).then((p) => open && setDenied(p.state === 'denied'), () => {});
    return () => {
      open = false;
    };
  }, [gpsStatus]);
  const trouble: GpsTrouble =
    gpsStatus === 'locating' ? 'locating' : gpsStatus === 'error' ? (denied ? 'denied' : 'failed') : match?.status === 'off_map' || match?.status === 'far' ? match.status : null;

  /* ---------- The way ---------- */

  const routeKey = goal && stored && !ask ? goal : null;
  const underWay = progress !== null && progress.goal === routeKey && progress.step > 0;
  // The clock ticks once a minute and brings this with it. An old fix must not set an hour or light a run.
  const origin = stored && stillThere(stored, Date.now(), underWay) ? stored : null;
  const lapsed = routeKey !== null && origin === null;
  const mode = routeKey === HOME_HUB ? 'return' : 'plan';
  const departAt = heldDeparture(underWay, progress?.startedAt ?? null, now) ?? departureAt(mode, now);
  const from = origin?.id ?? null;
  const model = useMemo(
    () => (routeKey !== null && from !== null ? buildRoute({ graph, from, goal: routeKey, options, departAt }) : null),
    [graph, from, routeKey, options, departAt],
  );
  const step = model && progress && progress.goal === routeKey && progress.key === model.key ? Math.min(progress.step, Math.max(model.steps.length - 1, 0)) : 0;
  const current = model?.steps[step];

  const toStep = (next: number) => {
    if (model && routeKey) setProgress({ goal: routeKey, step: next, key: model.key, startedAt: underWay ? progress.startedAt : departAt });
  };

  // Dusk has caught up with someone who is still on the snow. The frozen plan no longer holds, and neither does its start.
  const snowAhead = model?.steps.slice(step).some((s) => s.kind === 'piste') ?? false;
  const caughtByDusk = underWay && progress.startedAt < HOME_BY && now >= HOME_BY && snowAhead;
  useEffect(() => {
    if (!caughtByDusk) return;
    move(null);
    setUi((s) => (s.kind === 'route' ? { ...s, ask: 'locate', notice: null } : s));
    requestGps();
  }, [caughtByDusk, requestGps]);

  // Looking at a way that began at an old fix: ask again, by the phone first.
  useEffect(() => {
    if (!lapsed) return;
    setUi((s) => (s.kind === 'route' ? { ...s, ask: 'locate', notice: null } : s));
    requestGps();
  }, [lapsed, requestGps]);

  const openRoute = (to: string) => {
    const resuming = progress?.goal === to && progress.step > 0;
    const unknown = stored === null || !stillThere(stored, Date.now(), resuming);
    setUi({ kind: 'route', goal: to, ask: unknown ? 'locate' : null, notice: null });
    if (unknown) requestGps();
  };
  const goHome = () => openRoute(HOME_HUB);
  useEffect(() => {
    if (startHome) goHome();
  }, []);

  const answer = (next: Origin | null) => {
    if (!next) return;
    move(next);
    setUi((s) => (s.kind === 'route' ? { ...s, ask: null, notice: null } : s));
  };

  /* ---------- The hour on the bottom line ---------- */

  const homePlan = useMemo(() => (from === null ? null : computeReturnToUCPA(graph, from, options, now)), [graph, from, options, now]);
  const deadline = ui.kind === 'idle' && homePlan ? deadlineOf(homePlan, now) : null;
  const footnote =
    deadline && origin
      ? `${deadline.urgent ? `${formatLatest(deadline.minutes)} · ` : ''}${countedFrom(origin, clusters)}${clock.simulated ? ' · 演示' : ''}`
      : ui.kind === 'route' && model?.kind === 'steps' ? LOOK_AT_THE_SIGNS : null;

  /* ---------- Two squads ---------- */

  const meetingAt = ui.kind === 'meetup' && !ui.received ? ui.hubId : null;
  const setup = useMemo<MeetupSetup>(() => {
    const { squadA, squadB } = squadsFor(profile);
    return {
      squadA: { ...squadA, maxGrade: grades.A ?? squadA.maxGrade },
      squadB: { ...squadB, maxGrade: grades.B ?? squadB.maxGrade },
      startA: starts.startAId,
      startB: starts.startBId,
    };
  }, [profile, grades, starts]);
  // The squad of whoever holds the phone goes where the phone goes. A fix that has lapsed takes its start along.
  const phoneAt = useRef(HOME_HUB);
  useEffect(() => {
    const here = from ?? HOME_HUB;
    const last = phoneAt.current;
    phoneAt.current = here;
    if (here === last) return;
    const own = ownSquad(profile);
    setStarts((s) => (from !== null || (own === 'A' ? s.startAId : s.startBId) === last ? followPhone(s, here, own) : s));
  }, [from, profile]);
  const meetDepart = departureAt('plan', now);
  const meeting = meetingAt !== null;
  const plans = useMemo(() => (meeting ? meetupPlans(graph, setup, closedEdgeIds, meetDepart) : []), [meeting, graph, setup, closedEdgeIds, meetDepart]);
  const plan = plans.find((p) => p.hub.id === meetingAt) ?? plans[0] ?? null;
  const startChoices = useMemo(() => {
    const villages: { id: string; shortName: string }[] = graph.hubs.filter((h) => h.meetup);
    const extra = new Map<string, string>();
    if (origin) extra.set(origin.id, origin.label ?? '所选位置');
    for (const id of [starts.startAId, starts.startBId]) if (!extra.has(id)) extra.set(id, hubOf(id)?.shortName ?? '所选位置');
    return [...villages, ...[...extra].filter(([id]) => !villages.some((h) => h.id === id)).map(([id, shortName]) => ({ id, shortName }))];
  }, [graph, hubOf, origin, starts]);

  /* ---------- A friend's link ---------- */

  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash);
  useEffect(() => {
    if (!hash.startsWith('#m=')) return;
    const read = decodeMeetupPlan(hash, graph, today);
    if (read.ok) setUi({ kind: 'meetup', hubId: read.plan.hubId, editing: false, received: read });
    else {
      setUi({ kind: 'idle', notice: { text: LINK_PROBLEM[read.error] } });
      clearHash();
    }
  }, [hash, graph, today]);
  const received = ui.kind === 'meetup' ? ui.received : null;

  /* ---------- What the mountain shows ---------- */

  const classifyFrom = from ?? HOME_HUB;
  const pistes = useMemo(() => classifyPistes(graph, classifyFrom, options), [graph, classifyFrom, options]);
  const lifts = useMemo(() => classifyLifts(graph, classifyFrom, options), [graph, classifyFrom, options]);
  const muted = isQuiet(now, model);
  const scenePlan: ScenePlan = useMemo(
    () => (model ? model.scene : plan ? { kind: 'meetup', a: plan.routeA, b: plan.routeB } : { kind: 'idle' }),
    [model, plan],
  );
  const scene = useMemo<SceneInput>(
    () => ({ pistes, lifts, plan: scenePlan, muted, activeStepEdgeIds: current?.edgeIds ?? [] }),
    [pistes, lifts, scenePlan, muted, current],
  );
  useEffect(() => handle?.setScene(scene), [handle, scene]);

  // What the words are about. The picture turns to it once per step and place; after that the finger decides.
  const standing = model && model.kind !== 'steps' ? from : null;
  const spot = ui.kind === 'place' ? ui.hubId : (standing ?? received?.plan.hubId ?? plan?.hub.id ?? null);
  const subjectKey = current && model ? `step:${model.key}:${step}` : spot !== null ? `${ui.kind}:${spot}` : null;
  const subject = useMemo<Subject | null>(() => (current ? { edges: current.edgeIds } : spot !== null ? { place: spot } : null), [subjectKey]);
  useEffect(() => {
    // A place that was tapped is on the screen already, or openPlace() has turned to it.
    if (!handle || !subject || ui.kind === 'place') return;
    handle.goTo('place' in subject ? handle.bestViewpointForHub(subject.place) : handle.bestViewpointForEdges(subject.edges));
  }, [handle, subject]);

  // The mist rises behind the words, and the mountain makes room for them. After goTo(), which says where the picture will be.
  const noted = ui.kind === 'idle';
  const { viewpoint } = stage;
  useEffect(() => {
    if (!handle) return;
    handle.setVeil(covered && !covered.sheet ? veilOf(covered) : null);
    // One line about a tapped run is no reason to pull the run away from under the finger.
    handle.setLiftPx(covered && !noted ? liftFor(subject ? handle.framing(subject) : [], covered) : 0);
  }, [handle, covered, noted, subject, viewpoint]);

  /* ---------- Taps ---------- */

  const openPlace = (hubId: string) => {
    if (ask) {
      const hub = hubOf(hubId);
      if (hub) answer(originOfHub(hub));
      return;
    }
    setUi({ kind: 'place', hubId });
    const seen = handle?.project(hubId);
    if (handle && (!seen?.inFrame || seen.occluded)) handle.goTo(handle.bestViewpointForHub(hubId));
  };

  const say = (notice: Notice | null) => setUi((s) => (s.kind === 'route' ? { ...s, notice } : { kind: 'idle', notice }));

  const choose = (hit: PickHit) => {
    if (hit.kind === 'hub') return openPlace(hit.id);
    if (ask) return answer(originOfEdge(graph, hit.id));
    const note = lineNote(hit.id, hit.name, { graph, options, from: classifyFrom, pistes, lifts, closedAtByEdge });
    const edgeIds = closureIdsForEdge(graph, hit.id);
    const name = hit.name ?? note.text;
    const action: Notice['action'] =
      note.action === '改' ? { label: '改' } : note.action === '撤销' ? { label: '撤销', edgeIds } : note.action === '这里关了' ? { label: '这里关了', edgeIds, name } : undefined;
    say({ text: note.text, action });
  };

  stage.tap.current = (hits) => {
    if (hits.length === 0) return setUi((s) => dismiss(s, 'tap'));
    // A sheet with words of its own: anything beside it means "put it away", except another place.
    if ((ui.kind === 'place' || ui.kind === 'skill' || ui.kind === 'about' || ui.kind === 'meetup') && hits[0]!.kind !== 'hub') return setUi((s) => dismiss(s, 'tap'));
    if (hits.length > 1) return say({ text: null, choices: hits });
    choose(hits[0]!);
  };

  /** How far along they were when the sign was read. Taken back, they are there again. */
  const before = useRef<Progress | null>(null);
  const close = (edgeIds: readonly string[], name: string, start?: Origin) => {
    const shut = new Set(closedEdgeIds.map(facilityOf));
    // What was closed before stays closed when this is taken back.
    const added = edgeIds.filter((id) => !shut.has(facilityOf(id)));
    addClosedEdges(edgeIds);
    setProgress(null);
    if (start) setStored(start);
    before.current = progress;
    say({ text: `${name} 已标关闭`, action: { label: '撤销', edgeIds: added, origin: stored } });
  };

  /** People read the sign where they stand, so the new way starts at this step, not where the old one began. */
  const closeStep = () => {
    if (!current) return;
    const first = graph.edges.find((e) => e.id === current.edgeIds[0]);
    const start = step > 0 && first ? { id: first.from, label: current.fromName, edgeId: null, gpsAtMs: null } : undefined;
    close(closureIdsFor(graph, current), current.name ?? '这一段', start);
  };

  const act = () => {
    const action = ui.kind === 'idle' || ui.kind === 'route' ? ui.notice?.action : undefined;
    if (!action) return;
    if (action.label === '改') return setUi((s) => ({ kind: 'skill', resume: resumable(s) }));
    if (action.label === '这里关了') return close(action.edgeIds, action.name);
    if (action.edgeIds.length > 0) toggleClosedEdges([...action.edgeIds]);
    if (action.origin !== undefined) {
      setStored(action.origin);
      setProgress(before.current);
    }
    say(null);
  };

  const openSkill = () => setUi((s) => ({ kind: 'skill', resume: clearNotice(resumable(s)) }));

  /* ---------- Keys, the back button, gloves ---------- */

  /** A sheet is open: what lies behind it takes neither the keyboard nor a finger. */
  const solid = SOLID_SURFACES[ui.kind] > 0;

  const escape = () => setUi((s) => (s.kind === 'route' && s.ask === 'choose' && origin ? { ...s, ask: null } : dismiss(s, 'key')));
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.key === 'Escape') return escape();
    const way = ({ ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as Record<string, Direction>)[e.key];
    const on = document.activeElement;
    if (!way || solid || on?.closest(OWN_KEYS)) return;
    const to = NEIGHBOURS[stage.viewpoint][way];
    if (to) {
      e.preventDefault();
      stage.goTo(to);
    }
  };
  const keys = useRef(onKey);
  keys.current = onKey;
  useEffect(() => {
    const run = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', run);
    return () => window.removeEventListener('keydown', run);
  }, []);

  // Android only: on iOS a history entry makes WeChat push its own bar into the picture.
  const away = ui.kind !== 'idle';
  const pushed = useRef(false);
  useEffect(() => {
    if (!/Android/i.test(navigator.userAgent)) return;
    const back = () => {
      if (!pushed.current) return;
      pushed.current = false;
      setUi(IDLE);
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  useEffect(() => {
    if (!away || pushed.current || !/Android/i.test(navigator.userAgent)) return;
    window.history.pushState({ open: true }, '');
    pushed.current = true;
  }, [away]);

  const changedAt = useRef(0);
  // Also when only the words change: 这里关了 gives way to 撤销 and 下一段 on the very same spot.
  const said = ui.kind === 'idle' || ui.kind === 'route' ? ui.notice?.text : null;
  const scenery = `${ui.kind}|${ask}|${model?.key}|${said}`;
  const shown = useRef(scenery);
  if (shown.current !== scenery) {
    shown.current = scenery;
    changedAt.current = performance.now();
  }
  const guard = (e: MouseEvent) => {
    // detail 0 is the keyboard. A phone number is never held back.
    if (e.detail === 0 || performance.now() - changedAt.current >= TAP_GUARD_MS) return;
    if (e.target instanceof Element && e.target.closest('a[href^="tel:"]')) return;
    e.preventDefault();
    e.stopPropagation();
  };

  /* ---------- One thing at a time ---------- */

  const strip = { solid: !stage.live, onCover: setCovered };
  const content = () => {
    switch (ui.kind) {
      case 'idle':
        return ui.notice && (
          <MistStrip key="notice" label="提示" {...strip}>
            <NoticeLine notice={ui.notice} onAction={act} onChoose={choose} />
          </MistStrip>
        );
      case 'skill':
        return null;
      case 'place': {
        const hub = hubOf(ui.hubId);
        return hub && (
          <PlaceSurface
            key={hub.id}
            hub={hub}
            offer={placeOffer(graph, hub, from, options, now)}
            onCover={setCovered}
            onGo={() => openRoute(hub.id)}
            onMeet={() => setUi({ kind: 'meetup', hubId: hub.id, editing: false, received: null })}
          />
        );
      }
      case 'route':
        return ui.ask || !model || !origin ? (
          <AskStrip
            key="ask"
            {...strip}
            trouble={ui.ask === 'choose' ? null : trouble}
            accuracyM={position?.accuracyM ?? null}
            candidates={ui.ask === 'locate' && gpsStatus === 'ready' && match?.status === 'ambiguous' ? match.candidates : []}
            hubs={hubsNear(graph.hubs, handle?.frame ?? null, stage.viewpoint, ui.goal)}
            onCandidate={(c: GpsCandidate) => answer(originOfCandidate(c, position?.acquiredAtMs ?? null))}
            onHub={(hub: HubPoint) => answer(originOfHub(hub))}
            onLocate={() => {
              setUi({ ...ui, ask: 'locate' });
              requestGps();
            }}
          />
        ) : (
          <RouteStrip
            key="route"
            {...strip}
            graph={graph}
            model={model}
            step={step}
            clusters={clusters}
            origin={(model.kind === 'refused' ? hereLine : originLine)(origin, hubOf(origin.id) !== undefined, clusters)}
            info={display.info}
            notice={ui.notice}
            canClose={current !== undefined && closureIdsFor(graph, current).length > 0}
            onStep={(next) => {
              say(null);
              toStep(next);
            }}
            onOrigin={() => setUi({ ...ui, ask: 'choose', notice: null })}
            onChangeSkill={openSkill}
            onClosed={closeStep}
            onNotice={act}
            onChoose={choose}
          />
        );
      case 'meetup':
        if (ui.received) {
          const view = arrivalOf(graph, ui.received, today, now);
          return (
            <ArrivalStrip
              key="arrival"
              {...strip}
              view={view}
              wechat={wechat}
              onGo={() => view.goTo && openRoute(view.goTo.hubId)}
              onClose={() => {
                clearHash();
                setUi(IDLE);
              }}
            />
          );
        }
        return (
          <MeetupStrip
            key="meetup"
            {...strip}
            plan={plan}
            insteadOf={plan && plan.hub.id !== ui.hubId ? (hubOf(ui.hubId)?.shortName ?? null) : null}
            more={plans.length > 1}
            setup={setup}
            starts={startChoices}
            editing={ui.editing}
            onNext={() => plan && setUi({ ...ui, hubId: plans[(plans.indexOf(plan) + 1) % plans.length]!.hub.id })}
            onEdit={() => setUi({ ...ui, editing: !ui.editing })}
            onGrade={(squad, grade) => setGrades((g) => ({ ...g, [squad]: grade }))}
            onStart={(squad, id) => setStarts((s) => {
              const [startAId, startBId] = squad === 'A' ? [id, s.startBId] : [s.startAId, id];
              return { startAId, startBId, apart: startAId !== startBId };
            })}
            onTicket={() => {
              if (!plan) return;
              // Without the query: a sender's ?now= must not put the whole group on demo time.
              const page = window.location.origin + window.location.pathname;
              const ticket = issueTicket(graph, plan, { gradeA: setup.squadA.maxGrade, gradeB: setup.squadB.maxGrade }, clock.simulated, page);
              setUi({ kind: 'ticket', ticket });
            }}
          />
        );
      case 'ticket':
        return <MeetupTicket ticket={ui.ticket} wechat={wechat} onClose={() => setUi(IDLE)} />;
      case 'about':
        return (
          <AboutSurface
            statusNote={display.info.statusNote}
            demoMinutes={simulatedMinutes}
            wechat={wechat}
            onRealTime={() => {
              setSimulatedMinutes(null);
              setUi(IDLE);
            }}
          />
        );
    }
  };

  const ticket = ui.kind === 'ticket';
  // Below a sheet that spans the screen there is nothing to see. One that stands on the left hides only the left.
  const until = covered && (!covered.sheet || covered.right > covered.width * 0.9) ? covered.top : null;
  return (
    <div className="overlay">
      <div className="contents" inert={solid}>
        {!ticket && (
          <TopBar
            profile={profile}
            open={ui.kind === 'skill'}
            viewpoint={stage.viewpoint}
            onOpen={openSkill}
            onProfile={(next, done) => {
              setProfile(next);
              setProgress(null);
              if (done) setUi((s) => (s.kind === 'skill' ? s.resume : s));
            }}
            onViewpoint={stage.goTo}
          />
        )}
        {!ticket && ui.kind !== 'skill' && (
          <LandmarksLayer
            frames={stage.frames} handle={handle} fix={position} until={until} except={ui.kind === 'place' ? ui.hubId : null}
            onPlace={openPlace} onViewpoint={stage.goTo}
          />
        )}
      </div>
      <div className="contents" onClickCapture={guard}>
        {content()}
      </div>
      {/* Away, not gone, while the ticket is open: a screenshot of it holds no word of the app. The static SOS of index.html
          still sees data-sos-live and stays away too, and comes back as always when React goes down. */}
      <div className={ticket ? 'hidden' : 'contents'} inert={ticket}>
        <BottomAnchors
          deadline={deadline}
          footnote={footnote}
          onHome={goHome}
          onSos={() => {
            if (gps.lastFix) saveLastFix(gps.lastFix);
            // Whoever needs help is really out there. No demo time comes back after that.
            setSimulatedMinutes(null);
          }}
          onAbout={() => setUi({ kind: 'about' })}
        />
      </div>
    </div>
  );
}

const formatLatest = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')} 是最晚`;
const clearNotice = <S extends UiState>(state: S): S => ('notice' in state ? { ...state, notice: null } : state);
