/**
 * World geometry of pistes and cables, on the CPU and without `three`: used by lines.ts for the
 * instance buffers, by AlpineWorld for hit testing, and by the tests.
 */
import type { SkiDisplay } from '../engine/types';
import type { Frame } from './frame';
import type { Heightfield, Point2 } from './heightfield';
import { projectPoint, type View } from './rig';
import type { DrawableEdge } from './sceneAdapter';
import type { Vec3 } from './types';

const LIFT_CLEAR_M = 9;
const PISTE_LIFT_M = 0.35;
const CABLE_PIECE_M = 120;

/**
 * display.json is cropped at the west edge of the old map, which would end these two cables in
 * mid-air. Far stations from OpenStreetMap, ways 48061002 and 818116169 (ODbL).
 */
const OFF_SHEET_END: Readonly<Record<string, { lat: number; lon: number }>> = {
  'osm-48061002': { lat: 45.549238, lon: 6.7394277 },
  'osm-818116169': { lat: 45.5493248, lon: 6.7394204 }
};

export interface LineSet {
  /** Segments of edge i: start[i] .. start[i + 1]. */
  start: Uint32Array;
  count: number;
  /** x y z per segment. */
  p0: Float32Array;
  p1: Float32Array;
  /** Normal of the mesh triangle the segment lies in; 0 0 0 for cables. */
  normal: Float32Array;
  /** Stations of each lift, [first, last]; null for pistes and off-map ends. */
  stations: ([Vec3, Vec3] | null)[];
}

/** One Chaikin pass: display.json is simplified, so its bends are hard corners. */
function soften(pts: readonly Point2[]): Point2[] {
  if (pts.length < 3) return [...pts];
  const out: Point2[] = [pts[0]!];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i]!;
    const [bx, bz] = pts[i + 1]!;
    out.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
  }
  out.push(pts[pts.length - 1]!);
  return out;
}

/** Upper convex hull of the ground profile plus 9 m: straight in plan, taut in section. */
export function tautCable(field: Heightfield, ends: readonly Point2[]): Vec3[] {
  const ground = field.splitPolylineOnMeshGrid(ends, 25);
  const profile: { d: number; p: Vec3 }[] = [];
  let d = 0;
  ground.forEach((p, i) => {
    if (i > 0) d += Math.hypot(p.x - ground[i - 1]!.x, p.z - ground[i - 1]!.z);
    profile.push({ d, p: { x: p.x, y: p.y + LIFT_CLEAR_M, z: p.z } });
  });
  const hull: typeof profile = [];
  for (const q of profile) {
    while (hull.length > 1) {
      const a = hull[hull.length - 2]!;
      const b = hull[hull.length - 1]!;
      if ((b.d - a.d) * (q.p.y - a.p.y) < (b.p.y - a.p.y) * (q.d - a.d)) break;
      hull.pop();
    }
    hull.push(q);
  }
  // Plan position still follows the profile (a funicular bends); the height comes from the hull.
  const out: Vec3[] = [];
  let h = 0;
  let last = -Infinity;
  for (const q of profile) {
    while (h + 2 < hull.length && hull[h + 1]!.d < q.d) h++;
    const a = hull[h]!;
    const b = hull[h + 1] ?? a;
    const isHull = q === a || q === b;
    if (!isHull && ends.length === 2 && q.d - last < CABLE_PIECE_M) continue;
    const k = b.d > a.d ? (q.d - a.d) / (b.d - a.d) : 0;
    out.push({ x: q.p.x, y: a.p.y + (b.p.y - a.p.y) * k, z: q.p.z });
    last = q.d;
  }
  return out;
}

export function buildLineSet(frame: Frame, field: Heightfield, display: SkiDisplay, edges: readonly DrawableEdge[]): LineSet {
  const pts = new Map<string, number[]>();
  for (const p of display.pistes) pts.set(p.id, p.pts);
  for (const l of display.lifts) pts.set(l.id, l.pts);

  const paths: Vec3[][] = [];
  const stations: LineSet['stations'] = [];
  for (const e of edges) {
    const px = pts.get(e.id) ?? [];
    let flat: Point2[] = [];
    for (let i = 0; i + 1 < px.length; i += 2) {
      const w = frame.displayPxToWorld(display, px[i]!, px[i + 1]!);
      flat.push([w.x, w.z]);
    }
    if (flat.length < 2) {
      paths.push([]);
      stations.push(null);
      continue;
    }
    if (e.kind === 'piste') {
      const path = field.splitPolylineOnMeshGrid(soften(soften(flat)), 10);
      // The same small lift everywhere keeps each piece parallel to its triangle.
      for (const p of path) p.y += PISTE_LIFT_M;
      paths.push(path);
      stations.push(null);
      continue;
    }
    const far = OFF_SHEET_END[e.id];
    if (far) {
      const w = frame.toWorld(far.lat, far.lon);
      const cut = px[0]! < px[px.length - 2]! ? 0 : flat.length - 1;
      flat[cut] = [w.x, w.z];
    }
    // A cable is straight in plan between its stations; only tracks on the ground may bend.
    if (e.landmark) flat = [flat[0]!, flat[flat.length - 1]!];
    const path = tautCable(field, flat);
    paths.push(path);
    stations.push([path[0]!, path[path.length - 1]!]);
  }

  const start = new Uint32Array(edges.length + 1);
  paths.forEach((p, i) => (start[i + 1] = start[i]! + Math.max(p.length - 1, 0)));
  const count = start[edges.length]!;
  const p0 = new Float32Array(count * 3);
  const p1 = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  paths.forEach((path, i) => {
    for (let k = 0; k + 1 < path.length; k++) {
      const a = path[k]!;
      const b = path[k + 1]!;
      const at = (start[i]! + k) * 3;
      p0.set([a.x, a.y, a.z], at);
      p1.set([b.x, b.y, b.z], at);
      if (edges[i]!.kind === 'piste') normal.set(field.meshNormal((a.x + b.x) / 2, (a.z + b.z) / 2), at);
    }
  });
  return { start, count, p0, p1, normal, stations };
}

/**
 * Arc length of every segment end in CSS px of one accepted, uncropped view. Dashes are cut by this
 * and not by metres, so a steep pitch does not squash them. It runs on from one edge into the next
 * of the same run, so short edges do not restart the dash.
 */
export function screenArc(set: LineSet, edges: readonly DrawableEdge[], v: View): Float32Array {
  const out = new Float32Array(set.count * 2);
  const at = (a: Float32Array, k: number) => projectPoint(v, a[k * 3]!, a[k * 3 + 1]!, a[k * 3 + 2]!);
  const key = (e: DrawableEdge, a: Float32Array, k: number) =>
    `${e.grade}|${e.name}|${Math.round(a[k * 3]!)}|${Math.round(a[k * 3 + 2]!)}`;
  const byStart = new Map<string, number[]>();
  const ends = new Set<string>();
  edges.forEach((e, i) => {
    if (set.start[i] === set.start[i + 1]) return;
    const k = key(e, set.p0, set.start[i]!);
    byStart.set(k, [...(byStart.get(k) ?? []), i]);
    ends.add(key(e, set.p1, set.start[i + 1]! - 1));
  });
  const done = new Uint8Array(edges.length);
  const follow = (first: number) => {
    const queue: [number, number][] = [[first, 0]];
    for (let item = queue.pop(); item; item = queue.pop()) {
      const [i, from] = item;
      if (done[i]) continue;
      done[i] = 1;
      let s = from;
      for (let k = set.start[i]!; k < set.start[i + 1]!; k++) {
        const a = at(set.p0, k);
        const b = at(set.p1, k);
        out[k * 2] = s;
        if (a.depth > 80 && b.depth > 80) s += Math.hypot(b.x - a.x, b.y - a.y);
        out[k * 2 + 1] = s;
      }
      if (set.start[i + 1]! > set.start[i]!) {
        for (const next of byStart.get(key(edges[i]!, set.p1, set.start[i + 1]! - 1)) ?? []) queue.push([next, s]);
      }
    }
  };
  // Tops of runs first, then whatever only exists inside a loop.
  edges.forEach((e, i) => {
    if (set.start[i] !== set.start[i + 1] && !ends.has(key(e, set.p0, set.start[i]!))) follow(i);
  });
  edges.forEach((_, i) => follow(i));
  return out;
}
