/**
 * Build the Les Arcs routing graph and display pack from cached ground truth.
 *
 *   pnpm build:graph            writes the two JSON packs and the audit report
 *   pnpm build:graph --gaps     also prints unresolved gaps (for curating links)
 *
 * Inputs : data/raw-cache/{les-arcs-overpass,dem-grid}.json, src/data/map-bounds.json,
 *          data/curated-overrides.json
 * Outputs: src/data/les-arcs-graph.json, src/data/les-arcs-display.json,
 *          docs/graph-audit-report.md
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { reachableFrom } from '../src/engine/router.ts';
import type {
  BeginnerArea,
  CuratedInfo,
  DisplayLift,
  DisplayPeak,
  DisplayPiste,
  FlatFlag,
  HubPoint,
  LiftType,
  MaxGrade,
  PisteGrade,
  ResortSide,
  SkiDisplay,
  SkiEdge,
  SkiGraph,
  SkiNode,
  ZoneInfo,
} from '../src/engine/types.ts';

const path = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const readJson = <T>(p: string): T => JSON.parse(readFileSync(path(p), 'utf8')) as T;
const SHOW_GAPS = process.argv.includes('--gaps');

/* ---------------------------- constants --------------------------------- */

const SAINTE_FOY_LON = 6.878;
/** Calibrated on the real gap distribution; see the audit report. */
const SNAP_M = 35;
/** A piste-to-piste snap may not climb more than this. */
const SNAP_RISE_M = 3;
/** ...nor drop more than this: a steep step between two runs is a bank, not a walk. */
const SNAP_DROP_M = 8;
/** Station snaps work both ways, so the height gap must be small. */
const STATION_DZ_M = 8;
const TRANSFER_MAX_M = 250;
/** Below this a DEM height difference does not prove a direction by itself. */
const DEM_PROOF_M = 6;
const WALK_M_PER_MIN = 60;
const CLIMB_M_PER_MIN = 10;

/* ------------------------------ inputs ---------------------------------- */

type Tags = Record<string, string>;
interface OsmNode { type: 'node'; id: number; lat: number; lon: number; tags?: Tags }
interface OsmWay { type: 'way'; id: number; nodes: number[]; tags?: Tags }
interface Overpass { osm3s: { timestamp_osm_base: string }; elements: (OsmNode | OsmWay)[] }
interface Dem {
  minLat: number; maxLat: number; minLon: number; maxLon: number;
  cols: number; rows: number; elevations: number[];
}
interface Bounds {
  minLat: number; maxLat: number; minLon: number; maxLon: number;
  minMercX: number; maxMercX: number; minMercY: number; maxMercY: number;
  width: number; height: number;
}
interface CuratedHub {
  id: string; name: string; shortName: string; lat: number; lon: number;
  hasNavette: boolean; meetup: boolean; meetSpot: string; note: string | null;
  roadAccess: boolean;
  /** Refs: "lift:<name>:top|bottom" or "osm:<node id>". */
  links: string[];
  briefed?: { lat: number; lon: number; reason: string };
}
interface Curated {
  sourceDate: string;
  pedestrianDownLifts: { names: string[]; source: string };
  liftClosing: {
    source: string; verified: Record<string, string>; defaultClosesAt: string;
  };
  liftMinutes: Record<string, number>;
  navette: { source: string; links: { from: string; to: string; minutes: number }[] };
  walks: {
    from: string; to: string; lengthM: number; minutes: number; minutesBack: number; note: string;
  }[];
  transfers: {
    from: string; to: string; twoWay: boolean; why: string;
    /** Set on links that slide downhill on snow: they then obey the grade ceiling. */
    grade?: PisteGrade;
    /** Id of an entry in `hazards`. */
    hazard?: string;
  }[];
  hazards: {
    id: string; pistes?: string[]; lifts?: string[]; side?: ResortSide; note: string;
    flat?: FlatFlag; evidence: string;
  }[];
  hubs: CuratedHub[];
  zones: { id: string; name: string; side: ResortSide; lat: number; lon: number; memory: string; wayHome: string }[];
  sideBoundaries: {
    ridge: [number, number][]; peiseyMaxLat: number;
    villaroger: { minLat: number; minLon: number };
  };
  info: CuratedInfo;
}

const osm = readJson<Overpass>('data/raw-cache/les-arcs-overpass.json');
const dem = readJson<Dem>('data/raw-cache/dem-grid.json');
const bounds = readJson<Bounds>('src/data/map-bounds.json');
const curated = readJson<Curated>('data/curated-overrides.json');

const fail = (msg: string): never => {
  throw new Error(`build:graph: ${msg}`);
};

/* ----------------------------- geometry --------------------------------- */

interface Pt { lat: number; lon: number; key: string; layer: boolean }

const DEG_M = 111_195;
const COS_LAT = Math.cos((45.57 * Math.PI) / 180);
const dist = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  Math.hypot((a.lat - b.lat) * DEG_M, (a.lon - b.lon) * DEG_M * COS_LAT);

function elevation(p: { lat: number; lon: number }): number | null {
  const r = ((dem.maxLat - p.lat) / (dem.maxLat - dem.minLat)) * (dem.rows - 1);
  const c = ((p.lon - dem.minLon) / (dem.maxLon - dem.minLon)) * (dem.cols - 1);
  if (r < 0 || c < 0 || r > dem.rows - 1 || c > dem.cols - 1) return null;
  const r0 = Math.min(Math.floor(r), dem.rows - 2);
  const c0 = Math.min(Math.floor(c), dem.cols - 2);
  const u = r - r0;
  const v = c - c0;
  const at = (i: number, j: number) => dem.elevations[i * dem.cols + j] ?? NaN;
  const z =
    (1 - u) * ((1 - v) * at(r0, c0) + v * at(r0, c0 + 1)) +
    u * ((1 - v) * at(r0 + 1, c0) + v * at(r0 + 1, c0 + 1));
  return Number.isFinite(z) ? z : null;
}
const ele = (p: { lat: number; lon: number }): number =>
  elevation(p) ?? fail(`point outside DEM: ${p.lat},${p.lon}`);

const lengthOf = (pts: Pt[]) =>
  pts.reduce((sum, p, i) => (i === 0 ? 0 : sum + dist(pts[i - 1]!, p)), 0);

function project(p: { lat: number; lon: number }): [number, number] {
  const R = 6378137;
  const x = (R * p.lon * Math.PI) / 180;
  const y = R * Math.log(Math.tan(Math.PI / 4 + (p.lat * Math.PI) / 360));
  return [
    ((x - bounds.minMercX) / (bounds.maxMercX - bounds.minMercX)) * bounds.width,
    ((bounds.maxMercY - y) / (bounds.maxMercY - bounds.minMercY)) * bounds.height,
  ];
}
const metresPerPx = ((bounds.maxMercX - bounds.minMercX) / bounds.width) * COS_LAT;

function simplify(pts: [number, number][], tol: number): [number, number][] {
  if (pts.length < 3) return pts;
  const a = pts[0]!;
  const b = pts[pts.length - 1]!;
  let worst = -1;
  let at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
    const d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
    if (d > worst) {
      worst = d;
      at = i;
    }
  }
  if (worst <= tol) return [a, b];
  return [...simplify(pts.slice(0, at + 1), tol).slice(0, -1), ...simplify(pts.slice(at), tol)];
}
const inMap = ([x, y]: [number, number]) => x >= 0 && y >= 0 && x <= bounds.width && y <= bounds.height;
const toPx = (pts: Pt[]): number[] =>
  simplify(pts.map(project).filter(inMap), 0.5).flatMap(([x, y]) => [
    Math.round(x * 10) / 10,
    Math.round(y * 10) / 10,
  ]);

function sideOf(p: { lat: number; lon: number }): ResortSide {
  const { ridge, peiseyMaxLat, villaroger } = curated.sideBoundaries;
  if (p.lat >= villaroger.minLat && p.lon >= villaroger.minLon) return 'villaroger';
  let ridgeLon = ridge[0]![1];
  for (let i = 1; i < ridge.length; i++) {
    const [la0, lo0] = ridge[i - 1]!;
    const [la1, lo1] = ridge[i]!;
    if (p.lat >= la0) {
      const t = Math.min(1, (p.lat - la0) / (la1 - la0));
      ridgeLon = lo0 + t * (lo1 - lo0);
    }
  }
  if (p.lon > ridgeLon) return 'back';
  return p.lat < peiseyMaxLat ? 'peisey' : 'front';
}

/* ------------------------- 1. filter raw OSM ----------------------------- */

const osmNodes = new Map<number, OsmNode>();
for (const e of osm.elements) if (e.type === 'node') osmNodes.set(e.id, e);

const excluded = new Map<string, string[]>();
const exclude = (reason: string, item: string) => {
  const list = excluded.get(reason) ?? [];
  list.push(item);
  excluded.set(reason, list);
};

const LIFT_TYPES: Record<string, LiftType> = {
  gondola: 'gondola',
  cable_car: 'cable_car',
  chair_lift: 'chair_lift',
  mixed_lift: 'mixed_lift',
  drag_lift: 'drag_lift',
  't-bar': 'drag_lift',
  'j-bar': 'drag_lift',
  platter: 'drag_lift',
  rope_tow: 'drag_lift',
  magic_carpet: 'magic_carpet',
};

interface RawPiste {
  id: number; pts: Pt[]; name: string | null; grade: PisteGrade; mogul: boolean;
  groomed: 'yes' | 'no' | 'unknown'; track: boolean;
}
interface RawLift { id: number; pts: Pt[]; name: string | null; type: LiftType; duration: number | null }

const pistes: RawPiste[] = [];
const lifts: RawLift[] = [];
const carpets: RawLift[] = [];
const displayOnlyLifts: RawLift[] = [];

const ptsOf = (w: OsmWay, layer = false): Pt[] =>
  w.nodes.flatMap((id) => {
    const n = osmNodes.get(id);
    return n ? [{ lat: n.lat, lon: n.lon, key: `n${id}`, layer }] : [];
  });
const outside = (pts: Pt[]) => pts.some((p) => elevation(p) === null || p.lon > SAINTE_FOY_LON);

function gradeOf(t: Tags): PisteGrade {
  if (t['piste:grooming'] === 'backcountry') return 'natur';
  switch (t['piste:difficulty']) {
    case 'novice': return 'green';
    case 'easy': return 'blue';
    case 'intermediate': return 'red';
    case 'advanced': return 'black';
    case 'expert':
    case 'extreme':
    case 'freeride': return 'natur';
    default: return 'unknown';
  }
}

function parseMinutes(v: string | undefined): number | null {
  if (!v) return null;
  const [m, s] = v.split(':').map(Number);
  const n = (m ?? NaN) + (s ?? 0) / 60;
  return Number.isFinite(n) && n > 0 ? n : null;
}

for (const w of osm.elements) {
  if (w.type !== 'way') continue;
  const t = w.tags ?? {};
  const label = `${t['piste:name'] ?? t.name ?? '(无名)'} [${w.id}]`;

  if (t.railway === 'funicular') {
    const pts = ptsOf(w);
    // The passing loop and the station stub are separate ways; only the full line is a ride.
    if (lengthOf(pts) < 1000) exclude('缆索铁路的会车岔线 / 站内短轨', label);
    else lifts.push({ id: w.id, pts, name: t.name ?? null, type: 'funicular', duration: null });
    continue;
  }
  if (t.aerialway) {
    const type = LIFT_TYPES[t.aerialway];
    if (!type) {
      exclude(`非载客索道 aerialway=${t.aerialway}`, label);
      continue;
    }
    const pts = ptsOf(w);
    if (pts.length < 2) continue;
    const raw: RawLift = { id: w.id, pts, name: t.name ?? null, type, duration: parseMinutes(t['aerialway:duration']) };
    if (pts.some((p) => p.lon > SAINTE_FOY_LON)) exclude('Sainte-Foy（lon > 6.878）', label);
    else if (outside(pts)) {
      exclude('一端在地图外（La Plagne 方向，仅展示）', label);
      displayOnlyLifts.push(raw);
    } else if (type === 'magic_carpet') carpets.push(raw);
    else lifts.push(raw);
    continue;
  }
  if (t['piste:type'] !== 'downhill') continue;
  const pts = ptsOf(w, t.bridge === 'yes' || t.tunnel === 'yes');
  if (pts.length < 2) continue;
  if (pts.some((p) => p.lon > SAINTE_FOY_LON)) exclude('Sainte-Foy（lon > 6.878）', label);
  else if (t.area === 'yes') exclude('area=yes 闭合面', label);
  else if (pts[0]!.key === pts[pts.length - 1]!.key) exclude('首尾相接的闭合线', label);
  else if (t['piste:abandoned'] === 'yes') exclude('piste:abandoned=yes 已废弃雪道', label);
  else if (outside(pts)) exclude('超出地图 / DEM 范围', label);
  else {
    const g = t['piste:grooming'];
    pistes.push({
      id: w.id,
      pts,
      name: t['piste:name'] ?? t.name ?? null,
      grade: gradeOf(t),
      mogul: g === 'mogul',
      groomed: g === 'mogul' || g === 'backcountry' || g === 'no' ? 'no' : g ? 'yes' : 'unknown',
      track: t.highway !== undefined,
    });
  }
}

/* ----------------------- 2. verify directions ---------------------------- */

const flipped: string[] = [];
const label = (p: { name: string | null; id: number }) => `${p.name ?? '(无名)'} [${p.id}]`;
const dropOf = (pts: Pt[]) => ele(pts[0]!) - ele(pts[pts.length - 1]!);

for (const l of lifts) {
  const rise = -dropOf(l.pts);
  if (rise < 0) l.pts.reverse();
}
const routableLifts = lifts.filter((l) => {
  if (-dropOf(l.pts) >= 3) return true;
  exclude('缆车方向 DEM 无法确认（高差 < 3 m）', label(l));
  return false;
});

const verified = new Set<RawPiste>();
let pending: RawPiste[] = [];
for (const p of pistes) {
  const drop = dropOf(p.pts);
  if (drop < -DEM_PROOF_M) {
    p.pts.reverse();
    flipped.push(`${label(p)}：DEM ${Math.round(-drop)} m，已翻转`);
    verified.add(p);
  } else if (drop >= 1) verified.add(p); // drawn direction and DEM agree
  else pending.push(p);
}
/** Level ways: keep the drawn direction only when verified neighbours flow the same way. */
for (let changed = true; changed; ) {
  changed = false;
  // People set off from lift tops and finish at lift bases, so those count as neighbours too.
  const starts = new Set(routableLifts.map((l) => l.pts[0]!.key));
  const ends = new Set(routableLifts.map((l) => l.pts[l.pts.length - 1]!.key));
  for (const p of verified) {
    for (const q of p.pts.slice(0, -1)) starts.add(q.key);
    for (const q of p.pts.slice(1)) ends.add(q.key);
  }
  pending = pending.filter((p) => {
    const a = p.pts[0]!.key;
    const b = p.pts[p.pts.length - 1]!.key;
    const forward = ends.has(a) || starts.has(b);
    const backward = (ends.has(b) && !starts.has(b)) || (starts.has(a) && !ends.has(a));
    if (!forward || backward) return true;
    verified.add(p);
    changed = true;
    return false;
  });
}
for (const p of pending) exclude('雪道方向无法确认（平或微上坡，且上下游不支持）', `${label(p)}：${Math.round(-dropOf(p.pts))} m`);

/* ----------------------------- 3. snapping ------------------------------- */

const ways = [...verified];
const splitKeys = new Set<string>();
const pointByKey = new Map<string, Pt>();

const uses = new Map<string, number>();
for (const w of ways)
  for (const [i, p] of w.pts.entries()) {
    const end = i === 0 || i === w.pts.length - 1;
    uses.set(p.key, (uses.get(p.key) ?? 0) + (end ? 2 : 1));
  }
for (const [k, n] of uses) if (n >= 2) splitKeys.add(k);

/** Nearest point on a way; inserts a vertex when it falls inside a segment. */
function nearestOn(w: RawPiste, p: { lat: number; lon: number }): { d: number; at: number; pt: Pt } {
  let best = { d: Infinity, at: 0, pt: w.pts[0]! };
  for (let i = 0; i < w.pts.length - 1; i++) {
    const a = w.pts[i]!;
    const b = w.pts[i + 1]!;
    if (a.layer) continue; // never snap onto a bridge or into a tunnel
    const ax = (b.lon - a.lon) * COS_LAT;
    const ay = b.lat - a.lat;
    const len2 = ax * ax + ay * ay;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.lon - a.lon) * COS_LAT * ax + (p.lat - a.lat) * ay) / len2));
    const q = { lat: a.lat + t * (b.lat - a.lat), lon: a.lon + t * (b.lon - a.lon) };
    const d = dist(p, q);
    if (d < best.d) {
      const near = dist(q, a) < 6 ? a : dist(q, b) < 6 ? b : null;
      best = { d, at: i, pt: near ?? { ...q, key: `s${w.id}_${i}_${Math.round(t * 100)}`, layer: false } };
    }
  }
  return best;
}
function useSnapPoint(w: RawPiste, hit: { at: number; pt: Pt }): string {
  if (!w.pts.some((q) => q.key === hit.pt.key)) w.pts.splice(hit.at + 1, 0, hit.pt);
  splitKeys.add(hit.pt.key);
  pointByKey.set(hit.pt.key, hit.pt);
  return hit.pt.key;
}

interface Link { from: string; to: string; lengthM: number; dz: number; source: 'derived-snap' | 'reviewed'; why: string; grade?: PisteGrade; hazard?: string }
const links = new Map<string, Link>();
function addLink(a: Pt, b: Pt, source: Link['source'], why: string, extra: Pick<Link, 'grade' | 'hazard'> = {}) {
  if (a.key === b.key || links.has(`${a.key}>${b.key}`)) return;
  links.set(`${a.key}>${b.key}`, { from: a.key, to: b.key, lengthM: dist(a, b), dz: ele(a) - ele(b), source, why, ...extra });
}

const gaps: { what: string; pt: Pt; d: number; other: string }[] = [];
const allGapDistances: number[] = [];

// Piste ends that lead nowhere, and piste starts nobody can reach.
const flowIn = new Set<string>();
const flowOut = new Set<string>();
for (const w of ways) {
  for (const p of w.pts.slice(0, -1)) flowOut.add(p.key);
  for (const p of w.pts.slice(1)) flowIn.add(p.key);
}
const liftEnds = new Map<string, Pt>();
for (const l of routableLifts) {
  liftEnds.set(l.pts[0]!.key, l.pts[0]!);
  liftEnds.set(l.pts[l.pts.length - 1]!.key, l.pts[l.pts.length - 1]!);
}

function snapPisteEnd(w: RawPiste, end: 'start' | 'finish') {
  const p = end === 'start' ? w.pts[0]! : w.pts[w.pts.length - 1]!;
  const done = end === 'start' ? flowIn.has(p.key) : flowOut.has(p.key);
  if (done || liftEnds.has(p.key)) return;
  const z = ele(p);
  const hits = ways
    .filter((o) => o !== w && !o.pts.some((q) => q.key === p.key))
    .map((o) => ({ o, hit: nearestOn(o, p) }))
    .filter(({ hit }) => hit.d <= TRANSFER_MAX_M)
    .filter(({ hit }) => {
      const dz = z - ele(hit.pt);
      // dz is the drop out of a finish, but the climb out of the other run for a start.
      const drop = end === 'finish' ? dz : -dz;
      return drop >= -SNAP_RISE_M && drop <= SNAP_DROP_M;
    })
    .sort((a, b) => a.hit.d - b.hit.d);
  const best = hits[0];
  const nearestLift = Math.min(...[...liftEnds.values()].map((q) => dist(p, q)));
  if (best) allGapDistances.push(Math.min(best.hit.d, nearestLift));
  if (best && best.hit.d <= SNAP_M) {
    useSnapPoint(best.o, best.hit);
    if (end === 'finish') addLink(p, best.hit.pt, 'derived-snap', `${label(w)} 末端 → ${label(best.o)}`);
    else addLink(best.hit.pt, p, 'derived-snap', `${label(best.o)} → ${label(w)} 起点`);
  } else if (nearestLift > SNAP_M) {
    gaps.push({ what: `${end} ${label(w)} ${w.grade} z=${Math.round(z)}`, pt: p, d: Math.min(best?.hit.d ?? Infinity, nearestLift), other: best ? label(best.o) : '-' });
  }
}
for (const w of ways) {
  snapPisteEnd(w, 'start');
  snapPisteEnd(w, 'finish');
}

// Lift stations: both ways, because people also start or stop at a station.
for (const l of routableLifts) {
  for (const which of ['bottom', 'top'] as const) {
    const p = which === 'bottom' ? l.pts[0]! : l.pts[l.pts.length - 1]!;
    const hits = ways.map((o) => ({ o, hit: nearestOn(o, p) })).sort((a, b) => a.hit.d - b.hit.d);
    let joined = 0;
    const touched = new Set([p.key]);
    for (const { o, hit } of hits) {
      if (hit.d > SNAP_M) break;
      if (o.pts.some((q) => touched.has(q.key))) {
        joined++; // already connected through a shared junction
        continue;
      }
      if (Math.abs(ele(p) - ele(hit.pt)) > STATION_DZ_M) continue;
      touched.add(useSnapPoint(o, hit));
      addLink(p, hit.pt, 'derived-snap', `${label(l)} ${which} ↔ ${label(o)}`);
      addLink(hit.pt, p, 'derived-snap', `${label(l)} ${which} ↔ ${label(o)}`);
      joined++;
    }
    for (const [key, q] of liftEnds) {
      if (key !== p.key && dist(p, q) <= SNAP_M && Math.abs(ele(p) - ele(q)) <= STATION_DZ_M)
        addLink(p, q, 'derived-snap', `${label(l)} ${which} ↔ 相邻缆车站`);
    }
    if (!joined) gaps.push({ what: `lift-${which} ${label(l)} ${l.type} z=${Math.round(ele(p))}`, pt: p, d: hits[0]!.hit.d, other: label(hits[0]!.o) });
  }
}

/* ------------------ 4. curated transfers, walks and hubs ------------------ */

const hubKey = (id: string) => `hub-${id}`;
function resolveRef(ref: string): Pt {
  const [kind, name, end] = ref.split(':');
  if (kind === 'hub') {
    const h = curated.hubs.find((x) => x.id === name) ?? fail(`unknown hub ${ref}`);
    return { lat: h.lat, lon: h.lon, key: hubKey(h.id), layer: false };
  }
  if (kind === 'lift') {
    const found = routableLifts.filter((l) => l.name === name);
    if (found.length !== 1) fail(`ref ${ref} matches ${found.length} lifts`);
    const pts = found[0]!.pts;
    return end === 'bottom' ? pts[0]! : end === 'top' ? pts[pts.length - 1]! : fail(`bad ref ${ref}`);
  }
  if (kind === 'osm') {
    const key = `n${name}`;
    const pt = ways.flatMap((w) => w.pts).find((p) => p.key === key) ?? fail(`ref ${ref} is not on a routable piste`);
    splitKeys.add(key);
    return pt;
  }
  return fail(`bad ref ${ref}`);
}

for (const t of curated.transfers) {
  const a = resolveRef(t.from);
  const b = resolveRef(t.to);
  if (dist(a, b) > TRANSFER_MAX_M) fail(`transfer ${t.from} -> ${t.to} is ${Math.round(dist(a, b))} m, limit ${TRANSFER_MAX_M}`);
  const extra = { grade: t.grade, hazard: t.hazard };
  addLink(a, b, 'reviewed', t.why, extra);
  if (t.twoWay) addLink(b, a, 'reviewed', t.why, extra);
}
for (const h of curated.hubs) {
  const a = resolveRef(`hub:${h.id}`);
  if (h.links.length === 0) fail(`hub ${h.id} has no links`);
  for (const ref of h.links) {
    const b = resolveRef(ref);
    if (dist(a, b) > TRANSFER_MAX_M) fail(`hub ${h.id} -> ${ref} is ${Math.round(dist(a, b))} m, limit ${TRANSFER_MAX_M}`);
    addLink(a, b, 'reviewed', `${h.shortName} ↔ ${ref}`);
    addLink(b, a, 'reviewed', `${h.shortName} ↔ ${ref}`);
  }
}

if (SHOW_GAPS) {
  for (const g of gaps.sort((x, y) => x.d - y.d))
    console.log(`${Math.round(g.d)} m\t${g.what}\t-> ${g.other}\t(${g.pt.lat.toFixed(4)},${g.pt.lon.toFixed(4)}) ${g.pt.key}`);
}

/* ------------------------------ 5. edges --------------------------------- */

const points = new Map<string, Pt>();
const nodeNames = new Map<string, string>();
const edgeGeometry = new Map<string, Pt[]>();
let edges: SkiEdge[] = [];
const round = (n: number, d = 0) => Math.round(n * 10 ** d) / 10 ** d;

/** Flat verdict from 25 m samples. Cat-tracks cut into a slope never get better than "possible". */
function flatOf(pts: Pt[], track: boolean): FlatFlag {
  const step = 25;
  const samples: number[] = [];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const len = dist(a, b);
    for (let s = carry; s < len; s += step) {
      const t = s / len;
      samples.push(ele({ lat: a.lat + t * (b.lat - a.lat), lon: a.lon + t * (b.lon - a.lon) }));
    }
    carry = (((carry - len) % step) + step) % step;
  }
  samples.push(ele(pts[pts.length - 1]!));
  const longest = (maxSlope: number) => {
    let best = 0;
    for (let i = 0; i < samples.length; i++)
      for (let j = samples.length - 1; j > i; j--) {
        const run = (j - i) * step;
        if (run <= best) break;
        if ((samples[i]! - samples[j]!) / run < maxSlope) {
          best = run;
          break;
        }
      }
    return best;
  };
  if (longest(0.03) >= 150) return track ? 'possible' : 'yes';
  if (longest(0.05) >= 100) return 'possible';
  return 'no';
}

const hazardUse = new Map<string, number>();
function hazardFor(kind: 'piste' | 'lift', name: string | null, side: ResortSide) {
  if (!name) return null;
  for (const h of curated.hazards) {
    const names = kind === 'piste' ? h.pistes : h.lifts;
    if (!names?.includes(name) || (h.side && h.side !== side)) continue;
    hazardUse.set(h.id, (hazardUse.get(h.id) ?? 0) + 1);
    return h;
  }
  return null;
}

const base = {
  mogul: false, grade: null, groomed: null, liftType: null, pedestrianDown: 'no', isDownload: false,
  direction: 'verified', closesAt: null, closesAtVerified: false, closesAtSource: null, hazardNote: null,
} as const;

let ghostCount = 0;
const mid = (pts: Pt[]) => pts[Math.floor(pts.length / 2)]!;

for (const w of ways) {
  let from = 0;
  let part = 0;
  for (let i = 1; i < w.pts.length; i++) {
    if (i < w.pts.length - 1 && !splitKeys.has(w.pts[i]!.key)) continue;
    const pts = w.pts.slice(from, i + 1);
    from = i;
    const drop = dropOf(pts);
    const id = `p${w.id}${part === 0 ? '' : `.${part}`}`;
    part++;
    if (drop < -DEM_PROOF_M) {
      ghostCount++;
      exclude('岔口间净爬升 > 6 m 的雪道段', `${label(w)}：+${Math.round(-drop)} m`);
      continue;
    }
    const a = pts[0]!;
    const b = pts[pts.length - 1]!;
    if (a.key === b.key) continue;
    points.set(a.key, a);
    points.set(b.key, b);
    edgeGeometry.set(id, pts);
    edges.push({
      ...base, id, osmIds: [w.id], kind: 'piste', from: a.key, to: b.key, name: w.name, grade: w.grade,
      groomed: w.groomed, mogul: w.mogul, lengthM: lengthOf(pts), dropM: drop, flat: w.track ? 'possible' : 'no',
      side: sideOf(mid(pts)), minutes: null, connection: 'osm-shared-node',
    });
  }
}
const trackIds = new Set(ways.filter((w) => w.track).map((w) => w.id));

/** Edges carry this key; the sentence itself is in graph.meta.closesAtSources. */
const CLOSING_SOURCE = 'lift-closing';
const rideSpeed: Record<LiftType, number> = {
  gondola: 300, cable_car: 420, chair_lift: 140, mixed_lift: 240, funicular: 400, drag_lift: 130, magic_carpet: 40, unknown: 100,
};
const pedDown = new Set(curated.pedestrianDownLifts.names);
const liftNames = new Set(routableLifts.map((l) => l.name));
for (const n of [...pedDown, ...Object.keys(curated.liftClosing.verified), ...Object.keys(curated.liftMinutes)])
  if (!liftNames.has(n)) fail(`curated lift "${n}" does not exist in OSM`);

for (const l of routableLifts) {
  const a = l.pts[0]!;
  const b = l.pts[l.pts.length - 1]!;
  points.set(a.key, a);
  points.set(b.key, b);
  if (l.name) {
    nodeNames.set(a.key, `${l.name} 下站`);
    nodeNames.set(b.key, `${l.name} 上站`);
  }
  const lengthM = lengthOf(l.pts);
  const verifiedClose = l.name ? curated.liftClosing.verified[l.name] : undefined;
  const side = sideOf(a);
  const up: SkiEdge = {
    ...base, id: `l${l.id}`, osmIds: [l.id], kind: 'lift', from: a.key, to: b.key, name: l.name, liftType: l.type,
    pedestrianDown: l.name && pedDown.has(l.name) ? 'yes' : 'no', lengthM, dropM: dropOf(l.pts), flat: 'no', side,
    minutes: round((l.name ? curated.liftMinutes[l.name] : undefined) ?? l.duration ?? lengthM / rideSpeed[l.type], 1),
    closesAt: verifiedClose ?? curated.liftClosing.defaultClosesAt, closesAtVerified: verifiedClose !== undefined,
    closesAtSource: verifiedClose ? CLOSING_SOURCE : null, connection: 'osm-shared-node',
    hazardNote: hazardFor('lift', l.name, side)?.id ?? null,
  };
  edges.push(up);
  edgeGeometry.set(up.id, l.pts);
  if (up.pedestrianDown === 'yes')
    // The curated time is the last ride UP; nobody has confirmed the last ride down.
    edges.push({ ...up, id: `${up.id}~down`, from: b.key, to: a.key, dropM: -up.dropM, isDownload: true, closesAtVerified: false, closesAtSource: null });
}

const walkMinutes = (len: number, dz: number) => round(len / WALK_M_PER_MIN + Math.max(0, -dz) / CLIMB_M_PER_MIN, 1);
let walkSeq = 0;
for (const l of links.values()) {
  const a = points.get(l.from) ?? pointByKey.get(l.from) ?? (l.from.startsWith('hub-') ? resolveRef(`hub:${l.from.slice(4)}`) : ways.flatMap((w) => w.pts).find((p) => p.key === l.from)!);
  const b = points.get(l.to) ?? pointByKey.get(l.to) ?? (l.to.startsWith('hub-') ? resolveRef(`hub:${l.to.slice(4)}`) : ways.flatMap((w) => w.pts).find((p) => p.key === l.to)!);
  points.set(a.key, a);
  points.set(b.key, b);
  if (l.hazard) {
    if (!curated.hazards.some((h) => h.id === l.hazard)) fail(`transfer names unknown hazard ${l.hazard}`);
    hazardUse.set(l.hazard, (hazardUse.get(l.hazard) ?? 0) + 1);
  }
  edges.push({
    ...base, grade: l.grade ?? null, hazardNote: l.hazard ?? null, id: `w${walkSeq++}`, osmIds: [], kind: 'walk', from: l.from, to: l.to, name: null, lengthM: l.lengthM,
    dropM: l.dz, flat: 'no', side: sideOf(a), minutes: walkMinutes(l.lengthM, l.dz), connection: l.source,
  });
}
for (const w of curated.walks) {
  const a = resolveRef(`hub:${w.from}`);
  const b = resolveRef(`hub:${w.to}`);
  const dz = ele(a) - ele(b);
  const common = { ...base, osmIds: [], kind: 'walk' as const, name: w.note, lengthM: w.lengthM, flat: 'no' as const, side: sideOf(a), connection: 'reviewed' as const };
  edges.push({ ...common, id: `walk-${w.from}-${w.to}`, from: a.key, to: b.key, dropM: dz, minutes: w.minutes });
  edges.push({ ...common, id: `walk-${w.from}-${w.to}~back`, from: b.key, to: a.key, dropM: -dz, minutes: w.minutesBack });
}
for (const n of curated.navette.links) {
  const a = resolveRef(`hub:${n.from}`);
  const b = resolveRef(`hub:${n.to}`);
  for (const [x, y, suffix] of [[a, b, ''], [b, a, '~back']] as const)
    edges.push({
      ...base, id: `nav-${n.from}-${n.to}${suffix}`, osmIds: [], kind: 'navette', from: x.key, to: y.key, name: 'Navette',
      lengthM: dist(x, y), dropM: ele(x) - ele(y), flat: 'no', side: sideOf(x), minutes: n.minutes, connection: 'reviewed',
    });
}
for (const h of curated.hubs) {
  nodeNames.set(hubKey(h.id), h.shortName);
  points.set(hubKey(h.id), resolveRef(`hub:${h.id}`));
}

/* ------- 6. merge OSM fragments that are one piste to a human ------------- */

for (let changed = true; changed; ) {
  changed = false;
  const inc = new Map<string, SkiEdge[]>();
  const out = new Map<string, SkiEdge[]>();
  for (const e of edges) {
    out.set(e.from, [...(out.get(e.from) ?? []), e]);
    inc.set(e.to, [...(inc.get(e.to) ?? []), e]);
  }
  const gone = new Set<SkiEdge>();
  for (const [node, ins] of inc) {
    const outs = out.get(node) ?? [];
    const a = ins[0]!;
    const b = outs[0];
    if (ins.length !== 1 || outs.length !== 1 || !b || a === b || gone.has(a) || gone.has(b)) continue;
    if (a.kind !== 'piste' || b.kind !== 'piste' || a.from === b.to) continue;
    if (a.name !== b.name || a.grade !== b.grade || a.mogul !== b.mogul || a.groomed !== b.groomed || a.side !== b.side) continue;
    a.to = b.to;
    a.osmIds = [...new Set([...a.osmIds, ...b.osmIds])];
    a.lengthM += b.lengthM;
    a.dropM += b.dropM;
    edgeGeometry.set(a.id, [...edgeGeometry.get(a.id)!, ...edgeGeometry.get(b.id)!.slice(1)]);
    out.set(node, []);
    inc.set(b.to, (inc.get(b.to) ?? []).map((e) => (e === b ? a : e)));
    gone.add(b);
    changed = true;
  }
  edges = edges.filter((e) => !gone.has(e));
}
for (const e of edges) {
  if (e.kind === 'piste') {
    const hazard = hazardFor('piste', e.name, e.side);
    e.flat = hazard?.flat ?? flatOf(edgeGeometry.get(e.id)!, e.osmIds.some((id) => trackIds.has(id)));
    e.hazardNote = hazard?.id ?? null;
  }
  e.lengthM = Math.max(1, round(e.lengthM));
  e.dropM = round(e.dropM);
}
for (const h of curated.hazards) if (!hazardUse.get(h.id)) fail(`hazard ${h.id} matches no edge`);

const usedNodes = new Set(edges.flatMap((e) => [e.from, e.to]));
const nodes: SkiNode[] = [...usedNodes].sort().map((id) => {
  const p = points.get(id) ?? fail(`missing point ${id}`);
  return { id, lat: round(p.lat, 5), lon: round(p.lon, 5), ele: round(ele(p)), side: sideOf(p), name: nodeNames.get(id) ?? null };
});
const hubs: HubPoint[] = curated.hubs.map((h) => ({
  id: h.id, name: h.name, shortName: h.shortName, lat: h.lat, lon: h.lon, ele: round(ele(h)), side: sideOf(h), nodeId: hubKey(h.id),
  hasNavette: h.hasNavette, roadAccess: h.roadAccess, meetup: h.meetup, meetSpot: h.meetSpot, note: h.note,
}));
const graph: SkiGraph = {
  meta: {
    sourceDate: curated.sourceDate, osmSnapshot: osm.osm3s.timestamp_osm_base,
    attribution: '© OpenStreetMap contributors (ODbL)', snapMaxM: SNAP_M,
    hazardNotes: Object.fromEntries(curated.hazards.map((h) => [h.id, h.note])),
    closesAtSources: { [CLOSING_SOURCE]: curated.liftClosing.source },
  },
  nodes, edges, hubs,
};

/* ------------------------------ 7. display -------------------------------- */

const displayPistes: DisplayPiste[] = edges
  .filter((e) => e.kind === 'piste')
  .map((e) => ({ id: e.id, name: e.name, grade: e.grade ?? 'unknown', mogul: e.mogul, routable: true, pts: toPx(edgeGeometry.get(e.id)!) }));
for (const p of pending)
  displayPistes.push({ id: `osm-${p.id}`, name: p.name, grade: p.grade, mogul: p.mogul, routable: false, pts: toPx(p.pts) });

const showLift = (l: RawLift, routable: boolean): DisplayLift => {
  const z0 = elevation(l.pts[0]!);
  const z1 = elevation(l.pts[l.pts.length - 1]!);
  return {
    id: routable ? `l${l.id}` : `osm-${l.id}`, name: l.name, liftType: l.type, routable,
    pedestrianDown: l.name && pedDown.has(l.name) ? 'yes' : l.type === 'magic_carpet' ? 'unknown' : 'no',
    bottomEle: z0 === null ? null : round(z0), topEle: z1 === null ? null : round(z1),
    pts: toPx(clipToMap(l.pts)),
  };
};
/** The Vanoise Express leaves the sheet: cut it at the border instead of dropping it. */
function clipToMap(pts: Pt[]): Pt[] {
  if (pts.every((p) => inMap(project(p)))) return pts;
  const out: Pt[] = [];
  for (let i = 1; i < pts.length; i++)
    for (let k = i === 1 ? 0 : 1; k <= 100; k++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      const q = { ...a, lat: a.lat + (k / 100) * (b.lat - a.lat), lon: a.lon + (k / 100) * (b.lon - a.lon) };
      if (inMap(project(q))) out.push(q);
    }
  return out;
}
const displayLifts = [
  ...routableLifts.map((l) => showLift(l, true)),
  ...lifts.filter((l) => !routableLifts.includes(l)).map((l) => showLift(l, false)),
  ...carpets.map((l) => showLift(l, false)),
  ...displayOnlyLifts.map((l) => showLift(l, false)),
];

const px = (p: { lat: number; lon: number }) => {
  const [x, y] = project(p);
  return { x: round(x, 1), y: round(y, 1) };
};
const peaks: DisplayPeak[] = [...osmNodes.values()]
  .filter((n) => n.tags?.natural === 'peak' && n.tags.name && elevation(n) !== null && n.lon <= SAINTE_FOY_LON)
  .map((n) => ({ id: `n${n.id}`, name: n.tags!.name!, ele: Number.parseFloat(n.tags!.ele ?? '') || round(ele(n)), ...px(n) }))
  .sort((a, b) => b.ele - a.ele);
const zones: ZoneInfo[] = curated.zones.map(({ lat, lon, ...z }) => ({ ...z, ...px({ lat, lon }) }));
const beginnerAreas: BeginnerArea[] = [
  ...carpets.map((l) => ({ id: `osm-${l.id}`, name: l.name, kind: 'magic_carpet' as const, ...px(l.pts[0]!) })),
  ...edges.filter((e) => e.kind === 'piste' && e.grade === 'green' && e.lengthM >= 100)
    .map((e) => ({ id: e.id, name: e.name, kind: 'green_piste' as const, ...px(mid(edgeGeometry.get(e.id)!)) })),
];
const display: SkiDisplay = {
  width: bounds.width, height: bounds.height, metresPerPx: round(metresPerPx, 4),
  bounds: { minMercX: bounds.minMercX, maxMercX: bounds.maxMercX, minMercY: bounds.minMercY, maxMercY: bounds.maxMercY },
  pistes: displayPistes.filter((p) => p.pts.length >= 4), lifts: displayLifts, peaks, zones, beginnerAreas, info: curated.info,
};

/* ------------------------- 8. invariants + output -------------------------- */

const nodeIds = new Set(nodes.map((n) => n.id));
if (new Set(edges.map((e) => e.id)).size !== edges.length) fail('duplicate edge ids');
for (const e of edges) {
  if (!nodeIds.has(e.from) || !nodeIds.has(e.to)) fail(`edge ${e.id} dangles`);
  if (e.kind === 'piste' && e.dropM < -DEM_PROOF_M) fail(`uphill piste ${e.id} ${e.name}`);
  if (e.kind === 'lift' && !e.isDownload && e.dropM >= 0) fail(`lift ${e.name} goes down`);
  if (e.isDownload && !pedDown.has(e.name ?? '')) fail(`download on ${e.name}`);
}
const CAPS: MaxGrade[] = ['green', 'blue', 'red', 'black'];
const reach = CAPS.map((maxGrade) => {
  const fwd = reachableFrom(graph, 'ucpa-1600', { maxGrade, avoidDragLifts: true });
  const back = reachableFrom(graph, 'ucpa-1600', { maxGrade, avoidDragLifts: true }, 'backward');
  return { maxGrade, fwd, back };
});
for (const h of hubs) {
  const degree = edges.filter((e) => e.from === h.nodeId && e.kind === 'walk').length;
  if (degree === 0) fail(`hub ${h.id} is not connected`);
}

const graphJson = JSON.stringify(graph);
const displayJson = JSON.stringify(display);
writeFileSync(path('src/data/les-arcs-graph.json'), graphJson);
writeFileSync(path('src/data/les-arcs-display.json'), displayJson);

const count = <T,>(items: T[], f: (x: T) => string) => {
  const m = new Map<string, number>();
  for (const x of items) m.set(f(x), (m.get(f(x)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
};
const table = (head: string[], rows: (string | number)[][]) =>
  [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const nameOf = (id: string) => nodeNames.get(id) ?? id;
const snapped = edges.filter((e) => e.kind === 'walk' && e.connection === 'derived-snap');
const reviewed = [...links.values()].filter((l) => l.source === 'reviewed');
const bucket = (lo: number, hi: number) => allGapDistances.filter((d) => d > lo && d <= hi).length;

const GRID_M = Math.round(((dem.maxLat - dem.minLat) / (dem.rows - 1)) * DEG_M);
const report = `# 图数据审计报告

由 \`pnpm build:graph\` 自动生成，请勿手改。OSM 快照 ${graph.meta.osmSnapshot}；人工数据 ${curated.sourceDate}。

> 本报告只对照了 OSM 几何与 DEM 高程，没有人到现场核对。正式使用前，回程关键连接仍须由熟悉当地的人或当季官方雪道图确认。

> **高程精度**：构建用的 \`dem-grid.json\` 是 ${dem.rows}×${dem.cols} 的**下采样网格，格距约 ${GRID_M} m**，由约 27 m 的 Terrarium 源瓦片抽稀而来。窄于一个格子的陡坎、路堤、挡墙它看不见；OSM 抓取里也没有悬崖和护栏。下文所有「高差」都是这张 ${GRID_M} m 网格的双线性插值，不是实测。

## 1. 规模

- 节点 ${nodes.length}，边 ${edges.length}，枢纽 ${hubs.length}
- 路由包 ${(graphJson.length / 1024).toFixed(0)} KB，展示包 ${(displayJson.length / 1024).toFixed(0)} KB（未压缩）

${table(['类型', '数量'], count(edges, (e) => (e.isDownload ? 'lift（下行）' : e.kind)))}

${table(['雪道等级', '段数', '总长 km'], count(edges.filter((e) => e.kind === 'piste'), (e) => e.grade!).map(([g, n]) => [g, n, (edges.filter((e) => e.grade === g).reduce((s, e) => s + e.lengthM, 0) / 1000).toFixed(1)]))}

平路标记：${count(edges.filter((e) => e.kind === 'piste'), (e) => e.flat).map(([k, n]) => `${k} ${n}`).join('，')}。雪猫道（OSM 带 highway 标签）最多标 possible，因为 ${GRID_M} m 格距的 DEM 在陡坡侧面不可靠。

## 2. 从 UCPA 1600 出发的可达性

不坐拖牵、不坐 Navette、不坐缆车下行。「能回来」= 从该处能滑或坐缆车回到 UCPA。

${table(['上限', '能到的节点', '能到且能回来', ...hubs.map((h) => h.shortName)], reach.map((r) => [r.maxGrade, r.fwd.size, [...r.fwd].filter((n) => r.back.has(n)).length, ...hubs.map((h) => (r.fwd.has(h.nodeId) ? (r.back.has(h.nodeId) ? '往返' : '仅去') : r.back.has(h.nodeId) ? '仅回' : '—'))]))}

## 3. 自动吸附

规则：雪道断头 ≤ ${SNAP_M} m 接到最近雪道，且爬升 ≤ ${SNAP_RISE_M} m、下降 ≤ ${SNAP_DROP_M} m；缆车站 ≤ ${SNAP_M} m 双向连接，且高差 ≤ ${STATION_DZ_M} m；不吸附到桥和隧道。

这些连接的意思是「几何上很近」，**不是「验证过能走」**：上限 ${SNAP_M} m 小于格距 ${GRID_M} m，两端多半落在同一个格子里，高差限制只能挡住大的落差。其中长于 15 m 的 ${snapped.filter((e) => e.lengthM > 15).length} 条，连同第 4 节全部人工换乘，都应列入现场核对清单。

断头缺口分布：≤10 m ${bucket(-1, 10)}，10–25 m ${bucket(10, 25)}，25–35 m ${bucket(25, 35)}，35–60 m ${bucket(35, 60)}，60–250 m ${bucket(60, 250)}。

共 ${snapped.length} 条推导连接：

${table(['连接', '长度 m', '落差 m'], [...links.values()].filter((l) => l.source === 'derived-snap').map((l) => [l.why, Math.round(l.lengthM), Math.round(l.dz)]))}

## 4. 人工列出的换乘步行（≤ ${TRANSFER_MAX_M} m）

${table(['从', '到', '长度 m', '落差 m', '难度', '理由'], reviewed.map((l) => [nameOf(l.from), nameOf(l.to), Math.round(l.lengthM), Math.round(l.dz), l.grade ?? '—', l.why]))}

## 5. 方向翻转（DEM 与 OSM 画法相反且高差 > ${DEM_PROOF_M} m）

${flipped.map((f) => `- ${f}`).join('\n')}

## 6. 剔除清单

${[...excluded].map(([reason, items]) => `### ${reason}：${items.length}\n\n${items.join('；')}`).join('\n\n')}

## 7. 未连接的断头（保持断开，不补线）

${table(['位置', '最近 m', '最近的雪道'], gaps.sort((a, b) => a.d - b.d).map((g) => [g.what, Number.isFinite(g.d) ? Math.round(g.d) : '> 250', g.other]))}

## 8. 对任务书坐标的更正

${curated.hubs.filter((h) => h.briefed).map((h) => `- **${h.name}**：任务书 (${h.briefed!.lat}, ${h.briefed!.lon})，改为 (${h.lat}, ${h.lon})，相距 ${Math.round(dist(h, h.briefed!))} m。${h.briefed!.reason}`).join('\n')}

**仍未解决，要到现场量**：UCPA 枢纽的 DEM 高程是 ${Math.round(ele(curated.hubs.find((h) => h.id === 'ucpa-1600')!))} m，Arc 1600 枢纽是 ${Math.round(ele(curated.hubs.find((h) => h.id === 'arc-1600-front')!))} m；任务书却说两者步行 420 m、约 7 分钟。请在 UCPA 正门口读一次 GPS 坐标和海拔，再改枢纽坐标与 \`minutesBack\`。在那之前，上坡方向按 ${curated.walks[0]!.minutesBack} 分钟计。

## 9. 人工险情标注的依据

${curated.hazards.map((h) => `- **${h.id}**（${hazardUse.get(h.id)} 处）：${h.evidence}`).join('\n')}
`;
writeFileSync(path('docs/graph-audit-report.md'), report);

console.log(`nodes ${nodes.length}, edges ${edges.length}, ghosts excluded ${ghostCount}`);
console.log(`graph ${(graphJson.length / 1024).toFixed(1)} KB, display ${(displayJson.length / 1024).toFixed(1)} KB`);
for (const r of reach)
  console.log(`${r.maxGrade}: reach ${r.fwd.size}, round trip ${[...r.fwd].filter((n) => r.back.has(n)).length} | ` +
    hubs.map((h) => `${h.id}:${r.fwd.has(h.nodeId) ? '>' : '-'}${r.back.has(h.nodeId) ? '<' : '-'}`).join(' '));
