import { readdirSync, readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { InstancedMesh, PerspectiveCamera, type InstancedBufferGeometry, type Mesh, type Object3D } from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { classifyLifts, classifyPistes, isUnverifiedDownloadRoute } from '../src/engine/classify';
import { computeReturnToUCPA, findRoute } from '../src/engine/router';
import type { ReturnPlan, RouteOptions, RouteResult } from '../src/engine/types';
import { AlpineWorld, MAX_DRAW_CALLS } from '../src/world/AlpineWorld';
import { createFrame, FWD, RIGHT, type Frame, type TerrainMeta } from '../src/world/frame';
import { clearAbove, LIFT_LIMIT, liftFor, veilOf, type Covered } from '../src/world/framing';
import { Heightfield, MESH_N } from '../src/world/heightfield';
import { LANDMARKS, onScreen, placesOf, projectLandmarks } from '../src/world/landmarks';
import { buildLineSet, screenArc } from '../src/world/lineGeometry';
import { LineLayer } from '../src/world/lines';
import { RenderLoop } from '../src/world/loop';
import { decodeHeightPng, decodePng } from '../src/world/png16';
import { applyView, cropOf, effectiveVFovDeg, GLIDE_MS, hFovDeg, hops, LIFT_MS, projectPoint, Rig, RIG_EDGES } from '../src/world/rig';
import { isActive, SceneAdapter, WALK_MAX_M } from '../src/world/sceneAdapter';
import { lineShader, PIGMENT } from '../src/world/shaders';
import { buildTerrain, sharedUniforms, type TerrainTextures } from '../src/world/terrain';
import { PisteVisualState as S, VIEWPOINTS, type LiftClass, type PisteClass, type SceneInput, type ScenePlan, type SceneReturn } from '../src/world/types';
import { byId, display, graph, HUBS, lift } from './helpers';

const root = new URL('../public/terrain-v2/', import.meta.url);
const bytes = (name: string): ArrayBuffer => new Uint8Array(readFileSync(new URL(name, root))).buffer;
const meta = JSON.parse(readFileSync(new URL('terrain-meta.json', root), 'utf8')) as TerrainMeta;

let field: Heightfield;
let frame: Frame;
beforeAll(async () => {
  const { core, outer } = meta;
  const [c, o] = await Promise.all([
    decodeHeightPng(bytes(core.files.height), core.encodeMin, core.encodeMax),
    decodeHeightPng(bytes(outer.files.height), outer.encodeMin, outer.encodeMax)
  ]);
  field = new Heightfield(meta, c, o);
  frame = createFrame(meta);
});

const peak = (name: string) => meta.peaks.find((p) => p.name === name)!;

// --- PNG ---
const chunk = (type: string, body: Uint8Array) => {
  const out = new Uint8Array(body.length + 12);
  new DataView(out.buffer).setUint32(0, body.length);
  out.set([...type].map((c) => c.charCodeAt(0)), 4);
  out.set(body, 8);
  return out;
};
const png = (w: number, h: number, colour: number, parts: Uint8Array[], end = true): ArrayBuffer => {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  ihdr.set([8, colour, 0, 0, 0], 8);
  const all = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), ...parts.map((p) => chunk('IDAT', p))];
  if (end) all.push(chunk('IEND', new Uint8Array()));
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  all.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out.buffer;
};

/** Reference encoder: applies the PNG filters straight from the specification. */
function filtered(pixels: Uint8Array, w: number, h: number, bpp: number, filterOf: (y: number) => number): Uint8Array {
  const stride = w * bpp;
  const out = new Uint8Array(h * (stride + 1));
  const px = (x: number, y: number) => (x < 0 || y < 0 ? 0 : pixels[y * stride + x]!);
  for (let y = 0; y < h; y++) {
    const f = filterOf(y);
    out[y * (stride + 1)] = f;
    for (let x = 0; x < stride; x++) {
      const a = px(x - bpp, y), b = px(x, y - 1), c = x < bpp ? 0 : px(x - bpp, y - 1);
      const p = a + b - c;
      const near = [a, b, c].reduce((m, v) => (Math.abs(p - v) < Math.abs(p - m) ? v : m), a);
      out[y * (stride + 1) + 1 + x] = px(x, y) - [0, a, b, Math.floor((a + b) / 2), near][f]!;
    }
  }
  return out;
}

describe('png16', () => {
  it('reads the shipped height maps: Aiguille Rouge 3,226.2 m, Mont Pourri 3,779.1 m', async () => {
    const { core, outer } = meta;
    const c = await decodeHeightPng(bytes(core.files.height), core.encodeMin, core.encodeMax);
    const o = await decodeHeightPng(bytes(outer.files.height), outer.encodeMin, outer.encodeMax);
    expect([c.width, c.height, o.width, o.height]).toEqual([512, 512, 256, 256]);
    // Texel-centred bilinear reading, against the elevation the bake measured.
    for (const [name, ele] of [['Aiguille Rouge', 3226.2], ['Mont Pourri', 3779.1]] as const) {
      const p = peak(name);
      expect(Math.abs(field.sampleCore(p.x, p.z) - ele), name).toBeLessThan(0.5);
    }
    // Highest texel and sum of all 16-bit values, printed by the independent decoder in bake-terrain-v2.py.
    const raw = (h: Float32Array, lo: number, hi: number) => h.reduce((n, v) => n + Math.round(((v - lo) / (hi - lo)) * 65535), 0);
    expect(c.heights.reduce((m, v) => Math.max(m, v))).toBeCloseTo(3788.3787, 2);
    expect(o.heights.reduce((m, v) => Math.max(m, v))).toBeCloseTo(3964.9042, 2);
    expect(raw(c.heights, core.encodeMin, core.encodeMax)).toBe(6864622064);
    expect(raw(o.heights, outer.encodeMin, outer.encodeMax)).toBe(1711644736);
  });

  it.each([[2, 3], [6, 4]])('undoes all five filters, colour type %i', async (colour, bpp) => {
    const w = 13, h = 15;
    const pixels = Uint8Array.from({ length: w * h * bpp }, (_, i) => (i * i * 31 + (i % 7) * 97 + (i >> 3) * 11) & 255);
    const z = new Uint8Array(deflateSync(filtered(pixels, w, h, bpp, (y) => y % 5)));
    // The stream is cut at awkward places on purpose.
    const got = await decodePng(png(w, h, colour, [z.subarray(0, 1), z.subarray(1, 40), z.subarray(40)]));
    expect(got).toMatchObject({ width: w, height: h, bpp });
    expect(got.data).toEqual(pixels);
  });

  it('refuses damaged files instead of guessing', async () => {
    const good = bytes(meta.outer.files.height);
    const bad = new Uint8Array(good.slice(0));
    bad[1] = 0;
    await expect(decodePng(bad.buffer)).rejects.toThrow('not a PNG');
    await expect(decodePng(new ArrayBuffer(3))).rejects.toThrow('not a PNG');
    for (const share of [0.2, 0.6, 0.99]) await expect(decodePng(good.slice(0, Math.floor(good.byteLength * share)))).rejects.toThrow('PNG:');
    const z = new Uint8Array(deflateSync(new Uint8Array(4 * 13)));
    await expect(decodePng(png(4, 4, 2, [z]))).resolves.toBeTruthy();
    await expect(decodePng(png(4, 4, 2, [z.subarray(0, 6)]))).rejects.toThrow('PNG:');
    await expect(decodePng(png(5, 4, 2, [z]))).rejects.toThrow('expected');
    await expect(decodePng(png(0, 4, 2, [z]))).rejects.toThrow('dimensions');
    await expect(decodePng(png(1e6, 4, 2, [z]))).rejects.toThrow('dimensions');
    await expect(decodePng(png(4, 4, 0, [z]))).rejects.toThrow('colour type');
    await expect(decodePng(png(4, 4, 2, []))).rejects.toThrow('no image data');
    await expect(decodePng(png(4, 4, 2, [z], false))).rejects.toThrow('cut short');
  });
});

describe('frame', () => {
  it('agrees with bake-terrain-v2.py to < 1 mm', () => {
    // Printed by the bake script's own to_world() and display_to_geo().
    const golden: [number, number, number, number][] = [
      [45.59812, 6.79917, -1235.091317332793, -3125.4682571968788],
      [45.5519, 6.8487, 2631.5056312878587, 2011.1309144126071],
      [45.616, 6.752, -4913.835861837623, -5114.523466207534],
      [45.526, 6.88, 5077.93432001648, 4888.212047875131]
    ];
    for (const [lat, lon, x, z] of golden) {
      const p = frame.toWorld(lat, lon);
      expect(Math.hypot(p.x - x, p.z - z)).toBeLessThan(1e-3);
    }
    const pixels: [number, number, number, number][] = [
      [0, 0, -4913.835861837623, -5114.523466207534],
      [450, 321.5, -1170.4600833042284, -2445.442495046733],
      [1013.4, 1176.7, 3522.8610570334863, 4654.174955382796]
    ];
    for (const [px, py, x, z] of pixels) {
      const p = frame.displayPxToWorld(display, px, py);
      expect(Math.hypot(p.x - x, p.z - z)).toBeLessThan(1e-3);
    }
  });

  it('locks the 143 degree axis', () => {
    expect([FWD.x, FWD.z, RIGHT.x, RIGHT.z].map((v) => +v.toFixed(6))).toEqual([0.601815, 0.798636, -0.798636, 0.601815]);
    const rouge = frame.axisCoords(peak('Aiguille Rouge').x, peak('Aiguille Rouge').z);
    expect(rouge.a).toBeCloseTo(6435, -1);
    expect(rouge.r).toBeCloseTo(-9, -1);
    for (const id of VIEWPOINTS) {
      const p = meta.rig[id];
      const at = frame.axisCoords(p.position[0], p.position[2]);
      expect(Math.hypot(at.a - p.a, at.r - p.r), id).toBeLessThan(0.2);
    }
  });
});

describe('heightfield', () => {
  const planArea = (a: number, b: number, c: number) => {
    const p = field.positions;
    return ((p[b * 3 + 2]! - p[a * 3 + 2]!) * (p[c * 3]! - p[a * 3]!) - (p[b * 3]! - p[a * 3]!) * (p[c * 3 + 2]! - p[a * 3 + 2]!)) / 2;
  };

  it('puts all 18 peaks on their own vertex, with matching UV', () => {
    expect(meta.peaks).toHaveLength(18);
    expect(new Set(field.peakVertices).size).toBe(18);
    meta.peaks.forEach((p, i) => {
      const k = field.peakVertices[i]!;
      expect(field.positions[k * 3 + 1]).toBeCloseTo(p.y, 2);
      expect(field.sampleMeshHeight(p.x, p.z)).toBeCloseTo(p.y, 1);
      expect(field.uvs[k * 2]! * (field.maxX - field.minX) + field.minX).toBeCloseTo(p.x, 1);
      expect(field.uvs[k * 2 + 1]! * (field.maxZ - field.minZ) + field.minZ).toBeCloseTo(p.z, 1);
    });
  });

  it('has no flipped or thin triangle, and always takes the shorter diagonal', () => {
    const index = field.buildIndex();
    const cell = ((field.maxX - field.minX) / 255) * ((field.maxZ - field.minZ) / 255);
    let worst = Infinity;
    let total = 0;
    for (let i = 0; i < index.length; i += 3) {
      const a = planArea(index[i]!, index[i + 1]!, index[i + 2]!);
      worst = Math.min(worst, a / (cell / 2));
      total += a;
    }
    expect(index).toHaveLength(255 * 255 * 6);
    // One fixed diagonal leaves 0.197 at Signal de l'Aiguille Rouge; the shorter one gives 0.540 there.
    // The bound is 0.50 and not 0.55: Mont Turia lies 0.495 of a cell from its vertex, and neither
    // diagonal can do better than 0.505 beside it.
    expect(worst).toBeGreaterThan(0.5);
    const signal = field.peakVertices[meta.peaks.findIndex((q) => q.name === "Signal de l'Aiguille Rouge")]!;
    let beside = Infinity;
    for (let i = 0; i < index.length; i += 3) {
      const t = [index[i]!, index[i + 1]!, index[i + 2]!] as const;
      if (t.includes(signal)) beside = Math.min(beside, planArea(...t) / (cell / 2));
    }
    expect(beside).toBeGreaterThan(0.53);
    expect(total / (cell * 255 * 255)).toBeCloseTo(1, 5);
    const p = field.positions;
    const d2 = (a: number, b: number) => (p[a * 3]! - p[b * 3]!) ** 2 + (p[a * 3 + 2]! - p[b * 3 + 2]!) ** 2;
    const both = new Set<number>();
    for (let j = 0; j < 255; j++) for (let i = 0; i < 255; i++) {
      const k = j * MESH_N + i;
      const split = field.diagonals[j * 255 + i]!;
      both.add(split);
      const [main, anti] = [d2(k, k + MESH_N + 1), d2(k + 1, k + MESH_N)];
      expect(split === 1 ? main <= anti : anti < main).toBe(true);
    }
    expect(both.size).toBe(2);
  });

  it('samples the same triangles the GPU draws', () => {
    const index = field.buildIndex();
    const p = field.positions;
    for (let t = 0; t < index.length; t += 3 * 97) {
      const v = [index[t]!, index[t + 1]!, index[t + 2]!];
      const at = (axis: number) => v.reduce((n, k, i) => n + p[k * 3 + axis]! * [0.2, 0.3, 0.5][i]!, 0);
      expect(field.sampleMeshHeight(at(0), at(2))).toBeCloseTo(at(1), 1);
    }
  });

  it('keeps every piece of a piste in the plane of one triangle, at most 10 m long', () => {
    let worst = 0;
    let longest = 0;
    const r = peak('Signal de l\'Aiguille Rouge');
    const lines = display.pistes.slice(0, 250).map((d) => {
      const out: [number, number][] = [];
      for (let i = 0; i < d.pts.length; i += 2) {
        const w = frame.displayPxToWorld(display, d.pts[i]!, d.pts[i + 1]!);
        out.push([w.x, w.z]);
      }
      return out;
    });
    // Straight across the moved vertex that used to make the sliver.
    lines.push([[r.x - 400, r.z - 130], [r.x + 390, r.z + 170]]);
    for (const line of lines) {
      const path = field.splitPolylineOnMeshGrid(line);
      for (let i = 0; i + 1 < path.length; i++) {
        const a = path[i]!, b = path[i + 1]!;
        longest = Math.max(longest, Math.hypot(b.x - a.x, b.z - a.z));
        for (const t of [0.25, 0.5, 0.75]) {
          const y = field.sampleMeshHeight(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t);
          worst = Math.max(worst, Math.abs(y - (a.y + (b.y - a.y) * t)));
        }
      }
    }
    expect(longest).toBeLessThanOrEqual(10.001);
    expect(worst).toBeLessThan(0.05);
  });

  it('agrees with all 36 cells of the sight-line table, front view at 2,750 m', () => {
    // 04 section 4.4 on the phone: V visible, H behind a ridge, - outside the frame.
    const order = ['ucpa-1600', 'aiguille-rouge', 'Mont Pourri', 'arc-2000-bowl', 'arc-1950', 'arc-1800-mille8', 'col-de-la-chal', 'plan-peisey', 'villaroger-base'];
    const expected = { 'front-core': 'VVVHH----', 'back-bowl': '-VVVV----', 'front-1800': '-----VV--', 'front-peisey': '-------V-' };
    const places = placesOf(meta);
    const rig = new Rig(meta);
    rig.resize(390, 844);
    expect(rig.viewAt('front-core').y).toBe(2750);
    for (const id of VIEWPOINTS) {
      const view = rig.viewAt(id);
      const row = order.map((name) => {
        const p = places.get(name) ?? peak(name);
        if (!onScreen(view, projectPoint(view, p.x, p.y, p.z))) return '-';
        return field.checkSightline(view, p) ? 'V' : 'H';
      });
      expect(row.join(''), id).toBe(expected[id]);
    }
  });

  it('ends the Arc 2000 leader on the ridge, where the lookdev proof has it', () => {
    const rig = new Rig(meta);
    rig.resize(390, 844);
    const view = rig.viewAt('front-core');
    const names = projectLandmarks(view, field, placesOf(meta), 'front-core');
    const arc = names.find((n) => n.id === 'arc-2000-bowl')!;
    expect(arc).toMatchObject({ occluded: true, inFrame: true });
    expect(Math.abs(arc.y - 392.8)).toBeLessThan(0.5);
    expect(Math.abs(arc.stemEndY - 343.9)).toBeLessThan(2);
    const p = placesOf(meta).get('arc-2000-bowl')!;
    const clear = field.findRidgeClearY(view, p);
    expect(field.checkSightline(view, { ...p, y: clear + 0.1 })).toBe(true);
    expect(field.checkSightline(view, { ...p, y: clear - 0.1 })).toBe(false);
    const rouge = names.find((n) => n.id === 'aiguille-rouge')!;
    expect(rouge).toMatchObject({ occluded: false, eleM: 3226, stemEndY: rouge.y });
    expect(names.at(-1)).toMatchObject({ name: '1800', isEdgeHint: true, edgeDir: 'right', y: 352 });
    // Home has a name from the first second, beside its houses, in the phone and in the desktop picture.
    expect(LANDMARKS['front-core'].places).toContain('ucpa-1600');
    expect(names.map((n) => n.name)).toEqual(['Aiguille Rouge', 'Arc 2000', 'UCPA 1600', '1800']);
    for (const [w, h] of [[390, 844], [375, 667], [1440, 900]] as const) {
      rig.resize(w, h);
      const home = projectLandmarks(rig.viewAt('front-core'), field, placesOf(meta), 'front-core').find((n) => n.id === 'ucpa-1600')!;
      expect(home, `${w}`).toMatchObject({ inFrame: true, occluded: false, beside: true });
      // Clear of the mist at rest, and room for the name on the right.
      expect(home.y / h, `${w}`).toBeLessThan(meta.look.veil.top);
      expect(home.x + 130, `${w}`).toBeLessThan(w);
    }
    for (const id of VIEWPOINTS) expect(LANDMARKS[id].places.length + LANDMARKS[id].hints.length).toBeLessThanOrEqual(4);
  });
});

describe('scene adapter', () => {
  const safePistes = new Map(graph.edges.filter((e) => e.kind === 'piste').map((e) => [e.id, 'safe' as PisteClass]));
  const safeLifts = new Map(graph.edges.filter((e) => e.kind === 'lift' && !e.isDownload).map((e) => [e.id, 'safe' as LiftClass]));
  const input = (plan: ScenePlan) => ({ pistes: safePistes, lifts: safeLifts, plan, muted: false });
  const adapter = () => new SceneAdapter(graph, display);
  const count = (a: SceneAdapter, test: (s: number) => boolean) => a.current.states.reduce((n, s) => n + (test(s) ? 1 : 0), 0);
  const active = (a: SceneAdapter) => count(a, isActive);
  const home = (status?: ReturnPlan['status']): SceneReturn => {
    const p = computeReturnToUCPA(graph, 'arc-1950', { maxGrade: 'blue' }, 14 * 60);
    expect(p.primary?.ok).toBe(true);
    return { status: status ?? p.status, primary: p.primary };
  };
  const fake = (edgeIds: string[]) => ({ ...home().primary!, edgeIds }) as RouteResult;

  it('1. draws nothing for after_dark, too_late, no_route and home, even when handed a route', () => {
    for (const status of ['after_dark', 'too_late', 'no_route', 'home'] as const) {
      const a = adapter();
      const s = a.apply(input({ kind: 'return', plan: home(status) }));
      expect([status, active(a), s.activeCount, s.walks.length]).toEqual([status, 0, 0, 0]);
      // A refusal beside bright blue pistes would contradict itself.
      if (status !== 'home') expect(count(a, (v) => v === S.SAFE_REACHABLE)).toBe(0);
    }
    const a = adapter();
    a.apply(input({ kind: 'return', plan: home() }));
    expect(active(a)).toBeGreaterThan(5);
  });

  it('2. cannot see the backup plan', () => {
    // @ts-expect-error `backup` must not exist on SceneReturn.
    const reach = (p: SceneReturn) => p.backup;
    expect(reach).toBeTypeOf('function');
    // A late plan whose only offer is the backup: smuggled in at run time, it still draws nothing.
    const late = { status: 'too_late', primary: null, backup: home().primary, backupKind: 'ski_late' };
    const a = adapter();
    a.apply(input({ kind: 'return', plan: late as unknown as SceneReturn }));
    expect(active(a)).toBe(0);
    expect(readFileSync(new URL('../src/world/sceneAdapter.ts', import.meta.url), 'utf8')).not.toMatch(/plan\.backup/);
  });

  it('3. gives none of the 8 bus rides any geometry', () => {
    const rides = graph.edges.filter((e) => e.kind === 'navette');
    expect(rides).toHaveLength(8);
    for (const e of rides) {
      const a = adapter();
      const s = a.apply(input({ kind: 'return', plan: { status: 'navette', primary: fake([e.id]) } }));
      expect([active(a), s.walks.length, a.stateOf(e.id)]).toEqual([0, 0, S.HIDDEN]);
      expect(a.edges.some((d) => d.id === e.id)).toBe(false);
    }
  });

  it('4. dots a walk of at most 500 m, and only a walk', () => {
    const p = computeReturnToUCPA(graph, 'arc-1600-front', { maxGrade: 'green', transportOnly: true }, 14 * 60);
    expect(p.status).toBe('walk_home');
    const a = adapter();
    const s = a.apply(input({ kind: 'return', plan: p }));
    expect(active(a)).toBe(0);
    expect(s.walks).toHaveLength(1);
    expect(s.walks[0]!.lengthM).toBeLessThanOrEqual(WALK_MAX_M);
    const long = graph.edges.map((e) => (p.primary!.edgeIds.includes(e.id) ? { ...e, lengthM: 501 } : e));
    const b = new SceneAdapter({ nodes: graph.nodes, edges: long }, display);
    expect(b.apply(input({ kind: 'return', plan: p })).walks).toHaveLength(0);
  });

  it('5. leaves unknown edges HIDDEN', () => {
    const a = adapter();
    expect(a.current.states.every((s) => s === S.HIDDEN)).toBe(true);
    expect(a.stateOf('nobody')).toBe(S.HIDDEN);
    const s = a.apply({ pistes: new Map(), lifts: new Map(), plan: { kind: 'return', plan: { status: 'on_time', primary: fake(['nobody', 'p-missing']) } }, muted: false });
    s.edges.forEach((e, i) => expect(s.states[i]).toBe(e.landmark ? S.OVER_LIMIT_TRACE : S.HIDDEN));
    a.apply({ pistes: new Map([[display.pistes[0]!.id, 'new class' as PisteClass]]), lifts: new Map(), plan: { kind: 'idle' }, muted: false });
    expect(a.stateOf(display.pistes[0]!.id)).toBe(S.HIDDEN);
  });

  it('6. does not draw a way to a place that needs an unverified ride down', () => {
    const down = graph.edges.find((e) => e.isDownload && !e.closesAtVerified)!;
    const route = { ok: true, edgeIds: [...home().primary!.edgeIds, down.id] };
    const a = adapter();
    expect(a.apply(input({ kind: 'route', route, unverifiedDownload: false })).activeCount).toBe(0);
    expect(a.apply(input({ kind: 'meetup', a: route, b: { ok: true, edgeIds: home().primary!.edgeIds } })).activeCount).toBe(0);
    a.apply(input({ kind: 'return', plan: { status: 'on_time', primary: fake([down.id]) } }));
    expect(active(a)).toBe(0);
  });

  it('7. clears before it applies, also when the new answer is broken', () => {
    const a = adapter();
    a.apply(input({ kind: 'return', plan: home() }));
    const before = active(a);
    expect(before).toBeGreaterThan(0);
    a.apply({ pistes: new Map(), lifts: new Map(), plan: { kind: 'idle' }, muted: false });
    expect(active(a)).toBe(0);
    expect(count(a, (s) => s === S.SAFE_REACHABLE)).toBe(0);
    a.apply(input({ kind: 'return', plan: home() }));
    expect(() => a.apply({ ...input({ kind: 'idle' }), plan: { kind: 'route' } as unknown as ScenePlan })).toThrow();
    expect(a.current.states.every((s) => s === S.HIDDEN)).toBe(true);
    a.apply(input({ kind: 'return', plan: home() }));
    expect(a.clear().states.every((s) => s === S.HIDDEN)).toBe(true);
  });

  it('8. never lights a trap, a closed or an unreachable line, and refuses a route over a closed one', () => {
    const ids = [...safePistes.keys()];
    const classes: PisteClass[] = ['trap', 'closed', 'over_limit', 'unreachable'];
    const a = adapter();
    a.apply({ ...input({ kind: 'idle' }), pistes: new Map(ids.map((id, i) => [id, classes[i % 4]!])), lifts: new Map([...safeLifts.keys()].map((id) => [id, 'unreachable'])) });
    expect(count(a, (s) => s !== S.HIDDEN && s < S.TRAP_OR_CLOSED)).toBe(0);
    const plan = home();
    const shut = plan.primary!.edgeIds.find((id) => byId.get(id)!.kind === 'piste')!;
    a.apply({ pistes: new Map([...safePistes, [shut, 'closed']]), lifts: safeLifts, plan: { kind: 'return', plan }, muted: false });
    expect(active(a)).toBe(0);
  });

  /** As the interface hands it over: classified from the start of the route. */
  const real = (from: string, plan: ScenePlan, o: RouteOptions) => ({ pistes: classifyPistes(graph, from, o), lifts: classifyLifts(graph, from, o), plan, muted: false });

  it('cannot be asked without saying whether it is quiet, and whether a ride down is verified', () => {
    const { pistes, lifts, plan } = input({ kind: 'idle' });
    // @ts-expect-error `muted` is required.
    const quiet: SceneInput = { pistes, lifts, plan };
    // @ts-expect-error `unverifiedDownload` is required.
    const ride: ScenePlan = { kind: 'route', route: { ok: false, edgeIds: [] } };
    expect([quiet.muted, 'unverifiedDownload' in ride]).toEqual([undefined, false]);
  });

  it('9. does not draw the way up to a summit that only an unverified ride leaves, flag or no flag', () => {
    for (const maxGrade of ['blue', 'red', 'black'] as const) {
      const o = { maxGrade };
      const route = findRoute(graph, 'ucpa-1600', 'aiguille-rouge-summit', o);
      expect(route.ok && !route.usesDownload && route.edgeIds.includes(lift('Aiguille Rouge').id)).toBe(true);
      const a = adapter();
      const s = a.apply(real('ucpa-1600', { kind: 'route', route, unverifiedDownload: false }, o));
      if (maxGrade === 'black') {
        expect(s.activeCount).toBeGreaterThan(0);
        // The flag alone is enough, whatever the lifts say.
        expect(a.apply(real('ucpa-1600', { kind: 'route', route, unverifiedDownload: true }, o)).activeCount).toBe(0);
      } else expect([maxGrade, s.activeCount, s.walks.length, active(a)]).toEqual([maxGrade, 0, 0, 0]);
    }
    // One lift that is anything but safe, or not classified at all, takes the whole route away.
    const route = findRoute(graph, 'ucpa-1600', 'arc-1800-mille8', { maxGrade: 'blue' });
    const ride = route.edgeIds.find((id) => byId.get(id)!.kind === 'lift')!;
    expect(adapter().apply(input({ kind: 'route', route, unverifiedDownload: false })).activeCount).toBeGreaterThan(0);
    for (const c of ['closed', 'over_limit', 'unreachable', null] as const) {
      const lifts = new Map(safeLifts);
      if (c === null) lifts.delete(ride);
      else lifts.set(ride, c);
      expect(adapter().apply({ ...input({ kind: 'route', route, unverifiedDownload: false }), lifts }).activeCount, String(c)).toBe(0);
    }
  });

  it('10. still draws every other way between two places, classified from its start', () => {
    let drawn = 0;
    const a = adapter();
    for (const maxGrade of ['blue', 'red', 'black'] as const) for (const from of HUBS) {
      const o = { maxGrade };
      const classes = real(from, { kind: 'idle' }, o);
      for (const to of HUBS) {
        const route = findRoute(graph, from, to, o);
        if (!route.ok || !route.edgeIds.some((id) => byId.get(id)!.kind !== 'walk')) continue;
        const refused = isUnverifiedDownloadRoute(graph, route, o);
        const { activeCount } = a.apply({ ...classes, plan: { kind: 'route', route, unverifiedDownload: false } });
        expect(activeCount > 0, `${maxGrade} ${from} -> ${to}`).toBe(!refused);
        if (!refused) drawn++;
      }
    }
    expect(drawn).toBeGreaterThan(100);
  }, 30_000);

  it('11. goes quiet as a whole when muted', () => {
    const a = adapter();
    const idle = real('ucpa-1600', { kind: 'idle' }, { maxGrade: 'blue' });
    a.apply(idle);
    const lit = a.edges.filter((e) => a.stateOf(e.id) === S.SAFE_REACHABLE);
    expect(new Set(lit.map((e) => e.kind))).toEqual(new Set(['piste', 'lift']));
    const before = [...a.current.states];
    a.apply({ ...idle, muted: true });
    expect(count(a, (s) => s === S.SAFE_REACHABLE)).toBe(0);
    expect(active(a)).toBe(0);
    // Only what was lit has changed: a closed run still looks closed.
    before.forEach((s, i) => expect(a.current.states[i]).toBe(s === S.SAFE_REACHABLE ? S.OVER_LIMIT_TRACE : s));
    // A route that is refused after dark leaves nothing bright behind.
    const route = findRoute(graph, 'ucpa-1600', 'aiguille-rouge-summit', { maxGrade: 'blue' });
    a.apply({ ...idle, plan: { kind: 'route', route, unverifiedDownload: false }, muted: true });
    expect(count(a, (s) => s === S.SAFE_REACHABLE || isActive(s))).toBe(0);
    // The walk or the bus home is still shown.
    a.apply({ ...idle, plan: { kind: 'return', plan: home() }, muted: true });
    expect(active(a)).toBeGreaterThan(0);
  });

  it('marks both squads, their shared part, and the current step', () => {
    const route = (from: string, maxGrade: 'blue' | 'black') => findRoute(graph, from, 'ucpa-1600', { maxGrade });
    const [x, y] = [route('arc-1950', 'black'), route('arc-1800-mille8', 'blue')];
    const a = adapter();
    const s = a.apply(input({ kind: 'meetup', a: x, b: y }));
    expect(s.style).toBe('meetup');
    const shared = x.edgeIds.filter((id) => y.edgeIds.includes(id) && byId.get(id)!.kind !== 'walk');
    expect(shared.length).toBeGreaterThan(0);
    for (const id of shared) expect(a.stateOf(id)).toBe(S.ACTIVE_AB);
    expect(count(a, (v) => v === S.ACTIVE_A)).toBeGreaterThan(0);
    expect(count(a, (v) => v === S.ACTIVE_B)).toBeGreaterThan(0);
    expect(count(a, (v) => v === S.SAFE_REACHABLE)).toBe(0);
    expect(a.apply(input({ kind: 'meetup', a: x, b: { ok: false, edgeIds: [] } })).activeCount).toBe(0);
    const step = a.apply({ ...input({ kind: 'route', route: y, unverifiedDownload: false }), activeStepEdgeIds: y.steps[0]!.edgeIds });
    const full = step.edges.filter((_, i) => isActive(step.states[i]!) && !step.pale[i]).map((e) => e.id);
    expect(full.every((id) => y.steps[0]!.edgeIds.includes(id))).toBe(true);
  });
});

describe('line geometry', () => {
  it('covers every piste, reaches the far Vanoise Express station, and stays within budget', () => {
    const { edges } = new SceneAdapter(graph, display);
    const set = buildLineSet(frame, field, display, edges);
    edges.forEach((e, i) => {
      if (e.kind === 'piste') expect(set.start[i + 1]! - set.start[i]!, e.id).toBeGreaterThan(0);
    });
    expect(set.p0.every(Number.isFinite) && set.p1.every(Number.isFinite) && set.normal.every(Number.isFinite)).toBe(true);
    // Two passes of two triangles, next to about 163,000 of ground.
    expect(set.count * 4 + 163_400).toBeLessThan(300_000);
    const far = frame.toWorld(45.549238, 6.7394277);
    const v = set.stations[edges.findIndex((e) => e.id === 'osm-48061002')]!;
    expect(Math.min(...v.map((p) => Math.hypot(p.x - far.x, p.z - far.z)))).toBeLessThan(1);
    edges.forEach((e, i) => {
      if (e.kind !== 'lift') return;
      for (let k = set.start[i]! * 3; k < set.start[i + 1]! * 3; k += 3) {
        expect(set.p0[k + 1]! - field.sampleMeshHeight(set.p0[k]!, set.p0[k + 2]!), `${e.name} above ground`).toBeGreaterThan(8.9);
      }
    });
    const rig = new Rig(meta);
    const arc = screenArc(set, edges, rig.viewAt('front-core'));
    expect(arc.every(Number.isFinite)).toBe(true);
    for (let i = 0; i < edges.length; i++) for (let k = set.start[i]! * 2 + 2; k < set.start[i + 1]! * 2; k += 2) expect(arc[k]).toBe(arc[k - 1]);
  });

  it('draws at most 300,000 triangles in all passes together, whatever band squad B gets', () => {
    const adapter = new SceneAdapter(graph, display);
    const set = buildLineSet(frame, field, display, adapter.edges);
    const rig = new Rig(meta);
    const lines = new LineLayer(frame, field, set, {}, rig.viewAt('front-core'), adapter.edges);
    const ground = buildTerrain(frame, field, {});
    // Counted like the GPU does: every instance of every visible mesh.
    const triangles = (group: Object3D) =>
      (group.children as Mesh[]).filter((m) => m.visible).reduce((sum, m) => {
        const g = m.geometry as InstancedBufferGeometry;
        return sum + ((g.index ?? g.attributes.position!).count / 3) * (m instanceof InstancedMesh ? m.count : (g.instanceCount ?? 1));
      }, 0);
    expect(triangles(ground.group)).toBe(163_363); // what WebGL reported in docs/v2/webgl-gate3/report.json

    const pistes = new Map(graph.edges.filter((e) => e.kind === 'piste').map((e) => [e.id, 'safe' as PisteClass]));
    const lifts = new Map(graph.edges.filter((e) => e.kind === 'lift' && !e.isDownload).map((e) => [e.id, 'safe' as LiftClass]));
    const pieces = (state: number) => adapter.current.states.reduce((n, s, i) => n + (s === state ? set.start[i + 1]! - set.start[i]! : 0), 0);
    const show = (a: RouteResult, b: RouteResult) => adapter.apply({ pistes, lifts, plan: { kind: 'meetup', a, b }, muted: false });
    // The longest band of any meetup between two places, and the longest one with all three kinds of band.
    let worst = { n: 0, a: null as RouteResult | null, b: null as RouteResult | null };
    let apart = worst;
    for (const maxGrade of ['blue', 'red', 'black'] as const) for (const to of HUBS) {
      const routes = HUBS.map((from) => [findRoute(graph, from, to, { maxGrade: 'black' }), findRoute(graph, from, to, { maxGrade })] as const);
      for (const [a] of routes) for (const [, b] of routes) {
        if (!a.ok || !b.ok || a.from === b.from) continue;
        show(a, b);
        const n = pieces(S.ACTIVE_B);
        if (n > worst.n) worst = { n, a, b };
        if (n > apart.n && pieces(S.ACTIVE_A) > 0 && pieces(S.ACTIVE_AB) > 0) apart = { n, a, b };
      }
    }
    const hollow = lines.group.children.find((m) => m.name === 'squad B hollow') as Mesh<InstancedBufferGeometry>;
    const total = ({ a, b }: typeof worst) => {
      lines.setState(show(a!, b!));
      expect(hollow.visible).toBe(true);
      expect(hollow.geometry.instanceCount).toBe(pieces(S.ACTIVE_B));
      return triangles(ground.group) + triangles(lines.group);
    };
    expect(total(worst)).toBeLessThanOrEqual(300_000);
    expect(total(apart)).toBeLessThanOrEqual(296_000);

    // The small buffer holds squad B's own pieces, complete and in the same order as the full one.
    const full = (lines.group.children.find((m) => m.name === 'line cores') as Mesh<InstancedBufferGeometry>).geometry;
    const own = [...Array(full.instanceCount).keys()].filter((k) => full.attributes.iMeta!.getX(k) === S.ACTIVE_B);
    expect(own).toHaveLength(hollow.geometry.instanceCount);
    expect(Object.keys(hollow.geometry.attributes).sort()).toEqual(Object.keys(full.attributes).sort());
    for (const name of ['iP0', 'iP1', 'iNormal', 'iArc', 'iOrder', 'iMeta']) {
      const [from, to] = [full.attributes[name]!, hollow.geometry.attributes[name]!];
      expect(to.count).toBe(own.length);
      expect(own.every((k, i) => [...Array(from.itemSize).keys()].every((c) => from.getComponent(k, c) === to.getComponent(i, c))), name).toBe(true);
    }
    // And it goes away with the meetup.
    lines.setState(adapter.apply({ pistes, lifts, plan: { kind: 'idle' }, muted: false }));
    expect([hollow.visible, hollow.geometry.instanceCount]).toEqual([false, 0]);
    lines.dispose();
    ground.dispose();
  });
});

describe('AlpineWorld without a screen', () => {
  /** The real methods on the real mountain; only the canvas and WebGL are missing. */
  let set: ReturnType<typeof buildLineSet>;
  beforeAll(() => {
    set = buildLineSet(frame, field, display, new SceneAdapter(graph, display).edges);
  });
  const world = (more: Record<string, unknown> = {}) => {
    const adapter = new SceneAdapter(graph, display);
    const rig = new Rig(meta);
    rig.resize(390, 844);
    const fields = { frame, field, rig, adapter, places: placesOf(meta), set, options: { graph }, loop: { invalidate: () => undefined }, ...more };
    const w = Object.create(AlpineWorld.prototype) as AlpineWorld;
    for (const [key, value] of Object.entries(fields)) Object.defineProperty(w, key, { value, writable: true });
    return w;
  };

  it('looks at a place from where it can be seen', () => {
    const w = world();
    expect(Object.fromEntries(HUBS.map((h) => [h, w.bestViewpointForHub(h)]))).toEqual({
      'ucpa-1600': 'front-core', 'arc-1600-front': 'front-core', 'arc-1800-mille8': 'front-1800', 'arc-1950': 'back-bowl', 'arc-2000-bowl': 'back-bowl',
      'col-de-la-chal': 'front-1800', 'plan-peisey': 'front-peisey', 'aiguille-rouge-summit': 'back-bowl', 'villaroger-base': 'back-bowl'
    });
  });

  it('shows every step that any viewpoint can show', () => {
    const w = world();
    const seen = (ids: readonly string[], at: (typeof VIEWPOINTS)[number]) => {
      const view = w.rig.viewAt(at);
      const { adapter } = w as unknown as { adapter: SceneAdapter };
      let n = 0;
      for (const id of ids) {
        const i = adapter.indexOf(id);
        if (i === undefined) continue;
        for (let k = set.start[i]! * 3; k < set.start[i + 1]! * 3; k += 3) {
          const p = { x: set.p0[k]!, y: set.p0[k + 1]! + 3, z: set.p0[k + 2]! };
          if (onScreen(view, projectPoint(view, p.x, p.y, p.z)) && field.checkSightline(view, p)) n++;
        }
      }
      return n;
    };
    let shown = 0;
    for (const from of HUBS) for (const step of findRoute(graph, from, 'ucpa-1600', { maxGrade: 'blue' }).steps) {
      const best = w.bestViewpointForEdges(step.edgeIds);
      const counts = VIEWPOINTS.map((v) => seen(step.edgeIds, v));
      // A handful of pieces can fall between two samples.
      if (Math.max(...counts) < 10) continue;
      shown++;
      expect(seen(step.edgeIds, best), `${step.name} from ${from}: ${best}, ${counts.join()}`).toBeGreaterThanOrEqual(Math.max(...counts) * 0.8);
    }
    expect(shown).toBeGreaterThan(10);
  });

  /** The strip on a phone without a safe area: 38 + 34 below, 16 above, and what the words of a first step take. */
  const words = (height: number, tall: number): Covered => ({ top: height - 72 - tall, right: 390, width: 390, height, sheet: false });

  it('lifts the first step out of the mist, from every place, on the way home and away', () => {
    const w = world();
    let looked = 0;
    for (const from of HUBS) for (const to of HUBS) {
      const first = findRoute(graph, from, to, { maxGrade: 'blue' }).steps.find((s) => s.kind !== 'navette' && s.lengthM >= 25);
      if (!first) continue;
      w.rig.goTo(w.bestViewpointForEdges(first.edgeIds), true);
      const points = w.framing({ edges: first.edgeIds });
      if (points.length === 0) continue;
      looked++;
      const covered = words(844, 176);
      const lift = liftFor(points, covered);
      expect(lift).toBeLessThanOrEqual(LIFT_LIMIT * 844);
      const above = points.filter((p) => p.y - lift < covered.top).length / points.length;
      expect(above, `${from} -> ${to}: ${first.name}, ${lift} px`).toBeGreaterThanOrEqual(0.8);
    }
    expect(looked).toBeGreaterThan(40);
  });

  it('lifts home, the meeting point, the place on the sheet and the place of a refusal clear of what covers them', () => {
    const w = world();
    const stands = (id: string, covered: Covered) => {
      w.rig.goTo(w.bestViewpointForHub(id), true);
      const lift = liftFor(w.framing({ place: id }), covered);
      w.rig.reducedMotion = true;
      w.setLiftPx(lift);
      const { y, inFrame } = w.project(id)!;
      expect(inFrame, id).toBe(true);
      expect(y, `${id} ${covered.height}`).toBeLessThanOrEqual(clearAbove(covered) + 2);
      expect(y, id).toBeGreaterThan(100);
      return lift;
    };
    // Villaroger lies outside every picture; its name at the edge says so.
    for (const id of HUBS.filter((h) => h !== 'villaroger-base')) {
      for (const tall of [110, 176, 200]) stands(id, words(844, tall));
      stands(id, { ...words(844, 140), sheet: true });
    }
    expect(stands('ucpa-1600', words(844, 176))).toBeGreaterThan(80);
  });

  it('keeps the usual lift where the subject is in sight anyway, and none beside a sheet on a wide screen', () => {
    const covered = words(844, 176);
    const usual = Math.round((844 - covered.top) * 0.45);
    expect(liftFor([], covered)).toBe(usual);
    expect(liftFor([{ x: 100, y: 400 }], covered)).toBe(usual);
    expect(liftFor([], { ...covered, top: 300 })).toBe(130);
    expect(veilOf(covered)).toBeCloseTo((covered.top - 10) / 844, 9);
    const desk: Covered = { top: 690, right: 460, width: 1440, height: 900, sheet: true };
    expect([liftFor([{ x: 715, y: 700 }], desk), liftFor([{ x: 200, y: 400 }], desk)]).toEqual([0, 0]);
    expect(liftFor([{ x: 200, y: 720 }], desk)).toBeGreaterThan(70);
  });

  it('goes to where somebody stands, a station as well as a village', () => {
    const w = world();
    expect(w.bestViewpointForHub(lift('Vagère').from)).toBe('front-1800');
    expect(w.bestViewpointForHub(lift('Varet').from)).toBe('back-bowl');
  });

  it('gives a finger more room when zoomed in, up to 1.6 times', () => {
    const w = world({ bare: true });
    const { x, y } = w.project('ucpa-1600')!;
    expect([w.pick(x + 27, y)?.id, w.pick(x + 30, y)]).toEqual(['ucpa-1600', null]);
    w.rig.zoomBy(2.4, x, y);
    const near = w.project('ucpa-1600')!;
    expect([w.pick(near.x + 44, near.y)?.id, w.pick(near.x + 46, near.y)]).toEqual(['ucpa-1600', null]);
  });

  it('goes to the bus stop, not to where the bus arrives, and stays put for what it does not know', () => {
    const w = world();
    const bus = graph.edges.find((e) => e.kind === 'navette' && e.from === graph.hubs.find((h) => h.id === 'arc-1950')!.nodeId)!;
    expect(w.bestViewpointForEdges([bus.id])).toBe('back-bowl');
    w.rig.goTo('front-peisey', true);
    expect([w.bestViewpointForEdges([]), w.bestViewpointForEdges(['nobody']), w.bestViewpointForHub('nowhere')]).toEqual(Array(3).fill('front-peisey'));
  });

  it('falls back to the still image when a frame costs too many draw calls', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const run = (calls: number) => {
        const onContextLost = vi.fn();
        const onFrame = vi.fn();
        let next: ((now: number) => void) | null = null;
        let frames = 0;
        const w = world({
          options: { graph, onContextLost, onFrame }, losses: 0, shownAt: 'front-core', bare: false, camera: new PerspectiveCamera(),
          uniforms: sharedUniforms(frame, {} as TerrainTextures), lines: { settle: () => undefined, group: {} },
          renderer: { render: () => frames++, info: { render: { calls } } }
        });
        const draw = (w as unknown as { render(now: number, moving: boolean): void }).render.bind(w);
        const loop = new RenderLoop({ step: () => false, render: draw, host: { requestFrame: (f) => ((next = f), 1), cancelFrame: () => (next = null), hidden: () => false } });
        Object.defineProperty(w, 'loop', { value: loop });
        for (let i = 0; i < 3; i++) {
          loop.invalidate();
          const f = next as ((now: number) => void) | null;
          next = null;
          f?.(i * 16);
        }
        return { frames, lost: onContextLost.mock.calls, shown: onFrame.mock.calls.length };
      };
      expect(run(MAX_DRAW_CALLS)).toEqual({ frames: 3, lost: [], shown: 3 });
      expect(error).not.toHaveBeenCalled();
      expect(run(MAX_DRAW_CALLS + 1)).toEqual({ frames: 1, lost: [[1]], shown: 0 });
      expect(error).toHaveBeenCalledTimes(1);
    } finally {
      error.mockRestore();
    }
  });
});

describe('rig', () => {
  const right = (c: PerspectiveCamera) => c.matrixWorld.elements.slice(0, 3);
  const locked = (c: PerspectiveCamera) => {
    const [x, y, z] = right(c) as [number, number, number];
    return Math.max(Math.abs(x + 0.798636), Math.abs(y), Math.abs(z - 0.601815));
  };

  it('keeps the right vector at 143 degrees at rest, in every move, under tilt and zoom', () => {
    const camera = new PerspectiveCamera();
    for (const [from, to] of [...RIG_EDGES, ['front-core', 'front-peisey'] as const, ['front-peisey', 'back-bowl'] as const]) {
      const rig = new Rig(meta, { initial: from });
      rig.resize(390, 844);
      applyView(camera, rig.view());
      expect(locked(camera)).toBeLessThanOrEqual(1e-4);
      rig.goTo(to);
      let t = 0;
      for (; rig.step(t); t += 16) {
        applyView(camera, rig.view());
        expect(locked(camera)).toBeLessThanOrEqual(1e-4);
        const v = rig.view();
        expect(v.y - field.sampleMeshHeight(v.x, v.z)).toBeGreaterThan(400);
      }
      expect(t).toBeLessThanOrEqual(GLIDE_MS + 16);
      expect(rig.nearest).toBe(to);
      expect(rig.view()).toEqual(rig.viewAt(to));
    }
    const rig = new Rig(meta);
    rig.zoomBy(9, 200, 300);
    expect(rig.zoom).toBe(2.4);
    rig.pointerDown(1, 100, 300, 0);
    rig.pointerDown(2, 200, 300, 0);
    for (let y = 305; y <= 600; y += 5) {
      rig.pointerMove(1, 100, y, y - 300);
      rig.pointerMove(2, 200, y, y - 300);
    }
    expect(rig.view().pitchDeg).toBeCloseTo(5.81 - 2, 6);
    applyView(camera, rig.view());
    expect(locked(camera)).toBeLessThanOrEqual(1e-4);
    rig.pointerUp(1, 100, 600, 340);
    for (let t = 340; rig.step(t); t += 16);
    expect(rig.view().pitchDeg).toBeCloseTo(5.81, 6);
  });

  it('projects like three does, crop included, and like the lookdev proof', () => {
    const camera = new PerspectiveCamera();
    const rig = new Rig(meta);
    rig.resize(390, 844);
    const p = peak('Aiguille Rouge');
    const at = projectPoint(rig.view(), p.x, p.y, p.z);
    expect(Math.hypot(at.x - 193.8, at.y - 202.7)).toBeLessThan(0.3);
    rig.zoomBy(1.8, 150, 500);
    const v = rig.view();
    applyView(camera, v);
    for (const q of [p, peak('Mont Pourri'), meta.hubs[0]!, meta.hubs[4]!]) {
      const mine = projectPoint(v, q.x, q.y, q.z);
      const ndc = camera.position.clone().set(q.x, q.y, q.z).project(camera);
      expect(Math.abs((ndc.x + 1) * 195 - mine.x)).toBeLessThan(0.01);
      expect(Math.abs((1 - ndc.y) * 422 - mine.y)).toBeLessThan(0.01);
    }
  });

  it('lifts the picture smoothly, straight up and in step with three, and then rests', () => {
    const camera = new PerspectiveCamera();
    const rig = new Rig(meta);
    rig.resize(390, 844);
    const before = projectPoint(rig.view(), meta.ucpaDoor.x, meta.ucpaDoor.y, meta.ucpaDoor.z);
    expect(rig.setLiftPx(120)).toBe(true);
    expect(rig.setLiftPx(120)).toBe(false);
    const seen: number[] = [];
    let t = 1000;
    for (let more = true; more; t += 16) {
      more = rig.step(t);
      const v = rig.view();
      applyView(camera, v);
      expect(locked(camera)).toBeLessThanOrEqual(1e-4);
      expect(v.pitchDeg).toBe(meta.rig['front-core'].pitchDeg);
      for (const q of [peak('Aiguille Rouge'), meta.ucpaDoor, meta.hubs[4]!]) {
        const mine = projectPoint(v, q.x, q.y, q.z);
        const ndc = camera.position.clone().set(q.x, q.y, q.z).project(camera);
        expect(Math.abs((ndc.x + 1) * 195 - mine.x)).toBeLessThan(0.01);
        expect(Math.abs((1 - ndc.y) * 422 - mine.y)).toBeLessThan(0.01);
      }
      seen.push(projectPoint(v, meta.ucpaDoor.x, meta.ucpaDoor.y, meta.ucpaDoor.z).y);
      // The sky and the mist of the shader read the picture height from here.
      const [, top, , h] = cropOf(v);
      expect((top + h * (seen.at(-1)! / 844)) * 844).toBeCloseTo(before.y, 6);
    }
    expect(t - 1000).toBeLessThanOrEqual(LIFT_MS + 32);
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeLessThanOrEqual(seen[i - 1]!);
    expect(Math.max(...seen.slice(1).map((y, i) => seen[i]! - y))).toBeLessThan(20);
    expect(seen.at(-1)).toBeCloseTo(before.y - 120, 9);
    expect([rig.step(t), rig.moving, rig.settled]).toEqual([false, false, true]);
    // Dashes and viewpoints are still measured in the accepted picture.
    expect(rig.viewAt('front-core').liftPx).toBe(0);

    // Two fingers keep hold of the same spot, lifted or not.
    const spot = projectPoint(rig.view(), meta.ucpaDoor.x, meta.ucpaDoor.y, meta.ucpaDoor.z);
    rig.zoomBy(1.6, spot.x, spot.y);
    const after = projectPoint(rig.view(), meta.ucpaDoor.x, meta.ucpaDoor.y, meta.ucpaDoor.z);
    expect(Math.hypot(after.x - spot.x, after.y - spot.y)).toBeLessThan(0.01);

    const calm = new Rig(meta, { reducedMotion: true });
    calm.resize(390, 844);
    calm.setLiftPx(90);
    expect([calm.view().liftPx, calm.moving]).toEqual([90, false]);
    calm.goTo('back-bowl');
    expect(calm.view()).toEqual({ ...calm.viewAt('back-bowl'), liftPx: 90 });
  });

  it('leaves the still images at the 32 degrees they were taken with, on any screen', () => {
    const still = new Rig(meta, { reducedMotion: true, fixedFov: true });
    still.resize(3200, 900);
    expect([still.view().vFovDeg, still.viewAt('back-bowl').vFovDeg]).toEqual([32, 32]);
    expect(readFileSync(new URL('../src/v2/stillWorld.ts', import.meta.url), 'utf8')).toContain('fixedFov: true');
  });

  it('never shows more than 68 degrees across, 32:9 included', () => {
    expect(effectiveVFovDeg(390 / 844)).toBe(32);
    expect(effectiveVFovDeg(1440 / 900)).toBe(32);
    expect(effectiveVFovDeg(2.15)).toBe(32);
    for (const aspect of [21 / 9, 2.4, 32 / 9, 48 / 9]) expect(hFovDeg(aspect)).toBeLessThanOrEqual(68 + 1e-9);
    expect(hFovDeg(32 / 9)).toBeCloseTo(68, 6);
    const rig = new Rig(meta);
    rig.resize(3200, 900);
    const camera = new PerspectiveCamera();
    applyView(camera, rig.view());
    expect((2 * Math.atan(1 / camera.projectionMatrix.elements[0]!) * 180) / Math.PI).toBeLessThanOrEqual(68 + 1e-6);
  });

  it('snaps at 35 % of predicted travel, stops under a finger, and switches at once with reduced motion', () => {
    const swipe = (dx: number, dy: number, ms: number, start: Parameters<Rig['goTo']>[0] = 'front-core') => {
      const rig = new Rig(meta, { initial: start });
      rig.resize(390, 844);
      rig.pointerDown(1, 200, 400, 0);
      for (let i = 1; i <= 10; i++) rig.pointerMove(1, 200 + (dx * i) / 10, 400 + (dy * i) / 10, (ms * i) / 10);
      rig.pointerUp(1, 200 + dx, 400 + dy, ms);
      for (let t = ms; rig.step(t); t += 16);
      return rig.nearest;
    };
    expect(swipe(-150, 0, 4000)).toBe('front-1800');
    expect(swipe(-60, 0, 4000)).toBe('front-core');
    expect(swipe(-60, 0, 80)).toBe('front-1800');
    expect(swipe(0, 200, 300)).toBe('back-bowl');
    expect(swipe(0, -200, 300, 'back-bowl')).toBe('front-core');
    expect(swipe(-150, 0, 300, 'back-bowl')).toBe('front-1800');
    expect(swipe(-150, 0, 300, 'front-1800')).toBe('front-peisey');
    expect(swipe(150, 0, 300, 'front-peisey')).toBe('front-1800');
    expect(swipe(150, 0, 300)).toBe('front-core');
    for (const a of VIEWPOINTS) for (const b of VIEWPOINTS) expect(hops(a, b).length).toBeLessThanOrEqual(3);

    const rig = new Rig(meta);
    rig.goTo('back-bowl');
    rig.step(0);
    rig.step(100);
    rig.pointerDown(1, 200, 400, 110);
    const held = rig.view();
    expect(rig.step(400)).toBe(false);
    expect(rig.view()).toEqual(held);
    expect(rig.pointerUp(1, 200, 400, 420)).toBeNull();
    for (let t = 420; rig.step(t); t += 16);
    expect(rig.nearest).toBe('back-bowl');
    rig.pointerDown(1, 200, 400, 5000);
    expect(rig.pointerUp(1, 203, 402, 5050)).toBe('tap');

    const calm = new Rig(meta, { reducedMotion: true });
    calm.goTo('front-peisey');
    expect(calm.moving).toBe(false);
    expect(calm.view()).toEqual(calm.viewAt('front-peisey'));
  });

  it('turns back the short way when a move is reversed twice', () => {
    const rig = new Rig(meta);
    const run = (from: number, ms: number) => { for (let t = from; t < from + ms; t += 16) rig.step(t); };
    rig.goTo('back-bowl');
    run(0, 100);
    rig.goTo('front-core');
    run(200, 30);
    rig.goTo('back-bowl');
    run(300, 20);
    rig.goTo('front-core');
    const start = frame.axisCoords(rig.view().x, rig.view().z).a;
    for (let t = 400; rig.step(t); t += 16) expect(frame.axisCoords(rig.view().x, rig.view().z).a).toBeLessThanOrEqual(start + 1);
    expect(rig.nearest).toBe('front-core');
  });
});

describe('render loop', () => {
  const setup = (movingFrames: number) => {
    let next: ((now: number) => void) | null = null;
    let left = movingFrames;
    let hidden = false;
    let now = 0;
    const loop = new RenderLoop({
      step: () => left-- > 0,
      render: () => undefined,
      host: { requestFrame: (f) => ((next = f), 1), cancelFrame: () => (next = null), hidden: () => hidden }
    });
    const pump = (n: number) => {
      for (let i = 0; i < n && next; i++) {
        const f: (now: number) => void = next;
        next = null;
        f((now += 16));
      }
    };
    return { loop, pump, hide: (v: boolean) => { hidden = v; loop.visibilityChanged(); } };
  };

  it('draws one last frame after movement and then none', () => {
    const { loop, pump } = setup(5);
    pump(10);
    expect(loop.getFrameCount()).toBe(0);
    loop.invalidate();
    loop.invalidate();
    pump(1000);
    expect(loop.getFrameCount()).toBe(6);
    expect(loop.running).toBe(false);
    loop.invalidate();
    pump(1000);
    expect(loop.getFrameCount()).toBe(7);
  });

  it('stops at once when hidden or when the context is lost, and catches up afterwards', () => {
    const { loop, pump, hide } = setup(100);
    loop.invalidate();
    pump(3);
    hide(true);
    expect(loop.running).toBe(false);
    loop.invalidate();
    pump(10);
    expect(loop.getFrameCount()).toBe(3);
    hide(false);
    pump(1);
    expect(loop.getFrameCount()).toBe(4);
    loop.pause();
    loop.invalidate();
    pump(10);
    expect(loop.getFrameCount()).toBe(4);
    loop.resume();
    pump(1);
    expect(loop.getFrameCount()).toBe(5);
  });
});

describe('source rules', () => {
  const dir = new URL('../src/world/', import.meta.url);
  const code = Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));

  it('has no permanent loop, lit material, tone mapping or canvas read-back', () => {
    for (const [name, text] of Object.entries(code)) {
      expect(text, name).not.toMatch(/setAnimationLoop\(|Mesh(Standard|Physical|Phong|Lambert|Toon)Material|\.getImageData\(|AdditiveBlending|ACESFilmic/);
    }
    expect(code['AlpineWorld.ts']).toMatch(/toneMapping = THREE\.NoToneMapping/);
  });

  it('draws black runs longer, wider and darker than before, never lighter than red', () => {
    const { fragmentShader, vertexShader } = lineShader(meta.look);
    expect(fragmentShader).toContain('dash(vArc, 7.0, 3.0)');
    expect(fragmentShader).toContain('dash(vArc, 16.0, 4.0)');
    expect(vertexShader).toMatch(/iMeta\.y > 2\.5 && !lift\) vHalf\.x \+= /);
    expect(PIGMENT.black).toBe('#121820');
  });

  it('keeps three out of everything the still image needs', () => {
    for (const name of ['types.ts', 'frame.ts', 'png16.ts', 'heightfield.ts', 'landmarks.ts', 'rig.ts', 'loop.ts', 'sceneAdapter.ts', 'lineGeometry.ts', 'viewpoint.ts', 'framing.ts']) {
      expect(code[name], name).not.toMatch(/from 'three'/);
    }
  });
});
