import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { AttributionControl, Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl';
import type { GeoJSONSource, MapGeoJSONFeature, MapMouseEvent } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { closureIdsForEdge, facilityOf, runSummaryForEdge } from '@/engine/closures';
import type { PisteGrade, SkiGraph } from '@/engine/types';
import { originNodeForPisteEdge, type DestinationItem } from '@/routing/gateDestination';
import { ensureAlpineDemProtocol } from './demProtocol';
import { canGoTo, canStartFrom, FeaturePopover, liftLabel, type PisteClass } from './FeaturePopover';
import { homeView } from './homeView';
import { MapControls, moveCamera, reducedMotion } from './MapControls';
import { addSkiSprite, addSkiSprites } from './skiSprites';
import { createSkiMapStyle, nameHome } from './skiStyle';
import type { InspectedFeature, PisteVisualState, RouteOverlayData, SkiMap3DProps, SkiMapHandle } from './types';

// Before the first map: MapLibre cannot find its worker by itself once the bundler has renamed it.
setWorkerUrl(maplibreWorkerUrl);

const MAX_BOUNDS: [[number, number], [number, number]] = [[6.45, 45.36], [7.2, 45.8]];
const WIDE = '(min-width: 960px)';
const SIDEBAR_PX = 360;
/** How long a lost WebGL context may take to come back. */
const RESTORE_MS = 6000;

declare global {
  interface Window {
    /** Read only, for the automated gesture checks. */
    __ARC_MAP_DEBUG__?: {
      getCamera: () => { center: [number, number]; zoom: number; pitch: number; bearing: number };
      isLoaded: () => boolean;
      /** Where a place is on the screen, on the ground as it is drawn. */
      project: (lngLat: [number, number]) => { x: number; y: number };
      getStyleLayerIds: () => string[];
    };
  }
}

/**
 * MapLibre opens the credits as soon as the first source names one, and on a phone they reach across to SOS. With the
 * compact class already there it takes them for closed; its own button opens them as usual.
 */
function foldCredits(element: HTMLElement): void {
  if (window.innerWidth >= 640) return;
  const credits = element.querySelector('.maplibregl-ctrl-attrib');
  credits?.classList.add('maplibregl-compact');
  credits?.classList.remove('maplibregl-compact-show');
  credits?.removeAttribute('open');
}

/* ------------------------------ what was tapped ---------------------------- */

/** In this order, whatever is drawn on top: a village must win over the piste that runs through it. */
const TAP_LAYERS = [
  ['places-ucpa', 'places-villages', 'places-peaks-major', 'places-peaks-secondary', 'places-pois'],
  ['stations-major', 'stations-minor'],
  ['lifts-tier1-casing', 'lifts-tier2-casing', 'lifts-tier3-casing', 'lift-names-t1', 'lift-names-t2', 'lift-names-t3'],
  ['pistes-casing'],
];
/** Growing boxes, so that of two neighbouring pistes the nearer one is meant. */
const TAP_RADII = [3, 7, 12];

function lookupOf(graph: SkiGraph, destinations: readonly DestinationItem[]) {
  const places = destinations.filter((d) => d.kind === 'home' || d.kind === 'hub' || d.kind === 'village');
  return {
    graph,
    edges: new Map(graph.edges.map((e) => [e.id, e])),
    nodes: new Map(graph.nodes.map((n) => [n.id, n])),
    byEdge: new Map(destinations.flatMap((d) => d.edgeIds.map((id) => [id, d] as const))),
    byNode: new Map(places.map((d) => [d.nodeId, d])),
  };
}
type Lookup = ReturnType<typeof lookupOf>;
type Tap = { lon: number; lat: number };

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const number = (value: unknown): number | null => (typeof value === 'number' ? value : null);
const pointOf = (hit: MapGeoJSONFeature, tap: Tap): Tap =>
  hit.geometry.type === 'Point' ? { lon: hit.geometry.coordinates[0]!, lat: hit.geometry.coordinates[1]! } : tap;

function inspectPiste({ properties: p }: MapGeoJSONFeature, tap: Tap, { graph, edges, nodes, byEdge }: Lookup): InspectedFeature {
  const id = String(p.id);
  const known = edges.has(id);
  const dest = byEdge.get(id);
  // The whole run, never the few metres under the finger. Unnamed pieces and lines outside the graph stand alone.
  let figures = { lengthM: number(p.lengthM), dropM: number(p.dropM), eleStart: number(p.eleStart), eleEnd: number(p.eleEnd) };
  if (dest) figures = { lengthM: dest.lengthM, dropM: dest.dropM, eleStart: dest.eleStart, eleEnd: dest.eleEnd };
  else if (known && text(p.name) !== null) {
    const run = runSummaryForEdge(graph, id);
    const ele = (nodeId: string) => nodes.get(nodeId)?.ele ?? null;
    figures = { lengthM: run.totalLengthM, dropM: run.totalDropM, eleStart: ele(run.topNodeId), eleEnd: ele(run.bottomNodeId) };
  }
  return {
    kind: 'piste', id, name: text(p.name) ?? '无名雪道', grade: (text(p.grade) ?? 'unknown') as PisteGrade, ...figures,
    edgeIds: known ? closureIdsForEdge(graph, id) : [], primaryEdgeId: known ? id : null,
    destinationId: dest?.id ?? null, nodeId: originNodeForPisteEdge(graph, id), ...tap,
  };
}

function inspectLift(p: Record<string, unknown>, tap: Tap, { graph, edges, byEdge }: Lookup): InspectedFeature {
  const id = String(p.id);
  const edge = edges.get(id);
  return {
    kind: 'lift', id, name: text(p.name) ?? '无名缆车', aerialway: text(p.aerialway), eleStart: number(p.eleMin), eleEnd: number(p.eleMax),
    lengthM: number(p.lengthM), edgeIds: edge ? closureIdsForEdge(graph, id) : [], primaryEdgeId: edge?.id ?? null,
    destinationId: byEdge.get(id)?.id ?? null, nodeId: edge?.from ?? null, note: text(p.note),
    closesAt: edge?.closesAt ?? null, closesAtVerified: edge?.closesAtVerified ?? false, ...tap,
  };
}

const STATION_ROLE: Readonly<Record<string, string>> = { bottom: '下站', top: '上站', terminal: '车站' };

/** The card of its lift, seen from one end. Only the bottom is where the directory sends people. */
function inspectStation(map: MapLibreMap, hit: MapGeoJSONFeature, tap: Tap, lookup: Lookup): InspectedFeature {
  const p = hit.properties;
  const liftId = String(p.liftId);
  const drawn = map.querySourceFeatures('lifts', { filter: ['==', ['get', 'id'], liftId] })[0]?.properties;
  const lift = inspectLift(drawn ?? { id: liftId, name: p.liftName, aerialway: p.aerialway }, pointOf(hit, tap), lookup);
  return {
    ...lift, kind: 'station', id: `${liftId}:${p.role}`, subtitle: `${liftLabel(lift.aerialway)} ${STATION_ROLE[String(p.role)] ?? '车站'}`,
    eleM: number(p.eleDisplayM), showEle: true, nodeId: text(p.nodeId), destinationId: p.role === 'bottom' ? lift.destinationId : null,
  };
}

function inspectPlace(hit: MapGeoJSONFeature, tap: Tap, { byNode }: Lookup): InspectedFeature {
  const p = hit.properties;
  const nodeId = text(p.nodeId);
  const dest = nodeId === null ? undefined : byNode.get(nodeId);
  // The notes of villages carry heights that contradict the signs on site; the directory has the checked words.
  const subtitle = p.kind === 'peak' ? '山峰' : (dest?.subtitle ?? (p.kind === 'poi' ? text(p.note) : null));
  return {
    kind: 'place', id: String(p.id), name: String(p.name), ...(subtitle !== null && { subtitle }), eleM: number(p.eleDisplayM), showEle: p.showEle === true,
    edgeIds: [], destinationId: dest?.id ?? null, nodeId, ...pointOf(hit, tap),
  };
}

/** The best match first, one for each kind of thing under the finger. */
function inspectAt(map: MapLibreMap, { point, lngLat }: MapMouseEvent, lookup: Lookup): InspectedFeature[] {
  const tap = { lon: lngLat.lng, lat: lngLat.lat };
  return TAP_LAYERS.flatMap((layers, rank) => {
    for (const r of TAP_RADII) {
      const hit = map.queryRenderedFeatures([[point.x - r, point.y - r], [point.x + r, point.y + r]], { layers })[0];
      if (!hit) continue;
      if (rank === 0) return [inspectPlace(hit, tap, lookup)];
      if (rank === 1) return [inspectStation(map, hit, tap, lookup)];
      return [rank === 2 ? inspectLift(hit.properties, tap, lookup) : inspectPiste(hit, tap, lookup)];
    }
    return [];
  });
}

/* ------------------------------ what is drawn ------------------------------ */

const STRENGTH: Record<PisteVisualState, number> = { normal: 0, dim: 1, over_limit: 2, trap: 3, route: 4, active: 5, closed: 6 };
type LineState = { vis: PisteVisualState; down: boolean };
type LineStates = Map<string, LineState>;

/** The states of the parent with the route on top. A closed line stays closed, whatever leads over it. */
function statesOf(states: ReadonlyMap<string, PisteVisualState>, route: RouteOverlayData | null, kind: 'piste' | 'lift', edges: Lookup['edges']): LineStates {
  const out: LineStates = new Map();
  const put = (edgeId: string, vis: PisteVisualState, onRoute: boolean) => {
    // Both directions of a lift are one line on the map.
    const id = kind === 'lift' ? facilityOf(edgeId) : edgeId;
    const down = kind === 'lift' && onRoute && id !== edgeId;
    const before = out.get(id);
    if (!before) out.set(id, { vis, down });
    else out.set(id, { vis: STRENGTH[vis] > STRENGTH[before.vis] ? vis : before.vis, down: down || before.down });
  };
  for (const [id, vis] of states) if (vis !== 'normal') put(id, vis, vis === 'route' || vis === 'active');
  const onMap = (id: string) => edges.get(id)?.kind === kind;
  for (const id of route?.edgeIds ?? []) if (onMap(id)) put(id, 'route', true);
  for (const id of route?.activeStepEdgeIds ?? []) if (onMap(id)) put(id, 'active', true);
  return out;
}

function applyStates(map: MapLibreMap, source: 'pistes' | 'lifts', before: LineStates, next: LineStates): void {
  for (const [id, state] of next) {
    const old = before.get(id);
    if (old?.vis !== state.vis || old.down !== state.down) map.setFeatureState({ source, id }, state);
  }
  for (const id of before.keys()) if (!next.has(id)) map.removeFeatureState({ source, id });
}

type Data = Exclude<Parameters<GeoJSONSource['setData']>[0], string>;
type Feature = Extract<Data, { type: 'Feature' }>;
const feature = (geometry: Feature['geometry'], properties: Record<string, unknown>): Feature => ({ type: 'Feature', geometry, properties });
const point = (at: { lon: number; lat: number }): Feature['geometry'] => ({ type: 'Point', coordinates: [at.lon, at.lat] });
const setFeatures = (map: MapLibreMap, source: string, features: Feature[]) =>
  void map.getSource<GeoJSONSource>(source)?.setData({ type: 'FeatureCollection', features });

/** Our letters end at U+01FF; Chinese comes from the phone. An arrow or a curly quote would ask for a file that is not there. */
const printable = (label: string) => label.replace(/[\u2018\u2019]/g, "'").replace(/[^\u0020-\u01ff\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]+/g, ' ').trim();

function routeFeatures(route: RouteOverlayData | null): Feature[] {
  if (!route) return [];
  const first = route.stepMarkers.some((m) => m.index === 0) ? 1 : 0;
  const end = (role: 'start' | 'end', at: RouteOverlayData['origin']) => (at ? [feature(point(at), { role, text: printable(at.label) })] : []);
  return [
    ...route.transferLines.filter((l) => l.coords.length > 1).map((l) => feature({ type: 'LineString', coordinates: l.coords }, { role: 'transfer', kind: l.kind })),
    ...route.stepMarkers.map((m) => feature(point(m), { role: 'step', active: m.active, text: /^\d{1,2}$/.test(m.label) ? m.label : String(m.index + first) })),
    ...end('start', route.origin),
    ...end('end', route.destination),
  ];
}

function gpsFeatures(fix: SkiMap3DProps['gpsFix']): Feature[] {
  if (!fix) return [];
  const [north, east] = [fix.accuracyM / 111_195, fix.accuracyM / (111_195 * Math.cos((fix.lat * Math.PI) / 180))];
  const ring = Array.from({ length: 65 }, (_, i) => {
    const angle = ((i % 64) / 64) * 2 * Math.PI;
    return [fix.lon + east * Math.cos(angle), fix.lat + north * Math.sin(angle)];
  });
  return [feature({ type: 'Polygon', coordinates: [ring] }, { role: 'accuracy' }), feature(point(fix), { role: 'dot' })];
}

/* ------------------------------ the component ------------------------------ */

/**
 * Worst first, in the order in which it matters to someone about to push off. `safe` before `unreachable`: like the gate,
 * a side branch that nothing leads to does not take away the run.
 */
const WORST: readonly PisteClass[] = ['trap', 'over_limit', 'closed', 'safe', 'unreachable'];
const PICK_WORD = { origin: '起点', destination: '终点' } as const;

export const SkiMap3D = forwardRef<SkiMapHandle, SkiMap3DProps>(function SkiMap3D(props, ref) {
  const { pisteStates, liftStates, routeOverlay, gpsFix, gpsStatus, sidebarOpen, pickMode, pisteClassById, closedEdgeIds, graph, destinations } = props;
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  /** Counts how often the style came up. 0 = there is none now. A new one knows nothing of what was drawn before. */
  const [styleRun, setStyleRun] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<'unsupported' | 'lost' | null>(null);
  const [selected, setSelected] = useState<InspectedFeature | null>(null);
  const [missedPick, setMissedPick] = useState(false);

  const lookup = useMemo(() => lookupOf(graph, destinations), [graph, destinations]);

  /* ---------- One map, once ---------- */

  const onTap = useRef<(event: MapMouseEvent) => void>(() => {});
  useEffect(() => {
    onTap.current = (event) => {
      const found = inspectAt(event.target, event, lookup);
      if (pickMode !== null) {
        const pick = found.find(pickMode === 'origin' ? canStartFrom : canGoTo);
        setMissedPick(!pick);
        if (pick) props.onPickFeature(pick, pickMode);
        return;
      }
      setSelected(found[0] ?? null);
      if (found.length === 0) props.onMapTapBlank?.();
    };
  });

  /** Where the last map stood when its WebGL context was taken away. */
  const resume = useRef<{ center: [number, number]; zoom: number; pitch: number; bearing: number } | null>(null);
  useEffect(() => {
    if (!container.current) return;
    const element = container.current;
    let made: MapLibreMap;
    try {
      const base = import.meta.env.BASE_URL;
      ensureAlpineDemProtocol(base);
      made = new MapLibreMap({
        container: element, style: createSkiMapStyle(base), ...(resume.current ?? homeView(element.clientHeight)),
        minZoom: 11.2, maxZoom: 17.5, maxPitch: 72, bearingSnap: 0, maxBounds: MAX_BOUNDS,
        cooperativeGestures: false, attributionControl: false, pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        locale: { 'Map.Title': 'Les Arcs 3D 滑雪地图', 'AttributionControl.ToggleAttribution': '数据来源' },
      });
    } catch (error) {
      console.error(error);
      element.replaceChildren();
      setFailure('unsupported');
      return;
    }
    let runs = 0;
    let waiting = 0;
    /** Once its context was taken, this map is only waiting to be replaced. Nothing may be drawn on it any more. */
    let gone = false;
    const giveUpLater = () => {
      window.clearTimeout(waiting);
      waiting = window.setTimeout(() => (document.hidden ? giveUpLater() : setFailure('lost')), RESTORE_MS);
    };
    made.addControl(new AttributionControl({ compact: true }), 'bottom-right');
    foldCredits(element);
    made.on('style.load', () => {
      if (gone) return;
      addSkiSprites(made);
      setStyleRun(++runs);
    });
    made.on('styleimagemissing', ({ id }) => addSkiSprite(made, id));
    const camera = () => ({ center: made.getCenter().toArray() as [number, number], zoom: made.getZoom(), pitch: made.getPitch(), bearing: made.getBearing() });
    // Phones take the context away from apps in the background. MapLibre 6.23 brings the map back by itself, but the
    // ground then comes out black and without pistes. A new map in the same place is right, and as quick.
    made.on('webglcontextlost', () => {
      gone = true;
      resume.current = camera();
      setStyleRun(0);
      giveUpLater();
    });
    made.on('webglcontextrestored', () => {
      setFailure(null);
      setAttempt((n) => n + 1);
    });
    made.on('click', (event) => onTap.current(event));
    window.__ARC_MAP_DEBUG__ = {
      getCamera: camera,
      isLoaded: () => made.loaded(),
      project: (lngLat) => { const { x, y } = made.project(lngLat); return { x, y }; },
      getStyleLayerIds: () => made.getLayersOrder(),
    };
    setMap(made);
    return () => {
      window.clearTimeout(waiting);
      delete window.__ARC_MAP_DEBUG__;
      setMap(null);
      setStyleRun(0);
      made.remove();
    };
  }, [attempt]);

  /* ---------- What is on it ---------- */

  const applied = useRef<{ run: number; pistes: LineStates; lifts: LineStates }>({ run: 0, pistes: new Map(), lifts: new Map() });
  useEffect(() => {
    if (!map || styleRun === 0) {
      applied.current = { run: 0, pistes: new Map(), lifts: new Map() };
      return;
    }
    const before = applied.current.run === styleRun ? applied.current : { pistes: new Map(), lifts: new Map() };
    const pistes = statesOf(pisteStates, routeOverlay, 'piste', lookup.edges);
    const lifts = statesOf(liftStates, routeOverlay, 'lift', lookup.edges);
    applyStates(map, 'pistes', before.pistes, pistes);
    applyStates(map, 'lifts', before.lifts, lifts);
    applied.current = { run: styleRun, pistes, lifts };
  }, [map, styleRun, pisteStates, liftStates, routeOverlay, lookup]);

  useEffect(() => {
    if (!map || styleRun === 0) return;
    setFeatures(map, 'active-route', routeFeatures(routeOverlay));
    // A pin on the door of UCPA brings the name along and always has room for it. The house keeps its mark, not a second name.
    const home = destinations.find((d) => d.kind === 'home')?.name;
    const named = [routeOverlay?.origin, routeOverlay?.destination].some((pin) => pin?.label === home);
    nameHome(map, !named);
  }, [map, styleRun, routeOverlay, destinations]);
  useEffect(() => {
    if (map && styleRun > 0) setFeatures(map, 'gps', gpsFeatures(gpsFix));
  }, [map, styleRun, gpsFix]);

  /* ---------- Camera ---------- */

  // What the open drawer covers belongs to no view. Every move names it: one that did not would stop the padding half way.
  const room = useCallback(() => ({ left: sidebarOpen && window.matchMedia(WIDE).matches ? SIDEBAR_PX : 0, top: 0, right: 0, bottom: 0 }), [sidebarOpen]);
  useEffect(() => {
    if (!map) return;
    const wide = window.matchMedia(WIDE);
    const makeRoom = () => {
      if (map.getPadding().left !== room().left) moveCamera(map, { padding: room() }, 260);
    };
    makeRoom();
    wide.addEventListener('change', makeRoom);
    return () => wide.removeEventListener('change', makeRoom);
  }, [map, room]);

  // The newest `room`, so that the handle stays the same object while the drawer opens and closes.
  const roomNow = useRef(room);
  roomNow.current = room;
  // No handle without a map: whoever holds one can move it.
  useImperativeHandle<SkiMapHandle | null, SkiMapHandle | null>(
    ref,
    () =>
      map && {
        flyTo: ({ lon, lat, ...camera }) => {
          const [[west, south], [east, north]] = MAX_BOUNDS;
          // A phone in Paris is no reason to push the map against its edge.
          if (lon < west || lon > east || lat < south || lat > north) return;
          const wanted = Object.fromEntries(Object.entries(camera).filter(([, value]) => value !== undefined));
          const target = { center: [lon, lat] as [number, number], ...wanted, padding: roomNow.current() };
          if (reducedMotion()) map.jumpTo(target);
          else map.flyTo({ ...target, maxDuration: 1800 });
        },
        fitBounds: (bounds, { padding = 64 } = {}) => {
          const free = roomNow.current();
          const around = { left: free.left + padding, top: padding, right: padding, bottom: padding };
          const camera = map.cameraForBounds(bounds, { padding: around, absolutePadding: true, bearing: map.getBearing(), maxZoom: 15.5 });
          if (camera) moveCamera(map, { ...camera, padding: free }, 900);
        },
      },
    [map],
  );

  /* ---------- Choosing a place on the map ---------- */

  useEffect(() => {
    setMissedPick(false);
    if (pickMode === null) return;
    setSelected(null);
  }, [pickMode]);
  useEffect(() => {
    if (map) map.getCanvas().style.cursor = pickMode === null ? '' : 'crosshair';
  }, [map, pickMode]);

  const closeCard = useCallback(() => {
    setSelected(null);
    // The keyboard goes back to where it came from, not to the top of the page.
    map?.getCanvas().focus({ preventScroll: true });
  }, [map]);
  const classes = new Set(selected?.kind === 'piste' ? selected.edgeIds.map((id) => pisteClassById.get(id)) : []);

  if (failure !== null) {
    return (
      // Its own key: React would otherwise reuse the element that MapLibre has filled, dead canvas and all.
      <div key="notice" className="absolute inset-0 flex flex-col items-center justify-center bg-alabaster px-[24px] pb-[72px] text-ink">
        <div role="alert" className="max-w-[360px]">
          <h1 className="text-tight font-bold">{failure === 'unsupported' ? '这个浏览器打不开 3D 地图' : '3D 地图中断了'}</h1>
          <p className="mt-[8px]">{failure === 'unsupported' ? 'WebGL2 不可用。更新系统，或换 Safari、Chrome 的新版本再打开。' : '手机收回了地图用的显存。'}</p>
          <p className="mt-[8px]">需要救援，点左下角的 SOS。</p>
          {failure === 'lost' && (
            <button
              type="button"
              className="mt-[16px] min-h-[44px] bg-ink px-[18px] font-bold text-alabaster"
              onClick={() => {
                setFailure(null);
                setAttempt((n) => n + 1);
              }}
            >
              重新打开地图
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div key="map" className="absolute inset-0 overflow-hidden">
      <div
        ref={container}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none' }}
      />
      <MapControls map={map} gpsStatus={gpsStatus} sidebarOpen={sidebarOpen} onRequestGps={props.onRequestGps} />
      {/* What to tap, and the way out, stand in the bar of the sidebar above this. */}
      {pickMode !== null && missedPick && (
        <p
          role="alert"
          className="absolute left-[14px] z-[4] border border-ink/18 bg-alabaster px-[14px] py-[8px] text-ink"
          style={{ top: 'calc(max(env(safe-area-inset-top, 0px) + 12px, 14px) + 56px)' }}
        >
          不能作为{PICK_WORD[pickMode]}，换一处
        </p>
      )}
      {selected && pickMode === null && (
        <FeaturePopover
          feature={selected}
          pisteClass={WORST.find((c) => classes.has(c)) ?? null}
          trapHint={selected.edgeIds.some((id) => props.trapHintIds.has(id))}
          closedEdgeIds={closedEdgeIds}
          sidebarOpen={sidebarOpen}
          onClose={closeCard}
          onGoTo={(f) => { closeCard(); props.onGoToFeature(f); }}
          onSetOrigin={(f) => { closeCard(); props.onSetOriginFeature(f); }}
          onMarkClosed={props.onMarkClosed}
          onReopenClosed={props.onReopenClosed}
          onChooseLevel={props.onChooseLevel}
        />
      )}
    </div>
  );
});

export default SkiMap3D;
