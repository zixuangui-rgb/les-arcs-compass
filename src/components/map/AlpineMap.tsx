/// <reference types="vite/client" />
/**
 * The mountain, drawn in the 1200 x 1205 pixel space of src/data/map-bounds.json.
 *
 * Two SVG sheets sit on one stage. While fingers move, only the stage gets a CSS
 * transform, so the GPU slides a finished picture. When they rest, the camera is
 * written into the SVG and the lines are drawn sharp again. Labels are HTML and
 * follow the camera on their own, so they never blur or scale.
 */
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react';
import mapBounds from '@/data/map-bounds.json';
import { facilityOf, groupClosedEdges } from '@/engine/closures';
import { HOME_HUB } from '@/engine/router';
import type {
  DisplayLift,
  DisplayPiste,
  HubPoint,
  PisteGrade,
  RouteResult,
  SkiDisplay,
  SkiEdge,
  SkiGraph,
  SkiNode,
} from '@/engine/types';
import { CloseIcon, CompassRoseSvg, LocateIcon, MeetupIcon, UcpaChaletIcon } from '@/components/icons/AlpineIcons';
import type { SkiProfile } from '@/components/shell/ProfileSheet';
import { FeatureDrawerCard, formatMetres, pisteLimit, SUMMIT_ELE } from './FeatureDrawerCard';

/* ------------------------------------------------------------------ */
/* Public contract                                                     */
/* ------------------------------------------------------------------ */

export type DisplayData = SkiDisplay;

export type MapLayerMode = 'zones' | 'safe' | 'all';

export type MapSelection =
  | { kind: 'piste'; id: string }
  | { kind: 'lift'; id: string }
  | { kind: 'hub'; id: string }
  | { kind: 'zone'; id: string }
  | null;

export interface AlpineMapProps {
  display: DisplayData;
  graph: SkiGraph;
  profile: SkiProfile;
  layerMode: MapLayerMode;
  onLayerModeChange: (mode: MapLayerMode) => void;
  activeRoute?: RouteResult | null;
  /** Squad B, when two groups head for the same meeting point. */
  secondaryRoute?: RouteResult | null;
  /** Index into activeRoute.steps; the camera follows it. */
  activeStepIndex?: number | null;
  /** Hub id, or any graph node id. */
  currentHubId?: string | null;
  gpsPosition?: { lat: number; lon: number; accuracyM: number } | null;
  closedEdgeIds: string[];
  /** Edge id -> 'HH:mm' of the sighting. */
  closedAtByEdge?: Record<string, string>;
  onToggleClosedEdge: (edgeId: string) => void;
  /** A whole run or lift in one update. Falls back to onToggleClosedEdge. */
  onToggleClosedEdges?: (edgeIds: string[]) => void;
  onPickOrigin: (hubOrNodeId: string, label: string) => void;
  onPickDestination: (hubOrNodeId: string, label: string) => void;
  onRequestGps: () => void;
  gpsStatus?: 'idle' | 'locating' | 'ready' | 'error';
  /** Why there is no position. Without it the map uses its own words. */
  gpsError?: string | null;
  onDismissGpsError?: () => void;
  /** A card opened or closed. Hosts shrink their sheet to `peek`, so the card has room. */
  onMapFeatureSelect?: (hasSelection: boolean) => void;
  /** Each new value closes the card, e.g. when a sheet opens. */
  selectionResetKey?: number;
  /** The half sheet hides the lower part of the map. */
  sheetOpen?: boolean;
  /** The sheet is down to its smallest size and hides only a strip. */
  sheetPeeking?: boolean;
  /** Map pixels. Change `key` to fly there again. */
  focusTarget?: { x: number; y: number; zoom?: number; key: number } | null;
}

/* ------------------------------------------------------------------ */
/* Geometry                                                            */
/* ------------------------------------------------------------------ */

interface XY {
  x: number;
  y: number;
}
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const MAP_W = mapBounds.width;
const MAP_H = mapBounds.height;
const EARTH_R = 6378137;

/** Web Mercator, the same formula scripts/build-ski-graph.ts uses. */
function project(lat: number, lon: number): XY {
  const mx = (EARTH_R * lon * Math.PI) / 180;
  const my = EARTH_R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return {
    x: ((mx - mapBounds.minMercX) / (mapBounds.maxMercX - mapBounds.minMercX)) * MAP_W,
    y: ((mapBounds.maxMercY - my) / (mapBounds.maxMercY - mapBounds.minMercY)) * MAP_H,
  };
}

const onSheet = ({ x, y }: XY) => x >= 0 && y >= 0 && x <= MAP_W && y <= MAP_H;

function pathOf(pts: readonly number[]): string {
  if (pts.length < 4) return '';
  let d = `M${pts[0]} ${pts[1]}`;
  for (let i = 2; i + 1 < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`;
  return d;
}

function lengthOf(pts: readonly number[]): number {
  let sum = 0;
  for (let i = 2; i + 1 < pts.length; i += 2) {
    sum += Math.hypot(pts[i]! - pts[i - 2]!, pts[i + 1]! - pts[i - 1]!);
  }
  return sum;
}

/** Visits points along a line: at `first`, then every `step`. (ux, uy) is the heading. */
function along(
  pts: readonly number[],
  first: number,
  step: number,
  visit: (x: number, y: number, ux: number, uy: number) => void,
): void {
  let next = first;
  let done = 0;
  for (let i = 2; i + 1 < pts.length; i += 2) {
    const x0 = pts[i - 2]!;
    const y0 = pts[i - 1]!;
    const len = Math.hypot(pts[i]! - x0, pts[i + 1]! - y0);
    if (len === 0) continue;
    const ux = (pts[i]! - x0) / len;
    const uy = (pts[i + 1]! - y0) / len;
    while (next <= done + len) {
      visit(x0 + ux * (next - done), y0 + uy * (next - done), ux, uy);
      next += step;
    }
    done += len;
  }
}

function midOf(pts: readonly number[]): XY | null {
  let mid: XY | null = null;
  along(pts, lengthOf(pts) / 2, Infinity, (x, y) => {
    mid = { x, y };
  });
  return mid ?? (pts.length >= 2 ? { x: pts[0]!, y: pts[1]! } : null);
}

function distanceTo(pts: readonly number[], p: XY): number {
  let best = Infinity;
  for (let i = 2; i + 1 < pts.length; i += 2) {
    const ax = pts[i - 2]!;
    const ay = pts[i - 1]!;
    const dx = pts[i]! - ax;
    const dy = pts[i + 1]! - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / len2));
    best = Math.min(best, Math.hypot(p.x - ax - t * dx, p.y - ay - t * dy));
  }
  return best;
}

function boxOf(...lines: (readonly number[])[]): Box | null {
  const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const pts of lines) {
    for (let i = 0; i + 1 < pts.length; i += 2) {
      box.x0 = Math.min(box.x0, pts[i]!);
      box.x1 = Math.max(box.x1, pts[i]!);
      box.y0 = Math.min(box.y0, pts[i + 1]!);
      box.y1 = Math.max(box.y1, pts[i + 1]!);
    }
  }
  return box.x0 <= box.x1 ? box : null;
}

const joinBoxes = (a: Box | null, b: Box | null): Box | null =>
  a && b
    ? {
        x0: Math.min(a.x0, b.x0),
        y0: Math.min(a.y0, b.y0),
        x1: Math.max(a.x1, b.x1),
        y1: Math.max(a.y1, b.y1),
      }
    : (a ?? b);

/* ------------------------------------------------------------------ */
/* Lookup tables                                                       */
/* ------------------------------------------------------------------ */

interface Geo {
  pistes: Map<string, DisplayPiste>;
  lifts: Map<string, DisplayLift>;
  edges: Map<string, SkiEdge>;
  nodes: Map<string, SkiNode>;
  hubs: (HubPoint & XY)[];
  /** By display polyline. A tap then measures only the few lines around it. */
  boxes: Map<readonly number[], Box>;
}

function buildGeo(display: SkiDisplay, graph: SkiGraph): Geo {
  const boxes = new Map<readonly number[], Box>();
  for (const { pts } of [...display.pistes, ...display.lifts]) {
    const box = boxOf(pts);
    if (box) boxes.set(pts, box);
  }
  return {
    boxes,
    pistes: new Map(display.pistes.map((p) => [p.id, p])),
    lifts: new Map(display.lifts.map((l) => [l.id, l])),
    edges: new Map(graph.edges.map((e) => [e.id, e])),
    nodes: new Map(graph.nodes.map((n) => [n.id, n])),
    hubs: graph.hubs.map((h) => ({ ...h, ...project(h.lat, h.lon) })),
  };
}

/** Pixels of one graph edge in travel direction. Walks and buses are straight lines. */
function edgePoints(geo: Geo, edgeId: string): readonly number[] {
  const facility = facilityOf(edgeId);
  const piste = geo.pistes.get(facility);
  if (piste) return piste.pts;
  const lift = geo.lifts.get(facility);
  if (lift) {
    if (!edgeId.includes('~')) return lift.pts;
    const down: number[] = [];
    for (let i = lift.pts.length - 2; i >= 0; i -= 2) down.push(lift.pts[i]!, lift.pts[i + 1]!);
    return down;
  }
  const edge = geo.edges.get(edgeId);
  const from = edge && geo.nodes.get(edge.from);
  const to = edge && geo.nodes.get(edge.to);
  if (!from || !to) return [];
  const a = project(from.lat, from.lon);
  const b = project(to.lat, to.lon);
  return [a.x, a.y, b.x, b.y];
}

/* ------------------------------------------------------------------ */
/* Zoom bands                                                          */
/* ------------------------------------------------------------------ */

/** Detail changes in four steps, so React only renders when a step is crossed. */
type Band = 0 | 1 | 2 | 3;

const bandOf = (s: number): Band => (s < 0.75 ? 0 : s < 1.7 ? 1 : s < 3 ? 2 : 3);
/** Smallest scale in the band: labels that fit here fit everywhere in it. */
const FLOOR: Record<Band, number> = { 0: 0.32, 1: 0.75, 2: 1.7, 3: 3 };
/** Typical scale in the band, for ticks and arrows baked into paths. */
const TYPICAL: Record<Band, number> = { 0: 0.42, 1: 1.1, 2: 2.2, 3: 3.8 };
const PISTE_WIDTH: Record<Band, number> = { 0: 1.8, 1: 2.8, 2: 3.8, 3: 4.6 };
const LIFT_WIDTH: Record<Band, number> = { 0: 1.4, 1: 1.7, 2: 2, 3: 2.2 };

/* ------------------------------------------------------------------ */
/* Camera                                                              */
/* ------------------------------------------------------------------ */

interface Camera {
  tx: number;
  ty: number;
  s: number;
}

interface CameraElements {
  stage: HTMLElement;
  sheets: SVGSVGElement[];
  worlds: SVGGElement[];
  overlay: HTMLElement;
  scaleBar: HTMLElement | null;
  scaleText: HTMLElement | null;
}

/** Everything skiable, plus the funicular down to the valley. */
const HOME_BOX: Box = { x0: 40, y0: 30, x1: 1110, y1: 960 };
const MAX_SCALE = 5;
/** Extra picture on each side, as a share of the viewport. */
const OVERSCAN = 0.5;
/** Clears the status bar. */
const TOP_INSET = 64;
const BOTTOM_INSET = 64;
/** Share of the map covered by the half sheet. */
const SHEET_SHARE = 0.52;
/** What the `peek` sheet covers, in rem: its 9.25 minus the 3.5 the map already leaves free. */
const PEEK_COVER_REM = 5.75;
/** Room a route needs above and below its own line. Flags stand on top of their point. */
const ROUTE_TOP_PAD = 78;
const ROUTE_BOTTOM_PAD = 28;
/** Label plus stem of a FlagPin. */
const FLAG_HEIGHT = 44;
const SCALE_STEPS = [1000, 500, 200, 100, 50];
const SCALE_BAR_MAX = 90;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

class MapCamera {
  cam: Camera = { tx: 0, ty: 0, s: FLOOR[0] };
  w = 0;
  h = 0;
  /** Pixels hidden at the bottom by the sheet or a card. */
  bottomInset = 0;
  metresPerPx = 1;
  /** Fingers are down. A new band would make React redraw the mountain in the middle of a pinch. */
  holding = false;
  onBand: (band: Band) => void = () => {};

  /** Top padding of the last fitted route. Panning limits must leave room for it. */
  private routeTop = 0;
  private drawn: Camera = { tx: 0, ty: 0, s: 1 };
  private els: CameraElements | null = null;
  private markers: { el: HTMLElement; x: number; y: number }[] = [];
  private motion = 0;
  private frame = 0;
  private timer = 0;

  attach(els: CameraElements): void {
    this.els = els;
  }

  detach(): void {
    this.stop();
    window.clearTimeout(this.timer);
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.els = null;
    this.markers = [];
  }

  resize(w: number, h: number): void {
    if (!this.els || w === 0 || h === 0) return;
    const first = this.w === 0;
    const centre = this.toWorld(this.w / 2, this.h / 2);
    this.stop();
    this.w = w;
    this.h = h;
    for (const svg of this.els.sheets) {
      svg.setAttribute('width', String(w * (1 + 2 * OVERSCAN)));
      svg.setAttribute('height', String(h * (1 + 2 * OVERSCAN)));
      svg.style.left = `${-w * OVERSCAN}px`;
      svg.style.top = `${-h * OVERSCAN}px`;
    }
    this.cam = first
      ? this.fit(HOME_BOX, 6, 1)
      : this.clamped({
          s: this.cam.s,
          tx: w / 2 - centre.x * this.cam.s,
          ty: h / 2 - centre.y * this.cam.s,
        });
    this.commit();
  }

  toWorld(px: number, py: number): XY {
    return { x: (px - this.cam.tx) / this.cam.s, y: (py - this.cam.ty) / this.cam.s };
  }

  toScreen(p: XY): XY {
    return { x: p.x * this.cam.s + this.cam.tx, y: p.y * this.cam.s + this.cam.ty };
  }

  private get hidden(): number {
    return Math.max(BOTTOM_INSET, this.bottomInset);
  }

  private get homeScale(): number {
    return Math.min(
      (this.w - 12) / (HOME_BOX.x1 - HOME_BOX.x0),
      (this.h - TOP_INSET - BOTTOM_INSET) / (HOME_BOX.y1 - HOME_BOX.y0),
    );
  }

  /** Camera that shows a box inside the part of the map nobody covers. */
  fit(box: Box, padX: number, maxScale: number, top = TOP_INSET, bottom = this.hidden, minShare = 0.55): Camera {
    const availW = Math.max(80, this.w - 2 * padX);
    const availH = Math.max(80, this.h - top - bottom);
    const s = clamp(
      Math.min(availW / Math.max(1, box.x1 - box.x0), availH / Math.max(1, box.y1 - box.y0)),
      this.homeScale * minShare,
      maxScale,
    );
    return this.centredOn({ x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }, s, top, bottom);
  }

  /** Like `fit`, with room for the flags. A long route behind a half sheet may shrink further than usual. */
  fitToRoute(box: Box, maxScale: number, topPad = ROUTE_TOP_PAD, bottomPad = ROUTE_BOTTOM_PAD): Camera {
    this.routeTop = Math.max(ROUTE_TOP_PAD, topPad);
    return this.fit(box, 48, maxScale, this.routeTop, this.hidden + bottomPad, 0.35);
  }

  centredOn(p: XY, s: number, top = TOP_INSET, bottom = this.hidden): Camera {
    const middle = top + Math.max(80, this.h - top - bottom) / 2;
    return this.clamped({ s, tx: this.w / 2 - p.x * s, ty: middle - p.y * s });
  }

  /** The sheet may slide a little past the frame, never out of it. */
  private clamped({ tx, ty, s }: Camera): Camera {
    const axis = (t: number, view: number, size: number, start: number, end: number) => {
      const lo = view - size - end;
      return lo > start ? (lo + start) / 2 : clamp(t, lo, start);
    };
    const side = this.w * 0.25;
    return {
      s,
      tx: axis(tx, this.w, MAP_W * s, side, side),
      ty: axis(ty, this.h, MAP_H * s, Math.max(TOP_INSET + 60, this.routeTop), this.hidden + 60),
    };
  }

  panBy(dx: number, dy: number): void {
    this.cam = this.clamped({ ...this.cam, tx: this.cam.tx + dx, ty: this.cam.ty + dy });
    this.schedule();
  }

  private zoomed(px: number, py: number, factor: number): Camera {
    const from = this.cam;
    // A fitted long route may start out below the usual minimum: never jump up from there.
    const min = Math.min(this.homeScale * 0.85, from.s);
    const s = clamp(from.s * factor, min, MAX_SCALE);
    const k = s / from.s;
    return this.clamped({ s, tx: px - (px - from.tx) * k, ty: py - (py - from.ty) * k });
  }

  zoomAt(px: number, py: number, factor: number): void {
    this.cam = this.zoomed(px, py, factor);
    this.schedule();
  }

  zoomTo(px: number, py: number, factor: number): void {
    this.fly(this.zoomed(px, py, factor), 240);
  }

  zoomStep(factor: number): void {
    this.zoomTo(this.w / 2, (TOP_INSET + this.h - this.hidden) / 2, factor);
  }

  home(): void {
    this.fly(this.fit(HOME_BOX, 6, 1));
  }

  focus(p: XY, s: number): void {
    this.fly(this.centredOn(p, clamp(s, this.homeScale, MAX_SCALE)));
  }

  /** Moves only when the point is under the status bar, a card or the edge. */
  reveal(p: XY): void {
    const { x, y } = this.toScreen(p);
    const inside = x > 24 && x < this.w - 24 && y > TOP_INSET && y < this.h - this.hidden - 24;
    if (!inside) this.focus(p, this.cam.s);
  }

  fly(target: Camera, ms = 440): void {
    this.stop();
    if (this.w === 0) return;
    if (prefersReducedMotion()) {
      this.cam = target;
      this.commit();
      return;
    }
    const from = this.cam;
    const [cx, cy] = [this.w / 2, this.h / 2];
    const a = this.toWorld(cx, cy);
    const b = { x: (cx - target.tx) / target.s, y: (cy - target.ty) / target.s };
    const start = performance.now();
    const tick = (now: number) => {
      const t = clamp((now - start) / ms, 0, 1);
      if (t >= 1) {
        this.motion = 0;
        this.cam = target;
        this.commit();
        return;
      }
      const e = 1 - (1 - t) ** 3;
      const s = from.s * (target.s / from.s) ** e;
      this.cam = { s, tx: cx - (a.x + (b.x - a.x) * e) * s, ty: cy - (a.y + (b.y - a.y) * e) * s };
      this.paint();
      this.motion = requestAnimationFrame(tick);
    };
    this.motion = requestAnimationFrame(tick);
  }

  /** Velocity in px per ms. */
  fling(vx: number, vy: number): void {
    this.stop();
    if (prefersReducedMotion() || Math.hypot(vx, vy) < 0.15) {
      this.settle();
      return;
    }
    let last = performance.now();
    const tick = (now: number) => {
      const dt = clamp(now - last, 1, 40);
      last = now;
      const before = this.cam;
      this.cam = this.clamped({ s: before.s, tx: before.tx + vx * dt, ty: before.ty + vy * dt });
      const decay = Math.exp(-dt / 260);
      vx *= decay;
      vy *= decay;
      const stuck = this.cam.tx === before.tx && this.cam.ty === before.ty;
      if (stuck || Math.hypot(vx, vy) < 0.02) {
        this.motion = 0;
        this.commit();
        return;
      }
      this.paint();
      this.motion = requestAnimationFrame(tick);
    };
    this.motion = requestAnimationFrame(tick);
  }

  stop(): void {
    cancelAnimationFrame(this.motion);
    this.motion = 0;
  }

  /** Redraw sharply once nothing has moved for a moment. */
  settle(): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.motion === 0) this.commit();
    }, 110);
  }

  collectMarkers(): void {
    if (!this.els) return;
    this.markers = [...this.els.overlay.querySelectorAll<HTMLElement>('[data-mx]')].map((el) => ({
      el,
      x: Number(el.dataset.mx),
      y: Number(el.dataset.my),
    }));
    this.placeMarkers();
  }

  private schedule(): void {
    if (this.frame !== 0) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  }

  private placeMarkers(): void {
    const { tx, ty, s } = this.cam;
    for (const { el, x, y } of this.markers) {
      el.style.transform = `translate3d(${(x * s + tx).toFixed(1)}px, ${(y * s + ty).toFixed(1)}px, 0)`;
    }
  }

  /** Slides the finished picture; falls back to a redraw when it runs out. */
  private paint(): void {
    if (!this.els) return;
    const { cam, drawn } = this;
    const k = cam.s / drawn.s;
    const x = cam.tx - k * drawn.tx;
    const y = cam.ty - k * drawn.ty;
    const spareX = this.w * OVERSCAN;
    const spareY = this.h * OVERSCAN;
    if (
      k > 2 || k < 0.6 ||
      -x / k < -spareX || (this.w - x) / k > this.w + spareX ||
      -y / k < -spareY || (this.h - y) / k > this.h + spareY
    ) {
      this.commit();
      return;
    }
    this.els.stage.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${k})`;
    this.placeMarkers();
    this.drawScale();
  }

  commit(): void {
    if (!this.els || this.w === 0) return;
    const { tx, ty, s } = this.cam;
    this.drawn = { ...this.cam };
    for (const world of this.els.worlds) {
      world.setAttribute(
        'transform',
        `translate(${tx + this.w * OVERSCAN} ${ty + this.h * OVERSCAN}) scale(${s})`,
      );
    }
    this.els.stage.style.setProperty('--u', String(1 / s));
    this.els.stage.style.transform = 'translate3d(0, 0, 0)';
    this.placeMarkers();
    this.drawScale();
    // Every gesture ends in settle() or fling(), and both commit once more.
    if (!this.holding) this.onBand(bandOf(s));
  }

  /** 1 km when it fits, otherwise the next round number down. */
  private drawScale(): void {
    if (!this.els?.scaleBar || !this.els.scaleText) return;
    const pxPerMetre = this.cam.s / this.metresPerPx;
    const metres = SCALE_STEPS.find((m) => m * pxPerMetre <= SCALE_BAR_MAX) ?? 50;
    this.els.scaleBar.style.width = `${(metres * pxPerMetre).toFixed(1)}px`;
    const text = metres >= 1000 ? `${metres / 1000} km` : `${metres} m`;
    if (this.els.scaleText.textContent !== text) this.els.scaleText.textContent = text;
  }
}

/* ------------------------------------------------------------------ */
/* Line styles                                                         */
/* ------------------------------------------------------------------ */

/** Widths and dashes stay in screen pixels at any zoom. */
const FIXED = { vectorEffect: 'non-scaling-stroke' } as const;

/** Drawn in this order, so easier runs end up on top. */
const GRADE_ORDER: PisteGrade[] = ['unknown', 'natur', 'black', 'red', 'blue', 'green'];

/** docs/04-design-system.md, 1.2: the line pattern alone must tell the grade. */
const PISTE_LINE: Record<PisteGrade, { stroke: string; fill: string; dash?: string; cap: 'butt' | 'round' }> = {
  green: { stroke: 'stroke-piste-green', fill: 'fill-piste-green', dash: '4 6.5', cap: 'round' },
  blue: { stroke: 'stroke-piste-blue', fill: 'fill-piste-blue', cap: 'round' },
  red: { stroke: 'stroke-piste-red', fill: 'fill-piste-red', dash: '7 3', cap: 'butt' },
  black: { stroke: 'stroke-piste-black', fill: 'fill-piste-black', cap: 'round' },
  natur: { stroke: 'stroke-piste-natur', fill: 'fill-piste-natur', dash: '8 3 2 3', cap: 'butt' },
  unknown: { stroke: 'stroke-granite', fill: 'fill-granite', dash: '2 4', cap: 'butt' },
};

/** Enough lifts to remember how the mountain hangs together. */
const SPINE_LIFTS = new Set([
  "Funiculaire Les Arcs' Express",
  'Mont-Blanc',
  'Arpette',
  'Transarc I',
  'Transarc II',
  "Bois de l'Ours",
  'Cabriolet',
  'Varet',
  'Aiguille Rouge',
  'Villaroger',
  'Vallandry',
  'Télévillage',
]);

type LiftLook = 'cable' | 'chair' | 'drag' | 'carpet' | 'muted' | 'closed';

/** [lat, lon] north to south, from sideBoundaries.ridge in data/curated-overrides.json. */
const RIDGE: [number, number][] = [
  [45.594, 6.8154],
  [45.588, 6.815],
  [45.5852, 6.813],
  [45.5814, 6.8155],
  [45.5757, 6.8138],
  [45.5717, 6.8118],
  [45.569, 6.8085],
  [45.5605, 6.806],
  [45.5529, 6.8044],
  [45.5495, 6.804],
  [45.5429, 6.7966],
  [45.538, 6.7966],
];
const RIDGE_PATH = pathOf(
  RIDGE.flatMap(([lat, lon]) => {
    const { x, y } = project(lat, lon);
    return [x, y];
  }),
);
const RIDGE_TAG: XY = { x: 585, y: 450 };

/* ------------------------------------------------------------------ */
/* Terrain                                                             */
/* ------------------------------------------------------------------ */

const FEATHER = 80;

/** The relief fades into the paper instead of ending in a hard edge. */
const Terrain = memo(function Terrain({ uid }: { uid: string }) {
  const fades = [
    { id: 'l', x1: 0, y1: 0, x2: 1, y2: 0, x: -2, y: -2, w: FEATHER, h: MAP_H + 4 },
    { id: 'r', x1: 1, y1: 0, x2: 0, y2: 0, x: MAP_W + 2 - FEATHER, y: -2, w: FEATHER, h: MAP_H + 4 },
    { id: 't', x1: 0, y1: 0, x2: 0, y2: 1, x: -2, y: -2, w: MAP_W + 4, h: FEATHER },
    { id: 'b', x1: 0, y1: 1, x2: 0, y2: 0, x: -2, y: MAP_H + 2 - FEATHER, w: MAP_W + 4, h: FEATHER },
  ];
  return (
    <>
      <defs>
        {fades.map((f) => (
          <linearGradient key={f.id} id={`${uid}-${f.id}`} x1={f.x1} y1={f.y1} x2={f.x2} y2={f.y2}>
            <stop offset="0.06" style={{ stopColor: 'var(--color-parchment)', stopOpacity: 1 }} />
            <stop offset="1" style={{ stopColor: 'var(--color-parchment)', stopOpacity: 0 }} />
          </linearGradient>
        ))}
      </defs>
      <image href={`${import.meta.env.BASE_URL}les-arcs-topo.png`} width={MAP_W} height={MAP_H} />
      {fades.map((f) => (
        <rect key={f.id} x={f.x} y={f.y} width={f.w} height={f.h} fill={`url(#${uid}-${f.id})`} />
      ))}
    </>
  );
});

/** Keeps its size on screen, whatever the zoom. */
function Pin({ x, y, children }: XY & { children: ReactNode }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g style={{ transform: 'scale(var(--u))' }}>{children}</g>
    </g>
  );
}

function PinText({ y, french = true, children }: { y: number; french?: boolean; children: string }) {
  return (
    <text
      y={y}
      textAnchor="middle"
      lang={french ? 'fr' : undefined}
      className="fill-ink stroke-piste-casing"
      strokeWidth={3.5}
      strokeLinejoin="round"
      paintOrder="stroke"
      style={{ fontSize: 'var(--text-micro)', fontWeight: 600 }}
    >
      {children}
    </text>
  );
}

/* ------------------------------------------------------------------ */
/* Which lines are shown                                               */
/* ------------------------------------------------------------------ */

interface Scene {
  /** ghost: above this skier's ceiling. */
  pistes: { piste: DisplayPiste; look: 'open' | 'ghost' | 'closed' }[];
  lifts: { lift: DisplayLift; look: LiftLook }[];
  /** In the overview, runs stay a quiet backdrop. */
  soft: boolean;
}

function buildScene(
  display: SkiDisplay,
  geo: Geo,
  profile: SkiProfile,
  mode: MapLayerMode,
  band: Band,
  closed: ReadonlySet<string>,
): Scene {
  const pistes: Scene['pistes'] =
    mode === 'zones' && band === 0
      ? []
      : display.pistes.map((piste) => {
          const groomed = geo.edges.get(piste.id)?.groomed ?? 'unknown';
          const tooHard =
            mode === 'safe' && (!piste.routable || pisteLimit({ ...piste, groomed }, profile) !== null);
          return { piste, look: closed.has(piste.id) ? 'closed' : tooHard ? 'ghost' : 'open' };
        });

  const lifts: Scene['lifts'] = [];
  for (const lift of display.lifts) {
    if (lift.pts.length < 4) continue;
    if (mode === 'zones' && band === 0 && !SPINE_LIFTS.has(lift.name ?? '')) continue;
    if (lift.liftType === 'magic_carpet' && (band === 0 || mode === 'zones')) continue;
    const drag = lift.liftType === 'drag_lift';
    const look: LiftLook = closed.has(lift.id)
      ? 'closed'
      : lift.liftType === 'unknown' || (drag && mode === 'safe' && profile.avoidDragLifts)
        ? 'muted'
        : drag
          ? 'drag'
          : lift.liftType === 'magic_carpet'
            ? 'carpet'
            : lift.liftType === 'chair_lift'
              ? 'chair'
              : 'cable';
    lifts.push({ lift, look });
  }
  return { pistes, lifts, soft: mode === 'zones' };
}

/* ------------------------------------------------------------------ */
/* Names                                                               */
/* ------------------------------------------------------------------ */

interface MapLabel extends XY {
  key: string;
  text: string;
  kind: 'peak' | 'lift' | 'piste';
  detail?: string;
}

/** Rough width at 13px semibold. */
function textWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += ch.charCodeAt(0) > 0x2e80 ? 13.5 : 7.4;
  return w;
}

/** First come, first served: a label that would touch an earlier one is dropped. */
function placeLabels(candidates: MapLabel[], reserved: Box[], floor: number): MapLabel[] {
  const taken = [...reserved];
  return candidates.filter((c) => {
    const half = (Math.max(textWidth(c.text), textWidth(c.detail ?? '')) / 2 + 5) / floor;
    const box: Box = {
      x0: c.x - half,
      x1: c.x + half,
      y0: c.y - (c.kind === 'peak' ? 9 : 11) / floor,
      y1: c.y + (c.kind === 'peak' ? 40 : 11) / floor,
    };
    if (taken.some((t) => box.x0 < t.x1 && box.x1 > t.x0 && box.y0 < t.y1 && box.y1 > t.y0)) return false;
    taken.push(box);
    return true;
  });
}

/** OSM has the Aiguille Rouge at 3227 m. The PRD and the rest of this app write 3226. */
const SIGNED_ELE: Record<string, number> = { n1724584008: SUMMIT_ELE };

/** South of 45.54 and east of 6.845: the Mont Pourri glaciers. No lift goes there, and the zoom buttons sit on top. */
const OFF_RESORT = project(45.54, 6.845);

/** One closed run or lift, one badge. */
interface ClosedMark extends XY {
  key: string;
  text: string;
}

function buildLabels(
  display: SkiDisplay,
  geo: Geo,
  scene: Scene,
  mode: MapLayerMode,
  band: Band,
  closedMarks: ClosedMark[],
): MapLabel[] {
  const floor = FLOOR[band];
  const candidates: MapLabel[] = [];

  if (mode === 'all') {
    for (const p of display.peaks) {
      if (p.x > OFF_RESORT.x && p.y > OFF_RESORT.y) continue;
      if (band === 0 && p.ele < 3700) continue;
      candidates.push({ key: p.id, kind: 'peak', text: p.name, detail: formatMetres(SIGNED_ELE[p.id] ?? p.ele), x: p.x, y: p.y });
    }
  }

  if (band > 0) {
    const named: (MapLabel & { len: number })[] = [];
    for (const { lift, look } of scene.lifts) {
      const mid = midOf(lift.pts);
      // The badge of a closed lift carries its name.
      if (!lift.name || !mid || look === 'carpet' || look === 'closed') continue;
      // Lifts are the landmarks people ask for, so they win over runs of equal length.
      named.push({ key: lift.id, kind: 'lift', text: lift.name, ...mid, len: lengthOf(lift.pts) * 1.5 });
    }
    // One label per run: the longest of its pieces carries the name.
    const runs = new Map<string, MapLabel & { len: number }>();
    for (const { piste, look } of scene.pistes) {
      if (!piste.name || look !== 'open' || scene.soft) continue;
      const key = `${piste.name}|${piste.grade}`;
      const len = lengthOf(piste.pts);
      const mid = midOf(piste.pts);
      if (!mid || len <= (runs.get(key)?.len ?? 0)) continue;
      runs.set(key, { key: piste.id, kind: 'piste', text: piste.name, ...mid, len });
    }
    named.push(...runs.values());
    named.sort((a, b) => b.len - a.len);
    candidates.push(...named.filter((l) => l.len * floor > textWidth(l.text) * 0.6));
  }

  const badges =
    band === 0
      ? []
      : closedMarks.map(({ text, x, y }): Box => {
          const half = (textWidth(text) / 2 + 18) / floor;
          return { x0: x - half, x1: x + half, y0: y - 13 / floor, y1: y + 13 / floor };
        });
  const hubs =
    mode === 'zones'
      ? []
      : geo.hubs.map((h): Box => {
          const lines = hubLines(h);
          const w = Math.max(...lines.map(textWidth)) + 20;
          const side = HUB_LABEL_SIDE[h.id] ?? 'right';
          return {
            x0: h.x - (side === 'left' || side === 'top' ? w : side === 'bottom' ? w / 2 : 16) / floor,
            x1: h.x + (side === 'right' ? w : side === 'bottom' ? w / 2 : 16) / floor,
            y0: h.y - (side === 'top' ? 16 + 18 * lines.length : 14) / floor,
            y1: h.y + (side === 'bottom' ? 32 : 14) / floor,
          };
        });
  return placeLabels(candidates, [...badges, ...hubs], floor);
}

/* ------------------------------------------------------------------ */
/* Base map: terrain, runs, lifts, names                               */
/* ------------------------------------------------------------------ */

/** One path per grade keeps the redraw cheap: hundreds of runs, a dozen elements. */
const PisteLines = memo(function PisteLines({ scene, band }: { scene: Scene; band: Band }) {
  const { lines, arrows, ghosts } = useMemo(() => {
    const byGrade = new Map<PisteGrade, string>();
    const tips = new Map<PisteGrade, string>();
    let muted = '';
    const typical = TYPICAL[band];
    const a = 4.4 / typical;
    for (const { piste, look } of scene.pistes) {
      if (look === 'closed') continue; // ClosedLines
      const d = pathOf(piste.pts);
      if (look === 'ghost') {
        muted += d;
        continue;
      }
      byGrade.set(piste.grade, (byGrade.get(piste.grade) ?? '') + d);
      // An unverified direction gets no arrow.
      const len = lengthOf(piste.pts);
      if (band === 0 || !piste.routable || len * typical < 60) continue;
      const step = len / Math.max(1, Math.floor((len * typical) / 150));
      let tip = tips.get(piste.grade) ?? '';
      along(piste.pts, step / 2, step, (x, y, ux, uy) => {
        const bx = x - ux * a * 0.8;
        const by = y - uy * a * 0.8;
        tip +=
          `M${(bx - uy * a * 0.9).toFixed(1)} ${(by + ux * a * 0.9).toFixed(1)}` +
          `L${(x + ux * a).toFixed(1)} ${(y + uy * a).toFixed(1)}` +
          `L${(bx + uy * a * 0.9).toFixed(1)} ${(by - ux * a * 0.9).toFixed(1)}Z`;
      });
      tips.set(piste.grade, tip);
    }
    return { lines: byGrade, arrows: tips, ghosts: muted };
  }, [scene, band]);

  const width = PISTE_WIDTH[band];
  return (
    <g fill="none" strokeLinejoin="round" opacity={scene.soft ? 0.5 : 1}>
      {ghosts && (
        <path {...FIXED} d={ghosts} className="stroke-granite" strokeWidth={Math.max(1, width * 0.45)} strokeDasharray="3 4" opacity={0.34} />
      )}
      {GRADE_ORDER.map((grade) => (
        <path key={grade} {...FIXED} d={lines.get(grade) ?? ''} className="stroke-piste-casing" strokeWidth={width + 2.6} strokeLinecap="round" />
      ))}
      {GRADE_ORDER.map((grade) => {
        const line = PISTE_LINE[grade];
        const d = lines.get(grade);
        if (!d) return null;
        return (
          <g key={grade}>
            <path
              {...FIXED}
              d={d}
              className={line.stroke}
              strokeWidth={grade === 'black' ? width + 0.8 : width}
              strokeDasharray={line.dash}
              strokeLinecap={line.cap}
            />
            {grade === 'black' && (
              <path {...FIXED} d={d} className="stroke-piste-casing" strokeWidth={(width + 0.8) * 0.32} />
            )}
          </g>
        );
      })}
      {GRADE_ORDER.map((grade) => {
        const d = arrows.get(grade);
        return d ? (
          <path key={grade} {...FIXED} d={d} className={`stroke-piste-casing ${PISTE_LINE[grade].fill}`} strokeWidth={1.6} paintOrder="stroke" />
        ) : null;
      })}
    </g>
  );
});

const LiftLines = memo(function LiftLines({ scene, band }: { scene: Scene; band: Band }) {
  const { lines, ticks, stations } = useMemo(() => {
    // `closed` is collected like the others and left to ClosedLines.
    const byLook: Record<LiftLook, string> = { cable: '', chair: '', drag: '', carpet: '', muted: '', closed: '' };
    let bars = '';
    let dots = '';
    const typical = TYPICAL[band];
    const half = 3.6 / typical;
    for (const { lift, look } of scene.lifts) {
      byLook[look] += pathOf(lift.pts);
      if (look === 'chair') {
        const gap = 13 / typical;
        along(lift.pts, gap / 2, gap, (x, y, ux, uy) => {
          bars +=
            `M${(x - uy * half).toFixed(1)} ${(y + ux * half).toFixed(1)}` +
            `L${(x + uy * half).toFixed(1)} ${(y - ux * half).toFixed(1)}`;
        });
      }
      if (look === 'cable' || look === 'chair') {
        const n = lift.pts.length;
        // A dot is a line of no length with round ends.
        dots += `M${lift.pts[0]} ${lift.pts[1]}h0.01M${lift.pts[n - 2]} ${lift.pts[n - 1]}h0.01`;
      }
    }
    return { lines: byLook, ticks: bars, stations: dots };
  }, [scene, band]);

  const width = LIFT_WIDTH[band];
  return (
    <g fill="none" strokeLinejoin="round">
      <path {...FIXED} d={lines.muted} className="stroke-granite" strokeWidth={width} strokeDasharray="4 4" opacity={0.45} />
      <path {...FIXED} d={lines.cable + lines.chair + lines.drag} className="stroke-piste-casing" strokeWidth={width + 2.6} opacity={0.9} />
      <path {...FIXED} d={lines.cable} className="stroke-ink" strokeWidth={width + 0.6} />
      <path {...FIXED} d={lines.chair} className="stroke-ink" strokeWidth={width * 0.8} />
      <path {...FIXED} d={ticks} className="stroke-ink" strokeWidth={width * 0.8} />
      <path {...FIXED} d={lines.drag} className="stroke-ink" strokeWidth={width} strokeDasharray="5 3.5" />
      <path {...FIXED} d={lines.carpet} className="stroke-ink" strokeWidth={width + 1} strokeDasharray="1.5 2" />
      <path {...FIXED} d={stations} className="stroke-piste-casing" strokeWidth={width * 2 + 5} strokeLinecap="round" />
      <path {...FIXED} d={stations} className="stroke-ink" strokeWidth={width * 2 + 2} strokeLinecap="round" />
    </g>
  );
});

/** Short terracotta dashes crossed out in ink. Never the quiet grey of a run that is only too hard. */
const ClosedLines = memo(function ClosedLines({ scene, band }: { scene: Scene; band: Band }) {
  const { lines, crosses } = useMemo(() => {
    const shut = [
      ...scene.pistes.filter(({ look }) => look === 'closed').map(({ piste }) => piste.pts),
      ...scene.lifts.filter(({ look }) => look === 'closed').map(({ lift }) => lift.pts),
    ];
    const typical = TYPICAL[band];
    const arm = 2.6 / typical;
    const gap = 16 / typical;
    let marks = '';
    for (const pts of shut) {
      along(pts, gap / 2, gap, (x, y, ux, uy) => {
        // Both diagonals of a small square lying along the line.
        for (const side of [1, -1]) {
          const dx = (ux - side * uy) * arm;
          const dy = (uy + side * ux) * arm;
          marks +=
            `M${(x - dx).toFixed(1)} ${(y - dy).toFixed(1)}` + `L${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)}`;
        }
      });
    }
    return { lines: shut.map(pathOf).join(''), crosses: marks };
  }, [scene, band]);

  if (!lines) return null;
  const width = PISTE_WIDTH[band];
  return (
    <g fill="none" strokeLinejoin="round">
      <path {...FIXED} d={lines} className="stroke-piste-casing" strokeWidth={width + 2.6} strokeLinecap="round" />
      <path {...FIXED} d={lines} className="stroke-terracotta" strokeWidth={width * 0.8} strokeDasharray="3 3" />
      <path {...FIXED} d={crosses} className="stroke-ink" strokeWidth={1.5} />
    </g>
  );
});

const Names = memo(function Names({ labels }: { labels: MapLabel[] }) {
  return (
    <>
      {labels.map((label) => (
        <Pin key={`${label.kind}-${label.key}`} x={label.x} y={label.y}>
          {label.kind === 'peak' ? (
            <>
              <path d="M0 -6L6.5 5H-6.5Z" className="fill-ink stroke-piste-casing" strokeWidth={2.5} strokeLinejoin="round" paintOrder="stroke" />
              <PinText y={20}>{label.text}</PinText>
              <PinText y={35}>{label.detail ?? ''}</PinText>
            </>
          ) : (
            <PinText y={4.5}>{label.text}</PinText>
          )}
        </Pin>
      ))}
    </>
  );
});

/** Practice spots sit in clusters, so nearby ones share a marker. */
const PracticeSpots = memo(function PracticeSpots({ display, band }: { display: SkiDisplay; band: Band }) {
  const spots = useMemo(() => {
    const kept: { id: string; x: number; y: number }[] = [];
    const gap = 64 / FLOOR[band];
    for (const spot of display.beginnerAreas) {
      if (kept.every((k) => Math.hypot(k.x - spot.x, k.y - spot.y) >= gap)) kept.push(spot);
    }
    return kept;
  }, [display, band]);
  return (
    <>
      {spots.map((spot) => (
        <Pin key={spot.id} x={spot.x} y={spot.y}>
          <circle r={9} className="fill-pine-wash stroke-piste-casing" strokeWidth={5} paintOrder="stroke" />
          <circle r={9} className="stroke-piste-green" fill="none" strokeWidth={1.75} />
          <path d="M-5 3.5L4.5 -1.5M-3 -1.5L1 -3.8L0.4 -1.2" className="stroke-piste-green" fill="none" strokeWidth={1.75} />
          {band > 0 && <PinText y={24} french={false}>练习区</PinText>}
        </Pin>
      ))}
    </>
  );
});

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

interface Trace {
  /** On snow or on a cable. */
  solid: string;
  walk: string;
  bus: string;
  facilities: Set<string>;
  steps: { mid: XY | null; box: Box | null; length: number }[];
  start: XY | null;
  end: XY | null;
  box: Box | null;
}

/** Shorter walks are only a gap between two drawn lines. */
const SHORT_WALK_M = 60;

function traceRoute(geo: Geo, route: RouteResult | null | undefined): Trace | null {
  if (!route?.ok || route.edgeIds.length === 0) return null;
  let solid = '';
  let walk = '';
  let bus = '';
  const all = route.edgeIds.map((id) => edgePoints(geo, id));
  for (const [i, id] of route.edgeIds.entries()) {
    const d = pathOf(all[i]!);
    const edge = geo.edges.get(id);
    if (edge?.kind === 'navette') bus += d;
    else if (edge?.kind === 'walk' && edge.lengthM > SHORT_WALK_M) walk += d;
    else solid += d;
  }
  const flat = all.flat();
  return {
    solid,
    walk,
    bus,
    facilities: new Set(route.edgeIds.map(facilityOf)),
    steps: route.steps.map((step) => {
      const pts = step.edgeIds.flatMap((id) => [...edgePoints(geo, id)]);
      return { mid: midOf(pts), box: boxOf(pts), length: lengthOf(pts) };
    }),
    start: flat.length >= 2 ? { x: flat[0]!, y: flat[1]! } : null,
    end: flat.length >= 2 ? { x: flat[flat.length - 2]!, y: flat[flat.length - 1]! } : null,
    box: boxOf(flat),
  };
}

/** Parts both squads use, so B can show as a border around A. */
function sharedPath(geo: Geo, route: RouteResult | null | undefined, other: Trace | null): string {
  if (!route?.ok || !other) return '';
  return route.edgeIds
    .filter((id) => other.facilities.has(facilityOf(id)))
    .map((id) => pathOf(edgePoints(geo, id)))
    .join('');
}

function RouteLines({ trace, squad }: { trace: Trace; squad: 'a' | 'b' }) {
  const colour = squad === 'a' ? 'stroke-pine' : 'stroke-terracotta';
  const every = trace.solid + trace.walk + trace.bus;
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path {...FIXED} d={every} className="stroke-parchment" strokeWidth={15} opacity={0.55} />
      <path {...FIXED} d={every} className="stroke-parchment" strokeWidth={10} />
      <path {...FIXED} d={trace.solid} className={colour} strokeWidth={6} />
      <path {...FIXED} d={trace.walk} className={colour} strokeWidth={5} strokeDasharray="0.1 8" />
      <path {...FIXED} d={trace.bus} className={colour} strokeWidth={4} strokeDasharray="12 8" strokeLinecap="butt" />
      {/* Squad B keeps a solid light core, so the two differ without colour. */}
      {squad === 'a' ? (
        // Keyed: the dashes run three times (index.css), and every new route starts them again.
        <path key={trace.solid} {...FIXED} d={trace.solid} className="arc-flow stroke-parchment" strokeWidth={2} />
      ) : (
        <path {...FIXED} d={trace.solid} className="stroke-parchment" strokeWidth={1.6} />
      )}
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Markers                                                             */
/* ------------------------------------------------------------------ */

const HALO = {
  textShadow:
    '0 0 2px var(--color-surface), 0 0 2px var(--color-surface), 0 0 3px var(--color-surface), 0 0 4px var(--color-surface)',
};

/** A zero-size anchor. The camera moves it; children hang off it. */
function Marker({ x, y, z = 0, children }: XY & { z?: number; children: ReactNode }) {
  return (
    <div data-mx={x} data-my={y} className="absolute top-0 left-0" style={{ zIndex: z }}>
      {children}
    </div>
  );
}

type LabelSide = 'left' | 'right' | 'bottom' | 'top';

/** Chosen so the nine names stay apart on a 375 px phone showing the whole mountain. */
const HUB_LABEL_SIDE: Record<string, LabelSide> = {
  'ucpa-1600': 'right',
  'arc-1600-front': 'left',
  'arc-1800-mille8': 'left',
  'arc-1950': 'left',
  'arc-2000-bowl': 'right',
  'col-de-la-chal': 'bottom',
  'plan-peisey': 'right',
  // Above, and flush with the pin on the right: Col de la Chal lies lower to the west, the zoom buttons to the east.
  'aiguille-rouge-summit': 'top',
  'villaroger-base': 'left',
};

const HUB_LAYOUT: Record<LabelSide, string> = {
  left: 'right-0 translate-x-3.5 -translate-y-1/2 flex-row-reverse items-center',
  right: 'left-0 -translate-x-3.5 -translate-y-1/2 flex-row items-center',
  bottom: 'left-0 -translate-x-1/2 -translate-y-3.5 flex-col items-center',
  top: 'right-0 bottom-0 translate-x-3.5 translate-y-3.5 flex-col-reverse items-end',
};

/** What is written next to a hub, line by line. */
const hubLines = (hub: HubPoint): string[] =>
  hub.id === 'aiguille-rouge-summit' ? ['Aiguille Rouge', `峰顶 ${formatMetres(SUMMIT_ELE)}`] : [hub.shortName];

/** `dx` and `dy` are screen pixels that keep the badges off each other. */
const ZONE_BADGE: Record<string, { title: string; sub: string; dx: number; dy: number }> = {
  'zone-1600': { title: 'Arc 1600', sub: 'UCPA 大本营', dx: 0, dy: 10 },
  'zone-1800': { title: 'Arc 1800', sub: 'Mille8', dx: -8, dy: 0 },
  'zone-peisey': { title: 'Peisey-Vallandry', sub: '林海', dx: 0, dy: 0 },
  'zone-2000': { title: 'Arc 1950 / 2000', sub: '雪碗', dx: 0, dy: 0 },
  'zone-aiguille-rouge': { title: 'Aiguille Rouge', sub: '3\u00a0226\u00a0m', dx: 0, dy: 10 },
  'zone-villaroger': { title: 'Villaroger', sub: '约 1\u00a0200\u00a0m', dx: -10, dy: 0 },
};

type SelectByKeyboard = (
  selection: NonNullable<MapSelection>,
) => (event: ReactMouseEvent<HTMLButtonElement>) => void;

function ZoneBadge({ id, name, selected, onSelect }: { id: string; name: string; selected: boolean; onSelect: SelectByKeyboard }) {
  const badge = ZONE_BADGE[id] ?? { title: name, sub: '', dx: 0, dy: 0 };
  return (
    <button
      type="button"
      data-pick-kind="zone"
      data-pick-id={id}
      aria-pressed={selected}
      onClick={onSelect({ kind: 'zone', id })}
      className="absolute flex min-h-12 w-max flex-col items-center justify-center rounded-paper border border-line-strong bg-parchment px-2 py-0.5 shadow-paper active:bg-sunken aria-pressed:border-pine aria-pressed:bg-pine-wash aria-pressed:ring-1 aria-pressed:ring-pine"
      style={{ transform: `translate(calc(-50% + ${badge.dx}px), calc(-50% + ${badge.dy}px))` }}
    >
      <span lang="fr" className="text-label font-semibold">
        {badge.title}
      </span>
      {badge.sub && <span className="tnum text-micro text-granite">{badge.sub}</span>}
    </button>
  );
}

function HubMarker({ hub, current, labelled, onSelect }: { hub: HubPoint; current: boolean; labelled: boolean; onSelect: SelectByKeyboard }) {
  const home = hub.id === HOME_HUB;
  const side = HUB_LABEL_SIDE[hub.id] ?? 'right';
  return (
    <button
      type="button"
      data-pick-kind="hub"
      data-pick-id={hub.id}
      aria-label={current ? `${hub.shortName}，当前起点` : hub.shortName}
      onClick={onSelect({ kind: 'hub', id: hub.id })}
      className={`absolute flex w-max gap-0.5 rounded-paper ${HUB_LAYOUT[side]}`}
    >
      <span className="relative grid size-7 flex-none place-items-center">
        {current && <span aria-hidden="true" className="arc-pulse absolute inset-0 rounded-full bg-pine" />}
        {home ? (
          <span className="relative grid size-7 place-items-center rounded-full border-2 border-white bg-pine text-parchment shadow-paper">
            <UcpaChaletIcon size={16} />
          </span>
        ) : (
          <span
            className={`relative size-4 rounded-full border-3 bg-white shadow-paper ${current ? 'border-pine' : 'border-ink'}`}
          />
        )}
      </span>
      {labelled && (
        <span className={`tnum text-micro font-semibold ${side === 'top' ? 'pr-2 text-right' : ''}`} style={HALO}>
          {hubLines(hub).map((line) => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
        </span>
      )}
    </button>
  );
}

/** Stands above its point, so whatever is there stays readable. */
function FlagPin({ squad, children }: { squad: 'a' | 'b'; children: ReactNode }) {
  const fill = squad === 'a' ? 'bg-pine text-parchment' : 'bg-terracotta text-white';
  const stem = squad === 'a' ? 'bg-pine' : 'bg-terracotta';
  return (
    <span className="pointer-events-none absolute bottom-0 left-0 flex w-max -translate-x-1/2 flex-col items-center">
      <span className={`flex h-7 items-center gap-1 rounded-paper border border-white px-2 text-micro font-semibold shadow-paper ${fill}`}>
        {children}
      </span>
      <span className={`h-4 w-0.75 ${stem}`} />
    </span>
  );
}

function StepBadge({ index, squad, active }: { index: number; squad: 'a' | 'b'; active: boolean }) {
  const fill = squad === 'a' ? 'bg-pine text-parchment' : 'bg-terracotta text-white';
  return (
    <span
      className={`tnum pointer-events-none absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white font-semibold shadow-paper ${fill} ${
        active ? 'size-9 text-body ring-2 ring-ink' : 'size-6 text-micro'
      }`}
    >
      {index + 1}
    </span>
  );
}

const nearlySame = (a: XY | null | undefined, b: XY | null | undefined) =>
  !!a && !!b && Math.hypot(a.x - b.x, a.y - b.y) < 6;

/* ------------------------------------------------------------------ */
/* Gestures                                                            */
/* ------------------------------------------------------------------ */

const TAP_SLOP = 7;
const DOUBLE_TAP_MS = 260;
/** Finger-sized reach around a line, in screen pixels. */
const TAP_REACH = 24;

interface Gesture {
  pointers: Map<number, XY>;
  rect: { left: number; top: number };
  target: Element | null;
  start: XY;
  startedAt: number;
  moved: boolean;
  multi: boolean;
  vx: number;
  vy: number;
  movedAt: number;
}

/* ------------------------------------------------------------------ */
/* The map                                                             */
/* ------------------------------------------------------------------ */

export function AlpineMap({
  display,
  graph,
  profile,
  layerMode,
  onLayerModeChange,
  activeRoute = null,
  secondaryRoute = null,
  activeStepIndex = null,
  currentHubId = null,
  gpsPosition = null,
  closedEdgeIds,
  closedAtByEdge,
  onToggleClosedEdge,
  onToggleClosedEdges,
  onPickOrigin,
  onPickDestination,
  onRequestGps,
  gpsStatus = 'idle',
  gpsError = null,
  onDismissGpsError,
  onMapFeatureSelect,
  selectionResetKey,
  sheetOpen = false,
  sheetPeeking = false,
  focusTarget = null,
}: AlpineMapProps) {
  const uid = useId().replace(/[^\w-]/g, '');
  const [camera] = useState(() => new MapCamera());
  const [band, setBand] = useState<Band>(0);
  const [selection, setSelection] = useState<MapSelection>(null);

  const viewRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const baseSvgRef = useRef<SVGSVGElement>(null);
  const baseWorldRef = useRef<SVGGElement>(null);
  const routeSvgRef = useRef<SVGSVGElement>(null);
  const routeWorldRef = useRef<SVGGElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  /** Starts right under the status bar, notch included. */
  const chromeRef = useRef<HTMLDivElement>(null);
  const scaleBarRef = useRef<HTMLSpanElement>(null);
  const scaleTextRef = useRef<HTMLSpanElement>(null);
  const tappedRef = useRef<XY | null>(null);
  const wantsGpsRef = useRef(false);

  /* ---------- What to draw ---------- */

  const geo = useMemo(() => buildGeo(display, graph), [display, graph]);
  const closed = useMemo(() => new Set(closedEdgeIds.map(facilityOf)), [closedEdgeIds]);
  const scene = useMemo(
    () => buildScene(display, geo, profile, layerMode, band, closed),
    [display, geo, profile, layerMode, band, closed],
  );
  const closedMarks = useMemo<ClosedMark[]>(
    () =>
      groupClosedEdges(graph, closedEdgeIds, closedAtByEdge).flatMap(({ key, label, centerEdgeId }) => {
        const mid = midOf(edgePoints(geo, centerEdgeId));
        return mid ? [{ key, text: `${label} 已关`, ...mid }] : [];
      }),
    [graph, geo, closedEdgeIds, closedAtByEdge],
  );
  const labels = useMemo(
    () => buildLabels(display, geo, scene, layerMode, band, closedMarks),
    [display, geo, scene, layerMode, band, closedMarks],
  );

  const traceA = useMemo(() => traceRoute(geo, activeRoute), [geo, activeRoute]);
  const traceB = useMemo(() => traceRoute(geo, secondaryRoute), [geo, secondaryRoute]);
  const shared = useMemo(() => sharedPath(geo, secondaryRoute, traceA), [geo, secondaryRoute, traceA]);
  const twoSquads = traceA !== null && traceB !== null;

  const currentId = currentHubId ?? HOME_HUB;
  const currentHub = geo.hubs.find((h) => h.id === currentId || h.nodeId === currentId);
  const currentNode = currentHub ? undefined : geo.nodes.get(currentId);
  const currentXY = currentNode ? project(currentNode.lat, currentNode.lon) : null;
  const shownHubs =
    layerMode === 'zones' ? geo.hubs.filter((h) => h.id === HOME_HUB || h === currentHub) : geo.hubs;

  const gpsXY = gpsPosition ? project(gpsPosition.lat, gpsPosition.lon) : null;
  const gpsOnSheet = gpsXY !== null && onSheet(gpsXY);

  const selectedPath =
    selection?.kind === 'piste' || selection?.kind === 'lift' ? pathOf(edgePoints(geo, selection.id)) : '';

  /* ---------- Camera wiring ---------- */

  useLayoutEffect(() => {
    const view = viewRef.current;
    const stage = stageRef.current;
    const overlay = overlayRef.current;
    if (!view || !stage || !overlay) return;
    camera.metresPerPx = display.metresPerPx;
    camera.onBand = setBand;
    camera.attach({
      stage,
      overlay,
      sheets: [baseSvgRef.current, routeSvgRef.current].filter((el) => el !== null),
      worlds: [baseWorldRef.current, routeWorldRef.current].filter((el) => el !== null),
      scaleBar: scaleBarRef.current,
      scaleText: scaleTextRef.current,
    });
    camera.resize(view.clientWidth, view.clientHeight);
    const observer = new ResizeObserver(() => camera.resize(view.clientWidth, view.clientHeight));
    observer.observe(view);

    // React listens passively, and a passive listener cannot stop the page from zooming.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      camera.stop();
      const rect = view.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      const factor = Math.exp(-clamp(delta, -160, 160) * (event.ctrlKey ? 0.01 : 0.002));
      camera.zoomAt(event.clientX - rect.left, event.clientY - rect.top, factor);
      camera.settle();
    };
    view.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      view.removeEventListener('wheel', onWheel);
      observer.disconnect();
      camera.detach();
    };
  }, [camera, display.metresPerPx]);

  // Any render may add or remove markers.
  useLayoutEffect(() => {
    camera.collectMarkers();
  });

  // The card and an opened sheet never share the screen.
  useEffect(() => {
    if (sheetOpen) setSelection(null);
  }, [sheetOpen]);
  useEffect(() => {
    setSelection(null);
  }, [selectionResetKey]);

  const hasSelection = selection !== null;
  const latestOnSelect = useRef(onMapFeatureSelect);
  latestOnSelect.current = onMapFeatureSelect;
  const reportedRef = useRef(false);
  useEffect(() => {
    if (reportedRef.current === hasSelection) return;
    reportedRef.current = hasSelection;
    latestOnSelect.current?.(hasSelection);
  }, [hasSelection]);

  // Runs before the effects below, so every flight knows what is covered.
  useEffect(() => {
    const card = cardRef.current?.offsetHeight ?? 0;
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const sheet = sheetOpen ? camera.h * SHEET_SHARE : sheetPeeking ? PEEK_COVER_REM * rem : 0;
    camera.bottomInset = sheet + (card > 0 ? card + 16 : 0);
  }, [camera, selection, sheetOpen, sheetPeeking]);

  useEffect(() => {
    if (!selection) return;
    const tapped = tappedRef.current;
    const show = () => {
      if (camera.holding) return;
      if (selection.kind === 'zone') {
        const zone = display.zones.find((z) => z.id === selection.id);
        if (zone) camera.focus(zone, Math.max(camera.cam.s, 0.95));
        return;
      }
      const spot =
        selection.kind === 'hub'
          ? geo.hubs.find((h) => h.id === selection.id)
          : (tapped ?? midOf(edgePoints(geo, selection.id)));
      if (spot) camera.reveal(spot);
    };
    if (!tapped) {
      show();
      return;
    }
    // The card is up at once, but the map waits: it must not slide away under a double tap.
    const timer = window.setTimeout(show, DOUBLE_TAP_MS);
    return () => window.clearTimeout(timer);
  }, [camera, display, geo, selection]);

  // Hosts may rebuild an identical route on every clock tick; the ids tell whether it changed.
  const routeKey = `${activeRoute?.edgeIds.join() ?? ''}/${secondaryRoute?.edgeIds.join() ?? ''}`;
  const latestTraces = useRef({ traceA, traceB });
  latestTraces.current = { traceA, traceB };
  const cardOpenRef = useRef(hasSelection);
  cardOpenRef.current = hasSelection;
  const fittedRef = useRef('');
  useEffect(() => {
    const fitted = `${routeKey}#${activeStepIndex}`;
    const sameRoute = fittedRef.current === fitted;
    fittedRef.current = fitted;
    // A tap on a run shrinks the sheet. Flying back to the route now would take that run away again.
    if (sameRoute && cardOpenRef.current && !sheetOpen) return;
    const { traceA: a, traceB: b } = latestTraces.current;
    const step = activeStepIndex === null ? null : (a?.steps[activeStepIndex]?.box ?? null);
    const box = step ?? joinBoxes(a?.box ?? null, b?.box ?? null);
    if (!box) return;
    const topPad = (chromeRef.current?.offsetTop ?? 0) + FLAG_HEIGHT;
    camera.fly(camera.fitToRoute(box, step ? 2.6 : 2, topPad));
  }, [camera, routeKey, activeStepIndex, sheetOpen, sheetPeeking]);

  // After the route effect, so an explicit target wins when both change at once. By value: hosts may
  // rebuild the same target on every render.
  const focusX = focusTarget?.x;
  const focusY = focusTarget?.y;
  const focusZoom = focusTarget?.zoom;
  const focusKey = focusTarget?.key;
  useEffect(() => {
    if (focusKey === undefined || focusX === undefined || focusY === undefined) return;
    camera.focus({ x: focusX, y: focusY }, focusZoom ?? Math.max(camera.cam.s, 1.6));
  }, [camera, focusKey, focusX, focusY, focusZoom]);

  useEffect(() => {
    if (gpsStatus === 'error') wantsGpsRef.current = false;
    if (!gpsPosition || !wantsGpsRef.current) return;
    wantsGpsRef.current = false;
    const here = project(gpsPosition.lat, gpsPosition.lon);
    if (onSheet(here)) camera.focus(here, Math.max(camera.cam.s, 1.5));
  }, [camera, gpsPosition, gpsStatus]);

  /* ---------- Tapping ---------- */

  const select = useCallback((next: MapSelection, at: XY | null = null) => {
    tappedRef.current = at;
    setSelection(next);
  }, []);

  /** Pointer taps go through the gesture code, so buttons only answer to the keyboard. */
  const selectByKeyboard = useCallback<SelectByKeyboard>(
    (next) => (event) => {
      if (event.detail === 0) select(next);
    },
    [select],
  );

  const pickAt = (p: XY): MapSelection => {
    const px = camera.cam.s;
    let best: { selection: MapSelection; score: number } | null = null;
    const offer = (candidate: MapSelection, distance: number, handicap: number) => {
      const d = distance * px;
      if (d > TAP_REACH) return;
      if (!best || d + handicap < best.score) best = { selection: candidate, score: d + handicap };
    };
    const reach = TAP_REACH / px;
    const near = (pts: readonly number[]) => {
      const box = geo.boxes.get(pts);
      return (
        box !== undefined &&
        p.x >= box.x0 - reach && p.x <= box.x1 + reach &&
        p.y >= box.y0 - reach && p.y <= box.y1 + reach
      );
    };
    for (const h of shownHubs) offer({ kind: 'hub', id: h.id }, Math.hypot(h.x - p.x, h.y - p.y), -10);
    for (const { lift, look } of scene.lifts) {
      if (near(lift.pts)) offer({ kind: 'lift', id: lift.id }, distanceTo(lift.pts, p), look === 'muted' ? 4 : -2);
    }
    for (const { piste, look } of scene.pistes) {
      if (near(piste.pts)) offer({ kind: 'piste', id: piste.id }, distanceTo(piste.pts, p), look === 'ghost' ? 8 : 0);
    }
    const found = best as { selection: MapSelection; score: number } | null;
    if (found) return found.selection;
    if (layerMode !== 'zones' || band !== 0) return null;
    // In the overview an empty slope still belongs to somewhere.
    let zone: { id: string; d: number } | null = null;
    for (const z of display.zones) {
      const d = Math.hypot(z.x - p.x, z.y - p.y);
      if (d < 170 && (!zone || d < zone.d)) zone = { id: z.id, d };
    }
    return zone ? { kind: 'zone', id: zone.id } : null;
  };

  const lastTapRef = useRef({ at: 0, x: 0, y: 0 });
  /** Any tap on the map, markers included. */
  const tappedAtRef = useRef(-Infinity);

  /** The card may appear right under the finger that opened it. That same tap must not press its buttons. */
  const guardCard = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.detail === 0 || performance.now() - tappedAtRef.current > DOUBLE_TAP_MS + 40) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onTap = (x: number, y: number, target: Element | null) => {
    tappedAtRef.current = performance.now();
    const marker = target?.closest<HTMLElement>('[data-pick-kind]');
    const id = marker?.dataset.pickId;
    const kind = marker?.dataset.pickKind;
    if (id && (kind === 'hub' || kind === 'zone')) {
      select({ kind, id });
      return;
    }

    const now = performance.now();
    const last = lastTapRef.current;
    if (now - last.at < DOUBLE_TAP_MS + 40 && Math.hypot(x - last.x, y - last.y) < 32) {
      lastTapRef.current = { at: 0, x: 0, y: 0 };
      // It was a double tap after all: take back the card the first tap opened.
      select(null);
      camera.zoomTo(x, y, 2);
      return;
    }
    lastTapRef.current = { at: now, x, y };
    const at = camera.toWorld(x, y);
    select(pickAt(at), at);
  };

  /* ---------- Fingers and mouse ---------- */

  const gestureRef = useRef<Gesture>({
    pointers: new Map(),
    rect: { left: 0, top: 0 },
    target: null,
    start: { x: 0, y: 0 },
    startedAt: 0,
    moved: false,
    multi: false,
    vx: 0,
    vy: 0,
    movedAt: 0,
  });

  // iOS drops the end of a touch when a call, a banner or the app switcher takes over. The finger it
  // forgot would turn every later drag into a pinch.
  useEffect(() => {
    const release = () => {
      const { pointers } = gestureRef.current;
      if (pointers.size === 0) return;
      pointers.clear();
      camera.holding = false;
      camera.settle();
    };
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', release);
    return () => {
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', release);
    };
  }, [camera]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const g = gestureRef.current;
    // A third touch is a glove or melting snow. The first two keep the map.
    if (g.pointers.size >= 2) return;
    camera.stop();
    camera.holding = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (g.pointers.size === 0) {
      const { left, top } = event.currentTarget.getBoundingClientRect();
      Object.assign(g, {
        rect: { left, top },
        target: event.target instanceof Element ? event.target : null,
        start: { x: event.clientX - left, y: event.clientY - top },
        startedAt: event.timeStamp,
        moved: false,
        multi: false,
        vx: 0,
        vy: 0,
        movedAt: event.timeStamp,
      });
    } else {
      g.multi = true;
    }
    g.pointers.set(event.pointerId, { x: event.clientX - g.rect.left, y: event.clientY - g.rect.top });
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    const before = g.pointers.get(event.pointerId);
    if (!before) return;
    const now = { x: event.clientX - g.rect.left, y: event.clientY - g.rect.top };

    if (g.pointers.size >= 2) {
      const other = [...g.pointers].find(([id]) => id !== event.pointerId)?.[1];
      g.pointers.set(event.pointerId, now);
      if (!other) return;
      g.moved = true;
      const wide = Math.hypot(before.x - other.x, before.y - other.y);
      const wideNow = Math.hypot(now.x - other.x, now.y - other.y);
      camera.panBy((now.x - before.x) / 2, (now.y - before.y) / 2);
      if (wide > 8) camera.zoomAt((now.x + other.x) / 2, (now.y + other.y) / 2, wideNow / wide);
      return;
    }

    if (!g.moved && Math.hypot(now.x - g.start.x, now.y - g.start.y) < TAP_SLOP) return;
    g.pointers.set(event.pointerId, now);
    if (!g.moved) {
      // Start from here, so the map does not jump by the slop distance.
      g.moved = true;
      g.movedAt = event.timeStamp;
      return;
    }
    const dx = now.x - before.x;
    const dy = now.y - before.y;
    const dt = Math.max(1, event.timeStamp - g.movedAt);
    g.vx = g.vx * 0.6 + (dx / dt) * 0.4;
    g.vy = g.vy * 0.6 + (dy / dt) * 0.4;
    g.movedAt = event.timeStamp;
    camera.panBy(dx, dy);
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    // A normal pointerup is followed by lostpointercapture, which finds nothing left to delete.
    if (!g.pointers.delete(event.pointerId)) return;
    if (g.pointers.size > 0) {
      // From pinch to one finger: forget the speed of the pinch, and never read the rest as a tap.
      g.moved = true;
      g.movedAt = event.timeStamp;
      g.vx = 0;
      g.vy = 0;
      return;
    }
    camera.holding = false;
    const cancelled = event.type !== 'pointerup';
    if (!g.moved && !g.multi && !cancelled) {
      camera.settle();
      if (event.timeStamp - g.startedAt < 600) onTap(g.start.x, g.start.y, g.target);
      return;
    }
    const resting = event.timeStamp - g.movedAt > 70;
    if (cancelled || resting) camera.settle();
    else camera.fling(g.vx, g.vy);
  };

  const onMapKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const step = 80;
    const moves: Record<string, () => void> = {
      ArrowLeft: () => camera.panBy(step, 0),
      ArrowRight: () => camera.panBy(-step, 0),
      ArrowUp: () => camera.panBy(0, step),
      ArrowDown: () => camera.panBy(0, -step),
      '+': () => camera.zoomStep(1.6),
      '=': () => camera.zoomStep(1.6),
      '-': () => camera.zoomStep(1 / 1.6),
      '0': () => camera.home(),
    };
    const move = moves[event.key];
    if (!move || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    camera.stop();
    move();
    if (event.key.startsWith('Arrow')) camera.settle();
  };

  const closeCard = () => {
    setSelection(null);
    viewRef.current?.focus({ preventScroll: true });
  };

  // Hidden here as well, because the host may not clear its error, and being off the map is not one.
  const [gpsNoteHidden, setGpsNoteHidden] = useState(false);
  useEffect(() => {
    if (gpsStatus === 'locating' || gpsError) setGpsNoteHidden(false);
  }, [gpsStatus, gpsError]);
  const dismissGpsNote = () => {
    setGpsNoteHidden(true);
    onDismissGpsError?.();
  };

  const locate = () => {
    setGpsNoteHidden(false);
    if (gpsXY && gpsOnSheet) camera.focus(gpsXY, Math.max(camera.cam.s, 1.5));
    else wantsGpsRef.current = true;
    onRequestGps();
  };

  /* ---------- Render ---------- */

  const endsTogether = nearlySame(traceA?.end, traceB?.end);
  const startsTogether = nearlySame(traceA?.start, traceB?.start);
  const goesHome = activeRoute?.to === HOME_HUB || activeRoute?.to === `hub-${HOME_HUB}`;

  const stepBadges = (trace: Trace | null, squad: 'a' | 'b') =>
    trace?.steps.map((step, index) => {
      const active = squad === 'a' && index === activeStepIndex;
      if (!step.mid || (!active && step.length * FLOOR[band] < 26)) return null;
      return (
        <Marker key={`${squad}-${index}`} {...step.mid} z={active ? 45 : 30}>
          <StepBadge index={index} squad={squad} active={active} />
        </Marker>
      );
    });

  const gpsMessage =
    gpsError ??
    (gpsStatus === 'error'
      ? '没拿到位置。在图上点一个地方，也能从那里出发。'
      : gpsXY && !gpsOnSheet
        ? '你现在不在这张地图的范围里。'
        : null);

  const layers: { mode: MapLayerMode; label: string }[] = [
    { mode: 'zones', label: '整座山' },
    { mode: 'safe', label: '我能滑的' },
    { mode: 'all', label: '全部' },
  ];

  return (
    <div
      className="absolute inset-0 overflow-hidden bg-parchment"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !selection) return;
        event.preventDefault(); // Closes the card only; the sheet stays.
        closeCard();
      }}
    >
      <div
        ref={viewRef}
        role="group"
        tabIndex={0}
        aria-label="Les Arcs 雪场地图。方向键移动，加号和减号缩放，0 看整座山。"
        // `isolate`: a marker may cover another marker, never the buttons or a card.
        className="absolute inset-0 isolate cursor-grab touch-none overflow-hidden select-none focus-visible:-outline-offset-3 active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={(event) => {
          // A marker can lose its own capture to the map; that finger is still down.
          if (event.target === event.currentTarget) onPointerEnd(event);
        }}
        onKeyDown={onMapKeyDown}
      >
        <div ref={stageRef} className="absolute inset-0 origin-top-left will-change-transform">
          <svg ref={baseSvgRef} aria-hidden="true" className="absolute max-w-none">
            <g ref={baseWorldRef}>
              <Terrain uid={uid} />
              <PisteLines scene={scene} band={band} />
              <LiftLines scene={scene} band={band} />
              <ClosedLines scene={scene} band={band} />
              {layerMode === 'zones' && (
                <g fill="none" strokeLinejoin="round">
                  <path {...FIXED} d={RIDGE_PATH} className="stroke-parchment" strokeWidth={5} opacity={0.8} />
                  <path {...FIXED} d={RIDGE_PATH} className="stroke-ink" strokeWidth={1.5} strokeDasharray="10 4 1.5 4" />
                </g>
              )}
              {layerMode === 'safe' && <PracticeSpots display={display} band={band} />}
              <Names labels={labels} />
            </g>
          </svg>

          {/* No layer of its own: the stage has one, and a second of this size costs a phone about 47 MB. */}
          <svg ref={routeSvgRef} aria-hidden="true" className="absolute max-w-none">
            <g ref={routeWorldRef}>
              {selectedPath && (
                <g fill="none" strokeLinecap="round" strokeLinejoin="round">
                  <path {...FIXED} d={selectedPath} className="stroke-ink" strokeWidth={15} opacity={0.3} />
                  <path {...FIXED} d={selectedPath} className="stroke-ink" strokeWidth={5} />
                  <path {...FIXED} d={selectedPath} className="stroke-parchment" strokeWidth={2} />
                </g>
              )}
              {traceB && <RouteLines trace={traceB} squad="b" />}
              {traceA && <RouteLines trace={traceA} squad="a" />}
              {shared && traceA && (
                <g fill="none" strokeLinecap="round" strokeLinejoin="round">
                  <path {...FIXED} d={shared} className="stroke-parchment" strokeWidth={15} />
                  <path {...FIXED} d={shared} className="stroke-terracotta" strokeWidth={11} />
                  <path {...FIXED} d={shared} className="stroke-parchment" strokeWidth={7} />
                  <path {...FIXED} d={shared} className="stroke-pine" strokeWidth={4.5} />
                </g>
              )}
              {gpsPosition && gpsXY && gpsOnSheet && (
                <circle
                  {...FIXED}
                  cx={gpsXY.x}
                  cy={gpsXY.y}
                  r={Math.max(0, gpsPosition.accuracyM) / display.metresPerPx}
                  className="fill-pine/15 stroke-pine"
                  strokeWidth={1.25}
                />
              )}
            </g>
          </svg>
        </div>

        <div ref={overlayRef} className="absolute inset-0 overflow-hidden">
          {layerMode === 'zones' && (
            <Marker {...RIDGE_TAG}>
              <span className="pointer-events-none absolute right-2 w-max -translate-y-1/2 text-micro font-semibold" style={HALO}>
                前山
              </span>
              <span className="pointer-events-none absolute left-2 w-max -translate-y-1/2 text-micro font-semibold" style={HALO}>
                后山
              </span>
            </Marker>
          )}

          {shownHubs.map((hub) => (
            <Marker key={hub.id} x={hub.x} y={hub.y} z={hub.id === HOME_HUB ? 12 : 10}>
              <HubMarker hub={hub} current={hub === currentHub} labelled={layerMode !== 'zones'} onSelect={selectByKeyboard} />
            </Marker>
          ))}

          {layerMode === 'zones' &&
            display.zones.map((zone) => (
              <Marker key={zone.id} x={zone.x} y={zone.y} z={14}>
                <ZoneBadge
                  id={zone.id}
                  name={zone.name}
                  selected={selection?.kind === 'zone' && selection.id === zone.id}
                  onSelect={selectByKeyboard}
                />
              </Marker>
            ))}

          {closedMarks.map(({ key, text, x, y }) => (
            <Marker key={key} x={x} y={y} z={20}>
              {band === 0 ? (
                <span
                  role="img"
                  aria-label={text}
                  className="pointer-events-none absolute grid size-4 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white bg-ink text-white"
                >
                  <CloseIcon size={10} />
                </span>
              ) : (
                <span className="pointer-events-none absolute flex h-6 w-max -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-paper border border-ink bg-surface px-1.5 text-micro font-semibold">
                  <CloseIcon size={12} className="flex-none" />
                  {text}
                </span>
              )}
            </Marker>
          ))}

          {currentXY && (
            <Marker {...currentXY} z={24}>
              <span className="pointer-events-none absolute grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center">
                <span className="arc-pulse absolute inset-0 rounded-full bg-pine" />
                <span className="relative size-4 rounded-full border-3 border-pine bg-white shadow-paper" />
              </span>
              <span className="pointer-events-none absolute top-3.5 w-max -translate-x-1/2 text-micro font-semibold" style={HALO}>
                {currentNode?.name ?? '你选的起点'}
              </span>
            </Marker>
          )}

          {stepBadges(traceB, 'b')}
          {stepBadges(traceA, 'a')}

          {traceB?.start && !startsTogether && (
            <Marker {...traceB.start} z={34}>
              <FlagPin squad="b">B 组</FlagPin>
            </Marker>
          )}
          {traceA?.start && (
            <Marker {...traceA.start} z={35}>
              <FlagPin squad="a">{twoSquads ? (startsTogether ? 'A 组 · B 组' : 'A 组') : '起点'}</FlagPin>
            </Marker>
          )}
          {traceB?.end && !endsTogether && (
            <Marker {...traceB.end} z={36}>
              <FlagPin squad="b">{twoSquads ? 'B 组终点' : '终点'}</FlagPin>
            </Marker>
          )}
          {traceA?.end && (
            <Marker {...traceA.end} z={37}>
              <FlagPin squad="a">
                {twoSquads && endsTogether ? (
                  <>
                    <MeetupIcon size={16} />
                    汇合
                  </>
                ) : goesHome ? (
                  <>
                    <UcpaChaletIcon size={16} />
                    到家
                  </>
                ) : (
                  '终点'
                )}
              </FlagPin>
            </Marker>
          )}

          {gpsXY && gpsOnSheet && (
            <Marker {...gpsXY} z={50}>
              <span
                role="img"
                aria-label="你的位置"
                className="pointer-events-none absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center"
              >
                <span className="arc-pulse absolute inset-0 rounded-full bg-pine" />
                <span className="relative size-4.5 rounded-full border-3 border-white bg-pine shadow-paper" />
              </span>
            </Marker>
          )}
        </div>
      </div>

      {!(sheetOpen && selection) && (
        <div
          className="pointer-events-none absolute right-2.5 text-ink"
          style={{ top: 'calc(3.5rem + env(safe-area-inset-top, 0px))' }}
        >
          <CompassRoseSvg size={44} />
        </div>
      )}

      {/* Controls ride on top of the card, so the two can never overlap. */}
      <div
        ref={chromeRef}
        className="pointer-events-none absolute inset-x-0 flex flex-col justify-end gap-2 px-2.5 pb-2.5"
        style={{
          top: 'calc(3.5rem + env(safe-area-inset-top, 0px))',
          bottom: sheetOpen ? `${SHEET_SHARE * 100}%` : sheetPeeking ? `${PEEK_COVER_REM}rem` : 0,
        }}
      >
        <div role="status" className="flex-none">
          {gpsMessage && !gpsNoteHidden && !selection && (
            <div className="paper-card pointer-events-auto flex w-fit items-center pl-3 text-label">
              <p className="min-w-0 py-2">{gpsMessage}</p>
              <button
                type="button"
                onClick={dismissGpsNote}
                aria-label="关闭提示"
                className="press grid size-12 flex-none place-items-center rounded-paper active:bg-sunken"
              >
                <CloseIcon size={18} />
              </button>
            </div>
          )}
        </div>

        {/* Hidden, not removed: the camera keeps writing to the scale bar. */}
        <div className={`flex-none items-end justify-between gap-2 ${sheetOpen && selection ? 'hidden' : 'flex'}`}>
          {/* Over an open sheet the strip of map is short, and a route may start in this very corner. */}
          <div className={`min-w-0 flex-col items-start gap-1.5 ${sheetOpen ? 'hidden' : 'flex'}`}>
            <div
              role="group"
              aria-label="地图显示什么"
              className="pointer-events-auto flex overflow-hidden rounded-paper border border-line-strong bg-surface shadow-paper"
            >
              {layers.map(({ mode, label }) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={layerMode === mode}
                  onClick={() => {
                    setSelection(null);
                    onLayerModeChange(mode);
                  }}
                  className="h-12 border-l border-line px-2.5 text-label font-medium whitespace-nowrap first:border-l-0 focus-visible:-outline-offset-3 active:bg-sunken aria-pressed:bg-pine-wash aria-pressed:font-semibold aria-pressed:text-pine aria-pressed:shadow-[inset_0_-3px_0_var(--color-pine)]"
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="tnum flex items-center gap-2 text-micro" style={HALO}>
              <span aria-hidden="true" className="flex items-center gap-1.5">
                <span ref={scaleBarRef} className="block h-1.5 border-x-2 border-b-2 border-ink" />
                <span ref={scaleTextRef} />
              </span>
              <span>© OpenStreetMap</span>
            </p>
          </div>

          <div className="pointer-events-auto ml-auto flex flex-none flex-col overflow-hidden rounded-paper border border-line-strong bg-surface shadow-paper">
            <MapButton
              label={gpsStatus === 'locating' ? '正在定位' : '定位，看看我在哪'}
              busy={gpsStatus === 'locating'}
              onClick={locate}
            >
              <LocateIcon
                size={24}
                className={gpsStatus === 'locating' ? 'animate-pulse text-pine' : gpsStatus === 'ready' ? 'text-pine' : ''}
              />
            </MapButton>
            {!selection && !sheetOpen && (
              <>
                <MapButton label="放大" onClick={() => camera.zoomStep(1.8)}>
                  <span className="text-display font-medium">+</span>
                </MapButton>
                <MapButton label="缩小" onClick={() => camera.zoomStep(1 / 1.8)}>
                  <span className="text-display font-medium">−</span>
                </MapButton>
                <MapButton label="回到全山" onClick={() => camera.home()}>
                  <span className="text-label font-semibold">全山</span>
                </MapButton>
              </>
            )}
          </div>
        </div>

        {selection && (
          <div ref={cardRef} className="flex min-h-0 flex-col" onClickCapture={guardCard}>
            <FeatureDrawerCard
              key={`${selection.kind}-${selection.id}`}
              selection={selection}
              display={display}
              graph={graph}
              profile={profile}
              closedEdgeIds={closedEdgeIds}
              closedAtByEdge={closedAtByEdge}
              onToggleClosedEdge={onToggleClosedEdge}
              onToggleClosedEdges={onToggleClosedEdges}
              onPickOrigin={(id, label) => {
                closeCard();
                onPickOrigin(id, label);
              }}
              onPickDestination={(id, label) => {
                closeCard();
                onPickDestination(id, label);
              }}
              onClose={closeCard}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function MapButton({ label, busy = false, onClick, children }: { label: string; busy?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-busy={busy}
      onClick={onClick}
      className="grid size-12 place-items-center border-t border-line first:border-t-0 focus-visible:-outline-offset-3 active:bg-sunken"
    >
      {children}
    </button>
  );
}
