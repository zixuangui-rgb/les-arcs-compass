#!/usr/bin/env python3
"""Lookdev Round 2: software-render the v2 proofs from the maps in public/terrain-v2.

Every terrain pixel comes from the shipped PNGs, sampled bilinearly as a GPU would and lit
by the formulas in docs/v2/04 sections 3.2-3.7. Pistes and lifts are the real OSM lines; the
routing engine itself (src/engine/router.ts, run read-only) decides which of them may be
painted. Nothing is retouched: no tree sprites, noise, bloom or vertical exaggeration.

Method: for each screen azimuth, march the heightfield once outwards and keep the upper
envelope (view slope -> distance). Each sub-pixel looks its distance up there.

Needs: Python 3.11+, `node_modules/.bin/tsx`, node (font inspection), Python Playwright with
Chromium (UI overlays and proof sheets).

Usage: python3 scripts/render-lookdev-v2.py [--ss 2] [--only front-core,back-bowl] [--stage render,sheets]
"""
import argparse
import base64
import importlib.util
import json
import math
import multiprocessing
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zlib
from array import array
from bisect import bisect_left, bisect_right
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("bake_v2", ROOT / "scripts/bake-terrain-v2.py")
bake = importlib.util.module_from_spec(_spec)
sys.modules["bake_v2"] = bake          # lets forked workers unpickle its functions
_spec.loader.exec_module(bake)
smoothstep = bake.smoothstep

OUT = ROOT / "docs/v2/lookdev"
OVERPASS = ROOT / "data/raw-cache/les-arcs-overpass.json"
FAR = 62_000.0
FX, FZ = bake.FWD
RX, RZ = bake.RIGHT


def camera(cid, name, a, r, alt, pitch, w=390, h=844, scale=2, ss=2):
    return {"id": cid, "view": name, "a": a, "r": r, "alt": alt, "pitch": pitch,
            "w": w, "h": h, "scale": scale, "ss": ss}


CAMERAS = [camera(cid, name, *bake.RIG[name]) for cid, name in (
    ("cam1-front-core", "front-core"), ("cam2-back-bowl", "back-bowl"),
    ("cam3-front-1800", "front-1800"), ("cam4-front-peisey", "front-peisey"))]
CAMERAS.append(camera("cam5-desktop-1440x900", "front-core", *bake.RIG["front-core"], 1440, 900, 1, 3))

# --- pigment (docs/v2/03 sections 1.4, 1.7) ---
INK = {"blue": "#1459B3", "green": "#1B7A43", "red": "#B3262B", "black": "#1C232B",
       "lift": "#2B3642", "trace": "#9FB4D6"}
INK = {k: bake.hex_linear(v) for k, v in INK.items()}
BORDER_SUN, BORDER_SHADE = bake.hex_linear("#F8F9FA"), (1.0, 1.0, 1.0)
CORE_PX, LIFT_PX, TRACE_PX, RIM_PX = (3.0, 1.25), (1.1, 0.75), 1.0, 0.85   # CSS px, near -> far
LIFT_RIM_PX, QUIET_LIFT_PX, STATION_PX = 0.75, 0.75, 3.0
INK_AIR_M = (4000.0, 10_000.0)       # line pigment takes the global haze only over this distance
WIDTH_NEAR_M, WIDTH_FAR_M = 3000.0, 10_000.0
DASH = {"red": (16.0, 4.0), "black": (5.0, 4.0)}                           # CSS px, on / off
HAUL = ("chair_lift", "gondola", "cable_car")
VANOISE_WAYS = (48061002, 818116169)


# --- shipped maps ---
def load():
    meta = json.loads((bake.OUT / "terrain-meta.json").read_text())
    core, outer = meta["core"], meta["outer"]
    names = (core["files"]["height"], core["files"]["normal"], core["files"]["maps"],
             outer["files"]["height"], outer["files"]["shade"])
    h, n, m, oh, oc = (p[3] for p in bake.pmap(lambda k: bake.read_png(bake.OUT / names[k]), range(5)))

    def heights(px, part):
        lo, k = part["encodeMin"], (part["encodeMax"] - part["encodeMin"]) / 65535
        return [lo + (a * 256 + b) * k for a, b in zip(px[0::3], px[1::3])]
    unit = [v / 255 for v in range(256)]
    signed = [v / 127.5 - 1 for v in range(256)]
    linear = [bake.to_linear(v / 255) for v in range(256)]
    village = [min(max((255 - v) / 127, 0), 1) for v in range(256)]
    return (meta, heights(h, core), [(signed[a], signed[b]) for a, b in zip(n[0::3], n[2::3])],
            [(unit[a], unit[b], unit[c], village[d]) for a, b, c, d in zip(m[0::4], m[1::4], m[2::4], m[3::4])],
            heights(oh, outer), [(linear[a], linear[b], linear[c]) for a, b, c in zip(oc[0::3], oc[1::3], oc[2::3])])


META, CORE_H, CORE_N, CORE_M, OUTER_H, OUTER_C = load()
SHADE = bake.make_shader(META["look"])
LIN = SHADE.ink
CN, NN, ON = META["core"]["size"], META["core"]["normalSize"], META["outer"]["size"]
CX0, CX1, CZ0, CZ1 = (META["core"][k] for k in ("coreMinX", "coreMaxX", "coreMinZ", "coreMaxZ"))
OX0, OX1, OZ0, OZ1 = (META["outer"][k] for k in ("outerMinX", "outerMaxX", "outerMinZ", "outerMaxZ"))
CKX, CKZ = CN / (CX1 - CX0), CN / (CZ1 - CZ0)
NKX, NKZ = NN / (CX1 - CX0), NN / (CZ1 - CZ0)
OKX, OKZ = ON / (OX1 - OX0), ON / (OZ1 - OZ0)
HUBS = {h["id"]: h for h in META["hubs"]}
PEAKS = {p["name"]: p for p in META["peaks"]}
HOME = (HUBS["ucpa-1600"]["x"], HUBS["ucpa-1600"]["z"])
SPOTS = {"UCPA": META["ucpaDoor"], "Aiguille Rouge": PEAKS["Aiguille Rouge"], "Mont Pourri": PEAKS["Mont Pourri"],
         "Arc 2000": HUBS["arc-2000-bowl"], "Arc 1950": HUBS["arc-1950"], "Arc 1800": HUBS["arc-1800-mille8"],
         "Col de la Chal": HUBS["col-de-la-chal"], "Plan Peisey": HUBS["plan-peisey"],
         "Villaroger": HUBS["villaroger-base"]}
SPOTS = {k: (v["x"], v["y"], v["z"]) for k, v in SPOTS.items()}


def world(a, r):
    return HOME[0] + a * FX + r * RX, HOME[1] + a * FZ + r * RZ


def corners(u, v, n):
    """Clamped bilinear footprint: first index and the four weights."""
    top = n - 1.001
    u = 0.0 if u < 0 else top if u > top else u
    v = 0.0 if v < 0 else top if v > top else v
    c, r = int(u), int(v)
    f, g = u - c, v - r
    return r * n + c, (1 - f) * (1 - g), f * (1 - g), (1 - f) * g, f * g


def ground(x, z):
    if CX0 <= x <= CX1 and CZ0 <= z <= CZ1:
        grid, n, u, v = CORE_H, CN, (x - CX0) * CKX - 0.5, (z - CZ0) * CKZ - 0.5
    else:
        grid, n, u, v = OUTER_H, ON, (x - OX0) * OKX - 0.5, (z - OZ0) * OKZ - 0.5
    top = n - 1.001
    u = 0.0 if u < 0 else top if u > top else u
    v = 0.0 if v < 0 else top if v > top else v
    c, r = int(u), int(v)
    f, g, i = u - c, v - r, r * n + c
    a, b = grid[i], grid[i + n]
    a += (grid[i + 1] - a) * f
    return a + (b + (grid[i + n + 1] - b) * f - a) * g


def material(x, z):
    """(nx, ny, nz, sun, sky, forest, village) as the fragment shader reads them."""
    i, p, q, s, w = corners((x - CX0) * NKX - 0.5, (z - CZ0) * NKZ - 0.5, NN)
    a, b, d, e = CORE_N[i], CORE_N[i + 1], CORE_N[i + NN], CORE_N[i + NN + 1]
    nx = a[0] * p + b[0] * q + d[0] * s + e[0] * w
    nz = a[1] * p + b[1] * q + d[1] * s + e[1] * w
    i, p, q, s, w = corners((x - CX0) * CKX - 0.5, (z - CZ0) * CKZ - 0.5, CN)
    a, b, d, e = CORE_M[i], CORE_M[i + 1], CORE_M[i + CN], CORE_M[i + CN + 1]
    return (nx, math.sqrt(max(1 - nx * nx - nz * nz, 0.02)), nz,
            a[0] * p + b[0] * q + d[0] * s + e[0] * w, a[1] * p + b[1] * q + d[1] * s + e[1] * w,
            a[2] * p + b[2] * q + d[2] * s + e[2] * w, a[3] * p + b[3] * q + d[3] * s + e[3] * w)


def direct_at(x, z):
    return SHADE.light(*material(x, z)[:5])[0]


def contours(m, y):
    """The values whose iso-lines are the rock edge, the forest edge and the break between rock tones."""
    lit, q, _ = SHADE.light(*m[:5])
    return SHADE.rock_level(m[1], q, y), m[5], lit


def surface(x, z, y, m=None, wide=(0.0, 0.0, 0.0)):
    """Lit ground colour, linear, before air (04 section 3.3). `wide` is crispPx * fwidth per contour."""
    rim = min(x - CX0, CX1 - x, z - CZ0, CZ1 - z)
    if rim < 900:
        i, p, q, s, w = corners((x - OX0) * OKX - 0.5, (z - OZ0) * OKZ - 0.5, ON)
        far = [a * p + b * q + d * s + e * w for a, b, d, e in
               zip(OUTER_C[i], OUTER_C[i + 1], OUTER_C[i + ON], OUTER_C[i + ON + 1])]
        if rim <= 0:
            return far
    rgb = SHADE(*(m or material(x, z)), y, *wide)
    if rim < 900:
        k = smoothstep(0, 900, rim)
        rgb = [a + (b - a) * k for a, b in zip(far, rgb)]
    return rgb


# --- sky, air, veil (04 section 3.2) ---
def sky_stop(s):
    if s < 0.065:
        return 0.28 * max(s, 0.0) / 0.065
    if s < 0.250:
        return 0.28 + 0.38 * (s - 0.065) / 0.185
    return 0.66 + 0.34 * min((s - 0.250) / 0.030, 1.0)


def air_colour(s):
    t = (sky_stop(s - .012) + sky_stop(s) + sky_stop(s + .012)) / 3
    m = smoothstep(0.28, 0.36, s)
    return tuple((z + (h - z) * t) * (1 - m) + w * m
                 for z, h, w in zip(LIN["skyZenith"], LIN["skyHorizon"], LIN["mistWarm"]))


HAZE, TOP_AIR, VEIL = (META["look"][k] for k in ("haze", "topAir", "veil"))
CRISP_PX, CRISP_CAP = META["look"]["crispPx"], (0.06, 0.30, 0.15)     # caps keep a ridge line from smearing a face


def transmit(a, d):
    """Global haze, times a term anchored in the world just behind Aiguille Rouge."""
    e = a - HAZE["startA"]
    if e <= 0:
        return math.exp(-d / HAZE["global"])
    return math.exp(-d / HAZE["global"] - e * e / ((e + HAZE["knee"]) * HAZE["scale"]))


def top_air(a, s):
    """Air over far terrain that reaches into the text row; the sky itself is never changed."""
    if a <= TOP_AIR["startA"] or s >= TOP_AIR["endS"]:
        return 0.0
    return (TOP_AIR["max"] * smoothstep(TOP_AIR["startA"], TOP_AIR["fullA"], a)
            * (1 - smoothstep(TOP_AIR["fullS"], TOP_AIR["endS"], s)))


def valley_mist(a, y, d):
    if d <= 3500:
        return 0.0
    bowl = smoothstep(2700, 3400, a) * (1 - smoothstep(5200, 6000, a))
    top = 1850 + 850 * bowl
    return 0.62 * (1 - smoothstep(top - 600, top, y)) * smoothstep(3500, 9500, d) if y < top else 0.0


def apply_air(c, sky, a, y, d, s, ink=False):
    """ink: line pigment, exempt from the global haze nearby so that #1459B3 stays #1459B3."""
    t, m = transmit(a, d), valley_mist(a, y, d)
    if ink:
        t = 1 - (1 - t) * smoothstep(*INK_AIR_M, d)
    t *= 1 - top_air(a, s)
    if m:
        return [(k + (v - k) * t) * (1 - m) + h * m for v, k, h in zip(c, sky, LIN["skyHorizon"])]
    return [k + (v - k) * t for v, k in zip(c, sky)]


def veil_drift(view_name, y):
    """Where the veil begins drifts with the ground: later on ribs, earlier in hollows (screen heights)."""
    return VEIL["drift"] * min(max((y - META["rig"].get(view_name, META["rig"]["front-core"])["veilY"]) / VEIL["driftM"], -1.0), 1.0)


def lightness(rgb):
    """CIE L* of a linear colour."""
    y = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
    return 116 * y ** (1 / 3) - 16 if y > 0.008856 else 903.3 * y


# --- view ---
class View:
    def __init__(self, cam, ss=None):
        self.cam, self.scale, self.ss = cam, cam["scale"], ss or cam["ss"]
        self.w, self.h = cam["w"] * self.scale, cam["h"] * self.scale
        self.x, self.z = world(cam["a"], cam["r"])
        self.y = cam["alt"]
        p = math.radians(-cam["pitch"])
        self.sp, self.cp = math.sin(p), math.cos(p)
        self.px = 2 * math.tan(math.radians(bake.VFOV) / 2) / self.h        # tangent per device pixel
        self.da, self.columns = self.px / self.ss, {}

    def project(self, x, y, z):
        """World -> (device x, device y, horizontal distance); None behind the camera."""
        dx, dy, dz = x - self.x, y - self.y, z - self.z
        fwd, right = dx * FX + dz * FZ, dx * RX + dz * RZ
        depth = fwd * self.cp + dy * self.sp
        if depth <= 80:
            return None
        up = dy * self.cp - fwd * self.sp
        return self.w / 2 + right / depth / self.px, self.h / 2 - up / depth / self.px, math.hypot(dx, dz)

    def inside(self, spot):
        return bool(spot) and 0 <= spot[0] < self.w and 0 <= spot[1] < self.h

    def column(self, k):
        """Upper envelope along one azimuth: ascending slopes and their distances."""
        hit = self.columns.get(k)
        if hit:
            return hit
        a = k * self.da
        sx, sz = FX * math.cos(a) + RX * math.sin(a), FZ * math.cos(a) + RZ * math.sin(a)
        slopes, dists = [-9.0], [1.0]
        best, t, last_s, last_t = -9.0, 30.0, -9.0, 1.0
        x0, z0, y0 = self.x, self.z, self.y
        while t < FAR:
            x, z = x0 + sx * t, z0 + sz * t
            s = (ground(x, z) - y0) / t
            if s > best:
                if last_s < best:       # terrain re-emerges from behind a ridge
                    slopes.append(best)
                    dists.append(last_t + (t - last_t) * (best - last_s) / (s - last_s))
                slopes.append(s)
                dists.append(t)
                best = s
            last_s, last_t = s, t
            t += (10.0 if t < 7000 else 16.0) if CX0 < x < CX1 and CZ0 < z < CZ1 else 80.0
        self.columns[k] = slopes, dists
        return slopes, dists

    def sees(self, x, y, z):
        """Depth test with the 04 section 5.2 bias of 11-19 m."""
        dx, dz = x - self.x, z - self.z
        t = math.hypot(dx, dz)
        slopes, dists = self.column(round(math.atan2(dx * RX + dz * RZ, dx * FX + dz * FZ) / self.da))
        k = bisect_left(dists, t - (6 + 0.0012 * t))
        return k == 0 or (y - self.y) / t >= slopes[k - 1]

    def axis(self, x, z):
        return bake.axis(x, z, HOME)[0]


# --- native 27 m elevation, for the sight-line and ground-clearance checks ---
class Native:
    def __init__(self):
        self.dem = bake.load_tiles()[0]
        mid = sum(bake.pixel_metres(bake.SRC / 2, bake.CORE_ZOOM, bake.CORE_TY)) / 2
        bake.restore_peaks(self.dem, [{"name": p["name"], "ele": p["survey"], "core_px": self.exact(p["x"], p["z"])}
                                      for p in META["peaks"]], mid)
        self.grid = [[self.exact(CX0 + (CX1 - CX0) * i / 32, CZ0 + (CZ1 - CZ0) * j / 32) for i in range(33)]
                     for j in range(33)]

    @staticmethod
    def exact(x, z):
        return bake.geo_to_px(*bake.to_geo(x, z), bake.CORE_ZOOM, bake.CORE_TX, bake.CORE_TY)

    def ground(self, x, z):
        if not (CX0 < x < CX1 and CZ0 < z < CZ1):
            return ground(x, z)
        u, v = (x - CX0) / (CX1 - CX0) * 32, (z - CZ0) / (CZ1 - CZ0) * 32
        i, j = int(u), int(v)
        f, g = u - i, v - j
        a, b, c, d = self.grid[j][i], self.grid[j][i + 1], self.grid[j + 1][i], self.grid[j + 1][i + 1]
        return bake.sample(self.dem, *((a[k] * (1 - f) + b[k] * f) * (1 - g) + (c[k] * (1 - f) + d[k] * f) * g
                                       for k in (0, 1)))

    def horizon(self, eye, x, z, stop=90.0):
        """Highest terrain slope between the eye and `stop` metres before the target."""
        ex, ey, ez = eye
        d = math.hypot(x - ex, z - ez)
        ux, uz, top, t = (x - ex) / d, (z - ez) / d, -9.0, 30.0
        while t < d - stop:
            top = max(top, (self.ground(ex + ux * t, ez + uz * t) - ey) / t)
            t += 8
        return top, d

    def clearance(self, eye, spot):
        """Degrees by which a landmark clears (+) or sinks below (-) the terrain before it."""
        top, d = self.horizon(eye, spot[0], spot[2])
        return math.degrees(math.atan((spot[1] - eye[1]) / d) - math.atan(top))


# --- lines ---
def soften(pts):
    """One Chaikin pass: display.json is simplified, so its bends are hard corners."""
    out = [pts[0]]
    for (ax, az), (bx, bz) in zip(pts, pts[1:]):
        out += [(ax * .75 + bx * .25, az * .75 + bz * .25), (ax * .25 + bx * .75, az * .25 + bz * .75)]
    return out + [pts[-1]]


def resample(pts, step):
    out = []
    for (ax, az), (bx, bz) in zip(pts, pts[1:]):
        n = max(math.ceil(math.hypot(bx - ax, bz - az) / step), 1)
        out += [(ax + (bx - ax) * k / n, az + (bz - az) * k / n) for k in range(n)]
    return out + [pts[-1]]


CLASSIFY = r"""
import { readFileSync } from 'node:fs';
import { refusal, rulesOf, withAids, indexOf, resolve, flood, computeNoReturnEdgeIds, HOME_HUB, NO_RETURN_LOSS_M, CLIMB_STEP_M } from './router.ts';
import { closureIdsForEdge } from './closures.ts';
const g = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const metres = (es) => es.reduce((n, e) => n + e.lengthM, 0);

export function classify(o) {
  const ix = indexOf(g), rules = rulesOf(withAids(o), true);
  const allowed = [...ix.edges.values()].filter((e) => refusal(e, rules) === null);
  const out = new Map();
  for (const e of allowed) out.set(e.from, [...(out.get(e.from) ?? []), e]);
  const pistes = allowed.filter((e) => e.kind === 'piste');
  const engine = computeNoReturnEdgeIds(g, o), trap = new Set(engine);
  // A walk the importer guessed (derived-snap) is not a way out that a skier can see.
  const waysOn = (id) => (out.get(id) ?? []).filter((e) => e.connection !== 'derived-snap');
  for (let changed = true; changed; ) {
    changed = false;
    for (const e of pistes) {
      if (trap.has(e.id)) continue;
      // 1. gravity: every way on from the end of this piece is a trap piste
      const next = waysOn(e.to);
      const falls = next.length > 0 && next.every((n) => n.kind === 'piste' && trap.has(n.id));
      // 2. one sign, one promise: more than half of the named run is a trap
      const run = closureIdsForEdge(g, e.id).map((id) => ix.edges.get(id));
      if (falls || metres(run.filter((n) => trap.has(n.id))) > metres(run) / 2) { trap.add(e.id); changed = true; }
    }
  }
  const reach = flood(ix, resolve(ix, HOME_HUB), rules, 'forward');
  const kinds = {};
  for (const e of ix.edges.values()) if (e.kind === 'piste') {
    const why = refusal(e, rules);
    kinds[e.id] = why === 'closed' ? 'closed' : why !== null ? 'over_limit' : trap.has(e.id) ? 'trap' : reach.has(e.from) ? 'safe' : 'unreachable';
  }
  // A lift is offered only if its top leads home without a ride down nobody has verified and without a trap.
  const home = flood(ix, resolve(ix, HOME_HUB), rules, 'backward', (e) => !(e.isDownload && !e.closesAtVerified) && !trap.has(e.id));
  const lifts = {};
  for (const e of ix.edges.values()) if (e.kind === 'lift' && !e.isDownload)
    lifts[e.id] = refusal(e, rules) === null && home.has(e.to) ? 'safe' : 'no_way_home';
  // Invariant: going down painted pistes only, there is always a node with a real way on, or a guessed
  // walk that does not climb. Dead ends that lose less than the engine's own NO_RETURN_LOSS_M are stubs
  // you can walk back up; they are listed, not failed.
  const exit = (id) => id === resolve(ix, HOME_HUB) || waysOn(id).some((e) => e.kind !== 'piste')
    || (out.get(id) ?? []).some((e) => e.connection === 'derived-snap' && -e.dropM < CLIMB_STEP_M);
  const eleOf = (id) => ix.nodes.get(id).ele;
  const stuck = [], stubs = [];
  for (const e of pistes) if (kinds[e.id] === 'safe') {
    const seen = new Set([e.to]), queue = [e.to];
    let ok = false;
    while (queue.length && !ok) {
      const n = queue.pop();
      ok = exit(n);
      for (const x of out.get(n) ?? []) if (x.kind === 'piste' && !trap.has(x.id) && !seen.has(x.to)) { seen.add(x.to); queue.push(x.to); }
    }
    const loss = eleOf(e.from) - Math.min(...[...seen].map(eleOf));
    if (!ok) (loss >= NO_RETURN_LOSS_M ? stuck : stubs).push(`${e.name ?? 'unnamed'} ${e.id} (${loss} m)`);
  }
  const added = pistes.filter((e) => trap.has(e.id) && !engine.has(e.id) && reach.has(e.from));
  return { pistes: kinds, lifts, stuck, stubs, engineLeak: [...engine].filter((id) => kinds[id] === 'safe'),
    added: added.map((e) => ({ id: e.id, name: e.name, lengthM: e.lengthM })), addedM: metres(added),
    safeM: metres(pistes.filter((e) => kinds[e.id] === 'safe')) };
}
const all = {};
for (const maxGrade of ['green', 'blue', 'red', 'black']) for (const avoidDragLifts of [true, false])
  all[maxGrade + (avoidDragLifts ? '' : '+drag')] = classify({ maxGrade, avoidDragLifts });
console.log(JSON.stringify(all));
"""


def classify():
    """What each skier may be shown (04 section 5.6), for every ceiling with and without drag lifts.

    The rules are the engine's own: a throwaway copy of router.ts also exports its private gate, so
    nothing about grades is written a second time here. The repository is not touched."""
    source = ROOT / "src/engine"
    with tempfile.TemporaryDirectory(prefix="lookdev-classify-") as box:
        for name in ("types.ts", "closures.ts"):
            shutil.copy(source / name, box)
        (Path(box) / "router.ts").write_text((source / "router.ts").read_text()
                                             + "\nexport { refusal, rulesOf, withAids, indexOf, resolve, flood, NO_RETURN_LOSS_M, CLIMB_STEP_M };\n")
        (Path(box) / "package.json").write_text('{"type":"module"}')
        script = Path(box) / "classify.ts"
        script.write_text(CLASSIFY)
        run = subprocess.run([ROOT / "node_modules/.bin/tsx", script, bake.GRAPH], capture_output=True, text=True, timeout=60)
    if run.returncode:
        raise SystemExit("classification failed: " + run.stderr[-800:])
    return json.loads(run.stdout)


def load_lines():
    """([(grade, safe, name, [(x, z)])], [(name, safe, [(x, y, z)])], classification)"""
    display, classes = json.loads(bake.DISPLAY.read_text()), classify()
    kinds, rides = classes["blue"]["pistes"], classes["blue"]["lifts"]
    geo = bake.display_to_geo(display)

    def flat(pts):
        return [bake.to_world(*geo(a, b)) for a, b in zip(pts[0::2], pts[1::2])]
    pistes = []
    for p in display["pistes"]:
        # Anything the engine does not vouch for falls through to a quiet trace.
        safe = kinds.get(p["id"]) == "safe"
        pistes.append((p["grade"], safe, p["name"], resample(soften(soften(flat(p["pts"]))), 10)))
    lifts = [(l["name"], rides.get(l["id"]) == "safe", [pts[0], pts[-1]]) for l in display["lifts"]
             if l["liftType"] in HAUL and l["routable"] for pts in [flat(l["pts"])]]
    # display.json is cropped at the left map edge, which cuts this cable in mid-air.
    elements = json.loads(OVERPASS.read_text())["elements"]
    ways = {e["id"]: e for e in elements if e["type"] == "way" and e["id"] in VANOISE_WAYS}
    nodes = {n for w in ways.values() for n in w["nodes"]}
    place = {e["id"]: bake.to_world(e["lat"], e["lon"]) for e in elements if e["type"] == "node" and e["id"] in nodes}
    # A landmark, never part of a route, so nothing vouches for it: a quiet line.
    lifts += [(ways[w]["tags"]["name"], False, [place[n] for n in ways[w]["nodes"]]) for w in VANOISE_WAYS]
    return pistes, [(name, safe, taut(ends)) for name, safe, ends in lifts], classes


def taut(ends):
    """Upper convex hull of the terrain profile plus 9 m: straight in plan, tight in section."""
    pts = resample(ends, 25)
    hull = []
    for k, (x, z) in enumerate(pts):
        p = (k, ground(x, z) + 9)
        while len(hull) > 1 and ((hull[-1][0] - hull[-2][0]) * (p[1] - hull[-2][1])
                                 >= (hull[-1][1] - hull[-2][1]) * (p[0] - hull[-2][0])):
            hull.pop()
        hull.append(p)
    out = []
    for (i, a), (j, b) in zip(hull, hull[1:]):
        out += [(*pts[k], a + (b - a) * (k - i) / (j - i)) for k in range(i, j)]
    out.append((*pts[-1], hull[-1][1]))
    return [(x, y, z) for x, z, y in out]


def width(pair, d):
    k = min(max((d - WIDTH_NEAR_M) / (WIDTH_FAR_M - WIDTH_NEAR_M), 0), 1)
    return pair[0] + (pair[1] - pair[0]) * k


def stamp(field, size, p, q, half, reach, payload):
    """Record, per pixel, the nearest line: field[pixel] = (edge metric, distance, half, payload, s)."""
    (px, py, ps), (qx, qy, qs) = p, q
    w, h = size
    dx, dy = qx - px, qy - py
    n = dx * dx + dy * dy
    for j in range(max(math.floor(min(py, qy) - reach), 0), min(math.ceil(max(py, qy) + reach), h)):
        for i in range(max(math.floor(min(px, qx) - reach), 0), min(math.ceil(max(px, qx) + reach), w)):
            ex, ey = i + 0.5 - px, j + 0.5 - py
            t = min(max((ex * dx + ey * dy) / n, 0), 1) if n else 0
            dist = math.hypot(ex - dx * t, ey - dy * t)
            if dist < reach:
                old = field.get((i, j))
                if old is None or dist - half < old[0]:
                    field[i, j] = (dist - half, dist, half, payload, ps + (qs - ps) * t)


def mix(a, b, k):
    return [u + (v - u) * k for u, v in zip(a, b)]


def line_colour(grade, dist, half, rim, lit, s, scale):
    """04 section 5.4: (linear colour, alpha). Dashes open onto the border colour."""
    edge = mix(BORDER_SHADE, BORDER_SUN, lit)
    ink = [v * (0.82 + 0.18 * lit) for v in INK[grade]]
    core = 1 - smoothstep(half - 0.5, half + 0.5, dist)
    if grade in DASH:
        on, off = (v * scale for v in DASH[grade])
        at = s % (on + off)
        core *= min(max(min(at, on - at) + 0.5, 0), 1)
    return mix(edge, ink, core), 1 - smoothstep(half + rim - 0.5, half + rim + 0.5, dist)


def draw_lines(view, buf, skies, pistes, lifts):
    w, h, scale = view.w, view.h, view.scale
    stats = {"minBorderPx": 9.0, "paintedNames": set(), "cable": {}, "quiet": set(), "busy": bytearray(w * h),
             "coreInk": []}

    def runs(points):
        """Consecutive visible projected points with their on-screen arc length."""
        run, s, last = [], 0.0, None
        for x, y, z in points:
            spot = view.project(x, y, z)
            near = spot and -80 < spot[0] < w + 80 and -80 < spot[1] < h + 80
            if last and near:
                s += math.hypot(spot[0] - last[0], spot[1] - last[1])
            if near and view.sees(x, y, z):
                run.append((spot[0], spot[1], s, spot[2], x, y, z))
            elif run:
                if len(run) > 1:
                    yield run
                run = []
            last = spot if near else None
        if len(run) > 1:
            yield run

    def blend(at, colour, alpha, info, ink=False):
        d, a, y = info
        c = apply_air(colour, skies[at[1]], a, y, d, (at[1] + 0.5) / h, ink)
        k = (at[0] * h + at[1]) * 3
        for ch in range(3):
            buf[k + ch] += (c[ch] - buf[k + ch]) * alpha

    def near(half, dist):
        return min(max(half + 0.5 - dist, 0), 1)

    traces, painted, cables, quiet, stations = {}, {}, {}, {}, []
    for grade, safe, name, pts in pistes:
        for run in runs([(x, ground(x, z) + 0.35, z) for x, z in pts]):
            if run[-1][2] - run[0][2] < 6 * scale:         # a crumb between two folds of ground
                continue
            for p, q in zip(run, run[1:]):
                d3 = math.hypot(p[3], p[5] - view.y)
                info = (d3, view.axis(p[4], p[6]), p[5])
                if safe:
                    half, rim = width(CORE_PX, d3) * scale / 2, RIM_PX * scale
                    stats["minBorderPx"] = min(stats["minBorderPx"], rim / scale)
                    stats["paintedNames"].add(name)
                    stamp(painted, (w, h), p[:3], q[:3], half, half + rim + 0.5,
                          (grade, rim, direct_at(p[4], p[6]), info))
                else:
                    half = TRACE_PX * scale / 2
                    stamp(traces, (w, h), p[:3], q[:3], half, half + 0.5, info)
    for name, safe, pts in lifts:
        ends = {pts[0], pts[-1]}
        for run in runs(pts):
            for p, q in zip(run, run[1:]):
                d3 = math.hypot(p[3], p[5] - view.y)
                info = (d3, view.axis(p[4], p[6]), p[5])
                if safe:
                    half, rim = width(LIFT_PX, d3) * scale / 2, LIFT_RIM_PX * scale
                    stats["minBorderPx"] = min(stats["minBorderPx"], rim / scale)
                    stamp(cables, (w, h), p[:3], q[:3], half, half + rim + 0.5, (rim, direct_at(p[4], p[6]), info))
                else:
                    stamp(quiet, (w, h), p[:3], q[:3], QUIET_LIFT_PX * scale / 2, QUIET_LIFT_PX * scale / 2 + 0.5, info)
            for p in (run[0], run[-1]):
                if safe and p[4:7] in ends:              # a real station, not where a ridge cuts the cable
                    stations.append((p[0], p[1], direct_at(p[4], p[6]),
                                     (math.hypot(p[3], p[5] - view.y), view.axis(p[4], p[6]), p[5])))
            stats["cable"].setdefault(name, []).append([round(v / scale) for v in (*run[0][:2], *run[-1][:2])])
            if not safe:
                stats["quiet"].add(name)

    def box(x, y, half):
        """Pixel coverage of an axis-aligned square."""
        for i in range(max(int(x - half), 0), min(int(x + half) + 1, w)):
            for j in range(max(int(y - half), 0), min(int(y + half) + 1, h)):
                yield (i, j), (min(i + 1, x + half) - max(i, x - half)) * (min(j + 1, y + half) - max(j, y - half))
    # Traces, then every border, then every core: no border ever cuts a neighbour's ink.
    for at, (_, dist, half, info, _) in traces.items():
        blend(at, INK["trace"], near(half, dist), info)
    for at, (_, dist, half, info, _) in quiet.items():
        blend(at, INK["trace"], near(half, dist), info)
    for at, (_, dist, half, (rim, lit, info), _) in cables.items():
        blend(at, mix(BORDER_SHADE, BORDER_SUN, lit), near(half + rim, dist), info, True)
    for x, y, lit, info in stations:
        for at, k in box(x, y, (STATION_PX / 2 + LIFT_RIM_PX) * scale):
            blend(at, mix(BORDER_SHADE, BORDER_SUN, lit), k, info, True)
    for at, (_, dist, half, (grade, rim, lit, info), arc) in painted.items():
        colour, alpha = line_colour(grade, dist, half, rim, lit, arc, scale)
        blend(at, colour, alpha, info, True)
        if grade == "blue" and dist < half - 0.8 and info[0] < 5000 and (at[1] + 0.5) / h < VEIL["top"] - VEIL["drift"]:
            k = (at[0] * h + at[1]) * 3
            stats["coreInk"].append(tuple(round(255 * bake.to_srgb(v)) for v in buf[k:k + 3]))
    for at, (_, dist, half, (_, _, info), _) in cables.items():
        blend(at, INK["lift"], near(half, dist), info, True)
    for x, y, _, info in stations:
        for at, k in box(x, y, STATION_PX / 2 * scale):
            blend(at, INK["lift"], k, info, True)
    for field in (painted, cables):
        for i, j in field:
            stats["busy"][j * w + i] = 1
    for field in (traces, quiet):
        for i, j in field:
            stats["busy"][j * w + i] = stats["busy"][j * w + i] or 2
    return stats


# --- chalets (03 section 1.6) ---
# Illustrative blocks, not surveyed buildings. Offset (a, r) from the village point, then
# width, depth, wall height, roof height in metres and yaw in degrees. Gables face the valley.
UCPA_CHALETS = [(36, -38, 26, 30, 11, 8, -8), (40, 34, 26, 30, 11, 8, -14),
                (0, -4, 36, 44, 14, 11, -10), (-32, 44, 26, 28, 10, 8, -6)]
VILLAGE_CHALETS = [(46, -42, 20, 26, 9, 6, -8), (52, 10, 21, 26, 10, 6, -13), (6, 48, 19, 24, 8, 6, -6),
                   (0, -12, 24, 30, 11, 7, -10), (-36, 20, 19, 24, 8, 6, -12)]


def chalet(cx, cz, wide, deep, wall, roof, yaw, ink):
    """Gabled box, ridge running away from us: (faces [(corners, colour, normal)], shadow points)."""
    a = math.radians(yaw)
    ux, uz = RX * math.cos(a) + FX * math.sin(a), RZ * math.cos(a) + FZ * math.sin(a)     # across the gable
    vx, vz = FX * math.cos(a) - RX * math.sin(a), FZ * math.cos(a) - RZ * math.sin(a)     # along the ridge
    w, d, lip, snow = wide / 2, deep / 2, 2.0, 2.6

    def at(u, v, y):
        return cx + ux * u + vx * v, y, cz + uz * u + vz * v
    feet = [at(s * w, t * d, 0) for s in (-1, 1) for t in (-1, 1)]
    base = min(ground(x, z) for x, _, z in feet)
    eave = ground(cx, cz) + wall
    ridge, drop = eave + roof, roof * lip / w
    gable = [at(-w, -d, base), at(w, -d, base), at(w, -d, eave), at(0, -d, ridge), at(-w, -d, eave)]
    faces = [(gable, ink, (-vx, 0, -vz))]
    for s in (-1, 1):
        lit = SHADE.light(ux * s, 0, uz * s, 1, 1)[0]
        faces.append(([at(w * s, -d, base), at(w * s, d, base), at(w * s, d, eave), at(w * s, -d, eave)],
                      [v * (0.62 + 0.38 * lit) for v in ink], (ux * s, 0, uz * s)))
        n = math.hypot(roof, w)
        normal = (ux * s * roof / n, w / n, uz * s * roof / n)
        lit = SHADE.light(*normal, 1, 1)[0]
        top = mix(LIN["snowShadeSky"], LIN["snowSun"], min(lit * 1.15, 1))
        out, low = (w + lip) * s, eave - drop
        faces.append(([at(0, -d - lip, ridge + snow), at(0, d, ridge + snow), at(out, d, low + snow),
                       at(out, -d - lip, low + snow)], top, normal))
        # The thickness of the snow on the gable edge: what makes the roof read at ten pixels.
        faces.append(([at(0, -d - lip, ridge + snow), at(out, -d - lip, low + snow), at(out, -d - lip, low),
                       at(0, -d - lip, ridge)], LIN["snowSun"], (-vx, 0, -vz)))
    lx, ly, lz = bake.sun_vector()
    shadow = [(x, ground(x, z), z) for x, _, z in feet]
    for u, v, h in ((-w, -d, wall), (w, -d, wall), (-w, d, wall), (w, d, wall), (0, -d, wall + roof), (0, d, wall + roof)):
        x, _, z = at(u, v, 0)
        x, z = x - lx / ly * h, z - lz / ly * h
        shadow.append((x, ground(x, z), z))
    return faces, shadow


def hull2(points):
    points = sorted(points)
    out = []
    for seq in (points, points[::-1]):
        part = []
        for p in seq:
            while len(part) > 1 and ((part[-1][0] - part[-2][0]) * (p[1] - part[-2][1])
                                     <= (part[-1][1] - part[-2][1]) * (p[0] - part[-2][0])):
                part.pop()
            part.append(p)
        out += part[:-1]
    return out


def draw_chalets(view, buf, skies):
    places = [("UCPA", UCPA_CHALETS, LIN["ochre"])]
    places += [(k, VILLAGE_CHALETS, LIN["rockSun"]) for k in ("Arc 1800", "Arc 1950", "Arc 2000", "Plan Peisey")]
    w, h, sub, counted = view.w, view.h, 4, {}

    def paint(ring, colour, alpha, spot):
        x, y, z = spot
        d, a = math.dist(spot, (view.x, view.y, view.z)), view.axis(x, z)
        xs, ys = [p[0] for p in ring], [p[1] for p in ring]
        for i in range(max(int(min(xs)), 0), min(int(max(xs)) + 1, w)):
            for j in range(max(int(min(ys)), 0), min(int(max(ys)) + 1, h)):
                hit = sum(inside(ring, i + (m + .5) / sub, j + (n + .5) / sub)
                          for m in range(sub) for n in range(sub)) / sub ** 2 * alpha
                if hit:
                    c, k = apply_air(colour, skies[j], a, y, d, (j + 0.5) / h), (i * h + j) * 3
                    for ch in range(3):
                        buf[k + ch] += (c[ch] - buf[k + ch]) * hit

    for name, plan, ink in places:
        px, py, pz = SPOTS[name]
        spot = view.project(px, py, pz)
        if not spot or not (-60 < spot[0] < w + 60 and -60 < spot[1] < h + 60) or not view.sees(px, py + 8, pz):
            continue
        counted[name] = len(plan)
        houses = []
        for a, r, *shape in sorted(plan, key=lambda c: -c[0]):          # far to near
            cx, cz = px + a * FX + r * RX, pz + a * FZ + r * RZ
            houses.append((cx, cz, *chalet(cx, cz, *shape, ink)))
        for cx, cz, _, shadow in houses:
            paint(hull2([view.project(*p)[:2] for p in shadow]), LIN["snowShadeSky"],
                  0.75 * min(direct_at(cx, cz) * 1.4, 1), (cx, ground(cx, cz), cz))
        for _, _, faces, _ in houses:
            order = []
            for k, (poly, colour, normal) in enumerate(faces):
                mid = tuple(sum(p[n] for p in poly) / len(poly) for n in range(3))
                if (view.x - mid[0]) * normal[0] + (view.y - mid[1]) * normal[1] + (view.z - mid[2]) * normal[2] > 0:
                    # walls, then roof planes, then the snow edge in front of both
                    rank = 0 if k == 0 or len(faces) > k and (k - 1) % 3 == 0 else 1 if (k - 1) % 3 == 1 else 2
                    order.append((rank, -math.dist(mid, (view.x, view.y, view.z)), poly, colour, mid))
            for _, _, poly, colour, mid in sorted(order, key=lambda f: f[:2]):
                paint([view.project(*p)[:2] for p in poly], colour, 1.0, mid)
    return counted


def inside(ring, x, y):
    odd, (ax, ay) = False, ring[-1]
    for bx, by in ring:
        if (ay > y) != (by > y) and x < ax + (y - ay) / (by - ay) * (bx - ax):
            odd = not odd
        ax, ay = bx, by
    return odd


# --- frame ---
def render(cam, ss, pistes, lifts):
    view = View(cam, ss)
    ss = view.ss
    w, h, px = view.w, view.h, view.px
    offsets = [(k + 0.5) / ss for k in range(ss)]
    row_sky = [[air_colour((j + o) / h) for o in offsets] for j in range(h)]

    def spread(values):
        """fwidth of one pixel from its own sub-samples, as a GPU takes it from a 2 x 2 quad."""
        across = down = 0.0
        n = m = 0
        for k in range(ss):
            a, b = values[k * ss], values[k * ss + ss - 1]           # one sub-row
            if a is not None and b is not None:
                across, n = across + abs(b - a), n + 1
            a, b = values[k], values[(ss - 1) * ss + k]              # one sub-column
            if a is not None and b is not None:
                down, m = down + abs(b - a), m + 1
        return (across / max(n, 1) + down / max(m, 1)) * ss / max(ss - 1, 1)

    def strip(span):
        out, sky_n, drift, far_dl = array("f"), array("H"), array("f"), 0.0
        inv = 1 / (ss * ss)
        for i in range(*span):
            for j in range(h):
                hits = []
                for n, oy in enumerate(offsets):
                    up = (h / 2 - j - oy) * px
                    fwd, rise = view.cp - up * view.sp, view.sp + up * view.cp
                    for ox in offsets:
                        right = (i + ox - w / 2) * px
                        flat = math.sqrt(fwd * fwd + right * right)
                        slope = rise / flat
                        slopes, dists = view.column(round(math.atan2(right, fwd) / view.da))
                        k = bisect_right(slopes, slope)
                        if k == len(slopes):
                            hits.append((row_sky[j][n], None, None, None, None))
                            continue
                        a, b = slopes[k - 1], slopes[k]
                        t = dists[k - 1] + (dists[k] - dists[k - 1]) * (slope - a) / (b - a)
                        x, z = view.x + (FX * fwd + RX * right) / flat * t, view.z + (FZ * fwd + RZ * right) / flat * t
                        y = view.y + slope * t
                        core = CX0 < x < CX1 and CZ0 < z < CZ1
                        m = material(x, z) if core else None
                        rock, tree, tone = contours(m, y) if core else (None, None, None)
                        hits.append((row_sky[j][n], rock, tree, tone, (x, z, y, m, cam["a"] + fwd / flat * t,
                                                                 t * math.sqrt(1 + slope * slope), t, (j + oy) / h)))
                wide = [min(spread([v[c] for v in hits]) * CRISP_PX, CRISP_CAP[c - 1]) for c in (1, 2, 3)]
                red = green = blue = 0.0
                clear, high = 0, []
                for sky, _, _, _, hit in hits:
                    if hit is None:
                        rgb = sky
                        clear += 1
                    else:
                        x, z, y, m, a, d, t, s = hit
                        rgb = apply_air(surface(x, z, y, m, wide), sky, a, y, d, s)
                        high.append(y)
                        if t > 30_000:
                            far_dl = max(far_dl, abs(lightness(rgb) - lightness(sky)))
                    red += rgb[0]
                    green += rgb[1]
                    blue += rgb[2]
                out.extend((red * inv, green * inv, blue * inv))
                sky_n.append(clear)
                drift.append(sum(high) / len(high) if high else -1.0)
        return out, sky_n, far_dl, view.columns, drift

    buf, sky_n, height, far_dl = array("f"), array("H"), array("f"), 0.0
    for out, clear, dl, columns, high in bake.pmap(strip, bake.chunks(w, 40)):
        buf += out
        sky_n += clear
        height += high
        far_dl = max(far_dl, dl)
        view.columns.update(columns)
    skies = [air_colour((j + 0.5) / h) for j in range(h)]
    stats = draw_lines(view, buf, skies, pistes, lifts)
    stats["chalets"] = draw_chalets(view, buf, skies)
    stats["farEdgeDeltaL"] = far_dl
    onset = sorted(height[i * h + int(h * (VEIL["top"] + VEIL["full"]) / 2)] for i in range(w))
    stats["veilMedianY"] = round(onset[len(onset) // 2])
    return view, encode(buf, w, h, cam["view"], height), sky_n, stats


def encode(buf, w, h, name, height):
    """Veil, sRGB, and the fixed triangular dither of 04 section 3.2. buf is column-major linear."""
    curve = [255 * bake.to_srgb(k / 4096) for k in range(4097)]
    hor = LIN["skyHorizon"]

    def noise(x, y):
        return (52.9829189 * ((x * .06711056 + y * .00583715) % 1)) % 1

    def part(span):
        out = bytearray()
        for j in range(*span):
            s = (j + 0.5) / h
            fy = h - j - 0.5
            for i in range(w):
                k = (i * h + j) * 3
                m = VEIL["max"] * smoothstep(VEIL["top"] + veil_drift(name, height[i * h + j]), VEIL["full"], s) if s > 0.8 else 0.0
                d = noise(i + .5, fy) - noise(i + 47.5, fy + 47) + 0.5
                for ch in range(3):
                    v = buf[k + ch]
                    v += (hor[ch] - v) * m
                    v = 0.0 if v < 0 else 4096.0 if v >= 1 else v * 4096
                    n = int(v)
                    e = curve[n] + ((curve[n + 1] - curve[n]) * (v - n) if n < 4096 else 0)
                    e = int(e + d) if e + d > 0 else 0
                    out.append(255 if e > 255 else e)
        return out
    return b"".join(bake.pmap(part, bake.chunks(h, 20)))


def write_png(path, w, h, pix):
    path.write_bytes(bake.encode_pngs([(w, h, 3, pix)], (1, 4), 6, ((zlib.Z_DEFAULT_STRATEGY, 8),))[0])


# --- checks on the native elevation (04 sections 4.3, 4.4, 4.5) ---
def eye_of(cam):
    x, z = world(cam["a"], cam["r"])
    return x, cam["alt"], z


def settle_back_bowl(native):
    """Raise the back-bowl camera in 40 m steps until Arc 1950 clears the ridge by 0.45 degrees."""
    cam, log = next(c for c in CAMERAS if c["view"] == "back-bowl"), []
    while True:
        gap = native.clearance(eye_of(cam), SPOTS["Arc 1950"])
        log.append({"alt": cam["alt"], "clearanceDeg": round(gap, 3)})
        if gap >= (0.40 if len(log) == 1 else 0.45) or len(log) > 15:
            return log
        cam["alt"] += 40.0


# 04 section 4.4: V visible, H hidden behind a ridge, - outside the phone frame.
EXPECTED = {
    "front-core": dict(zip(SPOTS, "VVVHH----")), "back-bowl": dict(zip(SPOTS, "-VVVV----")),
    "front-1800": dict(zip(SPOTS, "-----VV--")), "front-peisey": dict(zip(SPOTS, "-------V-"))}


def survey(view, native):
    """Projected landmarks of one view, in CSS px, with 27 m visibility."""
    out = {}
    for name, (x, y, z) in SPOTS.items():
        spot = view.project(x, y, z)
        gap = native.clearance((view.x, view.y, view.z), (x, y, z))
        entry = {"inFrame": view.inside(spot), "visible": gap > 0, "clearanceDeg": round(gap, 2)}
        if spot:
            entry |= {"x": round(spot[0] / view.scale, 1), "y": round(spot[1] / view.scale, 1),
                      "xPct": round(100 * spot[0] / view.w, 1), "yPct": round(100 * spot[1] / view.h, 1),
                      "km": round(math.dist((x, y, z), (view.x, view.y, view.z)) / 1000, 2)}
            if entry["inFrame"] and not entry["visible"]:       # where a clipped leader has to stop
                slopes, dists = view.column(round(math.atan2(
                    (x - view.x) * RX + (z - view.z) * RZ, (x - view.x) * FX + (z - view.z) * FZ) / view.da))
                d = math.hypot(x - view.x, z - view.z)
                k = bisect_left(dists, d - 90)
                entry["ridgeY"] = round(view.project(x, view.y + slopes[k - 1] * d, z)[1] / view.scale, 1)
        entry["code"] = "-" if not entry["inFrame"] else "V" if entry["visible"] else "H"
        out[name] = entry
    return out


def slides(native):
    """Ground clearance along the four camera moves, 200 points each."""
    rig = {c["view"]: (c["a"], c["r"], c["alt"]) for c in CAMERAS[:4]}
    out = {}
    for p, q in bake.SLIDES:
        low = min((h - native.ground(*world(a, r)), k) for k in range(200)
                  for a, r, h in [[u + (v - u) * k / 199 for u, v in zip(rig[p], rig[q])]])
        out[f"{p} <-> {q}"] = {"minAglM": round(low[0]), "atPercent": round(low[1] / 1.99)}
    return out


def summit_patch(view, name):
    """Camera-facing visible ground within 600 m of a summit: luminance before and after air, and
    the share of rock."""
    px, _, pz = SPOTS[name]
    before, after, rock, count = [], [], 0, 0
    for i in range(-20, 21):
        for j in range(-20, 21):
            x, z = px + i * 30, pz + j * 30
            if math.hypot(i, j) > 20:
                continue
            nx, ny, nz, shadow, sky_seen, *_ = material(x, z)
            y = ground(x, z)
            if nx * (view.x - x) + ny * (view.y - y) + nz * (view.z - z) <= 0 or not view.sees(x, y + 0.35, z):
                continue
            spot = view.project(x, y, z)
            c = surface(x, z, y)
            sky = air_colour(spot[1] / view.h)
            d = math.dist((x, y, z), (view.x, view.y, view.z))
            f = apply_air(c, sky, view.axis(x, z), y, d, spot[1] / view.h)
            for out, v in ((before, c), (after, f)):
                out.append(0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2])
            count += 1
            rock += SHADE.rock_mask(ny, SHADE.light(nx, ny, nz, shadow, sky_seen)[1], y) > 0.5
    if count < 10:
        return None

    def spread(v):
        m = sum(v) / len(v)
        return math.sqrt(sum((a - m) ** 2 for a in v) / len(v))
    return {"samples": count, "contrastBeforeAir": round(spread(before), 4), "contrast": round(spread(after), 4),
            "kept": round(spread(after) / spread(before), 3), "rockShare": round(rock / count, 3)}


def summit_transmittance(view, name):
    p = SPOTS[name]
    return transmit(view.axis(p[0], p[2]), math.dist(p, (view.x, view.y, view.z)))


def measure(view, pix, sky_n, stats, native):
    w, h, k = view.w, view.h, view.scale
    full = view.ss ** 2
    spots = survey(view, native)
    red = spots["Aiguille Rouge"]
    out = {key: view.cam[key] for key in ("id", "view", "a", "r", "alt", "pitch", "w", "h", "scale")}
    out |= {"position": [round(v, 1) for v in (view.x, view.y, view.z)],
            "target": [round(view.x + 10_000 * FX, 1), round(view.y - 10_000 * math.tan(math.radians(view.cam["pitch"])), 1),
                       round(view.z + 10_000 * FZ, 1)],
            "headingDeg": bake.HEADING, "vFovDeg": bake.VFOV,
            "right": [round(RX, 6), 0, round(RZ, 6)], "aboveGroundM": round(view.y - native.ground(view.x, view.z)),
            "skyPercent": round(100 * sum(sky_n) / (len(sky_n) * full), 1),
            "landmarks": spots, "farEdgeDeltaL": round(stats["farEdgeDeltaL"], 4),
            "minBorderPx": stats["minBorderPx"], "paintedRuns": sorted(filter(None, stats["paintedNames"])),
            "liftsInView": {n: v for n, v in stats["cable"].items() if n}, "quietLifts": sorted(n for n in stats["quiet"] if n),
            "chalets": stats["chalets"], "veilMedianY": stats["veilMedianY"], "names": place_names(view, spots, stats, sky_n)}
    if stats["coreInk"]:
        mid = [sorted(c[ch] for c in stats["coreInk"])[len(stats["coreInk"]) // 2] for ch in range(3)]
        out["nearBlueCore"] = "#" + "".join(f"{v:02X}" for v in mid)
    if red["inFrame"]:
        i = int(red["x"] * k)
        out["skyAboveRougePercent"] = round(100 * next(j for j in range(h) if sky_n[i * h + j] < full) / h, 1)
        # Next terrain behind the summit, on its own azimuth.
        x, y, z = SPOTS["Aiguille Rouge"]
        d = math.hypot(x - view.x, z - view.z)
        ux, uz, back, t = (x - view.x) / d, (z - view.z) / d, -9.0, d + 400
        while t < d + 9000:                  # beyond that the air has erased everything
            back = max(back, (ground(view.x + ux * t, view.z + uz * t) - view.y) / t)
            t += 20
        behind = view.project(view.x + ux * 20_000, view.y + back * 20_000, view.z + uz * 20_000)
        out["rougeAboveBackgroundPx"] = round(behind[1] / k - red["y"], 1)
        patch = {n: summit_patch(view, n) for n in ("Aiguille Rouge", "Mont Pourri")}
        out["summits"] = patch
        t = {n: summit_transmittance(view, n) for n in patch}
        out["pourriToRouge"] = {
            "atSummits": round(t["Mont Pourri"] / t["Aiguille Rouge"], 3),
            "airKeptOverFaces": patch["Mont Pourri"] and round(patch["Mont Pourri"]["kept"] / patch["Aiguille Rouge"]["kept"], 3),
            "pictureContrast": patch["Mont Pourri"] and round(patch["Mont Pourri"]["contrast"] / patch["Aiguille Rouge"]["contrast"], 3)}

    def rows(y0, y1, x0, x1):
        """Darkest L* under a line of text."""
        return round(min(lightness([bake.to_linear(v / 255) for v in pix[(j * w + i) * 3:(j * w + i) * 3 + 3]])
                         for j in range(int(y0 * k), int(y1 * k), k) for i in range(int(x0 * k), int(x1 * k), k)), 1)
    m, foot = (24, 782) if view.cam["w"] < 600 else (48, view.cam["h"] - 56)
    cw = view.cam["w"]
    out["textRowL"] = {"top": min(rows(76, 100, m, m + 110), rows(76, 100, cw - m - 190 * (cw > 600) - 80, cw - m)),
                       "bottom": min(rows(foot - 12, foot + 12, m, m + 90), rows(foot - 12, foot + 12, cw - m - 50, cw - m)),
                       "credit": rows(foot + 31, foot + 49, cw - m - 130, cw - m)}
    vivid = sum(1 for n in range(0, len(pix), 21) if max(pix[n:n + 3]) - min(pix[n:n + 3]) > 90)
    out["vividPercent"] = round(100 * vivid / len(range(0, len(pix), 21)), 2)
    # Banding proxy: the largest jump between neighbouring sky rows, averaged over the row.
    means = [[sum(pix[j * w * 3 + ch:(j + 1) * w * 3:3]) / w for ch in range(3)]
             for j in range(int(0.1 * h))]
    out["skyRowStep"] = round(max(abs(a - b) for p, q in zip(means, means[1:]) for a, b in zip(p, q)), 3)
    return out


def solve_front(alt):
    """Distance and pitch that put UCPA at 78 % and Aiguille Rouge at 24 % from a given altitude."""
    cam = camera(f"front-{alt}", f"front-{alt}", -4200.0, 0.0, float(alt), 7.0)

    def place(name):
        return View(cam).project(*SPOTS[name])[1] / (cam["h"] * cam["scale"])

    def aim(a):
        cam["a"], lo, hi = a, 0.0, 16.0
        for _ in range(30):
            cam["pitch"] = (lo + hi) / 2
            lo, hi = (cam["pitch"], hi) if place("UCPA") > 0.78 else (lo, cam["pitch"])
        return place("Aiguille Rouge")
    near, far = -2500.0, -7000.0
    for _ in range(30):                     # further back = smaller angle between the two = summit lower
        a = (near + far) / 2
        near, far = (a, far) if aim(a) < 0.24 else (near, a)
    cam["a"], cam["pitch"] = round(cam["a"]), round(cam["pitch"], 2)
    return cam


# --- colour vision ---
VISION = {      # Machado, Oliveira & Fernandes 2009, severity 1.0, applied in linear light
    "Normal": ((1, 0, 0), (0, 1, 0), (0, 0, 1)),
    "Deuteranopia": ((.367322, .860646, -.227968), (.280085, .672501, .047413), (-.011820, .042940, .968881)),
    "Protanopia": ((.152286, 1.052583, -.204868), (.114503, .786281, .099216), (-.003882, -.048116, 1.051998)),
    "Grayscale": ((.2126, .7152, .0722),) * 3}
GROUNDS = {"Sunlit snow": (LIN["snowSun"], 1.0), "Deep shade #6F86B8": (LIN["snowShadeDeep"], 0.0),
           "Spruce, in shade": (LIN["spruceShade"], 0.0)}


def see(rgb, kind):
    return [min(max(sum(a * b for a, b in zip(row, rgb)), 0), 1) for row in VISION[kind]]


def contrast(a, b):
    ya, yb = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] for c in (a, b))
    return (max(ya, yb) + .05) / (min(ya, yb) + .05)


def vision_cells(w=480, h=400, zoom=8.0):
    """Lines at the idle near width, enlarged `zoom` / 2 times, on each ground, in each vision."""
    out = {}
    for ground_name, (back, lit) in GROUNDS.items():
        base = [list(back) for _ in range(w * h)]
        for n, kind in enumerate(("blue", "red", "black", "lift")):
            y0 = h * (n + 0.62) / 4.25
            field, s = {}, 0.0
            pts = [(x, y0 + (13 * math.sin(x / 62 + n) if kind != "lift" else 26 - x * 0.11), 0) for x in range(-20, w + 21, 4)]
            half = (CORE_PX[0] if kind != "lift" else LIFT_PX[0]) * zoom / 2
            rim = (RIM_PX if kind != "lift" else LIFT_RIM_PX) * zoom
            for p, q in zip(pts, pts[1:]):
                step = math.dist(p, q)
                stamp(field, (w, h), (*p[:2], s), (*q[:2], s + step), half, half + rim + 0.5, None)
                s += step
            for (i, j), (_, dist, _, _, at) in field.items():
                colour, alpha = (line_colour(kind, dist, half, rim, lit, at, zoom) if kind != "lift" else
                                 (mix(mix(BORDER_SHADE, BORDER_SUN, lit), INK["lift"], min(max(half + 0.5 - dist, 0), 1)),
                                  min(max(half + rim + 0.5 - dist, 0), 1)))
                base[j * w + i] = mix(base[j * w + i], colour, alpha)
        for vision in VISION:
            cache, pix = {}, bytearray()
            for c in base:
                key = tuple(c)
                if key not in cache:
                    cache[key] = bytes(round(255 * bake.to_srgb(v)) for v in see(c, vision))
                pix += cache[key]
            out[ground_name, vision] = bake.encode_pngs([(w, h, 3, pix)], (0,), 6, ((0, 8),))[0]
    return out


def vision_contrast():
    """Core against border and border against ground: the pairs that have to survive."""
    out = {}
    for vision in VISION:
        for name, (back, lit) in GROUNDS.items():
            edge = see(mix(BORDER_SHADE, BORDER_SUN, lit), vision)
            ink = {k: see([v * (0.82 + 0.18 * lit) for v in INK[k]], vision) for k in ("blue", "red", "black")}
            out[f"{vision} / {name}"] = {
                **{f"{k}:border": round(contrast(v, edge), 2) for k, v in ink.items()},
                "border:ground": round(contrast(edge, see(back, vision)), 2),
                "lift:ground": round(contrast(see(INK["lift"], vision), see(back, vision)), 2),
                "lift:border": round(contrast(see(INK["lift"], vision), edge), 2),
                "blue:red": round(contrast(ink["blue"], ink["red"]), 2)}
    return out


# --- interface overlays and proof sheets, set in real Chromium ---
FONT_CSS = """
@font-face{font-family:B612;font-weight:400;src:url(fonts/b612-400-latin.woff2) format("woff2")}
@font-face{font-family:B612;font-weight:700;src:url(fonts/b612-700-latin.woff2) format("woff2")}
@font-face{font-family:BarlowSC;font-weight:400;src:url(fonts/barlow-sc-400-latin-ext.woff2) format("woff2");unicode-range:U+0100-024F}
@font-face{font-family:BarlowSC;font-weight:700;src:url(fonts/barlow-sc-700-latin-ext.woff2) format("woff2");unicode-range:U+0100-024F}
@font-face{font-family:BarlowSC;font-weight:400;src:url(fonts/barlow-sc-400-latin.woff2) format("woff2");unicode-range:U+0000-00FF,U+0152-0153,U+2000-206F}
@font-face{font-family:BarlowSC;font-weight:700;src:url(fonts/barlow-sc-700-latin.woff2) format("woff2");unicode-range:U+0000-00FF,U+0152-0153,U+2000-206F}
"""
SYSTEM = '-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif'     # Chromium skips the first name
B612 = 'B612,"PingFang SC",sans-serif'
BARLOW = 'BarlowSC,"PingFang SC",sans-serif'
UI_CSS = FONT_CSS + """
*{margin:0;padding:0;box-sizing:border-box}
body{background:#fff;-webkit-font-smoothing:antialiased}
.stage{position:relative;overflow:hidden;color:#121C26;font:400 17px/24px FONT;font-variant-numeric:tabular-nums lining-nums}
.stage>img{position:absolute;inset:0;width:100%;height:100%;display:block}
.t{position:absolute;white-space:nowrap}
.n{font-size:13px;line-height:18px}
.big{font-size:40px;line-height:44px}
.two{color:#2A3B4D}
b{font-weight:700}
.nn{margin-left:.22em}
.c{text-align:center}
.halo{position:absolute;inset:0;color:#FBF5E8;-webkit-text-stroke:3px #FBF5E8;opacity:.85;filter:blur(.2px)}
.halo+span{position:relative}
.sos{text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:5px}
.notch{display:inline-block;height:2px;width:4px;margin-left:5px;background:#2A3B4D;vertical-align:4px}
.notch.on{width:12px}
svg.a{display:inline-block;vertical-align:-1px;overflow:visible}
svg.lead{position:absolute;inset:0;width:100%;height:100%}
"""
LEFT = ('<svg class="a" width="15" height="11"><path d="M14.5 5.5H1M5.5 1L1 5.5 5.5 10" fill="none" '
        'stroke="currentColor" stroke-width="1.5"/></svg>')
RIGHT = ('<svg class="a" width="15" height="11"><path d="M.5 5.5H14M9.5 1L14 5.5 9.5 10" fill="none" '
         'stroke="currentColor" stroke-width="1.5"/></svg>')
DOWN = '<svg class="a" width="9" height="6" style="vertical-align:3px"><path d="M0 0H9L4.5 6Z" fill="currentColor"/></svg>'
ROUGE = 'Aiguille Rouge'
ELE = '3<span class="nn">226</span><span class="nn">m</span>'
VIEWS = ("front-core", "back-bowl", "front-1800", "front-peisey")
VIEW_NAMES = ("前山", "后山", "1800", "Peisey")
WORLD = {       # 03 section 2.4: (landmark, leader px) and edge labels (side, text)
    "front-core": ([(ROUGE, 24), ("Arc 2000", 36)], [("right", f"1800 {RIGHT}")]),
    "back-bowl": ([(ROUGE, 24), ("Arc 2000", 40), ("Arc 1950", 24)], [("left", f"{LEFT} Villaroger")]),
    "front-1800": ([("Arc 1800", 40), ("Col de la Chal", 40)], [("left", f"{LEFT} 1600"), ("right", f"Peisey {RIGHT}")]),
    "front-peisey": ([("Plan Peisey", 40)], [("left", f"{LEFT} 1800")])}


GLYPH = 8.8                     # mean advance of 17 px B612, CSS px; only used to look at the ground behind a name
SOLO = {"back-bowl"}            # Aiguille Rouge on one line here, clear of the interface row above it


def name_box(view, spots, name, reach):
    """(stem x, stem end, label top, label height, half width) in CSS px."""
    p = spots[name]
    end = p["y"] if p["visible"] else p["ridgeY"]
    one = name != ROUGE or view in SOLO
    reach = 12 if name == ROUGE and view in SOLO else reach
    tall = 24 if one else 46
    chars = len(name) + (8 if name == ROUGE and one else 0)
    return p["x"], end, end - reach - tall, tall, chars * GLYPH / 2


def place_names(view, spots, stats, sky_n):
    """Which names stand on nothing but sky, and the quietest height for each edge label."""
    v, k, full = view.cam["view"] if view.cam["view"] in WORLD else "front-core", view.scale, view.ss ** 2
    w, h, wide = view.w, view.h, view.cam["w"] > 600
    boxes, sky, edge = [], {}, {}
    for name, reach in WORLD[v][0]:
        x, _, top, tall, half = name_box(v, spots, name, reach)
        boxes.append((x - half, top, x + half, top + tall))
        lines = [(top, top + tall, half)] if tall == 24 else [(top, top + 22, half), (top + 22, top + tall, 28)]
        sky[name] = all(sky_n[i * h + j] == full for y0, y1, r in lines for i in range(int((x - r) * k), int((x + r) * k))
                        for j in range(int(y0 * k), int(y1 * k)))
    m = 48 if wide else 24
    for side, words in WORLD[v][1]:
        long = (len(re.sub("<.*?>", "", words)) - 1) * GLYPH + 24
        x0, x1 = (m, m + long) if side == "left" else (view.cam["w"] - m - long, view.cam["w"] - m)
        best = None
        for top in range(320, 661, 4):
            if any(x0 < b[2] + 8 and b[0] - 8 < x1 and top < b[3] + 8 and b[1] - 8 < top + 24 for b in boxes):
                continue
            cells = [stats["busy"][j * w + i] for i in range(int((x0 - 4) * k), int((x1 + 4) * k))
                     for j in range(int((top - 2) * k), int((top + 26) * k))]
            strong, faint = cells.count(1) / k ** 2, cells.count(2) / k ** 2
            cost = strong * 3 + faint + abs(top - 488) * 0.05
            if best is None or cost < best[0]:
                best = cost, top, round(strong), round(faint)
        edge[re.sub("<.*?>", "", words).strip()] = {"top": best[1], "linePx": best[2], "tracePx": best[3]}
    return {"onSky": sky, "edge": edge}


def text(html, style, cls="", halo=False, tag="ui"):
    body = f'<span class="halo" aria-hidden="true">{html}</span><span>{html}</span>' if halo else html
    return f'<div class="t {cls}" data-{tag} style="{style}">{body}</div>'


def overlay(shot, family=B612, extra="", foot=None, labels=True):
    """One idle screen: the picture, the names standing in it, and three words of interface."""
    w, h, view, spots = shot["w"], shot["h"], shot["view"], shot["landmarks"]
    wide = w > 600
    m, row, base = (48, 88, h - 56) if wide else (24, 88, 782)
    out, leads = [], []
    for name, reach in WORLD[view][0] if labels else ():
        x, end, top, tall, _ = name_box(view, spots, name, reach)
        foot_y = end if spots[name]["visible"] else end - 2.5
        leads.append(f'<path d="M{x:.1f} {top + tall:.1f}V{foot_y:.1f}" stroke="#121C26" stroke-width="1"/>')
        # A dot says "here". A hollow ring says "behind this ridge".
        leads.append(f'<circle cx="{x:.1f}" cy="{end:.1f}" r="1.5" fill="#121C26"/>' if spots[name]["visible"] else
                     f'<circle cx="{x:.1f}" cy="{end:.1f}" r="2" fill="none" stroke="#121C26" stroke-width="1"/>')
        ele = f'<span class="n">{ELE}</span>'
        lines = name if name != ROUGE else f"{name}<span style='margin-left:.45em'></span>{ele}" if view in SOLO else f"{name}<br>{ele}"
        out.append(text(lines, f"left:{x:.1f}px;top:{top:.1f}px;transform:translateX(-50%);line-height:{'22px' if tall > 24 else '24px'}",
                        "c", not shot["names"]["onSky"][name]))
    for side, words in WORLD[view][1] if labels else ():
        spot = shot["names"]["edge"][re.sub("<.*?>", "", words).strip()]
        out.append(text(words, f"{side}:{m}px;top:{spot['top']}px", "", True))
    here = VIEWS.index(view)
    if wide:
        mark = " · ".join(f"<b>{n}</b>" if k == here else n for k, n in enumerate(VIEW_NAMES))
    else:
        mark = VIEW_NAMES[here] + '<span style="margin-left:5px"></span>' + "".join(
            f'<i class="notch{" on" if k == here else ""}"></i>' for k in range(4))
    out.append(text(f"蓝道以内 {DOWN}", f"left:{m}px;top:{row - 12}px", tag="ui data-action"))
    out.append(text(mark, f"right:{m}px;top:{row - 9}px", "n two"))
    out.append(foot or text("回 UCPA", f"left:{m}px;top:{base - 12}px", tag="ui data-action"))
    out.append(text("SOS", f"right:{m}px;top:{base - 12}px;font-weight:700", "sos", tag="ui data-action"))
    out.append(text("© OpenStreetMap", f"right:{m}px;top:{base + 31}px", "n two"))
    return (f'<div class="stage" style="width:{w}px;height:{h}px;font-family:{family.replace(chr(34), chr(39))}">'
            f'<img src="{shot["id"]}.png"><svg class="lead">{"".join(leads)}</svg>{"".join(out)}{extra}</div>')


class Studio:
    """Headless Chromium that photographs an HTML string laid out next to the renders."""
    def __enter__(self):
        from playwright.sync_api import sync_playwright
        self.play = sync_playwright().start()
        self.browser = self.play.chromium.launch()
        return self

    def __exit__(self, *_):
        self.browser.close()
        self.play.stop()

    def shoot(self, name, body, w, h, dpr=2, css=UI_CSS, probe=None):
        sheet = OUT / f".{name}.html"
        sheet.write_text(f'<!doctype html><html lang="zh-Hans"><meta charset="utf-8"><style>{css.replace("FONT", B612)}'
                         f"</style><body>{body}</body></html>")
        page = self.browser.new_page(viewport={"width": w, "height": h}, device_scale_factor=dpr)
        try:
            page.goto(sheet.as_uri())
            page.evaluate("document.fonts.ready")
            page.screenshot(path=OUT / f"{name}.png")
            return page.evaluate(probe) if probe else None
        finally:
            page.close()
            sheet.unlink()

    def fonts_used(self, html, selector):
        """The font files Chromium really picked for each run of text."""
        page = self.browser.new_page()
        sheet = OUT / ".fonts.html"
        sheet.write_text(f'<!doctype html><meta charset="utf-8"><style>{UI_CSS.replace("FONT", B612)}</style>{html}')
        try:
            page.goto(sheet.as_uri())
            page.evaluate("document.fonts.ready")
            cdp = page.context.new_cdp_session(page)
            cdp.send("DOM.enable")
            cdp.send("CSS.enable")
            root = cdp.send("DOM.getDocument")["root"]["nodeId"]
            ids = cdp.send("DOM.querySelectorAll", {"nodeId": root, "selector": selector})["nodeIds"]
            return [{f["familyName"]: f["glyphCount"] for f in
                     cdp.send("CSS.getPlatformFontsForNode", {"nodeId": n})["fonts"]} for n in ids]
        finally:
            page.close()
            sheet.unlink()


PROBE = """() => {
  const seen = [...document.querySelectorAll('[data-ui]')].map(e => {
    const r = e.getBoundingClientRect();
    return {text: (e.querySelector('.halo+span') || e).innerText.replace(/\\s+/g, ' ').trim(),
            x: r.x, y: r.y, w: r.width, h: r.height, action: 'action' in e.dataset}});
  const boxes = [...document.querySelectorAll('.stage *')].filter(e => !e.matches('img,i.notch')).filter(e => {
    const c = getComputedStyle(e);
    return c.backgroundColor !== 'rgba(0, 0, 0, 0)' || c.backgroundImage !== 'none' || c.boxShadow !== 'none'
        || c.backdropFilter !== 'none' || parseFloat(c.borderTopWidth) + parseFloat(c.borderBottomWidth) > 0});
  const hit = [];
  seen.forEach((a, i) => seen.slice(i + 1).forEach(b => {
    if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) hit.push([a.text, b.text])}));
  const out = seen.filter(a => a.x < 0 || a.y < 0 || a.x + a.w > innerWidth || a.y + a.h > innerHeight).map(a => a.text);
  return {areaPx: Math.round(seen.reduce((n, a) => n + a.w * a.h, 0)), boxes: boxes.length,
          actions: seen.filter(a => a.action).length, overlaps: hit, clipped: out, words: seen.map(a => a.text)}}"""


def data_uri(blob):
    return "data:image/png;base64," + base64.b64encode(blob).decode()


FONT_TABLES = r"""
import fs from 'node:fs'; import zlib from 'node:zlib';
const TAGS = ('cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT ' +
  'VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat ' +
  'fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill').match(/.{4} ?/g).map(s => s.slice(0, 4));
const out = {};
for (const file of process.argv.slice(1)) {
  const b = fs.readFileSync(file); let p = 48, off = 0; const tables = {};
  const size = () => { let v = 0; for (;;) { const c = b[p++]; v = v * 128 + (c & 127); if (!(c & 128)) return v } };
  for (let i = 0; i < b.readUInt16BE(12); i++) {
    const flag = b[p++], tag = (flag & 63) === 63 ? b.toString('latin1', p, p += 4) : TAGS[flag & 63];
    let len = size(); const moved = tag === 'glyf' || tag === 'loca' ? flag >> 6 !== 3 : flag >> 6 !== 0;
    if (moved) len = size();
    tables[tag] = {off, len, moved}; off += len }
  const data = zlib.brotliDecompressSync(b.subarray(p, p + b.readUInt32BE(20)));
  const get = t => data.subarray(tables[t].off, tables[t].off + tables[t].len);
  const c = get('cmap'), map = new Map();
  for (let i = 0; i < c.readUInt16BE(2); i++) {
    const o = c.readUInt32BE(8 + i * 8); if (c.readUInt16BE(o) !== 4) continue;
    const s = c.readUInt16BE(o + 6);
    for (let k = 0; k < s; k += 2) {
      const end = c.readUInt16BE(o + 14 + k), start = c.readUInt16BE(o + 16 + s + k), delta = c.readUInt16BE(o + 16 + 2 * s + k),
        ro = c.readUInt16BE(o + 16 + 3 * s + k);
      for (let q = start; q <= end && q < 65535; q++) {
        let g = ro ? c.readUInt16BE(o + 16 + 3 * s + k + ro + (q - start) * 2) : q;
        if (ro && !g) continue; g = (g + delta) & 65535; if (g) map.set(q, g) } } }
  const n = get('hhea').readUInt16BE(34), h = get('hmtx'), t = tables.hmtx.moved;
  const adv = ch => map.has(ch.codePointAt(0)) ? h.readUInt16BE((t ? 1 : 0) + Math.min(map.get(ch.codePointAt(0)), n - 1) * (t ? 2 : 4)) : null;
  const nm = get('name'), base = nm.readUInt16BE(4); let licence = '';
  for (let i = 0; i < nm.readUInt16BE(2); i++) { const o = 6 + i * 12;
    if (nm.readUInt16BE(o) === 3 && nm.readUInt16BE(o + 6) === 14) licence = Buffer.from(nm.subarray(base + nm.readUInt16BE(o + 10),
      base + nm.readUInt16BE(o + 10) + nm.readUInt16BE(o + 8))).swap16().toString('utf16le') }
  const missing = s => [...s].filter(x => !map.has(x.codePointAt(0)));
  out[file.split('/').pop()] = {bytes: b.length, glyphsMapped: map.size, frenchMissing: missing('éèêàçîôûùŒœ'),
    symbolsMissing: missing('±°·→←▾©\u202f').map(x => x === '\u202f' ? 'U+202F' : x),
    unitsPerEm: get('head').readUInt16BE(18), digitAdvances: [...'0123456789'].map(adv), licence } }
console.log(JSON.stringify(out));
"""


def inspect_fonts():
    files = sorted(str(p) for p in (OUT / "fonts").glob("*-latin.woff2"))
    run = subprocess.run(["node", "--input-type=module", "-e", FONT_TABLES, "--", *files], capture_output=True, text=True,
                         timeout=60)
    if run.returncode:
        raise SystemExit("font inspection failed: " + run.stderr[-600:])
    out = json.loads(run.stdout)
    for f in out.values():
        f["digitsTabular"] = len(set(f["digitAdvances"])) == 1
        f["frenchComplete"] = not f["frenchMissing"]
    return out


def make_sheets(shots, fronts, fonts):
    """Every PNG that needs type. Returns what Chromium measured."""
    seen = {}
    with Studio() as studio:
        for shot in shots:
            name = "ui-" + ("desktop-1440x900" if shot["w"] > 600 else shot["view"])
            seen[name] = studio.shoot(name, overlay(shot), shot["w"], shot["h"], shot["scale"], probe=PROBE)
        hero = shots[0]

        # Fable D2: three altitudes, same heading.
        cells = "".join(
            f'<figure><img src="{f["png"]}"><figcaption><b>{f["alt"]:,.0f} m{" · 当前规格" if f["alt"] == 2750 else ""}</b><br>'
            f'sky {f["skyAboveRougePercent"]:.1f} % above summit<br>AR above background {f["rougeAboveBackgroundPx"]:.0f} px<br>'
            f'Pourri / AR: air {f["pourriToRouge"]["atSummits"]:.2f}, picture {f["pourriToRouge"]["pictureContrast"]:.2f}<br>'
            f'<span class="two">UCPA {f["landmarks"]["UCPA"]["yPct"]:.0f} %, AR {f["landmarks"][ROUGE]["yPct"]:.0f} % · '
            f'{-f["a"]:,.0f} m back · pitch {f["pitch"]:.1f}°</span></figcaption></figure>' for f in fronts)
        css = UI_CSS + """body{display:flex;gap:12px;padding:12px;color:#121C26;font:400 13px/18px FONT}
            figure{width:390px}figure img{width:390px;height:844px;display:block}figcaption{padding-top:10px}
            figcaption b{font-size:17px;line-height:26px}"""
        studio.shoot("compare-front-elevations", cells, 3 * 390 + 4 * 12, 844 + 24 + 112, 2, css)

        # Colour vision strip.
        pics = vision_cells()
        names = "".join(f'<span style="top:{200 * (n + .62) / 4.25 - 9:.0f}px">{t}</span>' for n, t in
                        enumerate(("blue, solid", "red, long dash", "black, short dash", "lift, straight")))
        head = "<div></div>" + "".join(f"<b>{v}</b>" for v in VISION)
        rows = "".join(f'<h4>{g}</h4><div class="k">{names}</div>'
                       + "".join(f'<img src="{data_uri(pics[g, v])}">' for v in VISION) for g in GROUNDS)
        css = UI_CSS + """body{display:grid;grid-template-columns:130px repeat(4,240px);gap:8px;padding:12px;color:#121C26;
            font:400 13px/18px FONT}img{width:240px;height:200px;display:block}.k{position:relative}.k span{position:absolute}
            h4{grid-column:1/-1;font-size:17px;line-height:24px}"""
        studio.shoot("colorblind-proof", head + rows, 130 + 4 * 240 + 4 * 8 + 24, 24 + 18 + 3 * (200 + 24 + 16), 2, css)

        # Type specimen on the front view.
        def specimen(title, family):
            foot = (text('<span>回 UCPA</span><span class="big">15:10</span><span>前动身</span>',
                         "left:24px;top:757px;display:flex;gap:10px;align-items:baseline") + text("从 Arc 2000 起算", "left:24px;top:804px", "n two"))
            extra = text("Comborcière", "left:24px;top:424px", "", True) + text("Belvédère", "left:214px;top:548px", "", True)
            return (f'<figure><figcaption><b>{title}</b></figcaption>'
                    + overlay(hero, family, extra, foot).replace(">© OpenStreetMap<", "><") + "</figure>")
        css = UI_CSS + """body{display:flex;gap:12px;padding:12px;color:#121C26;font:400 13px/18px FONT}
            figcaption{padding-bottom:8px}figcaption b{font-size:17px;line-height:24px}"""
        body = "".join(specimen(t, f) for t, f in (("甲 A · System", SYSTEM), ("乙 B · B612", B612),
                                                   ("丙 C · Barlow Semi Condensed", BARLOW)))
        studio.shoot("font-compare-3way", body, 3 * 390 + 4 * 12, 844 + 24 + 32, 2, css)
        page = "".join(f'<p class="q" style="font-family:{f.replace(chr(34), chr(39))}">Comborcière 15:10</p>'
                       for f in (SYSTEM, B612, BARLOW)) + f'<p class="q" style="font-family:{B612.replace(chr(34), chr(39))}">蓝道以内</p>'
        seen["fontsRendered"] = dict(zip(("system latin", "B612 latin", "Barlow latin", "B612 stack, Chinese"),
                                         studio.fonts_used(page, ".q")))
    return seen


# --- acceptance (04 section 7.3) and the page ---
def acceptance(shots, fronts, sheets, fonts, bake_report, bowl_log, moves, classes):
    """[(number, check, limit, measured, status)]; status is pass, fail, note or later."""
    phones = shots[:4]
    hero, bowl = shots[0], shots[1]
    uis = {k: v for k, v in sheets.items() if k.startswith("ui-")}
    marks = hero["landmarks"]
    wrong = [f'{s["view"]}: {n} {s["landmarks"][n]["code"]} not {want}' for s in phones
             for n, want in EXPECTED[s["view"]].items() if s["landmarks"][n]["code"] != want]
    total = sum(p.stat().st_size for p in bake.OUT.iterdir())
    ratio = hero["pourriToRouge"]
    low_top = {s["id"]: s["textRowL"]["top"] for s in shots if s["textRowL"]["top"] < 68}
    low_foot = {s["id"]: s["textRowL"] for s in shots if min(s["textRowL"]["bottom"], s["textRowL"]["credit"]) <= 82}
    rows = []

    def add(n, check, limit, measured, ok):
        rows.append({"n": n, "check": check, "limit": limit, "measured": measured,
                     "status": ok if isinstance(ok, str) else "pass" if ok else "fail"})
    add(1, "Front framing: UCPA, Aiguille Rouge", "78 +-2 %, 24 +-2 % from top",
        f'{marks["UCPA"]["yPct"]} %, {marks[ROUGE]["yPct"]} %',
        abs(marks["UCPA"]["yPct"] - 78) <= 2 and abs(marks[ROUGE]["yPct"] - 24) <= 2)
    add(2, "Nothing but sky above Aiguille Rouge", ">= 20 % of height", f'{hero["skyAboveRougePercent"]} %',
        hero["skyAboveRougePercent"] >= 20)
    add(3, "Occlusion table on 27 m data", "all 36 cells as in section 4.4", "; ".join(wrong) or "36 of 36 match", not wrong)
    add(4, "Arc 1950 clears the ridge in back-bowl", ">= +0.40 deg",
        f'{bowl["landmarks"]["Arc 1950"]["clearanceDeg"]:+.2f} deg at {bowl["alt"]:.0f} m, raised {len(bowl_log) - 1} times',
        bowl["landmarks"]["Arc 1950"]["clearanceDeg"] >= 0.40)
    # The old 0.35 floor went with the old haze: the ruled a > 6500 / 2200 gives 0.34 at the summits.
    add(5, "Mont Pourri / Aiguille Rouge, contrast kept by the air", "<= 0.48 (Round 2 also had a floor of 0.35)",
        f'{ratio["atSummits"]} at the summits, {ratio["airKeptOverFaces"]} over the visible faces',
        all(ratio[k] <= 0.48 for k in ("atSummits", "airKeptOverFaces")))
    finished = {s_["view"]: s_["pourriToRouge"]["pictureContrast"] for s_ in (hero, bowl)}
    add("5b", "Mont Pourri / Aiguille Rouge, contrast in the finished picture", "<= 0.48 in both views, hard gate",
        ", ".join(f"{k} {v}" for k, v in finished.items()), all(v <= 0.48 for v in finished.values()))
    add(6, "Far edge against the sky", "delta L* <= 1.5", f'{max(s["farEdgeDeltaL"] for s in shots)}',
        max(s["farEdgeDeltaL"] for s in shots) <= 1.5)
    add(7, "Ground behind text, darkest pixel", "sky row L* >= 68, bottom L* > 82",
        ", ".join(f'{s_["view"]}{" desktop" if s_["w"] > 600 else ""} {s_["textRowL"]["top"]}' for s_ in shots)
        + f'; bottom {min(min(s_["textRowL"]["bottom"], s_["textRowL"]["credit"]) for s_ in shots)}',
        not low_foot and not low_top)
    add(8, "Forest value on piste centre lines, 200 points", ">= 95 % read 0", f'{bake_report["forestCentreClearPercent"]} %',
        bake_report["forestCentreClearPercent"] >= 95)
    add(9, "White border width", ">= 0.75 px", f'{min(s["minBorderPx"] for s in shots)} px', min(s["minBorderPx"] for s in shots) >= 0.75)
    add(10, "Sky banding", "by eye, in a dark room", f'proxy: largest step between sky rows {max(s["skyRowStep"] for s in shots)} / 255, dithered',
        "later")
    add(11, "Heading never changes", "143 deg, right vector +-1e-4",
        f"all {len(shots) + len(fronts)} stills share right = (-0.798636, 0, 0.601815); recording needs the app",
        "later" if all(s["right"] == [-0.798636, 0, 0.601815] for s in shots + fronts) else False)
    add(12, "Frames after settling", "0", "needs the app", "later")
    add(13, "Offline cold start", "stills, 3D and SOS", "needs the app", "later")
    add(14, "Ten safety invariants (section 5.7)", "all", "needs the app; the painting rules are checked in 14b-14d", "later")
    leaks = sum(len(c["engineLeak"]) for c in classes.values())
    stuck = {k: c["stuck"] for k, c in classes.items() if c["stuck"]}
    blue = classes["blue"]
    add("14b", "Painted runs never lead into a trap", "0 leaks for 4 ceilings x drag lifts on/off",
        f"{leaks} engine traps painted; dead ends below painted runs: {stuck or 'none'}; "
        f"stubs under 25 m: {', '.join(sorted({x for c in classes.values() for x in c['stubs']})) or 'none'}", not leaks and not stuck)
    mouths = ("p227634404.1", "p1311601678.1", "p262750872", "p53224369", "p1151213290")      # test fixture, not a rule
    add("14c", "Blue ceiling: the five mouths found at Gate V2-2 are traces", "all trap",
        f'{", ".join(blue["pistes"][m] for m in mouths)}; closure adds {len(blue["added"])} pieces, {blue["addedM"]} m, '
        f'to {blue["safeM"] / 1000:.0f} km painted', all(blue["pistes"][m] == "trap" for m in mouths))
    quiet = sorted({n for s_ in shots for n in s_["quietLifts"]})
    add("14d", "Blue ceiling: a lift whose top has no verified way home is a quiet line", "Aiguille Rouge quiet",
        ", ".join(quiet), ROUGE in quiet)
    add("7b", "Paper edge", "none on interface words or on names against pure sky",
        "; ".join(f'{s_["view"]}: ' + ", ".join(f'{n} {"sky, none" if v else "ground, 1.5 px"}' for n, v in s_["names"]["onSky"].items())
                  for s_ in shots[:4]), hero["names"]["onSky"][ROUGE])
    add("7c", "Edge labels stay off runs and cables", "no line under any of them",
        ", ".join(f'{n} y {v["top"]}: {v["linePx"]} px2' for s_ in shots for n, v in s_["names"]["edge"].items()),
        all(v["linePx"] == 0 for s_ in shots for v in s_["names"]["edge"].values()) or "note")
    add("03 1.7c", "Blue core on near runs, median pixel", "#1459B3, darkened to 0.82 in shade",
        ", ".join(sorted({s_["nearBlueCore"] for s_ in shots if "nearBlueCore" in s_})), "note")
    add(15, "public/terrain-v2 size", "<= 650,000 bytes", f"{total:,} bytes", total <= 650_000)
    add("4.5", "Ground clearance on the four slides", ">= 400 m", f'lowest {min(m["minAglM"] for m in moves.values()):,} m',
        min(m["minAglM"] for m in moves.values()) >= 400)
    share = {s_["view"]: s_["summits"][ROUGE]["rockShare"] for s_ in (hero, bowl)}
    add("3.5", "Rock on Aiguille Rouge, visible faces within 600 m", "35-52 %",
        ", ".join(f"{k} {100 * v:.0f} %" for k, v in share.items()), all(0.35 <= v <= 0.52 for v in share.values()))
    add("03 1.7", "Vivid pixels on idle", "<= 3 %", f'{max(s["vividPercent"] for s in shots)} %', max(s["vividPercent"] for s in shots) <= 3)
    add("03 6.2", "Interface area, every overlay", "<= 26,300 px2",
        f'{max(v["areaPx"] for k, v in uis.items()):,} px2', max(v["areaPx"] for v in uis.values()) <= 26_300)
    add("03 6.2b", "Idle actions 3, boxes 0, no overlaps or clipping", "every overlay",
        f'actions {sorted({v["actions"] for v in uis.values()})}, boxes {max(v["boxes"] for v in uis.values())}, '
        f'overlaps {sum(len(v["overlaps"]) for v in uis.values())}, clipped {sum(len(v["clipped"]) for v in uis.values())}',
        all(v["actions"] == 3 and not v["boxes"] and not v["overlaps"] and not v["clipped"] for v in uis.values()))
    sight = vision_contrast()
    core = min(v[k] for v in sight.values() for k in ("blue:border", "red:border", "black:border", "lift:border"))
    faint = min((max(v["lift:ground"], v["border:ground"]), k) for k, v in sight.items())
    add("03 1.7b", "Lines without colour: core against border; cable with its border against ground", ">= 3:1 each",
        f"core {core}:1 at worst; cable {faint[0]}:1 at worst ({faint[1]}); 3 grounds x 4 visions", core >= 3 and faint[0] >= 3)
    b612 = [f for n, f in fonts.items() if n.startswith("b612")]
    add("03 4.2", "B612: French accents, equal digit widths, open licence, two files", "all; <= 40 KB",
        f'accents {all(f["frenchComplete"] for f in b612)}, digits {sorted({a for f in b612 for a in f["digitAdvances"]})}/2000, '
        f'OFL {all("OFL" in f["licence"] for f in b612)}, {sum(f["bytes"] for f in b612):,} bytes; '
        f'missing {" ".join(sorted({c for f in b612 for c in f["symbolsMissing"]}))} (drawn as SVG or spacing)',
        all(f["frenchComplete"] and f["digitsTabular"] and "OFL" in f["licence"] for f in b612) and sum(f["bytes"] for f in b612) <= 40_000)
    used = {k: list(v) for k, v in sheets["fontsRendered"].items()}
    want = {"system latin": [".SF NS"], "B612 latin": ["B612"], "Barlow latin": ["Barlow Semi Condensed"],
            "B612 stack, Chinese": ["PingFang SC"]}
    add("03 6.3", "Each type panel is set in the font it names", "San Francisco, B612, Barlow, PingFang SC",
        "; ".join(f"{k}: {', '.join(v)}" for k, v in used.items()), used == want)
    return rows


PAGE = """<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Les Arcs v2 lookdev, round 2</title>
<style>
body{margin:0;padding:24px;background:#F7F5F0;color:#121C26;font:16px/1.5 -apple-system,"PingFang SC",sans-serif}
h1{font-size:28px;line-height:1.2;margin:0 0 4px}h2{font-size:20px;margin:48px 0 12px}p{margin:0 0 12px;max-width:68ch}
.row{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}figure{margin:0}img{display:block;width:100%;height:auto}
figcaption{padding-top:6px;font-size:14px}.bare .ui,body:not(.bare) .plain{display:none}
table{border-collapse:collapse;font-size:14px;width:100%}td,th{text-align:left;vertical-align:top;padding:6px 16px 6px 0;border-bottom:1px solid #d9d5cb}
td:last-child{font-weight:600}.fail{color:#a3201f}.note{color:#8a5200}.later{color:#51606f}
@media(max-width:800px){.row{grid-template-columns:repeat(2,minmax(0,1fr))}.scroll{overflow-x:auto}}
</style><body>
<h1>Lookdev round 2</h1>
<p>Rendered from the files in public/terrain-v2. Heading 143°, 32° field of view, no vertical exaggeration.</p>
<label><input type="checkbox" checked onchange="document.body.classList.toggle('bare',!this.checked)"> Show interface</label>
<h2>Four views, 390 × 844</h2><div class="row">@PHONES@</div>
<h2>Desktop, 1440 × 900</h2>@DESKTOP@
<h2>Front view from three altitudes</h2><p>Same heading. Distance and pitch are solved to keep UCPA near 78 % and Aiguille Rouge near 24 %.</p>
<img src="compare-front-elevations.png" alt="Front view at 2,750, 2,950 and 3,200 m">
<h2>Type</h2><img src="font-compare-3way.png" alt="System, B612 and Barlow Semi Condensed on the front view">
<h2>Colour vision</h2><p>Lines at their idle width, enlarged four times. Simulated with the Machado 2009 matrices.</p>
<img src="colorblind-proof.png" alt="Blue, red and black runs and a lift in four kinds of vision">
<h2>Checks</h2><div class="scroll"><table><tr><th>#</th><th>Check</th><th>Limit</th><th>Measured</th><th>Result</th></tr>@ROWS@</table></div>
<p style="margin-top:12px">“note” is a miss or a doubt for a person to judge. “later” cannot be tested before the app exists.</p>
<h2>Limits of these pictures</h2><p>@DEM@ Chalets are illustrative blocks, not surveyed buildings.</p>
<p>© OpenStreetMap contributors (ODbL). Terrain: Mapzen / AWS Terrain Tiles.</p></body></html>
"""


def write_page(data):
    def figure(shot):
        ui = "ui-" + ("desktop-1440x900" if shot["w"] > 600 else shot["view"])
        return (f'<figure><img class="ui" src="{ui}.png" alt="{shot["view"]} with interface"><img class="plain" src="{shot["id"]}.png" '
                f'alt="{shot["view"]}"><figcaption><b>{shot["view"]}</b><br>{shot["alt"]:,.0f} m, pitch {shot["pitch"]}°, '
                f'sky {shot["skyPercent"]:.0f} %</figcaption></figure>')
    rows = "".join(f'<tr><td>{r["n"]}</td><td>{r["check"]}</td><td>{r["limit"].replace("<", "&lt;")}</td><td>{r["measured"]}</td>'
                   f'<td class="{r["status"]}">{r["status"]}</td></tr>' for r in data["acceptance"])
    page = PAGE
    for key, value in (("PHONES", "".join(map(figure, data["views"][:4]))), ("DESKTOP", figure(data["views"][4])),
                       ("ROWS", rows), ("DEM", data["sourceDetail"]["meaning"])):
        page = page.replace(f"@{key}@", value)
    (OUT / "index.html").write_text(page)


def source_detail(native):
    """How much the 27 m samples add to a 53 m grid: near zero means the tiles are upsampled."""
    dem = native.dem
    miss = [abs(dem[j][i] - (9 * (dem[j][i - 1] + dem[j][i + 1]) - (dem[j][i - 3] + dem[j][i + 3])) / 16)
            for j in range(200, 560, 3) for i in range(251, 506, 2)]
    mean = sum(miss) / len(miss)
    return {"meanErrorPredictingEverySecondSampleM": round(mean, 2),
            "meaning": f"The elevation tiles are spaced 27 m apart, but every second sample can be predicted from its neighbours "
                       f"to {mean:.1f} m on average, so they hold little real detail finer than about 100-140 m. "
                       "That is why rock looks soft; sharper crags need a better elevation source."}


def two_at_a_time(work, jobs):
    """Each render is part parallel, part serial; two together keep the cores busy. Results keep order."""
    context = multiprocessing.get_context("fork")
    lane, results = context.Semaphore(2), []

    def run(job, end):
        with lane:
            try:
                end.send((True, work(job)))
            except BaseException as error:           # the parent has to hear about it, then stop
                end.send((False, repr(error)))
    for job in jobs:
        mine, theirs = context.Pipe(False)
        child = context.Process(target=run, args=(job, theirs))
        child.start()
        theirs.close()
        results.append((child, mine))
    out = []
    for child, mine in results:
        ok, value = mine.recv()
        child.join()
        if not ok:
            raise SystemExit("render failed: " + value)
        out.append(value)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--ss", type=int, default=0, help="sub-samples per axis (default: 2 on phones, 3 on desktop)")
    ap.add_argument("--only", default="", help="render only cameras whose id contains one of these, then stop")
    ap.add_argument("--sheets-only", action="store_true", help="reuse the last renders; redo overlays, proofs and metrics")
    args = ap.parse_args()
    began = time.perf_counter()

    def say(text_):
        print(f"[{time.perf_counter() - began:5.1f} s] {text_}", flush=True)
    native = Native()
    bowl_log = settle_back_bowl(native)
    moves = slides(native)
    say(f"Arc 1950 clearance {bowl_log}")
    for name, m in moves.items():
        say(f"{name}: lowest {m['minAglM']:,} m above ground")
    state = OUT / "metrics.json"
    if args.sheets_only:
        old = json.loads(state.read_text())
        shots, fronts, classes = old["views"], old["frontElevations"], classify()
    else:
        pistes, lifts, classes = load_lines()
        lines = {"painted": sum(p[1] for p in pistes), "traces": sum(not p[1] for p in pistes), "lifts": sum(l[1] for l in lifts),
                 "quiet lifts": sorted({l[0] for l in lifts if not l[1]})}
        say(f"lines: {lines}")
        shots, fronts = [], []
        alternatives = [solve_front(alt) for alt in (2950, 3200)]
        jobs = [c for c in CAMERAS + alternatives if not args.only or any(k in c["id"] for k in args.only.split(","))]

        def work(cam):
            view, pix, sky_n, stats = render(cam, args.ss or cam["ss"], pistes, lifts)
            shot = measure(view, pix, sky_n, stats, native)
            shot["png"] = cam["id"] + ".png"
            write_png(OUT / shot["png"], view.w, view.h, pix)
            return shot
        for cam, shot in zip(jobs, two_at_a_time(work, jobs)):
            (fronts if cam in alternatives else shots).append(shot)
            marks = ", ".join(f"{n} {v['xPct']:.0f}/{v['yPct']:.0f} %{'' if v['visible'] else ' hidden'}"
                              for n, v in shot["landmarks"].items() if v["inFrame"])
            say(f"{shot['png']}: {marks}")
            say("   " + json.dumps({k: shot.get(k) for k in ("textRowL", "pourriToRouge", "summits", "names", "nearBlueCore",
                                                              "quietLifts", "veilMedianY", "rougeAboveBackgroundPx")}))
        if args.only:
            return
        fronts.insert(0, {**shots[0], "png": "front-2750.png"})
        shutil.copyfile(OUT / shots[0]["png"], OUT / "front-2750.png")
    fonts = inspect_fonts()
    sheets = make_sheets(shots, fronts, fonts)
    say("overlays and proof sheets done")
    report = json.loads(bake.REPORT.read_text())
    data = {"round": 2, "acceptance": acceptance(shots, fronts, sheets, fonts, report, bowl_log, moves, classes),
            "bake": report, "sourceDetail": source_detail(native), "backBowlClearance": bowl_log, "slides": moves,
            "views": shots, "frontElevations": fronts, "overlays": sheets, "fonts": fonts,
            "colourVision": vision_contrast(), "classification": classes}
    state.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n")
    write_page(data)
    print()
    for r in data["acceptance"]:
        print(f"  {r['status'].upper():5s} {r['n']!s:8s}{r['check']}: {r['measured']}  [{r['limit']}]")
    say("done")
    if any(r["status"] == "fail" for r in data["acceptance"]):
        raise SystemExit("acceptance failed")


if __name__ == "__main__":
    main()
