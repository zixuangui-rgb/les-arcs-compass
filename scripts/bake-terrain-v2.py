#!/usr/bin/env python3
"""Bake the v2 offline 3D terrain maps. Pure standard library.

Inputs   data/raw-cache/terrarium/      9 z=12 Terrarium tiles (~26.7 m/px)
         data/raw-cache/terrarium-z10/  9 z=10 Terrarium tiles (~107 m/px)
         data/raw-cache/les-arcs-forests.json   OSM forest and residential areas
         src/data/les-arcs-display.json         OSM pistes and surveyed peaks
         src/data/les-arcs-graph.json           the 9 hubs (read only)
Outputs  public/terrain-v2/  terrain-meta.json, core-height-512.png, core-normal-768.png,
         core-maps-512.png, outer-{height,shade}-256.png     (<= 650,000 bytes together)

World frame: metric ENU tangent plane on WGS84 at (45.570, 6.815).
x = East, y = elevation above sea level, z = South. No vertical exaggeration.
Texel (i, j) is sampled at its centre: x = minX + (i + 0.5) / N * (maxX - minX).

Usage: python3 scripts/bake-terrain-v2.py
"""
import json
import math
import multiprocessing as mp
import os
import struct
import time
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data/raw-cache"
OUT = ROOT / "public/terrain-v2"
DISPLAY = ROOT / "src/data/les-arcs-display.json"
GRAPH = ROOT / "src/data/les-arcs-graph.json"
REPORT = ROOT / "docs/v2/lookdev/bake-report.json"      # read by render-lookdev-v2.py
MAX_TOTAL_BYTES = 650_000

# --- WGS84 tangent plane ---
LAT0, LON0 = 45.570, 6.815
A, E2 = 6378137.0, 0.00669437999014
MERC_R = 6378137.0
_S0, _C0 = math.sin(math.radians(LAT0)), math.cos(math.radians(LAT0))
_N0 = A / math.sqrt(1 - E2 * _S0 * _S0)

TILE = 256
CORE_ZOOM, CORE_TX, CORE_TY = 12, 2124, 1463
OUTER_ZOOM, OUTER_TX, OUTER_TY = 10, 530, 365
SRC = 768                     # both tile sets are 3 x 3
CORE_N, OUTER_N = 512, 256
CORE_NORM_N = 768             # one texel per native 26.7 m DEM sample
CORE_ENC, OUTER_ENC = (600.0, 4000.0), (0.0, 5000.0)   # outer holds Mont Blanc
# Size budget: the low bits of a 27 m DEM are noise and do not compress, so stored values
# are rounded to multiples of these steps (the decode formula is unchanged). Each entry is
# (seen, hazed, unseen). "seen" is the specified quality. "hazed" lies more than 3 km behind
# Aiguille Rouge, where under 22 % of the ground colour is left. "unseen" is ground that no
# locked 143 degree camera, nor any slide between two of them, can have in frame; there the
# shading maps and the outer ring keep only block means. Core elevation stays real everywhere.
CORE_STEP, OUTER_STEP = (16, 32, 64), (64, 64, 256)     # 16-bit codes: 0.83 m and 4.9 m where seen
NORMAL_STEP = (2, 5, 24)
SHADOW_STEP, SKY_STEP, FOREST_STEP = (6, 17, 51), (8, 12, 32), (6, 15, 51)
SHADE_STEP = (6, 6, 32)
HAZE_FROM_M = 9600.0          # metres beyond UCPA along the view axis
SEAM_M = 900.0                # core eases into the outer heightfield at its rim

# The OSM snapshot in display.json says 3227; the brief and the resort say 3226.
PEAK_ELE_OVERRIDE = {"Aiguille Rouge": 3226}

FOREST_SUB = 6                # mask supersampling: 3072 x 3072, ~6.7 m
# Full forest up to 2020 m, then a slow fade. OSM's own forest edge thins out between
# 2000 and 2150 m; a hard cut at 2020 m replaced it with a ruler-straight contour.
FOREST_FADE = (2020.0, 2200.0)
FOREST_CLIMB = (650.0, 60.0)    # the fade climbs open ribs, drops in gullies (m per sky, max m)
FOREST_STEEP = (0.90, 1.35)     # slope (rise/run) over which trees give way to rock
PISTE_WIDTH = {"natur": 32.0, "unknown": 32.0}
PISTE_WIDTH_DEFAULT = 45.0
HUB_RADIUS_M = 55.0
HOMES_WASH, HUB_LEVEL = 1, 5   # stored as fifths: residential land is a faint wash; hub footprints are full
UCPA_DOOR = (45.59812, 6.79917)      # front door, verified; the routing hub stays at (45.5981, 6.7990)

# --- the four locked cameras (docs/v2/04 section 4.2), shared with render-lookdev-v2.py ---
HEADING = 143.0
FWD = (math.sin(math.radians(HEADING)), -math.cos(math.radians(HEADING)))    # (x, z), into the picture
RIGHT = (-FWD[1], FWD[0])
VFOV = 32.0
RIG = {"front-core": (-3787.0, 0.0, 2750.0, 5.81), "back-bowl": (500.0, 0.0, 3230.0, 10.6),
       "front-1800": (-2200.0, 2750.0, 2600.0, 5.0), "front-peisey": (-1450.0, 5200.0, 2450.0, 5.0)}
SLIDES = (("front-core", "back-bowl"), ("front-core", "front-1800"), ("back-bowl", "front-1800"),
          ("front-1800", "front-peisey"))
# Median ground height under the middle of the bottom veil, metres (measured by render-lookdev-v2.py).
VEIL_Y = {"front-core": 1616.0, "back-bowl": 2388.0, "front-1800": 1647.0, "front-peisey": 1461.0}
HALF_VIEW_DEG = 36.0          # covers a 21:9 window (33.8 degrees either side)

SUN_AZ, SUN_EL = 216.0, 25.0
PENUMBRA_EL = (23.5, 25.0, 26.5)

# Lighting is written once here, exported in terrain-meta.json, and used by the outer bake
# and the Python lookdev. It is docs/v2/04 section 3.3 verbatim: palette from docs/v2/03
# section 1.4, mixed in linear light, sRGB-encoded once at the end, no tone mapping.
LOOK = {
    "space": "mix in linear light, encode to sRGB last, no tone mapping",
    "sunAzimuthDeg": SUN_AZ, "sunElevationDeg": SUN_EL,
    "relief": 1.0,
    "palette": {
        "skyZenith": "#6E95C2", "skyHorizon": "#DCE7F2", "mistWarm": "#EFEAE0",
        "snowSun": "#FBF5E8", "snowGraze": "#EFE2D0", "snowShadeSky": "#9FB4D6", "snowShadeDeep": "#6F86B8",
        "rockSun": "#B8A38A", "rockShade": "#5A647B", "spruceSun": "#465F54", "spruceShade": "#2F453E",
        "ochre": "#C86D3B",
    },
    "direct": [0.04, 0.56], "directShoulder": 0.6,      # t = (N.L - 0.04) / 0.56; t * (1.6 - 0.6 t)
    "sky": [0.45, 0.52], "skyOnLit": 0.16,              # q = (AO - 0.45) / 0.52
    "graze": [0.15, 0.55],
    # Rock and forest are iso-contours, not ramps: crisp(v, mid, w) = smoothstep(mid - w, mid + w, v),
    # w = max(crispPx * fwidth(v), floor). Rock is cut on n.y - rockSky * (q - 0.55), so ribs that see
    # the sky bare themselves and couloirs keep their snow.
    "rockSlopeDeg": [38.0, 46.0], "rockSlopeHighDeg": [31.5, 35.5], "rockRelaxEle": [2500.0, 2950.0],
    "rockSky": 0.038, "rockSkyMid": 0.55, "rockEle": [1500.0, 2100.0],
    # Where the contour sits inside each band, 0 = first rock, 1 = all rock. High up it is the steep end:
    # the middle of the band made 55 % of Aiguille Rouge rock. Rock has two flat tones, split at rockTone.
    "rockIso": [0.5, 1.0], "rockTone": 0.70, "toneFloor": 0.02,
    "forestMid": 0.60, "forestMax": 0.94, "villageMax": 0.18,
    "crispPx": 0.75, "rockFloor": 0.004, "forestFloor": 0.02,
    # T = exp(-d / global) * exp(-e^2 / ((e + knee) * scale)), e = max(a - startA, 0)
    "haze": {"startA": 6500.0, "knee": 400.0, "scale": 2200.0, "global": 45000.0},
    # Terrain only, behind startA: air into the text row. Never touches the sky or the interface.
    "topAir": {"startA": 6500.0, "fullA": 6900.0, "max": 0.76, "fullS": 0.098, "endS": 0.145},
    # Bottom veil: the onset drifts +-drift with ground height around rig.veilY; the full line does not.
    "veil": {"top": 0.850, "full": 0.905, "max": 0.94, "drift": 0.02, "driftM": 50.0},
}


def to_linear(v):
    """One 0..1 sRGB channel -> linear light."""
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def to_srgb(v):
    """One linear channel -> 0..1 sRGB, clamped."""
    v = 0.0 if v < 0 else 1.0 if v > 1 else v
    return 12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055


def hex_linear(code):
    return tuple(to_linear(int(code[k:k + 2], 16) / 255) for k in (1, 3, 5))


# --- PNG ---
def read_png(path):
    """8-bit non-interlaced RGB/RGBA PNG -> (width, height, channels, bytes)."""
    data = Path(path).read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"{path}: not a PNG")
    pos, idat, head = 8, [], None
    while pos < len(data):
        size, kind = struct.unpack_from(">I4s", data, pos)
        body = data[pos + 8:pos + 8 + size]
        if zlib.crc32(kind + body) != struct.unpack_from(">I", data, pos + 8 + size)[0]:
            raise ValueError(f"{path}: bad CRC in {kind!r}")
        if kind == b"IHDR":
            head = struct.unpack(">IIBBBBB", body)
        elif kind == b"IDAT":
            idat.append(body)
        pos += 12 + size
    w, h, depth, ctype, _, _, interlace = head
    if depth != 8 or ctype not in (2, 6) or interlace:
        raise ValueError(f"{path}: unsupported PNG header {head}")
    bpp = 3 if ctype == 2 else 4
    stride, raw = w * bpp, zlib.decompress(b"".join(idat))
    if len(raw) != (stride + 1) * h:
        raise ValueError(f"{path}: unexpected pixel data length")
    out, prev = bytearray(), bytearray(stride)
    for y in range(h):
        start = y * (stride + 1)
        mode, cur = raw[start], bytearray(raw[start + 1:start + 1 + stride])
        if mode == 1:
            for i in range(bpp, stride):
                cur[i] = (cur[i] + cur[i - bpp]) & 255
        elif mode == 2:
            cur = bytearray([(a + b) & 255 for a, b in zip(cur, prev)])
        elif mode == 3:
            for i in range(stride):
                left = cur[i - bpp] if i >= bpp else 0
                cur[i] = (cur[i] + ((left + prev[i]) >> 1)) & 255
        elif mode == 4:
            for i in range(stride):
                a = cur[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                cur[i] = (cur[i] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        elif mode:
            raise ValueError(f"{path}: invalid filter {mode}")
        out += cur
        prev = cur
    return w, h, bpp, out


def _paeth(a, b, c):
    pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
    return a if pa <= pb and pa <= pc else b if pb <= pc else c


def filter_png(w, h, bpp, pix, mode):
    """Apply one PNG filter (0 none, 1 sub, 2 up, 4 Paeth) to the whole image."""
    stride, out = w * bpp, []
    prev = bytes(stride)
    for y in range(h):
        cur = bytes(pix[y * stride:(y + 1) * stride])
        left = bytes(bpp) + cur[:-bpp]
        if mode == 0:
            row = cur
        elif mode == 1:
            row = bytes([(x - a) & 255 for x, a in zip(cur, left)])
        elif mode == 2:
            row = bytes([(x - b) & 255 for x, b in zip(cur, prev)])
        else:
            row = bytes([(x - _paeth(a, b, c)) & 255
                         for x, a, b, c in zip(cur, left, prev, bytes(bpp) + prev[:-bpp])])
        out.append(bytes([mode]) + row)
        prev = cur
    return b"".join(out)


def encode_pngs(images, modes=(4, 1, 2), level=9,
                strategies=((zlib.Z_FILTERED, 9), (zlib.Z_FILTERED, 7), (zlib.Z_DEFAULT_STRATEGY, 8))):
    """Encode (w, h, bpp, pixels) images; every filter/strategy pair runs in parallel
    and the smallest stream wins."""
    jobs = [(k, mode) for k in range(len(images)) for mode in modes]

    def run(job):
        data, best = filter_png(*images[job[0]], job[1]), None
        for strategy, memory in strategies:
            z = zlib.compressobj(level, zlib.DEFLATED, 15, memory, strategy)
            packed = z.compress(data) + z.flush()
            best = packed if best is None or len(packed) < len(best) else best
        return best
    streams = pmap(run, jobs)

    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))

    out = []
    for k, (w, h, bpp, _) in enumerate(images):
        idat = min((s for (n, _), s in zip(jobs, streams) if n == k), key=len)
        header = struct.pack(">IIBBBBB", w, h, 8, 2 if bpp == 3 else 6, 0, 0, 0)
        out.append(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", idat)
                   + chunk(b"IEND", b""))
    return out


# --- projection ---
def to_world(lat, lon):
    """WGS84 degrees -> (x East, z South) metres on the tangent plane."""
    la, dl = math.radians(lat), math.radians(lon - LON0)
    s, c = math.sin(la), math.cos(la)
    n = A / math.sqrt(1 - E2 * s * s)
    north = (_S0 * (_N0 * _C0 - n * c * math.cos(dl))
             + _C0 * (1 - E2) * (n * s - _N0 * _S0))
    return n * c * math.sin(dl), -north


def to_geo(x, z):
    """Inverse of to_world by fixed-point iteration (converges to < 1 mm)."""
    m0 = A * (1 - E2) / (1 - E2 * _S0 * _S0) ** 1.5
    lat, lon = LAT0, LON0
    for _ in range(7):
        ex, ez = to_world(lat, lon)
        lat += math.degrees((ez - z) / m0)
        lon += math.degrees((x - ex) / (_N0 * math.cos(math.radians(lat))))
    return lat, lon


def geo_to_px(lat, lon, zoom, tx, ty):
    """Degrees -> fractional sample index (col, row) in a 768 px tile mosaic."""
    world = TILE << zoom
    col = (lon / 360 + 0.5) * world - tx * TILE - 0.5
    row = (0.5 - math.asinh(math.tan(math.radians(lat))) / (2 * math.pi)) * world - ty * TILE - 0.5
    return col, row


def px_to_geo(col, row, zoom, tx, ty):
    world = TILE << zoom
    lon = ((col + 0.5 + tx * TILE) / world - 0.5) * 360
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (row + 0.5 + ty * TILE) / world))))
    return lat, lon


def display_to_geo(display):
    b, w, h = display["bounds"], display["width"], display["height"]

    def convert(px, py):
        mx = b["minMercX"] + px / w * (b["maxMercX"] - b["minMercX"])
        my = b["maxMercY"] - py / h * (b["maxMercY"] - b["minMercY"])
        return math.degrees(math.atan(math.sinh(my / MERC_R))), math.degrees(mx / MERC_R)
    return convert


def inscribed_bounds(zoom, tx, ty, inset=2.0):
    """Largest axis-aligned world rectangle that keeps `inset` px inside the tiles."""
    lo, hi = inset, SRC - 1 - inset
    steps = [lo + (hi - lo) * k / 64 for k in range(65)]

    def edge(points):
        return [to_world(*px_to_geo(c, r, zoom, tx, ty)) for c, r in points]
    return (max(p[0] for p in edge([(lo, s) for s in steps])),
            min(p[0] for p in edge([(hi, s) for s in steps])),
            max(p[1] for p in edge([(s, lo) for s in steps])),
            min(p[1] for p in edge([(s, hi) for s in steps])))


def lattice_rows(func, us, vs, cells=32):
    """Evaluate a smooth 2-vector map on us x vs by bilinear interpolation of a
    33 x 33 lattice. Sub-0.2 m error for the projections used here."""
    u0, u1, v0, v1 = us[0], us[-1], vs[0], vs[-1]
    grid = [[func(u0 + (u1 - u0) * i / cells, v0 + (v1 - v0) * j / cells)
             for i in range(cells + 1)] for j in range(cells + 1)]
    place = []
    for u in us:
        t = (u - u0) / (u1 - u0) * cells
        k = min(int(t), cells - 1)
        place.append((k, t - k))
    for v in vs:
        t = (v - v0) / (v1 - v0) * cells
        k = min(int(t), cells - 1)
        f = t - k
        line = [(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)
                for a, b in zip(grid[k], grid[k + 1])]
        yield [(line[i][0] + (line[i + 1][0] - line[i][0]) * g,
                line[i][1] + (line[i + 1][1] - line[i][1]) * g) for i, g in place]


def centres(lo, hi, n):
    return [lo + (i + 0.5) / n * (hi - lo) for i in range(n)]


def sample(grid, col, row):
    """Clamped bilinear sample of a list of rows."""
    h, w = len(grid), len(grid[0])
    col, row = min(max(col, 0.0), w - 1.001), min(max(row, 0.0), h - 1.001)
    c, r = int(col), int(row)
    f, g = col - c, row - r
    a, b = grid[r], grid[r + 1]
    top = a[c] + (a[c + 1] - a[c]) * f
    return top + (b[c] + (b[c + 1] - b[c]) * f - top) * g


def smoothstep(lo, hi, v):
    t = (v - lo) / (hi - lo)
    t = 0.0 if t < 0 else 1.0 if t > 1 else t
    return t * t * (3 - 2 * t)


# --- lighting (shared with scripts/render-lookdev-v2.py) ---
def sun_vector(az=SUN_AZ, el=SUN_EL):
    a, e = math.radians(az), math.radians(el)
    return math.sin(a) * math.cos(e), math.sin(e), -math.cos(a) * math.cos(e)


def make_shader(look):
    """Return shade(nx, ny, nz, shadow, sky, forest, village, ele, ...) -> linear (r, g, b).

    docs/v2/04 section 3.3: a warm direct term and a blue sky term that always sum to one,
    so nothing burns out and no shade turns grey. shade.light gives (direct, q, N.L)."""
    lx, ly, lz = sun_vector(look["sunAzimuthDeg"], look["sunElevationDeg"])
    ink = {k: hex_linear(v) for k, v in look["palette"].items()}
    d0, d1 = look["direct"]
    bend = look["directShoulder"]
    a0, a1 = look["sky"]
    on_lit = look["skyOnLit"]
    g0, g1 = look["graze"]
    low_mid, high_mid = (math.cos(math.radians(a)) * (1 - t) + math.cos(math.radians(b)) * t
                         for (a, b), t in zip((look["rockSlopeDeg"], look["rockSlopeHighDeg"]), look["rockIso"]))
    ridge, ridge_mid = look["rockSky"], look["rockSkyMid"]
    tone_mid, tone_floor = look["rockTone"], look["toneFloor"]
    e0, e1 = look["rockEle"]
    r0, r1 = look["rockRelaxEle"]
    tree_mid, tree_floor, rock_floor = look["forestMid"], look["forestFloor"], look["rockFloor"]
    fmax, vmax = look["forestMax"], look["villageMax"]
    sun, graze = ink["snowSun"], ink["snowGraze"]
    blue, deep = ink["snowShadeSky"], ink["snowShadeDeep"]
    rock_sun, rock_shade = ink["rockSun"], ink["rockShade"]
    tree_sun, tree_shade, ochre = ink["spruceSun"], ink["spruceShade"], ink["ochre"]

    def light(nx, ny, nz, shadow, sky):
        ndl = nx * lx + ny * ly + nz * lz
        t = (ndl - d0) / d1
        t = 0.0 if t < 0 else 1.0 if t > 1 else t
        q = (sky - a0) / a1
        q = 0.0 if q < 0 else 1.0 if q > 1 else q
        return t * (1 + bend - bend * t) * shadow * (1 - on_lit * (1 - q)), q, ndl

    def rock_level(ny, q, ele):
        """Signed distance of the slope from the rock contour; rock where positive."""
        mid = low_mid + (high_mid - low_mid) * smoothstep(r0, r1, ele) - 0.25 * (1 - smoothstep(e0, e1, ele))
        return mid - (ny - ridge * (q - ridge_mid))

    def rock_mask(ny, q, ele, wide=0.0):
        w = max(wide, rock_floor)
        return smoothstep(-w, w, rock_level(ny, q, ele))

    def shade(nx, ny, nz, shadow, sky, forest, village, ele, rock_wide=0.0, tree_wide=0.0, tone_wide=0.0):
        """The *_wide values are crispPx * fwidth() of the three contours, 0 = as sharp as allowed."""
        lit, q, ndl = light(nx, ny, nz, shadow, sky)
        dark, w = 1 - lit, smoothstep(g0, g1, ndl)
        snow = [(g + (s - g) * w) * lit + (d + (b - d) * q) * dark
                for g, s, d, b in zip(graze, sun, deep, blue)]
        c = snow
        rock = rock_mask(ny, q, ele, rock_wide)
        if rock:
            w = max(tone_wide, tone_floor)
            face = smoothstep(tone_mid - w, tone_mid + w, lit)         # two flat tones with a clean break
            face, k = 0.08 * lit + 0.92 * face, 0.78 + 0.22 * q
            c = [v + (a * face + b * k * (1 - face) - v) * rock for v, a, b in zip(c, rock_sun, rock_shade)]
        w = max(tree_wide, tree_floor)
        tree = smoothstep(tree_mid - w, tree_mid + w, forest) * fmax
        if tree:
            k = (0.85 + 0.15 * q) * dark
            c = [v + (a * lit + b * k - v) * tree for v, a, b in zip(c, tree_sun, tree_shade)]
        if village > 0.01:
            m, k = village * vmax, 0.55 + 0.45 * lit
            c = [v + (o * k + 0.22 * s - v) * m for v, o, s in zip(c, ochre, snow)]
        return c
    shade.light, shade.rock_mask, shade.rock_level, shade.ink = light, rock_mask, rock_level, ink
    return shade


# --- parallel map over forked workers (inputs are inherited, not pickled) ---
_JOB = None


def _run(arg):
    return _JOB(arg)


def pmap(func, args):
    global _JOB
    args = list(args)
    if "fork" not in mp.get_all_start_methods():
        return [func(a) for a in args]
    _JOB = func
    with mp.get_context("fork").Pool(min(len(args), os.cpu_count() or 1)) as pool:
        return pool.map(_run, args, chunksize=1)


def chunks(n, parts=20):
    return [(n * k // parts, n * (k + 1) // parts) for k in range(parts)]


# --- heightfield ---
def load_tiles():
    jobs = [(RAW / "terrarium", CORE_ZOOM, CORE_TX + i, CORE_TY + j) for j in range(3) for i in range(3)]
    jobs += [(RAW / "terrarium-z10", OUTER_ZOOM, OUTER_TX + i, OUTER_TY + j) for j in range(3) for i in range(3)]

    def decode(job):
        folder, zoom, tx, ty = job
        w, h, bpp, px = read_png(folder / f"{zoom}_{tx}_{ty}.png")
        if (w, h, bpp) != (TILE, TILE, 3):
            raise ValueError(f"unexpected tile format {w}x{h}x{bpp}")
        flat = [r * 256 + g + b / 256 - 32768 for r, g, b in zip(px[0::3], px[1::3], px[2::3])]
        return [flat[y * TILE:(y + 1) * TILE] for y in range(TILE)]

    tiles = pmap(decode, jobs)

    def mosaic(nine):
        return [nine[j * 3][y] + nine[j * 3 + 1][y] + nine[j * 3 + 2][y]
                for j in range(3) for y in range(TILE)]
    return mosaic(tiles[:9]), mosaic(tiles[9:])


def wendland(r):
    """Wendland C2 kernel, compact support on [0, 1]."""
    return (1 - r) ** 4 * (4 * r + 1) if r < 1 else 0.0


def restore_peaks(dem, peaks, metres):
    """Lift each summit to its surveyed height without overshooting it.

    lift = deficit * wendland(d / R) * S(u^3), u = (survey - h) / deficit.
    S is the identity up to 1 and saturates smoothly (tanh) at 1.25. At the summit
    u = 1, so the lift equals the deficit. Every factor is C2, and because u^3 <= u
    for u <= 1 no neighbouring sample is raised above the survey."""
    log = []
    for p in sorted(peaks, key=lambda q: -q["ele"]):
        col, row = p["core_px"]
        before = sample(dem, col, row)
        deficit = p["ele"] - before
        entry = {"name": p["name"], "raw": before, "deficit": deficit, "radius": 0.0}
        if deficit > 0.5:
            radius = min(max(6 * deficit, 200.0), 480.0)
            entry["radius"] = radius
            reach = int(radius / metres) + 2
            for j in range(max(int(row) - reach, 0), min(int(row) + reach + 1, SRC)):
                line = dem[j]
                for i in range(max(int(col) - reach, 0), min(int(col) + reach + 1, SRC)):
                    k = wendland(math.hypot(i - col, j - row) * metres / radius)
                    u = (p["ele"] - line[i]) / deficit
                    if k and u > 0:
                        s = u ** 3
                        if s > 1:
                            s = 1 + 0.25 * math.tanh((s - 1) / 0.25)
                        line[i] += deficit * k * s
        log.append(entry)
    return log


def anchor_peaks(height, peaks, bounds, radius=130.0):
    """Small additive C2 correction so that a *bilinear* read of the 512 map returns
    the surveyed height at each summit (resampling to 40 m clips them again)."""
    x0, x1, z0, z1 = bounds
    dx, dz = (x1 - x0) / CORE_N, (z1 - z0) / CORE_N
    worst = 0.0
    for _ in range(12):
        worst = 0.0
        for p in peaks:
            col, row = (p["x"] - x0) / dx - 0.5, (p["z"] - z0) / dz - 0.5
            miss = p["ele"] - sample(height, col, row)
            if not p["restore"]:
                continue
            worst = max(worst, abs(miss))
            weights = {}
            for j in range(int(row) - 3, int(row) + 5):
                for i in range(int(col) - 3, int(col) + 5):
                    k = wendland(math.hypot((i - col) * dx, (j - row) * dz) / radius)
                    if k:
                        weights[j, i] = k
            c, r = int(col), int(row)
            f, g = col - c, row - r
            gain = sum(weights.get(key, 0) * w for key, w in (
                ((r, c), (1 - f) * (1 - g)), ((r, c + 1), f * (1 - g)),
                ((r + 1, c), (1 - f) * g), ((r + 1, c + 1), f * g)))
            for (j, i), k in weights.items():
                height[j][i] += miss * k / gain
        if worst < 0.02:
            break
    return worst


def seam_blend(dem, bounds, outer_h, outer_bounds):
    """Ease the outer ~900 m of the core into the outer heightfield (C1 weight), so
    both meshes share one height along the core rim."""
    x0, x1, z0, z1 = bounds
    ox0, ox1, oz0, oz1 = outer_bounds
    index = list(range(SRC))
    for j, line in enumerate(lattice_rows(
            lambda c, r: to_world(*px_to_geo(c, r, CORE_ZOOM, CORE_TX, CORE_TY)), index, index)):
        row = dem[j]
        for i, (x, z) in enumerate(line):
            d = min(x - x0, x1 - x, z - z0, z1 - z)
            if d < SEAM_M:
                w = 1 - smoothstep(0, SEAM_M, d)
                other = sample(outer_h, (x - ox0) / (ox1 - ox0) * OUTER_N - 0.5,
                               (z - oz0) / (oz1 - oz0) * OUTER_N - 0.5)
                row[i] += (other - row[i]) * w


def cubic_rows(dem, places):
    """Catmull-Rom resampling; `places` yields rows of (col, row) positions."""
    out = []
    for line in places:
        vals = []
        for col, row in line:
            c, r = int(col), int(row)
            f, g = col - c, row - r
            w0, w1 = f * (-0.5 + f * (1 - 0.5 * f)), 1 + f * f * (1.5 * f - 2.5)
            w2, w3 = f * (0.5 + f * (2 - 1.5 * f)), f * f * (0.5 * f - 0.5)
            v0, v1 = g * (-0.5 + g * (1 - 0.5 * g)), 1 + g * g * (1.5 * g - 2.5)
            v2, v3 = g * (0.5 + g * (2 - 1.5 * g)), g * g * (0.5 * g - 0.5)
            p, q, s, t = dem[r - 1], dem[r], dem[r + 1], dem[r + 2]
            a, b, d = c - 1, c + 1, c + 2
            vals.append(v0 * (p[a] * w0 + p[c] * w1 + p[b] * w2 + p[d] * w3)
                        + v1 * (q[a] * w0 + q[c] * w1 + q[b] * w2 + q[d] * w3)
                        + v2 * (s[a] * w0 + s[c] * w1 + s[b] * w2 + s[d] * w3)
                        + v3 * (t[a] * w0 + t[c] * w1 + t[b] * w2 + t[d] * w3))
        out.append(vals)
    return out


def pixel_metres(row, zoom, ty):
    """Ground size (east-west, north-south) of one mosaic pixel at a given row."""
    lat = math.radians(px_to_geo(0, row, zoom, 0, ty)[0])
    s, c = math.sin(lat), math.cos(lat)
    w2 = 1 - E2 * s * s
    turn = c * 2 * math.pi / (TILE << zoom)
    return A / math.sqrt(w2) * turn, A * (1 - E2) / w2 ** 1.5 * turn


# --- lighting bakes, all on the native 768 grid ---
def slopes(dem, zoom, ty):
    """Fourth-order central differences: rise per metre towards East and South. The usual
    two-point difference halves the contrast of ribs three or four samples wide."""
    gx, gz, last = [], [], SRC - 1
    for j in range(SRC):
        ew, ns = pixel_metres(j, zoom, ty)
        row = dem[j]
        wide = [row[0], row[0]] + row + [row[-1], row[-1]]
        gx.append([(8 * (d - b) - (e - a)) / (12 * ew)
                   for a, b, d, e in zip(wide, wide[1:], wide[3:], wide[4:])])
        rows = [dem[min(max(j + k, 0), last)] for k in (-2, -1, 1, 2)]
        gz.append([(8 * (d - b) - (e - a)) / (12 * ns) for a, b, d, e in zip(*rows)])
    return gx, gz


def cast_shadow(dem, metres):
    """Sun visibility 0..1. One exact march per pixel towards the sun collects the
    highest obstruction angle, which is then tested against three sun rays at
    23.5, 25 and 26.5 degrees; each test has a soft edge, so the penumbra is
    continuous instead of having four visible levels."""
    az = math.radians(SUN_AZ)
    drow, dcol = -math.cos(az), math.sin(az)      # south is +row
    lean, stride = dcol / drow, metres / drow     # march one row at a time
    lowest = math.tan(math.radians(PENUMBRA_EL[0] - 1))
    reach = int((max(map(max, dem)) - min(map(min, dem))) / lowest / stride) + 1
    steps, k = [], 1
    while k <= reach:
        steps.append(k)
        k += 1 if k < 48 else 2
    pad = int(abs(lean) * reach) + 3
    void = [-9999.0] * pad
    padded = [void + row + void for row in dem]
    rays = [(math.tan(math.radians(e - 0.75)), math.tan(math.radians(e + 0.75))) for e in PENUMBRA_EL]
    lut = [sum(1 - smoothstep(a, b, i / 2048) for a, b in rays) / 3 for i in range(2049)]

    def part(span):
        out = []
        for j in range(*span):
            here, peak = dem[j], [0.0] * SRC
            for k in steps:
                if j + k >= SRC:
                    break
                shift = lean * k
                c = math.floor(shift)
                f, inv = shift - c, 1 / (k * stride)
                src = padded[j + k]
                a = src[pad + c:pad + c + SRC]
                b = src[pad + c + 1:pad + c + 1 + SRC]
                peak = [m if m > (v := (p + (q - p) * f - h) * inv) else v
                        for m, p, q, h in zip(peak, a, b, here)]
            out.append([lut[int(m * 2048)] if m < 1 else 0.0 for m in peak])
        return out
    return [row for block in pmap(part, chunks(SRC)) for row in block]


def sky_visibility(dem, metres):
    """Cosine-weighted visible sky 0..1 from horizon angles in 16 directions, >= 2.4 km out."""
    reach = (1, 2, 3, 4, 6, 8, 11, 15, 20, 27, 36, 48, 64, 90)
    rays = []
    for n in range(16):
        a = 2 * math.pi * n / 16
        dx, dy = math.sin(a), -math.cos(a)
        major = max(abs(dx), abs(dy))
        unit = metres / major                                  # ground length of one major step
        far = max(math.ceil(2400 / unit), round(reach[-1] * major))
        ks = sorted({max(round(k * major), 1) for k in reach[:-1]} | {far})
        rays.append((abs(dy) >= abs(dx), dx / major, dy / major, unit, ks))
    pad = max(r[4][-1] for r in rays) + 2
    edge = [[row[0]] * pad + row + [row[-1]] * pad for row in dem]

    def part(span):
        out = []
        for j in range(*span):
            here, total = dem[j], [0.0] * SRC
            for by_row, sx, sy, unit, ks in rays:
                peak = [0.0] * SRC
                for k in ks:
                    inv, x, y = 1 / (k * unit), sx * k, sy * k
                    if by_row:
                        src, c = edge[min(max(j + round(y), 0), SRC - 1)], math.floor(x)
                        f, a, b = x - c, src[pad + c:pad + c + SRC], src[pad + c + 1:pad + c + 1 + SRC]
                    else:
                        c, r = pad + round(x), math.floor(y)
                        f = y - r
                        a = edge[min(max(j + r, 0), SRC - 1)][c:c + SRC]
                        b = edge[min(max(j + r + 1, 0), SRC - 1)][c:c + SRC]
                    peak = [m if m > (v := (p + (q - p) * f - h) * inv) else v
                            for m, p, q, h in zip(peak, a, b, here)]
                total = [t + 1 / (1 + m * m) for t, m in zip(total, peak)]
            out.append([t / 16 for t in total])
        return out
    return [row for block in pmap(part, chunks(SRC)) for row in block]


# --- OSM masks ---
def fill(mask, size, rings, value):
    """Even-odd scanline fill at sample centres. rings: lists of (px, py)."""
    spans = {}
    for ring in rings:
        px, py = ring[-1]
        for qx, qy in ring:
            if py != qy:
                (ax, ay), (bx, by) = ((px, py), (qx, qy)) if py < qy else ((qx, qy), (px, py))
                k = (bx - ax) / (by - ay)
                for y in range(max(math.ceil(ay - 0.5), 0), min(math.ceil(by - 0.5), size)):
                    spans.setdefault(y, []).append(ax + (y + 0.5 - ay) * k)
            px, py = qx, qy
    for y, xs in spans.items():
        xs.sort()
        for a, b in zip(xs[0::2], xs[1::2]):
            i, j = min(max(math.ceil(a - 0.5), 0), size), min(max(math.ceil(b - 0.5), 0), size)
            if j > i:
                mask[y * size + i:y * size + j] = bytes([value]) * (j - i)


def disc(x, y, rx, ry, n=16):
    return [(x + rx * math.cos(2 * math.pi * k / n), y + ry * math.sin(2 * math.pi * k / n))
            for k in range(n)]


def osm_masks(bounds, pistes, hubs):
    """Coverage 0..1 on the 512 grid: (forest with piste corridors, villages), plus the
    piste centreline points that OSM draws through forest."""
    x0, x1, z0, z1 = bounds
    size = CORE_N * FOREST_SUB
    kx, kz = size / (x1 - x0), size / (z1 - z0)
    nodes, ways, forests, homes = {}, {}, [], []
    elements = json.loads((RAW / "les-arcs-forests.json").read_text())["elements"]
    for e in elements:
        if e["type"] == "node":
            x, z = to_world(e["lat"], e["lon"])
            nodes[e["id"]] = ((x - x0) * kx, (z - z0) * kz)
        elif e["type"] == "way":
            ways[e["id"]] = e["nodes"]
    for e in elements:
        tags = e.get("tags", {})
        wooded = tags.get("natural") == "wood" or tags.get("landuse") == "forest"
        if not wooded and tags.get("landuse") != "residential":
            continue
        # Relation members are filled together: even-odd leaves inner rings open.
        # Only the ways' own closing edge is implied, so open pieces are stitched.
        ids = [e["id"]] if e["type"] == "way" else [
            m["ref"] for m in e["members"] if m["type"] == "way"]
        rings = [[nodes[n] for n in ring] for ring in stitch([ways[i] for i in ids])]
        (forests if wooded else homes).append(rings)

    trees, town = bytearray(size * size), bytearray(size * size)
    for rings in forests:
        fill(trees, size, rings, 1)
    wooded_line = []
    for _, pts in pistes:
        for (ax, az), (bx, bz) in zip(pts, pts[1:]):
            n = max(int(math.hypot(bx - ax, bz - az) / 10), 1)
            for k in range(n):
                x, z = ax + (bx - ax) * (k + 0.5) / n, az + (bz - az) * (k + 0.5) / n
                i, j = int((x - x0) * kx), int((z - z0) * kz)
                if 0 <= i < size and 0 <= j < size and trees[j * size + i]:
                    wooded_line.append((x, z))
    for grade, pts in pistes:
        half = PISTE_WIDTH.get(grade, PISTE_WIDTH_DEFAULT) / 2
        line = [((x - x0) * kx, (z - z0) * kz) for x, z in pts]
        for px, pz in line:
            fill(trees, size, [disc(px, pz, half * kx, half * kz)], 0)
        for (ax, az), (bx, bz) in zip(line, line[1:]):
            length = math.hypot((bx - ax) / kx, (bz - az) / kz)
            if length > 0:
                ox, oz = -(bz - az) / kz / length * half * kx, (bx - ax) / kx / length * half * kz
                fill(trees, size, [[(ax + ox, az + oz), (bx + ox, bz + oz),
                                    (bx - ox, bz - oz), (ax - ox, az - oz)]], 0)
    for rings in homes:
        fill(town, size, rings, HOMES_WASH)
    for h in hubs:
        if h["village"]:
            fill(town, size, [disc((h["spot"][0] - x0) * kx, (h["spot"][1] - z0) * kz,
                                   HUB_RADIUS_M * kx, HUB_RADIUS_M * kz, 24)], HUB_LEVEL)

    def reduce(mask, full=1):
        n, rows = FOREST_SUB, []
        for j in range(CORE_N):
            acc = [0] * CORE_N
            for s in range(n):
                line = mask[(j * n + s) * size:(j * n + s + 1) * size]
                acc = [a + sum(p) for a, p in zip(acc, zip(*[line[k::n] for k in range(n)]))]
            rows.append([a / (n * n * full) for a in acc])
        return rows
    return reduce(trees), reduce(town, HUB_LEVEL), len(forests), len(homes), wooded_line


def stitch(pieces):
    """Join open ways end to end into closed rings."""
    rings, open_ways = [], []
    for p in pieces:
        (rings if p[0] == p[-1] else open_ways).append(list(p))
    while open_ways:
        ring = open_ways.pop()
        while ring[0] != ring[-1]:
            for k, p in enumerate(open_ways):
                if ring[-1] in (p[0], p[-1]):
                    ring += p[1:] if p[0] == ring[-1] else p[-2::-1]
                    del open_ways[k]
                    break
            else:
                raise ValueError("unclosed OSM multipolygon ring")
        rings.append(ring)
    return rings


# --- packing ---
TIERS = 64                    # tier maps are 64 x 64 blocks


def axis(x, z, home):
    """World -> (a along the 143 degree axis, r to its right), metres from UCPA."""
    dx, dz = x - home[0], z - home[1]
    return dx * FWD[0] + dz * FWD[1], dx * RIGHT[0] + dz * RIGHT[1]


def tier_map(bounds, home, hollow=None):
    """0 = some camera or slide can frame this block, 1 = the same but deep in haze, 2 = never
    in frame. `hollow` marks the core rectangle, which hides the outer ring beneath it."""
    x0, x1, z0, z1 = bounds
    eyes = [tuple(RIG[p][n] + (RIG[q][n] - RIG[p][n]) * k / 8 for n in (0, 1))
            for p, q in SLIDES for k in range(9)]
    lean = math.tan(math.radians(HALF_VIEW_DEG))
    out = []
    for j in range(TIERS):
        row = []
        for i in range(TIERS):
            spots = [(x0 + (i + u) / TIERS * (x1 - x0), z0 + (j + v) / TIERS * (z1 - z0))
                     for u in (0, 0.5, 1) for v in (0, 0.5, 1)]
            ar = [axis(x, z, home) for x, z in spots]
            seen = any(abs(r - er) < (a - ea) * lean + 300 for a, r in ar for ea, er in eyes)
            if hollow and all(hollow[0] + 1800 < x < hollow[1] - 1800 and hollow[2] + 1800 < z < hollow[3] - 1800
                              for x, z in spots):
                seen = False
            near = min(a for a, _ in ar)
            if hollow and near > 21_000:          # air transmittance below 0.5 %
                seen = False
            row.append(2 if not seen else 1 if near > HAZE_FROM_M else 0)
        out.append(row)
    return out


def rig_table(home):
    """The four cameras as src/world/rig.ts reads them. target is 10 km ahead, level heading 143."""
    out = {}
    for name, (a, r, alt, pitch) in RIG.items():
        x, z = home[0] + a * FWD[0] + r * RIGHT[0], home[1] + a * FWD[1] + r * RIGHT[1]
        out[name] = {
            "a": a, "r": r, "alt": alt, "pitchDeg": pitch, "headingDeg": HEADING, "vFovDeg": VFOV,
            "position": [round(x, 1), alt, round(z, 1)],
            "target": [round(x + 10_000 * FWD[0], 1), round(alt - 10_000 * math.tan(math.radians(pitch)), 1),
                       round(z + 10_000 * FWD[1], 1)],
            "veilY": VEIL_Y[name]}
    return out


def tier_rows(tiers, n):
    for j in range(n):
        row = tiers[j * TIERS // n]
        yield [row[i * TIERS // n] for i in range(n)]


def flatten(rows, tiers, size):
    """Replace never-seen ground by size x size block means, which cost almost nothing to store."""
    n = len(rows)
    out = [list(row) for row in rows]
    for j in range(0, n, size):
        for i in range(0, n, size):
            if tiers[j * TIERS // n][i * TIERS // n] == 2:
                mean = sum(sum(rows[y][i:i + size]) for y in range(j, j + size)) / size ** 2
                for y in range(j, j + size):
                    out[y][i:i + size] = [mean] * size
    return out


def pack16(rows, enc, steps, tiers):
    lo, hi = enc
    out, k = bytearray(), 65535 / (hi - lo)
    for row, tier in zip(rows, tier_rows(tiers, len(rows))):
        for v, t in zip(row, tier):
            q = round((v - lo) * k / steps[t]) * steps[t]
            if not 0 <= q <= 65535:
                raise ValueError(f"elevation {v:.1f} m is outside the encoding range {enc}")
            out += bytes((q >> 8, q & 255, 0))
    return out


def unpack16(pix, n, enc):
    lo, hi = enc
    k = (hi - lo) / 65535
    flat = [lo + (r * 256 + g) * k for r, g in zip(pix[0::3], pix[1::3])]
    return [flat[j * n:(j + 1) * n] for j in range(n)]


def pack8(planes, tiers):
    """Interleave 0..255 float planes. `planes` is a list of (rows, steps); steps None = constant 0."""
    n, count = len(tiers) and len(next(p for p, _ in planes if p)), len(planes)
    out = bytearray(n * n * count)
    for k, (rows, steps) in enumerate(planes):
        if rows is None:
            continue
        flat = bytearray()
        for row, tier in zip(rows, tier_rows(tiers, n)):
            flat += bytes(min(max(round(v / steps[t]) * steps[t], 0), 255) for v, t in zip(row, tier))
        out[k::count] = flat
    return out


def main():
    began = time.perf_counter()
    marks = []

    def mark(label):
        marks.append((label, time.perf_counter() - began))

    display, graph = json.loads(DISPLAY.read_text()), json.loads(GRAPH.read_text())
    to_latlon = display_to_geo(display)
    core_b = inscribed_bounds(CORE_ZOOM, CORE_TX, CORE_TY)
    outer_b = inscribed_bounds(OUTER_ZOOM, OUTER_TX, OUTER_TY)
    core, outer = load_tiles()
    mark("decode 18 tiles")

    peaks = []
    for p in display["peaks"]:
        lat, lon = to_latlon(p["x"], p["y"])
        x, z = to_world(lat, lon)
        peaks.append({"id": p["id"], "name": p["name"], "x": x, "z": z,
                      "ele": PEAK_ELE_OVERRIDE.get(p["name"], p["ele"]),
                      "core_px": geo_to_px(lat, lon, CORE_ZOOM, CORE_TX, CORE_TY)})
    hubs = []
    for h in graph["hubs"]:
        x, z = to_world(h["lat"], h["lon"])
        hubs.append({"id": h["id"], "name": h["shortName"], "x": x, "z": z, "graphEle": h["ele"],
                     "village": h["id"] not in ("col-de-la-chal", "aiguille-rouge-summit"),
                     "spot": to_world(*UCPA_DOOR) if h["id"] == "ucpa-1600" else (x, z)})
    home = next((h["x"], h["z"]) for h in hubs if h["id"] == "ucpa-1600")
    core_tiers, outer_tiers = tier_map(core_b, home), tier_map(outer_b, home, core_b)
    pistes = [(p["grade"], [to_world(*to_latlon(a, b)) for a, b in zip(p["pts"][0::2], p["pts"][1::2])])
              for p in display["pistes"]]

    # Outer heights: 3 x 3 box mean of native pixels = one 320 m texel.
    def places(bounds, n, zoom, tx, ty):
        return lattice_rows(lambda x, z: geo_to_px(*to_geo(x, z), zoom, tx, ty),
                            centres(bounds[0], bounds[1], n), centres(bounds[2], bounds[3], n))
    fine = OUTER_N * 3
    outer_at = [[(round(c), round(r)) for c, r in line]
                for line in places(outer_b, fine, OUTER_ZOOM, OUTER_TX, OUTER_TY)]

    def box3(value):
        rows = []
        for j in range(OUTER_N):
            acc = [0.0] * OUTER_N
            for line in outer_at[j * 3:j * 3 + 3]:
                v = [value(c, r) for c, r in line]
                acc = [a + p + q + s for a, p, q, s in zip(acc, v[0::3], v[1::3], v[2::3])]
            rows.append([a / 9 for a in acc])
        return rows
    outer_h = box3(lambda c, r: outer[r][c])

    # Core heights.
    mid_m = sum(pixel_metres(SRC / 2, CORE_ZOOM, CORE_TY)) / 2
    log = restore_peaks(core, peaks, mid_m)
    restored = {e["name"]: e for e in log}
    for p in peaks:
        p["restore"] = restored[p["name"]]["deficit"] > 0.5
    seam_blend(core, core_b, outer_h, outer_b)
    core_at = list(places(core_b, CORE_N, CORE_ZOOM, CORE_TX, CORE_TY))
    height = cubic_rows(core, core_at)
    for p in peaks:            # resampling can also clip a summit the DEM had right
        col = (p["x"] - core_b[0]) / (core_b[1] - core_b[0]) * CORE_N - 0.5
        row = (p["z"] - core_b[2]) / (core_b[3] - core_b[2]) * CORE_N - 0.5
        p["restore"] = p["restore"] or sample(height, col, row) < p["ele"] - 0.5
    residual = anchor_peaks(height, peaks, core_b)
    mark("heights, C2 peaks, seam")

    gx, gz = slopes(core, CORE_ZOOM, CORE_TY)
    shadow = cast_shadow(core, mid_m)
    mark("core shadow")
    sky = sky_visibility(core, mid_m)
    mark("core sky AO")
    trees, town, n_forest, n_homes, wooded_line = osm_masks(core_b, pistes, hubs)
    mark("OSM masks")

    # Normals straight from the 27 m DEM at its own resolution. Only x and z ship; the
    # shader rebuilds y, which is always positive on a heightfield.
    norm_at = list(places(core_b, CORE_NORM_N, CORE_ZOOM, CORE_TX, CORE_TY))
    nx, nz = [], []
    for line_x, line_z in zip(cubic_rows(gx, norm_at), cubic_rows(gz, norm_at)):
        ks = [127.5 / math.sqrt(1 + a * a + b * b) for a, b in zip(line_x, line_z)]
        nx.append([127.5 - a * k for a, k in zip(line_x, ks)])
        nz.append([127.5 - b * k for b, k in zip(line_z, ks)])

    sun_map, sky_map, wood_map, town_map = [], [], [], []
    for j, line in enumerate(core_at):
        sun_map.append([255 * sample(shadow, c, r) for c, r in line])
        sky_map.append([255 * sample(sky, c, r) for c, r in line])
        row = []
        for i, (c, r) in enumerate(line):
            wood = trees[j][i]
            if wood:
                climb = min(max((sky_map[j][i] / 255 - 0.93) * FOREST_CLIMB[0], -FOREST_CLIMB[1]), FOREST_CLIMB[1])
                wood *= (1 - smoothstep(*FOREST_FADE, height[j][i] - climb)) * (
                    1 - 0.85 * smoothstep(*FOREST_STEEP, math.hypot(sample(gx, c, r), sample(gz, c, r))))
            row.append(255 * wood)
        wood_map.append(row)
        # Inverted, so alpha never falls below 128 and a premultiplying decoder cannot wipe RGB.
        town_map.append([255 - round(127 * round(v * 5) / 5) for v in town[j]])
    mark("core pack")

    # Outer ring: final lit colour, same shader, no atmosphere. There is no OSM
    # forest out here, so trees are inferred from elevation and slope.
    out_m = sum(pixel_metres(SRC / 2, OUTER_ZOOM, OUTER_TY)) / 2
    ogx, ogz = slopes(outer, OUTER_ZOOM, OUTER_TY)
    oshadow, osky = cast_shadow(outer, out_m), sky_visibility(outer, out_m)
    shade = make_shader(LOOK)

    def outer_colour(span):
        rows = []
        for r in range(*span):
            line = []
            for c in range(SRC):
                a, b, e = ogx[r][c], ogz[r][c], outer[r][c]
                k, slope = 1 / math.sqrt(1 + a * a + b * b), math.hypot(a, b)
                wood = (0.75 * smoothstep(0.10, 0.28, slope) * (1 - smoothstep(0.85, 1.2, slope))
                        * (1 - smoothstep(1750, 2100, e)))
                line.append(shade(-a * k, k, -b * k, oshadow[r][c], osky[r][c], wood, 0.0, e))
            rows.append(line)
        return rows
    lit = [row for block in pmap(outer_colour, chunks(SRC)) for row in block]
    planes = pmap(lambda ch: [[255 * to_srgb(v) for v in row] for row in box3(lambda c, r: lit[r][c][ch])],
                  range(3))
    mark("outer ring")

    normal_name = f"core-normal-{CORE_NORM_N}.png"
    images = [("core-height-512.png", CORE_N, 3, pack16(height, CORE_ENC, CORE_STEP, core_tiers)),
              (normal_name, CORE_NORM_N, 3, pack8([(flatten(nx, core_tiers, 12), NORMAL_STEP), (None, None),
                                                    (flatten(nz, core_tiers, 12), NORMAL_STEP)], core_tiers)),
              ("core-maps-512.png", CORE_N, 4, pack8(
                  [(flatten(sun_map, core_tiers, 8), SHADOW_STEP), (flatten(sky_map, core_tiers, 8), SKY_STEP),
                   (flatten(wood_map, core_tiers, 8), FOREST_STEP), (town_map, (1, 1, 1))], core_tiers)),
              ("outer-height-256.png", OUTER_N, 3, pack16(flatten(outer_h, outer_tiers, 4), OUTER_ENC, OUTER_STEP, outer_tiers)),
              ("outer-shade-256.png", OUTER_N, 3, pack8([(flatten(p, outer_tiers, 4), SHADE_STEP) for p in planes], outer_tiers))]
    OUT.mkdir(parents=True, exist_ok=True)
    blobs = encode_pngs([(n, n, bpp, pix) for _, n, bpp, pix in images])
    for (name, *_), blob in zip(images, blobs):
        (OUT / name).write_bytes(blob)
    for stale in OUT.glob("core-normal-*.png"):       # a bake at another size replaces this one
        if stale.name != normal_name:
            stale.unlink()
    mark("PNG encode")

    # Everything below is read back from the files that ship.
    decoded = read_png(OUT / "core-height-512.png")[3]
    field = unpack16(decoded, CORE_N, CORE_ENC)
    x0, x1, z0, z1 = core_b

    def ground(x, z):
        return sample(field, (x - x0) / (x1 - x0) * CORE_N - 0.5, (z - z0) / (z1 - z0) * CORE_N - 0.5)

    def point(p):
        return {"id": p["id"], "name": p["name"],
                "x": round(p["x"], 1), "y": round(ground(p["x"], p["z"]), 1), "z": round(p["z"], 1)}
    flat = [v for row in field for v in row]
    oflat = [v for row in outer_h for v in row]

    corner = max(abs(ground(x, z) - sample(outer_h, (x - outer_b[0]) / (outer_b[1] - outer_b[0]) * OUTER_N - 0.5,
                                           (z - outer_b[2]) / (outer_b[3] - outer_b[2]) * OUTER_N - 0.5))
                 for k in range(201) for x, z in ((x0 + (x1 - x0) * k / 200, z0), (x0 + (x1 - x0) * k / 200, z1),
                                                  (x0, z0 + (z1 - z0) * k / 200), (x1, z0 + (z1 - z0) * k / 200)))

    meta = {
        "version": 2,
        "projection": {
            "type": "ENU tangent plane, WGS84 ellipsoid", "lat0": LAT0, "lon0": LON0, "a": A, "e2": E2,
            "axes": "x = East m, y = elevation m, z = South m; 1 unit = 1 m, no exaggeration",
            "forward": "s=sin(lat), c=cos(lat), d=lon-lon0, N=a/sqrt(1-e2*s*s); x=N*c*sin(d); "
                       "z=-(s0*(N0*c0-N*c*cos(d))+c0*(1-e2)*(N*s-N0*s0))",
        },
        "core": {
            "size": CORE_N, "coreMinX": round(x0, 2), "coreMaxX": round(x1, 2),
            "coreMinZ": round(z0, 2), "coreMaxZ": round(z1, 2),
            "minEle": round(min(flat), 1), "maxEle": round(max(flat), 1),
            "encodeMin": CORE_ENC[0], "encodeMax": CORE_ENC[1],
            "normalSize": CORE_NORM_N,
            "files": {"height": "core-height-512.png", "normal": normal_name, "maps": "core-maps-512.png"},
        },
        "outer": {
            "size": OUTER_N, "outerMinX": round(outer_b[0], 2), "outerMaxX": round(outer_b[1], 2),
            "outerMinZ": round(outer_b[2], 2), "outerMaxZ": round(outer_b[3], 2),
            "minEle": round(min(oflat), 1), "maxEle": round(max(oflat), 1),
            "encodeMin": OUTER_ENC[0], "encodeMax": OUTER_ENC[1],
            "files": {"height": "outer-height-256.png", "shade": "outer-shade-256.png"},
        },
        "sampling": {
            "texel": "row 0 = minZ (north), column 0 = minX (west); centres at (i+0.5)/size; flipY=false",
            "height": "ele = encodeMin + (R*256+G)/65535*(encodeMax-encodeMin). Decode to a float "
                      "texture or array before filtering: GPU linear filtering of packed bytes is wrong.",
            "seam": f"the outer {SEAM_M:.0f} m of the core eases into outer-height; cut the outer mesh "
                    "along the core bounds and give the core a ~40 m skirt (see rimStepM)",
            "rimStepM": round(corner, 1),
            "normal": "n.x = R/255*2-1, n.z = B/255*2-1, G is always 0; "
                      "n.y = sqrt(max(1 - n.x*n.x - n.z*n.z, 0.02))",
            "maps": "R sun visibility, G sky visibility, B forest minus pistes, A villages inverted: "
                    "village = (1 - A) * 255 / 127, so A >= 128 everywhere. Decode without premultiplied alpha",
            "outerShade": "lit sRGB colour without atmosphere; its forest is inferred from elevation and slope",
        },
        "storedStep": {
            "tiers": f"[seen, hazed, unseen]. hazed: more than {HAZE_FROM_M:.0f} m beyond UCPA on the "
                     f"{HEADING:.0f} degree axis. unseen: outside +-{HALF_VIEW_DEG:.0f} degrees of every locked "
                     "camera and slide. Moving a camera means baking again",
            "coreHeightM": [round(v * (CORE_ENC[1] - CORE_ENC[0]) / 65535, 2) for v in CORE_STEP],
            "outerHeightM": [round(v * (OUTER_ENC[1] - OUTER_ENC[0]) / 65535, 2) for v in OUTER_STEP],
            "normal": NORMAL_STEP, "sun": SHADOW_STEP, "skyVisibility": SKY_STEP, "forest": FOREST_STEP,
            "outerShade": SHADE_STEP,
        },
        "ucpaDoor": {"lat": UCPA_DOOR[0], "lon": UCPA_DOOR[1], "x": round(to_world(*UCPA_DOOR)[0], 1),
                     "y": round(ground(*to_world(*UCPA_DOOR)), 1), "z": round(to_world(*UCPA_DOOR)[1], 1),
                     "verified": True, "source": "Lookdev Round 2 brief, 2026-12-27"},
        "rig": rig_table(home),
        "look": LOOK,
        "hubs": [point(h) for h in hubs],
        "peaks": [{**point(p), "survey": p["ele"], "restored": p["restore"]} for p in peaks],
        "attribution": "© OpenStreetMap contributors (ODbL); terrain: Mapzen/AWS Terrain Tiles (Terrarium)",
    }
    (OUT / "terrain-meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1) + "\n")
    mark("meta, read-back")

    # --- report ---
    print(f"Core  x {x0:.0f}..{x1:.0f}  z {z0:.0f}..{z1:.0f} m, {(x1 - x0) / CORE_N:.1f} m/texel, "
          f"{min(flat):.1f}..{max(flat):.1f} m")
    print(f"Outer x {outer_b[0]:.0f}..{outer_b[1]:.0f}  z {outer_b[2]:.0f}..{outer_b[3]:.0f} m, "
          f"{(outer_b[1] - outer_b[0]) / OUTER_N:.0f} m/texel, {min(oflat):.0f}..{max(oflat):.0f} m")
    print(f"OSM: {n_forest} forest areas, {n_homes} residential areas, {len(pistes)} piste pieces carved")
    print("\nPeaks (raw DEM -> shipped map, bilinear | survey | highest texel within 150 m)")
    for p in peaks:
        e = restored[p["name"]]
        near = max(field[j][i] for j in range(CORE_N) for i in range(CORE_N)
                   if abs(x0 + (i + 0.5) / CORE_N * (x1 - x0) - p["x"]) < 150
                   and abs(z0 + (j + 0.5) / CORE_N * (z1 - z0) - p["z"]) < 150) if e["deficit"] > 0.5 else 0
        note = f"max texel {near:7.1f}" if p["restore"] else "left alone, DEM already at or above survey"
        print(f"  {p['name']:28s}{e['raw']:8.1f} -> {ground(p['x'], p['z']):7.1f} | {p['ele']} | {note}")
    print(f"  worst miss before storage rounding: {residual:.3f} m")
    print("\nHubs (shipped map | routing graph)")
    for h in hubs:
        print(f"  {h['name']:28s}{ground(h['x'], h['z']):8.1f} | {h['graphEle']}")

    # --- assertions, all on the files that ship ---
    failed, results = [], []

    def check(label, ok, detail):
        print(f"  {'PASS' if ok else 'FAIL'}  {label}: {detail}")
        results.append({"check": label, "pass": ok, "measured": detail})
        if not ok:
            failed.append(label)
    print(f"\nCore/outer height step along the rim: max {corner:.1f} m\n\nAssertions")
    shipped = {p["name"]: ground(p["x"], p["z"]) for p in peaks}
    for name, ele in (("Aiguille Rouge", 3226), ("Mont Pourri", 3779)):
        check(f"{name} = {ele:,} m", abs(shipped[name] - ele) <= 1.0, f"{shipped[name]:.1f} m")
    low = {p["name"]: round(shipped[p["name"]] - p["ele"], 1) for p in peaks if shipped[p["name"]] < p["ele"] - 1.0}
    check("18 peaks at or above survey - 1 m", len(peaks) == 18 and not low,
          f"{len(peaks)} peaks, {sum(p['restore'] for p in peaks)} restored, short: {low or 'none'}")
    maps_file = read_png(OUT / "core-maps-512.png")[3]
    normals_file = read_png(OUT / normal_name)[3]
    check("alpha >= 128", min(maps_file[3::4]) >= 128, f"min {min(maps_file[3::4])}")
    check("normal G = 0", not any(normals_file[1::3]), f"max {max(normals_file[1::3])}")
    forest = [[v / 255 for v in maps_file[2::4][j * CORE_N:(j + 1) * CORE_N]] for j in range(CORE_N)]
    # 0.12 below the contour: clear even where one screen pixel spans 0.16 of the mask.
    clear_below = LOOK["forestMid"] - 0.12
    picks = [wooded_line[(2 * k + 1) * len(wooded_line) // 400] for k in range(200)]
    clear = sum(1 for x, z in picks if sample(
        forest, (x - x0) / (x1 - x0) * CORE_N - 0.5, (z - z0) / (z1 - z0) * CORE_N - 0.5) <= clear_below)
    check("200 forest piste centre points read 0 trees", clear >= 190, f"{clear / 2:.1f} % (need 95 %)")
    share = [sum(row.count(t) for row in core_tiers) / TIERS ** 2 for t in range(3)]
    print("  core tiers: seen {:.0%}, hazed {:.0%}, unseen {:.0%}".format(*share))
    err = [[abs(n - m) for row, line, tier in zip(want, range(CORE_NORM_N), tier_rows(core_tiers, CORE_NORM_N))
            for n, m, t in zip(row, normals_file[at::3][line * CORE_NORM_N:(line + 1) * CORE_NORM_N], tier) if t == 0]
           for want, at in ((nx, 0), (nz, 2))]
    print(f"  normal storage error where seen: max {max(map(max, err)):.2f} / 255, "
          f"rms {math.sqrt(sum(e * e for v in err for e in v) / sum(map(len, err))):.2f} / 255\n")
    total = 0
    for path in sorted(OUT.iterdir()):
        size = path.stat().st_size
        total += size
        print(f"  {path.name:24s}{size:>10,} bytes")
    print(f"  {'TOTAL':24s}{total:>10,} bytes (limit {MAX_TOTAL_BYTES:,}, {MAX_TOTAL_BYTES - total:,} to spare)")
    last = 0.0
    print("  " + ", ".join(f"{n} {t - (last if not i else marks[i - 1][1]):.1f}s" for i, (n, t) in enumerate(marks)))
    print(f"Done in {time.perf_counter() - began:.1f} s")
    check("total size", total <= MAX_TOTAL_BYTES, f"{total:,} of {MAX_TOTAL_BYTES:,} bytes")
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps({
        "bytes": {p.name: p.stat().st_size for p in sorted(OUT.iterdir())}, "totalBytes": total,
        "limitBytes": MAX_TOTAL_BYTES, "normalSize": CORE_NORM_N, "checks": results,
        "forestCentreClearPercent": clear / 2}, ensure_ascii=False, indent=1) + "\n")
    if total > MAX_TOTAL_BYTES:
        raise SystemExit("public/terrain-v2 is over its size budget")
    if failed:
        raise SystemExit("failed: " + "; ".join(failed))


if __name__ == "__main__":
    main()
