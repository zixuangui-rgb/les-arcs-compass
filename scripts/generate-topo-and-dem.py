#!/usr/bin/env python3
"""Build the Les Arcs DEM grid, map bounds and topographic basemap.

Pure standard library. Input: nine zoom-12 Terrarium tiles (about 27 m/px).

Outputs
  data/raw-cache/dem-grid.json   elevation grid, regular in lat/lon
  src/data/map-bounds.json       basemap projection bounds (EPSG:3857 metres)
  public/les-arcs-topo.png       basemap, linear in Web Mercator x and y

Usage: python3 scripts/generate-topo-and-dem.py
"""
import json
import math
import struct
import time
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TILE_DIR = ROOT / "data/raw-cache/terrarium"
DEM_OUT = ROOT / "data/raw-cache/dem-grid.json"
BOUNDS_OUT = ROOT / "src/data/map-bounds.json"
PNG_OUT = ROOT / "public/les-arcs-topo.png"

ZOOM, TILE = 12, 256
TILE_XS, TILE_YS = (2124, 2125, 2126), (1463, 1464, 1465)
WORLD_PX = TILE << ZOOM
EARTH_R = 6378137.0

MIN_LAT, MAX_LAT, MIN_LON, MAX_LON = 45.526, 45.616, 6.752, 6.880
WIDTH, HEIGHT = 1200, 1205
GRID_COLS, GRID_ROWS = 160, 160

# name, lat, lon, expected elevation range (None = position check only)
CHECKPOINTS = [
    ("UCPA Arc 1600", 45.5981, 6.7990, (1650, 1700)),
    ("Aiguille Rouge", 45.5419, 6.8453, (3150, 3230)),
    ("Arc 2000", 45.5685, 6.8278, (2080, 2130)),
    ("Villaroger", 45.5886, 6.8758, (1180, 1260)),
    ("Arc 1800", 45.571, 6.779, None),
    ("Peisey-Vallandry", 45.555, 6.768, None),
    ("Arc 1950/2000", 45.571, 6.829, None),
    # OpenStreetMap positions for the places whose briefed coordinates miss their range.
    ("OSM Arc 1600", 45.5941276, 6.7946151, (1650, 1700)),
    ("OSM Aig. Rouge", 45.551903, 6.8486969, (3150, 3230)),
    ("OSM Villaroger lift", 45.5946819, 6.8644512, (1180, 1260)),
]

# --- cartographic style ---
PARCHMENT = (0xF6, 0xF2, 0xE9)
FOREST = (0xEA, 0xEF, 0xE5)
GLACIAL = (0xEE, 0xF2, 0xF4)
SLATE = (0x7F, 0x86, 0x90)
CONTOUR_INK = (0x84, 0x72, 0x60)
TREE_LINE, ROCK_LINE = 1920.0, 2550.0
TINT_BLEND_M = 60.0          # half-width of the transition between tints
TINT_STEPS = 4               # discrete steps per transition
SHADE_STEPS = 14             # few discrete levels keep the PNG small
SHADE_MAX = 0.32             # strongest blend towards SLATE
SUN_AZIMUTH, SUN_ALTITUDE = 315.0, 42.0
CONTOUR_STEPS = 4            # anti-aliasing levels
MINOR_M, MAJOR_M = 100, 200
MINOR_WIDTH, MAJOR_WIDTH = 0.75, 1.15    # px
MINOR_ALPHA, MAJOR_ALPHA = 0.32, 0.50


# --- PNG ---
def read_png_rgb(path):
    """Decode an 8-bit non-interlaced RGB PNG into a list of row bytearrays."""
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"{path}: not a PNG")
    pos, idat, header = 8, [], None
    while pos < len(data):
        length, kind = struct.unpack_from(">I4s", data, pos)
        body = data[pos + 8:pos + 8 + length]
        if zlib.crc32(kind + body) != struct.unpack_from(">I", data, pos + 8 + length)[0]:
            raise ValueError(f"{path}: bad CRC in {kind!r}")
        if kind == b"IHDR":
            header = struct.unpack(">IIBBBBB", body)
        elif kind == b"IDAT":
            idat.append(body)
        elif kind == b"IEND":
            break
        pos += 12 + length
    if header != (TILE, TILE, 8, 2, 0, 0, 0):
        raise ValueError(f"{path}: unsupported PNG header {header}")

    raw = zlib.decompress(b"".join(idat))
    bpp, stride = 3, TILE * 3
    if len(raw) != (stride + 1) * TILE:
        raise ValueError(f"{path}: unexpected pixel data length {len(raw)}")
    rows, prev = [], bytearray(stride)
    for y in range(TILE):
        start = y * (stride + 1)
        mode, cur = raw[start], bytearray(raw[start + 1:start + 1 + stride])
        if mode == 1:      # Sub
            for i in range(bpp, stride):
                cur[i] = (cur[i] + cur[i - bpp]) & 255
        elif mode == 2:    # Up
            for i in range(stride):
                cur[i] = (cur[i] + prev[i]) & 255
        elif mode == 3:    # Average
            for i in range(stride):
                left = cur[i - bpp] if i >= bpp else 0
                cur[i] = (cur[i] + ((left + prev[i]) >> 1)) & 255
        elif mode == 4:    # Paeth
            for i in range(stride):
                a = cur[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                pred = a if pa <= pb and pa <= pc else b if pb <= pc else c
                cur[i] = (cur[i] + pred) & 255
        elif mode != 0:
            raise ValueError(f"{path}: invalid filter {mode} on row {y}")
        rows.append(cur)
        prev = cur
    return rows


def write_png_rgb(path, width, rows):
    """Write RGB rows, keeping the smaller of unfiltered and Up-filtered data."""
    plain = b"".join(b"\0" + r for r in rows)
    up, prev = [], bytes(width * 3)
    for r in rows:
        up.append(b"\2" + bytes([(a - b) & 255 for a, b in zip(r, prev)]))
        prev = r
    idat = min((zlib.compress(d, 9) for d in (plain, b"".join(up))), key=len)

    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))

    header = struct.pack(">IIBBBBB", width, len(rows), 8, 2, 0, 0, 0)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
                     + chunk(b"IDAT", idat) + chunk(b"IEND", b""))


# --- projection ---
def merc_x(lon):
    return EARTH_R * math.radians(lon)


def merc_y(lat):
    return EARTH_R * math.asinh(math.tan(math.radians(lat)))


def dem_col(mx):
    """Mercator x -> fractional DEM column (samples sit at pixel centres)."""
    return (mx / (2 * math.pi * EARTH_R) + 0.5) * WORLD_PX - TILE_XS[0] * TILE - 0.5


def dem_row(my):
    return (0.5 - my / (2 * math.pi * EARTH_R)) * WORLD_PX - TILE_YS[0] * TILE - 0.5


def sample(grid, col, row):
    c, r = int(col), int(row)
    fc, fr = col - c, row - r
    top = grid[r][c] * (1 - fc) + grid[r][c + 1] * fc
    bottom = grid[r + 1][c] * (1 - fc) + grid[r + 1][c + 1] * fc
    return top * (1 - fr) + bottom * fr


def elevation_at(dem, lat, lon):
    return sample(dem, dem_col(merc_x(lon)), dem_row(merc_y(lat)))


# --- pipeline ---
def load_dem():
    dem = []
    for ty in TILE_YS:
        tiles = [read_png_rgb(TILE_DIR / f"{ZOOM}_{tx}_{ty}.png") for tx in TILE_XS]
        for y in range(TILE):
            line = []
            for tile in tiles:
                px = tile[y]
                line += [r * 256 + g + b / 256 - 32768
                         for r, g, b in zip(px[0::3], px[1::3], px[2::3])]
            dem.append(line)
    return dem


def smooth(grid):
    """3x3 binomial blur; for drawing only, exported elevations stay raw."""
    def blur(v):
        return [v[0]] + [(a + 2 * b + c) / 4 for a, b, c in zip(v, v[1:], v[2:])] + [v[-1]]
    rows = [blur(r) for r in grid]
    mid = [[(a + 2 * b + c) / 4 for a, b, c in zip(*rows[i - 1:i + 2])]
           for i in range(1, len(rows) - 1)]
    return [rows[0]] + mid + [rows[-1]]


def hillshade(grid):
    """Lambert shading in true ground metres (1 = facing the sun)."""
    az, alt = math.radians(SUN_AZIMUTH), math.radians(SUN_ALTITUDE)
    le, ln, lu = math.sin(az) * math.cos(alt), math.cos(az) * math.cos(alt), math.sin(alt)
    out = [None] * len(grid)
    for r in range(1, len(grid) - 1):
        y = math.pi * (1 - 2 * (TILE_YS[0] * TILE + r + 0.5) / WORLD_PX)
        k = 1 / (2 * 2 * math.pi * EARTH_R / WORLD_PX / math.cosh(y))
        up, here, down = grid[r - 1], grid[r], grid[r + 1]
        line = [lu] * len(here)
        for c in range(1, len(here) - 1):
            east, north = (here[c + 1] - here[c - 1]) * k, (up[c] - down[c]) * k
            line[c] = (lu - east * le - north * ln) / math.sqrt(1 + east * east + north * north)
        out[r] = line
    out[0], out[-1] = out[1], out[-2]
    return out


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def build_palette():
    """palette[tint][shade][contour] -> RGB bytes.  Contour 0 = none,
    then CONTOUR_STEPS minor levels, then CONTOUR_STEPS major levels."""
    tints = ([mix(FOREST, PARCHMENT, i / TINT_STEPS) for i in range(TINT_STEPS + 1)]
             + [mix(PARCHMENT, GLACIAL, i / TINT_STEPS) for i in range(1, TINT_STEPS + 1)])
    alphas = [0.0]
    for top in (MINOR_ALPHA, MAJOR_ALPHA):
        alphas += [top * i / CONTOUR_STEPS for i in range(1, CONTOUR_STEPS + 1)]
    return [[[bytes(round(v) for v in mix(mix(t, SLATE, SHADE_MAX * s / (SHADE_STEPS - 1)),
                                          CONTOUR_INK, a)) for a in alphas]
             for s in range(SHADE_STEPS)] for t in tints]


def tint_index(elev):
    if elev < (TREE_LINE + ROCK_LINE) / 2:
        base, t = 0, (elev - TREE_LINE) / (2 * TINT_BLEND_M) + 0.5
    else:
        base, t = TINT_STEPS, (elev - ROCK_LINE) / (2 * TINT_BLEND_M) + 0.5
    return base + round(min(1.0, max(0.0, t)) * TINT_STEPS)


def render(dem, bounds):
    height_field = smooth(dem)
    shade_field = smooth(hillshade(height_field))
    x0, x1 = bounds["minMercX"], bounds["maxMercX"]
    y0, y1 = bounds["minMercY"], bounds["maxMercY"]
    # One extra row and column so contour gradients exist at the far edges.
    cols = [dem_col(x0 + (x1 - x0) * (i + 0.5) / WIDTH) for i in range(WIDTH + 1)]
    cols = [(int(c), c - int(c)) for c in cols]

    def resample(field, j):
        row = dem_row(y1 - (y1 - y0) * (j + 0.5) / HEIGHT)
        r, f = int(row), row - int(row)
        line = [a + (b - a) * f for a, b in zip(field[r], field[r + 1])]
        return [line[c] + (line[c + 1] - line[c]) * t for c, t in cols]

    palette = build_palette()
    tint_lut = [tint_index(e) for e in range(5000)]
    flat = math.sin(math.radians(SUN_ALTITUDE))
    # Ground facing the sun stays pure tint; shade deepens as light falls to 0.
    lit = flat + 0.06
    shade_scale = (SHADE_STEPS - 1) / lit
    top_shade = SHADE_STEPS - 1
    minor_half, major_half = MINOR_WIDTH / 2 + 0.5, MAJOR_WIDTH / 2 + 0.5
    minor_cap, major_cap = min(1, MINOR_WIDTH), min(1, MAJOR_WIDTH)

    rows, nxt = [], resample(height_field, 0)
    for j in range(HEIGHT):
        cur, nxt = nxt, resample(height_field, j + 1)
        light = resample(shade_field, j)
        out = []
        for i in range(WIDTH):
            e = cur[i]
            s = int((lit - light[i]) * shade_scale + 0.5)
            s = 0 if s < 0 else top_shade if s > top_shade else s
            contour = 0
            k = round(e / MINOR_M)
            gap = abs(e - k * MINOR_M)
            if gap < 45:
                gx, gy = cur[i + 1] - e, nxt[i] - e
                dist = gap / (math.sqrt(gx * gx + gy * gy) + 0.15)
                major = k * MINOR_M % MAJOR_M == 0
                cover = (major_half if major else minor_half) - dist
                if cover > 0:
                    cap = major_cap if major else minor_cap
                    level = round(min(cover, cap) / cap * CONTOUR_STEPS)
                    if level:
                        contour = level + CONTOUR_STEPS if major else level
            out.append(palette[tint_lut[int(e)]][s][contour])
        rows.append(b"".join(out))
    return rows


def export_grid(dem):
    """Node-registered grid: first/last nodes lie exactly on the bounds."""
    dlat = (MAX_LAT - MIN_LAT) / (GRID_ROWS - 1)
    dlon = (MAX_LON - MIN_LON) / (GRID_COLS - 1)
    values = [[round(elevation_at(dem, MAX_LAT - r * dlat, MIN_LON + c * dlon))
               for c in range(GRID_COLS)] for r in range(GRID_ROWS)]
    grid = {
        "minLat": MIN_LAT, "maxLat": MAX_LAT, "minLon": MIN_LON, "maxLon": MAX_LON,
        "cols": GRID_COLS, "rows": GRID_ROWS, "unit": "m",
        "layout": "row-major, row 0 = maxLat, col 0 = minLon, nodes on bounds, "
                  "regular in lat/lon; index = row * cols + col",
        "elevations": [v for line in values for v in line],
    }
    DEM_OUT.write_text(json.dumps(grid, separators=(",", ":")) + "\n")

    # Interpolation loss against the full-resolution DEM.
    errors = []
    n = 200
    for a in range(n):
        for b in range(n):
            fr, fc = (a + 0.5) / n * (GRID_ROWS - 1), (b + 0.5) / n * (GRID_COLS - 1)
            truth = elevation_at(dem, MAX_LAT - fr * dlat, MIN_LON + fc * dlon)
            errors.append(abs(sample(values, fc, fr) - truth))
    errors.sort()
    return values, errors


def report_checkpoints(dem, grid):
    print("Checkpoints (full-res DEM / exported grid / margins to W,E,S,N edges in km)")
    for name, lat, lon, expected in CHECKPOINTS:
        elev = elevation_at(dem, lat, lon)
        coarse = sample(grid, (lon - MIN_LON) / (MAX_LON - MIN_LON) * (GRID_COLS - 1),
                        (MAX_LAT - lat) / (MAX_LAT - MIN_LAT) * (GRID_ROWS - 1))
        km = 111.32 * math.cos(math.radians(lat))
        margins = ((lon - MIN_LON) * km, (MAX_LON - lon) * km,
                   (lat - MIN_LAT) * 111.32, (MAX_LAT - lat) * 111.32)
        verdict = ""
        if expected:
            ok = expected[0] <= elev <= expected[1]
            verdict = f"{'OK' if ok else 'OUT OF RANGE'} (expected {expected[0]}-{expected[1]})"
        print(f"  {name:19s} {elev:7.1f} m  {coarse:7.1f} m  "
              + " ".join(f"{m:5.2f}" for m in margins) + f"  {verdict}")


def main():
    started = time.perf_counter()
    bounds = {
        "minLat": MIN_LAT, "maxLat": MAX_LAT, "minLon": MIN_LON, "maxLon": MAX_LON,
        "minMercX": merc_x(MIN_LON), "maxMercX": merc_x(MAX_LON),
        "minMercY": merc_y(MIN_LAT), "maxMercY": merc_y(MAX_LAT),
        "width": WIDTH, "height": HEIGHT,
    }
    for path in (DEM_OUT, BOUNDS_OUT, PNG_OUT):
        path.parent.mkdir(parents=True, exist_ok=True)

    dem = load_dem()
    print(f"DEM {len(dem[0])}x{len(dem)}, {min(map(min, dem)):.0f}-{max(map(max, dem)):.0f} m")
    grid, errors = export_grid(dem)
    report_checkpoints(dem, grid)
    print(f"Grid interpolation error: median {errors[len(errors) // 2]:.1f} m, "
          f"p95 {errors[int(len(errors) * 0.95)]:.1f} m, max {errors[-1]:.1f} m")

    BOUNDS_OUT.write_text(json.dumps(bounds, indent=2) + "\n")
    write_png_rgb(PNG_OUT, WIDTH, render(dem, bounds))

    x_scale = WIDTH / (bounds["maxMercX"] - bounds["minMercX"])
    y_scale = HEIGHT / (bounds["maxMercY"] - bounds["minMercY"])
    print(f"Horizontal/vertical pixel scale ratio: {x_scale / y_scale:.3f} (1 = undistorted)")
    for path in (DEM_OUT, BOUNDS_OUT, PNG_OUT):
        print(f"  {path.relative_to(ROOT)}: {path.stat().st_size:,} bytes")
    print(f"Done in {time.perf_counter() - started:.1f} s")


if __name__ == "__main__":
    main()
